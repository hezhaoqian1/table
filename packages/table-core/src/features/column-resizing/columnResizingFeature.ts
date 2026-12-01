import { makeStateUpdater } from '../../utils'
import { bindProtoAPIs, bindTableAPIs } from '../../core/internalCache'
import {
  column_getCanResize,
  column_getIsResizing,
  getDefaultColumnResizingState,
  header_getResizeHandler,
  table_resetHeaderSizeInfo,
  table_setColumnResizing,
} from './columnResizingFeature.utils'
import type { TableFeature } from '../../types/TableFeatures'

/**
 * Feature that adds column resizing state, options, and resize handlers.
 */
export const columnResizingFeature: TableFeature = {
  getInitialState: (initialState) => {
    return {
      columnResizing: getDefaultColumnResizingState(),
      ...initialState,
    }
  },

  getDefaultTableOptions: (table) => {
    return {
      columnResizeMode: 'onEnd',
      columnResizeDirection: 'ltr',
      onColumnResizingChange: makeStateUpdater('columnResizing', table),
    }
  },

  assignColumnPrototype: (prototype) => {
    bindProtoAPIs(prototype, {
      getCanResize: column_getCanResize,
      getIsResizing: column_getIsResizing,
    })
  },

  assignHeaderPrototype: (prototype) => {
    bindProtoAPIs(prototype, {
      getResizeHandler: header_getResizeHandler,
    })
  },

  constructTableAPIs: (table) => {
    bindTableAPIs(table, {
      setColumnResizing: table_setColumnResizing,
      resetHeaderSizeInfo: table_resetHeaderSizeInfo,
    })
  },
}
