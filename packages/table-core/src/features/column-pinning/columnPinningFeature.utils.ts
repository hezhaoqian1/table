import { buildHeaderGroups } from '../../core/headers/buildHeaderGroups'
import {
  getIsColumnVisible,
  getVisibleCells,
  getVisibleLeafColumns,
} from '../../core/featureStubs'
import { hasOwnCacheKey } from '../../core/internalCache'
import {
  callMemoOrStaticFn,
  cloneState,
  hasOwn,
  makeObjectMap,
  setStateSlice,
} from '../../utils'
import {
  getLeafColumnIndexMap,
  getPinnedColumnMap,
} from './orderByColumnPinning'
import type { HeaderGroup } from '../../types/HeaderGroup'
import type { Cell } from '../../types/Cell'
import type { Row } from '../../types/Row'
import type { CellData, RowData, Updater } from '../../types/type-utils'
import type { TableFeatures } from '../../types/TableFeatures'
import type { Table_Internal } from '../../types/Table'
import type { Column, Column_Internal } from '../../types/Column'
import type {
  ColumnPinningPosition,
  ColumnPinningState,
} from './columnPinningFeature.types'

// State

/**
 * Creates the default column pinning state.
 *
 * Both pinning regions start empty. Reset APIs use this value when
 * `defaultState` is `true`.
 *
 * @example
 * ```ts
 * const pinning = getDefaultColumnPinningState()
 * ```
 */
export function getDefaultColumnPinningState(): ColumnPinningState {
  return {
    start: [],
    end: [],
  }
}

// Column APIs

/**
 * Moves this column's leaf column ids into a pinning region.
 *
 * Pinning a group column pins all of its leaves. The leaf ids are first removed
 * from both regions, then appended to the requested `'start'` or `'end'`
 * region. Passing `false` unpins them back to the center.
 *
 * `start` and `end` are logical positions. In LTR languages/layouts, `start`
 * usually corresponds to left and `end` to right. In RTL languages/layouts,
 * `start` usually corresponds to right and `end` to left.
 *
 * @example
 * ```ts
 * column_pin(column, 'start')
 * ```
 */
export function column_pin<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(
  column: Column_Internal<TFeatures, TData, TValue>,
  position: ColumnPinningPosition,
) {
  const columnIds = column
    .getLeafColumns()
    .map((d) => d.id)
    .filter(Boolean)
  const idSet = new Set(columnIds)

  table_setColumnPinning(column.table, (old) => {
    const prev = old as Partial<ColumnPinningState> | undefined
    const next = (list: ReadonlyArray<string> | undefined, add: boolean) => {
      const kept = list ? list.filter((id) => !idSet.has(id)) : []
      return add ? kept.concat(columnIds) : kept
    }
    return {
      start: next(prev?.start, position === 'start'),
      end: next(prev?.end, position === 'end'),
    }
  })
}

/**
 * Checks whether this column or any of its leaf columns can be pinned.
 *
 * Column-level `enablePinning` and table `enableColumnPinning` both default to
 * `true`; at least one leaf column must allow pinning.
 *
 * @example
 * ```ts
 * const canPin = column_getCanPin(column)
 * ```
 */
export function column_getCanPin<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(column: Column_Internal<TFeatures, TData, TValue>) {
  if (!(column.table.options.enableColumnPinning ?? true)) return false
  const leafColumns = column.getLeafColumns() as Array<
    Column_Internal<TFeatures, TData, TValue>
  >
  return leafColumns.some((leafColumn) => leafColumn.columnDef.enablePinning ?? true)
}

/**
 * Reads this column's current pinning region.
 *
 * Group columns report `'start'` or `'end'` when any leaf column is pinned in
 * that region. Unpinned columns return `false`.
 *
 * `start` and `end` are logical positions. In LTR languages/layouts, `start`
 * usually corresponds to left and `end` to right. In RTL languages/layouts,
 * `start` usually corresponds to right and `end` to left.
 *
 * @example
 * ```ts
 * const position = column_getIsPinned(column)
 * ```
 */
