import { tableMemo } from '../../utils'
import { readRowPlainOrCachedValue } from '../../core/internalCache'
import {
  getFacetedMemoDeps,
  prepareFacetScan,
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
  const scan = rowCount ? prepareFacetScan(table, columnId, flatRows) : undefined
  if (!scan) return undefined

  const [cols, columnsVersion, protoGetValue, allPlainVC] = scan
  const colCount = cols.length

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
