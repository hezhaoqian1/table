import { callMemoOrStaticFn } from '../../utils'
import {
  column_getFacetedRowModel,
  table_getGlobalFacetedRowModel,
} from './columnFacetingFeature.utils'
import type { Row } from '../../types/Row'
import type { Table_Internal } from '../../types/Table'
import type { TableFeatures } from '../../types/TableFeatures'
import type { RowData } from '../../types/type-utils'

export function getFacetedMemoDeps<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  columnId: string,
): [Array<Row<TFeatures, TData>>, ...Array<unknown>] {
  const isGlobal = columnId === '__global__'
  const column = isGlobal ? undefined : table.getColumn(columnId)
  const flatRows = isGlobal
    ? callMemoOrStaticFn(
        table,
        'getGlobalFacetedRowModel',
        table_getGlobalFacetedRowModel,
      ).flatRows
    : column
      ? callMemoOrStaticFn(
          column,
          'getFacetedRowModel',
          column_getFacetedRowModel,
          table,
        ).flatRows
      : table.getPreFilteredRowModel().flatRows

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
