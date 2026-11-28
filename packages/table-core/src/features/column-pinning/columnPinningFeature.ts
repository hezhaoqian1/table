import {
  assignPrototypeAPIs,
  assignTableAPIs,
  callMemoOrStaticFn,
  makeStateUpdater,
} from '../../utils'
import { getVisibleLeafColumns } from '../../core/featureStubs'
import { getRowCellCacheEntry } from '../../core/internalCache'
import {
  column_getCanPin,
  column_getIsPinned,
  column_getPinnedIndex,
  column_pin,
  row_getCenterVisibleCells,
  row_getEndVisibleCells,
  row_getStartVisibleCells,
  table_getCenterFlatHeaders,
  table_getCenterFooterGroups,
  table_getCenterHeaderGroups,
  table_getCenterLeafColumns,
  table_getCenterLeafHeaders,
  table_getCenterVisibleLeafColumns,
  table_getEndFlatHeaders,
  table_getEndFooterGroups,
  table_getEndHeaderGroups,
  table_getEndLeafColumns,
  table_getEndLeafHeaders,
  table_getEndVisibleLeafColumns,
  table_getIsSomeColumnsPinned,
  table_getPinnedLeafColumns,
  table_getPinnedVisibleLeafColumns,
  table_getStartFlatHeaders,
  table_getStartFooterGroups,
  table_getStartHeaderGroups,
  table_getStartLeafColumns,
  table_getStartLeafHeaders,
  table_getStartVisibleLeafColumns,
  table_resetColumnPinning,
  table_setColumnPinning,
} from './columnPinningFeature.utils'
import { orderByColumnPinning } from './orderByColumnPinning'
import type { TableFeature, TableFeatures } from '../../types/TableFeatures'
import type { Row } from '../../types/Row'
import type { RowData } from '../../types/type-utils'

function getPinnedCellsCached<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(row: Row<TFeatures, TData>, isEnd: boolean) {
  const rowTable = row.table
  const pin = rowTable.atoms.columnPinning?.get()
  const ids = isEnd ? pin?.end : pin?.start
  const allCells = ids?.length ? row.getAllCells() : undefined
  const entry = getRowCellCacheEntry(rowTable, row)
  const slot = isEnd
    ? (entry.e ?? (entry.e = [undefined, undefined, undefined, undefined]))
    : (entry.s ?? (entry.s = [undefined, undefined, undefined, undefined]))
  if (!allCells) {
    if (slot[0] && slot[2] === 0) {
      return slot[0] as ReturnType<typeof row_getStartVisibleCells>
    }
    slot[1] = slot[3] = undefined
    slot[2] = 0
    return (slot[0] = isEnd
      ? row_getEndVisibleCells(row)
      : row_getStartVisibleCells(row))
  }
  const vis = rowTable.atoms.columnVisibility?.get()
  if (slot[0] && slot[1] === allCells && slot[2] === ids && slot[3] === vis) {
    return slot[0] as ReturnType<typeof row_getStartVisibleCells>
  }
  slot[1] = allCells
  slot[2] = ids
  slot[3] = vis
  return (slot[0] = isEnd
    ? row_getEndVisibleCells(row)
    : row_getStartVisibleCells(row))
}

/**
 * Feature that adds column pinning state and APIs for logical start, center,
 * and end regions.
 *
 * In LTR languages/layouts, start usually corresponds to left and end to
 * right. In RTL languages/layouts, start usually corresponds to right and end
 * to left.
 */
