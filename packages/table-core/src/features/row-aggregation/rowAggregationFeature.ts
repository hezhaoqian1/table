import { assignPrototypeAPIs } from '../../utils'
import { bindProtoAPIs } from '../../core/internalCache'
import {
  aggregateColumnValue,
  cell_getIsAggregated,
  column_getAggregationFns,
  column_getAggregationValue,
  column_getAutoAggregationFn,
  formatAggregatedCellValue,
} from './rowAggregationFeature.utils'
import type { TableFeature } from '../../types/TableFeatures'

/**
 * Independent aggregation feature for grouped values and root/custom-row totals.
 */
export const rowAggregationFeature: TableFeature = {
  getDefaultColumnDef: () => ({
    aggregatedCell: ({ column, getValue }: any) =>
      formatAggregatedCellValue(getValue(), column.columnDef.aggregationFn),
    aggregationFn: 'auto',
    maxAggregationDepth: 0,
  }),

  getDefaultTableOptions: () => ({
    manualAggregation: false,
  }),

  assignCellPrototype: (prototype) => {
    bindProtoAPIs(prototype, {
      getIsAggregated: cell_getIsAggregated,
    })
  },

  assignColumnPrototype: (prototype, table) => {
    bindProtoAPIs(prototype, {
      getAggregationFns: column_getAggregationFns,
      getAggregationValue: column_getAggregationValue,
    })
    assignPrototypeAPIs('rowAggregationFeature', prototype, table, {
      column_getAutoAggregationFn: {
        fn: column_getAutoAggregationFn,
        memoDeps: (column) => [
          column.table.getCoreRowModel(),
          column.table._rowModelFns.aggregationFns,
        ],
      },
    })
  },

  constructTableAPIs: (table) => {
    // Internal: the grouped row model aggregates through this, so tables
    // that group without this feature don't bundle the executor
    ;(table as unknown as Record<string, unknown>)._aggregateColumnValue =
      aggregateColumnValue
  },
}
