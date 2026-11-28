import {
  callMemoOrStaticFn,
  cloneState,
  copyInstancePropertiesWithoutMemos,
  hasOwn,
  makeObjectMap,
} from '../../utils'
import { defineLazyProp, hasOwnCacheKey } from '../../core/internalCache'
import type { RowData, Updater } from '../../types/type-utils'
import type { TableFeatures } from '../../types/TableFeatures'
import type { RowModel } from '../../core/row-models/coreRowModelsFeature.types'
import type { Table_Internal } from '../../types/Table'
import type { Row } from '../../types/Row'
import type {
  RowSelectionState,
  ToggleSelectedOptions,
} from './rowSelectionFeature.types'

type SubRowSelectedState = boolean | 'some' | 'all'

interface SubRowSelectionCacheEntry {
  readonly rowSelection: RowSelectionState
  readonly enableRowSelection: unknown
  readonly isNullProto: boolean
  readonly map: WeakMap<object, SubRowSelectedState>
}

interface AllSelectedRowModelEntry {
  readonly rowModel: object
  readonly isFlat: boolean
}

const subRowSelectionCache = /* @__PURE__ */ new WeakMap<
  object,
  SubRowSelectionCacheEntry
>()

const allSelectedRowModelMap = /* @__PURE__ */ new WeakMap<
  RowSelectionState,
  AllSelectedRowModelEntry
>()

function hasSelectedRow(
  rowSelection: RowSelectionState | undefined,
): boolean {
  if (!rowSelection) return false
  if (allSelectedRowModelMap.has(rowSelection)) return true
  const isNullProto = Object.getPrototypeOf(rowSelection) === null
  for (const id in rowSelection) {
    if ((isNullProto || hasOwn(rowSelection, id)) && rowSelection[id]) {
      return true
    }
  }
  return false
}

function buildRowsById<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  rows: ReadonlyArray<Row<TFeatures, TData>>,
): Record<string, Row<TFeatures, TData>> {
  const map = makeObjectMap<Row<TFeatures, TData>>()
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!
    map[row.id] = row
  }
  return map
}

// State APIs

/**
 * Creates the default row selection state.
 *
 * The feature default is an empty map, meaning no rows are selected. Reset APIs
 * use this value when `defaultState` is `true`.
 *
 * @example
 * ```ts
 * const selection = getDefaultRowSelectionState()
 * ```
 */
export function getDefaultRowSelectionState(): RowSelectionState {
  return makeObjectMap()
}

/**
 * Routes a row selection updater through the table's selection change handler.
 *
 * The updater may be a next selection map or a function of the previous map,
 * matching the instance `table.setRowSelection` behavior.
 *
 * @example
 * ```ts
 * table_setRowSelection(table, (old) => ({ ...old, [rowId]: true }))
 * ```
 */
export function table_setRowSelection<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  updater: Updater<RowSelectionState>,
) {
  // Unguarded: there is no auto reset and selection maps can scale to the
  // full row count, where an O(n) comparison on every gesture would be pure
  // overhead for real changes.
  table.options.onRowSelectionChange?.(updater)
}

/**
 * Resets `rowSelection` to the configured initial state or feature default.
 *
 * With no argument, the reset clones `table.initialState.rowSelection` when it
 * exists. Passing `true` ignores initial state and resets to `{}`.
 *
 * @example
 * ```ts
 * table_resetRowSelection(table)
 * table_resetRowSelection(table, true)
 * ```
 */
export function table_resetRowSelection<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>, defaultState?: boolean) {
  // @ts-ignore - _lastSelectedRowId is part of the RowSelection feature
  table._lastSelectedRowId = null
  table_setRowSelection(
    table,
    defaultState
      ? makeObjectMap()
      : Object.assign(
          makeObjectMap<true>(),
          cloneState(table.initialState.rowSelection ?? {}),
        ),
  )
}

// Table APIs

/**
 * Selects or deselects every selectable row before grouping.
 *
 * Omitting `value` toggles based on `table_getIsAllRowsSelected(table)`.
 * Selecting skips sub-rows whose ancestors block descent via
 * `enableSubRowSelection`. Deselecting removes matching selectable ids from the
 * existing selection map; rows that cannot be selected keep their selection
 * unless `opts.deselectAll` is `true`.
 *
 * @example
 * ```ts
 * table_toggleAllRowsSelected(table)
 * ```
 */
