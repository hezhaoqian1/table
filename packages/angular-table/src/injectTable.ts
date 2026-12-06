import {
  Injector,
  NgZone,
  assertInInjectionContext,
  computed,
  effect,
  inject,
  untracked,
} from '@angular/core'
import {
  constructColumn,
  constructTable,
  coreFeatures,
} from '@tanstack/table-core'
import { table_getDefaultColumnDef } from '@tanstack/table-core/static-functions'
import { injectLazyInit } from './injectLazyInit'
import { angularReactivity } from './reactivity'
import {
  bindTableStockTracker,
  createTableStockTracker,
  registerStockDefaultsProbe,
} from './stockDefaultsProbe'
import type {
  StockDefaultsProbeResult,
  TableStockTracker,
} from './stockDefaultsProbe'
import type {
  RowData,
  Table,
  TableFeatures,
  TableOptions,
} from '@tanstack/table-core'
import type {
  Atom,
  ReadonlyAtom,
  ReadonlyStore,
  Store,
} from '@tanstack/angular-store'

export type SubscribeSource<TValue> =
  Atom<TValue> | ReadonlyAtom<TValue> | Store<TValue> | ReadonlyStore<TValue>

export type AngularTable<
  TFeatures extends TableFeatures,
  TData extends RowData,
> = Table<TFeatures, TData>

const hasOwn = Object.prototype.hasOwnProperty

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
    features['coreCellsFeature'] === coreFeatures.coreCellsFeature &&
    features['coreColumnsFeature'] === coreFeatures.coreColumnsFeature &&
    features['coreHeadersFeature'] === coreFeatures.coreHeadersFeature &&
    features['coreRowModelsFeature'] === coreFeatures.coreRowModelsFeature &&
    features['coreRowsFeature'] === coreFeatures.coreRowsFeature &&
    features['coreTablesFeature'] === coreFeatures.coreTablesFeature,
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

  // Capture stock methods right after `coreFeatures` run and before any
  // optional/custom feature runs WITHOUT installing accessor descriptors on
  // `_cellPrototype`/`_headerPrototype`/`_rowPrototype`, keeping all entity
  // prototypes in V8 fast-properties mode.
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

function isStaticTableOptionKey(key: string): boolean {
  return (
    key === 'features' ||
    key === 'initialState' ||
    key === 'atoms' ||
    key === 'store'
  )
}

function isImperativeChangeCallbackKey(key: string): boolean {
  return key.length > 8 && key.startsWith('on') && key.endsWith('Change')
}

function isShadowedByInitialAtom(
  initialAtoms: Record<string, unknown> | undefined,
  key: string,
): boolean {
  return (
    initialAtoms !== undefined &&
    hasOwn.call(initialAtoms, key) &&
    initialAtoms[key] !== undefined
  )
}

function isStateRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object'
}

function getDefaultFeatureOption<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: AngularTable<TFeatures, TData>, key: string): unknown {
  const features = (
    table as unknown as {
      _features?: Record<
        string,
        {
          getDefaultTableOptions?: (
            table: AngularTable<TFeatures, TData>,
          ) => Record<string, unknown> | undefined
        }
      >
    }
  )._features
  if (!features) {
    return undefined
  }
  let defaultValue: unknown = undefined
  const featureValues = Object.values(features)
  for (let i = 0; i < featureValues.length; i++) {
    const defaults = featureValues[i]?.getDefaultTableOptions?.(table)
    if (defaults && hasOwn.call(defaults, key)) {
      defaultValue = defaults[key]
    }
  }
  return defaultValue
}

