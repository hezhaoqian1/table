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
  ResolvedColumnFilter,
  Row_ColumnFiltering,
} from './columnFilteringFeature.types'

/**
 * Module-private compiled column filter spec (short keys avoid unmangled ASCII
 * bloat): `id`, `fn` filterFn, `rv` resolvedValue, `k` kind, `pk` plainKey,
 * `lo`/`hi` min/max, `s` strValue, `a` arrValue, `vs` valueSet, `lc` lowerCache.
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
  readonly lo: number
  readonly hi: number
  readonly s: string
  readonly a: ReadonlyArray<unknown> | undefined
  readonly vs: Set<unknown> | undefined
  lc: Map<string, boolean> | null | undefined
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

function evalFastColumnFilter<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  cf: CompiledColumnFilter<TFeatures, TData>,
  row: Row<TFeatures, TData>,
  columnsVersion: number,
  protoGetValue: unknown,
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
    return typeof raw === 'number' && raw >= cf.lo && raw <= cf.hi
  }

  if (kind === 4) {
    if (cf.vs) return cf.vs.has(raw)
    const arr = cf.a!
    for (let k = 0; k < arr.length; k++) {
      if (raw === arr[k]) return true
    }
    return false
  }

  if (kind === 1 || kind === 6 || kind === 2 || kind === 7) {
    if (raw == null) return false
    const str = typeof raw === 'string' ? raw : String(raw)
    if (kind === 2 || kind === 7) {
      return kind === 2 ? str.includes(cf.s) : str === cf.s
    }
    let cache = cf.lc
    if (cache !== null) {
      const cached = cache?.get(str)
      if (cached !== undefined) return cached
    }
    const lower = str.toLowerCase()
    const res = kind === 1 ? lower.includes(cf.s) : lower === cf.s
    if (cache !== null) {
      if (!cache) cache = cf.lc = new Map()
      if (cache.size < 256) cache.set(str, res)
      else cf.lc = null
    }
    return res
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
  const arr = cf.a!
  for (let k = 0; k < arr.length; k++) {
    if (raw.includes(arr[k])) return true
  }
  return false
}

function matchRowGlobalFast<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  row: Row<TFeatures, TData>,
  matchCaches: Array<Map<string, boolean> | null | undefined>,
  caseSensitive: boolean,
  canMatchNum: boolean,
  globalColIds: ReadonlyArray<string>,
  globalPlainKeys: ReadonlyArray<string | undefined>,
  fastGlobalQuery: string,
  columnsVersion: number,
  protoGetValue: unknown,
): boolean {
  const fastColCount = globalColIds.length
  for (let colIdx = 0; colIdx < fastColCount; colIdx++) {
    const raw = readRowPlainOrCachedValue(
      row,
      globalColIds[colIdx]!,
      globalPlainKeys[colIdx],
      columnsVersion,
      protoGetValue,
    )
    if (raw == null || (typeof raw === 'number' && !canMatchNum)) continue
    const norm = typeof raw === 'string' ? raw : String(raw)
    let colCache = matchCaches[colIdx]
    if (colCache !== null) {
      const hit = colCache?.get(norm)
      if (hit !== undefined) {
        if (hit) return true
        continue
      }
    }
    const hit = (caseSensitive ? norm : norm.toLowerCase()).includes(
      fastGlobalQuery,
    )
    if (colCache !== null) {
      if (!colCache) colCache = matchCaches[colIdx] = new Map()
      if (colCache.size < 2048) colCache.set(norm, hit)
      else matchCaches[colIdx] = null
    }
    if (hit) return true
  }
  return false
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

  if (!rowModel.rows.length || (!columnFilters?.length && !hasGlobalFilter)) {
    setTableFlatRowFilters(table)
    const resetFilters = Boolean(flags?.f && hasOwnFilters)
    const resetMeta = Boolean(flags?.m)
    if (flags && (resetFilters || resetMeta)) {
      const flatRows = (
        isStockFlatRowModel(rowModel) ? rowModel.rows : rowModel.flatRows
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
      flags.f = false
      flags.m = false
    }
    return rowModel
  }

  const flatRows = (
    isStockFlatRowModel(rowModel) ? rowModel.rows : rowModel.flatRows
  ) as Array<
    Row<TFeatures, TData> & Partial<Row_ColumnFiltering<TFeatures, TData>>
  >

  const resolvedColumnFilters: Array<CompiledColumnFilter<TFeatures, TData>> =
    []
  const resolvedGlobalFilters: Array<ResolvedColumnFilter<TFeatures, TData>> =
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

      let min = 0
      let max = 0
      let strValue = ''
      let arrValue: ReadonlyArray<unknown> | undefined
      let valueSet: Set<unknown> | undefined

      if (kind === 1 || kind === 2 || kind === 6 || kind === 7) {
        if (typeof resolvedValue === 'string') {
          strValue = resolvedValue
        } else {
          kind = 0
        }
      } else if (kind === 3) {
        if (Array.isArray(resolvedValue)) {
          min = resolvedValue[0] as number
          max = resolvedValue[1] as number
        } else {
          kind = 0
        }
      } else if (kind === 4 || kind === 8) {
        if (Array.isArray(resolvedValue)) {
          arrValue = resolvedValue
          if (resolvedValue.length >= 4) {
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
        } else {
          kind = 0
        }
      }

      resolvedColumnFilters.push({
        id: columnFilter.id,
        fn: filterFn,
        rv: resolvedValue,
        k: kind,
        pk: kind > 0 ? getPlainAccessorKey(column) : undefined,
        lo: min,
        hi: max,
        s: strValue,
        a: arrValue,
        vs: valueSet,
        lc: undefined,
      })
      activeFilterKeys.push(columnFilter.id)
    }
  }

  const filterableIds = columnFilters?.map((d) => d.id) ?? []

  let hasActiveGlobalFilter = false
  let activeGlobalFilterFn: unknown
  let streamMatchCaches:
    | Array<Map<string, boolean> | null | undefined>
    | undefined
  let fastGlobalQuery = ''
  let fastGlobalCaseSensitive = false
  let fastGlobalCanMatchNum = true
  let globalCols: Array<unknown> | undefined
  let globalColIds: Array<string> | undefined
  let globalPlainKeys: Array<string | undefined> | undefined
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
      filterableIds.push('__global__')
      activeFilterKeys.push('__global__')

      const resolvedGlobalValue: unknown =
        globalFilterFn.resolveFilterValue?.(globalFilter) ?? globalFilter
      const globalKind = getTrustedFilterKind(globalFilterFn)

      if (
        (globalKind === 1 || globalKind === 2) &&
        typeof resolvedGlobalValue === 'string' &&
        resolvedGlobalValue.length > 0
      ) {
        fastGlobalQuery = resolvedGlobalValue
        fastGlobalCaseSensitive = globalKind === 2
        globalCols = globallyFilterableColumns

        const numCols = globallyFilterableColumns.length
        globalColIds = new Array<string>(numCols)
        globalPlainKeys = new Array<string | undefined>(numCols)
        for (let c = 0; c < numCols; c++) {
          const col = globallyFilterableColumns[c]!
          globalColIds[c] = col.id
          globalPlainKeys[c] = getPlainAccessorKey(col)
        }
        streamMatchCaches = new Array<Map<string, boolean> | null | undefined>(
          numCols,
        )
        fastGlobalCanMatchNum = NUM_QUERY_RE.test(fastGlobalQuery)
      } else {
        for (let c = 0; c < globallyFilterableColumns.length; c++) {
          resolvedGlobalFilters.push({
            id: globallyFilterableColumns[c]!.id,
            filterFn: globalFilterFn,
            resolvedValue: resolvedGlobalValue,
          })
        }
      }
    }
  }

  const isFlat = flatRows.length === rowModel.rows.length
  const isGlobalOnly =
    !columnFilters?.length && resolvedColumnFilters.length === 0
  const rootRows = rowModel.rows
  const useFastGlobal = Boolean(globalColIds && globalPlainKeys)
  const canUseLazyBitset =
    isStockFlatRowModel(rowModel) &&
    activeFilterKeys.length > 0 &&
    activeFilterKeys.length <= 32 &&
    !hasOwnFilters &&
    hasOwn(Object.getPrototypeOf(rootRows[0]!), 'columnFilters')

  const isNarrowing = Boolean(
    isFlat &&
      isGlobalOnly &&
      useFastGlobal &&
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
  if (!flags) {
    flags = { f: true, m: true }
    rowModelFilterFlags.set(rowModel, flags)
  } else {
    flags.f = true
    flags.m = true
  }

  let canFuseFlat =
    isFlat &&
    (resolvedColumnFilters.length > 0 || hasActiveGlobalFilter) &&
    hasUniqueColumnFilterIds(resolvedColumnFilters)

  const trackNarrowing = Boolean(canFuseFlat && isGlobalOnly && useFastGlobal)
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
  const globalFilterCount = resolvedGlobalFilters.length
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
      if (useFastGlobal) {
        matched = matchRowGlobalFast(
          row,
          streamMatchCaches!,
          fastGlobalCaseSensitive,
          fastGlobalCanMatchNum,
          globalColIds!,
          globalPlainKeys!,
          fastGlobalQuery,
          columnsVersion,
          protoGetValue,
        )
      } else {
        activeRow = row
        for (let j = 0; j < globalFilterCount; j++) {
          const currentGlobalFilter = resolvedGlobalFilters[j]!
          const id = currentGlobalFilter.id
          activeFilterId = id
          if (
            currentGlobalFilter.filterFn(
              row,
              id,
              currentGlobalFilter.resolvedValue,
              addMeta,
            )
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