export function column_getIsPinned<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(
  column: Column_Internal<TFeatures, TData, TValue>,
): ColumnPinningPosition | false {
  const pinnedMap = getPinnedColumnMap(column.table.atoms.columnPinning?.get())
  if (!pinnedMap) return false

  if (!column.columns.length) {
    return pinnedMap[column.id] ?? false
  }

  const leafColumns = column.getLeafColumns()
  let result: ColumnPinningPosition = false
  for (let i = 0; i < leafColumns.length; i++) {
    const pos = pinnedMap[leafColumns[i]!.id]
    if (pos === 'start') return 'start'
    if (pos === 'end') result = 'end'
  }
  return result
}

/**
 * Finds this column's index within its pinned region.
 *
 * Unpinned columns return `0`; pinned columns return their position in
 * `state.columnPinning.start` or `state.columnPinning.end`.
 *
 * @example
 * ```ts
 * const index = column_getPinnedIndex(column)
 * ```
 */
export function column_getPinnedIndex<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(column: Column_Internal<TFeatures, TData, TValue>) {
  const position = column_getIsPinned(column)

  if (!position) return 0
  const ids: ReadonlyArray<string> | undefined =
    column.table.atoms.columnPinning?.get()?.[position]
  return ids ? ids.indexOf(column.id) : -1
}

// Row APIs

/**
 * Collects visible cells whose columns are not pinned start or end.
 *
 * The result preserves the row's visible-cell order for center columns.
 *
 * @example
 * ```ts
 * const centerCells = row_getCenterVisibleCells(row)
 * ```
 */
export function row_getCenterVisibleCells<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(row: Row<TFeatures, TData>) {
  const allCells = getVisibleCells(row)
  const pinnedMap = getPinnedColumnMap(row.table.atoms.columnPinning?.get())
  return pinnedMap
    ? allCells.filter((cell) => !pinnedMap[cell.column.id])
    : allCells
}

function row_getPinnedVisibleCells<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  row: Row<TFeatures, TData>,
  position: 'start' | 'end',
): Array<Cell<TFeatures, TData, unknown>> {
  const pinnedIds = row.table.atoms.columnPinning?.get()?.[position]
  if (!pinnedIds?.length) return []

  const hasVisibilityFeature =
    typeof (row as { getVisibleCellsByColumnId?: unknown })
      .getVisibleCellsByColumnId === 'function'
  const columnVisibility = hasVisibilityFeature
    ? row.table.atoms.columnVisibility?.get()
    : undefined
  const hasVisibilityMap =
    columnVisibility !== undefined && hasOwnCacheKey(columnVisibility)

  const allCells = row.getAllCells()
  const leafColumns = row.table.getAllLeafColumns()
  const indexMap =
    allCells.length === leafColumns.length
      ? getLeafColumnIndexMap(leafColumns)
      : undefined
  let fallbackMap: Record<string, Cell<TFeatures, TData, unknown>> | undefined

  const getFallbackCell = (columnId: string) => {
    if (!fallbackMap) {
      fallbackMap = makeObjectMap<Cell<TFeatures, TData, unknown>>()
      for (let j = 0; j < allCells.length; j++) {
        const c = allCells[j]!
        fallbackMap[c.column.id] = c
      }
    }
    return fallbackMap[columnId]
  }

  const cells: Array<Cell<TFeatures, TData, unknown>> = []
  for (let i = 0; i < pinnedIds.length; i++) {
    const columnId = pinnedIds[i]!
    if (
      hasVisibilityMap &&
      !((hasOwn(columnVisibility, columnId)
        ? columnVisibility[columnId]
        : undefined) ?? true)
    ) {
      continue
    }

    let cell: Cell<TFeatures, TData, unknown> | undefined
    if (indexMap) {
      const idx = indexMap[columnId]
      if (idx !== undefined) {
        const candidate = allCells[idx]
        cell =
          candidate?.column.id === columnId
            ? candidate
            : getFallbackCell(columnId)
      }
    } else {
      cell = getFallbackCell(columnId)
    }

    if (cell) {
      // Assign position property directly to preserve prototype chain
      ;(
        cell as Cell<TFeatures, TData, unknown> & {
          position?: ColumnPinningPosition
        }
      ).position = position
      cells.push(cell)
    }
  }
  return cells
}

