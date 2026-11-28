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

const leafColumnIndexMapCache = /* @__PURE__ */ new WeakMap<
  ReadonlyArray<unknown>,
  Record<string, number>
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
  if (end) {
    for (let i = 0; i < end.length; i++) {
      map[end[i]!] = 'end'
    }
  }
  if (start) {
    for (let i = 0; i < start.length; i++) {
      map[start[i]!] = 'start'
    }
  }
  pinnedColumnMapCache.set(columnPinning, map)
  return map
}

/** @internal */
export function getLeafColumnIndexMap(
  leafColumns: ReadonlyArray<{ readonly id: string }>,
): Record<string, number> {
  const cached = leafColumnIndexMapCache.get(leafColumns)
  if (cached) return cached

  const map = makeObjectMap<number>()
  for (let i = 0; i < leafColumns.length; i++) {
    map[leafColumns[i]!.id] = i
  }
  leafColumnIndexMapCache.set(leafColumns, map)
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
  if (!pinnedMap || !columnPinning) {
    return items
  }
  const start = columnPinning.start as ReadonlyArray<string> | undefined
  const end = columnPinning.end as ReadonlyArray<string> | undefined

  const providedById = getItemsByColumnId?.()
  const pinnedItems = providedById ? undefined : makeObjectMap<TItem>()
  const center: Array<TItem> = []

  for (let i = 0; i < items.length; i++) {
    const item = items[i]!
    const colId = getColumnId(item)
    if (pinnedMap[colId]) {
      if (pinnedItems) pinnedItems[colId] = item
    } else {
      center.push(item)
    }
  }

  const lookup = providedById ?? pinnedItems!
  const ordered: Array<TItem> = []
  if (start) {
    for (let i = 0; i < start.length; i++) {
      const colId = start[i]!
      const item = providedById
        ? hasOwn(lookup, colId)
          ? lookup[colId]
          : undefined
        : lookup[colId]
      if (item !== undefined) ordered.push(item)
    }
  }
  for (let i = 0; i < center.length; i++) {
    ordered.push(center[i]!)
  }
  if (end) {
    for (let i = 0; i < end.length; i++) {
      const colId = end[i]!
      const item = providedById
        ? hasOwn(lookup, colId)
          ? lookup[colId]
          : undefined
        : lookup[colId]
      if (item !== undefined) ordered.push(item)
    }
  }
  return ordered
}
