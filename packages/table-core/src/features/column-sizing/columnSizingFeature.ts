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
import type { TableFeature, TableFeatures } from '../../types/TableFeatures'
import type { Table_Internal } from '../../types/Table'
import type { RowData } from '../../types/type-utils'

function getLayoutMemoDeps<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  return [
    table.options.columns,
    table.options.defaultColumn,
    table.atoms.columnSizing?.get(),
    table.atoms.columnOrder?.get(),
    table.atoms.columnPinning?.get(),
    table.atoms.columnVisibility?.get(),
    table.atoms.grouping?.get(),
    table.options.groupedColumnMode,
  ]
}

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
      header_getStart: {
        fn: (header) => header_getStart(header),
        memoDeps: () => getLayoutMemoDeps(table),
      },
    })
  },

  constructTableAPIs: (table) => {
    const totalSizeDeps = () => [
      table.atoms.columnSizing?.get(),
      table.getHeaderGroups(),
    ]
    assignTableAPIs('columnSizingFeature', table, {
      table_getColumnOffsets: {
        fn: () => table_getColumnOffsets(table),
        memoDeps: () => getLayoutMemoDeps(table),
      },
      table_setColumnSizing: {
        fn: (updater) => table_setColumnSizing(table, updater),
      },
      table_resetColumnSizing: {
        fn: (defaultState) => table_resetColumnSizing(table, defaultState),
      },
      table_getTotalSize: {
        fn: () => table_getTotalSize(table),
        memoDeps: totalSizeDeps,
      },
      table_getStartTotalSize: {
        fn: () => table_getStartTotalSize(table),
        memoDeps: totalSizeDeps,
      },
      table_getCenterTotalSize: {
        fn: () => table_getCenterTotalSize(table),
        memoDeps: totalSizeDeps,
      },
      table_getEndTotalSize: {
        fn: () => table_getEndTotalSize(table),
        memoDeps: totalSizeDeps,
      },
    })
  },
}
