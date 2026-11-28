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
  getPlainAccessorKey,
  getRowProtoGetValue,
  getTableColumnsVersion,
  isRowValuesCacheValid,
} from '../../core/internalCache'
import { FILTER_FN_KIND } from './filterFnKind'
import { filterRows } from './filterRowsUtils'
import { column_getFilterFn } from './columnFilteringFeature.utils'
import type { BuiltInStringFilterMeta } from './filterFnKind'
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

interface RowModelFilterFlags {
  hadFilters: boolean
  hadMeta: boolean
  filterKeys: Array<string> | undefined
}

interface GlobalSearchCache {
  readonly columnsVersion: number
  readonly columns: ReadonlyArray<unknown>
  readonly texts: Array<string>
  readonly scannedCols: Uint16Array | Uint32Array
  readonly lowerCaches:
    Array<Map<string, string> | null | undefined> | undefined
}

interface GlobalSearchCacheSlots {
  lower?: GlobalSearchCache
  sensitive?: GlobalSearchCache
}

interface GlobalNarrowingState {
  readonly cache: GlobalSearchCache
  readonly globalFilterFn: unknown
  readonly query: string
  readonly allMatched?: boolean
  readonly matchedIndices?: Array<number>
}

interface GlobalNarrowingRef {
  current: GlobalNarrowingState | undefined
}

const rowModelFilterFlags = /* @__PURE__ */ new WeakMap<
  object,
  RowModelFilterFlags
>()
const globalSearchCaches = /* @__PURE__ */ new WeakMap<
  object,
  GlobalSearchCacheSlots
>()

