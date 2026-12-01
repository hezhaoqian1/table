import { makeStateUpdater } from '../../utils'
import {
  bindProtoAPIs,
  bindTableAPIs,
  defineLazyRowColumnFilters,
} from '../../core/internalCache'
import {
  column_getAutoFilterFn,
  column_getCanFilter,
  column_getFilterFn,
  column_getFilterIndex,
  column_getFilterValue,
  column_getIsFiltered,
  column_setFilterValue,
  getDefaultColumnFiltersState,
  table_resetColumnFilters,
  table_setColumnFilters,
} from './columnFilteringFeature.utils'
import type { TableFeature } from '../../types/TableFeatures'

/**
 * Feature that adds per-column filtering state, options, and column/table filter APIs.
 */
export const columnFilteringFeature: TableFeature = {
  getInitialState: (initialState) => {
    return {
      columnFilters: getDefaultColumnFiltersState(),
      ...initialState,
    }
  },

  getDefaultColumnDef: () => {
    return {
      filterFn: 'auto',
    }
  },

  getDefaultTableOptions: (table) => {
    return {
      onColumnFiltersChange: makeStateUpdater('columnFilters', table),
      filterFromLeafRows: false,
      maxLeafRowFilterDepth: 100,
    }
  },

  assignColumnPrototype: (prototype) => {
    bindProtoAPIs(prototype, {
      getAutoFilterFn: column_getAutoFilterFn,
      getFilterFn: column_getFilterFn,
      getCanFilter: column_getCanFilter,
      getIsFiltered: column_getIsFiltered,
      getFilterValue: column_getFilterValue,
      getFilterIndex: column_getFilterIndex,
      setFilterValue: column_setFilterValue,
    })
  },

  assignRowPrototype: (prototype, table) => {
    defineLazyRowColumnFilters(prototype, table)
  },

  constructTableAPIs: (table) => {
    bindTableAPIs(table, {
      setColumnFilters: table_setColumnFilters,
      resetColumnFilters: table_resetColumnFilters,
    })
  },
}
