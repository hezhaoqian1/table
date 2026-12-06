'use client'

import { useEffect, useLayoutEffect, useState } from 'react'
import {
  constructColumn,
  constructTable,
  coreFeatures,
} from '@tanstack/table-core'
import { createRenderPhaseSource } from '@tanstack/table-core/reactivity'
import {
  table_getDefaultColumnDef,
  table_publishExternalState,
  table_setOptions,
} from '@tanstack/table-core/static-functions'
import { shallow } from '@tanstack/react-store'
import { reactReactivity, setReactReactivityControlledMode } from './reactivity'
import { createTableFlexRender } from './FlexRender'
import {
  bindTableStockTracker,
  createTableStockTracker,
  registerStockDefaultsProbe,
} from './stockDefaultsProbe'
import { useShallowSelector } from './useShallowSelector'
import type { FlexRenderProps } from './FlexRender'
import type {
  StockDefaultsProbeResult,
  TableStockTracker,
} from './stockDefaultsProbe'
import type { SubscribePropsWithStore, SubscribeSource } from './Subscribe'
import type {
  CellData,
  RowData,
  Table,
  TableFeatures,
  TableOptions,
  TableState,
} from '@tanstack/table-core'
import type { FunctionComponent, ReactNode } from 'react'

const useIsomorphicLayoutEffect =
  typeof window === 'undefined' ? useEffect : useLayoutEffect

const hasOwn = Object.prototype.hasOwnProperty
const propIsEnumerable = Object.prototype.propertyIsEnumerable

function cloneReturnedTable<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TSelected,
>(
  table: ReactTable<TFeatures, TData, TSelected>,
  tableOptions: TableOptions<TFeatures, TData>,
  state: TSelected,
): ReactTable<TFeatures, TData, TSelected> {
  const src = table as unknown as Record<string, unknown>
  const out: Record<string, unknown> = {}
  const keys = Object.keys(src)
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!
    if (key === '__proto__') {
      Object.defineProperty(out, key, {
        value: src[key],
        writable: true,
        enumerable: true,
        configurable: true,
      })
    } else {
      out[key] = src[key]
    }
  }
  const symbols = Object.getOwnPropertySymbols(src)
  for (let i = 0; i < symbols.length; i++) {
    const sym = symbols[i]!
    if (propIsEnumerable.call(src, sym)) {
      ;(out as unknown as Record<symbol, unknown>)[sym] = (
        src as unknown as Record<symbol, unknown>
      )[sym]
    }
  }
  out.options = tableOptions
  out.state = state
  return out as unknown as ReactTable<TFeatures, TData, TSelected>
}

type TableRuntimeState = {
  lastSyncedOptions: Record<string, unknown> | undefined
  lastSyncedStateSnapshot: Record<string, unknown> | undefined
  lastMergedCoreOptions: unknown
  lastCommittedControlled: Record<string, unknown> | null
  lastReturnedTable: unknown
  lastReturnedOptions: Record<string, unknown> | undefined
  lastReturnedStateSnapshot: Record<string, unknown> | undefined
  lastReturnedCoreOptions: unknown
  lastReturnedSelectedState: unknown
  lastReturnedStoreSnapshot: unknown
}

const tableRuntimeStates = /* @__PURE__ */ new WeakMap<
  object,
  TableRuntimeState
>()

function probeStockDefaults(): StockDefaultsProbeResult {
  const probeTable = {
    _features: {},
    _columnInstanceInitFns: [],
    options: {},
    getDefaultColumnDef: () => ({}),
  } as never
  const defaultDef = table_getDefaultColumnDef(probeTable)
  const probeColumn = constructColumn(
    probeTable,
    { accessorKey: '__probe__' } as never,
    0,
  )
  return {
    cell: defaultDef.cell,
    header: defaultDef.header,
    plainAccessor: probeColumn.accessorFn,
  }
}

function hasAllStockCoreFeatures(
  features: Record<string, unknown> | undefined,
): boolean {
  return Boolean(
    features &&
    features.coreCellsFeature === coreFeatures.coreCellsFeature &&
    features.coreColumnsFeature === coreFeatures.coreColumnsFeature &&
    features.coreHeadersFeature === coreFeatures.coreHeadersFeature &&
    features.coreRowModelsFeature === coreFeatures.coreRowModelsFeature &&
    features.coreRowsFeature === coreFeatures.coreRowsFeature &&
    features.coreTablesFeature === coreFeatures.coreTablesFeature,
  )
}

