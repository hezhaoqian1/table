import { makeStateUpdater } from '../../utils'
import { bindProtoAPIs, bindTableAPIs } from '../../core/internalCache'
import {
  getDefaultExpandedState,
  row_getCanExpand,
  row_getIsAllParentsExpanded,
  row_getIsExpanded,
  row_getToggleExpandedHandler,
  row_toggleExpanded,
  table_autoResetExpanded,
  table_getCanSomeRowsExpand,
  table_getExpandedDepth,
  table_getIsAllRowsExpanded,
  table_getIsSomeRowsExpanded,
  table_getToggleAllRowsExpandedHandler,
  table_resetExpanded,
  table_setExpanded,
  table_toggleAllRowsExpanded,
} from './rowExpandingFeature.utils'
import { expandRows } from './createExpandedRowModel'
import type { TableFeature } from '../../types/TableFeatures'

/**
 * Feature that adds row expansion state and APIs for expandable row trees.
 */
export const rowExpandingFeature: TableFeature = {
  getInitialState: (initialState) => {
    return {
      expanded: getDefaultExpandedState(),
      ...initialState,
    }
  },

  getDefaultTableOptions: (table) => {
    return {
      onExpandedChange: makeStateUpdater('expanded', table),
      paginateExpandedRows: true,
    }
  },

  assignRowPrototype: (prototype) => {
    bindProtoAPIs(prototype, {
      toggleExpanded: row_toggleExpanded,
      getIsExpanded: row_getIsExpanded,
      getCanExpand: row_getCanExpand,
      getIsAllParentsExpanded: row_getIsAllParentsExpanded,
      getToggleExpandedHandler: row_getToggleExpandedHandler,
    })
  },

  constructTableAPIs: (table) => {
    bindTableAPIs(table, {
      autoResetExpanded: table_autoResetExpanded,
      setExpanded: table_setExpanded,
      toggleAllRowsExpanded: table_toggleAllRowsExpanded,
      resetExpanded: table_resetExpanded,
      getCanSomeRowsExpand: table_getCanSomeRowsExpand,
      getToggleAllRowsExpandedHandler: table_getToggleAllRowsExpandedHandler,
      getIsSomeRowsExpanded: table_getIsSomeRowsExpanded,
      getIsAllRowsExpanded: table_getIsAllRowsExpanded,
      getExpandedDepth: table_getExpandedDepth,
    })
    // Internal: row display order and the paginated row model expand rows
    // through this
    ;(table as unknown as Record<string, unknown>)._expandRows = expandRows
  },
}
