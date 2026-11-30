import {
  assignPrototypeAPIs,
  assignTableAPIs,
  makeStateUpdater,
} from '../../utils'
import { getRowCellCacheEntry } from '../../core/internalCache'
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
  const allCells = row.getAllCells()
  const pin = byId ? undefined : rowTable.atoms.columnPinning?.get()
  const vis = rowTable.atoms.columnVisibility?.get()
  const entry = getRowCellCacheEntry(rowTable, row) as unknown as {
    vc?: [unknown, unknown, unknown, unknown]
    vb?: [unknown, unknown, unknown, unknown]
  }
  const slot = byId
    ? (entry.vb ??= [undefined, undefined, undefined, undefined])
    : (entry.vc ??= [undefined, undefined, undefined, undefined])
  if (slot[0] && slot[1] === allCells && slot[2] === pin && slot[3] === vis) {
    return slot[0] as T
  }
  slot[1] = allCells
  slot[2] = pin
  slot[3] = vis
  return (slot[0] = byId
    ? row_getVisibleCellsByColumnId(row)
    : row_getVisibleCells(row)) as T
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
      column_getCanHide: { fn: column_getCanHide },
      column_getToggleVisibilityHandler: {
        fn: column_getToggleVisibilityHandler,
      },
      column_toggleVisibility: { fn: column_toggleVisibility },
    })
  },

  assignRowPrototype: (prototype, table) => {
    assignPrototypeAPIs('columnVisibilityFeature', prototype, table, {
      row_getVisibleCells: {
        fn: (row) =>
          getVisCached<
            typeof table extends { _features: infer F extends TableFeatures }
              ? F
              : TableFeatures,
            RowData,
            ReturnType<typeof row_getVisibleCells>
          >(row, false),
      },
      row_getVisibleCellsByColumnId: {
        fn: (row) =>
          getVisCached<
            typeof table extends { _features: infer F extends TableFeatures }
              ? F
              : TableFeatures,
            RowData,
            ReturnType<typeof row_getVisibleCellsByColumnId>
          >(row, true),
      },
    })
  },

  constructTableAPIs: (table) => {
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
      table_setColumnVisibility: {
        fn: (updater) => table_setColumnVisibility(table, updater),
      },
      table_resetColumnVisibility: {
        fn: (defaultState) => table_resetColumnVisibility(table, defaultState),
      },
      table_toggleAllColumnsVisible: {
        fn: (value) => table_toggleAllColumnsVisible(table, value),
      },
      table_getIsAllColumnsVisible: {
        fn: () => table_getIsAllColumnsVisible(table),
      },
      table_getIsSomeColumnsVisible: {
        fn: () => table_getIsSomeColumnsVisible(table),
      },
      table_getToggleAllColumnsVisibilityHandler: {
        fn: () => table_getToggleAllColumnsVisibilityHandler(table),
      },
    })
  },
}
