import { assignTableAPIs, makeStateUpdater } from '../../utils'
import { bindProtoAPIs, bindTableAPIs } from '../../core/internalCache'
import {
  getDefaultRowSelectionState,
  row_getCanMultiSelect,
  row_getCanSelect,
  row_getCanSelectSubRows,
  row_getIsAllSubRowsSelected,
  row_getIsSelected,
  row_getIsSomeSelected,
  row_getToggleSelectedHandler,
  row_toggleSelected,
  table_getFilteredSelectedRowModel,
  table_getGroupedSelectedRowModel,
  table_getIsAllPageRowsSelected,
  table_getIsAllRowsSelected,
  table_getIsSomePageRowsSelected,
  table_getIsSomeRowsSelected,
  table_getPreSelectedRowModel,
  table_getSelectedRowIds,
  table_getSelectedRowModel,
  table_getToggleAllPageRowsSelectedHandler,
  table_getToggleAllRowsSelectedHandler,
  table_resetRowSelection,
  table_setRowSelection,
  table_toggleAllPageRowsSelected,
  table_toggleAllRowsSelected,
} from './rowSelectionFeature.utils'
import type { TableFeature } from '../../types/TableFeatures'

/**
 * Feature that adds row selection state and APIs for row and page selection.
 */
export const rowSelectionFeature: TableFeature = {
  initTableInstanceData: (table) => {
    table._lastSelectedRowId = null
  },

  resetTableInstanceData: (table) => {
    table._lastSelectedRowId = null
  },

  getInitialState: (initialState) => {
    return {
      rowSelection: getDefaultRowSelectionState(),
      ...initialState,
    }
  },

  getDefaultTableOptions: (table) => {
    return {
      onRowSelectionChange: makeStateUpdater('rowSelection', table),
      enableRowSelection: true,
      enableMultiRowSelection: true,
      enableRowRangeSelection: true,
      enableSubRowSelection: true,
      isRowRangeSelectionEvent: (event) => {
        const rangeEvent = event as {
          shiftKey?: boolean
          nativeEvent?: { shiftKey?: boolean }
        }
        return Boolean(rangeEvent.shiftKey || rangeEvent.nativeEvent?.shiftKey)
      },
    }
  },

  assignRowPrototype: (prototype) => {
    bindProtoAPIs(prototype, {
      toggleSelected: row_toggleSelected,
      getIsSelected: row_getIsSelected,
      getIsSomeSelected: row_getIsSomeSelected,
      getIsAllSubRowsSelected: row_getIsAllSubRowsSelected,
      getCanSelect: row_getCanSelect,
      getCanSelectSubRows: row_getCanSelectSubRows,
      getCanMultiSelect: row_getCanMultiSelect,
      getToggleSelectedHandler: row_getToggleSelectedHandler,
    })
  },

  constructTableAPIs: (table) => {
    const sel = () => table.atoms.rowSelection?.get()
    const selOnly = () => [sel()]
    const selModel = (get: () => unknown) => () => [sel(), get()]
    const selAllDeps = (get: () => unknown) => () => [
      sel(),
      get(),
      table.options.enableRowSelection,
      table.options.enableSubRowSelection,
    ]
    bindTableAPIs(table, {
      setRowSelection: table_setRowSelection,
      resetRowSelection: table_resetRowSelection,
      toggleAllRowsSelected: table_toggleAllRowsSelected,
      toggleAllPageRowsSelected: table_toggleAllPageRowsSelected,
      getPreSelectedRowModel: table_getPreSelectedRowModel,
      getToggleAllRowsSelectedHandler: table_getToggleAllRowsSelectedHandler,
      getToggleAllPageRowsSelectedHandler:
        table_getToggleAllPageRowsSelectedHandler,
    })
    assignTableAPIs('rowSelectionFeature', table, {
      table_getSelectedRowModel: {
        fn: () => table_getSelectedRowModel(table),
        memoDeps: selModel(() => table.getCoreRowModel()),
      },
      table_getFilteredSelectedRowModel: {
        fn: () => table_getFilteredSelectedRowModel(table),
        memoDeps: selModel(() => table.getFilteredRowModel()),
      },
      table_getGroupedSelectedRowModel: {
        fn: () => table_getGroupedSelectedRowModel(table),
        memoDeps: selModel(() => table.getSortedRowModel()),
      },
      table_getSelectedRowIds: {
        fn: () => table_getSelectedRowIds(table),
        memoDeps: selOnly,
      },
      table_getIsAllRowsSelected: {
        fn: () => table_getIsAllRowsSelected(table),
        memoDeps: selAllDeps(() => table.getFilteredRowModel()),
      },
      table_getIsAllPageRowsSelected: {
        fn: () => table_getIsAllPageRowsSelected(table),
        memoDeps: selAllDeps(() => table.getPaginatedRowModel()),
      },
      table_getIsSomeRowsSelected: {
        fn: () => table_getIsSomeRowsSelected(table),
        memoDeps: selOnly,
      },
      table_getIsSomePageRowsSelected: {
        fn: () => table_getIsSomePageRowsSelected(table),
        memoDeps: () => [
          sel(),
          table.getPaginatedRowModel(),
          table.options.enableRowSelection,
        ],
      },
    })
  },
}
