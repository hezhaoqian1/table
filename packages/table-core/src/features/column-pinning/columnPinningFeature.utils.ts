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
import type { Header } from '../../types/Header'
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

function filterOutColumnIds(
  ids: ReadonlyArray<string> | undefined,
  exclude: Set<string>,
): Array<string> {
  const result: Array<string> = []
  if (!ids) return result
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i]!
    if (!exclude.has(id)) result.push(id)
  }
  return result
}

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
  // Single pass: collect non-empty leaf-column ids.
  const leafColumns = column.getLeafColumns()
  const columnIds: Array<string> = []
  for (let i = 0; i < leafColumns.length; i++) {
    const id = leafColumns[i]!.id
    if (id) columnIds.push(id)
  }
  const idSet = new Set(columnIds)

  table_setColumnPinning(column.table, (old) => {
    const prev = old as Partial<ColumnPinningState> | undefined
    const nextStart = filterOutColumnIds(prev?.start, idSet)
    const nextEnd = filterOutColumnIds(prev?.end, idSet)

    if (position === 'start') {
      for (let i = 0; i < columnIds.length; i++) {
        nextStart.push(columnIds[i]!)
      }
    } else if (position === 'end') {
      for (let i = 0; i < columnIds.length; i++) {
        nextEnd.push(columnIds[i]!)
      }
    }

    return {
      start: nextStart,
      end: nextEnd,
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
  const leafColumns = column.getLeafColumns() as Array<
    Column_Internal<TFeatures, TData, TValue>
  >

  return leafColumns.some(
    (leafColumn) =>
      (leafColumn.columnDef.enablePinning ?? true) &&
      (column.table.options.enableColumnPinning ?? true),
  )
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
  if (!pinnedMap) {
    return allCells
  }
  const len = allCells.length
  const result = new Array<Cell<TFeatures, TData, unknown>>(len)
  let outLen = 0
  for (let i = 0; i < len; i++) {
    const cell = allCells[i]!
    if (!pinnedMap[cell.column.id]) {
      result[outLen++] = cell
    }
  }
  result.length = outLen
  return result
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

  if (!position) {
    return Boolean(pinningState?.start?.length || pinningState?.end?.length)
  }
  return Boolean(pinningState?.[position]?.length)
}

// header groups

function table_getPinnedHeaderGroups<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>, position: 'start' | 'end') {
  const allColumns = table.getAllColumns()
  const pinnedIds = table.atoms.columnPinning?.get()?.[position]
  const orderedLeafColumns: Array<Column<TFeatures, TData, unknown>> = []
  if (pinnedIds?.length) {
    const leafColumnsById = table.getAllLeafColumnsById()
    for (let i = 0; i < pinnedIds.length; i++) {
      const column = leafColumnsById[pinnedIds[i]!]
      if (column && getIsColumnVisible(column)) {
        orderedLeafColumns.push(column)
      }
    }
  }

  return buildHeaderGroups(allColumns, orderedLeafColumns, table, position)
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
  let leafColumns = getVisibleLeafColumns(table)
  const pinnedMap = getPinnedColumnMap(table.atoms.columnPinning?.get())
  if (pinnedMap) {
    const center: Array<Column<TFeatures, TData, unknown>> = []
    for (let i = 0; i < leafColumns.length; i++) {
      const column = leafColumns[i]!
      if (!pinnedMap[column.id]) {
        center.push(column)
      }
    }
    leafColumns = center
  }
  return buildHeaderGroups(allColumns, leafColumns, table, 'center')
}

// footer groups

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
  const headerGroups = callMemoOrStaticFn(
    table,
    'getStartHeaderGroups',
    table_getStartHeaderGroups,
  )
  return [...headerGroups].reverse()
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
  const headerGroups = callMemoOrStaticFn(
    table,
    'getEndHeaderGroups',
    table_getEndHeaderGroups,
  )
  return [...headerGroups].reverse()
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
  const headerGroups = callMemoOrStaticFn(
    table,
    'getCenterHeaderGroups',
    table_getCenterHeaderGroups,
  )
  return [...headerGroups].reverse()
}

