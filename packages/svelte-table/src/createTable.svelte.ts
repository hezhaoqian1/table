import {
  constructColumn,
  constructTable,
  coreFeatures,
} from '@tanstack/table-core'
import { table_getDefaultColumnDef } from '@tanstack/table-core/static-functions'
import { onDestroy, untrack } from 'svelte'
import { flatMerge } from './merge-objects'
import { svelteReactivity } from './reactivity.svelte'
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

/**
 * A Svelte-aware TanStack Table instance.
 *
 * Table APIs and `table.atoms.<slice>.get()` reads participate in Svelte
 * dependency tracking when used in templates, `$derived`, or `$effect`.
 */
export type SvelteTable<
  TFeatures extends TableFeatures,
  TData extends RowData,
> = Table<TFeatures, TData>

/**
 * Creates a Svelte 5 table instance backed by rune-aware TanStack Store atoms.
 *
 * Read a specific state slice with `table.atoms.<slice>.get()` and read the
 * complete state with `table.store.get()`. Those reads participate in Svelte
 * dependency tracking when they run in a template, `$derived`, or `$effect`.
 * The adapter syncs options in `$effect.pre`, so reactive option getters and
 * external `$state` values are applied before DOM updates read table APIs such
 * as `getRowModel()`.
 *
 * @example
 * ```svelte
 * <script lang="ts">
 *   const table = createTable({
 *     features,
 *     columns,
 *     get data() {
 *       return data
 *     },
 *   })
 *
 *   const pagination = $derived(table.atoms.pagination.get())
 *   const stateJson = $derived(JSON.stringify(table.store.get(), null, 2))
 * </script>
 *
 * <span>Page {pagination.pageIndex + 1}</span>
 * <pre>{stateJson}</pre>
 * ```
 */
export function createTable<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(tableOptions: TableOptions<TFeatures, TData>): SvelteTable<TFeatures, TData> {
  const reactivity = svelteReactivity()
  registerStockDefaultsProbe(probeStockDefaults)
  const stockTracker = createTableStockTracker()
  const { cleanupTableHook, cleanupAllHooks, getCapturedColumnFn } =
    attachStockCaptureHooks(reactivity, stockTracker)
  const rawOptions = tableOptions as Record<string, unknown>
  const resolvedFeatures = {
    coreReactivityFeature: reactivity,
    ...tableOptions.features,
  }

  let prevOptKeys: Array<PropertyKey> = []
  let prevOptValues: Array<unknown> = []
  const initialOptions: Record<PropertyKey, unknown> = {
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
    const value = rawOptions[key]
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
    const value = (rawOptions as Record<PropertyKey, unknown>)[sym]
    if (value !== undefined) {
      initialOptions[sym] = value
    }
    prevOptKeys.push(sym)
    prevOptValues.push(value)
  }
  initialOptions.features = resolvedFeatures

  let table: Table<TFeatures, TData>
  try {
    table = constructTable(initialOptions as TableOptions<TFeatures, TData>)
  } catch (err) {
    cleanupAllHooks()
    reactivity.unmount?.()
    throw err
  } finally {
    cleanupTableHook()
  }

  const capturedGetColumn = getCapturedColumnFn()
  if (
    capturedGetColumn !== undefined &&
    table.getColumn === capturedGetColumn
  ) {
    stockTracker.tableGetColumn = capturedGetColumn
  }
  bindTableStockTracker(table, stockTracker)

  const initialAtoms = table.options.atoms as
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

  // Register teardown for both client components and SSR (`onDestroy` is the
  // only lifecycle hook executed by `svelte/server`), falling back to
  // `$effect.pre` when invoked inside a standalone `$effect.root` so teardown
  // is registered synchronously before any immediate disposal.
  try {
    onDestroy(() => {
      cleanupAllHooks()
      reactivity.unmount?.()
    })
  } catch {
    $effect.pre(() => {
      return () => {
        cleanupAllHooks()
        reactivity.unmount?.()
      }
    })
  }

  // Sync options reactively in `$effect.pre` so table internals see updated
  // options before DOM updates read table APIs such as `getRowModel()`.
  // Reactive getters and controlled state slices are read outside `untrack` to
  // register dependencies, while `table.setOptions` is skipped whenever every
  // non-static option and controlled slice reference is unchanged.
  let lastMergedCoreOptions: unknown = untrack(() => table.options)

  $effect.pre(() => {
    const liveOptions = untrack(() => table.options) as Record<
      PropertyKey,
      unknown
    >
    const coreOptionsChangedExternally = liveOptions !== lastMergedCoreOptions

    let optIdx = 0
    let optionsChanged = false
    let nextOptKeys: Array<PropertyKey> | undefined
    let nextOptValues: Array<unknown> | undefined

    for (const key in rawOptions) {
      if (!hasOwn(rawOptions, key) || isStaticTableOptionKey(key)) {
        continue
      }
      const value = rawOptions[key]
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
      optIdx++
    }
    const optSymbols = Object.getOwnPropertySymbols(rawOptions)
    for (let i = 0; i < optSymbols.length; i++) {
      const sym = optSymbols[i]!
      if (!propIsEnumerable.call(rawOptions, sym)) {
        continue
      }
      const value = (rawOptions as Record<PropertyKey, unknown>)[sym]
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
      optIdx++
    }
    if (!optionsChanged && optIdx !== prevOptKeys.length) {
      optionsChanged = true
      nextOptKeys = prevOptKeys.slice(0, optIdx)
      nextOptValues = prevOptValues.slice(0, optIdx)
    }

    const controlledState = rawOptions.state as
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
        if (!hasOwn(stateObj, key) || isShadowedByAtom(initialAtoms, key)) {
          continue
        }
        const value = stateObj[key]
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
        stateIdx++
      }
    }
    if (
      !stateChanged &&
      (stateIdx !== prevStateKeys.length || (prevHadState && !stateObj))
    ) {
      stateChanged = true
      nextStateKeys = prevStateKeys.slice(0, stateIdx)
      nextStateValues = prevStateValues.slice(0, stateIdx)
    }
    if (
      !stateChanged &&
      coreOptionsChangedExternally &&
      liveStateObj &&
      (stateObj !== undefined || prevHadState)
    ) {
      for (const key in liveStateObj) {
        if (!hasOwn(liveStateObj, key) || isShadowedByAtom(initialAtoms, key)) {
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

    if (!optionsChanged && !stateChanged) {
      return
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

    untrack(() => {
      table.setOptions((prev) => flatMerge(prev, nextOptions))
      lastMergedCoreOptions = table.options
    })
  })

  return table
}