export function table_toggleAllRowsSelected<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  value?: boolean,
  opts?: { deselectAll?: boolean },
) {
  // @ts-ignore - _lastSelectedRowId is part of the RowSelection feature
  table._lastSelectedRowId = null
  table_setRowSelection(table, (old) => {
    const resolvedValue =
      typeof value !== 'undefined'
        ? value
        : !callMemoOrStaticFn(
            table,
            'getIsAllRowsSelected',
            table_getIsAllRowsSelected,
          )

    if (!resolvedValue) {
      if (opts?.deselectAll) {
        // deselectAll opt: clear the whole selection map instead of deleting ids one-by-one
        return makeObjectMap<true>()
      }

      const enableRowSelection = table.options.enableRowSelection
      if (enableRowSelection === false) {
        return Object.assign(makeObjectMap<true>(), old)
      }

      const oldAllEntry = allSelectedRowModelMap.get(old)
      if (oldAllEntry) {
        const preGroupedRowModel = table.getPreGroupedRowModel()
        if (
          (enableRowSelection === true || enableRowSelection === undefined) &&
          oldAllEntry.rowModel === preGroupedRowModel
        ) {
          return makeObjectMap<true>()
        }
      } else if (!hasOwnCacheKey(old)) {
        return makeObjectMap<true>()
      }

      const enableRowSelectionFn =
        typeof enableRowSelection === 'function'
          ? enableRowSelection
          : undefined
      const preGroupedRowModel = table.getPreGroupedRowModel()
      const rowsByIdDesc = Object.getOwnPropertyDescriptor(
        preGroupedRowModel,
        'rowsById',
      )

      if (rowsByIdDesc && !rowsByIdDesc.get) {
        const rowsById = preGroupedRowModel.rowsById
        const isNullProtoOld = Object.getPrototypeOf(old) === null
        const isNullProtoById = Object.getPrototypeOf(rowsById) === null
        const next = makeObjectMap<true>()
        for (const id in old) {
          if (!isNullProtoOld && !hasOwn(old, id)) continue
          const row =
            isNullProtoById || hasOwn(rowsById, id) ? rowsById[id] : undefined
          if (!row || (enableRowSelectionFn && !enableRowSelectionFn(row))) {
            next[id] = old[id]!
          }
        }
        return next
      }

      const rowSelection = Object.assign(makeObjectMap<true>(), old)
      const preGroupedFlatRows = preGroupedRowModel.flatRows
      for (let i = 0; i < preGroupedFlatRows.length; i++) {
        const row = preGroupedFlatRows[i]!
        if (
          row.id in rowSelection &&
          (!enableRowSelectionFn || enableRowSelectionFn(row))
        ) {
          delete rowSelection[row.id]
        }
      }
      return rowSelection
    }

    const enableRowSelection = table.options.enableRowSelection
    if (enableRowSelection === false) {
      return Object.assign(makeObjectMap<true>(), old)
    }

    const preGroupedRowModel = table.getPreGroupedRowModel()
    const preGroupedFlatRows = preGroupedRowModel.flatRows
    const len = preGroupedFlatRows.length
    const enableSubRowSelection = table.options.enableSubRowSelection

    // We don't use `mutateRowIsSelected` here for performance reasons.
    // All of the rows are flat already, so it wouldn't be worth it
    if (
      (enableRowSelection === true || enableRowSelection === undefined) &&
      (enableSubRowSelection === true || enableSubRowSelection === undefined)
    ) {
      const oldAllEntry = allSelectedRowModelMap.get(old)
      if (oldAllEntry && oldAllEntry.rowModel === preGroupedRowModel) {
        const rowSelection = Object.assign(makeObjectMap<true>(), old)
        allSelectedRowModelMap.set(rowSelection, oldAllEntry)
        return rowSelection
      }

      const hasOldKeys = hasOwnCacheKey(old)
      const rowSelection = hasOldKeys
        ? Object.assign(makeObjectMap<true>(), old)
        : makeObjectMap<true>()
      let isFlat = preGroupedRowModel.rows.length === len
      for (let i = 0; i < len; i++) {
        const row = preGroupedFlatRows[i]!
        rowSelection[row.id] = true
        if (isFlat && row.subRows.length) {
          isFlat = false
        }
      }
      if (len > 0 && !hasOldKeys) {
        allSelectedRowModelMap.set(rowSelection, {
          rowModel: preGroupedRowModel,
          isFlat,
        })
      }
      return rowSelection
    }

    const rowSelection = Object.assign(makeObjectMap<true>(), old)
    let subtreeCache: Map<string, boolean> | undefined
    const needSubtreeCache = typeof enableSubRowSelection === 'function'
    for (let i = 0; i < len; i++) {
      const row = preGroupedFlatRows[i]!
      if (needSubtreeCache && row.parentId !== undefined) {
        subtreeCache ??= new Map<string, boolean>()
      }
      if (isRowSelectableInSelectAll(row, subtreeCache)) {
        rowSelection[row.id] = true
      }
    }

    return rowSelection
  })
}

/**
 * Selects or deselects every selectable row on the current page.
 *
 * Omitting `value` toggles based on `table_getIsAllPageRowsSelected(table)`.
 * Child rows are included when sub-row selection allows it.
 *
 * @example
 * ```ts
 * table_toggleAllPageRowsSelected(table)
 * ```
 */
