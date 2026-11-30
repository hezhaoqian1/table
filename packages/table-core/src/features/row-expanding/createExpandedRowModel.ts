import { hasOwn, tableMemo } from '../../utils'
import {
  defineLazyProp,
  getGroupedRowRawRows,
  hasOwnCacheKey,
  isStockFlatRowModel,
} from '../../core/internalCache'
import type { TableFeatures } from '../../types/TableFeatures'
import type { RowModel } from '../../core/row-models/coreRowModelsFeature.types'
import type { Table, Table_Internal } from '../../types/Table'
import type { Row } from '../../types/Row'
import type { RowData } from '../../types/type-utils'

/**
 * Creates a memoized expanded row model factory.
 *
 * The factory reads the relevant table state atoms and options, then returns a row model function used by the table row-model pipeline.
 */
export function createExpandedRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData = any,
>(): (table: Table<TFeatures, TData>) => () => RowModel<TFeatures, TData> {
  return (_table) => {
    const table = _table as unknown as Table_Internal<TFeatures, TData>
    return tableMemo({
      feature: 'rowExpandingFeature',
      table,
      fnName: 'table.getExpandedRowModel',
      memoDeps: () => [
        table.atoms.expanded?.get(),
        table.getPreExpandedRowModel(),
        table.options.paginateExpandedRows,
        table.options.manualPagination,
        table.options.getIsRowExpanded,
      ],
      fn: () => {
        const rowModel = table.getPreExpandedRowModel()
        return table.options.paginateExpandedRows ||
          table.options.manualPagination
          ? expandRows(rowModel)
          : rowModel
      },
    })
  }
}

/**
 * Expands a row model according to the current expanded row state.
 *
 * Expanded sub-rows are inserted into the flattened row order while preserving the original row hierarchy.
 */
export function expandRows<
  TFeatures extends TableFeatures,
  TData extends RowData = any,
>(rowModel: RowModel<TFeatures, TData>): RowModel<TFeatures, TData> {
  const rootRows = rowModel.rows
  if (!rootRows.length || isStockFlatRowModel(rowModel)) return rowModel

  const table = rootRows[0]!.table
  const expanded = table.atoms.expanded?.get()
  const getIsRowExpanded = table.options.getIsRowExpanded

  if (
    !getIsRowExpanded &&
    expanded !== true &&
    (!expanded || !hasOwnCacheKey(expanded))
  ) {
    return rowModel
  }

  const expandedRows: Array<Row<TFeatures, TData>> = []

  const handleRow = (row: Row<TFeatures, TData>) => {
    expandedRows.push(row)

    if (
      (getGroupedRowRawRows(row) ?? row.subRows).length &&
      (getIsRowExpanded?.(row) ??
        (expanded === true ||
          (expanded && hasOwn(expanded, row.id) && expanded[row.id])))
    ) {
      for (const subRow of row.subRows) handleRow(subRow)
    }
  }

  for (const row of rootRows) handleRow(row)

  const out = { rows: expandedRows } as RowModel<TFeatures, TData>
  defineLazyProp(out, 'flatRows', () => rowModel.flatRows)
  defineLazyProp(out, 'rowsById', () => rowModel.rowsById)
  return out
}
