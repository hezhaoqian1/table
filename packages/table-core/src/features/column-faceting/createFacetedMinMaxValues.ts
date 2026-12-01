import { hasOwn, tableMemo } from '../../utils'
import {
  checkPlainRows,
  getRowProtoGetValue,
  getTableColumnsVersion,
  readRowPlainOrCachedValue,
} from '../../core/internalCache'
import {
  getCachedFacet,
  getFacetedColumns,
  getFacetedMemoDeps,
  resetFacetVerify,
  setCachedFacet,
  toFacetNumber,
  tryFusedFacetPass,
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
  const protoGetValue = rowCount ? getRowProtoGetValue(table) : undefined
  const cols = rowCount
    ? getFacetedColumns(table, columnId, protoGetValue !== undefined)
    : undefined
  if (!cols?.length) {
    resetFacetVerify(table)
    return undefined
  }
  const colCount = cols.length
  const isSingle = columnId !== '__global__' && colCount === 1
  const plainKey = isSingle ? cols[0]![1] : undefined
  const cacheKey = 'm:' + columnId

  if (plainKey !== undefined && protoGetValue !== undefined) {
    const hit = getCachedFacet(table, flatRows, cacheKey, plainKey, false)
    if (hit[0]) return hit[1] as [number, number] | undefined

    const fused = tryFusedFacetPass(table, flatRows, columnId, false)
    if (fused[0]) return fused[1] as [number, number] | undefined
  }

  const columnsVersion = getTableColumnsVersion(table)
  let facetedMinValue = Infinity
  let facetedMaxValue = -Infinity
  let foundAny = false
  let sawNonPlain = false

  if (plainKey !== undefined && protoGetValue !== undefined) {
    const allPlain =
      checkPlainRows(flatRows, columnsVersion, protoGetValue, columnId) === 1
    if (!allPlain) sawNonPlain = true
    for (let i = 0; i < rowCount; i++) {
      const row = flatRows[i]!
      const raw = allPlain
        ? (row.original as Record<string, unknown> | null | undefined)?.[
            plainKey
          ]
        : readRowPlainOrCachedValue(
            row,
            columnId,
            plainKey,
            columnsVersion,
            protoGetValue,
          )
      const value = typeof raw === 'number' ? raw : toFacetNumber(raw)
      if (value < facetedMinValue) facetedMinValue = value
      if (value > facetedMaxValue) facetedMaxValue = value
      if (value === value) foundAny = true
    }
  } else {
    for (let i = 0; i < rowCount; i++) {
      const row = flatRows[i]!
      const isPlainRow =
        protoGetValue !== undefined &&
        row.getValue === protoGetValue &&
        !hasOwn(row, '_valuesCache')
      if (!isPlainRow) sawNonPlain = true
      const orig = isPlainRow
        ? (row.original as Record<string, unknown> | null | undefined)
        : undefined
      for (let c = 0; c < colCount; c++) {
        const col = cols[c]!
        const raw =
          isPlainRow && col[1] !== undefined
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
  }

  resetFacetVerify(table, sawNonPlain ? flatRows : undefined)
  const res: [number, number] | undefined = foundAny
    ? [facetedMinValue, facetedMaxValue]
    : undefined
  if (plainKey !== undefined && protoGetValue !== undefined && !sawNonPlain) {
    setCachedFacet(table, flatRows, cacheKey, plainKey, res)
  }
  return res
}
