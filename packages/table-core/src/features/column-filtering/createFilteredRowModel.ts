import { makeObjectMap, tableMemo } from '../../utils'
import { table_getColumn } from '../../core/columns/coreColumnsFeature.utils'
import {
  autoResetPageIndex,
  getCanGlobalFilter,
  getGlobalFilterFn,
} from '../../core/featureStubs'
import {
  createRowModelRevision,
  getRowModelRevision,
  setRowModelRevision,
} from '../../core/internalCache'
import { filterRows } from './filterRowsUtils'
import { column_getFilterFn } from './columnFilteringFeature.utils'
import type { RowData } from '../../types/type-utils'
import type { TableFeatures } from '../../types/TableFeatures'
import type { RowModel } from '../../core/row-models/coreRowModelsFeature.types'
import type { Table, Table_Internal } from '../../types/Table'
import type { Row } from '../../types/Row'
import type {
  ResolvedColumnFilter,
  Row_ColumnFiltering,
} from './columnFilteringFeature.types'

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

        const rowModel = _createFilteredRowModel(table)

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
>(table: Table_Internal<TFeatures, TData>): RowModel<TFeatures, TData> {
  const rowModel = table.getPreFilteredRowModel()
  const columnFilters = table.atoms.columnFilters?.get()
  const globalFilter = table.atoms.globalFilter?.get()
  const hasGlobalFilter =
    globalFilter !== undefined && globalFilter !== null && globalFilter !== ''

  if (!rowModel.rows.length || (!columnFilters?.length && !hasGlobalFilter)) {
    const flatRows = rowModel.flatRows as Array<
      Row<TFeatures, TData> & Partial<Row_ColumnFiltering<TFeatures, TData>>
    >
    for (let i = 0; i < flatRows.length; i++) {
      const row = flatRows[i]!
      row.columnFilters = makeObjectMap()
      row.columnFiltersMeta = makeObjectMap()
    }
    return rowModel
  }

  const resolvedColumnFilters: Array<ResolvedColumnFilter<TFeatures, TData>> =
    []
  const resolvedGlobalFilters: Array<ResolvedColumnFilter<TFeatures, TData>> =
    []

  columnFilters?.forEach((columnFilter) => {
    const column = table_getColumn(table, columnFilter.id)

    if (!column) {
      return
    }

    const filterFn = column_getFilterFn(column)

    // A dev warning has already fired in column_getFilterFn; ignore the
    // filter instead of crashing when its filter fn is not registered.
    if (!filterFn) {
      return
    }

    resolvedColumnFilters.push({
      id: columnFilter.id,
      filterFn,
      resolvedValue:
        filterFn.resolveFilterValue?.(columnFilter.value) ?? columnFilter.value,
    })
  })

  const filterableIds = columnFilters?.map((d) => d.id) ?? []

  // A global filter value only exists when globalFilteringFeature is
  // registered, so its global filter fn is resolved only when one is set
  if (hasGlobalFilter) {
    const globalFilterFn = getGlobalFilterFn(table)

    const globallyFilterableColumns = globalFilterFn
      ? table.getAllLeafColumns().filter(getCanGlobalFilter)
      : []

    if (globalFilterFn && globallyFilterableColumns.length) {
      filterableIds.push('__global__')

      globallyFilterableColumns.forEach((column) => {
        resolvedGlobalFilters.push({
          id: column.id,
          filterFn: globalFilterFn,
          resolvedValue:
            globalFilterFn.resolveFilterValue?.(globalFilter) ?? globalFilter,
        })
      })
    }
  }

  // Flag the pre-filtered row model with each filter state
  const flatRows = rowModel.flatRows as Array<
    Row<TFeatures, TData> & Partial<Row_ColumnFiltering<TFeatures, TData>>
  >
  for (let i = 0; i < flatRows.length; i++) {
    const row = flatRows[i]!
    row.columnFilters = makeObjectMap()
    row.columnFiltersMeta = makeObjectMap()

    if (resolvedColumnFilters.length) {
      for (let j = 0; j < resolvedColumnFilters.length; j++) {
        const currentColumnFilter = resolvedColumnFilters[j]!
        const id = currentColumnFilter.id

        // Tag the row with the column filter state
        row.columnFilters[id] = currentColumnFilter.filterFn(
          row,
          id,
          currentColumnFilter.resolvedValue,
          (filterMeta) => {
            if (!row.columnFiltersMeta) {
              row.columnFiltersMeta = makeObjectMap()
            }
            row.columnFiltersMeta[id] = filterMeta
          },
        )
      }
    }

    if (resolvedGlobalFilters.length) {
      for (let j = 0; j < resolvedGlobalFilters.length; j++) {
        const currentGlobalFilter = resolvedGlobalFilters[j]!
        const id = currentGlobalFilter.id
        // Tag the row with the first truthy global filter state
        if (
          currentGlobalFilter.filterFn(
            row,
            id,
            currentGlobalFilter.resolvedValue,
            (filterMeta) => {
              if (!row.columnFiltersMeta) {
                row.columnFiltersMeta = makeObjectMap()
              }
              row.columnFiltersMeta[id] = filterMeta
            },
          )
        ) {
          row.columnFilters.__global__ = true
          break
        }
      }

      if (row.columnFilters.__global__ !== true) {
        row.columnFilters.__global__ = false
      }
    }
  }

  const filterRowsImpl = (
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
