import { cloneState, hasOwn, makeObjectMap, setStateSlice } from '../../utils'
import {
  getGroupedRowRawRows,
  hasOwnCacheKey,
  isStockFlatRowModel,
} from '../../core/internalCache'
import type { RowData, Updater } from '../../types/type-utils'
import type { TableFeatures } from '../../types/TableFeatures'
import type { Table_Internal } from '../../types/Table'
import type { Row } from '../../types/Row'
import type { RowModel } from '../../core/row-models/coreRowModelsFeature.types'
import type {
  ExpandedState,
  ExpandedStateList,
} from './rowExpandingFeature.types'

function hasExpandableSubRows<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(row: Row<TFeatures, TData>): boolean {
  return (getGroupedRowRawRows(row) ?? row.subRows).length > 0
}

function isExpandedRowId(
  expanded: ExpandedState | undefined,
  rowId: string,
): boolean {
  return (
    expanded === true ||
    !!(expanded && hasOwn(expanded, rowId) && expanded[rowId])
  )
}

function getModelRows<TFeatures extends TableFeatures, TData extends RowData>(
  rm: RowModel<TFeatures, TData>,
): ReadonlyArray<Row<TFeatures, TData>> {
  return isStockFlatRowModel(rm) ? rm.rows : rm.flatRows
}

function getExpandableRows<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  rm: RowModel<TFeatures, TData>,
): ReadonlyArray<Row<TFeatures, TData>> | undefined {
  return isStockFlatRowModel(rm) && !table.options.getRowCanExpand
    ? undefined
    : getModelRows(rm)
}

/**
 * Creates the default expanded state.
 *
 * The feature default is an empty map, meaning no rows are expanded. Reset APIs
 * use this value when `defaultState` is `true`.
 *
 * @example
 * ```ts
 * const expanded = getDefaultExpandedState()
 * ```
 */
export function getDefaultExpandedState(): ExpandedState {
  return makeObjectMap()
}

/**
 * Schedules an expanded-state reset after row-structure changes.
 *
 * The reset runs when `autoResetAll`, `autoResetExpanded`, or the default
 * client-side expanding behavior allows it. Manual expanding opts out unless
 * the reset options explicitly opt back in.
 *
 * @example
 * ```ts
 * table_autoResetExpanded(table)
 * ```
 */
export function table_autoResetExpanded<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  // The core row model is available without the expanding feature. Avoid
  // routing an update when this table has no expanded state to reset.
  if (!table.atoms.expanded) return

  if (
    table.options.autoResetAll ??
    table.options.autoResetExpanded ??
    !table.options.manualExpanding
  ) {
    table._reactivity.schedule(() => table_resetExpanded(table))
  }
}

/**
 * Routes an expanded-state updater through the table's expanded change handler.
 *
 * The updater may be `true`, a row-id map, or a function of the previous
 * expanded state, matching the instance `table.setExpanded` behavior.
 *
 * @example
 * ```ts
 * table_setExpanded(table, (old) => ({ ...old, [rowId]: true }))
 * ```
 */
export function table_setExpanded<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>, updater: Updater<ExpandedState>) {
  // Unguarded: expanded maps scale with row count, the toggle paths already
  // no-op via O(1) membership/sentinel checks, and a structural compare
  // cannot know that the `true` sentinel and a materialized row-id map are
  // semantically interchangeable. The auto-reset path guards in reset below.
  table.options.onExpandedChange?.(updater)
}

/**
 * Expands or collapses every row.
 *
 * Passing `true` stores the special expanded-all state. Passing `false` stores
 * an empty map. Omitting the value toggles based on whether all rows are
 * currently expanded.
 *
 * The call is a no-op (no `onExpandedChange`) when no row can expand or when
 * the requested state matches the current state exactly.
 *
 * @example
 * ```ts
 * table_toggleAllRowsExpanded(table)
 * ```
 */
export function table_toggleAllRowsExpanded<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>, expanded?: boolean) {
  const currentExpanded = table.atoms.expanded?.get() ?? {}

  if (expanded ?? !table_getIsAllRowsExpanded(table)) {
    if (currentExpanded === true) return
    if (!table_getCanSomeRowsExpand(table)) return
    table_setExpanded(table, true)
  } else {
    if (currentExpanded !== true && !hasOwnCacheKey(currentExpanded)) return
    table_setExpanded(table, makeObjectMap())
  }
}

/**
 * Resets `expanded` to the configured initial state or feature default.
 *
 * With no argument, the reset clones `table.initialState.expanded` when it
 * exists. Passing `true` ignores initial state and resets to `{}`.
 *
 * @example
 * ```ts
 * table_resetExpanded(table)
 * table_resetExpanded(table, true)
 * ```
 */