export function table_toggleAllPageRowsSelected<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  value?: boolean,
  opts?: { deselectAll?: boolean },
) {
  // @ts-ignore - _lastSelectedRowId is part of the RowSelection feature
  table._lastSelectedRowId = null
  table_setRowSelection(table, (old) => {
    const resolvedValue =
      typeof value !== 'undefined'
        ? value
        : !callMemoOrStaticFn(
            table,
            'getIsAllPageRowsSelected',
            table_getIsAllPageRowsSelected,
          )

    if (opts?.deselectAll && !resolvedValue) {
      // deselectAll opt: clear the whole selection map instead of deleting ids one-by-one
      return makeObjectMap<true>()
    }

    const rowSelection: RowSelectionState = Object.assign(
      makeObjectMap<true>(),
      old,
    )

    const rows = table.getRowModel().rows
    for (let i = 0; i < rows.length; i++) {
      mutateRowIsSelected(rowSelection, rows[i]!, resolvedValue, true, true)
    }

    return rowSelection
  })
}

/**
 * Reads the row model before row selection is projected into selected rows.
 *
 * Selection does not alter the base row pipeline, so this returns the core row
 * model.
 *
 * @example
 * ```ts
 * const rowsBeforeSelection = table_getPreSelectedRowModel(table)
 * ```
 */
export function table_getPreSelectedRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>): RowModel<TFeatures, TData> {
  return table.getCoreRowModel()
}

/**
 * Builds a row model containing selected rows from the core row model.
 *
 * If no row ids are selected, an empty row model is returned without walking
 * the rows.
 *
 * @example
 * ```ts
 * const selectedRows = table_getSelectedRowModel(table)
 * ```
 */
export function table_getSelectedRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  const rowModel = table.getCoreRowModel()

  if (
    !callMemoOrStaticFn(
      table,
      'getIsSomeRowsSelected',
      table_getIsSomeRowsSelected,
    )
  ) {
    return {
      rows: [],
      flatRows: [],
      rowsById: makeObjectMap(),
    }
  }

  return selectRowsFn(rowModel, table)
}

/**
 * Builds a row model containing selected rows from the filtered row model.
 *
 * If no row ids are selected, an empty row model is returned without walking
 * the rows.
 *
 * @example
 * ```ts
 * const selectedRows = table_getFilteredSelectedRowModel(table)
 * ```
 */
export function table_getFilteredSelectedRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  const rowModel = table.getFilteredRowModel()

  if (
    !callMemoOrStaticFn(
      table,
      'getIsSomeRowsSelected',
      table_getIsSomeRowsSelected,
    )
  ) {
    return {
      rows: [],
      flatRows: [],
      rowsById: makeObjectMap(),
    }
  }

  return selectRowsFn(rowModel, table)
}

/**
 * Builds a row model containing selected rows from the grouped row model.
 *
 * If no row ids are selected, an empty row model is returned without walking
 * the rows.
 *
 * @example
 * ```ts
 * const selectedRows = table_getGroupedSelectedRowModel(table)
 * ```
 */
export function table_getGroupedSelectedRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  // The sorted model falls back grouped -> filtered -> core when those
  // features are not registered, so selected group rows are always visible.
  const rowModel = table.getSortedRowModel()

  if (
    !callMemoOrStaticFn(
      table,
      'getIsSomeRowsSelected',
      table_getIsSomeRowsSelected,
    )
  ) {
    return {
      rows: [],
      flatRows: [],
      rowsById: makeObjectMap(),
    }
  }

  return selectRowsFn(rowModel, table)
}

/**
 * Returns the ids of all selected rows.
 *
 * @example
 * ```ts
 * const selectedRowIds = table_getSelectedRowIds(table)
 * ```
 */
export function table_getSelectedRowIds<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>): Array<string> {
  return Object.keys(table.atoms.rowSelection?.get() ?? {})
}

/**
 * Checks whether every selectable filtered row is selected.
 *
 * The result is false when there are no filtered rows or when selection state is
 * empty. Sub-rows whose ancestors block descent via `enableSubRowSelection` are
 * ignored, matching the rows that `table_toggleAllRowsSelected` selects.
 *
 * @example
 * ```ts
 * const allSelected = table_getIsAllRowsSelected(table)
 * ```
 */
export function table_getIsAllRowsSelected<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  const filteredRowModel = table.getFilteredRowModel()
  const preGroupedFlatRows = filteredRowModel.flatRows
  const rowSelection = table.atoms.rowSelection?.get()

  if (!preGroupedFlatRows.length || !rowSelection) {
    return false
  }

  const enableRowSelection = table.options.enableRowSelection
  if (enableRowSelection === false) {
    return false
  }

  const enableSubRowSelection = table.options.enableSubRowSelection
  if (
    (enableRowSelection === true || enableRowSelection === undefined) &&
    (enableSubRowSelection === true || enableSubRowSelection === undefined) &&
    allSelectedRowModelMap.get(rowSelection)?.rowModel === filteredRowModel
  ) {
    return true
  }

  // The cheap map lookup runs first so already-selected rows skip the
  // capability checks entirely
  const isNullProto = Object.getPrototypeOf(rowSelection) === null
  const needSubtreeCache = typeof enableSubRowSelection === 'function'
  let subtreeCache: Map<string, boolean> | undefined
  let sawSelectedRow = false

  for (let i = 0; i < preGroupedFlatRows.length; i++) {
    const row = preGroupedFlatRows[i]!
    const isSelected = isNullProto
      ? Boolean(rowSelection[row.id])
      : isRowSelected(row, rowSelection)
    if (isSelected) {
      sawSelectedRow = true
    } else {
      if (needSubtreeCache && row.parentId !== undefined) {
        subtreeCache ??= new Map<string, boolean>()
      }
      if (isRowSelectableInSelectAll(row, subtreeCache)) {
        return false
      }
    }
  }

  return sawSelectedRow
}

