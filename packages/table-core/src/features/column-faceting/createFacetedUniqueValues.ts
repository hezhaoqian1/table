import { callMemoOrStaticFn, tableMemo } from '../../utils'
import { getCanGlobalFilter } from '../../core/featureStubs'
import {
  getPlainAccessorKey,
  getRowProtoGetValue,
  getTableColumnsVersion,
  readRowPlainOrCachedValue,
} from '../../core/internalCache'
import {
  column_getFacetedRowModel,
  table_getGlobalFacetedRowModel,
} from './columnFacetingFeature.utils'
import type { Row } from '../../types/Row'
import type { Table, Table_Internal } from '../../types/Table'
import type { TableFeatures } from '../../types/TableFeatures'
import type { RowData } from '../../types/type-utils'

/**
 * Creates a memoized faceted unique values helper for faceted filtering.
 *
 * The returned function derives facet data from the table row model and relevant filter state so filter UIs can display available values.
 */
export function createFacetedUniqueValues<
  TFeatures extends TableFeatures,
  TData extends RowData = any,
>(): (
  table: Table<TFeatures, TData>,
  columnId: string,
) => () => Map<any, number> {
  return (_table, columnId) => {
    const table = _table as unknown as Table_Internal<TFeatures, TData>
    return tableMemo({
      feature: 'columnFacetingFeature',
      table,
      fnName: 'table.getFacetedUniqueValues',
      memoDeps: () => {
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
      },
      fn: (flatRows) => _createFacetedUniqueValues(table, columnId, flatRows),
    })
  }
}

function addFacetCount(map: Map<unknown, number>, value: unknown): void {
  const prev = map.get(value)
  map.set(value, prev === undefined ? 1 : prev + 1)
}

function _createFacetedUniqueValues<
  TFeatures extends TableFeatures,
  TData extends RowData = any,
>(
  table: Table_Internal<TFeatures, TData>,
  columnId: string,
  flatRows: Array<Row<TFeatures, TData>>,
): Map<any, number> {
  const facetedUniqueValues = new Map<unknown, number>()
  const rowCount = flatRows.length
  if (!rowCount) return facetedUniqueValues

  const columnsVersion = getTableColumnsVersion(table)
  const protoGetValue = getRowProtoGetValue(table)

  if (columnId !== '__global__') {
    const column = table.getColumn(columnId)
    if (!column?.accessorFn) return facetedUniqueValues

    if (column.columnDef.getUniqueValues) {
      for (let i = 0; i < rowCount; i++) {
        const values = flatRows[i]!.getUniqueValues(columnId) as
          | Array<unknown>
          | undefined
        if (!values) continue
        for (let j = 0; j < values.length; j++) {
          addFacetCount(facetedUniqueValues, values[j])
        }
      }
      return facetedUniqueValues
    }

    const plainKey = getPlainAccessorKey(column)
    for (let i = 0; i < rowCount; i++) {
      const value = readRowPlainOrCachedValue(
        flatRows[i]!,
        columnId,
        plainKey,
        columnsVersion,
        protoGetValue,
      )
      addFacetCount(facetedUniqueValues, value)
    }
    return facetedUniqueValues
  }

  // The global context aggregates unique values across every column that
  // participates in global filtering
  const leafColumns = table.getAllLeafColumns()
  const cols: Array<{
    readonly id: string
    readonly plainKey: string | undefined
    readonly hasCustomUnique: boolean
  }> = []
  for (let c = 0; c < leafColumns.length; c++) {
    const col = leafColumns[c]!
    if (col.accessorFn && getCanGlobalFilter(col)) {
      cols.push({
        id: col.id,
        plainKey: getPlainAccessorKey(col),
        hasCustomUnique: Boolean(col.columnDef.getUniqueValues),
      })
    }
  }

  const colCount = cols.length
  if (!colCount) return facetedUniqueValues

  for (let i = 0; i < rowCount; i++) {
    const row = flatRows[i]!
    for (let c = 0; c < colCount; c++) {
      const col = cols[c]!
      if (col.hasCustomUnique) {
        const values = row.getUniqueValues(col.id) as Array<unknown> | undefined
        if (!values) continue
        for (let j = 0; j < values.length; j++) {
          addFacetCount(facetedUniqueValues, values[j])
        }
      } else {
        const value = readRowPlainOrCachedValue(
          row,
          col.id,
          col.plainKey,
          columnsVersion,
          protoGetValue,
        )
        addFacetCount(facetedUniqueValues, value)
      }
    }
  }

  return facetedUniqueValues
}
