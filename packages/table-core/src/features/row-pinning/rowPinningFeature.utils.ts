import { getIsAllParentsExpanded } from '../../core/featureStubs'
import { isStockFlatRowModel } from '../../core/internalCache'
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
  for (const [pos, ids] of [
    ['bottom', bottom],
    ['top', top],
  ] as const) {
    if (ids) for (let i = 0; i < ids.length; i++) map[ids[i]!] = pos
  }
  pinnedRowMapCache.set(rowPinning, map)
  return map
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

  return Boolean(
    position
      ? rowPinning?.[position]?.length
      : rowPinning?.top?.length || rowPinning?.bottom?.length,
  )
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
    const flatStock = prePaginated === core && isStockFlatRowModel(core, true)
    let preById: Record<string, Row<TFeatures, TData>> | undefined
    let coreById: Record<string, Row<TFeatures, TData>> | undefined

    for (let i = 0; i < pinnedRowIds.length; i++) {
      const rowId = pinnedRowIds[i]!
      let fullRow: Row<TFeatures, TData> | undefined
      if (flatStock) {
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
  const core = len > 256 ? table.getCoreRowModel() : undefined
  if (core && allRows === core.rows && isStockFlatRowModel(core, true)) {
    const excluded: Array<number> = []
    for (const id in pinnedMap) {
      const idx = stockRowIndex(allRows, id)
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

  return allRows.filter((row) => !pinnedMap[row.id])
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
  return typeof enableRowPinning === 'function'
    ? enableRowPinning(row)
    : (enableRowPinning ?? true)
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

  return visiblePinnedRows.findIndex((r) => r.id === row.id)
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
  const rowIds = new Set<string>([
    ...(includeParentRows ? row.getParentRows().map((r) => r.id) : []),
    row.id,
    ...(includeLeafRows ? row.getLeafRows().map((r) => r.id) : []),
  ])

  table_setRowPinning(row.table, (old) => {
    const prev = old as Partial<RowPinningState> | undefined
    const next = (list: ReadonlyArray<string> | undefined, add: boolean) => {
      const kept = list ? list.filter((id) => !rowIds.has(id)) : []
      if (add) for (const id of rowIds) kept.push(id)
      return kept
    }
    return {
      top: next(prev?.top, position === 'top'),
      bottom: next(prev?.bottom, position === 'bottom'),
    }
  })
}
