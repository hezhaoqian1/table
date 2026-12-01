import { makeStateUpdater } from '../../utils'
import { bindProtoAPIs, bindTableAPIs } from '../../core/internalCache'
import {
  column_clearSorting,
  column_getAutoSortDir,
  column_getAutoSortFn,
  column_getCanMultiSort,
  column_getCanSort,
  column_getFirstSortDir,
  column_getIsSorted,
  column_getNextSortingOrder,
  column_getSortFn,
  column_getSortIndex,
  column_getToggleSortingHandler,
  column_toggleSorting,
  getDefaultSortingState,
  table_autoResetSorting,
  table_resetSorting,
  table_setSorting,
} from './rowSortingFeature.utils'
import type { TableFeature } from '../../types/TableFeatures'

/**
 * Feature that adds row sorting state, defaults, and column/table sorting APIs.
 */
export const rowSortingFeature: TableFeature = {
  getInitialState(initialState) {
    return {
      sorting: getDefaultSortingState(),
      ...initialState,
    }
  },

  getDefaultColumnDef() {
    return {
      sortFn: 'auto',
      sortUndefined: 1,
    }
  },

  getDefaultTableOptions(table) {
    return {
      autoResetSorting: false,
      onSortingChange: makeStateUpdater('sorting', table),
      isMultiSortEvent: (e: unknown) => {
        return (e as MouseEvent).shiftKey
      },
    }
  },

  assignColumnPrototype(prototype) {
    bindProtoAPIs(prototype, {
      getAutoSortFn: column_getAutoSortFn,
      getAutoSortDir: column_getAutoSortDir,
      getSortFn: column_getSortFn,
      toggleSorting: column_toggleSorting,
      getFirstSortDir: column_getFirstSortDir,
      getNextSortingOrder: column_getNextSortingOrder,
      getCanSort: column_getCanSort,
      getCanMultiSort: column_getCanMultiSort,
      getIsSorted: column_getIsSorted,
      getSortIndex: column_getSortIndex,
      clearSorting: column_clearSorting,
      getToggleSortingHandler: column_getToggleSortingHandler,
    })
  },

  constructTableAPIs(table) {
    bindTableAPIs(table, {
      autoResetSorting: table_autoResetSorting,
      setSorting: table_setSorting,
      resetSorting: table_resetSorting,
    })
  },
}