/**
 * Checks whether every selectable row on the current page is selected.
 *
 * Non-selectable rows are ignored for this calculation, as are sub-rows whose
 * ancestors block descent via `enableSubRowSelection`.
 *
 * @example
 * ```ts
 * const allPageRowsSelected = table_getIsAllPageRowsSelected(table)
 * ```
 */
export function table_getIsAllPageRowsSelected<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  const paginatedRowModel = table.getPaginatedRowModel()
  const paginationFlatRows = paginatedRowModel.flatRows
  const rowSelection = table.atoms.rowSelection?.get()

  if (!paginationFlatRows.length || !rowSelection) {
    return false
  }

  const enableRowSelection = table.options.enableRowSelection
  if (enableRowSelection === false) {
    return false
  }

  const enableSubRowSelection = table.options.enableSubRowSelection
  if (
    (enableRowSelection === true || enableRowSelection === undefined) &&
    (enableSubRowSelection === true || enableSubRowSelection === undefined) &&
    allSelectedRowModelMap.get(rowSelection)?.rowModel === paginatedRowModel
  ) {
    return true
  }

  const isNullProto = Object.getPrototypeOf(rowSelection) === null
  const needSubtreeCache = typeof enableSubRowSelection === 'function'
  let subtreeCache: Map<string, boolean> | undefined

  // Single pass, cheap map lookup first: an unselected row only matters if
  // select-all could have reached it, and once one selected eligible row is
  // seen the remaining selected rows skip the capability checks entirely.
  let sawSelectableRow = false
  for (let i = 0; i < paginationFlatRows.length; i++) {
    const row = paginationFlatRows[i]!
    const isSelected = isNullProto
      ? Boolean(rowSelection[row.id])
      : isRowSelected(row, rowSelection)
    if (!isSelected) {
      if (needSubtreeCache && row.parentId !== undefined) {
        subtreeCache ??= new Map<string, boolean>()
      }
      if (isRowSelectableInSelectAll(row, subtreeCache)) {
        return false
      }
    } else if (!sawSelectableRow) {
      if (needSubtreeCache && row.parentId !== undefined) {
        subtreeCache ??= new Map<string, boolean>()
      }
      if (isRowSelectableInSelectAll(row, subtreeCache)) {
        sawSelectableRow = true
      }
    }
  }

  return sawSelectableRow
}

/**
 * Checks whether at least one row id is selected.
 *
 * The result stays true when every row is selected.
 *
 * @example
 * ```ts
 * const someRowsSelected = table_getIsSomeRowsSelected(table)
 * ```
 */
export function table_getIsSomeRowsSelected<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  return hasSelectedRow(table.atoms.rowSelection?.get())
}

/**
 * Checks whether at least one selectable row on the current page is selected.
 *
 * @example
 * ```ts
 * const somePageRowsSelected = table_getIsSomePageRowsSelected(table)
 * ```
 */
export function table_getIsSomePageRowsSelected<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  const enableRowSelection = table.options.enableRowSelection
  if (enableRowSelection === false) {
    return false
  }

  const enableRowSelectionFn =
    typeof enableRowSelection === 'function' ? enableRowSelection : undefined
  const rowSelection = table.atoms.rowSelection?.get()

  if (!rowSelection && !enableRowSelectionFn) {
    return false
  }

  const paginationFlatRows = table.getPaginatedRowModel().flatRows
  const isNullProto =
    rowSelection !== undefined && Object.getPrototypeOf(rowSelection) === null

  for (let i = 0; i < paginationFlatRows.length; i++) {
    const row = paginationFlatRows[i]!
    if (enableRowSelectionFn && !enableRowSelectionFn(row)) {
      continue
    }
    if (
      rowSelection &&
      ((isNullProto
        ? Boolean(rowSelection[row.id])
        : isRowSelected(row, rowSelection)) ||
        (row.subRows.length > 0 && isSubRowSelected(row) === 'some'))
    ) {
      return true
    }
  }

  return false
}

/**
 * Creates a checkbox-style handler that selects or deselects all rows.
 *
 * The handler reads `event.target.checked`, so it is intended for controls whose
 * checked state means "all rows selected".
 *
 * @example
 * ```ts
 * const onChange = table_getToggleAllRowsSelectedHandler(table)
 * ```
 */
export function table_getToggleAllRowsSelectedHandler<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  return (e: unknown) => {
    table_toggleAllRowsSelected(
      table,
      ((e as MouseEvent).target as HTMLInputElement).checked,
    )
  }
}

