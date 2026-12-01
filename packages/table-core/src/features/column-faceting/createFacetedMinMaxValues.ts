import { tableMemo } from '../../utils'
import {
  checkPlainRows,
  getRowProtoGetValue,
  getTableColumnsVersion,
  readRowPlainOrCachedValue,
} from '../../core/internalCache'
import {
  getFacetedColumns,
  getFacetedMemoDeps,
  toFacetNumber,
} from './facetedMemoDeps'
import type { Row } from '../../types/Row'
import type { Table, Table_Internal } from '../../types/Table'
import type { TableFeatures } from '../../types/TableFeatures'
import type { RowData } from '../../types/type-utils'

/**
 * Creates a memoized faceted min max values helper for faceted filtering.
 *
 * The returned function derives facet data from the table row model and relevant filter state so filter UIs can display available values.
 */
export function createFacetedMinMaxValues<
  TFeatures extends TableFeatures,
  TData extends RowData = any,
>(): (
  table: Table<TFeatures, TData>,
  columnId: string,
) => () => undefined | [number, number] {
  return (_table, columnId) => {
    const table = _table as unknown as Table_Internal<TFeatures, TData>
    return tableMemo({
      feature: 'columnFacetingFeature',
      fn: (flatRows) => _createFacetedMinMaxValues(table, columnId, flatRows),
      fnName: 'table.getFacetedMinMaxValues',
      memoDeps: () => getFacetedMemoDeps(table, columnId),
      table,
    })
  }
}

function _createFacetedMinMaxValues<
  TFeatures extends TableFeatures,
  TData extends RowData = any,
>(
  table: Table_Internal<TFeatures, TData>,
  columnId: string,
  flatRows: Array<Row<TFeatures, TData>>,
): undefined | [number, number] {
  const rowCount = flatRows.length
  if (!rowCount) return undefined

  const protoGetValue = getRowProtoGetValue(table)
  const cols = getFacetedColumns(table, columnId, protoGetValue !== undefined)
  const colCount = cols.length
  if (!colCount) return undefined

  const columnsVersion = getTableColumnsVersion(table)
  const plainIds: Array<string> = []
  for (let c = 0; c < colCount; c++) {
    const col = cols[c]!
    if (col[1] !== undefined) plainIds.push(col[0])
  }
  const allPlainVC =
    protoGetValue !== undefined &&
    plainIds.length > 0 &&
    checkPlainRows(
      flatRows,
      columnsVersion,
      protoGetValue,
      plainIds.length === 1 ? plainIds[0]! : plainIds,
    ) === 1

  let facetedMinValue = Infinity
  let facetedMaxValue = -Infinity
  let foundAny = false

  for (let i = 0; i < rowCount; i++) {
    const row = flatRows[i]!
    const orig = allPlainVC
      ? (row.original as Record<string, unknown> | null | undefined)
      : undefined
    for (let c = 0; c < colCount; c++) {
      const col = cols[c]!
      const raw =
        allPlainVC && col[1] !== undefined
          ? orig?.[col[1]]
          : readRowPlainOrCachedValue(
              row,
              col[0],
              col[1],
              columnsVersion,
              protoGetValue,
            )
      const value = typeof raw === 'number' ? raw : toFacetNumber(raw)
      if (value < facetedMinValue) facetedMinValue = value
      if (value > facetedMaxValue) facetedMaxValue = value
      if (value === value) foundAny = true
    }
  }

  return foundAny ? [facetedMinValue, facetedMaxValue] : undefined
}