/**
 * Collects visible cells for columns pinned to the start region.
 *
 * Cells are returned in `state.columnPinning.start` order and are marked with
 * `cell.position = 'start'`.
 *
 * @example
 * ```ts
 * const startCells = row_getStartVisibleCells(row)
 * ```
 */
export function row_getStartVisibleCells<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(row: Row<TFeatures, TData>): Array<Cell<TFeatures, TData, unknown>> {
  return row_getPinnedVisibleCells(row, 'start')
}

/**
 * Collects visible cells for columns pinned to the end region.
 *
 * Cells are returned in `state.columnPinning.end` order and are marked with
 * `cell.position = 'end'`.
 *
 * @example
 * ```ts
 * const endCells = row_getEndVisibleCells(row)
 * ```
 */
export function row_getEndVisibleCells<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(row: Row<TFeatures, TData>) {
  return row_getPinnedVisibleCells(row, 'end')
}

// Table APIs

/**
 * Routes a column pinning updater through the table's pinning change handler.
 *
 * The updater may be a next `{ start, end }` state or a function of the
 * previous state, matching the instance `table.setColumnPinning` behavior.
 *
 * @example
 * ```ts
 * table_setColumnPinning(table, (old) => ({ ...old, start: ['select'] }))
 * ```
 */
export function table_setColumnPinning<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  updater: Updater<ColumnPinningState>,
) {
  setStateSlice(table, 'columnPinning', updater)
}

/**
 * Resets `columnPinning` to the configured initial state or feature default.
 *
 * With no argument, the reset clones `table.initialState.columnPinning` when it
 * exists. Passing `true` ignores initial state and resets to empty start/end
 * arrays.
 *
 * @example
 * ```ts
 * table_resetColumnPinning(table)
 * table_resetColumnPinning(table, true)
 * ```
 */
export function table_resetColumnPinning<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>, defaultState?: boolean) {
  const initial = table.initialState.columnPinning as
    | Partial<ColumnPinningState>
    | undefined
  table_setColumnPinning(
    table,
    defaultState
      ? getDefaultColumnPinningState()
      : {
          start: cloneState(initial?.start ?? []),
          end: cloneState(initial?.end ?? []),
        },
  )
}

/**
 * Checks whether any columns are pinned.
 *
 * Omit `position` to check both sides, or pass `'start'`/`'end'` to inspect a
 * single pinning region.
 *
 * @example
 * ```ts
 * const hasPinnedColumns = table_getIsSomeColumnsPinned(table)
 * ```
 */
export function table_getIsSomeColumnsPinned<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>, position?: ColumnPinningPosition) {
  const pinningState = table.atoms.columnPinning?.get() as
    | Partial<ColumnPinningState>
    | undefined

  return Boolean(
    position
      ? pinningState?.[position]?.length
      : pinningState?.start?.length || pinningState?.end?.length,
  )
}

// header groups

function table_getPinnedHeaderGroups<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>, position: 'start' | 'end') {
  return buildHeaderGroups(
    table.getAllColumns(),
    table_getSideLeafColumns(table, position).filter(getIsColumnVisible),
    table,
    position,
  )
}

/**
 * Builds header groups for visible columns pinned to the start region.
 *
 * The leaf columns are read in `state.columnPinning.start` order and then passed
 * through the same header-group builder as the unpinned table.
 *
 * @example
 * ```ts
 * const headerGroups = table_getStartHeaderGroups(table)
 * ```
 */