/**
 * Creates a checkbox-style handler that selects or deselects current page rows.
 *
 * The handler reads `event.target.checked`, so it is intended for controls whose
 * checked state means "all page rows selected".
 *
 * @example
 * ```ts
 * const onChange = table_getToggleAllPageRowsSelectedHandler(table)
 * ```
 */
export function table_getToggleAllPageRowsSelectedHandler<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  return (e: unknown) => {
    table_toggleAllPageRowsSelected(
      table,
      ((e as MouseEvent).target as HTMLInputElement).checked,
    )
  }
}

// Row APIs

/**
 * Selects or deselects this row.
 *
 * Omitting `value` toggles the row. Child rows are selected recursively unless
 * `opts.selectChildren` is `false`, sub-row selection is disabled, or the row
 * only supports single selection. Pass `deselectParents: true` to also remove
 * ancestor row ids from the selection when this row is deselected.
 *
 * @example
 * ```ts
 * row_toggleSelected(row)
 * row_toggleSelected(row, true)
 * row_toggleSelected(row, false)
 * row_toggleSelected(row, true, { selectChildren: false })
 * row_toggleSelected(row, false, { deselectParents: true })
 * ```
 */
export function row_toggleSelected<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(row: Row<TFeatures, TData>, value?: boolean, opts?: ToggleSelectedOptions) {
  const isSelected = row_getIsSelected(row)

  table_setRowSelection(row.table, (old) => {
    const resolvedValue = typeof value !== 'undefined' ? value : !isSelected
    const canMultiSelect = row_getCanMultiSelect(row)

    const rowSelection =
      resolvedValue && !canMultiSelect
        ? makeObjectMap<true>()
        : Object.assign(makeObjectMap<true>(), old)

    mutateRowIsSelected(
      rowSelection,
      row,
      resolvedValue,
      (opts?.selectChildren ?? true) && canMultiSelect,
    )

    if (!resolvedValue && opts?.deselectParents) {
      pruneAncestorRowIds(rowSelection, row)
    }

    return rowSelection
  })
}

/**
 * Checks whether this row id is selected in `state.rowSelection`.
 *
 * Missing row ids are treated as not selected.
 *
 * @example
 * ```ts
 * const selected = row_getIsSelected(row)
 * ```
 */
export function row_getIsSelected<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(row: Row<TFeatures, TData>) {
  const rowSelection = row.table.atoms.rowSelection?.get()
  return rowSelection ? isRowSelected(row, rowSelection) : false
}

/**
 * Checks whether some, but not all, selectable descendants are selected.
 *
 * This supports indeterminate selection UI for parent rows.
 *
 * @example
 * ```ts
 * const partial = row_getIsSomeSelected(row)
 * ```
 */
export function row_getIsSomeSelected<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(row: Row<TFeatures, TData>) {
  return isSubRowSelected(row) === 'some'
}

/**
 * Checks whether all selectable descendants are selected.
 *
 * Rows without selectable descendants return false.
 *
 * @example
 * ```ts
 * const allChildrenSelected = row_getIsAllSubRowsSelected(row)
 * ```
 */
export function row_getIsAllSubRowsSelected<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(row: Row<TFeatures, TData>) {
  return isSubRowSelected(row) === 'all'
}

/**
 * Checks whether this row can be selected.
 *
 * `options.enableRowSelection` may be a boolean or a row predicate; it defaults
 * to `true`.
 *
 * @example
 * ```ts
 * const canSelect = row_getCanSelect(row)
 * ```
 */
export function row_getCanSelect<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(row: Row<TFeatures, TData>) {
  const options = row.table.options
  if (typeof options.enableRowSelection === 'function') {
    return options.enableRowSelection(row)
  }

  return options.enableRowSelection ?? true
}

/**
 * Checks whether selecting this row should also select its subRows.
 *
 * `options.enableSubRowSelection` may be a boolean or a row predicate; it
 * defaults to `true`.
 *
 * @example
 * ```ts
 * const canSelectChildren = row_getCanSelectSubRows(row)
 * ```
 */
export function row_getCanSelectSubRows<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(row: Row<TFeatures, TData>) {
  const options = row.table.options
  if (typeof options.enableSubRowSelection === 'function') {
    return options.enableSubRowSelection(row)
  }

  return options.enableSubRowSelection ?? true
}

/**
 * Checks whether this row can be selected alongside other rows.
 *
 * `options.enableMultiRowSelection` may be a boolean or a row predicate; it
 * defaults to `true`.
 *
 * @example
 * ```ts
 * const canMultiSelect = row_getCanMultiSelect(row)
 * ```
 */
export function row_getCanMultiSelect<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(row: Row<TFeatures, TData>) {
  const options = row.table.options
  if (typeof options.enableMultiRowSelection === 'function') {
    return options.enableMultiRowSelection(row)
  }

  return options.enableMultiRowSelection ?? true
}

