import { hasOwn, tableMemo } from '../../utils'
import {
  defineLazyProp,
  getGroupedRowRawRows,
  hasOwnCacheKey,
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
      fn: () => _createExpandedRowModel(table),
    })
  }
}

function _createExpandedRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData = any,
>(table: Table_Internal<TFeatures, TData>): RowModel<TFeatures, TData> {
  const rowModel = table.getPreExpandedRowModel()
  const expanded = table.atoms.expanded?.get()

  if (
    !rowModel.rows.length ||
    (!table.options.getIsRowExpanded &&
      expanded !== true &&
      (!expanded || !hasOwnCacheKey(expanded)))
  ) {
    return rowModel
  }

  if (!table.options.paginateExpandedRows && !table.options.manualPagination) {
    // Only expand rows at this point if they are being paginated
    return rowModel
  }

  return expandRows(rowModel)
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
  if (!rootRows.length) return rowModel

  const table = rootRows[0]!.table
  const expanded = table.atoms.expanded?.get()
  const getIsRowExpanded = table.options.getIsRowExpanded
  const isAllExpanded = expanded === true
  const expandedMap = expanded && expanded !== true ? expanded : undefined

  if (
    !getIsRowExpanded &&
    !isAllExpanded &&
    (!expandedMap || !hasOwnCacheKey(expandedMap))
  ) {
    return rowModel
  }

  const expandedRows: Array<Row<TFeatures, TData>> = []

  const handleRow = (row: Row<TFeatures, TData>) => {
    expandedRows.push(row)

    const raw = getGroupedRowRawRows(row)
    const hasSubRows = raw ? raw.length > 0 : row.subRows.length > 0
    if (
      hasSubRows &&
      Boolean(
        getIsRowExpanded?.(row) ??
          (isAllExpanded ||
            (expandedMap !== undefined &&
              hasOwn(expandedMap, row.id) &&
              expandedMap[row.id])),
      )
    ) {
      const subRows = row.subRows
      for (let i = 0; i < subRows.length; i++) {
        handleRow(subRows[i]!)
      }
    }
  }

  for (let i = 0; i < rootRows.length; i++) {
    handleRow(rootRows[i]!)
  }

  const out = { rows: expandedRows } as RowModel<TFeatures, TData>
  defineLazyProp(out, 'flatRows', () => rowModel.flatRows)
  defineLazyProp(out, 'rowsById', () => rowModel.rowsById)
  return out
}