export function table_getStartHeaderGroups<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  return table_getPinnedHeaderGroups(table, 'start')
}

/**
 * Builds header groups for visible columns pinned to the end region.
 *
 * The leaf columns are read in `state.columnPinning.end` order and then
 * passed through the same header-group builder as the unpinned table.
 *
 * @example
 * ```ts
 * const headerGroups = table_getEndHeaderGroups(table)
 * ```
 */
export function table_getEndHeaderGroups<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  return table_getPinnedHeaderGroups(table, 'end')
}

/**
 * Builds header groups for visible columns that are not pinned.
 *
 * Start- and end-pinned column ids are removed from the visible leaf column
 * list before header groups are built for the center region.
 *
 * @example
 * ```ts
 * const headerGroups = table_getCenterHeaderGroups(table)
 * ```
 */
export function table_getCenterHeaderGroups<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
): Array<HeaderGroup<TFeatures, TData>> {
  const allColumns = table.getAllColumns()
  const pinnedMap = getPinnedColumnMap(table.atoms.columnPinning?.get())
  const leafColumns = getVisibleLeafColumns(table)
  return buildHeaderGroups(
    allColumns,
    pinnedMap ? leafColumns.filter((c) => !pinnedMap[c.id]) : leafColumns,
    table,
    'center',
  )
}

// footer groups

function getRegionFooterGroups<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  key: 'getStartHeaderGroups' | 'getEndHeaderGroups' | 'getCenterHeaderGroups',
  fallback: (
    table: Table_Internal<TFeatures, TData>,
  ) => Array<HeaderGroup<TFeatures, TData>>,
) {
  return [...callMemoOrStaticFn(table, key, fallback)].reverse()
}

/**
 * Builds footer groups for the start pinned region.
 *
 * Footer groups reuse the start header groups in reverse order.
 *
 * @example
 * ```ts
 * const footerGroups = table_getStartFooterGroups(table)
 * ```
 */
export function table_getStartFooterGroups<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  return getRegionFooterGroups(
    table,
    'getStartHeaderGroups',
    table_getStartHeaderGroups,
  )
}

/**
 * Builds footer groups for the end pinned region.
 *
 * Footer groups reuse the end header groups in reverse order.
 *
 * @example
 * ```ts
 * const footerGroups = table_getEndFooterGroups(table)
 * ```
 */
export function table_getEndFooterGroups<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  return getRegionFooterGroups(
    table,
    'getEndHeaderGroups',
    table_getEndHeaderGroups,
  )
}

/**
 * Builds footer groups for the center, unpinned region.
 *
 * Footer groups reuse the center header groups in reverse order.
 *
 * @example
 * ```ts
 * const footerGroups = table_getCenterFooterGroups(table)
 * ```
 */
export function table_getCenterFooterGroups<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  return getRegionFooterGroups(
    table,
    'getCenterHeaderGroups',
    table_getCenterHeaderGroups,
  )
}

// flat headers

function getRegionFlatHeaders<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  key: 'getStartHeaderGroups' | 'getEndHeaderGroups' | 'getCenterHeaderGroups',
  fallback: (
    table: Table_Internal<TFeatures, TData>,
  ) => Array<HeaderGroup<TFeatures, TData>>,
) {
  return callMemoOrStaticFn(table, key, fallback).flatMap((g) => g.headers)
}

/**
 * Flattens every header from the start pinned header groups.
 *
 * Parent headers and placeholder headers are included.
 *
 * @example
 * ```ts
 * const headers = table_getStartFlatHeaders(table)
 * ```
 */
export function table_getStartFlatHeaders<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  return getRegionFlatHeaders(
    table,
    'getStartHeaderGroups',
    table_getStartHeaderGroups,
  )
}

/**
 * Flattens every header from the end pinned header groups.
 *
 * Parent headers and placeholder headers are included.
 *
 * @example
 * ```ts
 * const headers = table_getEndFlatHeaders(table)
 * ```
 */