/**
 * Creates a checkbox-style handler that selects or deselects this row.
 *
 * The handler is a no-op when the row cannot be selected and reads
 * `event.target.checked`. Shift events select or deselect the inclusive range
 * from the most recent selectable row handled by this table. Pass
 * `selectChildren: false` to limit changes to rows explicitly present in the
 * display-order interval, and `deselectParents: true` to remove ancestor row
 * ids from the selection when rows are deselected.
 *
 * @example
 * ```ts
 * const onChange = row_getToggleSelectedHandler(row)
 * ```
 */
export function row_getToggleSelectedHandler<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(row: Row<TFeatures, TData>, opts?: ToggleSelectedOptions) {
  const canSelect = row_getCanSelect(row)

  return (e: unknown) => {
    if (!canSelect) return

    const event = e as {
      target: { checked: boolean }
    }

    const table = row.table
    const checked = event.target.checked
    // @ts-ignore - _lastSelectedRowId is part of the RowSelection feature
    const anchorId = table._lastSelectedRowId
    const canSelectRange =
      table.options.enableRowRangeSelection !== false &&
      anchorId !== null &&
      row_getCanMultiSelect(row) &&
      (table.options.isRowRangeSelectionEvent?.(e) ?? false)

    if (!canSelectRange || !selectRowRange(row, anchorId, checked, opts)) {
      row_toggleSelected(row, checked, opts)
    }

    // @ts-ignore - _lastSelectedRowId is part of the RowSelection feature
    table._lastSelectedRowId = row.id
  }
}

/**
 * Resolves and mutates an inclusive interval in the table's latest logical
 * display order.
 *
 * The anchor is resolved without throwing from the pre-pagination row model,
 * then the core row model. Both endpoint display indexes must still identify
 * those rows in the current order and both endpoints must support
 * multi-selection. Eligible interval rows are applied through one row
 * selection updater; non-selectable and non-multi-selectable rows are skipped.
 * Returns `false` when the interaction should fall back to an ordinary toggle.
 */
function selectRowRange<TFeatures extends TableFeatures, TData extends RowData>(
  row: Row<TFeatures, TData>,
  anchorId: string,
  value: boolean,
  opts?: ToggleSelectedOptions,
): boolean {
  const includeChildren = opts?.selectChildren ?? true
  const table = row.table
  const rows = table.getRowsInDisplayOrder()
  const anchorRow =
    table.getPrePaginatedRowModel().rowsById[anchorId] ??
    table.getCoreRowModel().rowsById[anchorId]

  if (!anchorRow) {
    return false
  }

  const anchorIndex = anchorRow.getDisplayIndex()
  const rowIndex = row.getDisplayIndex()
  const anchorAtIndex = rows[anchorIndex]
  const rowAtIndex = rows[rowIndex]

  if (
    anchorIndex < 0 ||
    rowIndex < 0 ||
    anchorIndex >= rows.length ||
    rowIndex >= rows.length ||
    anchorAtIndex?.id !== anchorRow.id ||
    rowAtIndex?.id !== row.id ||
    !row_getCanMultiSelect(anchorRow) ||
    !row_getCanMultiSelect(row)
  ) {
    return false
  }

  const start = Math.min(anchorIndex, rowIndex)
  const end = Math.max(anchorIndex, rowIndex)

  table_setRowSelection(table, (old) => {
    const rowSelection = Object.assign(makeObjectMap<true>(), old)

    for (let index = start; index <= end; index++) {
      const rangeRow = rows[index]!
      if (!row_getCanSelect(rangeRow) || !row_getCanMultiSelect(rangeRow)) {
        continue
      }
      mutateRowIsSelected(rowSelection, rangeRow, value, includeChildren)
      if (!value && opts?.deselectParents) {
        pruneAncestorRowIds(rowSelection, rangeRow)
      }
    }

    return rowSelection
  })

  return true
}

function mutateRowIsSelected<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  rowSelection: RowSelectionState,
  row: Row<TFeatures, TData>,
  value: boolean,
  includeChildren: boolean,
  respectCanSelectOnDeselect?: boolean,
): void {
  if (value) {
    if (!row_getCanMultiSelect(row)) {
      for (const key in rowSelection) {
        if (hasOwn(rowSelection, key)) {
          delete rowSelection[key]
        }
      }
    }
    if (row_getCanSelect(row)) {
      rowSelection[row.id] = true
    }
  } else if (!respectCanSelectOnDeselect || row_getCanSelect(row)) {
    delete rowSelection[row.id]
  }

  if (includeChildren && row.subRows.length && row_getCanSelectSubRows(row)) {
    const subRows = row.subRows
    for (let i = 0; i < subRows.length; i++) {
      mutateRowIsSelected(
        rowSelection,
        subRows[i]!,
        value,
        includeChildren,
        respectCanSelectOnDeselect,
      )
    }
  }
}

/**
 * Returns whether a select-all cascade can reach this row: the row itself is
 * selectable and no ancestor blocks descent via `enableSubRowSelection`.
 *
 * `subtreeCache` memoizes the per-ancestor verdict for one select-all pass, so
 * ancestor chains shared by sibling rows are only walked (and the
 * `enableSubRowSelection` predicate only invoked) once per unique ancestor.
 */
