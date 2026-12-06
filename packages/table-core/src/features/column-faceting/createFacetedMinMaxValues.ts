import { tableMemo } from '../../utils'
import {
  forEachFacetValue,
  getFacetedMemoDeps,
  toFacetNumber,
} from './facetedMemoDeps'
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
      table,
      fnName: 'table.getFacetedMinMaxValues',
      memoDeps: () => getFacetedMemoDeps(table, columnId),
      fn: (flatRows): undefined | [number, number] => {
        let facetedMinValue = Infinity
        let facetedMaxValue = -Infinity
        forEachFacetValue(table, columnId, flatRows, false, (raw) => {
          const value = toFacetNumber(raw)
          if (value < facetedMinValue) facetedMinValue = value
          if (value > facetedMaxValue) facetedMaxValue = value
        })
        return facetedMinValue <= facetedMaxValue
          ? [facetedMinValue, facetedMaxValue]
          : undefined
      },
    })
  }
}
