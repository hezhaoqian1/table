import { hasOwn, makeObjectMap } from '../../utils'
import { table_getColumn } from '../../core/columns/coreColumnsFeature.utils'
import {
  autoResetPageIndex,
  getCanGlobalFilter,
  getGlobalFilterFn,
} from '../../core/featureStubs'
import {
  createRevisionedRowModelMemo,
  getPlainAccessorKey,
  getRowProtoGetValue,
  getTableColumnsVersion,
  getTableFlatRowFilters,
  isStockFlatRowModel,
  readRowPlainOrCachedValue,
  setTableFlatRowFilters,
} from '../../core/internalCache'
import { FILTER_FN_KIND } from './filterFnKind'
import {
  buildFilteredRowModel,
  filterRowsByFlags,
  sameArray,
} from './filterRowsUtils'
import { column_getFilterFn } from './columnFilteringFeature.utils'
import type { BuiltInFilterFnKind, BuiltInFilterMeta } from './filterFnKind'
import type { RowData } from '../../types/type-utils'
import type { TableFeatures } from '../../types/TableFeatures'
import type { RowModel } from '../../core/row-models/coreRowModelsFeature.types'
import type { Table, Table_Internal } from '../../types/Table'
import type { Row } from '../../types/Row'
import type {
  CreatedFilterFn,
  FilterFn,
  Row_ColumnFiltering,
} from './columnFilteringFeature.types'

/**
 * Module-private compiled column filter spec (short keys avoid unmangled ASCII
 * bloat): `id`, `fn` filterFn, `rv` resolvedValue, `k` kind, `pk` plainKey,
 * `vs` valueSet.
 */
interface CompiledColumnFilter<
  TFeatures extends TableFeatures,
  TData extends RowData,
> {
  readonly id: string
  readonly fn: FilterFn<TFeatures, TData>
  readonly rv: unknown
  readonly k: 0 | BuiltInFilterFnKind
  readonly pk: string | undefined
  readonly vs: Set<unknown> | undefined
}

/** Module-private filter flags: `f` hadFilters, `m` hadMeta. */
interface RowModelFilterFlags {
  f: boolean
  m: boolean
}

/** Module-private narrowing state: `r` rows, `v` columnsVersion, `c` cols, `f` globalFilterFn, `q` query, `u` usedBitset, `a` allMatched, `m` matchedIndices. */
interface GlobalNarrowingState {
  readonly r: ReadonlyArray<unknown>
  readonly v: number
  readonly c: ReadonlyArray<unknown>
  readonly f: unknown
  readonly q: string
  readonly u: boolean
  readonly a?: boolean
  readonly m?: Array<number>
}

interface GlobalNarrowingRef {
  c: GlobalNarrowingState | undefined
}

const NUM_QUERY_RE = /^[\d.+einafty-]+$/i

function getTrustedFilterKind<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(fn: FilterFn<TFeatures, TData>): 0 | BuiltInFilterFnKind {
  const meta = (
    fn as FilterFn<TFeatures, TData> & { [FILTER_FN_KIND]?: BuiltInFilterMeta }
  )[FILTER_FN_KIND]
  const created = fn as Partial<CreatedFilterFn<TFeatures, TData>>
  return meta &&
    created.filter === meta.filter &&
    created.resolveDataValue === meta.resolveDataValue &&
    created.resolveFilterValue === meta.resolveFilterValue
    ? meta.kind
    : 0
}

const rowModelFilterFlags = /* @__PURE__ */ new WeakMap<
  object,
  RowModelFilterFlags
>()

function makeSequentialIndices(len: number): Array<number> {
  const indices = new Array<number>(len)
  for (let i = 0; i < len; i++) {
    indices[i] = i
  }
  return indices
}

function recordStrMatch(
  dicts: Array<Record<string, boolean> | null | undefined>,
  sizes: Uint32Array,
  c: number,
  str: string,
  hit: boolean,
  cap: number,
): boolean {
  let d = dicts[c]
  if (d !== null) {
    if (!d) d = dicts[c] = makeObjectMap()
    if (sizes[c]! < cap) {
      d[str] = hit
      sizes[c]!++
    } else dicts[c] = null
  }
  return hit
}

