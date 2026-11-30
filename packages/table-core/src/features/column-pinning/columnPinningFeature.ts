import {
  assignPrototypeAPIs,
  assignTableAPIs,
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
  table_getIsSomeColumnsPinned,
  table_getPinnedLeafColumns,
  table_getPinnedVisibleLeafColumns,
  table_resetColumnPinning,
  table_setColumnPinning,
} from './columnPinningFeature.utils'
import {
  getRegionHeaders,
  row_getPinnedVisibleCells,
  table_getRegionHeaderGroups,
  table_getRegionLeafColumns,
  table_getRegionVisibleLeafColumns,
} from './columnPinningInternal'
import { orderByColumnPinning } from './orderByColumnPinning'
import type { TableFeature, TableFeatures } from '../../types/TableFeatures'
import type { Cell } from '../../types/Cell'
import type { Row } from '../../types/Row'
import type { RowData } from '../../types/type-utils'

function getPinnedCellsCached<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(row: Row<TFeatures, TData>, mode: 0 | 1 | 2) {
  const rowTable = row.table
  const pin = rowTable.atoms.columnPinning?.get()
  const ids = mode === 1 ? pin?.end : mode === 0 ? pin?.start : undefined
  const allCells = mode === 2 || ids?.length ? row.getAllCells() : undefined
  const key = mode === 2 ? pin : allCells ? ids : 0
  const vis = allCells ? rowTable.atoms.columnVisibility?.get() : undefined
  const entry = getRowCellCacheEntry(rowTable, row) as unknown as {
    s?: [unknown, unknown, unknown, unknown]
    e?: [unknown, unknown, unknown, unknown]
    cc?: [unknown, unknown, unknown, unknown]
  }
  const slot =
    mode === 2
      ? (entry.cc ??= [undefined, undefined, undefined, undefined])
      : mode === 1
        ? (entry.e ??= [undefined, undefined, undefined, undefined])
        : (entry.s ??= [undefined, undefined, undefined, undefined])
  if (slot[0] && slot[1] === allCells && slot[2] === key && slot[3] === vis) {
    return slot[0] as Array<Cell<TFeatures, TData, unknown>>
  }
  slot[1] = allCells
  slot[2] = key
  slot[3] = vis
  return (slot[0] =
    mode === 2
      ? row_getCenterVisibleCells(row)
      : row_getPinnedVisibleCells(row, mode ? 'end' : 'start'))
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
      column_pin: { fn: column_pin },
      column_getCanPin: { fn: column_getCanPin },
      column_getPinnedIndex: { fn: column_getPinnedIndex },
      column_getIsPinned: { fn: column_getIsPinned },
    })
  },

  assignRowPrototype: (prototype, table) => {
    assignPrototypeAPIs('columnPinningFeature', prototype, table, {
      row_getCenterVisibleCells: {
        fn: (row) => getPinnedCellsCached(row, 2),
      },
      row_getStartVisibleCells: {
        fn: (row) => getPinnedCellsCached(row, 0),
      },
      row_getEndVisibleCells: {
        fn: (row) => getPinnedCellsCached(row, 1),
      },
    })
  },

  constructTableAPIs: (table) => {
    const t = table as unknown as Record<string, () => unknown>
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
      table_getPinnedLeafColumns: {
        fn: (position) => table_getPinnedLeafColumns(table, position),
        // must not memo here as it's just a shortcut function
      },
      table_getPinnedVisibleLeafColumns: {
        fn: (position) => table_getPinnedVisibleLeafColumns(table, position),
        // must not memo here as it's just a shortcut function
      },
    })
    for (const pos of ['start', 'center', 'end'] as const) {
      const P = pos[0]!.toUpperCase() + pos.slice(1)
      const isCenter = pos === 'center'
      const getPin = () =>
        isCenter
          ? table.atoms.columnPinning?.get()
          : table.atoms.columnPinning?.get()?.[pos]
      const hDeps = () => [t[`get${P}HeaderGroups`]!()]
      assignTableAPIs('columnPinningFeature', table, {
        [`table_get${P}HeaderGroups`]: {
          fn: () => table_getRegionHeaderGroups(table, pos),
          memoDeps: () => [
            table.getAllColumns(),
            getVisibleLeafColumns(table),
            getPin(),
            table.atoms.columnOrder?.get(),
          ],
        },
        [`table_get${P}FooterGroups`]: {
          fn: () => getRegionHeaders(table, pos, 0),
          memoDeps: hDeps,
        },
        [`table_get${P}FlatHeaders`]: {
          fn: () => getRegionHeaders(table, pos, 1),
          memoDeps: hDeps,
        },
        [`table_get${P}LeafHeaders`]: {
          fn: () => getRegionHeaders(table, pos, 2),
          memoDeps: hDeps,
        },
        [`table_get${P}LeafColumns`]: {
          fn: () => table_getRegionLeafColumns(table, pos),
          memoDeps: () => [
            isCenter ? table.getAllLeafColumns() : table.getAllLeafColumnsById(),
            getPin(),
          ],
        },
        [`table_get${P}VisibleLeafColumns`]: {
          fn: () => table_getRegionVisibleLeafColumns(table, pos),
          memoDeps: () => [
            t[`get${P}LeafColumns`]!(),
            table.atoms.columnVisibility?.get(),
          ],
        },
      })
    }
  },
}