// flat headers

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
  const leftHeaderGroups = callMemoOrStaticFn(
    table,
    'getStartHeaderGroups',
    table_getStartHeaderGroups,
  )
  const result: Array<Header<TFeatures, TData, unknown>> = []
  for (let i = 0; i < leftHeaderGroups.length; i++) {
    const headers = leftHeaderGroups[i]!.headers
    for (let j = 0; j < headers.length; j++) {
      result.push(headers[j]!)
    }
  }
  return result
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
  const rightHeaderGroups = callMemoOrStaticFn(
    table,
    'getEndHeaderGroups',
    table_getEndHeaderGroups,
  )
  const result: Array<Header<TFeatures, TData, unknown>> = []
  for (let i = 0; i < rightHeaderGroups.length; i++) {
    const headers = rightHeaderGroups[i]!.headers
    for (let j = 0; j < headers.length; j++) {
      result.push(headers[j]!)
    }
  }
  return result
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
  const centerHeaderGroups = callMemoOrStaticFn(
    table,
    'getCenterHeaderGroups',
    table_getCenterHeaderGroups,
  )
  const result: Array<Header<TFeatures, TData, unknown>> = []
  for (let i = 0; i < centerHeaderGroups.length; i++) {
    const headers = centerHeaderGroups[i]!.headers
    for (let j = 0; j < headers.length; j++) {
      result.push(headers[j]!)
    }
  }
  return result
}

// leaf headers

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
  return callMemoOrStaticFn(
    table,
    'getStartFlatHeaders',
    table_getStartFlatHeaders,
  ).filter((header) => !header.subHeaders.length)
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
  return callMemoOrStaticFn(
    table,
    'getEndFlatHeaders',
    table_getEndFlatHeaders,
  ).filter((header) => !header.subHeaders.length)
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
  return callMemoOrStaticFn(
    table,
    'getCenterFlatHeaders',
    table_getCenterFlatHeaders,
  ).filter((header) => !header.subHeaders.length)
}

// leaf columns

function table_getSideLeafColumns<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>, position: 'start' | 'end') {
  const pinnedIds = table.atoms.columnPinning?.get()?.[position]
  if (!pinnedIds?.length) return []
  const leafColumnsById = table.getAllLeafColumnsById()
  const result: Array<Column_Internal<TFeatures, TData, unknown>> = []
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
  if (!pinnedMap) {
    return allLeafColumns
  }
  const result: Array<Column_Internal<TFeatures, TData, unknown>> = []
  for (let i = 0; i < allLeafColumns.length; i++) {
    const col = allLeafColumns[i]!
    if (!pinnedMap[col.id]) {
      result.push(col)
    }
  }
  return result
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
  return !position
    ? table.getAllLeafColumns()
    : position === 'start'
      ? callMemoOrStaticFn(
          table,
          'getStartLeafColumns',
          table_getStartLeafColumns,
        )
      : position === 'end'
        ? callMemoOrStaticFn(
            table,
            'getEndLeafColumns',
            table_getEndLeafColumns,
          )
        : callMemoOrStaticFn(
            table,
            'getCenterLeafColumns',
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
  ).filter((column) => getIsColumnVisible(column))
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
  ).filter((column) => getIsColumnVisible(column))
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
  ).filter((column) => getIsColumnVisible(column))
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
  return !position
    ? getVisibleLeafColumns(table)
    : position === 'start'
      ? callMemoOrStaticFn(
          table,
          'getStartVisibleLeafColumns',
          table_getStartVisibleLeafColumns,
        )
      : position === 'end'
        ? callMemoOrStaticFn(
            table,
            'getEndVisibleLeafColumns',
            table_getEndVisibleLeafColumns,
          )
        : callMemoOrStaticFn(
            table,
            'getCenterVisibleLeafColumns',
            table_getCenterVisibleLeafColumns,
          )
}
