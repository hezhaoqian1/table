import { tableMemo } from '../../utils'
import {
  checkPlainRows,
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

function toFacetNumber(raw: unknown): number {
  if (typeof raw === 'number') return raw
  if (raw === undefined) return Number.NaN
  try {
    return Number(raw)
  } catch {
    return Number.NaN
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

  const columnsVersion = getTableColumnsVersion(table)
  const protoGetValue = getRowProtoGetValue(table)

  let facetedMinValue = Infinity
  let facetedMaxValue = -Infinity
  let foundAny = false

  const cols = getFacetedColumns(table, columnId, protoGetValue !== undefined)
  const colCount = cols.length
  if (!colCount) return undefined

  if (colCount === 1) {
    const colId = cols[0]![0]
    const pk = cols[0]![1]
    if (
      pk !== undefined &&
      protoGetValue !== undefined &&
      checkPlainRows(flatRows, columnsVersion, protoGetValue, colId) === 1
    ) {
      for (let i = 0; i < rowCount; i++) {
        const raw = (
          flatRows[i]!.original as Record<string, unknown> | null | undefined
        )?.[pk]
        const value = typeof raw === 'number' ? raw : toFacetNumber(raw)
        if (Number.isNaN(value)) continue
        foundAny = true
        if (value < facetedMinValue) facetedMinValue = value
        if (value > facetedMaxValue) facetedMaxValue = value
      }
      return foundAny ? [facetedMinValue, facetedMaxValue] : undefined
    }
  }

  for (let i = 0; i < rowCount; i++) {
    const row = flatRows[i]!
    for (let c = 0; c < colCount; c++) {
      const col = cols[c]!
      const raw = readRowPlainOrCachedValue(
        row,
        col[0],
        col[1],
        columnsVersion,
        protoGetValue,
      )
      const value = typeof raw === 'number' ? raw : toFacetNumber(raw)
      if (Number.isNaN(value)) continue
      foundAny = true
      if (value < facetedMinValue) facetedMinValue = value
      if (value > facetedMaxValue) facetedMaxValue = value
    }
  }

  return foundAny ? [facetedMinValue, facetedMaxValue] : undefined
}
