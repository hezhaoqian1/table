import {
  callMemoOrStaticFn,
  cloneState,
  copyInstancePropertiesWithoutMemos,
  hasOwn,
  isFunction,
  makeObjectMap,
} from '../../utils'
import {
  defineLazyProp,
  getGroupedRowRawRows,
  hasOwnCacheKey,
  isStockFlatRowModel,
} from '../../core/internalCache'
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

/** Module-private sub-row selection cache tuple: `[rowSelection, enableRowSelection, map]`. */
type SubRowSelectionCacheEntry = readonly [
  RowSelectionState,
  unknown,
  WeakMap<object, SubRowSelectedState> | null,
]

type SubsetRange = readonly [number, number]
type SubsetInfo = true | SubsetRange

/**
 * Module-private selection snapshot tuple:
 * `[rowModel, isFlat, idSet, subset]`.
 *
 * Every entry guarantees zero foreign keys outside `rowModel` and >= 1 selected row:
 * - `subset === undefined`: Mode 1 (all rows in `rowModel` minus `idSet` if set)
 * - `subset !== undefined`: Mode 0 (clean subset of `rowModel`; `[start, end]`
 *   on `isStockFlatRowModel(rowModel, true)`, or `true` with optional small
 *   `idSet` of included IDs on custom `getRowId`)
 */
type SelectionMetaEntry = readonly [
  RowModel<any, any>,
  boolean,
  ReadonlySet<string> | undefined,
  SubsetInfo | undefined,
]

function cloneMap(src: RowSelectionState): RowSelectionState {
  return Object.assign(makeObjectMap<true>(), src)
}

function isAlwaysTrue(opt: unknown): opt is true | undefined {
  return opt === true || opt === undefined
}

function getModelFlatRows<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(rowModel: RowModel<TFeatures, TData>): ReadonlyArray<Row<TFeatures, TData>> {
  return isStockFlatRowModel(rowModel) ? rowModel.rows : rowModel.flatRows
}

function evalRowOption<TFeatures extends TableFeatures, TData extends RowData>(
  row: Row<TFeatures, TData>,
  opt: boolean | ((row: Row<TFeatures, TData>) => boolean) | undefined,
): boolean {
  return isFunction(opt) ? opt(row) : (opt ?? true)
}

function isIdSelected(rowSelection: RowSelectionState, id: string): boolean {
  return Boolean(rowSelection[id] && hasOwn(rowSelection, id))
}

function getSelectionSubRows<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  row: Row<TFeatures, TData>,
  hasRowPredicate: unknown,
): ReadonlyArray<Row<TFeatures, TData>> {
  return (
    (!hasRowPredicate
      ? (getGroupedRowRawRows(row) as
          | ReadonlyArray<Row<TFeatures, TData>>
          | undefined)
      : undefined) ?? row.subRows
  )
}

const subRowSelectionCache = /* @__PURE__ */ new WeakMap<
  object,
  SubRowSelectionCacheEntry
>()

const selectionMetaMap = /* @__PURE__ */ new WeakMap<
  RowSelectionState,
  SelectionMetaEntry
>()

type CachedAnchorRow = {
  readonly id: string
  readonly _displayIndexCache: number
}

const lastSelectedRowMap = /* @__PURE__ */ new WeakMap<
  object,
  CachedAnchorRow
>()

const rowToggleHandlerCache = /* @__PURE__ */ new WeakMap<
  object,
  (e: unknown) => void
>()

const tableToggleAllHandlerCache = /* @__PURE__ */ new WeakMap<
  object,
  [(e: unknown) => void, (e: unknown) => void]
>()

const META_SET_MAX = 4096

function buildSelectedMap<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  rows: ReadonlyArray<Row<TFeatures, TData>>,
  isDefaultIds?: boolean,
): RowSelectionState {
  const map = makeObjectMap<true>()
  const len = rows.length
  if (isDefaultIds) {
    for (let i = 0; i < len; i++) map[i] = true
  } else {
    for (let i = 0; i < len; i++) map[rows[i]!.id] = true
  }
  return map
}

function clearLastSelectedAnchor<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>): void {
  table._lastSelectedRowId = null
  lastSelectedRowMap.delete(table)
}

