import { hasOwn, makeObjectMap } from '../../utils'
import { table_getColumn } from '../../core/columns/coreColumnsFeature.utils'
import {
  autoResetPageIndex,
  getCanGlobalFilter,
  getGlobalFilterFn,
} from '../../core/featureStubs'
import {
  createRevisionedRowModelMemo,
  defineLazyProp,
  getOwnValuesCache,
  getPlainAccessorKey,
  getRowProtoGetValue,
  getTableColumnsVersion,
  isRowValuesCacheValid,
  readRowPlainOrCachedValue,
} from '../../core/internalCache'
import { FILTER_FN_KIND } from './filterFnKind'
import { filterRows } from './filterRowsUtils'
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
  lc: Map<string, string> | null | undefined
}

/** Module-private filter flags: `f` hadFilters, `m` hadMeta, `k` filterKeys. */
interface RowModelFilterFlags {
  f: boolean
  m: boolean
  k: Array<string> | undefined
}

/** Module-private global text cache: `v` columnsVersion, `c` columns, `t` texts, `s` scannedCols, `l` lowerCaches. */
interface GlobalSearchCache {
  readonly v: number
  readonly c: ReadonlyArray<unknown>
  readonly t: Array<string>
  readonly s: Uint16Array | Uint32Array
  readonly l: Array<Map<string, string> | null | undefined> | undefined
}

/** Module-private global cache slots: `l` lower, `s` sensitive. */
interface GlobalSearchCacheSlots {
  l?: GlobalSearchCache
  s?: GlobalSearchCache
}

/** Module-private narrowing state: `c` cache, `f` globalFilterFn, `q` query, `a` allMatched, `m` matchedIndices. */
interface GlobalNarrowingState {
  readonly c: GlobalSearchCache
  readonly f: unknown
  readonly q: string
  readonly a?: boolean
  readonly m?: Array<number>
}

interface GlobalNarrowingRef {
  c: GlobalNarrowingState | undefined
}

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
const globalSearchCaches = /* @__PURE__ */ new WeakMap<
  object,
  GlobalSearchCacheSlots
>()

function makeSequentialIndices(len: number): Array<number> {
  const indices = new Array<number>(len)
  for (let i = 0; i < len; i++) {
    indices[i] = i
  }
  return indices
}

function buildFlatRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  matchedRows: Array<Row<TFeatures, TData>> | undefined,
  rowModel: RowModel<TFeatures, TData>,
): RowModel<TFeatures, TData> {
  const rows = matchedRows ?? rowModel.rows.slice()
  const out = { rows } as RowModel<TFeatures, TData>
  defineLazyProp(out, 'flatRows', () => rows.slice())
  if (!matchedRows) {
    out.rowsById = rowModel.rowsById
    return out
  }
  defineLazyProp(out, 'rowsById', () => {
    const map = makeObjectMap<Row<TFeatures, TData>>()
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]!
      map[r.id] = r
    }
    return map
  })
  return out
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

  if (kind === 1 || kind === 6) {
    if (raw == null) return false
    const str = typeof raw === 'string' ? raw : String(raw)
    let lower: string
    let cache = cf.lc
    if (cache !== null) {
      const cached = cache?.get(str)
      if (cached !== undefined) {
        lower = cached
      } else {
        lower = str.toLowerCase()
        if (!cache) {
          cache = cf.lc = new Map<string, string>()
        }
        if (cache.size < 256) {
          cache.set(str, lower)
        } else {
          cf.lc = null
        }
      }
    } else {
      lower = str.toLowerCase()
    }
    return kind === 1 ? lower.includes(cf.s) : lower === cf.s
  }

  if (kind === 2 || kind === 7) {
    if (raw == null) return false
    const str = typeof raw === 'string' ? raw : String(raw)
    return kind === 2 ? str.includes(cf.s) : str === cf.s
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
  rowIndex: number,
  cache: GlobalSearchCache,
  globalColIds: ReadonlyArray<string>,
  globalPlainKeys: ReadonlyArray<string | undefined>,
  fastGlobalQuery: string,
  columnsVersion: number,
  protoGetValue: unknown,
): boolean {
  const fastTexts = cache.t
  const fastScannedCols = cache.s
  let scanned = fastScannedCols[rowIndex]!
  let text = fastTexts[rowIndex]!

  if (scanned > 0 && text.length > 0 && text.includes(fastGlobalQuery)) {
    return true
  }

  const fastColCount = globalColIds.length
  if (scanned < fastColCount) {
    const lowerCaches = cache.l
    const canUsePlainGetValue =
      protoGetValue !== undefined && row.getValue === protoGetValue
    const original = row.original as Record<string, unknown> | null | undefined
    const valuesCache = isRowValuesCacheValid(row, columnsVersion)
      ? getOwnValuesCache(row)
      : undefined

    while (scanned < fastColCount) {
      const colIdx = scanned++
      const colId = globalColIds[colIdx]!
      const plainKey = globalPlainKeys[colIdx]

      let raw: unknown
      if (plainKey !== undefined && canUsePlainGetValue) {
        if (valuesCache && colId in valuesCache && hasOwn(valuesCache, colId)) {
          raw = valuesCache[colId]
        } else {
          raw = original?.[plainKey]
        }
      } else {
        raw = row.getValue(colId)
      }

      if (raw != null) {
        let norm = typeof raw === 'string' ? raw : String(raw)
        if (lowerCaches) {
          let colCache = lowerCaches[colIdx]
          const cached = colCache ? colCache.get(norm) : undefined
          if (cached !== undefined) {
            norm = cached
          } else {
            const lower = norm.toLowerCase()
            if (colCache !== null) {
              if (!colCache) {
                colCache = lowerCaches[colIdx] = new Map<string, string>()
              }
              if (colCache.size < 256) {
                colCache.set(norm, lower)
              } else {
                lowerCaches[colIdx] = null
              }
            }
            norm = lower
          }
        }
        if (norm.length > 0) {
          text = text.length > 0 ? text + '\0' + norm : norm
          if (norm.includes(fastGlobalQuery)) {
            fastTexts[rowIndex] = text
            fastScannedCols[rowIndex] = scanned
            return true
          }
        }
      }
    }

    fastTexts[rowIndex] = text
    fastScannedCols[rowIndex] = scanned
  }

  return false
}

function sameColumns(
  a: ReadonlyArray<unknown>,
  b: ReadonlyArray<unknown>,
): boolean {
  if (a.length !== b.length) {
    return false
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      return false
    }
  }
  return true
}

