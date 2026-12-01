import { makeObjectMap, makeStateUpdater } from '../../utils'
import {
  bindProtoAPIs,
  bindTableAPIs,
  defineLazyProp,
  getTableColumnsVersion,
} from '../../core/internalCache'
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

  assignCellPrototype: (prototype) => {
    bindProtoAPIs(prototype, {
      getIsGrouped: cell_getIsGrouped,
      getIsPlaceholder: cell_getIsPlaceholder,
    })
  },

  assignColumnPrototype: (prototype) => {
    bindProtoAPIs(prototype, {
      toggleGrouping: column_toggleGrouping,
      getCanGroup: column_getCanGroup,
      getIsGrouped: column_getIsGrouped,
      getGroupedIndex: column_getGroupedIndex,
      getToggleGroupingHandler: column_getToggleGroupingHandler,
    })
  },

  assignRowPrototype: (prototype, table) => {
    bindProtoAPIs(prototype, {
      getIsGrouped: row_getIsGrouped,
      getGroupingValue: row_getGroupingValue,
    })
    defineLazyProp(
      prototype,
      '_groupingValuesCache',
      (row: Partial<Row_ColumnGrouping>) => {
        row._groupingValuesCacheVersion = getTableColumnsVersion(table)
        return makeObjectMap()
      },
    )
  },

  constructTableAPIs: (table) => {
    // `_orderGroupedColumns` is internal fallback when columnOrderingFeature is absent
    bindTableAPIs(table, {
      setGrouping: table_setGrouping,
      resetGrouping: table_resetGrouping,
      _orderGroupedColumns: orderColumns,
    })
  },
}