function updateSubsetRange(
  prev: SubsetInfo | null,
  start: number,
  end: number,
  value: boolean,
): SubsetInfo | null | undefined {
  if (value) {
    if (prev === null) return [start, end]
    if (prev === true) return true
    const [s, e] = prev
    if (start >= s && end <= e) return prev
    if (start <= e + 1 && end >= s - 1) {
      return [Math.min(s, start), Math.max(e, end)]
    }
    return true
  }
  if (prev === null) return null
  if (prev === true) return undefined
  const [s, e] = prev
  if (end < s || start > e) return prev
  if (start <= s && end >= e) return null
  if (start <= s) return [end + 1, e]
  if (end >= e) return [s, start - 1]
  return true
}

function applyFlatRange<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  old: RowSelectionState,
  rowModel: RowModel<TFeatures, TData>,
  start: number,
  end: number,
  value: boolean,
): RowSelectionState {
  const rows = rowModel.rows
  const len = rows.length
  const isDefaultIds = isStockFlatRowModel(rowModel, true)
  const oldMeta = selectionMetaMap.get(old)
  const isSameModel = oldMeta?.[0] === rowModel

  if (isSameModel && oldMeta[3] === undefined) {
    const prevD = oldMeta[2]
    if (!value && start === 0 && end === len - 1) {
      return makeObjectMap<true>()
    }
    const keepMode1 =
      value || (prevD?.size ?? 0) + (end - start + 1) <= META_SET_MAX
    let nextD: Set<string> | undefined
    if (keepMode1) {
      if (value && !prevD) return old
      nextD = new Set(prevD)
      for (let i = start; i <= end; i++) {
        const id = rows[i]!.id
        if (value) nextD.delete(id)
        else if (old[id]) nextD.add(id)
      }
      if (nextD.size === (prevD?.size ?? 0)) return old
    }
    const rowSelection = buildSelectedMap(rows, isDefaultIds)
    const delSet = keepMode1 ? nextD : prevD
    if (delSet) for (const id of delSet) delete rowSelection[id]
    if (!keepMode1) {
      for (let i = start; i <= end; i++) {
        delete rowSelection[isDefaultIds ? i : rows[i]!.id]
      }
    }
    const hasAny =
      keepMode1 && isDefaultIds
        ? nextD!.size < len
        : keepMode1 && !nextD!.size
          ? len > 0
          : rows.some((r) => rowSelection[r.id])
    if (hasAny) {
      selectionMetaMap.set(rowSelection, [
        rowModel,
        true,
        keepMode1 && nextD!.size ? nextD : undefined,
        keepMode1 ? undefined : true,
      ])
    }
    return rowSelection
  }

  const fromEmpty = !oldMeta && !hasOwnCacheKey(old)
  if (!value && fromEmpty) return old
  const isCleanSame = fromEmpty || isSameModel
  if (value && start === 0 && end === len - 1 && isCleanSame) {
    const rowSelection = buildSelectedMap(rows, isDefaultIds)
    if (len > 0) {
      selectionMetaMap.set(rowSelection, [rowModel, true, undefined, undefined])
    }
    return rowSelection
  }

  if (isDefaultIds && isCleanSame) {
    const nextSub = updateSubsetRange(
      fromEmpty ? null : oldMeta![3]!,
      start,
      end,
      value,
    )
    if (nextSub === null) return fromEmpty ? old : makeObjectMap<true>()
    if (!fromEmpty && nextSub === oldMeta![3]) return old
    const rowSelection = fromEmpty ? makeObjectMap<true>() : cloneMap(old)
    for (let i = start; i <= end; i++) {
      if (value) rowSelection[i] = true
      else delete rowSelection[i]
    }
    if (nextSub !== undefined) {
      const promoted =
        nextSub !== true && nextSub[0] === 0 && nextSub[1] === len - 1
      selectionMetaMap.set(rowSelection, [
        rowModel,
        true,
        undefined,
        promoted ? undefined : nextSub,
      ])
    }
    return rowSelection
  }

  const rowSelection = fromEmpty ? makeObjectMap<true>() : cloneMap(old)
  const prevSet = !fromEmpty && isSameModel ? oldMeta[2] : undefined
  const nextSet =
    isCleanSame &&
    (value
      ? (fromEmpty || prevSet) &&
        (prevSet?.size ?? 0) + (end - start + 1) <= META_SET_MAX
      : Boolean(prevSet))
      ? new Set(prevSet)
      : undefined
  for (let i = start; i <= end; i++) {
    const id = rows[i]!.id
    if (value) {
      rowSelection[id] = true
      nextSet?.add(id)
    } else {
      delete rowSelection[id]
      nextSet?.delete(id)
    }
  }
  if (!value && nextSet && !nextSet.size) return makeObjectMap<true>()
  if (isCleanSame && (value || nextSet)) {
    selectionMetaMap.set(rowSelection, [rowModel, true, nextSet, true])
  }
  return rowSelection
}

