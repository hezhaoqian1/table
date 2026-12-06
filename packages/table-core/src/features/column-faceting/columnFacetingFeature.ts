import { bindProtoAPIs, bindTableAPIs } from '../../core/internalCache'
import {
  column_getFacetedMinMaxValues,
  column_getFacetedRowModel,
  column_getFacetedUniqueValues,
  table_getGlobalFacetedMinMaxValues,
  table_getGlobalFacetedRowModel,
  table_getGlobalFacetedUniqueValues,
} from './columnFacetingFeature.utils'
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
  assignColumnPrototype: (prototype) => {
    bindProtoAPIs(prototype, {
      getFacetedRowModel: column_getFacetedRowModel,
      getFacetedMinMaxValues: column_getFacetedMinMaxValues,
      getFacetedUniqueValues: column_getFacetedUniqueValues,
    })
  },

  constructTableAPIs: (table) => {
    bindTableAPIs(table, {
      getGlobalFacetedRowModel: table_getGlobalFacetedRowModel,
      getGlobalFacetedMinMaxValues: table_getGlobalFacetedMinMaxValues,
      getGlobalFacetedUniqueValues: table_getGlobalFacetedUniqueValues,
    })
  },
}