export function table_getEndFlatHeaders<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  return getRegionFlatHeaders(
    table,
    'getEndHeaderGroups',
    table_getEndHeaderGroups,
  )
}

/**
 * Flattens every header from the center header groups.
 *
 * Parent headers and placeholder headers are included.
 *
 * @example
 * ```ts
 * const headers = table_getCenterFlatHeaders(table)
 * ```
 */
export function table_getCenterFlatHeaders<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  return getRegionFlatHeaders(
    table,
    'getCenterHeaderGroups',
    table_getCenterHeaderGroups,
  )
}

// leaf headers

function getRegionLeafHeaders<
  TFeatures extends TableFeatures,
  TData extends RowData,
  THeader extends { subHeaders: ReadonlyArray<unknown> },
>(
  table: Table_Internal<TFeatures, TData>,
  key: 'getStartFlatHeaders' | 'getEndFlatHeaders' | 'getCenterFlatHeaders',
  fallback: (table: Table_Internal<TFeatures, TData>) => Array<THeader>,
) {
  return callMemoOrStaticFn(table, key, fallback).filter(
    (header) => !header.subHeaders.length,
  )
}

/**
 * Collects leaf headers for the start pinned region.
 *
 * Parent headers are filtered out from the start flat header list.
 *
 * @example
 * ```ts
 * const headers = table_getStartLeafHeaders(table)
 * ```
 */
export function table_getStartLeafHeaders<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  return getRegionLeafHeaders(
    table,
    'getStartFlatHeaders',
    table_getStartFlatHeaders,
  )
}

/**
 * Collects leaf headers for the end pinned region.
 *
 * Parent headers are filtered out from the end flat header list.
 *
 * @example
 * ```ts
 * const headers = table_getEndLeafHeaders(table)
 * ```
 */
export function table_getEndLeafHeaders<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  return getRegionLeafHeaders(
    table,
    'getEndFlatHeaders',
    table_getEndFlatHeaders,
  )
}

/**
 * Collects leaf headers for the center, unpinned region.
 *
 * Parent headers are filtered out from the center flat header list.
 *
 * @example
 * ```ts
 * const headers = table_getCenterLeafHeaders(table)
 * ```
 */
export function table_getCenterLeafHeaders<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  return getRegionLeafHeaders(
    table,
    'getCenterFlatHeaders',
    table_getCenterFlatHeaders,
  )
}

// leaf columns

function table_getSideLeafColumns<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>, position: 'start' | 'end') {
  const pinnedIds = table.atoms.columnPinning?.get()?.[position]
  if (!pinnedIds?.length) return []
  const leafColumnsById = table.getAllLeafColumnsById()
  const result: Array<Column<TFeatures, TData, unknown>> = []
  for (let i = 0; i < pinnedIds.length; i++) {
    const column = leafColumnsById[pinnedIds[i]!]
    if (column) result.push(column)
  }
  return result
}

/**
 * Resolves leaf columns pinned to the start region.
 *
 * The result follows `state.columnPinning.start` order and skips stale ids that
 * no longer correspond to a leaf column.
 *
 * @example
 * ```ts
 * const columns = table_getStartLeafColumns(table)
 * ```
 */
export function table_getStartLeafColumns<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  return table_getSideLeafColumns(table, 'start')
}

/**
 * Resolves leaf columns pinned to the end region.
 *
 * The result follows `state.columnPinning.end` order and skips stale ids that
 * no longer correspond to a leaf column.
 *
 * @example
 * ```ts
 * const columns = table_getEndLeafColumns(table)
 * ```
 */
export function table_getEndLeafColumns<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  return table_getSideLeafColumns(table, 'end')
}

/**
 * Resolves leaf columns that are not pinned to either logical side.
 *
 * Start- and end-pinned ids are removed from `table.getAllLeafColumns()`.
 *
 * @example
 * ```ts
 * const columns = table_getCenterLeafColumns(table)
 * ```
 */
