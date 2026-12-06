import { tableMemo } from '../../utils'
import { forEachFacetValue, getFacetedMemoDeps } from './facetedMemoDeps'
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
      fn: (flatRows): Map<any, number> => {
        const out = new Map<unknown, number>()
        forEachFacetValue(table, columnId, flatRows, true, (value) => {
          out.set(value, (out.get(value) || 0) + 1)
        })
        return out
      },
    })
  }
}
