import { getCurrentScope, onScopeDispose, unref, watch } from 'vue'
import {
  constructColumn,
  constructTable,
  coreFeatures,
} from '@tanstack/table-core'
import { table_getDefaultColumnDef } from '@tanstack/table-core/static-functions'
import { flatMerge, mergeProxy } from './merge-proxy'
import { vueReactivity } from './reactivity'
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

function getOptionsWithReactiveValues<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(options: TableOptionsWithReactiveData<TFeatures, TData>) {
  const resolvedOptions: Record<string, unknown> = {}

  for (const key of Object.keys(options)) {
    resolvedOptions[key] = unref(
      options[key as keyof TableOptionsWithReactiveData<TFeatures, TData>],
    )
  }

  return mergeProxy(options, resolvedOptions)
}

function getReactiveOptionDeps<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(options: TableOptionsWithReactiveData<TFeatures, TData>) {
  return Object.keys(options).map((key) =>
    unref(options[key as keyof TableOptionsWithReactiveData<TFeatures, TData>]),
  )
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
  const syncTableOptions = (
    table: Table<TFeatures, TData>,
    options: TableOptionsWithReactiveData<TFeatures, TData>,
  ) => {
    table.setOptions((prev) =>
      flatMerge(prev, getOptionsWithReactiveValues(options)),
    )
  }

  const reactivity = vueReactivity()
  registerStockDefaultsProbe(probeStockDefaults)
  const stockTracker = createTableStockTracker()
  const { cleanupTableHook, cleanupAllHooks, getCapturedColumnFn } =
    attachStockCaptureHooks(reactivity, stockTracker)

  const mergedOptions = mergeProxy(tableOptions, {
    features: {
      coreReactivityFeature: reactivity,
      ...unref(tableOptions.features),
    },
  }) as TableOptionsWithReactiveData<TFeatures, TData>

  const resolvedOptions = mergeProxy(
    getOptionsWithReactiveValues(mergedOptions),
    {
      // Remove state and onStateChange - store handles it internally
      mergeOptions: (
        defaultOptions: TableOptions<TFeatures, TData>,
        newOptions: Partial<TableOptions<TFeatures, TData>>,
      ) => {
        return flatMerge(defaultOptions, newOptions)
      },
    },
  ) as TableOptions<TFeatures, TData>

  let coreTable: Table<TFeatures, TData>
  try {
    coreTable = constructTable(resolvedOptions)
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

  watch(
    () => getReactiveOptionDeps(mergedOptions),
    () => {
      syncTableOptions(coreTable, mergedOptions)
    },
    { immediate: true },
  )

  watch(
    () => {
      const controlledState = unref(tableOptions.state) as
        Record<string, unknown> | undefined
      const controlledAtoms = unref(tableOptions.atoms) as
        Record<string, unknown> | undefined

      if (!controlledState) {
        return []
      }

      const controlledValues: Array<unknown> = []

      for (const key of Object.keys(table.initialState)) {
        if (!(key in controlledState) || controlledAtoms?.[key] !== undefined) {
          continue
        }

        // Reading only controlled state slices here lets Vue subscribe to
        // getters/computed values that are passed through `options.state`.
        controlledValues.push(controlledState[key])
      }

      return controlledValues
    },
    (controlledValues) => {
      if (controlledValues.length > 0) {
        syncTableOptions(coreTable, mergedOptions)
      }
    },
    { immediate: true },
  )

  table.Subscribe = (props: {
    children: (atoms: Table<TFeatures, TData>['atoms']) => VNode | Array<VNode>
  }) => {
    return props.children(table.atoms as Table<TFeatures, TData>['atoms'])
  }

  return table
}
