import { getCurrentScope, onScopeDispose, unref, watch } from 'vue'
import {
  constructColumn,
  constructTable,
  coreFeatures,
} from '@tanstack/table-core'
import { table_getDefaultColumnDef } from '@tanstack/table-core/static-functions'
import { flatMerge } from './merge-proxy'
import {
  hasWritableAtomPeek,
  peekWritableAtom,
  vueReactivity,
} from './reactivity'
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
import type { MaybeRef, VNode } from 'vue'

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

export type TableOptionsWithReactiveData<
  TFeatures extends TableFeatures,
  TData extends RowData,
> = {
  [K in keyof TableOptions<TFeatures, TData>]: K extends 'data'
    ? MaybeRef<ReadonlyArray<TData>>
    : MaybeRef<TableOptions<TFeatures, TData>[K]>
}

const propIsEnumerable = Object.prototype.propertyIsEnumerable

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key)
}

function isStaticTableOptionKey(key: string): boolean {
  return (
    key === 'features' ||
    key === 'atoms' ||
    key === 'initialState' ||
    key === 'state'
  )
}

function isShadowedByAtom(
  atoms: Record<string, unknown> | undefined,
  key: string,
): boolean {
  return Boolean(atoms && hasOwn(atoms, key) && atoms[key] !== undefined)
}

export type VueTable<
  TFeatures extends TableFeatures,
  TData extends RowData,
> = Table<TFeatures, TData> & {
  /**
   * @deprecated Read table APIs or `table.atoms` directly inside templates,
   * render functions, computed values, or watcher sources. Vue tracks those
   * reads natively. This compatibility wrapper only passes atoms to its child
   * function and adds no subscription logic.
   */
  Subscribe: (props: {
    children: (atoms: Table<TFeatures, TData>['atoms']) => VNode | Array<VNode>
  }) => VNode | Array<VNode>
}

/**
 * Creates a Vue table instance backed by Vue-aware TanStack Store atoms.
 *
 * Table options may contain Vue refs or computed values. The adapter unwraps
 * those reactive inputs, watches them with synchronous flushing, and keeps the
 * table options in sync. Read table APIs or atoms inside templates, render
 * functions, computed values, or watcher sources to track updates.
 *
 * @example
 * ```ts
 * const table = useTable(
 *   {
 *     features,
 *     columns,
 *     data,
 *   },
 * )
 * ```
 */