export function table_resetExpanded<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>, defaultState?: boolean) {
  const initialExpanded = table.initialState.expanded
  setStateSlice(
    table,
    'expanded',
    defaultState
      ? makeObjectMap()
      : initialExpanded === true
        ? true
        : Object.assign(
            makeObjectMap<boolean | undefined>(),
            cloneState(initialExpanded ?? {}),
          ),
  )
}

/**
 * Checks whether at least one pre-paginated row can expand.
 *
 * Pagination is intentionally ignored so controls can reflect expandable rows
 * that may not be on the current page.
 *
 * @example
 * ```ts
 * const canExpand = table_getCanSomeRowsExpand(table)
 * ```
 */
export function table_getCanSomeRowsExpand<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  const rm = table.getPrePaginatedRowModel()
  const rows = table.options.getRowCanExpand
    ? getModelRows(rm)
    : isStockFlatRowModel(rm)
      ? undefined
      : rm.rows
  return !!rows?.some(row_getCanExpand)
}

/**
 * Creates an event handler that toggles all rows expanded.
 *
 * @example
 * ```ts
 * const onClick = table_getToggleAllRowsExpandedHandler(table)
 * ```
 */
export function table_getToggleAllRowsExpandedHandler<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>): (_e: unknown) => void {
  return () => table_toggleAllRowsExpanded(table)
}

/**
 * Checks whether any row is expanded.
 *
 * The special expanded-all value `true` counts as some rows expanded.
 *
 * @example
 * ```ts
 * const someExpanded = table_getIsSomeRowsExpanded(table)
 * ```
 */
export function table_getIsSomeRowsExpanded<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  if (table.options.getIsRowExpanded) {
    return getModelRows(table.getRowModel()).some(row_getIsExpanded)
  }
  const expanded = table.atoms.expanded?.get() ?? {}
  return expanded === true || Object.values(expanded).some(Boolean)
}

/**
 * Checks whether every expandable row in the current row model is expanded.
 *
 * The special expanded-all value `true` returns true immediately. Empty
 * expanded state returns false. Rows that cannot expand are ignored, so a
 * materialized expanded-all map (which only contains expandable row ids)
 * still counts as all rows expanded.
 *
 * @example
 * ```ts
 * const allExpanded = table_getIsAllRowsExpanded(table)
 * ```
 */
export function table_getIsAllRowsExpanded<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  const expanded = table.atoms.expanded?.get() ?? {}

  if (!table.options.getIsRowExpanded) {
    if (expanded === true || !hasOwnCacheKey(expanded)) {
      return expanded === true
    }
  }

  const rm = table.getRowModel()
  const flat = isStockFlatRowModel(rm)
  if (
    flat
      ? !table.options.getRowCanExpand
      : rm.rows.some((r) => row_getCanExpand(r) && !row_getIsExpanded(r))
  ) {
    return false
  }
  let hasExpandable = false
  for (const row of flat ? rm.rows : rm.flatRows) {
    if (row_getCanExpand(row)) {
      if (!row_getIsExpanded(row)) return false
      hasExpandable = true
    }
  }
  return hasExpandable
}

/**
 * Computes the deepest expanded row depth.
 *
 * Prefers each expanded row's `depth + 1` from the current row model and falls
 * back to `.`-delimited id segment count for stale or synthetic ids absent
 * from `rowsById`.
 *
 * @example
 * ```ts
 * const depth = table_getExpandedDepth(table)
 * ```
 */
export function table_getExpandedDepth<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  let maxDepth = 0
  const expanded = table.atoms.expanded?.get()
  const getIsRowExpanded = table.options.getIsRowExpanded

  if (expanded === true || getIsRowExpanded) {
    const rm = table.getRowModel()
    const flatRows = getExpandableRows(table, rm)
    if (!flatRows) return 0
    const flat = isStockFlatRowModel(rm)
    for (const row of flatRows) {
      if (
        row_getCanExpand(row) &&
        (!getIsRowExpanded || row_getIsExpanded(row))
      ) {
        if (flat) return 1
        maxDepth = Math.max(maxDepth, row.depth + 1)
      }
    }
    return maxDepth
  }

  if (!expanded) return 0

  let rm: RowModel<TFeatures, TData> | undefined
  let flat = false
  let pending: Record<string, true> | undefined
  let remaining = 0

  for (const id in expanded) {
    if (hasOwn(expanded, id) && expanded[id]) {
      if (!rm) flat = isStockFlatRowModel((rm = table.getPreExpandedRowModel()))
      if (flat && !id.includes('.')) {
        maxDepth ||= 1
      } else {
        ;(pending ??= makeObjectMap<true>())[id] = true
        remaining++
      }
    }
  }

  if (remaining) {
    const deferred: Array<Row<TFeatures, TData>> = []
    const visit = (
      rows: ReadonlyArray<Row<TFeatures, TData>>,
      baseDepth?: number,
    ) => {
      for (const r of rows) {
        const depth = baseDepth ?? r.depth
        if (pending![r.id]) {
          delete pending![r.id]
          if (depth >= maxDepth) maxDepth = depth + 1
          if (!--remaining) return
        }
        const raw = getGroupedRowRawRows(r) as
          | ReadonlyArray<Row<TFeatures, TData>>
          | undefined
        if (raw) {
          if (baseDepth == null) deferred.push(r)
        } else if (r.subRows.length) {
          visit(r.subRows, baseDepth == null ? undefined : depth + 1)
          if (!remaining) return
        }
      }
    }
    visit(rm!.rows)
    for (const g of deferred) {
      if (!remaining) break
      visit(
        getGroupedRowRawRows(g) as ReadonlyArray<Row<TFeatures, TData>>,
        g.depth + 1,
      )
    }
    for (const id in pending) {
      maxDepth = Math.max(maxDepth, id.split('.').length)
    }
  }

  return maxDepth
}

