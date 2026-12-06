import {
  assignPrototypeAPIs,
  assignTableAPIs,
  makeStateUpdater,
} from '../../utils'
import {
  bindProtoAPIs,
  bindTableAPIs,
  getCachedRowCells,
} from '../../core/internalCache'
import {
  column_getCanHide,
  column_getIsVisible,
  column_getToggleVisibilityHandler,
  column_toggleVisibility,
  getDefaultColumnVisibilityState,
  row_getVisibleCells,
  row_getVisibleCellsByColumnId,
  table_getIsAllColumnsVisible,
  table_getIsSomeColumnsVisible,
  table_getToggleAllColumnsVisibilityHandler,
  table_getVisibleFlatColumns,
  table_getVisibleLeafColumns,
  table_resetColumnVisibility,
  table_setColumnVisibility,
  table_toggleAllColumnsVisible,
} from './columnVisibilityFeature.utils'
import type { TableFeature, TableFeatures } from '../../types/TableFeatures'
import type { Row } from '../../types/Row'
import type { RowData } from '../../types/type-utils'

function getVisCached<
  TFeatures extends TableFeatures,
  TData extends RowData,
  T,
>(row: Row<TFeatures, TData>, byId: boolean): T {
  const rowTable = row.table
  return getCachedRowCells(
    row,
    byId ? 'vb' : 'vc',
    row.getAllCells(),
    byId ? undefined : rowTable.atoms.columnPinning?.get(),
    rowTable.atoms.columnVisibility?.get(),
    () =>
      (byId
        ? row_getVisibleCellsByColumnId(row)
        : row_getVisibleCells(row)) as T,
  )
}

/**
 * Feature that adds column visibility state and APIs for hiding and showing columns.
 */
export const columnVisibilityFeature: TableFeature = {
  getInitialState: (initialState) => {
    return {
      columnVisibility: getDefaultColumnVisibilityState(),
      ...initialState,
    }
  },

  getDefaultTableOptions: (table) => {
    return {
      onColumnVisibilityChange: makeStateUpdater('columnVisibility', table),
    }
  },

  assignColumnPrototype: (prototype, table) => {
    assignPrototypeAPIs('columnVisibilityFeature', prototype, table, {
      column_getIsVisible: {
        fn: (column) => column_getIsVisible(column),
        memoDeps: (column) => [
          table.options.columns,
          table.atoms.columnVisibility?.get(),
          column.columns,
        ],
      },
    })
    bindProtoAPIs(prototype, {
      getCanHide: column_getCanHide,
      getToggleVisibilityHandler: column_getToggleVisibilityHandler,
      toggleVisibility: column_toggleVisibility,
    })
  },

  assignRowPrototype: (prototype) => {
    bindProtoAPIs(prototype, {
      getVisibleCells: (row: Row<TableFeatures, RowData>) =>
        getVisCached(row, false),
      getVisibleCellsByColumnId: (row: Row<TableFeatures, RowData>) =>
        getVisCached(row, true),
    })
  },

  constructTableAPIs: (table) => {
    bindTableAPIs(table, {
      setColumnVisibility: table_setColumnVisibility,
      resetColumnVisibility: table_resetColumnVisibility,
      toggleAllColumnsVisible: table_toggleAllColumnsVisible,
      getIsAllColumnsVisible: table_getIsAllColumnsVisible,
      getIsSomeColumnsVisible: table_getIsSomeColumnsVisible,
      getToggleAllColumnsVisibilityHandler:
        table_getToggleAllColumnsVisibilityHandler,
    })
    assignTableAPIs('columnVisibilityFeature', table, {
      table_getVisibleFlatColumns: {
        fn: () => table_getVisibleFlatColumns(table),
        memoDeps: () => [
          table.getAllFlatColumns(),
          table.atoms.columnVisibility?.get(),
        ],
      },
      table_getVisibleLeafColumns: {
        fn: () => table_getVisibleLeafColumns(table),
        memoDeps: () => [
          table.getAllLeafColumns(),
          table.atoms.columnVisibility?.get(),
        ],
      },
    })
  },
}
