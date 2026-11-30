import { tableMemo } from '../../utils'
import {
  getRowProtoGetValue,
  getTableColumnsVersion,
  readRowPlainOrCachedValue,
} from '../../core/internalCache'
import { getFacetedColumns, getFacetedMemoDeps } from './facetedMemoDeps'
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
      memoDeps: () => getFacetedMemoDeps(table, columnId),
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

  const cols = getFacetedColumns(table, columnId, true)
  const colCount = cols.length
  if (!colCount) return facetedUniqueValues

  for (let i = 0; i < rowCount; i++) {
    const row = flatRows[i]!
    for (let c = 0; c < colCount; c++) {
      const col = cols[c]!
      if (col[2]) {
        const values = row.getUniqueValues(col[0]) as Array<unknown> | undefined
        if (!values) continue
        for (let j = 0; j < values.length; j++) {
          addFacetCount(facetedUniqueValues, values[j])
        }
      } else {
        const value = readRowPlainOrCachedValue(
          row,
          col[0],
          col[1],
          columnsVersion,
          protoGetValue,
        )
        addFacetCount(facetedUniqueValues, value)
      }
    }
  }

  return facetedUniqueValues
}
