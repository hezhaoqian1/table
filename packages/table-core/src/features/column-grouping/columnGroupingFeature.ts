import {
  assignPrototypeAPIs,
  assignTableAPIs,
  makeObjectMap,
  makeStateUpdater,
} from '../../utils'
import { getTableColumnsVersion } from '../../core/internalCache'
import { orderColumns } from '../column-ordering/columnOrderingFeature.utils'
import {
  cell_getIsGrouped,
  cell_getIsPlaceholder,
  column_getCanGroup,
  column_getGroupedIndex,
  column_getIsGrouped,
  column_getToggleGroupingHandler,
  column_toggleGrouping,
  getDefaultGroupingState,
  row_getGroupingValue,
  row_getIsGrouped,
  table_resetGrouping,
  table_setGrouping,
} from './columnGroupingFeature.utils'
import type { TableFeature } from '../../types/TableFeatures'
import type { Row_ColumnGrouping } from './columnGroupingFeature.types'

/**
 * Feature that adds column grouping state and grouped row APIs.
 */
export const columnGroupingFeature: TableFeature = {
  getInitialState: (initialState) => {
    return {
      grouping: getDefaultGroupingState(),
      ...initialState,
    }
  },

  getDefaultTableOptions: (table) => {
    return {
      onGroupingChange: makeStateUpdater('grouping', table),
      groupedColumnMode: 'reorder',
    }
  },

  assignCellPrototype: (prototype, table) => {
    assignPrototypeAPIs('columnGroupingFeature', prototype, table, {
      cell_getIsGrouped: { fn: cell_getIsGrouped },
      cell_getIsPlaceholder: { fn: cell_getIsPlaceholder },
    })
  },

  assignColumnPrototype: (prototype, table) => {
    assignPrototypeAPIs('columnGroupingFeature', prototype, table, {
      column_toggleGrouping: { fn: column_toggleGrouping },
      column_getCanGroup: { fn: column_getCanGroup },
      column_getIsGrouped: { fn: column_getIsGrouped },
      column_getGroupedIndex: { fn: column_getGroupedIndex },
      column_getToggleGroupingHandler: { fn: column_getToggleGroupingHandler },
    })
  },

  assignRowPrototype: (prototype, table) => {
    assignPrototypeAPIs('columnGroupingFeature', prototype, table, {
      row_getIsGrouped: { fn: row_getIsGrouped },
      row_getGroupingValue: { fn: row_getGroupingValue },
    })
  },

  initRowInstanceData: (row) => {
    const groupingRow = row as typeof row & Partial<Row_ColumnGrouping>
    groupingRow._groupingValuesCache = makeObjectMap()
    groupingRow._groupingValuesCacheVersion =
      row._valuesCacheVersion ?? getTableColumnsVersion(row.table)
  },

  constructTableAPIs: (table) => {
    assignTableAPIs('columnGroupingFeature', table, {
      table_setGrouping: {
        fn: (updater) => table_setGrouping(table, updater),
      },
      table_resetGrouping: {
        fn: (defaultState) => table_resetGrouping(table, defaultState),
      },
      // Internal: leaf column ordering falls back to this when the column
      // ordering feature is not registered
      table__orderGroupedColumns: {
        fn: (columns) => orderColumns(table, columns),
      },
    })
  },
}
