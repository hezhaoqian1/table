import { assignPrototypeAPIs, assignTableAPIs } from '../../utils'
import { getRowCellCacheEntry, markStockFn } from '../internalCache'
import { getRowAllCellsCached } from './constructRow'
import {
  row_getAllCellsByColumnId,
  row_getDisplayIndex,
  row_getLeafRows,
  row_getParentRow,
  row_getParentRows,
  row_getUniqueValues,
  row_getValue,
  row_renderValue,
  table_getMaxSubRowDepth,
  table_getRow,
  table_getRowId,
  table_getRowsInDisplayOrder,
} from './coreRowsFeature.utils'
import type { TableFeature } from '../../types/TableFeatures'

/**
 * Core feature that creates row APIs for values, cells, and tree traversal.
 */
export const coreRowsFeature: TableFeature = {
  assignRowPrototype: (prototype, table) => {
    assignPrototypeAPIs('coreRowsFeature', prototype, table, {
      row_getDisplayIndex: {
        fn: (row) => row_getDisplayIndex(row),
      },
      row_getAllCellsByColumnId: {
        fn: (row) => {
          const allCells = row.getAllCells()
          const entry = getRowCellCacheEntry(row.table, row)
          if (entry.ba === allCells) {
            return entry.b as ReturnType<typeof row_getAllCellsByColumnId>
          }
          entry.ba = allCells
          return (entry.b = row_getAllCellsByColumnId(row))
        },
      },
      row_getAllCells: {
        fn: (row) => getRowAllCellsCached(row),
      },
      row_getLeafRows: {
        fn: (row) => row_getLeafRows(row),
        memoDeps: (row) => [row.subRows],
      },
      row_getParentRow: {
        fn: (row) => row_getParentRow(row),
      },
      row_getParentRows: {
        fn: (row) => row_getParentRows(row),
      },
      row_getUniqueValues: {
        fn: (row, columnId) => row_getUniqueValues(row, columnId),
      },
      row_getValue: {
        fn: (row, columnId) => row_getValue(row, columnId),
      },
      row_renderValue: {
        fn: (row, columnId) => row_renderValue(row, columnId),
      },
    })
    markStockFn(prototype.getValue as object)
  },
  constructTableAPIs: (table) => {
    assignTableAPIs('coreRowsFeature', table, {
      table_getRowsInDisplayOrder: {
        fn: () => table_getRowsInDisplayOrder(table),
        memoDeps: () => [
          table.getPrePaginatedRowModel().rows,
          table.options.paginateExpandedRows,
          table.options.paginateExpandedRows === false
            ? table.atoms.expanded?.get()
            : undefined,
        ],
      },
      table_getRowId: {
        fn: (originalRow, index, parent) =>
          table_getRowId(originalRow, table, index, parent),
      },
      table_getRow: {
        fn: (id: string, searchAll?: boolean) =>
          table_getRow(table, id, searchAll),
      },
      table_getMaxSubRowDepth: {
        fn: () => table_getMaxSubRowDepth(table),
        memoDeps: () => [table.getCoreRowModel()],
      },
    })
    markStockFn(table.getRowId)
  },
}
