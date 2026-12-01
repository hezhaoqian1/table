import { hasOwn, makeObjectMap } from '../../utils'
import type { Table_Internal } from '../../types/Table'
import type { TableFeatures } from '../../types/TableFeatures'
import type { RowData } from '../../types/type-utils'
import type {
  ColumnPinningPosition,
  ColumnPinningState,
} from './columnPinningFeature.types'

/**
 * Display order for column pinning, shared through the `orderByColumnPinning`
 * feature stub so that the core headers, row visible cells, and cell selection
 * don't bundle it when the column pinning feature is not registered.
 *
 * Internal: not exported from any package entry point.
 */

const pinnedColumnMapCache = /* @__PURE__ */ new WeakMap<
  ColumnPinningState,
  Record<string, ColumnPinningPosition>
>()

/** @internal */
export function getPinnedColumnMap(
  columnPinning: ColumnPinningState | undefined,
): Record<string, ColumnPinningPosition> | undefined {
  if (!columnPinning) return undefined
  const start = columnPinning.start as ReadonlyArray<string> | undefined
  const end = columnPinning.end as ReadonlyArray<string> | undefined
  if (!start?.length && !end?.length) return undefined

  const cached = pinnedColumnMapCache.get(columnPinning)
  if (cached) return cached

  const map = makeObjectMap<ColumnPinningPosition>()
  for (const [pos, ids] of [
    ['end', end],
    ['start', start],
  ] as const) {
    if (ids) for (const id of ids) map[id] = pos
  }
  pinnedColumnMapCache.set(columnPinning, map)
  return map
}

/**
 * Orders items that each belong to a leaf column, such as visible leaf
 * columns or a row's visible cells: start-pinned items in pinning order, then
 * unpinned items in their given order, then end-pinned items in pinning order.
 * Pinned ids that match no item are skipped.
 *
 * `getItemsByColumnId` can return an existing lookup of the same items, which
 * is only read when something is pinned.
 */
export function orderByColumnPinning<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TItem,
>(
  table: Table_Internal<TFeatures, TData>,
  items: Array<TItem>,
  getColumnId: (item: TItem) => string,
  getItemsByColumnId?: () => Record<string, TItem | undefined>,
): Array<TItem> {
  const columnPinning = table.atoms.columnPinning?.get()
  const pinnedMap = getPinnedColumnMap(columnPinning)
  if (!pinnedMap || !columnPinning) return items

  const providedById = getItemsByColumnId?.()
  const pinnedItems = providedById ? undefined : makeObjectMap<TItem>()
  const center: Array<TItem> = []

  for (const item of items) {
    const colId = getColumnId(item)
    if (pinnedMap[colId]) {
      if (pinnedItems) pinnedItems[colId] = item
    } else {
      center.push(item)
    }
  }

  const lookup = providedById ?? pinnedItems!
  const ordered: Array<TItem> = []
  const pushPinned = (ids: ReadonlyArray<string> | undefined) => {
    if (!ids) return
    for (const colId of ids) {
      if (!providedById || hasOwn(lookup, colId)) {
        const item = lookup[colId]
        if (item !== undefined) ordered.push(item)
      }
    }
  }
  pushPinned(columnPinning.start)
  for (const c of center) ordered.push(c)
  pushPinned(columnPinning.end)
  return ordered
}