function isRowSelectableInSelectAll<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  row: Row<TFeatures, TData>,
  subtreeCache: Map<string, boolean> | undefined,
): boolean {
  if (!row_getCanSelect(row)) return false

  const table = row.table
  const enableSubRowSelection = table.options.enableSubRowSelection
  // Fast path: the default `true` means every selectable row is reachable
  if (enableSubRowSelection === true || enableSubRowSelection === undefined) {
    return true
  }

  const parentId = row.parentId
  if (parentId === undefined) return true

  // Boolean `false` blocks every sub-row without walking ancestor chains
  if (enableSubRowSelection === false) return false

  if (subtreeCache) {
    const cached = subtreeCache.get(parentId)
    if (cached !== undefined) return cached
  }

  // Walk uncached ancestors upward, then record the shared verdict for every
  // id visited. A blocked ancestor blocks its whole subtree.
  const rowsById = table.getCoreRowModel().rowsById
  const visited: Array<string> = []
  let selectable = true
  let currentId: string | undefined = parentId
  while (currentId !== undefined) {
    const known = subtreeCache?.get(currentId)
    if (known !== undefined) {
      selectable = known
      break
    }
    visited.push(currentId)
    const parent: Row<TFeatures, TData> = hasOwn(rowsById, currentId)
      ? rowsById[currentId]!
      : table.getRow(currentId, true)
    if (!enableSubRowSelection(parent)) {
      selectable = false
      break
    }
    currentId = parent.parentId
  }
  if (subtreeCache) {
    for (let i = 0; i < visited.length; i++) {
      subtreeCache.set(visited[i]!, selectable)
    }
  }
  return selectable
}

function pruneAncestorRowIds<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(rowSelection: RowSelectionState, row: Row<TFeatures, TData>): void {
  // Deselecting a descendant always invalidates "all children selected", so
  // every ancestor id can be deleted unconditionally. Deliberately not gated
  // by `row_getCanSelect`: like the other targeted deselection paths, pruning
  // may clear ids of rows that cannot be interactively selected — a skipped
  // ancestor would keep reporting `getIsSelected()` over a deselected child,
  // which is the exact stale-parent state this opt-in exists to remove.
  const rowsById = row.table.getCoreRowModel().rowsById
  let parentId = row.parentId
  while (parentId !== undefined) {
    delete rowSelection[parentId]
    parentId = (rowsById[parentId] ?? row.table.getRow(parentId, true)).parentId
  }
}

function selectRowsRecursively<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  rows: Array<Row<TFeatures, TData>>,
  rowSelection: RowSelectionState,
  isNullProto: boolean,
  selectedFlatRows: Array<Row<TFeatures, TData>>,
  startIndex = 0,
  result: Array<Row<TFeatures, TData>> = [],
): Array<Row<TFeatures, TData>> {
  for (let i = startIndex; i < rows.length; i++) {
    const row = rows[i]!
    const isSelected = isNullProto
      ? Boolean(rowSelection[row.id])
      : isRowSelected(row, rowSelection)
    const flatIdx = selectedFlatRows.length

    if (isSelected) {
      selectedFlatRows.push(row)
    }

    if (row.subRows.length) {
      // Always recurse — selected descendants of unselected parents must
      // still be collected into flatRows/rowsById.
      const newSubRows = selectRowsRecursively(
        row.subRows,
        rowSelection,
        isNullProto,
        selectedFlatRows,
      )

      if (isSelected) {
        // Preserve prototype chain so methods like getValue() remain accessible
        const cloned = Object.create(
          Object.getPrototypeOf(row),
        ) as Row<TFeatures, TData>
        copyInstancePropertiesWithoutMemos(cloned, row)
        cloned.subRows = newSubRows
        selectedFlatRows[flatIdx] = cloned
        result.push(cloned)
      }
    } else if (isSelected) {
      result.push(row)
    }
  }

  return result
}

/**
 * Builds a row model containing rows selected by the current row selection state.
 *
 * The result is derived from the supplied row model, so selected ids absent from
 * that model are not materialized as rows.
 *
 * @example
 * ```ts
 * const selectedRows = selectRowsFn(rowModel)
 * ```
 */