function evalFastColumnFilter<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  cf: CompiledColumnFilter<TFeatures, TData>,
  row: Row<TFeatures, TData>,
  columnsVersion: number,
  protoGetValue: unknown,
  colDicts: Array<Record<string, boolean> | null | undefined>,
  colSizes: Uint32Array,
  colIdx: number,
): boolean {
  const raw = readRowPlainOrCachedValue(
    row,
    cf.id,
    cf.pk,
    columnsVersion,
    protoGetValue,
  )
  const kind = cf.k

  if (kind === 3) {
    const bounds = cf.rv as ReadonlyArray<number>
    return typeof raw === 'number' && raw >= bounds[0]! && raw <= bounds[1]!
  }

  if (kind === 4) {
    if (cf.vs) return cf.vs.has(raw)
    const arr = cf.rv as ReadonlyArray<unknown>
    for (let k = 0; k < arr.length; k++) {
      if (raw === arr[k]) return true
    }
    return false
  }

  if (kind === 1 || kind === 2 || kind === 6 || kind === 7) {
    if (raw == null) return false
    const str = typeof raw === 'string' ? raw : String(raw)
    const target = cf.rv as string
    if (kind === 2 || kind === 7) {
      return kind === 2 ? str.includes(target) : str === target
    }
    const cached = colDicts[colIdx]?.[str]
    if (cached !== undefined) return cached
    const lower = str.toLowerCase()
    return recordStrMatch(
      colDicts,
      colSizes,
      colIdx,
      str,
      kind === 1 ? lower.includes(target) : lower === target,
      256,
    )
  }

  if (kind === 5) {
    return raw === cf.rv
  }

  // kind === 8: arrIncludesSome
  if (!Array.isArray(raw)) return false
  if (cf.vs) {
    for (let k = 0; k < raw.length; k++) {
      if (cf.vs.has(raw[k])) return true
    }
    return false
  }
  const arr = cf.rv as ReadonlyArray<unknown>
  for (let k = 0; k < arr.length; k++) {
    if (raw.includes(arr[k])) return true
  }
  return false
}

function makeFastGlobalMatcher<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  caseSensitive: boolean,
  canMatchNum: boolean,
  cols: ReadonlyArray<{ id: string; accessorFn?: unknown; columnDef?: unknown }>,
  query: string,
  columnsVersion: number,
  protoGetValue: unknown,
): (row: Row<TFeatures, TData>) => boolean {
  const n = cols.length
  const globalColIds = cols.map((c) => c.id)
  const globalPlainKeys = cols.map((c) => getPlainAccessorKey(c))
  const dicts = new Array<Record<string, boolean> | null | undefined>(n)
  const sizes = new Uint32Array(n)
  const allPlain =
    protoGetValue !== undefined &&
    globalPlainKeys.every((k) => k !== undefined)
  const [
    k0,
    k1,
    k2,
    k3,
    k4,
    k5,
    k6,
    k7,
    k8,
    k9,
    k10,
    k11,
    k12,
    k13,
    k14,
    k15,
  ] = globalPlainKeys

  const miss = (norm: string, c: number): boolean =>
    recordStrMatch(
      dicts,
      sizes,
      c,
      norm,
      (caseSensitive ? norm : norm.toLowerCase()).includes(query),
      2048,
    )

  // Keep fast hit path tiny so V8 TurboFan inlines all 16 unrolled column slots
  const chk = (raw: unknown, c: number): boolean => {
    if (raw == null || (typeof raw === 'number' && !canMatchNum)) return false
    const norm = typeof raw === 'string' ? raw : String(raw)
    const hit = dicts[c]?.[norm]
    return hit !== undefined ? hit : miss(norm, c)
  }

  return (row) => {
    const o =
      allPlain && row.getValue === protoGetValue && !hasOwn(row, '_valuesCache')
        ? (row.original as Record<string, unknown> | null | undefined)
        : undefined
    if (o != null) {
      // Unrolled distinct-PC keyed loads keep V8 ICs monomorphic per column (CSP-safe)
      let c = 0
      if (
        chk(o[k0!], c++) ||
        (c < n && chk(o[k1!], c++)) ||
        (c < n && chk(o[k2!], c++)) ||
        (c < n && chk(o[k3!], c++)) ||
        (c < n && chk(o[k4!], c++)) ||
        (c < n && chk(o[k5!], c++)) ||
        (c < n && chk(o[k6!], c++)) ||
        (c < n && chk(o[k7!], c++)) ||
        (c < n && chk(o[k8!], c++)) ||
        (c < n && chk(o[k9!], c++)) ||
        (c < n && chk(o[k10!], c++)) ||
        (c < n && chk(o[k11!], c++)) ||
        (c < n && chk(o[k12!], c++)) ||
        (c < n && chk(o[k13!], c++)) ||
        (c < n && chk(o[k14!], c++)) ||
        (c < n && chk(o[k15!], c++))
      ) {
        return true
      }
      for (; c < n; c++) {
        if (chk(o[globalPlainKeys[c]!], c)) return true
      }
      return false
    }
    for (let c = 0; c < n; c++) {
      if (
        chk(
          readRowPlainOrCachedValue(
            row,
            globalColIds[c]!,
            globalPlainKeys[c],
            columnsVersion,
            protoGetValue,
          ),
          c,
        )
      ) {
        return true
      }
    }
    return false
  }
}