function hasControlledStateChanged(
  prevState: unknown,
  nextState: unknown,
  initialAtoms: Record<string, unknown> | undefined,
): boolean {
  if (Object.is(prevState, nextState)) {
    return false
  }
  if (!isStateRecord(prevState)) {
    if (!isStateRecord(nextState)) {
      return true
    }
    const nextKeys = Object.keys(nextState)
    for (let i = 0; i < nextKeys.length; i++) {
      const key = nextKeys[i]!
      if (!isShadowedByInitialAtom(initialAtoms, key)) {
        return true
      }
    }
    return prevState !== undefined
  }
  if (!isStateRecord(nextState)) {
    const prevKeys = Object.keys(prevState)
    for (let i = 0; i < prevKeys.length; i++) {
      const key = prevKeys[i]!
      if (!isShadowedByInitialAtom(initialAtoms, key)) {
        return true
      }
    }
    return nextState !== undefined
  }

  const nextKeys = Object.keys(nextState)
  for (let i = 0; i < nextKeys.length; i++) {
    const key = nextKeys[i]!
    if (isShadowedByInitialAtom(initialAtoms, key)) {
      continue
    }
    if (
      !hasOwn.call(prevState, key) ||
      !Object.is(prevState[key], nextState[key])
    ) {
      return true
    }
  }

  const prevKeys = Object.keys(prevState)
  for (let i = 0; i < prevKeys.length; i++) {
    const key = prevKeys[i]!
    if (isShadowedByInitialAtom(initialAtoms, key)) {
      continue
    }
    if (!hasOwn.call(nextState, key)) {
      return true
    }
  }

  return false
}

function snapshotState(state: unknown): unknown {
  return isStateRecord(state) ? { ...state } : state
}

/**
 * Creates and returns an Angular-reactive table instance.
 *
 * The initializer is intentionally re-evaluated whenever any signal read inside it changes.
 * This is how the adapter keeps the table in sync with Angular's reactivity model.
 *
 * Because of that behavior, keep expensive/static values (for example `columns`, feature setup, row models)
 * as stable references outside the initializer, and only read reactive state (`data()`, pagination/filter/sorting signals, etc.)
 * inside it.
 *
 * The returned table is also signal-reactive: table state and table APIs are wired for Angular signals, so you can safely consume table methods inside `computed(...)` and `effect(...)`.
 *
 * @example
 * 1. Register the table features you need
 * ```ts
 * // Register only the features you need
 * import {tableFeatures, rowPaginationFeature} from '@tanstack/angular-table';
 * const features = tableFeatures({
 *  rowPaginationFeature,
 *  // ...all other features you need
 * })
 *
 * // Use all table core features
 * import {stockFeatures} from '@tanstack/angular-table';
 * const features = tableFeatures(stockFeatures);
 * ```
 * 2. Prepare the table columns
 * ```ts
 * import {ColumnDef} from '@tanstack/angular-table';
 *
 * type MyData = {}
 *
 * const columns: ColumnDef<typeof features, MyData>[] = [
 *   // ...column definitions
 * ]
 *
 * // or using createColumnHelper
 * import {createColumnHelper} from '@tanstack/angular-table';
 * const columnHelper = createColumnHelper<typeof features, MyData>();
 * const columns = columnHelper.columns([
 *  columnHelper.accessor(...),
 *  // ...other columns
 * ])
 * ```
 * 3. Create the table instance with `injectTable`
 * ```ts
 * const table = injectTable(() => {
 *   // ...table options,
 *   features,
 *   columns: columns,
 *   data: myDataSignal(),
 * })
 * ```
 *
 * @returns An Angular-reactive TanStack Table instance.
 */