export function selectRowsFn<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  rowModel: RowModel<TFeatures, TData>,
  table: Table_Internal<TFeatures, TData>,
): RowModel<TFeatures, TData> {
  const rowSelection = table.atoms.rowSelection?.get()
  if (!rowSelection) {
    return {
      rows: [],
      flatRows: [],
      rowsById: makeObjectMap(),
    }
  }

  const allEntry = allSelectedRowModelMap.get(rowSelection)
  if (allEntry && allEntry.rowModel === rowModel && allEntry.isFlat) {
    const selectedRows = rowModel.rows.slice()
    const out = { rows: selectedRows } as RowModel<TFeatures, TData>
    defineLazyProp(out, 'flatRows', () => selectedRows.slice())
    defineLazyProp(out, 'rowsById', () => rowModel.rowsById)
    return out
  }

  const rows = rowModel.rows
  const len = rows.length
  const isNullProto = Object.getPrototypeOf(rowSelection) === null
  const selectedRows: Array<Row<TFeatures, TData>> = []

  for (let i = 0; i < len; i++) {
    const row = rows[i]!
    if (row.subRows.length) {
      const selectedFlatRows = selectedRows.slice()
      selectRowsRecursively(
        rows,
        rowSelection,
        isNullProto,
        selectedFlatRows,
        i,
        selectedRows,
      )
      const out = {
        rows: selectedRows,
        flatRows: selectedFlatRows,
      } as RowModel<TFeatures, TData>
      defineLazyProp(out, 'rowsById', () => buildRowsById(selectedFlatRows))
      return out
    }
    const isSelected = isNullProto
      ? Boolean(rowSelection[row.id])
      : isRowSelected(row, rowSelection)
    if (isSelected) {
      selectedRows.push(row)
    }
  }

  const out = { rows: selectedRows } as RowModel<TFeatures, TData>
  defineLazyProp(out, 'flatRows', () => selectedRows.slice())
  defineLazyProp(out, 'rowsById', () => buildRowsById(selectedRows))
  return out
}

/**
 * Returns whether a row id is selected in the current row selection state.
 *
 * @example
 * ```ts
 * const selected = isRowSelected(row)
 * ```
 */
export function isRowSelected<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(row: Row<TFeatures, TData>, rowSelection: RowSelectionState): boolean {
  return !!(
    rowSelection[row.id] &&
    (Object.getPrototypeOf(rowSelection) === null ||
      hasOwn(rowSelection, row.id))
  )
}

function isSubRowSelectedImpl<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  row: Row<TFeatures, TData>,
  rowSelection: RowSelectionState,
  isNullProto: boolean,
  enableRowSelectionFn: ((row: Row<TFeatures, TData>) => boolean) | undefined,
  statusMap: WeakMap<object, SubRowSelectedState>,
): SubRowSelectedState {
  const subRows = row.subRows
  const len = subRows.length
  if (!len) return false

  const cached = statusMap.get(subRows)
  if (cached !== undefined) return cached

  let someSelected = false
  let allChildrenSelected = true
  let someSelectable = false

  for (let i = 0; i < len; i++) {
    const subRow = subRows[i]!

    // Bail out early if we know both of these
    if (someSelected && !allChildrenSelected) {
      break
    }

    if (!enableRowSelectionFn || enableRowSelectionFn(subRow)) {
      someSelectable = true
      const isSelected = isNullProto
        ? Boolean(rowSelection[subRow.id])
        : isRowSelected(subRow, rowSelection)
      if (isSelected) {
        someSelected = true
      } else {
        allChildrenSelected = false
      }
    }

    // Check row selection of nested subrows
    if (subRow.subRows.length) {
      const subRowChildrenSelected = isSubRowSelectedImpl(
        subRow,
        rowSelection,
        isNullProto,
        enableRowSelectionFn,
        statusMap,
      )
      if (subRowChildrenSelected === 'all') {
        someSelected = true
        someSelectable = true
      } else if (subRowChildrenSelected === 'some') {
        someSelected = true
        allChildrenSelected = false
        someSelectable = true
      } else {
        allChildrenSelected = false
      }
    }
  }

  // A row with no selectable descendants can never be in a selected state
  const result: SubRowSelectedState = !someSelectable
    ? false
    : allChildrenSelected
      ? 'all'
      : someSelected
        ? 'some'
        : false

  statusMap.set(subRows, result)
  return result
}

/**
 * Returns whether all, some, or none of a row's selectable descendants are selected.
 *
 * The result is used to drive indeterminate row selection UI.
 *
 * @example
 * ```ts
 * const selectedState = isSubRowSelected(row)
 * ```
 */
export function isSubRowSelected<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(row: Row<TFeatures, TData>): boolean | 'some' | 'all' {
  if (!row.subRows.length) return false

  const table = row.table
  const enableRowSelection = table.options.enableRowSelection
  if (enableRowSelection === false) return false

  const rowSelection = table.atoms.rowSelection?.get()
  if (!rowSelection) return false

  let entry = subRowSelectionCache.get(table)
  if (
    !entry ||
    entry.rowSelection !== rowSelection ||
    entry.enableRowSelection !== enableRowSelection
  ) {
    entry = {
      rowSelection,
      enableRowSelection,
      isNullProto: Object.getPrototypeOf(rowSelection) === null,
      map: new WeakMap<object, SubRowSelectedState>(),
    }
    subRowSelectionCache.set(table, entry)
  }

  const enableRowSelectionFn =
    typeof enableRowSelection === 'function' ? enableRowSelection : undefined

  return isSubRowSelectedImpl(
    row,
    rowSelection,
    entry.isNullProto,
    enableRowSelectionFn,
    entry.map,
  )
}