function hasSelectedRow(
  rowSelection: RowSelectionState | undefined,
): rowSelection is RowSelectionState {
  if (!rowSelection) return false
  if (selectionMetaMap.has(rowSelection)) return true
  for (const id in rowSelection) {
    if (rowSelection[id] && hasOwn(rowSelection, id)) return true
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

function emptyRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(): RowModel<TFeatures, TData> {
  return { rows: [], flatRows: [], rowsById: makeObjectMap() }
}

function createToggleAllHandler<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  toggle: (table: Table_Internal<TFeatures, TData>, value?: boolean) => void,
) {
  return (e: unknown) => {
    toggle(table, ((e as MouseEvent).target as HTMLInputElement).checked)
  }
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
  clearLastSelectedAnchor(table)
  table_setRowSelection(
    table,
    defaultState
      ? makeObjectMap()
      : cloneMap(cloneState(table.initialState.rowSelection ?? {})),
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
  clearLastSelectedAnchor(table)
  table_setRowSelection(table, (old) => {
    const resolvedValue =
      value ??
      !callMemoOrStaticFn(
        table,
        'getIsAllRowsSelected',
        table_getIsAllRowsSelected,
      )

    const oldMeta = selectionMetaMap.get(old)

    if (!resolvedValue && opts?.deselectAll) {
      // deselectAll opt: clear the whole selection map instead of deleting ids one-by-one
      return !oldMeta && !hasOwnCacheKey(old) ? old : makeObjectMap<true>()
    }

    const enableRowSelection = table.options.enableRowSelection
    if (enableRowSelection === false) {
      return old
    }

    if (!resolvedValue && !oldMeta && !hasOwnCacheKey(old)) {
      return old
    }

    const preGroupedRowModel = table.getPreGroupedRowModel()
    const isSameModel = oldMeta?.[0] === preGroupedRowModel

    if (!resolvedValue) {
      if (isAlwaysTrue(enableRowSelection) && isSameModel) {
        return makeObjectMap<true>()
      }

      const enableRowSelectionFn = isFunction(enableRowSelection)
        ? enableRowSelection
        : undefined
      const rowSelection = cloneMap(old)
      const preGroupedFlatRows = getModelFlatRows(preGroupedRowModel)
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

    const preGroupedFlatRows = getModelFlatRows(preGroupedRowModel)
    const len = preGroupedFlatRows.length
    const enableSubRowSelection = table.options.enableSubRowSelection

    // We don't use `mutateRowIsSelected` here for performance reasons.
    // All of the rows are flat already, so it wouldn't be worth it
    if (
      isAlwaysTrue(enableRowSelection) &&
      isAlwaysTrue(enableSubRowSelection)
    ) {
      if (isSameModel && oldMeta[3] === undefined && !oldMeta[2]) {
        return old
      }
      const isFlat =
        isStockFlatRowModel(preGroupedRowModel) ||
        (preGroupedRowModel.rows.length === len &&
          !preGroupedFlatRows.some((r) => r.subRows.length))
      const rowSelection = buildSelectedMap(
        preGroupedFlatRows,
        isStockFlatRowModel(preGroupedRowModel, true),
      )
      let extraKeys = false
      if (!isSameModel) {
        for (const k in old) {
          if (hasOwn(old, k) && !(k in rowSelection)) {
            extraKeys = true
            rowSelection[k] = old[k]!
          }
        }
      }
      if (len > 0 && !extraKeys) {
        selectionMetaMap.set(rowSelection, [
          preGroupedRowModel,
          isFlat,
          undefined,
          undefined,
        ])
      }
      return rowSelection
    }

    const rowSelection = cloneMap(old)
    const subtreeCache = isFunction(enableSubRowSelection)
      ? new Map<string, boolean>()
      : undefined
    for (let i = 0; i < len; i++) {
      const row = preGroupedFlatRows[i]!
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
  clearLastSelectedAnchor(table)
  table_setRowSelection(table, (old) => {
    const resolvedValue =
      value ??
      !callMemoOrStaticFn(
        table,
        'getIsAllPageRowsSelected',
        table_getIsAllPageRowsSelected,
      )

    if (opts?.deselectAll && !resolvedValue) {
      // deselectAll opt: clear the whole selection map instead of deleting ids one-by-one
      return makeObjectMap<true>()
    }

    const rowSelection: RowSelectionState = cloneMap(old)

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

function getSelectedModelFor<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  rowModel: RowModel<TFeatures, TData>,
): RowModel<TFeatures, TData> {
  if (
    !callMemoOrStaticFn(
      table,
      'getIsSomeRowsSelected',
      table_getIsSomeRowsSelected,
    )
  ) {
    return emptyRowModel()
  }

  return selectRowsFn(rowModel, table)
}

function isAllModelRowsSelected<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  isPage: boolean,
): boolean {
  const rowSelection = table.atoms.rowSelection?.get()
  const enableRowSelection = table.options.enableRowSelection
  if (!hasSelectedRow(rowSelection) || enableRowSelection === false) {
    return false
  }

  const rowModel = isPage
    ? table.getPaginatedRowModel()
    : table.getFilteredRowModel()
  const flatRows = getModelFlatRows(rowModel)
  if (!flatRows.length) {
    return false
  }

  const enableSubRowSelection = table.options.enableSubRowSelection
  const meta = selectionMetaMap.get(rowSelection)
  if (
    isAlwaysTrue(enableRowSelection) &&
    isAlwaysTrue(enableSubRowSelection) &&
    meta &&
    meta[0] === rowModel
  ) {
    const subset = meta[3]
    if (subset === undefined) return !meta[2]
    if (subset !== true) {
      return subset[1] - subset[0] + 1 === flatRows.length
    }
  }

  // The cheap map lookup runs first so already-selected rows skip the
  // capability checks entirely
  const subtreeCache = isFunction(enableSubRowSelection)
    ? new Map<string, boolean>()
    : undefined
  let saw = false

  for (let i = 0; i < flatRows.length; i++) {
    const row = flatRows[i]!
    const isSelected = isIdSelected(rowSelection, row.id)
    if (isSelected && (!isPage || saw)) {
      saw = true
      continue
    }
    if (isRowSelectableInSelectAll(row, subtreeCache)) {
      if (!isSelected) return false
      saw = true
    }
  }

  return saw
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
  return getSelectedModelFor(table, table.getCoreRowModel())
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
  return getSelectedModelFor(table, table.getFilteredRowModel())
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
  return getSelectedModelFor(table, table.getSortedRowModel())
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
  return isAllModelRowsSelected(table, false)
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
  return isAllModelRowsSelected(table, true)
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

  const enableRowSelectionFn = isFunction(enableRowSelection)
    ? enableRowSelection
    : undefined
  const rowSelection = table.atoms.rowSelection?.get()

  if (!hasSelectedRow(rowSelection) && !enableRowSelectionFn) {
    return false
  }

  const paginatedRowModel = table.getPaginatedRowModel()
  const paginationRows = enableRowSelectionFn
    ? paginatedRowModel.flatRows
    : paginatedRowModel.rows

  for (let i = 0; i < paginationRows.length; i++) {
    const row = paginationRows[i]!
    if (enableRowSelectionFn && !enableRowSelectionFn(row)) {
      continue
    }
    if (
      rowSelection &&
      (isIdSelected(rowSelection, row.id) || isSubRowSelected(row))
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
function getCachedToggleAllHandler<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>, isPage: 0 | 1) {
  let pair = tableToggleAllHandlerCache.get(table)
  if (!pair) {
    pair = [
      createToggleAllHandler(table, table_toggleAllRowsSelected),
      createToggleAllHandler(table, table_toggleAllPageRowsSelected),
    ]
    tableToggleAllHandlerCache.set(table, pair)
  }
  return pair[isPage]
}

export function table_getToggleAllRowsSelectedHandler<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  return getCachedToggleAllHandler(table, 0)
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
  return getCachedToggleAllHandler(table, 1)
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
    const resolvedValue = value ?? !isSelected
    const canMultiSelect = row_getCanMultiSelect(row)
    const isFlatLeaf =
      row.parentId === undefined &&
      !getGroupedRowRawRows(row) &&
      !row.subRows.length

    if (isFlatLeaf) {
      const canSelect = resolvedValue ? row_getCanSelect(row) : true
      if (canMultiSelect || !resolvedValue) {
        if (resolvedValue) {
          if (isIdSelected(old, row.id) || !canSelect) return old
        } else if (!hasOwn(old, row.id)) {
          return old
        }
      }
      if (canSelect) {
        const oldMeta = selectionMetaMap.get(old)
        const baseModel =
          resolvedValue && !canMultiSelect
            ? row.table.getPreGroupedRowModel()
            : oldMeta?.[1]
              ? oldMeta[0]
              : row.table.getPreGroupedRowModel()
        if (
          isStockFlatRowModel(baseModel) &&
          baseModel.rows[row.index] === row
        ) {
          return applyFlatRange(
            resolvedValue && !canMultiSelect ? makeObjectMap<true>() : old,
            baseModel,
            row.index,
            row.index,
            resolvedValue,
          )
        }
      }
    }

    const rowSelection =
      resolvedValue && !canMultiSelect ? makeObjectMap<true>() : cloneMap(old)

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
  return evalRowOption(row, row.table.options.enableRowSelection)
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
  return evalRowOption(row, row.table.options.enableSubRowSelection)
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
  return evalRowOption(row, row.table.options.enableMultiRowSelection)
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
function createRowToggleHandler<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(row: Row<TFeatures, TData>, opts?: ToggleSelectedOptions) {
  return (e: unknown) => {
    if (!row_getCanSelect(row)) return

    const event = e as {
      target: { checked: boolean }
    }

    const table = row.table
    const checked = event.target.checked
    const anchorId = table._lastSelectedRowId
    if (
      table.options.enableRowRangeSelection === false ||
      anchorId == null ||
      !row_getCanMultiSelect(row) ||
      !table.options.isRowRangeSelectionEvent?.(e) ||
      !selectRowRange(row, anchorId, checked, opts)
    ) {
      row_toggleSelected(row, checked, opts)
    }

    table._lastSelectedRowId = row.id
    lastSelectedRowMap.set(table, row)
  }
}

export function row_getToggleSelectedHandler<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(row: Row<TFeatures, TData>, opts?: ToggleSelectedOptions) {
  if (!opts) {
    let handler = rowToggleHandlerCache.get(row)
    if (!handler) {
      handler = createRowToggleHandler(row)
      rowToggleHandlerCache.set(row, handler)
    }
    return handler
  }
  return createRowToggleHandler(row, opts)
}

/**
 * Resolves and mutates an inclusive interval in the table's latest logical
 * display order.
 *
 * The anchor is resolved directly from the display-order row array without
 * materializing `rowsById`. Both endpoint display indexes must still identify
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
  const prePaginated = table.getPrePaginatedRowModel()

  const rowIndex =
    rows[row._displayIndexCache] === row ? row._displayIndexCache : -1
  if (rowIndex === -1) {
    return false
  }

  const cachedAnchor = lastSelectedRowMap.get(table)
  let anchorIndex = -1
  if (
    cachedAnchor &&
    cachedAnchor.id === anchorId &&
    (rows[cachedAnchor._displayIndexCache] as CachedAnchorRow | undefined) ===
      cachedAnchor
  ) {
    anchorIndex = cachedAnchor._displayIndexCache
  } else if (
    rows === prePaginated.rows &&
    isStockFlatRowModel(prePaginated, true)
  ) {
    const n = Number(anchorId)
    if (n >= 0 && n < rows.length && rows[n]?.id === anchorId) {
      anchorIndex = n
    }
  } else {
    for (let i = rows.length - 1; i >= 0; i--) {
      if (rows[i]!.id === anchorId) {
        anchorIndex = i
        break
      }
    }
  }

  if (anchorIndex === -1) {
    return false
  }

  const anchorRow = rows[anchorIndex]!
  if (!row_getCanMultiSelect(anchorRow)) {
    return false
  }

  const start = Math.min(anchorIndex, rowIndex)
  const end = Math.max(anchorIndex, rowIndex)

  table_setRowSelection(table, (old) => {
    const enableRowSelection = table.options.enableRowSelection
    const enableMultiRowSelection = table.options.enableMultiRowSelection
    const noPredicates =
      isAlwaysTrue(enableRowSelection) && isAlwaysTrue(enableMultiRowSelection)

    if (
      noPredicates &&
      rows === prePaginated.rows &&
      isStockFlatRowModel(prePaginated)
    ) {
      return applyFlatRange(old, prePaginated, start, end, value)
    }

    const rowSelection = cloneMap(old)

    for (let index = start; index <= end; index++) {
      const rangeRow = rows[index]!
      if (noPredicates) {
        if (
          !includeChildren ||
          (!rangeRow.subRows.length && !getGroupedRowRawRows(rangeRow))
        ) {
          if (value) rowSelection[rangeRow.id] = true
          else {
            delete rowSelection[rangeRow.id]
            if (opts?.deselectParents && rangeRow.parentId !== undefined) {
              pruneAncestorRowIds(rowSelection, rangeRow)
            }
          }
          continue
        }
      } else if (!row_getCanSelect(rangeRow) || !row_getCanMultiSelect(rangeRow)) {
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
      for (const key in rowSelection) delete rowSelection[key]
    }
    if (row_getCanSelect(row)) {
      rowSelection[row.id] = true
    }
  } else if (!respectCanSelectOnDeselect || row_getCanSelect(row)) {
    delete rowSelection[row.id]
  }

  if (includeChildren) {
    const opts = row.table.options
    const subRows = getSelectionSubRows(
      row,
      isFunction(opts.enableRowSelection) ||
        isFunction(opts.enableSubRowSelection) ||
        isFunction(opts.enableMultiRowSelection),
    )
    if (subRows.length && row_getCanSelectSubRows(row)) {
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
  // Fast path: the default `true` or root rows are always reachable
  const parentId = row.parentId
  if (isAlwaysTrue(enableSubRowSelection) || parentId === undefined) {
    return true
  }

  // Boolean `false` blocks every sub-row without walking ancestor chains
  if (enableSubRowSelection === false) return false

  // Walk uncached ancestors upward, then record the shared verdict for every
  // id visited. A blocked ancestor blocks its whole subtree.
  const rowsById = table.getCoreRowModel().rowsById
  const check = (id: string): boolean => {
    let ok = subtreeCache!.get(id)
    if (ok === undefined) {
      const parent = hasOwn(rowsById, id)
        ? rowsById[id]!
        : table.getRow(id, true)
      ok =
        enableSubRowSelection(parent) &&
        (parent.parentId === undefined || check(parent.parentId))
      subtreeCache!.set(id, ok)
    }
    return ok
  }
  return check(parentId)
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
  const table = row.table
  const rowsById = table.getCoreRowModel().rowsById
  let parentId = row.parentId
  while (parentId !== undefined) {
    delete rowSelection[parentId]
    parentId = (rowsById[parentId] ?? table.getRow(parentId, true)).parentId
  }
}

function selectRowsRecursively<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  rows: Array<Row<TFeatures, TData>>,
  rowSelection: RowSelectionState,
  selectedFlatRows: Array<Row<TFeatures, TData>>,
  startIndex = 0,
  result: Array<Row<TFeatures, TData>> = [],
): Array<Row<TFeatures, TData>> {
  for (let i = startIndex; i < rows.length; i++) {
    const row = rows[i]!
    const isSelected = isIdSelected(rowSelection, row.id)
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
    return emptyRowModel()
  }

  const makeFlatModel = (
    selectedRows: Array<Row<TFeatures, TData>>,
    getById: () => Record<string, Row<TFeatures, TData>>,
    flatRows?: Array<Row<TFeatures, TData>>,
  ): RowModel<TFeatures, TData> => {
    const out = { rows: selectedRows } as RowModel<TFeatures, TData>
    if (flatRows) out.flatRows = flatRows
    else defineLazyProp(out, 'flatRows', () => selectedRows.slice())
    defineLazyProp(out, 'rowsById', getById)
    return out
  }

  const rows = rowModel.rows
  const len = rows.length
  const meta = selectionMetaMap.get(rowSelection)
  if (meta && meta[0] === rowModel && meta[1]) {
    const subset = meta[3]
    const idSet = meta[2]
    if (subset === undefined) {
      if (!idSet) {
        return makeFlatModel(rows.slice(), () => rowModel.rowsById)
      }
      if (isStockFlatRowModel(rowModel, true)) {
        let min = len
        let max = -1
        let cnt = 0
        for (const id of idSet) {
          const n = Number(id)
          if (n >= 0 && n < len && rows[n]!.id === id) {
            if (n < min) min = n
            if (n > max) max = n
            cnt++
          }
        }
        if (cnt === idSet.size && max - min + 1 === cnt) {
          const out = rows.slice()
          out.splice(min, cnt)
          return makeFlatModel(out, () => buildRowsById(out))
        }
      }
    } else if (subset !== true) {
      const out = rows.slice(subset[0], subset[1] + 1)
      return makeFlatModel(out, () => buildRowsById(out))
    }
    if (idSet) {
      const keep = subset === true
      const out: Array<Row<TFeatures, TData>> = []
      for (let i = 0; i < len; i++) {
        const r = rows[i]!
        if (idSet.has(r.id) === keep) out.push(r)
      }
      return makeFlatModel(out, () => buildRowsById(out))
    }
  }

  const selectedRows: Array<Row<TFeatures, TData>> = []

  for (let i = 0; i < len; i++) {
    const row = rows[i]!
    if (row.subRows.length) {
      const selectedFlatRows = selectedRows.slice()
      selectRowsRecursively(
        rows,
        rowSelection,
        selectedFlatRows,
        i,
        selectedRows,
      )
      return makeFlatModel(
        selectedRows,
        () => buildRowsById(selectedFlatRows),
        selectedFlatRows,
      )
    }
    if (isIdSelected(rowSelection, row.id)) {
      selectedRows.push(row)
    }
  }

  return makeFlatModel(selectedRows, () => buildRowsById(selectedRows))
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
  return isIdSelected(rowSelection, row.id)
}

function isSubRowSelectedImpl<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  row: Row<TFeatures, TData>,
  rowSelection: RowSelectionState,
  enableRowSelectionFn: ((row: Row<TFeatures, TData>) => boolean) | undefined,
  statusMap: WeakMap<object, SubRowSelectedState>,
): SubRowSelectedState {
  const subRows = getSelectionSubRows(row, enableRowSelectionFn)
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
      if (isIdSelected(rowSelection, subRow.id)) {
        someSelected = true
      } else {
        allChildrenSelected = false
      }
    }

    // Check row selection of nested subrows
    if (getSelectionSubRows(subRow, enableRowSelectionFn).length) {
      const subRowChildrenSelected = isSubRowSelectedImpl(
        subRow,
        rowSelection,
        enableRowSelectionFn,
        statusMap,
      )
      if (subRowChildrenSelected) {
        someSelected = someSelectable = true
      }
      if (subRowChildrenSelected !== 'all') {
        allChildrenSelected = false
      }
    }
  }

  // A row with no selectable descendants can never be in a selected state
  const result: SubRowSelectedState =
    someSelectable && (allChildrenSelected ? 'all' : someSelected && 'some')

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
  const table = row.table
  const enableRowSelection = table.options.enableRowSelection
  if (enableRowSelection === false) return false

  const enableRowSelectionFn = isFunction(enableRowSelection)
    ? enableRowSelection
    : undefined
  if (!getSelectionSubRows(row, enableRowSelectionFn).length) return false

  const rowSelection = table.atoms.rowSelection?.get()
  if (!rowSelection) return false

  let entry = subRowSelectionCache.get(table)
  if (!entry || entry[0] !== rowSelection || entry[1] !== enableRowSelection) {
    entry = [
      rowSelection,
      enableRowSelection,
      hasSelectedRow(rowSelection)
        ? new WeakMap<object, SubRowSelectedState>()
        : null,
    ]
    subRowSelectionCache.set(table, entry)
  }
  if (!entry[2]) return false

  return isSubRowSelectedImpl(
    row,
    rowSelection,
    enableRowSelectionFn,
    entry[2],
  )
}
