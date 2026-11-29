import { getIsAllParentsExpanded } from '../../core/featureStubs'
import { isStockFn } from '../../core/internalCache'
import {
  callMemoOrStaticFn,
  cloneState,
  hasOwn,
  makeObjectMap,
  setStateSlice,
} from '../../utils'
import type { RowData, Updater } from '../../types/type-utils'
import type { TableFeatures } from '../../types/TableFeatures'
import type { Table_Internal } from '../../types/Table'
import type { Row } from '../../types/Row'
import type {
  RowPinningPosition,
  RowPinningState,
} from './rowPinningFeature.types'

const pinnedRowMapCache = /* @__PURE__ */ new WeakMap<
  RowPinningState,
  Record<string, RowPinningPosition>
>()

function getPinnedRowMap(
  rowPinning: RowPinningState | undefined,
): Record<string, RowPinningPosition> | undefined {
  if (!rowPinning) return undefined
  const top = rowPinning.top as ReadonlyArray<string> | undefined
  const bottom = rowPinning.bottom as ReadonlyArray<string> | undefined
  if (!top?.length && !bottom?.length) return undefined

  const cached = pinnedRowMapCache.get(rowPinning)
  if (cached) return cached

  const map = makeObjectMap<RowPinningPosition>()
  if (bottom) {
    for (let i = 0; i < bottom.length; i++) {
      map[bottom[i]!] = 'bottom'
    }
  }
  if (top) {
    for (let i = 0; i < top.length; i++) {
      map[top[i]!] = 'top'
    }
  }
  pinnedRowMapCache.set(rowPinning, map)
  return map
}

function filterOutIds(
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

// State Utils

/**
 * Creates the default row pinning state.
 *
 * Both pinning regions start empty. Reset APIs use this value when
 * `defaultState` is `true`.
 *
 * @example
 * ```ts
 * const pinning = getDefaultRowPinningState()
 * ```
 */
export function getDefaultRowPinningState(): RowPinningState {
  return {
    top: [],
    bottom: [],
  }
}

/**
 * Routes a row pinning updater through the table's row-pinning change handler.
 *
 * The updater may be a next `{ top, bottom }` state or a function of the
 * previous state, matching the instance `table.setRowPinning` behavior.
 *
 * @example
 * ```ts
 * table_setRowPinning(table, (old) => ({ ...old, top: [rowId] }))
 * ```
 */
export function table_setRowPinning<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  updater: Updater<RowPinningState>,
): void {
  setStateSlice(table, 'rowPinning', updater)
}

/**
 * Resets `rowPinning` to the configured initial state or feature default.
 *
 * With no argument, the reset clones `table.initialState.rowPinning` when it
 * exists. Passing `true` ignores initial state and resets to empty top/bottom
 * arrays.
 *
 * @example
 * ```ts
 * table_resetRowPinning(table)
 * table_resetRowPinning(table, true)
 * ```
 */
export function table_resetRowPinning<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>, defaultState?: boolean): void {
  table_setRowPinning(
    table,
    defaultState
      ? getDefaultRowPinningState()
      : cloneState(
          table.initialState.rowPinning ?? getDefaultRowPinningState(),
        ),
  )
}

// Table Utils

/**
 * Checks whether any rows are pinned.
 *
 * Omit `position` to check both regions, or pass `'top'`/`'bottom'` to inspect
 * one region.
 *
 * @example
 * ```ts
 * const hasPinnedRows = table_getIsSomeRowsPinned(table)
 * ```
 */
export function table_getIsSomeRowsPinned<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  position?: RowPinningPosition,
): boolean {
  const rowPinning = table.atoms.rowPinning?.get() as
    | Partial<RowPinningState>
    | undefined

  if (!position) {
    return Boolean(rowPinning?.top?.length || rowPinning?.bottom?.length)
  }
  return Boolean(rowPinning?.[position]?.length)
}

function stockRowIndex<TFeatures extends TableFeatures, TData extends RowData>(
  rows: ReadonlyArray<Row<TFeatures, TData>>,
  id: string,
): number {
  const idx = +id
  return idx >= 0 && rows[idx]?.id === id ? idx : -1
}

