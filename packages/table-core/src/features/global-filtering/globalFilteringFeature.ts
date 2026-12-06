import { makeStateUpdater } from '../../utils'
import {
  bindProtoAPIs,
  bindTableAPIs,
  defineLazyRowColumnFilters,
  getFirstColumnValue,
} from '../../core/internalCache'
import {
  column_getCanGlobalFilter,
  table_getGlobalAutoFilterFn,
  table_getGlobalFilterFn,
  table_resetGlobalFilter,
  table_setGlobalFilter,
} from './globalFilteringFeature.utils'
import type { TableFeature } from '../../types/TableFeatures'

/**
 * Feature that adds global filtering state, defaults, and global filter APIs.
 */
export const globalFilteringFeature: TableFeature = {
  getInitialState: (initialState) => {
    return {
      globalFilter: undefined,
      ...initialState,
    }
  },

  getDefaultTableOptions: (table) => {
    return {
      onGlobalFilterChange: makeStateUpdater('globalFilter', table),
      globalFilterFn: 'auto',
      getColumnCanGlobalFilter: (column) => {
        if (
          (column.columnDef as { enableGlobalFilter?: boolean })
            .enableGlobalFilter === true
        ) {
          return true
        }

        if (!column.accessorFn) {
          return false
        }

        const value = getFirstColumnValue(table, column)
        return typeof value === 'string' || typeof value === 'number'
      },
    }
  },

  assignColumnPrototype: (prototype) => {
    bindProtoAPIs(prototype, {
      getCanGlobalFilter: column_getCanGlobalFilter,
    })
  },

  assignRowPrototype: (prototype, table) => {
    defineLazyRowColumnFilters(prototype, table)
  },

  constructTableAPIs: (table) => {
    bindTableAPIs(table, {
      getGlobalAutoFilterFn: table_getGlobalAutoFilterFn,
      getGlobalFilterFn: table_getGlobalFilterFn,
      setGlobalFilter: table_setGlobalFilter,
      resetGlobalFilter: table_resetGlobalFilter,
    })
  },
}