export function useTable<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  tableOptions:
    | TableOptions<TFeatures, TData>
    | TableOptionsWithReactiveData<TFeatures, TData>,
): VueTable<TFeatures, TData> {
  const reactivity = vueReactivity()
  registerStockDefaultsProbe(probeStockDefaults)
  const stockTracker = createTableStockTracker()
  const { cleanupTableHook, cleanupAllHooks, getCapturedColumnFn } =
    attachStockCaptureHooks(reactivity, stockTracker)

  const rawOptions = tableOptions as Record<string, unknown>
  const resolvedFeatures = {
    coreReactivityFeature: reactivity,
    ...unref(tableOptions.features),
  }

  let prevOptKeys: Array<PropertyKey> = []
  let prevOptValues: Array<unknown> = []
  const initialOptions: Record<PropertyKey, unknown> = {
    // Remove state and onStateChange - store handles it internally
    mergeOptions: (
      defaultOptions: TableOptions<TFeatures, TData>,
      newOptions: Partial<TableOptions<TFeatures, TData>>,
    ) => {
      return flatMerge(defaultOptions, newOptions)
    },
  }

  for (const key in rawOptions) {
    if (!hasOwn(rawOptions, key) || key === 'features') {
      continue
    }
    const value = unref(rawOptions[key])
    if (value !== undefined) {
      initialOptions[key] = value
    }
    if (!isStaticTableOptionKey(key)) {
      prevOptKeys.push(key)
      prevOptValues.push(value)
    }
  }
  const initialSymbols = Object.getOwnPropertySymbols(rawOptions)
  for (let i = 0; i < initialSymbols.length; i++) {
    const sym = initialSymbols[i]!
    if (!propIsEnumerable.call(rawOptions, sym)) {
      continue
    }
    const value = unref((rawOptions as Record<PropertyKey, unknown>)[sym])
    if (value !== undefined) {
      initialOptions[sym] = value
    }
    prevOptKeys.push(sym)
    prevOptValues.push(value)
  }
  initialOptions.features = resolvedFeatures

  let coreTable: Table<TFeatures, TData>
  try {
    coreTable = constructTable(
      initialOptions as TableOptions<TFeatures, TData>,
    )
  } catch (err) {
    cleanupAllHooks()
    throw err
  } finally {
    cleanupTableHook()
  }

  const capturedGetColumn = getCapturedColumnFn()
  if (
    capturedGetColumn !== undefined &&
    coreTable.getColumn === capturedGetColumn
  ) {
    stockTracker.tableGetColumn = capturedGetColumn
  }
  bindTableStockTracker(coreTable, stockTracker)
  const table = coreTable as unknown as VueTable<TFeatures, TData>

  if (getCurrentScope()) {
    onScopeDispose(() => {
      cleanupAllHooks()
      reactivity.unmount?.()
    })
  }

  const initialAtoms = coreTable.options.atoms as
    | Record<string, unknown>
    | undefined
  let prevStateKeys: Array<string> = []
  let prevStateValues: Array<unknown> = []
  let prevHadState = false
  const initialStateOption = initialOptions.state as
    | Record<string, unknown>
    | undefined

  if (initialStateOption && typeof initialStateOption === 'object') {
    prevHadState = true
    for (const key in initialStateOption) {
      if (
        !hasOwn(initialStateOption, key) ||
        isShadowedByAtom(initialAtoms, key)
      ) {
        continue
      }
      prevStateKeys.push(key)
      prevStateValues.push(initialStateOption[key])
    }
  }

  let syncVersion = 0
  let pendingSyncOptions: Record<PropertyKey, unknown> | null = null
  let isCollectingInitialDeps = true
  const optionsAtom = (coreTable as unknown as { optionsStore?: object })
    .optionsStore
  const readLiveCoreOptions = (): Record<PropertyKey, unknown> | undefined => {
    if (optionsAtom && hasWritableAtomPeek(optionsAtom)) {
      return peekWritableAtom(optionsAtom) as
        | Record<PropertyKey, unknown>
        | undefined
    }
    const untrack = (
      coreTable as unknown as {
        _reactivity?: { untrack?: <T>(fn: () => T) => T }
      }
    )._reactivity?.untrack
    return untrack ? untrack(() => coreTable.options) : coreTable.options
  }
  let lastMergedCoreOptions: unknown = readLiveCoreOptions()

  try {
    watch(
      () => {
        const liveOptions = !isCollectingInitialDeps
          ? readLiveCoreOptions()
          : undefined
        const coreOptionsChangedExternally =
          liveOptions !== undefined && liveOptions !== lastMergedCoreOptions

        let optIdx = 0
        let optionsChanged = false
        let nextOptKeys: Array<PropertyKey> | undefined
        let nextOptValues: Array<unknown> | undefined

        for (const key in rawOptions) {
          if (!hasOwn(rawOptions, key) || isStaticTableOptionKey(key)) {
            continue
          }
          const value = unref(rawOptions[key])
          if (!isCollectingInitialDeps) {
            if (
              !optionsChanged &&
              (optIdx >= prevOptKeys.length ||
                prevOptKeys[optIdx] !== key ||
                !Object.is(prevOptValues[optIdx], value) ||
                (coreOptionsChangedExternally &&
                  value !== undefined &&
                  !Object.is(liveOptions[key], value)))
            ) {
              optionsChanged = true
              nextOptKeys = prevOptKeys.slice(0, optIdx)
              nextOptValues = prevOptValues.slice(0, optIdx)
            }
            if (optionsChanged && nextOptKeys && nextOptValues) {
              nextOptKeys.push(key)
              nextOptValues.push(value)
            }
          }
          optIdx++
        }
        const optSymbols = Object.getOwnPropertySymbols(rawOptions)
        for (let i = 0; i < optSymbols.length; i++) {
          const sym = optSymbols[i]!
          if (!propIsEnumerable.call(rawOptions, sym)) {
            continue
          }
          const value = unref((rawOptions as Record<PropertyKey, unknown>)[sym])
          if (!isCollectingInitialDeps) {
            if (
              !optionsChanged &&
              (optIdx >= prevOptKeys.length ||
                prevOptKeys[optIdx] !== sym ||
                !Object.is(prevOptValues[optIdx], value) ||
                (coreOptionsChangedExternally &&
                  value !== undefined &&
                  !Object.is(liveOptions[sym], value)))
            ) {
              optionsChanged = true
              nextOptKeys = prevOptKeys.slice(0, optIdx)
              nextOptValues = prevOptValues.slice(0, optIdx)
            }
            if (optionsChanged && nextOptKeys && nextOptValues) {
              nextOptKeys.push(sym)
              nextOptValues.push(value)
            }
          }
          optIdx++
        }
        if (
          !isCollectingInitialDeps &&
          !optionsChanged &&
          optIdx !== prevOptKeys.length
        ) {
          optionsChanged = true
          nextOptKeys = prevOptKeys.slice(0, optIdx)
          nextOptValues = prevOptValues.slice(0, optIdx)
        }

        const controlledState = unref(rawOptions.state) as
          | Record<string, unknown>
          | undefined
        const stateObj =
          controlledState && typeof controlledState === 'object'
            ? controlledState
            : undefined
        const liveState = coreOptionsChangedExternally
          ? (liveOptions['state'] as Record<string, unknown> | undefined)
          : undefined
        const liveStateObj =
          liveState && typeof liveState === 'object' ? liveState : undefined
        let stateIdx = 0
        let stateChanged = false
        let nextStateKeys: Array<string> | undefined
        let nextStateValues: Array<unknown> | undefined

        if (stateObj) {
          for (const key in stateObj) {
            if (
              !hasOwn(stateObj, key) ||
              isShadowedByAtom(initialAtoms, key)
            ) {
              continue
            }
            // Reading controlled state slices here subscribes to getters and
            // reactive properties inside `options.state` without triggering
            // `setOptions` when every slice reference is unchanged.
            const value = stateObj[key]
            if (!isCollectingInitialDeps) {
              if (
                !stateChanged &&
                (stateIdx >= prevStateKeys.length ||
                  prevStateKeys[stateIdx] !== key ||
                  !Object.is(prevStateValues[stateIdx], value) ||
                  (coreOptionsChangedExternally &&
                    (!liveStateObj ||
                      !hasOwn(liveStateObj, key) ||
                      !Object.is(liveStateObj[key], value))))
              ) {
                stateChanged = true
                nextStateKeys = prevStateKeys.slice(0, stateIdx)
                nextStateValues = prevStateValues.slice(0, stateIdx)
              }
              if (stateChanged && nextStateKeys && nextStateValues) {
                nextStateKeys.push(key)
                nextStateValues.push(value)
              }
            }
            stateIdx++
          }
        }
        if (
          !isCollectingInitialDeps &&
          !stateChanged &&
          (stateIdx !== prevStateKeys.length || (prevHadState && !stateObj))
        ) {
          stateChanged = true
          nextStateKeys = prevStateKeys.slice(0, stateIdx)
          nextStateValues = prevStateValues.slice(0, stateIdx)
        }
        if (
          !isCollectingInitialDeps &&
          !stateChanged &&
          coreOptionsChangedExternally &&
          liveStateObj &&
          (stateObj !== undefined || prevHadState)
        ) {
          for (const key in liveStateObj) {
            if (
              !hasOwn(liveStateObj, key) ||
              isShadowedByAtom(initialAtoms, key)
            ) {
              continue
            }
            if (!stateObj || !hasOwn(stateObj, key)) {
              stateChanged = true
              nextStateKeys = prevStateKeys.slice(0, stateIdx)
              nextStateValues = prevStateValues.slice(0, stateIdx)
              break
            }
          }
        }

        if (isCollectingInitialDeps || (!optionsChanged && !stateChanged)) {
          return syncVersion
        }

        const nextOptions: Record<PropertyKey, unknown> = {}
        if (optionsChanged && nextOptKeys && nextOptValues) {
          for (let i = 0; i < nextOptKeys.length; i++) {
            const val = nextOptValues[i]
            if (val !== undefined) {
              nextOptions[nextOptKeys[i]!] = val
            }
          }
          prevOptKeys = nextOptKeys
          prevOptValues = nextOptValues
        }

        if (stateChanged && nextStateKeys && nextStateValues) {
          nextOptions.state = stateObj ?? {}
          prevStateKeys = nextStateKeys
          prevStateValues = nextStateValues
          prevHadState = Boolean(stateObj)
        }

        pendingSyncOptions = nextOptions
        return ++syncVersion
      },
      () => {
        if (!pendingSyncOptions) {
          return
        }
        const nextOptions = pendingSyncOptions
        pendingSyncOptions = null
        coreTable.setOptions((prev) => flatMerge(prev, nextOptions))
        lastMergedCoreOptions = readLiveCoreOptions()
      },
    )
  } finally {
    isCollectingInitialDeps = false
  }

  table.Subscribe = (props: {
    children: (atoms: Table<TFeatures, TData>['atoms']) => VNode | Array<VNode>
  }) => {
    return props.children(table.atoms as Table<TFeatures, TData>['atoms'])
  }

  return table
}
