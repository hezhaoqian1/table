import { assignPrototypeAPIs, assignTableAPIs } from '../../utils'
import { markStockFn } from '../../core/internalCache'
import {
  column_getFacetedMinMaxValues,
  column_getFacetedRowModel,
  column_getFacetedUniqueValues,
} from './columnFacetingFeature.utils'
import { globalFacetCol } from './facetedMemoDeps'
import type { TableFeature } from '../../types/TableFeatures'

/**
 * Feature that derives faceted row models, unique values, and min/max values for filters.
 *
 * These APIs are deliberately not memoized at this layer: the stock
 * `createFaceted*` factories memoize internally (like every other stock row
 * model), and an extra memo layer here would freeze custom factories whose
 * data changes independently of the faceted row model. Custom factories own
 * their memoization.
 */
export const columnFacetingFeature: TableFeature = {
  assignColumnPrototype: (prototype, table) => {
    assignPrototypeAPIs('columnFacetingFeature', prototype, table, {
      column_getFacetedRowModel: {
        fn: (column) => column_getFacetedRowModel(column, column.table),
      },
      column_getFacetedMinMaxValues: {
        fn: (column) => column_getFacetedMinMaxValues(column, column.table),
      },
      column_getFacetedUniqueValues: {
        fn: (column) => column_getFacetedUniqueValues(column, column.table),
      },
    })
    markStockFn(prototype.getFacetedRowModel as object)
  },

  constructTableAPIs: (table) => {
    assignTableAPIs('columnFacetingFeature', table, {
      table_getGlobalFacetedRowModel: {
        fn: () => column_getFacetedRowModel(globalFacetCol as never, table),
      },
      table_getGlobalFacetedMinMaxValues: {
        fn: () => column_getFacetedMinMaxValues(globalFacetCol as never, table),
      },
      table_getGlobalFacetedUniqueValues: {
        fn: () => column_getFacetedUniqueValues(globalFacetCol as never, table),
      },
    })
  },
}