function attachStockCaptureHooks(
  reactivity: object,
  tracker: TableStockTracker,
): {
  cleanupTableHook: () => void
  cleanupAllHooks: () => void
  getCapturedColumnFn: () => unknown
} {
  let capturedGetColumn: unknown

  // Capture stock methods right after `coreFeatures` run (indices 0..5) and
  // before any optional/custom feature runs (indices >= 7) WITHOUT installing
  // accessor descriptors on `_cellPrototype`/`_headerPrototype`/`_rowPrototype`,
  // keeping all entity prototypes in V8 fast-properties mode.
  Object.defineProperty(reactivity, 'constructTableAPIs', {
    configurable: true,
    enumerable: false,
    value(t: { _features?: Record<string, unknown>; getColumn?: unknown }) {
      if (
        hasAllStockCoreFeatures(t._features) &&
        typeof t.getColumn === 'function'
      ) {
        capturedGetColumn = t.getColumn
      }
    },
  })

  Object.defineProperty(reactivity, 'assignCellPrototype', {
    configurable: true,
    enumerable: false,
    value(
      proto: {
        getContext?: unknown
        renderValue?: unknown
        getValue?: unknown
      },
      t: { _features?: Record<string, unknown> },
    ) {
      delete (reactivity as { assignCellPrototype?: unknown })
        .assignCellPrototype
      if (!hasAllStockCoreFeatures(t._features)) {
        return
      }
      if (typeof proto.getContext === 'function') {
        tracker.cellGetContext = proto.getContext
      }
      if (typeof proto.renderValue === 'function') {
        tracker.cellRenderValue = proto.renderValue
      }
      if (typeof proto.getValue === 'function') {
        tracker.cellGetValue = proto.getValue
      }
    },
  })

  Object.defineProperty(reactivity, 'assignHeaderPrototype', {
    configurable: true,
    enumerable: false,
    value(
      proto: { getContext?: unknown },
      t: { _features?: Record<string, unknown> },
    ) {
      delete (reactivity as { assignHeaderPrototype?: unknown })
        .assignHeaderPrototype
      if (
        hasAllStockCoreFeatures(t._features) &&
        typeof proto.getContext === 'function'
      ) {
        tracker.headerGetContext = proto.getContext
      }
    },
  })

  Object.defineProperty(reactivity, 'assignRowPrototype', {
    configurable: true,
    enumerable: false,
    value(
      proto: { getValue?: unknown },
      t: { _features?: Record<string, unknown> },
    ) {
      delete (reactivity as { assignRowPrototype?: unknown }).assignRowPrototype
      if (
        hasAllStockCoreFeatures(t._features) &&
        typeof proto.getValue === 'function'
      ) {
        tracker.rowGetValue = proto.getValue
      }
    },
  })

  return {
    cleanupTableHook: () => {
      delete (reactivity as { constructTableAPIs?: unknown }).constructTableAPIs
    },
    cleanupAllHooks: () => {
      delete (reactivity as { constructTableAPIs?: unknown }).constructTableAPIs
      delete (reactivity as { assignCellPrototype?: unknown })
        .assignCellPrototype
      delete (reactivity as { assignHeaderPrototype?: unknown })
        .assignHeaderPrototype
      delete (reactivity as { assignRowPrototype?: unknown }).assignRowPrototype
    },
    getCapturedColumnFn: () => capturedGetColumn,
  }
}

function shallowCopyState(
  state: unknown,
): Record<string, unknown> | undefined {
  if (!state || typeof state !== 'object') {
    return undefined
  }
  return { ...(state as Record<string, unknown>) }
}

function hasSameOwnKeys(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
): boolean {
  let countA = 0
  for (const key in a) {
    if (!hasOwn.call(a, key)) continue
    countA++
    if (!hasOwn.call(b, key)) return false
  }
  let countB = 0
  for (const key in b) {
    if (!hasOwn.call(b, key)) continue
    countB++
  }
  return countA === countB
}