function hasUniqueColumnFilterIds(
  filters: ReadonlyArray<{ readonly id: string }>,
): boolean {
  for (let i = 0; i < filters.length; i++) {
    const id = filters[i]!.id
    if (id === '__global__') {
      return false
    }
    for (let j = i + 1; j < filters.length; j++) {
      if (filters[j]!.id === id) {
        return false
      }
    }
  }
  return true
}

/**
 * Creates a memoized filtered row model factory.
 *
 * The factory reads the relevant table state atoms and options, then returns a row model function used by the table row-model pipeline.
 *
 * Register the filter functions you use with the `filterFns` slot on the
 * `features` option:
 * `tableFeatures({ columnFilteringFeature, filteredRowModel: createFilteredRowModel(), filterFns: { includesString: filterFn_includesString } })`.
 * Importing individual `filterFn_*` functions keeps unused built-ins out of
 * your bundle; filter functions passed directly to the `filterFn` column
 * option need no registration at all.
 */
export function createFilteredRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData = any,
>(): (table: Table<TFeatures, TData>) => () => RowModel<TFeatures, TData> {
  return (_table) => {
    const table = _table as unknown as Table_Internal<TFeatures, TData>
    const narrowingRef: GlobalNarrowingRef = {
      c: undefined,
    }

    return createRevisionedRowModelMemo(
      table,
      'columnFilteringFeature',
      'table.getFilteredRowModel',
      () => {
        const pre = table.getPreFilteredRowModel()
        const columnFilters = table.atoms.columnFilters?.get()
        const globalFilter = table.atoms.globalFilter?.get()
        const hasGlobalFilter = globalFilter != null && globalFilter !== ''
        if (!columnFilters?.length && !hasGlobalFilter) {
          return [pre, columnFilters, globalFilter]
        }
        const deps: Array<unknown> = [
          pre,
          columnFilters,
          globalFilter,
          table.options.filterFromLeafRows,
          table.options.maxLeafRowFilterDepth,
          hasGlobalFilter ? table.options.enableGlobalFilter : undefined,
          hasGlobalFilter ? table.options.enableFilters : undefined,
        ]
        if (columnFilters) {
          for (let i = 0; i < columnFilters.length; i++) {
            const col = table_getColumn(table, columnFilters[i]!.id)
            if (col) {
              deps.push(
                col.id,
                getPlainAccessorKey(col) ?? col.accessorFn,
                (col.columnDef as { filterFn?: unknown }).filterFn,
              )
            }
          }
        }
        if (hasGlobalFilter) {
          const gFn = getGlobalFilterFn(table)
          deps.push(-1, gFn)
          if (gFn) {
            const cols = table.getAllLeafColumns()
            for (let i = 0; i < cols.length; i++) {
              const col = cols[i]!
              if (getCanGlobalFilter(col)) {
                deps.push(col.id, getPlainAccessorKey(col) ?? col.accessorFn)
              }
            }
          }
        }
        return deps
      },
      (deps) => deps[0] as RowModel<TFeatures, TData>,
      (deps) => [deps[1], deps[2], deps[3], deps[4], deps[5], deps[6]],
      () => _createFilteredRowModel(table, narrowingRef),
      () => autoResetPageIndex(table),
    )
  }
}