/**
 * Expands or collapses this row.
 *
 * Omitting `expanded` toggles the row. If the current state is expanded-all,
 * the function first materializes that state into a row-id map (containing
 * only expandable row ids) before applying the row-specific change.
 *
 * The call is a no-op (no `onExpandedChange`) when the requested state matches
 * the current state, or when expanding a row that cannot expand. Collapsing is
 * always allowed so stale expanded ids can be cleaned up.
 *
 * @example
 * ```ts
 * row_toggleExpanded(row)
 * ```
 */
export function row_toggleExpanded<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(row: Row<TFeatures, TData>, expanded?: boolean) {
  const table = row.table
  const currentExists = isExpandedRowId(table.atoms.expanded?.get(), row.id)
  const targetExpanded = expanded ?? !currentExists

  if (targetExpanded === currentExists) return
  if (targetExpanded && !row_getCanExpand(row)) return

  table_setExpanded(table, (old) => {
    if (isExpandedRowId(old, row.id) === targetExpanded) return old

    const oldExpanded: ExpandedStateList = makeObjectMap()

    if (old === true) {
      const rows = getExpandableRows(table, table.getPrePaginatedRowModel())
      if (rows) {
        for (const r of rows) {
          if (r.id !== row.id && row_getCanExpand(r)) oldExpanded[r.id] = true
        }
      }
    } else if (targetExpanded) {
      Object.assign(oldExpanded, old)
      oldExpanded[row.id] = true
    } else {
      for (const rowId in old) {
        if (rowId !== row.id && hasOwn(old, rowId) && old[rowId]) {
          oldExpanded[rowId] = true
        }
      }
    }

    return oldExpanded
  })
}

/**
 * Checks whether this row is expanded.
 *
 * `options.getIsRowExpanded` can override state-derived behavior. Otherwise
 * the row is expanded when expanded state is `true` or contains this row id.
 *
 * @example
 * ```ts
 * const expanded = row_getIsExpanded(row)
 * ```
 */
export function row_getIsExpanded<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(row: Row<TFeatures, TData>) {
  return !!(
    row.table.options.getIsRowExpanded?.(row) ??
    isExpandedRowId(row.table.atoms.expanded?.get(), row.id)
  )
}

/**
 * Checks whether this row can be expanded.
 *
 * `options.getRowCanExpand` wins when provided. Otherwise rows can expand when
 * expanding is enabled and the row has subRows.
 *
 * @example
 * ```ts
 * const canExpand = row_getCanExpand(row)
 * ```
 */
export function row_getCanExpand<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(row: Row<TFeatures, TData>) {
  return (
    row.table.options.getRowCanExpand?.(row) ??
    ((row.table.options.enableExpanding ?? true) && hasExpandableSubRows(row))
  )
}

/**
 * Checks whether every ancestor of this row is expanded.
 *
 * The current row is not considered; only its parent chain is walked.
 *
 * @example
 * ```ts
 * const parentsExpanded = row_getIsAllParentsExpanded(row)
 * ```
 */
export function row_getIsAllParentsExpanded<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(row: Row<TFeatures, TData>) {
  let currentRow = row
  let visited: Set<string> | undefined

  while (currentRow.parentId !== undefined) {
    const parentId = currentRow.parentId
    if (
      parentId === row.id ||
      parentId === currentRow.id ||
      visited?.has(parentId)
    ) {
      return false
    }
    if (currentRow !== row) {
      visited ??= new Set<string>([row.id])
      visited.add(currentRow.id)
    }
    currentRow = row.table.getRow(parentId, true)
    if (!row_getIsExpanded(currentRow)) return false
  }

  return true
}

/**
 * Creates a row control handler that toggles this row's expanded state.
 *
 * The handler is a no-op when the row cannot expand.
 *
 * @example
 * ```ts
 * const onClick = row_getToggleExpandedHandler(row)
 * ```
 */
export function row_getToggleExpandedHandler<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(row: Row<TFeatures, TData>) {
  const canExpand = row_getCanExpand(row)

  return () => {
    if (canExpand) row_toggleExpanded(row)
  }
}