function areOptionsShallowEqual(
  prev: Record<string, unknown>,
  prevStateSnapshot: Record<string, unknown> | undefined,
  next: Record<string, unknown>,
  ignoreSetupKeys: boolean,
): boolean {
  if (
    Object.getOwnPropertySymbols(prev).length > 0 ||
    Object.getOwnPropertySymbols(next).length > 0
  ) {
    return false
  }
  let prevCount = 0
  for (const key in prev) {
    if (!hasOwn.call(prev, key)) continue
    if (
      ignoreSetupKeys &&
      (key === 'features' || key === 'atoms' || key === 'initialState')
    ) {
      continue
    }
    prevCount++
    if (!hasOwn.call(next, key)) return false
    if (key === 'state') {
      if (!shallow(prevStateSnapshot, next.state)) return false
    } else if (!Object.is(prev[key], next[key])) {
      return false
    }
  }
  let nextCount = 0
  for (const key in next) {
    if (!hasOwn.call(next, key)) continue
    if (
      ignoreSetupKeys &&
      (key === 'features' || key === 'atoms' || key === 'initialState')
    ) {
      continue
    }
    nextCount++
  }
  return prevCount === nextCount
}

function initTableRuntime<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  coreTable: Table<TFeatures, TData>,
  initialOptions: TableOptions<TFeatures, TData>,
): void {
  const initialControlled = coreTable.options.state as
    | Record<string, unknown>
    | undefined
  const initialStateSnapshot = shallowCopyState(initialControlled)
  tableRuntimeStates.set(coreTable, {
    lastSyncedOptions: { ...initialOptions },
    lastSyncedStateSnapshot: shallowCopyState(initialOptions.state),
    lastMergedCoreOptions: coreTable.options,
    lastCommittedControlled: initialStateSnapshot ?? null,
    lastReturnedTable: undefined,
    lastReturnedOptions: undefined,
    lastReturnedStateSnapshot: undefined,
    lastReturnedCoreOptions: undefined,
    lastReturnedSelectedState: undefined,
    lastReturnedStoreSnapshot: undefined,
  })
  const reactivity = (coreTable as { _reactivity?: object })._reactivity
  if (reactivity) {
    setReactReactivityControlledMode(reactivity, initialControlled != null)
  }
}

function syncOptionsInRender<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  coreTable: Table<TFeatures, TData>,
  tableOptions: TableOptions<TFeatures, TData>,
): Partial<TableState<TFeatures>> | undefined {
  const prevOptionsState = coreTable.options.state
  const runtime = tableRuntimeStates.get(coreTable)
  const optsRecord = tableOptions as unknown as Record<string, unknown>

  const canSkipMerge =
    runtime !== undefined &&
    runtime.lastSyncedOptions !== undefined &&
    coreTable.options === runtime.lastMergedCoreOptions &&
    !coreTable.options.mergeOptions &&
    !tableOptions.mergeOptions &&
    areOptionsShallowEqual(
      runtime.lastSyncedOptions,
      runtime.lastSyncedStateSnapshot,
      optsRecord,
      true,
    )

  if (!canSkipMerge) {
    // Keep options current during render without publishing them to reactive
    // subscribers. Readonly atoms expose the staged snapshot through live get().
    table_setOptions(
      coreTable,
      (prev) => ({
        ...prev,
        ...tableOptions,
      }),
      { syncExternalState: false },
    )
    if (runtime) {
      runtime.lastSyncedOptions = { ...optsRecord }
      runtime.lastSyncedStateSnapshot = shallowCopyState(tableOptions.state)
      runtime.lastMergedCoreOptions = coreTable.options
    }
  }

  const nextControlled = coreTable.options.state
  const reactivity = (coreTable as { _reactivity?: object })._reactivity
  if (reactivity) {
    const needsLiveMode =
      nextControlled != null ||
      prevOptionsState != null ||
      (runtime !== undefined && runtime.lastCommittedControlled !== null)
    if (needsLiveMode) {
      setReactReactivityControlledMode(reactivity, true)
    }
  }

  return prevOptionsState
}

