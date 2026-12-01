import { assignTableAPIs, makeStateUpdater } from '../../utils'
import { bindProtoAPIs, bindTableAPIs } from '../../core/internalCache'
import {
  column_getIndex,
  column_getIsFirstColumn,
  column_getIsLastColumn,
  getDefaultColumnOrderState,
  table_getColumnIndexes,
  table_getOrderColumnsFn,
  table_resetColumnOrder,
  table_setColumnOrder,
} from './columnOrderingFeature.utils'
import type { TableFeature } from '../../types/TableFeatures'

/**
 * Feature that adds column ordering state and APIs for ordering leaf columns.
 */
export const columnOrderingFeature: TableFeature = {
  getInitialState: (initialState) => {
    return {
      columnOrder: getDefaultColumnOrderState(),
      ...initialState,
    }
  },

  getDefaultTableOptions: (table) => {
    return {
      onColumnOrderChange: makeStateUpdater('columnOrder', table),
    }
  },

  assignColumnPrototype: (prototype) => {
    bindProtoAPIs(prototype, {
      getIndex: column_getIndex,
      getIsFirstColumn: column_getIsFirstColumn,
      getIsLastColumn: column_getIsLastColumn,
    })
  },

  constructTableAPIs: (table) => {
    bindTableAPIs(table, {
      setColumnOrder: table_setColumnOrder,
      resetColumnOrder: table_resetColumnOrder,
    })
    assignTableAPIs('columnOrderingFeature', table, {
      table_getColumnIndexes: {
        fn: () => table_getColumnIndexes(table),
        memoDeps: () => [
          table.options.columns,
          table.options.defaultColumn,
          table.atoms.columnOrder?.get(),
          table.atoms.columnPinning?.get(),
          table.atoms.columnVisibility?.get(),
          table.atoms.grouping?.get(),
          table.options.groupedColumnMode,
        ],
      },
      table_getOrderColumnsFn: {
        fn: () => table_getOrderColumnsFn(table),
        memoDeps: () => [
          table.atoms.columnOrder?.get(),
          table.atoms.grouping?.get(),
          table.options.groupedColumnMode,
        ],
      },
    })
  },
}