function _createFilteredRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData = any,
>(
  table: Table_Internal<TFeatures, TData>,
  narrowingRef: GlobalNarrowingRef,
): RowModel<TFeatures, TData> {
  const prevNarrowing = narrowingRef.c
  narrowingRef.c = undefined

  const rowModel = table.getPreFilteredRowModel()
  const columnFilters = table.atoms.columnFilters?.get()
  const globalFilter = table.atoms.globalFilter?.get()
  const hasGlobalFilter = globalFilter != null && globalFilter !== ''

  let flags = rowModelFilterFlags.get(rowModel)
  const hasOwnFilters = Boolean(getTableFlatRowFilters(table)?.o)
  const isStockFlat = isStockFlatRowModel(rowModel)

  if (!rowModel.rows.length || (!columnFilters?.length && !hasGlobalFilter)) {
    setTableFlatRowFilters(table)
    const resetFilters = Boolean(flags?.f && hasOwnFilters)
    const resetMeta = Boolean(flags?.m)
    if (flags && (resetFilters || resetMeta)) {
      const flatRows = (
        isStockFlat ? rowModel.rows : rowModel.flatRows
      ) as Array<
        Row<TFeatures, TData> & Partial<Row_ColumnFiltering<TFeatures, TData>>
      >
      for (let i = 0; i < flatRows.length; i++) {
        const row = flatRows[i]!
        if (resetFilters && hasOwn(row, 'columnFilters')) {
          row.columnFilters = makeObjectMap()
        }
        if (resetMeta && hasOwn(row, 'columnFiltersMeta')) {
          row.columnFiltersMeta = makeObjectMap()
        }
      }
      flags.f = flags.m = false
    }
    return rowModel
  }

  const flatRows = (isStockFlat ? rowModel.rows : rowModel.flatRows) as Array<
    Row<TFeatures, TData> & Partial<Row_ColumnFiltering<TFeatures, TData>>
  >

  const resolvedColumnFilters: Array<CompiledColumnFilter<TFeatures, TData>> =
    []
  const activeFilterKeys: Array<string> = []

  if (columnFilters) {
    for (let i = 0; i < columnFilters.length; i++) {
      const columnFilter = columnFilters[i]!
      const column = table_getColumn(table, columnFilter.id)

      if (!column) {
        continue
      }

      const filterFn = column_getFilterFn(column)

      // A dev warning has already fired in column_getFilterFn; ignore the
      // filter instead of crashing when its filter fn is not registered.
      if (!filterFn) {
        continue
      }

      const resolvedValue: unknown =
        filterFn.resolveFilterValue?.(columnFilter.value) ?? columnFilter.value
      let kind = getTrustedFilterKind(filterFn)
      let valueSet: Set<unknown> | undefined

      if (kind === 1 || kind === 2 || kind === 6 || kind === 7) {
        if (typeof resolvedValue !== 'string') kind = 0
      } else if (kind === 3 || kind === 4 || kind === 8) {
        if (!Array.isArray(resolvedValue)) {
          kind = 0
        } else if (kind !== 3 && resolvedValue.length >= 4) {
          const set = new Set<unknown>()
          for (let k = 0; k < resolvedValue.length; k++) {
            const item = resolvedValue[k]
            // arrHas uses strict `===`, where NaN never matches;
            // arrIncludesSome uses Array.includes (SameValueZero), where NaN matches.
            if (kind === 8 || !Number.isNaN(item)) {
              set.add(item)
            }
          }
          valueSet = set
        }
      }

      resolvedColumnFilters.push({
        id: columnFilter.id,
        fn: filterFn,
        rv: resolvedValue,
        k: kind,
        pk: kind > 0 ? getPlainAccessorKey(column) : undefined,
        vs: valueSet,
      })
      activeFilterKeys.push(columnFilter.id)
    }
  }

  const filterableIds = columnFilters?.map((d) => d.id) ?? []

  let hasActiveGlobalFilter = false
  let activeGlobalFilterFn: FilterFn<TFeatures, TData> | undefined
  let resolvedGlobalValue: unknown
  let fastGlobalQuery = ''
  let globalCols: Array<{ id: string }> | undefined
  let fastGlobalMatch: ((row: Row<TFeatures, TData>) => boolean) | undefined
  const columnsVersion = getTableColumnsVersion(table)
  const protoGetValue: unknown = getRowProtoGetValue(table)

  // A global filter value only exists when globalFilteringFeature is
  // registered, so its global filter fn is resolved only when one is set
  if (hasGlobalFilter) {
    const globalFilterFn = getGlobalFilterFn(table)

    const globallyFilterableColumns = globalFilterFn
      ? table.getAllLeafColumns().filter(getCanGlobalFilter)
      : []

    if (globalFilterFn && globallyFilterableColumns.length) {
      hasActiveGlobalFilter = true
      activeGlobalFilterFn = globalFilterFn
      globalCols = globallyFilterableColumns
      filterableIds.push('__global__')
      activeFilterKeys.push('__global__')

      resolvedGlobalValue =
        globalFilterFn.resolveFilterValue?.(globalFilter) ?? globalFilter
      const globalKind = getTrustedFilterKind(globalFilterFn)

      if (
        (globalKind === 1 || globalKind === 2) &&
        typeof resolvedGlobalValue === 'string' &&
        resolvedGlobalValue.length > 0
      ) {
        fastGlobalQuery = resolvedGlobalValue
        fastGlobalMatch = makeFastGlobalMatcher(
          globalKind === 2,
          NUM_QUERY_RE.test(fastGlobalQuery),
          globallyFilterableColumns,
          fastGlobalQuery,
          columnsVersion,
          protoGetValue,
        )
      }
    }
  }

  const isFlat = flatRows.length === rowModel.rows.length
  const isGlobalOnly =
    !columnFilters?.length && resolvedColumnFilters.length === 0
  const rootRows = rowModel.rows
  const canUseLazyBitset =
    isStockFlat &&
    activeFilterKeys.length > 0 &&
    activeFilterKeys.length <= 32 &&
    !hasOwnFilters &&
    hasOwn(Object.getPrototypeOf(rootRows[0]!), 'columnFilters')

  const isNarrowing = Boolean(
    isFlat &&
      isGlobalOnly &&
      fastGlobalMatch &&
      prevNarrowing &&
      prevNarrowing.r === rootRows &&
      prevNarrowing.v === columnsVersion &&
      prevNarrowing.f === activeGlobalFilterFn &&
      prevNarrowing.u === canUseLazyBitset &&
      fastGlobalQuery.includes(prevNarrowing.q) &&
      sameArray(prevNarrowing.c, globalCols!) &&
      flags?.f &&
      !flags.m,
  )

  const canReuseColumnFiltersMeta = !flags?.m

  // Conservatively mark dirty & invalidate previous lazy bitset before mutating
  // rows so an exception inside a custom filterFn leaves zero stale keys.
  setTableFlatRowFilters(table)
  if (!flags) rowModelFilterFlags.set(rowModel, (flags = { f: true, m: true }))
  else flags.f = flags.m = true

  let canFuseFlat =
    isFlat &&
    (resolvedColumnFilters.length > 0 || hasActiveGlobalFilter) &&
    hasUniqueColumnFilterIds(resolvedColumnFilters)

  const trackNarrowing = Boolean(canFuseFlat && isGlobalOnly && fastGlobalMatch)
  const prevMatched =
    isNarrowing && !prevNarrowing!.a ? prevNarrowing!.m : undefined
  let fusedRows: Array<Row<TFeatures, TData>> | undefined = prevMatched
    ? []
    : undefined
  let matchedIndices: Array<number> | undefined = prevMatched ? [] : undefined

  const useBitset = canFuseFlat && canUseLazyBitset
  const filterBits = useBitset ? new Uint32Array(flatRows.length) : undefined

  let activeRow:
    | (Row<TFeatures, TData> & Partial<Row_ColumnFiltering<TFeatures, TData>>)
    | undefined
  let activeFilterId = ''
  let activeRowHasFreshMeta = false
  let hadMetaThisRun = false
  const addMeta = (filterMeta: unknown) => {
    hadMetaThisRun = true
    const target = activeRow as unknown as {
      columnFiltersMeta?: Record<string, unknown>
    }
    let meta = hasOwn(target, 'columnFiltersMeta')
      ? target.columnFiltersMeta
      : undefined
    if (!activeRowHasFreshMeta || !meta) {
      meta = target.columnFiltersMeta = makeObjectMap()
      activeRowHasFreshMeta = true
    }
    meta[activeFilterId] = filterMeta
  }

  const colFilterCount = resolvedColumnFilters.length
  const colDicts = new Array<Record<string, boolean> | null | undefined>(
    colFilterCount,
  )
  const colSizes = new Uint32Array(colFilterCount)
  const loopCount = prevMatched ? prevMatched.length : flatRows.length

  // Flag the pre-filtered row model with each filter state
  for (let k = 0; k < loopCount; k++) {
    const i = prevMatched ? prevMatched[k]! : k
    const row = flatRows[i]!
    const rowColumnFilters = useBitset
      ? undefined
      : isNarrowing && hasOwn(row, 'columnFilters')
        ? row.columnFilters!
        : (row.columnFilters = makeObjectMap())
    if (!canReuseColumnFiltersMeta && hasOwn(row, 'columnFiltersMeta')) {
      row.columnFiltersMeta = makeObjectMap()
      activeRowHasFreshMeta = true
    } else {
      activeRowHasFreshMeta = canReuseColumnFiltersMeta
    }

    let rowPasses = true
    let rowBits = 0

    for (let j = 0; j < colFilterCount; j++) {
      const currentColumnFilter = resolvedColumnFilters[j]!
      const id = currentColumnFilter.id

      // Tag the row with the column filter state
      let passed: boolean
      if (currentColumnFilter.k > 0) {
        passed = evalFastColumnFilter(
          currentColumnFilter,
          row,
          columnsVersion,
          protoGetValue,
          colDicts,
          colSizes,
          j,
        )
      } else {
        activeRow = row
        activeFilterId = id
        passed = currentColumnFilter.fn(
          row,
          id,
          currentColumnFilter.rv,
          addMeta,
        )
      }
      if (rowColumnFilters) {
        rowColumnFilters[id] = passed
      } else if (passed !== false) {
        rowBits |= 1 << j
      }
      if (passed === false) {
        rowPasses = false
      }
    }

    if (hasActiveGlobalFilter) {
      let matched = false
      if (fastGlobalMatch) {
        matched = fastGlobalMatch(row)
      } else {
        activeRow = row
        for (let j = 0; j < globalCols!.length; j++) {
          const id = globalCols![j]!.id
          activeFilterId = id
          if (
            activeGlobalFilterFn!(row, id, resolvedGlobalValue, addMeta)
          ) {
            matched = true
            break
          }
        }
      }
      if (rowColumnFilters) {
        rowColumnFilters.__global__ = matched
      } else if (matched) {
        rowBits |= 1 << colFilterCount
      }
      if (!matched) {
        rowPasses = false
      }
    }

    if (filterBits) {
      filterBits[i] = rowBits
    }

    if (canFuseFlat) {
      if (row !== rootRows[i] || row.subRows.length > 0) {
        canFuseFlat = false
      } else if (rowPasses) {
        if (fusedRows) {
          fusedRows.push(row)
          matchedIndices?.push(i)
        }
      } else if (!fusedRows) {
        fusedRows = rootRows.slice(0, i)
        if (trackNarrowing) {
          matchedIndices = makeSequentialIndices(i)
        }
      }
    }
  }

  activeRow = undefined
  flags.f = activeFilterKeys.length > 0
  flags.m = hadMetaThisRun
  if (filterBits) {
    setTableFlatRowFilters(table, rootRows, activeFilterKeys, filterBits)
  }

  if (canFuseFlat) {
    if (trackNarrowing) {
      narrowingRef.c = {
        r: rootRows,
        v: columnsVersion,
        c: globalCols!.slice(),
        f: activeGlobalFilterFn,
        q: fastGlobalQuery,
        u: Boolean(filterBits),
        a: !matchedIndices,
        m: matchedIndices,
      }
    }
    return buildFilteredRowModel(
      fusedRows ?? rootRows.slice(),
      true,
      fusedRows ? undefined : rowModel,
    )
  }

  // Filter final rows using all of the active filters
  return filterRowsByFlags(table, rowModel.rows, filterableIds)
}
