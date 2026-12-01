import {
  assignPrototypeAPIs,
  assignTableAPIs,
  makeStateUpdater,
} from '../../utils'
import {
  column_getAfter,
  column_getSize,
  column_getStart,
  column_resetSize,
  getDefaultColumnSizingColumnDef,
  getDefaultColumnSizingState,
  header_getSize,
  header_getStart,
  table_getCenterTotalSize,
  table_getColumnOffsets,
  table_getEndTotalSize,
  table_getStartTotalSize,
  table_getTotalSize,
  table_resetColumnSizing,
  table_setColumnSizing,
} from './columnSizingFeature.utils'
import type { TableFeature } from '../../types/TableFeatures'

/**
 * Feature that adds column sizing state, defaults, and size measurement APIs.
 */
export const columnSizingFeature: TableFeature = {
  getInitialState: (initialState) => {
    return {
      columnSizing: getDefaultColumnSizingState(),
      ...initialState,
    }
  },

  getDefaultColumnDef: () => {
    return getDefaultColumnSizingColumnDef()
  },

  getDefaultTableOptions: (table) => {
    return {
      onColumnSizingChange: makeStateUpdater('columnSizing', table),
    }
  },

  assignColumnPrototype: (prototype, table) => {
    assignPrototypeAPIs('columnSizingFeature', prototype, table, {
      // O(1) lookups / arithmetic, so avoid per-column memo overhead
      column_getSize: { fn: column_getSize },
      column_getStart: { fn: column_getStart },
      column_getAfter: { fn: column_getAfter },
      column_resetSize: { fn: column_resetSize },
    })
  },

  assignHeaderPrototype: (prototype, table) => {
    assignPrototypeAPIs('columnSizingFeature', prototype, table, {
      header_getSize: { fn: header_getSize },
      header_getStart: { fn: header_getStart },
    })
  },

  constructTableAPIs: (table) => {
    assignTableAPIs('columnSizingFeature', table, {
      table_getColumnOffsets: {
        fn: () => table_getColumnOffsets(table),
      },
      table_setColumnSizing: {
        fn: (updater) => table_setColumnSizing(table, updater),
      },
      table_resetColumnSizing: {
        fn: (defaultState) => table_resetColumnSizing(table, defaultState),
      },
      table_getTotalSize: {
        fn: () => table_getTotalSize(table),
      },
      table_getStartTotalSize: {
        fn: () => table_getStartTotalSize(table),
      },
      table_getCenterTotalSize: {
        fn: () => table_getCenterTotalSize(table),
      },
      table_getEndTotalSize: {
        fn: () => table_getEndTotalSize(table),
      },
    })
  },
}
