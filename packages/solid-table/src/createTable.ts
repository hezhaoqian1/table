import {
  constructColumn,
  constructTable,
  coreFeatures,
} from '@tanstack/table-core'
import {
  table_getDefaultColumnDef,
  table_syncExternalStateToBaseAtoms,
} from '@tanstack/table-core/static-functions'
import {
  $PROXY,
  createComputed,
  createMemo,
  getOwner,
  mergeProps,
  onCleanup,
  splitProps,
  untrack,
} from 'solid-js'
import { FlexRender } from './FlexRender'
import { solidReactivity } from './reactivity'
import {
  bindTableStockTracker,
  createTableStockTracker,
  registerStockDefaultsProbe,
} from './stockDefaultsProbe'
import type {
  StockDefaultsProbeResult,
  TableStockTracker,
} from './stockDefaultsProbe'
import type { JSX } from 'solid-js'
import type {
  RowData,
  Table,
  TableFeatures,
  TableOptions,
  TableState,
} from '@tanstack/table-core'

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

export type SolidTable<
  TFeatures extends TableFeatures,
  TData extends RowData,
> = Table<TFeatures, TData> & {
  /**
   * @deprecated Read table APIs or `table.atoms` directly inside JSX,
   * `createMemo`, or `createEffect`. Solid tracks those reads natively.
   * This compatibility wrapper only passes atoms to its child function;
   * it does not create a subscription or tracking scope.
   */
  Subscribe: (props: {
    children: (atoms: Table<TFeatures, TData>['atoms']) => JSX.Element
  }) => JSX.Element
  /**
   * Convenience FlexRender component attached to the table instance for
   * rendering headers, cells, or footers with custom markup. Mirrors the
   * `table.FlexRender` API exposed by `createTableHook`'s `createAppTable`.
   *
   * @example
   * <table.FlexRender header={header} />
   * <table.FlexRender cell={cell} />
   * <table.FlexRender footer={footer} />
   */
  FlexRender: typeof FlexRender
}

/**
 * Creates a Solid table instance backed by Solid-aware TanStack Store atoms.
 *
 * Table APIs and atom reads participate in Solid dependency tracking, so
 * computations that read a specific slice can update without invalidating
 * unrelated UI. Read table APIs or atoms inside JSX, `createMemo`, or
 * `createEffect` to track updates.
 *
 * @example
 * ```tsx
 * const table = createTable(
 *   {
 *     features,
 *     columns,
 *     data,
 *   },
 * )
 * ```
 */
