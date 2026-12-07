import { assignTableAPIs, makeStateUpdater } from '../../utils'
import { getVisibleLeafColumns } from '../../core/featureStubs'
import {
  bindProtoAPIs,
  bindTableAPIs,
  getCachedRowCells,
} from '../../core/internalCache'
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
import type { ColumnPinningPosition } from './columnPinningFeature.types'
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
  const pos = mode === 2 ? undefined : mode ? 'end' : 'start'
  const ids = pos ? pin?.[pos] : undefined
  const allCells = !pos || ids?.length ? row.getAllCells() : undefined
  const res = getCachedRowCells<
    TFeatures,
    TData,
    Array<Cell<TFeatures, TData, unknown>>
  >(
    row,
    pos ? (mode ? 'e' : 's') : 'cc',
    allCells,
    !pos ? pin : allCells ? ids : 0,
    allCells ? rowTable.atoms.columnVisibility?.get() : undefined,
    () =>
      pos
        ? row_getPinnedVisibleCells(row, pos)
        : row_getCenterVisibleCells(row),
  )
  if (pos) {
    for (const c of res) {
      ;(
        c as Cell<TFeatures, TData, unknown> & {
          position?: ColumnPinningPosition
        }
      ).position = pos
    }
  }
  return res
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

  assignColumnPrototype: (prototype) => {
    bindProtoAPIs(prototype, {
      pin: column_pin,
      getCanPin: column_getCanPin,
      getPinnedIndex: column_getPinnedIndex,
      getIsPinned: column_getIsPinned,
    })
  },

  assignRowPrototype: (prototype) => {
    bindProtoAPIs(prototype, {
      getCenterVisibleCells: (row: Row<TableFeatures, RowData>) =>
        getPinnedCellsCached(row, 2),
      getStartVisibleCells: (row: Row<TableFeatures, RowData>) =>
        getPinnedCellsCached(row, 0),
      getEndVisibleCells: (row: Row<TableFeatures, RowData>) =>
        getPinnedCellsCached(row, 1),
    })
  },

  constructTableAPIs: (table) => {
    const t = table as unknown as Record<string, () => unknown>
    // `_orderByColumnPinning` is internal; `getPinned*LeafColumns` are shortcuts
    bindTableAPIs(table, {
      setColumnPinning: table_setColumnPinning,
      resetColumnPinning: table_resetColumnPinning,
      getIsSomeColumnsPinned: table_getIsSomeColumnsPinned,
      _orderByColumnPinning: orderByColumnPinning,
      getPinnedLeafColumns: table_getPinnedLeafColumns,
      getPinnedVisibleLeafColumns: table_getPinnedVisibleLeafColumns,
    })
    for (const pos of ['start', 'center', 'end'] as const) {
      const P = pos[0]!.toUpperCase() + pos.slice(1)
      const isCenter = pos === 'center'
      const getPin = () => {
        const p = table.atoms.columnPinning?.get()
        return isCenter ? p : p?.[pos]
      }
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