function needsControlledPublish<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  coreTable: Table<TFeatures, TData>,
  prevCommitted: Record<string, unknown> | null,
  prevStaged: Partial<TableState<TFeatures>> | undefined,
  nextControlled: Partial<TableState<TFeatures>> | undefined,
): boolean {
  const nextObj = nextControlled as Record<string, unknown> | undefined
  const stagedObj = prevStaged as Record<string, unknown> | undefined

  if (prevCommitted === null && nextObj == null && stagedObj == null) {
    return false
  }
  if (prevCommitted === null || nextObj == null || stagedObj == null) {
    return true
  }
  if (
    !hasSameOwnKeys(prevCommitted, nextObj) ||
    !hasSameOwnKeys(stagedObj, nextObj)
  ) {
    return true
  }

  const initialState = coreTable.initialState as Record<string, unknown>
  const baseAtoms = coreTable.baseAtoms as Record<
    string,
    { get: () => unknown } | undefined
  >
  const untrack = (
    coreTable as unknown as {
      _reactivity: { untrack: <T>(fn: () => T) => T }
    }
  )._reactivity.untrack

  for (const key in nextObj) {
    if (!hasOwn.call(nextObj, key)) continue
    const rawNext = nextObj[key]
    const effNext = rawNext === undefined ? initialState[key] : rawNext
    const rawPrev = prevCommitted[key]
    const effPrev = rawPrev === undefined ? initialState[key] : rawPrev
    const rawStaged = stagedObj[key]
    const effStaged = rawStaged === undefined ? initialState[key] : rawStaged

    if (!Object.is(effPrev, effNext) || !Object.is(effStaged, effNext)) {
      return true
    }

    const baseAtom = baseAtoms[key]
    if (baseAtom) {
      const currentBase = untrack(() => baseAtom.get())
      if (!shallow(currentBase, effNext)) {
        return true
      }
    }
  }

  return false
}

function commitExternalState<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  coreTable: Table<TFeatures, TData>,
  prevOptionsState: Partial<TableState<TFeatures>> | undefined,
  controlledState: Partial<TableState<TFeatures>> | undefined,
): void {
  const runtime = tableRuntimeStates.get(coreTable)
  const prevCommitted = runtime ? runtime.lastCommittedControlled : null
  const shouldPublish =
    !runtime ||
    needsControlledPublish(
      coreTable,
      prevCommitted,
      prevOptionsState,
      controlledState,
    )

  if (shouldPublish) {
    table_publishExternalState(coreTable, controlledState ?? null, shallow)
    if (runtime) {
      runtime.lastCommittedControlled =
        shallowCopyState(controlledState) ?? null
    }
  }

  const reactivity = (coreTable as { _reactivity?: object })._reactivity
  if (reactivity) {
    setReactReactivityControlledMode(
      reactivity,
      controlledState != null || coreTable.options.state != null,
    )
  }
}

function resolveReturnedTable<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TSelected,
>(
  table: ReactTable<TFeatures, TData, TSelected>,
  coreTable: Table<TFeatures, TData>,
  tableOptions: TableOptions<TFeatures, TData>,
  state: TSelected,
  renderSnapshot: TableState<TFeatures>,
): ReactTable<TFeatures, TData, TSelected> {
  const runtime = tableRuntimeStates.get(coreTable)
  const optsRecord = tableOptions as unknown as Record<string, unknown>

  if (
    runtime !== undefined &&
    runtime.lastReturnedTable !== undefined &&
    runtime.lastReturnedOptions !== undefined &&
    runtime.lastReturnedCoreOptions === coreTable.options &&
    Object.is(runtime.lastReturnedSelectedState, state) &&
    Object.is(runtime.lastReturnedStoreSnapshot, renderSnapshot) &&
    areOptionsShallowEqual(
      runtime.lastReturnedOptions,
      runtime.lastReturnedStateSnapshot,
      optsRecord,
      true,
    )
  ) {
    return runtime.lastReturnedTable as ReactTable<TFeatures, TData, TSelected>
  }

  // we know this is not the most efficient way to return the table,
  // but it is required for the react compiler to work
  const nextTable = cloneReturnedTable(table, tableOptions, state)

  if (runtime) {
    runtime.lastReturnedTable = nextTable
    runtime.lastReturnedOptions = { ...optsRecord }
    runtime.lastReturnedStateSnapshot = shallowCopyState(tableOptions.state)
    runtime.lastReturnedCoreOptions = coreTable.options
    runtime.lastReturnedSelectedState = state
    runtime.lastReturnedStoreSnapshot = renderSnapshot
  }

  return nextTable
}

