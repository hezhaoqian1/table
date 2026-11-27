import { hasOwn, makeObjectMap, tableMemo } from '../../utils'
import { table_getColumn } from '../../core/columns/coreColumnsFeature.utils'
import {
  autoResetPageIndex,
  getCanGlobalFilter,
  getGlobalFilterFn,
} from '../../core/featureStubs'
import {
  createRowModelRevision,
  getRowModelRevision,
  getTableColumnsVersion,
  isRowValuesCacheValid,
  setRowModelRevision,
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
  readonly caseSensitive: boolean
  readonly columns: ReadonlyArray<unknown>
  readonly texts: Array<string>
  readonly scannedCols: Uint16Array | Uint32Array
}

interface GlobalSearchCacheSlots {
  lower?: GlobalSearchCache
  sensitive?: GlobalSearchCache
}

interface GlobalNarrowingState<
  TFeatures extends TableFeatures,
  TData extends RowData,
> {
  readonly rowModel: RowModel<TFeatures, TData>
  readonly flatRowsLength: number
  readonly columnsVersion: number
  readonly globalColumns: ReadonlyArray<unknown>
  readonly globalFilterFn: unknown
  readonly caseSensitive: boolean
  readonly query: string
  readonly matchedIndices: Array<number>
}

interface GlobalNarrowingRef<
  TFeatures extends TableFeatures,
  TData extends RowData,
> {
  current: GlobalNarrowingState<TFeatures, TData> | undefined
}

const rowModelFilterFlags = new WeakMap<object, RowModelFilterFlags>()
const globalSearchCaches = new WeakMap<object, GlobalSearchCacheSlots>()