function hasRowTreeChanged<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  prevRows: ReadonlyArray<Row<TFeatures, TData>>,
  nextRows: ReadonlyArray<Row<TFeatures, TData>>,
): boolean {
  if (prevRows === nextRows) {
    return false
  }
  const len = prevRows.length
  if (len !== nextRows.length) {
    return true
  }
  for (let i = 0; i < len; i++) {
    const prevRow = prevRows[i]!
    const nextRow = nextRows[i]!
    if (prevRow === nextRow) {
      continue
    }
    if (
      prevRow.id !== nextRow.id ||
      prevRow.original !== nextRow.original ||
      hasRowTreeChanged(prevRow.subRows, nextRow.subRows)
    ) {
      return true
    }
  }
  return false
}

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
  const flatRows = rows.slice()
  if (!matchedRows) {
    return { rows, flatRows, rowsById: rowModel.rowsById }
  }
  const out = { rows, flatRows } as RowModel<TFeatures, TData>
  defineLazyProp(out, 'rowsById', () => {
    const map = makeObjectMap<Row<TFeatures, TData>>()
    for (let i = 0; i < flatRows.length; i++) {
      const r = flatRows[i]!
      map[r.id] = r
    }
    return map
  })
  return out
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
  const fastTexts = cache.texts
  const fastScannedCols = cache.scannedCols
  let scanned = fastScannedCols[rowIndex]!
  let text = fastTexts[rowIndex]!

  if (scanned > 0 && text.length > 0 && text.includes(fastGlobalQuery)) {
    return true
  }

  const fastColCount = globalColIds.length
  if (scanned < fastColCount) {
    const lowerCaches = cache.lowerCaches
    const canUsePlainGetValue =
      protoGetValue !== undefined && row.getValue === protoGetValue
    const original = row.original as Record<string, unknown> | null | undefined
    const valuesCacheValid = isRowValuesCacheValid(row, columnsVersion)
    const valuesCache = row._valuesCache

    while (scanned < fastColCount) {
      const colIdx = scanned++
      const colId = globalColIds[colIdx]!
      const plainKey = globalPlainKeys[colIdx]

      let raw: unknown
      if (plainKey !== undefined && canUsePlainGetValue) {
        if (
          valuesCacheValid &&
          colId in valuesCache &&
          hasOwn(valuesCache, colId)
        ) {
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

function hasUniqueColumnFilterIds<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(filters: ReadonlyArray<ResolvedColumnFilter<TFeatures, TData>>): boolean {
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
      current: undefined,
    }

    return createRevisionedRowModelMemo(
      table,
      'columnFilteringFeature',
      'table.getFilteredRowModel',
      () => {
        const preFilteredRowModel = table.getPreFilteredRowModel()
        const columnFilters = table.atoms.columnFilters?.get()
        const globalFilter = table.atoms.globalFilter?.get()
        const hasGlobalFilter =
          globalFilter !== undefined &&
          globalFilter !== null &&
          globalFilter !== ''
        const hasFilters = Boolean(columnFilters?.length || hasGlobalFilter)

        return [
          preFilteredRowModel,
          columnFilters,
          globalFilter,
          hasFilters ? table.options.columns : undefined,
          hasFilters ? table.options.defaultColumn : undefined,
          hasFilters ? table.options.filterFromLeafRows : undefined,
          hasFilters ? table.options.maxLeafRowFilterDepth : undefined,
          hasGlobalFilter ? table.options.globalFilterFn : undefined,
          hasGlobalFilter ? table.options.enableGlobalFilter : undefined,
          hasGlobalFilter ? table.options.enableFilters : undefined,
          hasGlobalFilter ? table.options.getColumnCanGlobalFilter : undefined,
          hasGlobalFilter ? table.getAllLeafColumns() : undefined,
        ]
      },
      (deps) => deps[0],
      (deps) => [deps[1], deps[2], deps[5], deps[6], deps[8], deps[9]],
      () => _createFilteredRowModel(table, narrowingRef),
      () => autoResetPageIndex(table),
      (prev, next) => hasRowTreeChanged(prev.rows, next.rows),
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
  const prevNarrowing = narrowingRef.current
  narrowingRef.current = undefined

  const rowModel = table.getPreFilteredRowModel()
  const columnFilters = table.atoms.columnFilters?.get()
  const globalFilter = table.atoms.globalFilter?.get()
  const hasGlobalFilter =
    globalFilter !== undefined && globalFilter !== null && globalFilter !== ''

  const flatRows = rowModel.flatRows as Array<
    Row<TFeatures, TData> & Partial<Row_ColumnFiltering<TFeatures, TData>>
  >
  let flags = rowModelFilterFlags.get(rowModel)

  if (!rowModel.rows.length || (!columnFilters?.length && !hasGlobalFilter)) {
    if (flags && (flags.hadFilters || flags.hadMeta)) {
      const resetMeta = flags.hadMeta
      for (let i = 0; i < flatRows.length; i++) {
        const row = flatRows[i]!
        row.columnFilters = makeObjectMap()
        if (resetMeta) {
          row.columnFiltersMeta = makeObjectMap()
        }
      }
      flags.hadFilters = false
      flags.hadMeta = false
      flags.filterKeys = []
    }
    return rowModel
  }

  const resolvedColumnFilters: Array<ResolvedColumnFilter<TFeatures, TData>> =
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

      resolvedColumnFilters.push({
        id: columnFilter.id,
        filterFn,
        resolvedValue:
          filterFn.resolveFilterValue?.(columnFilter.value) ??
          columnFilter.value,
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
  let columnsVersion = 0
  let protoGetValue: unknown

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

      const stringFilterMeta = (
        globalFilterFn as FilterFn<TFeatures, TData> & {
          [FILTER_FN_KIND]?: BuiltInStringFilterMeta
        }
      )[FILTER_FN_KIND]

      const createdGlobalFn = globalFilterFn as Partial<
        CreatedFilterFn<TFeatures, TData>
      >

      if (
        stringFilterMeta &&
        createdGlobalFn.filter === stringFilterMeta.filter &&
        createdGlobalFn.resolveDataValue ===
          stringFilterMeta.resolveDataValue &&
        createdGlobalFn.resolveFilterValue ===
          stringFilterMeta.resolveFilterValue &&
        typeof resolvedGlobalValue === 'string' &&
        resolvedGlobalValue.length > 0 &&
        !resolvedGlobalValue.includes('\0')
      ) {
        fastGlobalQuery = resolvedGlobalValue
        fastGlobalCaseSensitive = stringFilterMeta.caseSensitive
        columnsVersion = getTableColumnsVersion(table)
        protoGetValue = getRowProtoGetValue(table)

        const numCols = globallyFilterableColumns.length
        globalColIds = new Array<string>(numCols)
        globalPlainKeys = new Array<string | undefined>(numCols)
        for (let c = 0; c < numCols; c++) {
          const col = globallyFilterableColumns[c]!
          globalColIds[c] = col.id
          globalPlainKeys[c] = getPlainAccessorKey(col)
        }

        let slots = globalSearchCaches.get(rowModel)
        let cache = fastGlobalCaseSensitive ? slots?.sensitive : slots?.lower
        if (
          !cache ||
          cache.columnsVersion !== columnsVersion ||
          cache.texts.length !== flatRows.length ||
          !sameColumns(cache.columns, globallyFilterableColumns)
        ) {
          const texts = new Array<string>(flatRows.length)
          texts.fill('')
          cache = {
            columnsVersion,
            columns: globallyFilterableColumns.slice(),
            texts,
            scannedCols:
              numCols > 65535
                ? new Uint32Array(flatRows.length)
                : new Uint16Array(flatRows.length),
            lowerCaches: fastGlobalCaseSensitive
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
            slots.sensitive = cache
          } else {
            slots.lower = cache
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
    narrowingRef.current = {
      cache,
      globalFilterFn: activeGlobalFilterFn,
      query: fastGlobalQuery,
      allMatched: !matchedIndices,
      matchedIndices,
    }
  }

  // Incremental monotonic subset narrowing: when typing further characters
  // (nextQ.includes(prevQ)) for built-in includesString / includesStringSensitive
  // on a flat global-only table, new matches are guaranteed to be a subset of
  // prevNarrowing (all rows when allMatched, or prevNarrowing.matchedIndices).
  if (
    isFlat &&
    isGlobalOnly &&
    fastGlobalCache &&
    globalColIds &&
    globalPlainKeys &&
    prevNarrowing &&
    prevNarrowing.cache === fastGlobalCache &&
    prevNarrowing.globalFilterFn === activeGlobalFilterFn &&
    fastGlobalQuery.includes(prevNarrowing.query) &&
    flags?.hadFilters &&
    !flags.hadMeta &&
    flags.filterKeys?.length === 1 &&
    flags.filterKeys[0] === '__global__'
  ) {
    // Mark filterKeys undefined before mutating rows so an exception forces a
    // clean full reset on the next run.
    flags.filterKeys = undefined
    const prevMatched = prevNarrowing.allMatched
      ? undefined
      : prevNarrowing.matchedIndices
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

    flags.filterKeys = activeFilterKeys
    saveNarrowing(fastGlobalCache, nextMatched)

    return buildFlatRowModel(narrowedRows, rowModel)
  }

  const canReuseColumnFilters =
    !flags?.hadFilters ||
    (isFlat &&
      flags.filterKeys !== undefined &&
      everyKeyPresent(flags.filterKeys, activeFilterKeys))
  const canReuseColumnFiltersMeta = !flags?.hadMeta

  // Conservatively mark dirty before mutating rows so an exception inside a
  // custom filterFn forces a clean reset on the next run.
  if (!flags) {
    flags = { hadFilters: true, hadMeta: true, filterKeys: undefined }
    rowModelFilterFlags.set(rowModel, flags)
  } else {
    flags.hadFilters = true
    flags.hadMeta = true
    flags.filterKeys = undefined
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
      activeRow = row
      for (let j = 0; j < colFilterCount; j++) {
        const currentColumnFilter = resolvedColumnFilters[j]!
        const id = currentColumnFilter.id
        activeFilterId = id

        // Tag the row with the column filter state
        const passed = currentColumnFilter.filterFn(
          row,
          id,
          currentColumnFilter.resolvedValue,
          addMeta,
        )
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
  flags.hadFilters = activeFilterKeys.length > 0
  flags.hadMeta = hadMetaThisRun
  flags.filterKeys = activeFilterKeys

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
