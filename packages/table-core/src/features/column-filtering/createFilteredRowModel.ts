import { hasOwn, makeObjectMap } from '../../utils'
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
 * bloat): `id`, `fn` filterFn, `rv` resolvedValue, `m` compiled fast matcher.
 */
interface CompiledColumnFilter<
  TFeatures extends TableFeatures,
  TData extends RowData,
> {
  readonly id: string
  readonly fn: FilterFn<TFeatures, TData>
  readonly rv: unknown
  readonly m?: (
    row: Row<TFeatures, TData>,
    orig: Record<string, unknown> | null | undefined,
  ) => boolean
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

function makeFastColMatcher<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  id: string,
  kind: 0 | BuiltInFilterFnKind,
  rv: unknown,
  pk: string | undefined,
  columnsVersion: number,
  protoGetValue: unknown,
):
  | ((
      row: Row<TFeatures, TData>,
      orig: Record<string, unknown> | null | undefined,
    ) => boolean)
  | undefined {
  if (!kind) return undefined
  const readSlow = (row: Row<TFeatures, TData>) =>
    readRowPlainOrCachedValue(row, id, pk, columnsVersion, protoGetValue)

  if (kind === 3) {
    if (!Array.isArray(rv)) return undefined
    const [lo, hi] = rv as [number, number]
    return (row, orig) => {
      const raw = pk !== undefined && orig != null ? orig[pk] : readSlow(row)
      return typeof raw === 'number' && raw >= lo && raw <= hi
    }
  }

  if (kind === 1 || kind === 2 || kind === 6 || kind === 7) {
    if (typeof rv !== 'string') return undefined
    const cs = kind === 2 || kind === 7
    const eq = kind === 6 || kind === 7
    const dicts = new Array<Record<string, boolean> | null | undefined>(1)
    const sizes = new Uint32Array(1)
    return (row, orig) => {
      const raw = pk !== undefined && orig != null ? orig[pk] : readSlow(row)
      if (raw == null) return false
      const str = typeof raw === 'string' ? raw : String(raw)
      if (cs) return eq ? str === rv : str.includes(rv)
      const hit = dicts[0]?.[str]
      if (hit !== undefined) return hit
      const low = str.toLowerCase()
      return recordStrMatch(
        dicts,
        sizes,
        0,
        str,
        eq ? low === rv : low.includes(rv),
        256,
      )
    }
  }

  if (kind === 5) {
    return (row, orig) =>
      (pk !== undefined && orig != null ? orig[pk] : readSlow(row)) === rv
  }

  if (!Array.isArray(rv)) return undefined
  let vs: Set<unknown> | undefined
  if (rv.length >= 4) {
    vs = new Set<unknown>()
    for (let k = 0; k < rv.length; k++) {
      // arrHas uses strict `===` (NaN never matches); arrIncludesSome uses SameValueZero.
      if (kind === 8 || !Number.isNaN(rv[k])) vs.add(rv[k])
    }
  }

  return (row, orig) => {
    const raw = pk !== undefined && orig != null ? orig[pk] : readSlow(row)
    if (kind === 4) {
      if (vs) return vs.has(raw)
      for (let k = 0; k < rv.length; k++) if (raw === rv[k]) return true
      return false
    }
    // kind === 8: arrIncludesSome
    if (!Array.isArray(raw)) return false
    if (vs) {
      for (let k = 0; k < raw.length; k++) if (vs.has(raw[k])) return true
      return false
    }
    for (let k = 0; k < rv.length; k++) if (raw.includes(rv[k])) return true
    return false
  }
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
): (
  row: Row<TFeatures, TData>,
  orig: Record<string, unknown> | null | undefined,
) => boolean {
  const n = cols.length
  const globalColIds = cols.map((c) => c.id)
  const globalPlainKeys = cols.map((c) => getPlainAccessorKey(c))
  const dicts = new Array<Record<string, boolean> | null | undefined>(n)
  const sizes = new Uint32Array(n)
  const allPlain = globalPlainKeys.every((k) => k !== undefined)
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

  return (row, orig) => {
    if (allPlain && orig != null) {
      // Unrolled distinct-PC keyed loads keep V8 ICs monomorphic per column (CSP-safe)
      let c = 0
      if (
        chk(orig[k0!], c++) ||
        (c < n && chk(orig[k1!], c++)) ||
        (c < n && chk(orig[k2!], c++)) ||
        (c < n && chk(orig[k3!], c++)) ||
        (c < n && chk(orig[k4!], c++)) ||
        (c < n && chk(orig[k5!], c++)) ||
        (c < n && chk(orig[k6!], c++)) ||
        (c < n && chk(orig[k7!], c++)) ||
        (c < n && chk(orig[k8!], c++)) ||
        (c < n && chk(orig[k9!], c++)) ||
        (c < n && chk(orig[k10!], c++)) ||
        (c < n && chk(orig[k11!], c++)) ||
        (c < n && chk(orig[k12!], c++)) ||
        (c < n && chk(orig[k13!], c++)) ||
        (c < n && chk(orig[k14!], c++)) ||
        (c < n && chk(orig[k15!], c++))
      ) {
        return true
      }
      for (; c < n; c++) {
        if (chk(orig[globalPlainKeys[c]!], c)) return true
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
            const col = table.getColumn(columnFilters[i]!.id)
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

  const columnsVersion = getTableColumnsVersion(table)
  const protoGetValue: unknown = getRowProtoGetValue(table)

  const resolvedColumnFilters: Array<CompiledColumnFilter<TFeatures, TData>> =
    []
  const activeFilterKeys: Array<string> = []
  let hasCustomColFilter = false
  let hasPlainColFilter = false

  if (columnFilters) {
    for (let i = 0; i < columnFilters.length; i++) {
      const columnFilter = columnFilters[i]!
      const column = table.getColumn(columnFilter.id)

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
      const plainKey = getPlainAccessorKey(column)
      if (plainKey !== undefined) hasPlainColFilter = true
      const fastMatcher = makeFastColMatcher<TFeatures, TData>(
        columnFilter.id,
        getTrustedFilterKind(filterFn),
        resolvedValue,
        plainKey,
        columnsVersion,
        protoGetValue,
      )
      if (!fastMatcher) hasCustomColFilter = true

      resolvedColumnFilters.push({
        id: columnFilter.id,
        fn: filterFn,
        rv: resolvedValue,
        m: fastMatcher,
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
  let fastGlobalMatch:
    | ((
        row: Row<TFeatures, TData>,
        orig: Record<string, unknown> | null | undefined,
      ) => boolean)
    | undefined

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
  const isGlobalOnly = !columnFilters?.length
  const rootRows = rowModel.rows
  const activeCount = activeFilterKeys.length
  const canUseLazyBitset =
    isStockFlat &&
    activeCount > 0 &&
    activeCount <= 32 &&
    !hasOwnFilters &&
    !hasCustomColFilter &&
    (!hasActiveGlobalFilter || Boolean(fastGlobalMatch)) &&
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
    activeCount > 0 &&
    resolvedColumnFilters.every(
      (f, idx) =>
        f.id !== '__global__' &&
        resolvedColumnFilters.findIndex((g) => g.id === f.id) === idx,
    )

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
  const canHoistOrig =
    protoGetValue !== undefined &&
    !hasCustomColFilter &&
    (hasPlainColFilter || Boolean(fastGlobalMatch))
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

    const orig =
      canHoistOrig &&
      row.getValue === protoGetValue &&
      !hasOwn(row, '_valuesCache')
        ? (row.original as Record<string, unknown> | null | undefined)
        : undefined
    let rowPasses = true
    let rowBits = 0

    for (let j = 0; j < colFilterCount; j++) {
      const currentColumnFilter = resolvedColumnFilters[j]!
      const id = currentColumnFilter.id

      // Tag the row with the column filter state
      let passed: boolean
      if (currentColumnFilter.m) {
        passed = currentColumnFilter.m(row, orig)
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
        matched = fastGlobalMatch(row, orig)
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
          matchedIndices = []
          for (let m = 0; m < i; m++) matchedIndices.push(m)
        }
      }
    }
  }

  activeRow = undefined
  flags.f = activeCount > 0
  flags.m = hadMetaThisRun
  if (filterBits) {
    setTableFlatRowFilters(
      table,
      rootRows,
      activeFilterKeys,
      filterBits,
      !canFuseFlat,
    )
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