export type ReactTable<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TSelected = TableState<TFeatures>,
> = Omit<Table<TFeatures, TData>, 'store'> & {
  /**
   * @deprecated Prefer `table.state` for render reads,
   * `table.atoms.<slice>.get()` for slice snapshots, or
   * `table.Subscribe` / `useSelector(table.store, selector)` for explicit
   * subscriptions. `table.store.state` is a current-value snapshot and is easy
   * to misuse in render code.
   */
  readonly store: Table<TFeatures, TData>['store']
  /**
   * A React HOC (Higher Order Component) that allows you to subscribe to the table state.
   *
   * This is useful for opting into state re-renders for specific parts of the table state.
   *
   * Pass `source` to subscribe to a single atom or store (e.g. `table.atoms.rowSelection`
   * or `table.optionsStore`) instead of the full `table.store`.
   *
   * @example
   * <table.Subscribe selector={(state) => ({ rowSelection: state.rowSelection })}>
   *   {({ rowSelection }) => (
   *     <tr key={row.id}>...</tr>
   *   )}
   * </table.Subscribe>
   *
   * @example
   * <table.Subscribe source={table.atoms.rowSelection}>
   *   {(rowSelection) => <div>...</div>}
   * </table.Subscribe>
   *
   * @example
   * <table.Subscribe source={table.atoms.rowSelection} selector={(s) => s?.[row.id]}>
   *   {() => <tr key={row.id}>...</tr>}
   * </table.Subscribe>
   */
  /**
   * Overloads (not a single union) so `selector` callbacks get correct contextual
   * types in JSX; a union of two `selector` signatures degrades to implicit `any`.
   *
   * Source **without** `selector` is a separate overload so children receive `TSourceValue`
   * (identity projection). If `selector` were optional on one overload, `TSubSelected`
   * would default to `unknown` instead of inferring from the source.
   *
   * The **source** overloads are listed first so `TSourceValue` is inferred from `source`.
   */
  Subscribe: {
    <TSourceValue>(props: {
      source: SubscribeSource<TSourceValue>
      selector?: undefined
      children: ((state: TSourceValue) => ReactNode) | ReactNode
    }): ReturnType<FunctionComponent>
    <TSourceValue, TSubSelected>(props: {
      source: SubscribeSource<TSourceValue>
      selector: (state: TSourceValue) => TSubSelected
      children: ((state: TSubSelected) => ReactNode) | ReactNode
    }): ReturnType<FunctionComponent>
    <TSubSelected>(
      props: Omit<SubscribePropsWithStore<TFeatures, TSubSelected>, 'source'>,
    ): ReturnType<FunctionComponent>
  }
  /**
   * A React component that renders headers, cells, or footers with custom markup.
   * Use this utility component instead of manually calling flexRender.
   *
   * @example
   * ```tsx
   * <table.FlexRender cell={cell} />
   * <table.FlexRender header={header} />
   * <table.FlexRender footer={footer} />
   * ```
   *
   * This replaces calling `flexRender` directly like this:
   * ```tsx
   * flexRender(cell.column.columnDef.cell, cell.getContext())
   * flexRender(header.column.columnDef.header, header.getContext())
   * flexRender(footer.column.columnDef.footer, footer.getContext())
   * ```
   */
  FlexRender: <TValue extends CellData = CellData>(
    props: FlexRenderProps<TFeatures, TData, TValue>,
  ) => ReactNode
  /**
   * The selected state of the table. This state may not match the structure of
   * the full table state because it is selected by the selector function that
   * you pass as the 2nd argument to `useTable`.
   *
   * @example
   * const table = useTable(options, (state) => ({ globalFilter: state.globalFilter })) // only globalFilter is part of the selected state
   *
   * console.log(table.state.globalFilter)
   */
  readonly state: Readonly<TSelected>
}

function identitySelector<T>(state: T): T {
  return state
}