export const columnPinningFeature: TableFeature = {
  getInitialState: (initialState) => {
    return {
      ...initialState,
      columnPinning: {
        start: initialState.columnPinning?.start ?? [],
        end: initialState.columnPinning?.end ?? [],
      },
    }
  },

  getDefaultTableOptions: (table) => {
    return {
      onColumnPinningChange: makeStateUpdater('columnPinning', table),
    }
  },

  assignColumnPrototype: (prototype, table) => {
    assignPrototypeAPIs('columnPinningFeature', prototype, table, {
      column_pin: {
        fn: (column, position) => column_pin(column, position),
      },
      column_getCanPin: {
        fn: (column) => column_getCanPin(column),
      },
      column_getPinnedIndex: {
        fn: (column) => column_getPinnedIndex(column),
      },
      column_getIsPinned: {
        fn: (column) => column_getIsPinned(column),
      },
    })
  },

  assignRowPrototype: (prototype, table) => {
    assignPrototypeAPIs('columnPinningFeature', prototype, table, {
      row_getCenterVisibleCells: {
        fn: (row) => {
          const rowTable = row.table
          const allCells = row.getAllCells()
          const pin = rowTable.atoms.columnPinning?.get()
          const vis = rowTable.atoms.columnVisibility?.get()
          const entry = getRowCellCacheEntry(rowTable, row)
          if (
            entry.cc &&
            entry.ca === allCells &&
            entry.cp === pin &&
            entry.cv === vis
          ) {
            return entry.cc as ReturnType<typeof row_getCenterVisibleCells>
          }
          entry.ca = allCells
          entry.cp = pin
          entry.cv = vis
          return (entry.cc = row_getCenterVisibleCells(row))
        },
      },
      row_getStartVisibleCells: {
        fn: (row) => getPinnedCellsCached(row, false),
      },
      row_getEndVisibleCells: {
        fn: (row) => getPinnedCellsCached(row, true),
      },
    })
  },

  constructTableAPIs: (table) => {
    assignTableAPIs('columnPinningFeature', table, {
      table_setColumnPinning: {
        fn: (updater) => table_setColumnPinning(table, updater),
      },
      table_resetColumnPinning: {
        fn: (defaultState) => table_resetColumnPinning(table, defaultState),
      },
      table_getIsSomeColumnsPinned: {
        fn: (position) => table_getIsSomeColumnsPinned(table, position),
      },
      // Internal: the core headers, row visible cells, and cell selection
      // order by pinning through this
      table__orderByColumnPinning: {
        fn: (items, getColumnId, getItemsByColumnId) =>
          orderByColumnPinning(table, items, getColumnId, getItemsByColumnId),
      },
      // header groups
      table_getStartHeaderGroups: {
        fn: () => table_getStartHeaderGroups(table),
        memoDeps: () => [
          table.getAllColumns(),
          getVisibleLeafColumns(table),
          table.atoms.columnPinning?.get()?.start,
          table.atoms.columnOrder?.get(),
        ],
      },
      table_getCenterHeaderGroups: {
        fn: () => table_getCenterHeaderGroups(table),
        memoDeps: () => [
          table.getAllColumns(),
          getVisibleLeafColumns(table),
          table.atoms.columnPinning?.get(),
          table.atoms.columnOrder?.get(),
        ],
      },
      table_getEndHeaderGroups: {
        fn: () => table_getEndHeaderGroups(table),
        memoDeps: () => [
          table.getAllColumns(),
          getVisibleLeafColumns(table),
          table.atoms.columnPinning?.get()?.end,
          table.atoms.columnOrder?.get(),
        ],
      },
      // footer groups
      table_getStartFooterGroups: {
        fn: () => table_getStartFooterGroups(table),
        memoDeps: () => [
          callMemoOrStaticFn(
            table,
            'getStartHeaderGroups',
            table_getStartHeaderGroups,
          ),
        ],
      },
      table_getCenterFooterGroups: {
        fn: () => table_getCenterFooterGroups(table),
        memoDeps: () => [
          callMemoOrStaticFn(
            table,
            'getCenterHeaderGroups',
            table_getCenterHeaderGroups,
          ),
        ],
      },
      table_getEndFooterGroups: {
        fn: () => table_getEndFooterGroups(table),
        memoDeps: () => [
          callMemoOrStaticFn(
            table,
            'getEndHeaderGroups',
            table_getEndHeaderGroups,
          ),
        ],
      },
      // flat headers
      table_getStartFlatHeaders: {
        fn: () => table_getStartFlatHeaders(table),
        memoDeps: () => [
          callMemoOrStaticFn(
            table,
            'getStartHeaderGroups',
            table_getStartHeaderGroups,
          ),
        ],
      },
      table_getEndFlatHeaders: {
        fn: () => table_getEndFlatHeaders(table),
        memoDeps: () => [
          callMemoOrStaticFn(
            table,
            'getEndHeaderGroups',
            table_getEndHeaderGroups,
          ),
        ],
      },
      table_getCenterFlatHeaders: {
        fn: () => table_getCenterFlatHeaders(table),
        memoDeps: () => [
          callMemoOrStaticFn(
            table,
            'getCenterHeaderGroups',
            table_getCenterHeaderGroups,
          ),
        ],
      },
      // leaf headers
      table_getStartLeafHeaders: {
        fn: () => table_getStartLeafHeaders(table),
        memoDeps: () => [
          callMemoOrStaticFn(
            table,
            'getStartHeaderGroups',
            table_getStartHeaderGroups,
          ),
        ],
      },
      table_getEndLeafHeaders: {
        fn: () => table_getEndLeafHeaders(table),
        memoDeps: () => [
          callMemoOrStaticFn(
            table,
            'getEndHeaderGroups',
            table_getEndHeaderGroups,
          ),
        ],
      },
      table_getCenterLeafHeaders: {
        fn: () => table_getCenterLeafHeaders(table),
        memoDeps: () => [
          callMemoOrStaticFn(
            table,
            'getCenterHeaderGroups',
            table_getCenterHeaderGroups,
          ),
        ],
      },
      // leaf columns
      table_getStartLeafColumns: {
        fn: () => table_getStartLeafColumns(table),
        memoDeps: () => [
          table.getAllLeafColumnsById(),
          table.atoms.columnPinning?.get()?.start,
        ],
      },
      table_getEndLeafColumns: {
        fn: () => table_getEndLeafColumns(table),
        memoDeps: () => [
          table.getAllLeafColumnsById(),
          table.atoms.columnPinning?.get()?.end,
        ],
      },
      table_getCenterLeafColumns: {
        fn: () => table_getCenterLeafColumns(table),
        memoDeps: () => [
          table.getAllLeafColumns(),
          table.atoms.columnPinning?.get(),
        ],
      },
      table_getPinnedLeafColumns: {
        fn: (position) => table_getPinnedLeafColumns(table, position),
        // must not memo here as it's just a shortcut function
      },
      // visible leaf columns
      table_getStartVisibleLeafColumns: {
        fn: () => table_getStartVisibleLeafColumns(table),
        memoDeps: () => [
          callMemoOrStaticFn(
            table,
            'getStartLeafColumns',
            table_getStartLeafColumns,
          ),
          table.atoms.columnVisibility?.get(),
        ],
      },
      table_getCenterVisibleLeafColumns: {
        fn: () => table_getCenterVisibleLeafColumns(table),
        memoDeps: () => [
          callMemoOrStaticFn(
            table,
            'getCenterLeafColumns',
            table_getCenterLeafColumns,
          ),
          table.atoms.columnVisibility?.get(),
        ],
      },
      table_getEndVisibleLeafColumns: {
        fn: () => table_getEndVisibleLeafColumns(table),
        memoDeps: () => [
          callMemoOrStaticFn(
            table,
            'getEndLeafColumns',
            table_getEndLeafColumns,
          ),
          table.atoms.columnVisibility?.get(),
        ],
      },
      table_getPinnedVisibleLeafColumns: {
        fn: (position) => table_getPinnedVisibleLeafColumns(table, position),
        // must not memo here as it's just a shortcut function
      },
    })
  },
}