export function injectTable<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  optionsFactory: () => TableOptions<TFeatures, TData>,
): AngularTable<TFeatures, TData> {
  assertInInjectionContext(injectTable)
  const injector = inject(Injector)
  const ngZone = inject(NgZone)
  const options = computed(optionsFactory)
  const coreReactivityFeature = angularReactivity(injector)

  let initializedTable: AngularTable<TFeatures, TData> | null = null
  let lastSyncedOptions: TableOptions<TFeatures, TData> | null = null
  let lastMergedCoreOptions: TableOptions<TFeatures, TData> | null = null
  let lastSyncedState: unknown
  let initialAtoms: Record<string, unknown> | undefined
  let cleanupHooks: (() => void) | undefined
  const latestCallbacks = Object.create(null) as Record<
    string,
    ((...args: Array<unknown>) => unknown) | undefined
  >
  const trampolines = Object.create(null) as Record<
    string,
    ((...args: Array<unknown>) => unknown) | undefined
  >

  function wrapImperativeCallbacks(
    raw: TableOptions<TFeatures, TData>,
    hasLiveMergeOptions: boolean,
  ): TableOptions<TFeatures, TData> {
    if (hasLiveMergeOptions || raw.mergeOptions !== undefined) {
      return raw
    }
    const rawRecord = raw as Record<string, unknown>
    const keys = Object.keys(raw)
    let wrapped: Record<string, unknown> | null = null
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]!
      if (!isImperativeChangeCallbackKey(key)) {
        continue
      }
      const val = rawRecord[key]
      if (typeof val === 'function') {
        latestCallbacks[key] = val as (...args: Array<unknown>) => unknown
        let trampoline = trampolines[key]
        if (!trampoline) {
          trampoline = (...args: Array<unknown>) =>
            latestCallbacks[key]?.(...args)
          trampolines[key] = trampoline
        }
        if (!wrapped) {
          wrapped = { ...rawRecord }
        }
        wrapped[key] = trampoline
      } else {
        latestCallbacks[key] = undefined
      }
    }
    return (wrapped ?? raw) as TableOptions<TFeatures, TData>
  }

  const lazyTable = ngZone.runOutsideAngular(() =>
    injectLazyInit(
      () => {
        registerStockDefaultsProbe(probeStockDefaults)
        const currentOptions = options()
        lastSyncedOptions = currentOptions
        lastSyncedState = snapshotState(currentOptions.state)
        initialAtoms = currentOptions.atoms
        const wrappedOptions = wrapImperativeCallbacks(currentOptions, false)
        const features = {
          coreReactivityFeature,
          ...currentOptions.features,
        } satisfies TableFeatures
        const tracker = createTableStockTracker()
        const hooks = attachStockCaptureHooks(coreReactivityFeature, tracker)
        cleanupHooks = hooks.cleanupAllHooks
        let table: AngularTable<TFeatures, TData>
        try {
          table = constructTable<TFeatures, TData>({
            ...wrappedOptions,
            features,
          })
        } catch (err) {
          hooks.cleanupAllHooks()
          coreReactivityFeature.unmount?.()
          throw err
        } finally {
          hooks.cleanupTableHook()
        }
        const capturedGetColumn = hooks.getCapturedColumnFn()
        if (
          capturedGetColumn !== undefined &&
          table.getColumn === capturedGetColumn
        ) {
          tracker.tableGetColumn = capturedGetColumn
        }
        bindTableStockTracker(table, tracker)
        lastMergedCoreOptions = untracked(() => table.options)
        initializedTable = table
        return table
      },
      (table) => {
        cleanupHooks?.()
        table._reactivity.unmount?.()
      },
    ),
  )

  function syncTableOptions(
    table: AngularTable<TFeatures, TData>,
    nextOptions: TableOptions<TFeatures, TData>,
  ): void {
    const prevOptions = lastSyncedOptions
    const liveOptionsObj = table.options
    const coreOptionsChangedExternally =
      lastMergedCoreOptions !== null &&
      liveOptionsObj !== lastMergedCoreOptions
    if (prevOptions === nextOptions && !coreOptionsChangedExternally) {
      return
    }
    const liveOptions = liveOptionsObj as Record<string, unknown>
    const hasLiveMergeOptions = liveOptions['mergeOptions'] !== undefined
    if (prevOptions === null) {
      lastSyncedOptions = nextOptions
      lastSyncedState = snapshotState(nextOptions.state)
      const wrappedOptions = wrapImperativeCallbacks(
        nextOptions,
        hasLiveMergeOptions,
      )
      table.setOptions((previous) => ({
        ...previous,
        ...wrappedOptions,
        features: previous.features,
      }))
      lastMergedCoreOptions = table.options
      return
    }

    const prevRecord = prevOptions as Record<string, unknown>
    const nextRecord = nextOptions as Record<string, unknown>
    const nextState: unknown = nextOptions.state
    const hadStateProp = hasOwn.call(prevRecord, 'state')
    const hasStateProp = hasOwn.call(nextRecord, 'state')

    const stateChanged =
      hadStateProp !== hasStateProp ||
      hasControlledStateChanged(lastSyncedState, nextState, initialAtoms) ||
      (coreOptionsChangedExternally &&
        hasStateProp &&
        hasControlledStateChanged(
          liveOptions['state'],
          nextState,
          initialAtoms,
        ))

    let reactiveOptionChanged =
      hasLiveMergeOptions ||
      prevOptions.mergeOptions !== undefined ||
      nextOptions.mergeOptions !== undefined ||
      Object.getOwnPropertySymbols(prevOptions).length > 0 ||
      Object.getOwnPropertySymbols(nextOptions).length > 0
    let hasCallbackUpdate = false
    const nextKeys = Object.keys(nextOptions)

    if (!reactiveOptionChanged) {
      for (let i = 0; i < nextKeys.length; i++) {
        const key = nextKeys[i]!
        if (key === 'state' || isStaticTableOptionKey(key)) {
          continue
        }
        const hadPrev = hasOwn.call(prevRecord, key)
        const prevVal = hadPrev ? prevRecord[key] : undefined
        const nextVal = nextRecord[key]
        if (hadPrev && Object.is(prevVal, nextVal)) {
          if (!coreOptionsChangedExternally) {
            continue
          }
          if (
            isImperativeChangeCallbackKey(key) &&
            typeof nextVal === 'function' &&
            trampolines[key] !== undefined
          ) {
            if (liveOptions[key] === trampolines[key]) {
              continue
            }
          } else if (Object.is(liveOptions[key], nextVal)) {
            continue
          }
          reactiveOptionChanged = true
          break
        }
        if (
          hadPrev &&
          isImperativeChangeCallbackKey(key) &&
          typeof prevVal === 'function' &&
          typeof nextVal === 'function' &&
          trampolines[key] !== undefined &&
          liveOptions[key] === trampolines[key]
        ) {
          hasCallbackUpdate = true
          continue
        }
        reactiveOptionChanged = true
        break
      }
    }

    if (!reactiveOptionChanged) {
      const prevKeys = Object.keys(prevOptions)
      for (let i = 0; i < prevKeys.length; i++) {
        const key = prevKeys[i]!
        if (key === 'state' || isStaticTableOptionKey(key)) {
          continue
        }
        if (!hasOwn.call(nextRecord, key)) {
          reactiveOptionChanged = true
          break
        }
      }
    }

    if (!reactiveOptionChanged && !stateChanged) {
      if (hasCallbackUpdate) {
        for (let i = 0; i < nextKeys.length; i++) {
          const key = nextKeys[i]!
          if (
            isImperativeChangeCallbackKey(key) &&
            hasOwn.call(prevRecord, key) &&
            !Object.is(prevRecord[key], nextRecord[key])
          ) {
            latestCallbacks[key] = nextRecord[key] as (
              ...args: Array<unknown>
            ) => unknown
          }
        }
      }
      lastSyncedOptions = nextOptions
      return
    }

    lastSyncedOptions = nextOptions
    lastSyncedState = snapshotState(nextState)
    const wrappedOptions = wrapImperativeCallbacks(
      nextOptions,
      hasLiveMergeOptions,
    )

    table.setOptions((previous) => {
      const previousRecord = previous as Record<string, unknown>
      const merged = {
        ...previous,
        ...wrappedOptions,
        features: previous.features,
      } as Record<string, unknown>
      if (hadStateProp && !hasStateProp) {
        merged['state'] = undefined
      }
      const prevKeys = Object.keys(prevOptions)
      for (let i = 0; i < prevKeys.length; i++) {
        const key = prevKeys[i]!
        if (
          isImperativeChangeCallbackKey(key) &&
          !hasOwn.call(nextRecord, key)
        ) {
          latestCallbacks[key] = undefined
          if (
            trampolines[key] !== undefined &&
            previousRecord[key] === trampolines[key]
          ) {
            merged[key] = getDefaultFeatureOption(table, key)
          }
        }
      }
      return merged as TableOptions<TFeatures, TData>
    })
    lastMergedCoreOptions = table.options
  }

  effect(
    () => {
      const currentOptions = options()
      untracked(() => {
        if (initializedTable === null) {
          void lazyTable.options
          if (lastSyncedOptions === currentOptions) {
            return
          }
        }
        syncTableOptions(initializedTable!, currentOptions)
      })
    },
    { injector, debugName: 'tableOptionsUpdate' },
  )

  return lazyTable
}
