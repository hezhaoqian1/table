import { buildHeaderGroups } from '../../core/headers/buildHeaderGroups'
import { getIsColumnVisible } from '../../core/featureStubs'
import { hasOwnCacheKey } from '../../core/internalCache'
import { callMemoOrStaticFn, hasOwn, makeObjectMap } from '../../utils'
import {
  getLeafColumnIndexMap,
  getPinnedColumnMap,
} from './orderByColumnPinning'
import type { HeaderGroup } from '../../types/HeaderGroup'
import type { Cell } from '../../types/Cell'
import type { Row } from '../../types/Row'
import type { RowData } from '../../types/type-utils'
import type { TableFeatures } from '../../types/TableFeatures'
import type { Table_Internal } from '../../types/Table'
import type { Column } from '../../types/Column'
import type { ColumnPinningPosition } from './columnPinningFeature.types'

export function row_getPinnedVisibleCells<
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

export function pickRegion<
  TFeatures extends TableFeatures,
  TData extends RowData,
  T,
>(
  table: Table_Internal<TFeatures, TData>,
  position: 'start' | 'end' | 'center',
  suffix: string,
  fallback: (
    t: Table_Internal<TFeatures, TData>,
    pos: 'start' | 'end' | 'center',
  ) => T,
): T {
  return callMemoOrStaticFn(
    table,
    'get' + position[0]!.toUpperCase() + position.slice(1) + suffix,
    (t) => fallback(t, position),
  )
}

export function table_getRegionLeafColumns<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  position: 'start' | 'end' | 'center',
): Array<Column<TFeatures, TData, unknown>> {
  if (position === 'center') {
    const allLeafColumns = table.getAllLeafColumns()
    const pinnedMap = getPinnedColumnMap(table.atoms.columnPinning?.get())
    return pinnedMap
      ? allLeafColumns.filter((c) => !pinnedMap[c.id])
      : allLeafColumns
  }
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

export function table_getRegionVisibleLeafColumns<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  position: 'start' | 'end' | 'center',
): Array<Column<TFeatures, TData, unknown>> {
  return pickRegion(
    table,
    position,
    'LeafColumns',
    table_getRegionLeafColumns,
  ).filter(getIsColumnVisible)
}

export function table_getRegionHeaderGroups<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  position: 'start' | 'end' | 'center',
): Array<HeaderGroup<TFeatures, TData>> {
  return buildHeaderGroups(
    table.getAllColumns(),
    pickRegion(
      table,
      position,
      'VisibleLeafColumns',
      table_getRegionVisibleLeafColumns,
    ),
    table,
    position,
  )
}

export function getRegionHeaders<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  position: 'start' | 'end' | 'center',
  mode: 0,
): Array<HeaderGroup<TFeatures, TData>>
export function getRegionHeaders<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  position: 'start' | 'end' | 'center',
  mode: 1 | 2,
): HeaderGroup<TFeatures, TData>['headers']
export function getRegionHeaders<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  position: 'start' | 'end' | 'center',
  mode: 0 | 1 | 2,
) {
  if (mode === 2) {
    return pickRegion(table, position, 'FlatHeaders', (t, p) =>
      getRegionHeaders(t, p, 1),
    ).filter((header) => !header.subHeaders.length)
  }
  const groups = pickRegion(
    table,
    position,
    'HeaderGroups',
    table_getRegionHeaderGroups,
  )
  return mode ? groups.flatMap((g) => g.headers) : [...groups].reverse()
}