function table_getPinnedRows<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  position: 'top' | 'bottom',
): Array<Row<TFeatures, TData>> {
  const pinnedRowIds = table.atoms.rowPinning?.get()?.[position]
  if (!pinnedRowIds?.length) return []

  const result: Array<Row<TFeatures, TData>> = []

  if (table.options.keepPinnedRows ?? true) {
    // get all rows that are pinned even if they would not be otherwise
    // visible; account for expanded parent rows, but not pagination/filtering
    const prePaginated = table.getPrePaginatedRowModel()
    const core = table.getCoreRowModel()
    const flatStock =
      prePaginated === core &&
      !table.options.getRowId &&
      isStockFn(table.getRowId) &&
      core.rows[0]?.id === '0'
    let preById: Record<string, Row<TFeatures, TData>> | undefined
    let coreById: Record<string, Row<TFeatures, TData>> | undefined

    for (let i = 0; i < pinnedRowIds.length; i++) {
      const rowId = pinnedRowIds[i]!
      let fullRow: Row<TFeatures, TData> | undefined
      if (flatStock && !rowId.includes('.')) {
        fullRow = core.rows[stockRowIndex(core.rows, rowId)]
      } else {
        preById ??= prePaginated.rowsById
        if (hasOwn(preById, rowId)) fullRow = preById[rowId]
        if (!fullRow && core !== prePaginated) {
          coreById ??= core.rowsById
          if (hasOwn(coreById, rowId)) fullRow = coreById[rowId]
        }
      }
      if (!fullRow || !getIsAllParentsExpanded(fullRow)) continue
      ;(
        fullRow as Row<TFeatures, TData> & { position?: RowPinningPosition }
      ).position = position
      result.push(fullRow)
    }
    return result
  }

  // else get only visible rows that are pinned (O(N + P), preserves order & duplicates)
  const visibleRows = table.getRowModel().rows
  const wanted = makeObjectMap<Row<TFeatures, TData> | null>()
  let remaining = 0
  for (let i = 0; i < pinnedRowIds.length; i++) {
    const rowId = pinnedRowIds[i]!
    if (!(rowId in wanted)) {
      wanted[rowId] = null
      remaining++
    }
  }

  for (let i = 0; i < visibleRows.length; i++) {
    const row = visibleRows[i]!
    if (wanted[row.id] === null) {
      wanted[row.id] = row
      if (--remaining === 0) break
    }
  }

  for (let i = 0; i < pinnedRowIds.length; i++) {
    const row = wanted[pinnedRowIds[i]!]
    if (!row) continue
    ;(row as Row<TFeatures, TData> & { position?: RowPinningPosition }).position =
      position
    result.push(row)
  }
  return result
}

/**
 * Resolves the visible rows pinned to the top region.
 *
 * The result follows `state.rowPinning.top` order and marks each row with
 * `position = 'top'`.
 *
 * @example
 * ```ts
 * const rows = table_getTopRows(table)
 * ```
 */
export function table_getTopRows<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>): Array<Row<TFeatures, TData>> {
  return table_getPinnedRows(table, 'top')
}

/**
 * Resolves the visible rows pinned to the bottom region.
 *
 * The result follows `state.rowPinning.bottom` order and marks each row with
 * `position = 'bottom'`.
 *
 * @example
 * ```ts
 * const rows = table_getBottomRows(table)
 * ```
 */
export function table_getBottomRows<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>): Array<Row<TFeatures, TData>> {
  return table_getPinnedRows(table, 'bottom')
}

/**
 * Resolves rows that are not pinned to top or bottom.
 *
 * The current row model is filtered by `state.rowPinning.top` and
 * `state.rowPinning.bottom`.
 *
 * @example
 * ```ts
 * const rows = table_getCenterRows(table)
 * ```
 */