function matchRowGlobalFast<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  row: Row<TFeatures, TData>,
  rowIndex: number,
  fastTexts: Array<string>,
  fastScannedCols: Uint16Array | Uint32Array,
  globalColIds: ReadonlyArray<string>,
  globalPlainKeys: ReadonlyArray<string | undefined>,
  fastColCount: number,
  fastGlobalQuery: string,
  fastGlobalCaseSensitive: boolean,
  columnsVersion: number,
): boolean {
  let scanned = fastScannedCols[rowIndex]!
  let text = fastTexts[rowIndex]!

  if (scanned > 0 && text.length > 0 && text.includes(fastGlobalQuery)) {
    return true
  }

  if (scanned < fastColCount) {
    const hasOwnGetValue = hasOwn(row, 'getValue')
    const original = row.original as Record<string, unknown> | null | undefined
    const valuesCacheValid = isRowValuesCacheValid(row, columnsVersion)
    const valuesCache = row._valuesCache

    while (scanned < fastColCount) {
      const colId = globalColIds[scanned]!
      const plainKey = globalPlainKeys[scanned]
      scanned++

      let raw: unknown
      if (plainKey !== undefined && !hasOwnGetValue) {
        if (valuesCacheValid && hasOwn(valuesCache, colId)) {
          raw = valuesCache[colId]
        } else {
          raw = original?.[plainKey]
        }
      } else {
        raw = row.getValue(colId)
      }

      if (raw != null) {
        const str = typeof raw === 'string' ? raw : String(raw)
        const norm = fastGlobalCaseSensitive ? str : str.toLowerCase()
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
    let hasRun = false
    let pendingAutoReset = false
    let outputRevision = 0
    let prevUpstreamKey: unknown
    let prevColumnFilters: unknown
    let prevGlobalFilter: unknown
    let prevFilterFromLeafRows: unknown
    let prevMaxLeafRowFilterDepth: unknown
    let prevEnableGlobalFilter: unknown
    let prevEnableFilters: unknown
    const narrowingRef: GlobalNarrowingRef<TFeatures, TData> = {
      current: undefined,
    }

    return tableMemo({
      feature: 'columnFilteringFeature',
      table,
      fnName: 'table.getFilteredRowModel',
      memoDeps: () => {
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
      fn: (
        preFilteredRowModel,
        columnFilters,
        globalFilter,
        _columns,
        _defaultColumn,
        filterFromLeafRows,
        maxLeafRowFilterDepth,
        _globalFilterFn,
        enableGlobalFilter,
        enableFilters,
      ) => {
        const upstreamKey =
          getRowModelRevision(preFilteredRowModel) ?? preFilteredRowModel
        const rowInputsChanged =
          hasRun &&
          (upstreamKey !== prevUpstreamKey ||
            columnFilters !== prevColumnFilters ||
            !Object.is(globalFilter, prevGlobalFilter) ||
            filterFromLeafRows !== prevFilterFromLeafRows ||
            !Object.is(maxLeafRowFilterDepth, prevMaxLeafRowFilterDepth) ||
            enableGlobalFilter !== prevEnableGlobalFilter ||
            enableFilters !== prevEnableFilters)

        const rowModel = _createFilteredRowModel(table, narrowingRef)

        prevUpstreamKey = upstreamKey
        prevColumnFilters = columnFilters
        prevGlobalFilter = globalFilter
        prevFilterFromLeafRows = filterFromLeafRows
        prevMaxLeafRowFilterDepth = maxLeafRowFilterDepth
        prevEnableGlobalFilter = enableGlobalFilter
        prevEnableFilters = enableFilters
        hasRun = true

        if (rowModel !== preFilteredRowModel) {
          if (!outputRevision || rowInputsChanged) {
            outputRevision = createRowModelRevision(rowModel)
          } else {
            setRowModelRevision(rowModel, outputRevision)
          }
        }
        if (rowInputsChanged) {
          pendingAutoReset = true
        }
        return rowModel
      },
      onAfterUpdate: () => {
        if (pendingAutoReset) {
          pendingAutoReset = false
          autoResetPageIndex(table)
        }
      },
    })
  }
}

function _createFilteredRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData = any,
>(
  table: Table_Internal<TFeatures, TData>,
  narrowingRef: GlobalNarrowingRef<TFeatures, TData>,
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

        const numCols = globallyFilterableColumns.length
        globalColIds = new Array<string>(numCols)
        globalPlainKeys = new Array<string | undefined>(numCols)
        for (let c = 0; c < numCols; c++) {
          const col = globallyFilterableColumns[c]!
          globalColIds[c] = col.id
          const colDef = col.columnDef as {
            accessorKey?: unknown
            accessorFn?: unknown
          }
          globalPlainKeys[c] =
            typeof colDef.accessorKey === 'string' &&
            !colDef.accessorKey.includes('.') &&
            !colDef.accessorFn
              ? colDef.accessorKey
              : undefined
        }

        let slots = globalSearchCaches.get(rowModel)
        let cache = fastGlobalCaseSensitive ? slots?.sensitive : slots?.lower
        if (
          !cache ||
          cache.columnsVersion !== columnsVersion ||
          cache.columns.length !== numCols ||
          cache.texts.length !== flatRows.length ||
          !sameColumns(cache.columns, globallyFilterableColumns)
        ) {
          const texts = new Array<string>(flatRows.length)
          texts.fill('')
          cache = {
            columnsVersion,
            caseSensitive: fastGlobalCaseSensitive,
            columns: globallyFilterableColumns.slice(),
            texts,
            scannedCols:
              numCols > 65535
                ? new Uint32Array(flatRows.length)
                : new Uint16Array(flatRows.length),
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

  // Incremental monotonic subset narrowing: when typing further characters
  // (nextQ.includes(prevQ)) for built-in includesString / includesStringSensitive
  // on a flat global-only table, new matches are guaranteed to be a subset of
  // prevNarrowing.matchedIndices.
  if (
    isFlat &&
    isGlobalOnly &&
    fastGlobalCache &&
    globalColIds &&
    globalPlainKeys &&
    prevNarrowing &&
    prevNarrowing.rowModel === rowModel &&
    prevNarrowing.flatRowsLength === flatRows.length &&
    prevNarrowing.columnsVersion === columnsVersion &&
    prevNarrowing.globalFilterFn === activeGlobalFilterFn &&
    prevNarrowing.caseSensitive === fastGlobalCaseSensitive &&
    prevNarrowing.globalColumns.length === fastGlobalCache.columns.length &&
    sameColumns(prevNarrowing.globalColumns, fastGlobalCache.columns) &&
    fastGlobalQuery.length >= prevNarrowing.query.length &&
    fastGlobalQuery.includes(prevNarrowing.query) &&
    flags &&
    flags.hadFilters &&
    !flags.hadMeta &&
    flags.filterKeys !== undefined &&
    flags.filterKeys.length === 1 &&
    flags.filterKeys[0] === '__global__'
  ) {
    // Mark filterKeys undefined before mutating rows so an exception forces a
    // clean full reset on the next run.
    flags.filterKeys = undefined
    const fastTexts = fastGlobalCache.texts
    const fastScannedCols = fastGlobalCache.scannedCols
    const fastColCount = globalColIds.length
    const prevMatched = prevNarrowing.matchedIndices
    const nextMatched: Array<number> = []
    const narrowedRows: Array<Row<TFeatures, TData>> = []
    const narrowedRowsById = makeObjectMap<Row<TFeatures, TData>>()

    for (let k = 0; k < prevMatched.length; k++) {
      const rowIndex = prevMatched[k]!
      const row = flatRows[rowIndex]!
      const matched = matchRowGlobalFast(
        row,
        rowIndex,
        fastTexts,
        fastScannedCols,
        globalColIds,
        globalPlainKeys,
        fastColCount,
        fastGlobalQuery,
        fastGlobalCaseSensitive,
        columnsVersion,
      )
      const rowColumnFilters =
        row.columnFilters ?? (row.columnFilters = makeObjectMap())
      rowColumnFilters.__global__ = matched
      if (matched) {
        nextMatched.push(rowIndex)
        narrowedRows.push(row)
        narrowedRowsById[row.id] = row
      }
    }

    flags.hadFilters = true
    flags.hadMeta = false
    flags.filterKeys = activeFilterKeys
    narrowingRef.current = {
      rowModel,
      flatRowsLength: flatRows.length,
      columnsVersion,
      globalColumns: fastGlobalCache.columns,
      globalFilterFn: activeGlobalFilterFn,
      caseSensitive: fastGlobalCaseSensitive,
      query: fastGlobalQuery,
      matchedIndices: nextMatched,
    }

    return {
      rows: narrowedRows,
      flatRows: narrowedRows.slice(),
      rowsById: narrowedRowsById,
    }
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

  const fusedRows: Array<Row<TFeatures, TData>> | undefined = canFuseFlat
    ? []
    : undefined
  const fusedRowsById = canFuseFlat
    ? makeObjectMap<Row<TFeatures, TData>>()
    : undefined
  const matchedIndices: Array<number> | undefined =
    canFuseFlat && isGlobalOnly && fastGlobalCache ? [] : undefined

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
  const fastTexts = fastGlobalCache?.texts
  const fastScannedCols = fastGlobalCache?.scannedCols
  const fastColCount = globalColIds?.length ?? 0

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

    if (fastTexts && fastScannedCols && globalColIds && globalPlainKeys) {
      const matched = matchRowGlobalFast(
        row,
        i,
        fastTexts,
        fastScannedCols,
        globalColIds,
        globalPlainKeys,
        fastColCount,
        fastGlobalQuery,
        fastGlobalCaseSensitive,
        columnsVersion,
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
        fusedRows!.push(row)
        fusedRowsById![row.id] = row
        matchedIndices?.push(i)
      }
    }
  }

  activeRow = undefined
  flags.hadFilters = activeFilterKeys.length > 0
  flags.hadMeta = hadMetaThisRun
  flags.filterKeys = activeFilterKeys

  if (canFuseFlat && fusedRows && fusedRowsById) {
    if (matchedIndices && fastGlobalCache) {
      narrowingRef.current = {
        rowModel,
        flatRowsLength: flatRows.length,
        columnsVersion,
        globalColumns: fastGlobalCache.columns,
        globalFilterFn: activeGlobalFilterFn,
        caseSensitive: fastGlobalCaseSensitive,
        query: fastGlobalQuery,
        matchedIndices,
      }
    }
    return {
      rows: fusedRows,
      flatRows: fusedRows.slice(),
      rowsById: fusedRowsById,
    }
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