function everyKeyPresent(
  prevKeys: ReadonlyArray<string>,
  nextKeys: ReadonlyArray<string>,
): boolean {
  for (let i = 0; i < prevKeys.length; i++) {
    if (!nextKeys.includes(prevKeys[i]!)) {
      return false
    }
  }
  return true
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
        const hasGlobalFilter =
          globalFilter !== undefined &&
          globalFilter !== null &&
          globalFilter !== ''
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
  const hasGlobalFilter =
    globalFilter !== undefined && globalFilter !== null && globalFilter !== ''

  let flags = rowModelFilterFlags.get(rowModel)

  if (!rowModel.rows.length || (!columnFilters?.length && !hasGlobalFilter)) {
    if (flags && (flags.f || flags.m)) {
      const flatRows = rowModel.flatRows as Array<
        Row<TFeatures, TData> & Partial<Row_ColumnFiltering<TFeatures, TData>>
      >
      const resetMeta = flags.m
      for (let i = 0; i < flatRows.length; i++) {
        const row = flatRows[i]!
        row.columnFilters = makeObjectMap()
        if (resetMeta) {
          row.columnFiltersMeta = makeObjectMap()
        }
      }
      flags.f = false
      flags.m = false
      flags.k = []
    }
    return rowModel
  }

  const flatRows = rowModel.flatRows as Array<
    Row<TFeatures, TData> & Partial<Row_ColumnFiltering<TFeatures, TData>>
  >

  const resolvedColumnFilters: Array<CompiledColumnFilter<TFeatures, TData>> =
    []
  const resolvedGlobalFilters: Array<ResolvedColumnFilter<TFeatures, TData>> =
    []
  const activeFilterKeys: Array<string> = []
  let hasFastColFilter = false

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

      if (kind > 0) {
        hasFastColFilter = true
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
  let fastGlobalCache: GlobalSearchCache | undefined
  let fastGlobalQuery = ''
  let fastGlobalCaseSensitive = false
  let globalColIds: Array<string> | undefined
  let globalPlainKeys: Array<string | undefined> | undefined
  let columnsVersion = hasFastColFilter ? getTableColumnsVersion(table) : 0
  let protoGetValue: unknown = hasFastColFilter
    ? getRowProtoGetValue(table)
    : undefined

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
        resolvedGlobalValue.length > 0 &&
        !resolvedGlobalValue.includes('\0')
      ) {
        fastGlobalQuery = resolvedGlobalValue
        fastGlobalCaseSensitive = globalKind === 2
        if (!hasFastColFilter) {
          columnsVersion = getTableColumnsVersion(table)
          protoGetValue = getRowProtoGetValue(table)
        }

        const numCols = globallyFilterableColumns.length
        globalColIds = new Array<string>(numCols)
        globalPlainKeys = new Array<string | undefined>(numCols)
        for (let c = 0; c < numCols; c++) {
          const col = globallyFilterableColumns[c]!
          globalColIds[c] = col.id
          globalPlainKeys[c] = getPlainAccessorKey(col)
        }

        let slots = globalSearchCaches.get(rowModel)
        let cache = fastGlobalCaseSensitive ? slots?.s : slots?.l
        if (
          !cache ||
          cache.v !== columnsVersion ||
          cache.t.length !== flatRows.length ||
          !sameColumns(cache.c, globallyFilterableColumns)
        ) {
          const texts = new Array<string>(flatRows.length)
          texts.fill('')
          cache = {
            v: columnsVersion,
            c: globallyFilterableColumns.slice(),
            t: texts,
            s:
              numCols > 65535
                ? new Uint32Array(flatRows.length)
                : new Uint16Array(flatRows.length),
            l: fastGlobalCaseSensitive
              ? undefined
              : new Array<Map<string, string> | null | undefined>(numCols).fill(
                  undefined,
                ),
          }
          if (!slots) {
            slots = {}
            globalSearchCaches.set(rowModel, slots)
          }
          if (fastGlobalCaseSensitive) {
            slots.s = cache
          } else {
            slots.l = cache
          }
        }
        fastGlobalCache = cache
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

  const saveNarrowing = (
    cache: GlobalSearchCache,
    matchedIndices?: Array<number>,
  ) => {
    narrowingRef.c = {
      c: cache,
      f: activeGlobalFilterFn,
      q: fastGlobalQuery,
      a: !matchedIndices,
      m: matchedIndices,
    }
  }

  // Incremental monotonic subset narrowing: when typing further characters
  // (nextQ.includes(prevQ)) for built-in includesString / includesStringSensitive
  // on a flat global-only table, new matches are guaranteed to be a subset of
  // prevNarrowing (all rows when allMatched, or prevNarrowing.m).
  if (
    isFlat &&
    isGlobalOnly &&
    fastGlobalCache &&
    globalColIds &&
    globalPlainKeys &&
    prevNarrowing &&
    prevNarrowing.c === fastGlobalCache &&
    prevNarrowing.f === activeGlobalFilterFn &&
    fastGlobalQuery.includes(prevNarrowing.q) &&
    flags?.f &&
    !flags.m &&
    flags.k?.length === 1 &&
    flags.k[0] === '__global__'
  ) {
    // Mark filterKeys undefined before mutating rows so an exception forces a
    // clean full reset on the next run.
    flags.k = undefined
    const prevMatched = prevNarrowing.a ? undefined : prevNarrowing.m
    let nextMatched: Array<number> | undefined = prevMatched ? [] : undefined
    let narrowedRows: Array<Row<TFeatures, TData>> | undefined = prevMatched
      ? []
      : undefined
    const count = prevMatched ? prevMatched.length : flatRows.length

    for (let k = 0; k < count; k++) {
      const rowIndex = prevMatched ? prevMatched[k]! : k
      const row = flatRows[rowIndex]!
      const matched = matchRowGlobalFast(
        row,
        rowIndex,
        fastGlobalCache,
        globalColIds,
        globalPlainKeys,
        fastGlobalQuery,
        columnsVersion,
        protoGetValue,
      )
      const rowColumnFilters =
        row.columnFilters ?? (row.columnFilters = makeObjectMap())
      rowColumnFilters.__global__ = matched
      if (matched) {
        if (narrowedRows && nextMatched) {
          nextMatched.push(rowIndex)
          narrowedRows.push(row)
        }
      } else if (!narrowedRows) {
        narrowedRows = rowModel.rows.slice(0, k)
        nextMatched = makeSequentialIndices(k)
      }
    }

    flags.k = activeFilterKeys
    saveNarrowing(fastGlobalCache, nextMatched)

    return buildFlatRowModel(narrowedRows, rowModel)
  }

  const canReuseColumnFilters =
    !flags?.f ||
    (isFlat &&
      flags.k !== undefined &&
      everyKeyPresent(flags.k, activeFilterKeys))
  const canReuseColumnFiltersMeta = !flags?.m

  // Conservatively mark dirty before mutating rows so an exception inside a
  // custom filterFn forces a clean reset on the next run.
  if (!flags) {
    flags = { f: true, m: true, k: undefined }
    rowModelFilterFlags.set(rowModel, flags)
  } else {
    flags.f = true
    flags.m = true
    flags.k = undefined
  }

  let canFuseFlat =
    isFlat &&
    (resolvedColumnFilters.length > 0 || hasActiveGlobalFilter) &&
    hasUniqueColumnFilterIds(resolvedColumnFilters)

  const trackNarrowing = Boolean(canFuseFlat && isGlobalOnly && fastGlobalCache)
  let fusedRows: Array<Row<TFeatures, TData>> | undefined
  let matchedIndices: Array<number> | undefined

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
    let meta = target.columnFiltersMeta
    if (!activeRowHasFreshMeta || !meta) {
      meta = target.columnFiltersMeta = makeObjectMap()
      activeRowHasFreshMeta = true
    }
    meta[activeFilterId] = filterMeta
  }

  const rootRows = rowModel.rows
  const colFilterCount = resolvedColumnFilters.length
  const globalFilterCount = resolvedGlobalFilters.length

  // Flag the pre-filtered row model with each filter state
  for (let i = 0; i < flatRows.length; i++) {
    const row = flatRows[i]!
    const rowColumnFilters =
      canReuseColumnFilters && row.columnFilters
        ? row.columnFilters
        : (row.columnFilters = makeObjectMap())
    if (!canReuseColumnFiltersMeta || !row.columnFiltersMeta) {
      row.columnFiltersMeta = makeObjectMap()
      activeRowHasFreshMeta = true
    } else {
      activeRowHasFreshMeta = false
    }

    let rowPasses = true

    if (colFilterCount > 0) {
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
        rowColumnFilters[id] = passed
        if (passed === false) {
          rowPasses = false
        }
      }
    }

    if (fastGlobalCache && globalColIds && globalPlainKeys) {
      const matched = matchRowGlobalFast(
        row,
        i,
        fastGlobalCache,
        globalColIds,
        globalPlainKeys,
        fastGlobalQuery,
        columnsVersion,
        protoGetValue,
      )

      rowColumnFilters.__global__ = matched
      if (!matched) {
        rowPasses = false
      }
    } else if (globalFilterCount > 0) {
      activeRow = row
      let matched = false
      for (let j = 0; j < globalFilterCount; j++) {
        const currentGlobalFilter = resolvedGlobalFilters[j]!
        const id = currentGlobalFilter.id
        activeFilterId = id
        // Tag the row with the first truthy global filter state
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

      rowColumnFilters.__global__ = matched
      if (!matched) {
        rowPasses = false
      }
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
  flags.k = activeFilterKeys

  if (canFuseFlat) {
    if (trackNarrowing && fastGlobalCache) {
      saveNarrowing(fastGlobalCache, matchedIndices)
    }
    return buildFlatRowModel(fusedRows, rowModel)
  }

  const filterRowsImpl =
    filterableIds.length === 1
      ? (() => {
          const id = filterableIds[0]!
          return (
            row: Row<TFeatures, TData> & Row_ColumnFiltering<TFeatures, TData>,
          ) => row.columnFilters[id] !== false
        })()
      : (
          row: Row<TFeatures, TData> & Row_ColumnFiltering<TFeatures, TData>,
        ) => {
          // Horizontally filter rows through each column
          for (let i = 0; i < filterableIds.length; i++) {
            if (row.columnFilters[filterableIds[i]!] === false) {
              return false
            }
          }
          return true
        }

  // Filter final rows using all of the active filters
  return filterRows(rowModel.rows, filterRowsImpl as any, table)
}