function createTableSubscribe<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TSelected,
>(
  store: SubscribeSource<TableState<TFeatures>>,
): ReactTable<TFeatures, TData, TSelected>['Subscribe'] {
  return function TableSubscribe(props: {
    source?: SubscribeSource<unknown>
    selector?: (state: unknown) => unknown
    children: ((state: unknown) => ReactNode) | ReactNode
  }) {
    const selected = useShallowSelector(
      props.source ?? (store as SubscribeSource<unknown>),
      props.selector ?? identitySelector,
    )

    return typeof props.children === 'function'
      ? props.children(selected)
      : props.children
  } as ReactTable<TFeatures, TData, TSelected>['Subscribe']
}

/**
 * Creates a React table instance backed by TanStack Store atoms.
 *
 * The optional selector projects from `table.store`; the selected value is
 * exposed on `table.state` and compared shallowly for React re-renders. Omit
 * the selector to subscribe to every registered table state slice, or pass a
 * narrower selector and use `table.Subscribe` lower in the tree for targeted
 * subscriptions.
 *
 * @example
 * ```tsx
 * const table = useTable(
 *   {
 *     features,
 *     columns,
 *     data,
 *   },
 *   (state) => ({ pagination: state.pagination }),
 * )
 *
 * table.state.pagination
 * ```
 */
export function useTable<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TSelected = TableState<TFeatures>,
>(
  tableOptions: TableOptions<TFeatures, TData>,
  selector?: (state: TableState<TFeatures>) => TSelected,
): ReactTable<TFeatures, TData, TSelected> {
  const [{ table, rootSource }] = useState(() => {
    registerStockDefaultsProbe(probeStockDefaults)

    const reactivity = reactReactivity()
    const stockTracker = createTableStockTracker()
    const { cleanupTableHook, cleanupAllHooks, getCapturedColumnFn } =
      attachStockCaptureHooks(reactivity, stockTracker)

    // Explicit type arguments skip generic inference from the spread object (a
    // type-check hot spot); the spread only adds the react reactivity binding
    // to `features`.
    let tableInstance: ReactTable<TFeatures, TData, TSelected>
    try {
      tableInstance = constructTable<TFeatures, TData>({
        ...tableOptions,
        features: {
          coreReactivityFeature: reactivity,
          ...tableOptions.features,
        },
      }) as unknown as ReactTable<TFeatures, TData, TSelected>
    } catch (err) {
      cleanupAllHooks()
      throw err
    } finally {
      cleanupTableHook()
    }

    initTableRuntime(
      tableInstance as unknown as Table<TFeatures, TData>,
      tableOptions,
    )
    const capturedGetColumn = getCapturedColumnFn()
    if (
      capturedGetColumn !== undefined &&
      tableInstance.getColumn === capturedGetColumn
    ) {
      stockTracker.tableGetColumn = capturedGetColumn
    }
    bindTableStockTracker(tableInstance, stockTracker)

    tableInstance.Subscribe = createTableSubscribe<TFeatures, TData, TSelected>(
      tableInstance.store,
    )

    tableInstance.FlexRender = createTableFlexRender<TFeatures, TData>(
      tableInstance,
      stockTracker,
    )

    return {
      table: tableInstance,
      // Only a host render that commits advances this source's notification
      // baseline. Reads from suspended or abandoned renders remain speculative.
      rootSource: createRenderPhaseSource<TableState<TFeatures>>(
        tableInstance.store,
        shallow,
      ),
    }
  })

  const coreTable = table as unknown as Table<TFeatures, TData>

  const prevOptionsState = syncOptionsInRender(coreTable, tableOptions)

  // Capture this render's controlled state: `table.options` is shared and may
  // hold a newer render by the time the effect runs.
  const controlledState = coreTable.options.state
  const renderSnapshot = rootSource.get()

  const state = useShallowSelector(
    rootSource,
    (selector ?? identitySelector) as (
      state: TableState<TFeatures>,
    ) => TSelected,
  )

  useIsomorphicLayoutEffect(() => {
    // Establish the owner render's baseline before publication so its root
    // subscription drops the matching notification. Isolated subscribers
    // still receive the post-commit store update before paint.
    rootSource.markCommitted(renderSnapshot)
    commitExternalState(coreTable, prevOptionsState, controlledState)
  })

  return resolveReturnedTable(
    table,
    coreTable,
    tableOptions,
    state,
    renderSnapshot,
  )
}