export function table_getCenterLeafColumns<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  const allLeafColumns = table.getAllLeafColumns()
  const pinnedMap = getPinnedColumnMap(table.atoms.columnPinning?.get())
  return pinnedMap
    ? allLeafColumns.filter((c) => !pinnedMap[c.id])
    : allLeafColumns
}

function pickRegion<TFeatures extends TableFeatures, TData extends RowData, T>(
  table: Table_Internal<TFeatures, TData>,
  position: ColumnPinningPosition | 'center' | undefined,
  suffix: string,
  all: () => T,
  startFn: (t: Table_Internal<TFeatures, TData>) => T,
  endFn: (t: Table_Internal<TFeatures, TData>) => T,
  centerFn: (t: Table_Internal<TFeatures, TData>) => T,
): T {
  return !position
    ? all()
    : position === 'start'
      ? callMemoOrStaticFn(table, 'getStart' + suffix, startFn)
      : position === 'end'
        ? callMemoOrStaticFn(table, 'getEnd' + suffix, endFn)
        : callMemoOrStaticFn(table, 'getCenter' + suffix, centerFn)
}

/**
 * Resolves leaf columns for a requested pinning region.
 *
 * Pass `'start'`, `'center'`, or `'end'` for a partition, or pass `false` to
 * read all leaf columns without partitioning.
 *
 * @example
 * ```ts
 * const columns = table_getPinnedLeafColumns(table, 'center')
 * ```
 */
export function table_getPinnedLeafColumns<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  position: ColumnPinningPosition | 'center',
) {
  return pickRegion(
    table,
    position,
    'LeafColumns',
    () => table.getAllLeafColumns(),
    table_getStartLeafColumns,
    table_getEndLeafColumns,
    table_getCenterLeafColumns,
  )
}

// visible leaf columns

/**
 * Resolves visible leaf columns pinned to the start region.
 *
 * Hidden pinned columns are filtered out after the start pin order is applied.
 *
 * @example
 * ```ts
 * const columns = table_getStartVisibleLeafColumns(table)
 * ```
 */
export function table_getStartVisibleLeafColumns<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  return callMemoOrStaticFn(
    table,
    'getStartLeafColumns',
    table_getStartLeafColumns,
  ).filter(getIsColumnVisible)
}

/**
 * Resolves visible leaf columns pinned to the end region.
 *
 * Hidden pinned columns are filtered out after the end pin order is applied.
 *
 * @example
 * ```ts
 * const columns = table_getEndVisibleLeafColumns(table)
 * ```
 */
export function table_getEndVisibleLeafColumns<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  return callMemoOrStaticFn(
    table,
    'getEndLeafColumns',
    table_getEndLeafColumns,
  ).filter(getIsColumnVisible)
}

/**
 * Resolves visible leaf columns that are not pinned.
 *
 * This is the center partition used by layouts that render pinned columns
 * separately from the scrollable middle region.
 *
 * @example
 * ```ts
 * const columns = table_getCenterVisibleLeafColumns(table)
 * ```
 */
export function table_getCenterVisibleLeafColumns<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  return callMemoOrStaticFn(
    table,
    'getCenterLeafColumns',
    table_getCenterLeafColumns,
  ).filter(getIsColumnVisible)
}

/**
 * Resolves visible leaf columns for a requested pinning region.
 *
 * Omit `position` to get all visible leaf columns, or pass `'start'`, `'center'`,
 * or `'end'` to get one partition.
 *
 * @example
 * ```ts
 * const columns = table_getPinnedVisibleLeafColumns(table, 'start')
 * ```
 */
export function table_getPinnedVisibleLeafColumns<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  position?: ColumnPinningPosition | 'center',
) {
  return pickRegion(
    table,
    position,
    'VisibleLeafColumns',
    () => getVisibleLeafColumns(table),
    table_getStartVisibleLeafColumns,
    table_getEndVisibleLeafColumns,
    table_getCenterVisibleLeafColumns,
  )
}
