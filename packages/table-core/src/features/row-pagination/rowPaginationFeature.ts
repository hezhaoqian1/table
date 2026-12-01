import { makeStateUpdater } from '../../utils'
import { bindTableAPIs } from '../../core/internalCache'
import {
  getDefaultPaginationState,
  table_autoResetPageIndex,
  table_firstPage,
  table_getCanLastPage,
  table_getCanNextPage,
  table_getCanPreviousPage,
  table_getPageCount,
  table_getPageOptions,
  table_getRowCount,
  table_lastPage,
  table_nextPage,
  table_previousPage,
  table_resetPageIndex,
  table_resetPageSize,
  table_resetPagination,
  table_setPageIndex,
  table_setPageSize,
  table_setPagination,
} from './rowPaginationFeature.utils'
import type { TableFeature } from '../../types/TableFeatures'

/**
 * Feature that adds pagination state and table APIs for page navigation.
 */
export const rowPaginationFeature: TableFeature = {
  getInitialState: (initialState) => {
    return {
      ...initialState,
      pagination: {
        ...getDefaultPaginationState(),
        ...initialState.pagination,
      },
    }
  },

  getDefaultTableOptions: (table) => {
    return {
      onPaginationChange: makeStateUpdater('pagination', table),
    }
  },

  constructTableAPIs: (table) => {
    bindTableAPIs(table, {
      autoResetPageIndex: table_autoResetPageIndex,
      setPagination: table_setPagination,
      resetPagination: table_resetPagination,
      setPageIndex: table_setPageIndex,
      resetPageIndex: table_resetPageIndex,
      setPageSize: table_setPageSize,
      getPageCount: table_getPageCount,
      resetPageSize: table_resetPageSize,
      getPageOptions: table_getPageOptions,
      getCanPreviousPage: table_getCanPreviousPage,
      getCanNextPage: table_getCanNextPage,
      getCanLastPage: table_getCanLastPage,
      previousPage: table_previousPage,
      nextPage: table_nextPage,
      firstPage: table_firstPage,
      lastPage: table_lastPage,
      getRowCount: table_getRowCount,
    })
  },
}
