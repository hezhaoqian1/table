import { hasOwn, tableMemo } from '../../utils'
import { readRowPlainOrCachedValue } from '../../core/internalCache'
import { getFacetedMemoDeps, prepareFacetScan } from './facetedMemoDeps'
import type { Table, Table_Internal } from '../../types/Table'
import type { TableFeatures } from '../../types/TableFeatures'
import type { RowData } from '../../types/type-utils'

function addMapCount(map: Map<unknown, number>, value: unknown): void {
  const prev = map.get(value)
  map.set(value, prev === undefined ? 1 : prev + 1)
}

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
      fn: (flatRows): Map<any, number> => {
        const rowCount = flatRows.length
        const scan = rowCount
          ? prepareFacetScan(table, columnId, flatRows, true)
          : undefined
        if (!scan) return new Map()

        const [
          cols,
          columnsVersion,
          protoGetValue,
          allPlainVC,
          protoGetUnique,
        ] = scan
        const colCount = cols.length

        const out = new Map<unknown, number>()
        for (let i = 0; i < rowCount; i++) {
          const row = flatRows[i]!
          const isStockUnique =
            protoGetUnique !== undefined &&
            row.getUniqueValues === protoGetUnique &&
            !hasOwn(row, '_uniqueValuesCache')
          const orig = allPlainVC
            ? (row.original as Record<string, unknown> | null | undefined)
            : undefined
          for (let c = 0; c < colCount; c++) {
            const col = cols[c]!
            if (col[2] || !isStockUnique) {
              const values = row.getUniqueValues(col[0]) as
                Array<unknown> | undefined
              if (!values) continue
              for (let j = 0; j < values.length; j++) {
                addMapCount(out, values[j])
              }
            } else {
              addMapCount(
                out,
                allPlainVC && col[1] !== undefined
                  ? orig?.[col[1]]
                  : readRowPlainOrCachedValue(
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
        return out
      },
    })
  }
}