export function createTable<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(tableOptions: TableOptions<TFeatures, TData>): SolidTable<TFeatures, TData> {
  const owner = getOwner()!
  const reactivity = solidReactivity(owner)
  registerStockDefaultsProbe(probeStockDefaults)
  const stockTracker = createTableStockTracker()
  const { cleanupTableHook, cleanupAllHooks, getCapturedColumnFn } =
    attachStockCaptureHooks(reactivity, stockTracker)

  const mergedOptions = mergeProps(tableOptions, {
    features: {
      coreReactivityFeature: reactivity,
      ...tableOptions.features,
    },
  }) as any

  const resolvedOptions = mergeProps(
    {
      mergeOptions: (
        defaultOptions: TableOptions<TFeatures, TData>,
        options: TableOptions<TFeatures, TData>,
      ) => {
        return mergeProps(defaultOptions, options)
      },
    },
    mergedOptions,
  ) as TableOptions<TFeatures, TData>

  let table: SolidTable<TFeatures, TData>
  try {
    table = constructTable(resolvedOptions) as unknown as SolidTable<
      TFeatures,
      TData
    >
  } catch (err) {
    cleanupAllHooks()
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

  // `constructTable` flattens options with `Object.assign`, turning reactive
  // getters into static mount-time snapshots. Install the reactive getters once
  // right after construction (omitting user-supplied keys from the mount
  // snapshot so getters returning `undefined` never fall back to stale initial
  // values) instead of re-wrapping `mergeProps` on every state update.
  // Memoize `options.state` only when the `state` property itself is reactive
  // (a `get state()` accessor or a reactive options proxy) so recreated plain
  // state objects with unchanged slice refs do not fan out to `table.atoms` or
  // `getStateSource` callers (e.g. `column.getSize()`). Static `state` objects
  // (including `createStore` proxies and objects with per-slice getters) stay
  // direct so imperative `table.setOptions((prev) => ({ ...prev, ... }))` never
  // detaches them.
  const hasReactiveStateGetter =
    $PROXY in mergedOptions ||
    Object.getOwnPropertyDescriptor(mergedOptions, 'state')?.get !== undefined

  const memoizedControlledState = hasReactiveStateGetter
    ? (() => {
        let prevReturned: Record<string, unknown> | undefined
        let prevKeyCount = 0

        return createMemo(() => {
          const rawState = (mergedOptions as Record<string, unknown>).state
          if (
            !rawState ||
            typeof rawState !== 'object' ||
            $PROXY in rawState
          ) {
            prevReturned = undefined
            prevKeyCount = 0
            return rawState
          }

          const rawRecord = rawState as Record<string, unknown>
          let changedSlices: Record<string, unknown> | undefined
          let nextCount = 0

          for (const key in rawRecord) {
            if (!hasOwn.call(rawRecord, key)) continue
            const val = rawRecord[key]
            nextCount++
            if (
              prevReturned === undefined ||
              !hasOwn.call(prevReturned, key) ||
              !Object.is(prevReturned[key], val)
            ) {
              if (changedSlices === undefined) {
                changedSlices = Object.create(null) as Record<string, unknown>
              }
              changedSlices[key] = val
            }
          }

          if (
            prevReturned !== undefined &&
            changedSlices === undefined &&
            nextCount === prevKeyCount
          ) {
            return prevReturned
          }

          // Build a plain snapshot without re-invoking getters on `rawRecord`.
          const nextSnapshot: Record<string, unknown> = {}
          for (const key in rawRecord) {
            if (!hasOwn.call(rawRecord, key)) continue
            const val =
              changedSlices !== undefined && hasOwn.call(changedSlices, key)
                ? changedSlices[key]
                : prevReturned !== undefined && hasOwn.call(prevReturned, key)
                  ? prevReturned[key]
                  : undefined
            if (key === '__proto__') {
              Object.defineProperty(nextSnapshot, key, {
                value: val,
                enumerable: true,
                writable: true,
                configurable: true,
              })
            } else {
              nextSnapshot[key] = val
            }
          }
          prevReturned = nextSnapshot
          prevKeyCount = nextCount
          return nextSnapshot
        })
      })()
    : undefined

  untrack(() => {
    const snapshot = table.options as Record<string, unknown>
    const featureDefaults: Record<string, unknown> = {}
    for (const key in snapshot) {
      if (hasOwn.call(snapshot, key) && !(key in mergedOptions)) {
        featureDefaults[key] = snapshot[key]
      }
    }
    const { features, atoms, initialState } = table.options
    const staticSetup: Record<string, unknown> = {
      features,
      atoms,
      initialState,
      mergeOptions: resolvedOptions.mergeOptions,
    }
    const mergedBase =
      memoizedControlledState !== undefined
        ? splitProps(mergedOptions as Record<string, unknown>, ['state'])[1]
        : mergedOptions
    if (memoizedControlledState !== undefined) {
      Object.defineProperty(staticSetup, 'state', {
        enumerable: true,
        configurable: true,
        get: memoizedControlledState,
      })
    } else if (!('state' in mergedOptions)) {
      staticSetup.state = undefined
    }
    ;(table as { options: TableOptions<TFeatures, TData> }).options =
      mergeProps(featureDefaults, mergedBase, staticSetup) as TableOptions<
        TFeatures,
        TData
      >
  })

  // Mirror controlled `options.state` slice values into `table.baseAtoms` so
  // releasing controlled ownership preserves the last controlled value without
  // rebuilding `table.options` or invalidating `optionsStore` / unrelated atoms.
  let initialized = false
  let prevStateSnapshot: Record<string, unknown> | undefined
  let prevKeyCount = 0

  createComputed(() => {
    const userState = table.options.state as
      | Record<string, unknown>
      | undefined

    if (!userState || typeof userState !== 'object') {
      initialized = true
      prevStateSnapshot = undefined
      prevKeyCount = 0
      return
    }

    if (!initialized) {
      const initialSnapshot = Object.create(null) as Record<string, unknown>
      let count = 0
      for (const key in userState) {
        if (!hasOwn.call(userState, key)) continue
        initialSnapshot[key] = userState[key]
        count++
      }
      initialized = true
      prevStateSnapshot = initialSnapshot
      prevKeyCount = count
      return
    }

    let changedSlices: Record<string, unknown> | undefined
    let nextCount = 0

    for (const key in userState) {
      if (!hasOwn.call(userState, key)) continue
      const val = userState[key]
      nextCount++
      if (
        prevStateSnapshot === undefined ||
        !hasOwn.call(prevStateSnapshot, key) ||
        !Object.is(prevStateSnapshot[key], val)
      ) {
        if (changedSlices === undefined) {
          changedSlices = Object.create(null) as Record<string, unknown>
        }
        changedSlices[key] = val
      }
    }

    if (changedSlices === undefined && nextCount === prevKeyCount) {
      return
    }

    const rebuilt = Object.create(null) as Record<string, unknown>
    for (const key in userState) {
      if (!hasOwn.call(userState, key)) continue
      rebuilt[key] =
        changedSlices !== undefined && hasOwn.call(changedSlices, key)
          ? changedSlices[key]
          : prevStateSnapshot !== undefined &&
              hasOwn.call(prevStateSnapshot, key)
            ? prevStateSnapshot[key]
            : undefined
    }
    prevStateSnapshot = rebuilt
    prevKeyCount = nextCount

    if (changedSlices !== undefined) {
      untrack(() => {
        table_syncExternalStateToBaseAtoms(
          table as unknown as Parameters<
            typeof table_syncExternalStateToBaseAtoms<TFeatures, TData>
          >[0],
          changedSlices as Partial<TableState<TFeatures>>,
        )
      })
    }
  })

  onCleanup(() => {
    cleanupAllHooks()
    reactivity.unmount?.()
  })

  table.Subscribe = (props: {
    children: (atoms: Table<TFeatures, TData>['atoms']) => JSX.Element
  }) => {
    return props.children(table.atoms as Table<TFeatures, TData>['atoms'])
  }

  table.FlexRender = FlexRender

  return table
}
