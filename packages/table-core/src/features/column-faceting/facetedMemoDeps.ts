import { callMemoOrStaticFn } from '../../utils'
import { getCanGlobalFilter } from '../../core/featureStubs'
import {
  getPlainAccessorKey,
  isStockFlatRowModel,
} from '../../core/internalCache'
import { isFlatFilteredRowModel } from '../column-filtering/filterRowsUtils'
import { column_getFacetedRowModel } from './columnFacetingFeature.utils'
import type { Row } from '../../types/Row'
import type { Table_Internal } from '../../types/Table'
import type { TableFeatures } from '../../types/TableFeatures'
import type { RowData } from '../../types/type-utils'

export const globalFacetCol = { id: '__global__' }

export type FacetedColumnSpec = readonly [string, string | undefined, boolean]

export function getFacetedColumns<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  columnId: string,
  requireAccessor: boolean,
): Array<FacetedColumnSpec> {
  const cols: Array<FacetedColumnSpec> = []
  if (columnId !== '__global__') {
    const col = table.getColumn(columnId)
    if (!requireAccessor || col?.accessorFn) {
      cols.push([
        columnId,
        col ? getPlainAccessorKey(col) : undefined,
        Boolean(col?.columnDef.getUniqueValues),
      ])
    }
  } else {
    const leafColumns = table.getAllLeafColumns()
    for (let c = 0; c < leafColumns.length; c++) {
      const col = leafColumns[c]!
      if (getCanGlobalFilter(col) && (!requireAccessor || col.accessorFn)) {
        cols.push([
          col.id,
          getPlainAccessorKey(col),
          Boolean(col.columnDef.getUniqueValues),
        ])
      }
    }
  }
  return cols
}

export function getFacetedMemoDeps<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  columnId: string,
): [Array<Row<TFeatures, TData>>, ...Array<unknown>] {
  const isGlobal = columnId === '__global__'
  const column = isGlobal ? undefined : table.getColumn(columnId)
  const rowModel = isGlobal
    ? callMemoOrStaticFn(table, 'getGlobalFacetedRowModel', (t) =>
        column_getFacetedRowModel(globalFacetCol as never, t),
      )
    : column
      ? callMemoOrStaticFn(
          column,
          'getFacetedRowModel',
          column_getFacetedRowModel,
          table,
        )
      : table.getPreFilteredRowModel()
  const flatRows =
    isStockFlatRowModel(rowModel) || isFlatFilteredRowModel(rowModel)
      ? rowModel.rows
      : rowModel.flatRows

  return [
    flatRows,
    table.options.columns,
    table.options.defaultColumn,
    isGlobal ? table.options.enableGlobalFilter : undefined,
    isGlobal ? table.options.enableFilters : undefined,
    isGlobal ? table.options.getColumnCanGlobalFilter : undefined,
    isGlobal ? table.getAllLeafColumns() : undefined,
  ]
}