export function table_getCenterRows<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>): Array<Row<TFeatures, TData>> {
  const allRows = table.getRowModel().rows
  const pinnedMap = getPinnedRowMap(table.atoms.rowPinning?.get())
  if (!pinnedMap) return allRows

  const len = allRows.length
  if (
    len > 256 &&
    !table.options.getRowId &&
    isStockFn(table.getRowId) &&
    allRows === table.getCoreRowModel().rows &&
    allRows[0]!.id === '0'
  ) {
    const ids = Object.keys(pinnedMap)
    const excluded: Array<number> = []
    for (let i = 0; i < ids.length; i++) {
      const idx = stockRowIndex(allRows, ids[i]!)
      if (idx >= 0) excluded.push(idx)
    }
    if (!excluded.length) return allRows
    if (excluded.length <= 3) {
      excluded.sort((a, b) => b - a)
      const result = allRows.slice()
      for (let i = 0; i < excluded.length; i++) {
        result.splice(excluded[i]!, 1)
      }
      return result
    }
  }

  const result = new Array<Row<TFeatures, TData>>(len)
  let outLen = 0
  for (let i = 0; i < len; i++) {
    const row = allRows[i]!
    if (!pinnedMap[row.id]) {
      result[outLen++] = row
    }
  }
  result.length = outLen
  return result
}

// Row Utils

/**
 * Checks whether this row can be pinned.
 *
 * `options.enableRowPinning` may be a boolean or a row predicate; it defaults
 * to `true`.
 *
 * @example
 * ```ts
 * const canPin = row_getCanPin(row)
 * ```
 */
export function row_getCanPin<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(row: Row<TFeatures, TData>): boolean {
  const { enableRowPinning } = row.table.options
  if (typeof enableRowPinning === 'function') {
    return enableRowPinning(row)
  }
  return enableRowPinning ?? true
}

/**
 * Reads this row's current pinning region.
 *
 * Rows listed in `state.rowPinning.top` return `'top'`, rows listed in
 * `bottom` return `'bottom'`, and unpinned rows return `false`.
 *
 * @example
 * ```ts
 * const position = row_getIsPinned(row)
 * ```
 */
export function row_getIsPinned<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(row: Row<TFeatures, TData>): RowPinningPosition {
  return getPinnedRowMap(row.table.atoms.rowPinning?.get())?.[row.id] ?? false
}

/**
 * Finds this row's visible index within its pinned region.
 *
 * Unpinned rows return `-1`.
 *
 * @example
 * ```ts
 * const index = row_getPinnedIndex(row)
 * ```
 */
export function row_getPinnedIndex<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(row: Row<TFeatures, TData>): number {
  const position = row_getIsPinned(row)
  if (!position) return -1

  const visiblePinnedRows =
    position === 'top'
      ? callMemoOrStaticFn(row.table, 'getTopRows', table_getTopRows)
      : callMemoOrStaticFn(row.table, 'getBottomRows', table_getBottomRows)

  const rowId = row.id
  for (let i = 0; i < visiblePinnedRows.length; i++) {
    if (visiblePinnedRows[i]!.id === rowId) return i
  }
  return -1
}

/**
 * Pins or unpins a row.
 *
 * Optional flags let callers include parent rows or leaf rows when updating
 * the row pinning state.
 *
 * @example
 * ```ts
 * row_pin(row, 'top')
 * ```
 */
export function row_pin<TFeatures extends TableFeatures, TData extends RowData>(
  row: Row<TFeatures, TData>,
  position: RowPinningPosition,
  includeLeafRows?: boolean,
  includeParentRows?: boolean,
): void {
  const rowIds = new Set<string>()
  if (includeParentRows) {
    const parentRows = row.getParentRows()
    for (let i = 0; i < parentRows.length; i++) {
      rowIds.add(parentRows[i]!.id)
    }
  }
  rowIds.add(row.id)
  if (includeLeafRows) {
    const leafRows = row.getLeafRows()
    for (let i = 0; i < leafRows.length; i++) {
      rowIds.add(leafRows[i]!.id)
    }
  }

  table_setRowPinning(row.table, (old) => {
    const prev = old as Partial<RowPinningState> | undefined
    const nextTop = filterOutIds(prev?.top, rowIds)
    const nextBottom = filterOutIds(prev?.bottom, rowIds)

    if (position === 'top') {
      for (const id of rowIds) nextTop.push(id)
    } else if (position === 'bottom') {
      for (const id of rowIds) nextBottom.push(id)
    }

    return {
      top: nextTop,
      bottom: nextBottom,
    }
  })
}
