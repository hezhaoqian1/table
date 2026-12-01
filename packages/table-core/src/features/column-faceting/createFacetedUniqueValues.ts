import { hasOwn, tableMemo } from '../../utils'
import {
  getRowProtoGetValue,
  getTableColumnsVersion,
  readRowPlainOrCachedValue,
} from '../../core/internalCache'
import {
  FACET_BOX_MAX,
  addFacetCount,
  computeSinglePlainUnique,
  dropActiveUniqueFacet,
  getCachedFacet,
  getFacetedColumns,
  getFacetedMemoDeps,
  getRowProtoGetUniqueValues,
  resetFacetVerify,
  setCachedFacet,
  tryFusedFacetPass,
} from './facetedMemoDeps'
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

function _createFacetedUniqueValues<
  TFeatures extends TableFeatures,
  TData extends RowData = any,
>(
  table: Table_Internal<TFeatures, TData>,
  columnId: string,
  flatRows: Array<Row<TFeatures, TData>>,
): Map<any, number> {
  const rowCount = flatRows.length
  const protoGetValue = rowCount ? getRowProtoGetValue(table) : undefined
  const cols = rowCount
    ? getFacetedColumns(table, columnId, protoGetValue !== undefined)
    : undefined
  if (!cols?.length) {
    resetFacetVerify(table)
    return new Map()
  }
  const colCount = cols.length
  const isSingle = columnId !== '__global__' && colCount === 1
  const singleCol = isSingle ? cols[0]! : undefined
  const plainKey = singleCol && !singleCol[2] ? singleCol[1] : undefined
  const cacheKey = 'u:' + columnId

  if (plainKey !== undefined && protoGetValue !== undefined) {
    const cached = getCachedFacet(table, flatRows, cacheKey, plainKey, true)
    if (cached[0]) return cached[1] as Map<unknown, number>

    const fused = tryFusedFacetPass(table, flatRows, columnId, true)
    if (fused[0]) return fused[1] as Map<unknown, number>
  }

  const columnsVersion = getTableColumnsVersion(table)
  const protoGetUnique = getRowProtoGetUniqueValues(table)

  let out: Map<unknown, number>
  let sawNonPlain = false
  if (plainKey !== undefined && protoGetValue !== undefined) {
    ;[out, sawNonPlain] = computeSinglePlainUnique(
      flatRows,
      columnId,
      plainKey,
      columnsVersion,
      protoGetValue,
      protoGetUnique,
    )
  } else {
    out = new Map<unknown, number>()
    for (let i = 0; i < rowCount; i++) {
      const row = flatRows[i]!
      const isPlainVC =
        protoGetValue !== undefined &&
        row.getValue === protoGetValue &&
        !hasOwn(row, '_valuesCache')
      const isStockUnique =
        protoGetUnique !== undefined &&
        row.getUniqueValues === protoGetUnique &&
        !hasOwn(row, '_uniqueValuesCache')
      if (!isPlainVC || !isStockUnique) sawNonPlain = true
      const orig = isPlainVC
        ? (row.original as Record<string, unknown> | null | undefined)
        : undefined
      for (let c = 0; c < colCount; c++) {
        const col = cols[c]!
        if (col[2] || !isStockUnique) {
          const values = row.getUniqueValues(col[0]) as
            | Array<unknown>
            | undefined
          if (!values) continue
          for (let j = 0; j < values.length; j++) addFacetCount(out, values[j])
        } else if (isPlainVC && col[1] !== undefined) {
          addFacetCount(out, orig?.[col[1]])
        } else {
          addFacetCount(
            out,
            readRowPlainOrCachedValue(
              row,
              col[0],
              col[1],
              columnsVersion,
              protoGetValue,
            ),
          )
        }
      }
    }
  }

  resetFacetVerify(table, sawNonPlain ? flatRows : undefined)
  if (isSingle) {
    if (plainKey === undefined || out.size > FACET_BOX_MAX) {
      dropActiveUniqueFacet(table, columnId)
    } else if (protoGetValue !== undefined && !sawNonPlain) {
      setCachedFacet(table, flatRows, cacheKey, plainKey, out)
    }
  }
  return out
}
