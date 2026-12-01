import { makeStateUpdater } from '../../utils'
import { bindProtoAPIs, bindTableAPIs } from '../../core/internalCache'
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

  assignColumnPrototype: (prototype) => {
    // O(1) lookups / arithmetic, so avoid per-column memo overhead
    bindProtoAPIs(prototype, {
      getSize: column_getSize,
      getStart: column_getStart,
      getAfter: column_getAfter,
      resetSize: column_resetSize,
    })
  },

  assignHeaderPrototype: (prototype) => {
    bindProtoAPIs(prototype, {
      getSize: header_getSize,
      getStart: header_getStart,
    })
  },

  constructTableAPIs: (table) => {
    bindTableAPIs(table, {
      getColumnOffsets: table_getColumnOffsets,
      setColumnSizing: table_setColumnSizing,
      resetColumnSizing: table_resetColumnSizing,
      getTotalSize: table_getTotalSize,
      getStartTotalSize: table_getStartTotalSize,
      getCenterTotalSize: table_getCenterTotalSize,
      getEndTotalSize: table_getEndTotalSize,
    })
  },
}
