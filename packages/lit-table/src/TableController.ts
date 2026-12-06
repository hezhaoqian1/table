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
import {
  litReactivity,
  setLitReactivityControlledMode,
  shallowEqual,
} from './reactivity'
import { renderFlexRenderWithTracker } from './flexRenderDirect'
import {
  bindTableStockTracker,
  createTableStockTracker,
  registerStockDefaultsProbe,
} from './stockDefaultsProbe'

import { subscribe } from './subscribe-directive'
import type { LitTableReactivityBindings } from './reactivity'
import type { FlexRender, FlexRenderProps, LitRenderable } from './flexRender'
import type {
  StockDefaultsProbeResult,
  TableStockTracker,
} from './stockDefaultsProbe'
import type {
  CellData,
  RowData,
  Table,
  TableFeatures,
  TableOptions,
  TableState,
} from '@tanstack/table-core'
import type { ReactiveController, ReactiveControllerHost } from 'lit'

const hasOwn = Object.prototype.hasOwnProperty
const propIsEnumerable = Object.prototype.propertyIsEnumerable

function isStaticTableOptionKey(key: string): boolean {
  return (
    key === 'features' ||
    key === 'atoms' ||
    key === 'initialState' ||
    key === 'state'
  )
}

function isImperativeChangeCallbackKey(key: string): boolean {
  return key.length > 8 && key.startsWith('on') && key.endsWith('Change')
}

function isShadowedByAtom(
  atoms: Record<string, unknown> | undefined,
  key: string,
): boolean {
  return Boolean(atoms && hasOwn.call(atoms, key) && atoms[key] !== undefined)
}

function isStateRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object'
}

function hasOwnEnumerableSymbols(obj: object): boolean {
  const syms = Object.getOwnPropertySymbols(obj)
  for (let i = 0; i < syms.length; i++) {
    if (propIsEnumerable.call(obj, syms[i]!)) {
      return true
    }
  }
  return false
}

function getDefaultFeatureOption<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table<TFeatures, TData>, key: string): unknown {
  const features = (
    table as unknown as {
      _features?: Record<
        string,
        {
          getDefaultTableOptions?: (
            table: Table<TFeatures, TData>,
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

function cloneReturnedTable<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TSelected,
>(
  coreTable: Table<TFeatures, TData>,
  subscribeFn: typeof subscribe,
  flexRenderFn: typeof FlexRender,
  selectedState: TSelected,
): LitTable<TFeatures, TData, TSelected> {
  const cloned = {
    ...coreTable,
    subscribe: subscribeFn,
    FlexRender: flexRenderFn,
    state: selectedState,
  }
  return cloned as unknown as LitTable<TFeatures, TData, TSelected>
}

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
      if (hasAllStockCoreFeatures(t._features)) {
        if (typeof proto.getContext === 'function') {
          tracker.cellGetContext = proto.getContext
        }
        if (typeof proto.renderValue === 'function') {
          tracker.cellRenderValue = proto.renderValue
        }
        if (typeof proto.getValue === 'function') {
          tracker.cellGetValue = proto.getValue
        }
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

/**
 * The extended table type returned by the Lit adapter.
 * Includes a `Subscribe` method for fine-grained state subscriptions
 * and a `state` property with the selected state.
 */
export type LitTable<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TSelected = TableState<TFeatures>,
> = Omit<Table<TFeatures, TData>, 'store'> & {
  /**
   * @deprecated Prefer `table.state` for render reads,
   * `table.atoms.<slice>.get()` for slice snapshots, or `table.subscribe` for
   * explicit subscriptions. `table.store.state` is a current-value snapshot and
   * is easy to misuse in render code.
   */
  readonly store: Table<TFeatures, TData>['store']
  /**
   * Subscribes to the table's underlying state store within a Lit template.
   * Re-renders only the targeted template slice when the observed state changes.
   *
   * @example
   * ```ts
   * // 1. Subscribe to a specific state slice (re-renders ONLY when rowSelection changes)
   * html`
   * <div>
   * ${table.subscribe(
   * table.store,
   * (state) => state.rowSelection,
   * (rowSelection) => html`<span>Selected: ${JSON.stringify(rowSelection)}</span>`
   * )}
   * </div>
   * `
   *
   * // 2. Subscribe to the full state (re-renders on any state mutation)
   * html`
   * <div>
   * ${table.subscribe(
   * table.store,
   * (state) => html`<span>Total rows: ${state.rowModel.rows.length}</span>`
   * )}
   * </div>
   * `
   * ```
   */
  subscribe: typeof subscribe
  /**
   * The selected state of the table. This state may not match the structure of
   * the full table state because it is selected by the selector function that
   * you pass as the 2nd argument to `controller.table()`.
   *
   * @example
   * ```ts
   * const table = this.tableController.table(options, (state) => ({
   *   globalFilter: state.globalFilter,
   * }))
   *
   * console.log(table.state.globalFilter)
   * ```
   */
  readonly state: Readonly<TSelected>
  /**
   * Convenience FlexRender function attached to the table instance.
   * Renders cell, header, or footer content from column definitions.
   *
   * @example
   * ```ts
   * ${table.FlexRender({ header })}
   * ${table.FlexRender({ cell })}
   * ${table.FlexRender({ footer: header })}
   * ```
   */
  FlexRender: typeof FlexRender
}

/**
 * A Lit ReactiveController for TanStack Table integration.
 *
 * Uses `constructReactivityFeature` from table-core to properly integrate
 * with the TanStack Store reactivity system, matching the pattern used by
 * all other framework adapters (React, Vue, Solid, Svelte, Angular).
 *
 * @example
 * ```ts
 * @customElement('my-table')
 * class MyTable extends LitElement {
 *   private tableController = new TableController<typeof features, Person>(this)
 *
 *   protected render() {
 *     const table = this.tableController.table(
 *       {
 *         features,
 *         columns,
 *         data,
 *       },
 *       (state) => ({ sorting: state.sorting }),
 *     )
 *     // use table in your template...
 *   }
 * }
 * ```
 */
export class TableController<
  TFeatures extends TableFeatures,
  TData extends RowData,
> implements ReactiveController {
  host: ReactiveControllerHost

  private _table: Table<TFeatures, TData> | null = null
  private _reactivity?: LitTableReactivityBindings
  private _rootSource?: {
    get: () => TableState<TFeatures>
    markCommitted: (snapshot: TableState<TFeatures>) => void
    subscribe: (listener: (value: TableState<TFeatures>) => void) => {
      unsubscribe: () => void
    }
  }
  private _storeSubscription?: { unsubscribe: () => void }
  private _capturedState?: Partial<TableState<TFeatures>>
  private _capturedSnapshot?: TableState<TFeatures>
  private _hasSelector = false
  private _latestSelector?: (state: TableState<TFeatures>) => unknown
  private _lastSelected: unknown
  private _boundFlexRender?: typeof FlexRender

  private _initialAtoms?: Record<string, unknown>
  private _prevOptKeys: Array<string> = []
  private _prevOptValues: Array<unknown> = []
  private _prevStateKeys: Array<string> = []
  private _prevStateValues: Array<unknown> = []
  private _prevHadState = false
  private _prevOptionsHadSymbols = false
  private _hadControlledState = false
  private _pendingPublish = false
  private _renderedInPass = false

  private _latestCallbacks: Record<
    string,
    ((...args: Array<unknown>) => unknown) | undefined
  > = Object.create(null) as Record<
    string,
    ((...args: Array<unknown>) => unknown) | undefined
  >
  private _trampolines: Record<
    string,
    ((...args: Array<unknown>) => unknown) | undefined
  > = Object.create(null) as Record<
    string,
    ((...args: Array<unknown>) => unknown) | undefined
  >

  private _returnedTable?: LitTable<TFeatures, TData, unknown>
  private _returnedTableOptions?: TableOptions<TFeatures, TData>
  private _lastMergedCoreOptions?: TableOptions<TFeatures, TData>
  private _lastReturnedSnapshot?: TableState<TFeatures>
  private _lastReturnedSelected: unknown
  private _hasReturnedTable = false

  constructor(host: ReactiveControllerHost) {
    ;(this.host = host).addController(this)
  }

  private _getOrCreateTrampoline(
    key: string,
    fn: (...args: Array<unknown>) => unknown,
  ): (...args: Array<unknown>) => unknown {
    this._latestCallbacks[key] = fn
    let trampoline = this._trampolines[key]
    if (!trampoline) {
      trampoline = (...args: Array<unknown>) =>
        this._latestCallbacks[key]?.(...args)
      this._trampolines[key] = trampoline
    }
    return trampoline
  }

  private _restoreOmittedTrampolines(
    coreTable: Table<TFeatures, TData>,
    prevOptKeys: Array<string>,
    rawOptions: Record<PropertyKey, unknown>,
    prevRecord: Record<string, unknown>,
    merged: Record<string, unknown>,
  ): void {
    for (let i = 0; i < prevOptKeys.length; i++) {
      const oldKey = prevOptKeys[i]!
      if (
        isImperativeChangeCallbackKey(oldKey) &&
        !hasOwn.call(rawOptions, oldKey)
      ) {
        this._latestCallbacks[oldKey] = undefined
        if (
          this._trampolines[oldKey] !== undefined &&
          prevRecord[oldKey] === this._trampolines[oldKey]
        ) {
          merged[oldKey] = getDefaultFeatureOption(coreTable, oldKey)
        }
      }
    }
  }

  /**
   * Returns the Lit-backed table instance for the current render pass.
   *
   * The first call constructs the table with Lit reactivity bindings and
   * subscribes the host to table state/options changes. Later calls merge new
   * options into the same table instance and expose selected state through
   * `table.state`.
   *
   * @example
   * ```ts
   * const table = this.tableController.table(
   *   { features, columns, data },
   *   (state) => ({ sorting: state.sorting }),
   * )
   * ```
   */
  public table<TSelected = TableState<TFeatures>>(
    tableOptions: TableOptions<TFeatures, TData>,
    selector?: (state: TableState<TFeatures>) => TSelected,
  ): LitTable<TFeatures, TData, TSelected> {
    const rawOptions = tableOptions as unknown as Record<PropertyKey, unknown>

    if (!this._table) {
      registerStockDefaultsProbe(probeStockDefaults)
      const reactivity = litReactivity()
      const stockTracker = createTableStockTracker()
      const { cleanupTableHook, cleanupAllHooks, getCapturedColumnFn } =
        attachStockCaptureHooks(reactivity, stockTracker)

      const hasSymbols = hasOwnEnumerableSymbols(tableOptions)
      const hasCustomMerge = rawOptions['mergeOptions'] !== undefined
      const initialOptions: Record<PropertyKey, unknown> = {}
      const prevOptKeys: Array<string> = []
      const prevOptValues: Array<unknown> = []

      for (const key in rawOptions) {
        if (!hasOwn.call(rawOptions, key) || key === 'features') {
          continue
        }
        const value = rawOptions[key]
        if (!isStaticTableOptionKey(key)) {
          prevOptKeys.push(key)
          prevOptValues.push(value)
          if (
            !hasCustomMerge &&
            !hasSymbols &&
            isImperativeChangeCallbackKey(key) &&
            typeof value === 'function'
          ) {
            initialOptions[key] = this._getOrCreateTrampoline(
              key,
              value as (...args: Array<unknown>) => unknown,
            )
            continue
          }
        }
        initialOptions[key] = value
      }

      if (hasSymbols) {
        const syms = Object.getOwnPropertySymbols(rawOptions)
        for (let i = 0; i < syms.length; i++) {
          const sym = syms[i]!
          if (!propIsEnumerable.call(rawOptions, sym)) {
            continue
          }
          initialOptions[sym] = rawOptions[sym]
        }
      }

      initialOptions['features'] = {
        coreReactivityFeature: reactivity,
        ...tableOptions.features,
      }

      try {
        this._table = constructTable(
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
        this._table.getColumn === capturedGetColumn
      ) {
        stockTracker.tableGetColumn = capturedGetColumn
      }
      bindTableStockTracker(this._table, stockTracker)

      const coreTable = this._table
      this._boundFlexRender = function BoundFlexRender<
        TF extends TableFeatures,
        TD extends RowData,
        TV extends CellData = CellData,
      >(props: FlexRenderProps<TF, TD, TV>): LitRenderable {
        return renderFlexRenderWithTracker(props, coreTable, stockTracker)
      } as typeof FlexRender

      this._reactivity = reactivity
      this._initialAtoms = this._table.options.atoms as
        | Record<string, unknown>
        | undefined
      this._prevOptKeys = prevOptKeys
      this._prevOptValues = prevOptValues
      this._prevOptionsHadSymbols = hasSymbols

      const initialStateOpt = initialOptions['state']
      const prevStateKeys: Array<string> = []
      const prevStateValues: Array<unknown> = []
      if (isStateRecord(initialStateOpt)) {
        this._prevHadState = true
        for (const key in initialStateOpt) {
          if (
            !hasOwn.call(initialStateOpt, key) ||
            isShadowedByAtom(this._initialAtoms, key)
          ) {
            continue
          }
          prevStateKeys.push(key)
          prevStateValues.push(initialStateOpt[key])
        }
      } else {
        this._prevHadState = false
      }
      this._prevStateKeys = prevStateKeys
      this._prevStateValues = prevStateValues

      const hasControlledState = prevStateKeys.length > 0
      this._hadControlledState = hasControlledState
      this._pendingPublish = hasControlledState
      this._lastMergedCoreOptions = this._table.options
      setLitReactivityControlledMode(reactivity, hasControlledState)

      this._rootSource = createRenderPhaseSource<TableState<TFeatures>>(
        this._table.store,
        shallowEqual,
      )

      // Set up subscriptions immediately when table is created
      this._setupSubscriptions()
    } else {
      const hasSymbols = hasOwnEnumerableSymbols(tableOptions)
      const hasCustomMerge =
        rawOptions['mergeOptions'] !== undefined ||
        this._table.options.mergeOptions !== undefined

      if (hasSymbols || this._prevOptionsHadSymbols || hasCustomMerge) {
        // Materialize all own enumerable string + symbol options and state
        // slices in a single pass so getters are evaluated at most once.
        const materialized: Record<PropertyKey, unknown> = {}
        const nextOptKeys: Array<string> = []
        const nextOptValues: Array<unknown> = []
        for (const key in rawOptions) {
          if (!hasOwn.call(rawOptions, key)) {
            continue
          }
          const value = rawOptions[key]
          materialized[key] = value
          if (!isStaticTableOptionKey(key)) {
            nextOptKeys.push(key)
            nextOptValues.push(value)
            if (isImperativeChangeCallbackKey(key)) {
              if (typeof value !== 'function') {
                this._latestCallbacks[key] = undefined
              } else if (this._trampolines[key] !== undefined) {
                this._latestCallbacks[key] = value as (
                  ...args: Array<unknown>
                ) => unknown
              }
            }
          }
        }
        if (hasSymbols) {
          const syms = Object.getOwnPropertySymbols(rawOptions)
          for (let i = 0; i < syms.length; i++) {
            const sym = syms[i]!
            if (!propIsEnumerable.call(rawOptions, sym)) {
              continue
            }
            materialized[sym] = rawOptions[sym]
          }
        }

        const hasStateProp = hasOwn.call(materialized, 'state')
        const rawState = hasStateProp ? materialized['state'] : undefined
        const stateObj = isStateRecord(rawState) ? rawState : undefined
        const nextStateKeys: Array<string> = []
        const nextStateValues: Array<unknown> = []
        if (stateObj) {
          for (const key in stateObj) {
            if (
              !hasOwn.call(stateObj, key) ||
              isShadowedByAtom(this._initialAtoms, key)
            ) {
              continue
            }
            nextStateKeys.push(key)
            nextStateValues.push(stateObj[key])
          }
        }

        const hasControlledNow = nextStateKeys.length > 0
        const needsControlledPublish =
          hasControlledNow ||
          this._hadControlledState ||
          this._prevHadState ||
          hasStateProp
        setLitReactivityControlledMode(
          this._reactivity!,
          needsControlledPublish,
        )

        const coreTable = this._table
        const prevOptKeys = this._prevOptKeys
        const prevHadState = this._prevHadState
        table_setOptions(
          coreTable,
          (prev) => {
            const prevRecord = prev as Record<string, unknown>
            const merged = {
              ...prev,
              ...materialized,
            } as Record<string, unknown>
            if (prevHadState && !hasStateProp) {
              merged['state'] = undefined
            }
            this._restoreOmittedTrampolines(
              coreTable,
              prevOptKeys,
              materialized,
              prevRecord,
              merged,
            )
            return merged as TableOptions<TFeatures, TData>
          },
          { syncExternalState: false },
        )

        this._lastMergedCoreOptions = coreTable.options
        this._prevOptKeys = nextOptKeys
        this._prevOptValues = nextOptValues
        this._prevStateKeys = nextStateKeys
        this._prevStateValues = nextStateValues
        this._prevHadState = Boolean(stateObj)
        this._prevOptionsHadSymbols = hasSymbols
        this._hadControlledState = hasControlledNow
        if (needsControlledPublish) {
          this._pendingPublish = true
        }
      } else {
        const coreOptionsChangedExternally =
          this._table.options !== this._lastMergedCoreOptions
        const prevOptKeys = this._prevOptKeys
        const prevOptValues = this._prevOptValues
        const liveOptions = this._table.options as Record<string, unknown>
        let optIdx = 0
        let optionsChanged = coreOptionsChangedExternally
        let nextOptKeys: Array<string> | undefined = optionsChanged
          ? []
          : undefined
        let nextOptValues: Array<unknown> | undefined = optionsChanged
          ? []
          : undefined

        for (const key in rawOptions) {
          if (!hasOwn.call(rawOptions, key) || isStaticTableOptionKey(key)) {
            continue
          }
          const value = rawOptions[key]
          if (!optionsChanged) {
            if (optIdx < prevOptKeys.length && prevOptKeys[optIdx] === key) {
              const prevValue = prevOptValues[optIdx]
              if (!Object.is(prevValue, value)) {
                if (
                  isImperativeChangeCallbackKey(key) &&
                  typeof prevValue === 'function' &&
                  typeof value === 'function' &&
                  this._trampolines[key] !== undefined &&
                  liveOptions[key] === this._trampolines[key]
                ) {
                  prevOptValues[optIdx] = value
                  this._latestCallbacks[key] = value as (
                    ...args: Array<unknown>
                  ) => unknown
                } else {
                  optionsChanged = true
                  nextOptKeys = prevOptKeys.slice(0, optIdx)
                  nextOptValues = prevOptValues.slice(0, optIdx)
                }
              }
            } else {
              optionsChanged = true
              nextOptKeys = prevOptKeys.slice(0, optIdx)
              nextOptValues = prevOptValues.slice(0, optIdx)
            }
          }
          if (optionsChanged && nextOptKeys && nextOptValues) {
            nextOptKeys.push(key)
            nextOptValues.push(value)
          }
          optIdx++
        }

        if (!optionsChanged && optIdx !== prevOptKeys.length) {
          optionsChanged = true
          nextOptKeys = prevOptKeys.slice(0, optIdx)
          nextOptValues = prevOptValues.slice(0, optIdx)
        }

        const hasStateProp = hasOwn.call(rawOptions, 'state')
        const rawState = hasStateProp ? rawOptions['state'] : undefined
        const stateObj = isStateRecord(rawState) ? rawState : undefined
        const prevStateKeys = this._prevStateKeys
        const prevStateValues = this._prevStateValues
        let stateIdx = 0
        let stateChanged =
          coreOptionsChangedExternally && (hasStateProp || this._prevHadState)
        let nextStateKeys: Array<string> | undefined = stateChanged
          ? []
          : undefined
        let nextStateValues: Array<unknown> | undefined = stateChanged
          ? []
          : undefined

        if (stateObj) {
          for (const key in stateObj) {
            if (
              !hasOwn.call(stateObj, key) ||
              isShadowedByAtom(this._initialAtoms, key)
            ) {
              continue
            }
            const value = stateObj[key]
            if (
              !stateChanged &&
              (stateIdx >= prevStateKeys.length ||
                prevStateKeys[stateIdx] !== key ||
                !Object.is(prevStateValues[stateIdx], value))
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
          if (!stateChanged && stateIdx !== prevStateKeys.length) {
            stateChanged = true
            nextStateKeys = prevStateKeys.slice(0, stateIdx)
            nextStateValues = prevStateValues.slice(0, stateIdx)
          }
          if (!stateChanged && !this._prevHadState) {
            stateChanged = true
            nextStateKeys = []
            nextStateValues = []
          }
        } else if (
          this._prevHadState ||
          (hasStateProp && this._table.options.state !== rawState)
        ) {
          stateChanged = true
          nextStateKeys = []
          nextStateValues = []
        }

        if (optionsChanged || stateChanged) {
          const finalOptKeys = optionsChanged ? nextOptKeys! : prevOptKeys
          const finalOptValues = optionsChanged ? nextOptValues! : prevOptValues
          const finalStateKeys = stateChanged ? nextStateKeys! : prevStateKeys
          const finalStateValues = stateChanged
            ? nextStateValues!
            : prevStateValues
          const hasControlledNow = finalStateKeys.length > 0
          const needsControlledPublish =
            stateChanged ||
            (coreOptionsChangedExternally &&
              (hasControlledNow || this._hadControlledState))

          if (needsControlledPublish) {
            setLitReactivityControlledMode(this._reactivity!, true)
            this._pendingPublish = true
          }

          const patch: Record<string, unknown> = {}
          for (let i = 0; i < finalOptKeys.length; i++) {
            const key = finalOptKeys[i]!
            const value = finalOptValues[i]
            if (isImperativeChangeCallbackKey(key)) {
              if (typeof value === 'function') {
                patch[key] = this._getOrCreateTrampoline(
                  key,
                  value as (...args: Array<unknown>) => unknown,
                )
              } else {
                this._latestCallbacks[key] = undefined
                patch[key] = value
              }
            } else {
              patch[key] = value
            }
          }
          if (hasStateProp || this._prevHadState || stateChanged) {
            patch['state'] = rawState
          }

          const coreTable = this._table
          table_setOptions(
            coreTable,
            (prev) => {
              const prevRecord = prev as Record<string, unknown>
              const merged = {
                ...prev,
                ...patch,
              } as Record<string, unknown>
              if (optionsChanged) {
                this._restoreOmittedTrampolines(
                  coreTable,
                  prevOptKeys,
                  rawOptions,
                  prevRecord,
                  merged,
                )
              }
              return merged as TableOptions<TFeatures, TData>
            },
            { syncExternalState: false },
          )

          this._lastMergedCoreOptions = coreTable.options
          this._prevOptKeys = finalOptKeys
          this._prevOptValues = finalOptValues
          this._prevStateKeys = finalStateKeys
          this._prevStateValues = finalStateValues
          this._prevHadState = Boolean(stateObj)
          this._hadControlledState = hasControlledNow
        }
      }
    }

    this._capturedState = this._table.options.state
    const renderSnapshot = this._rootSource!.get()
    this._capturedSnapshot = renderSnapshot

    // Record the latest selector each render pass and re-baseline what the
    // store-subscription gate compares against, so renders triggered by
    // anything else (e.g. a @state change) reset the gate too. The gate lets
    // a selector like `() => ({})` opt the host out of state-driven updates
    // entirely, pushing granular reactivity into `table.subscribe` islands.
    this._hasSelector = selector !== undefined
    this._latestSelector = selector as
      | ((state: TableState<TFeatures>) => unknown)
      | undefined
    const selected = (
      selector ? selector(renderSnapshot) : renderSnapshot
    ) as TSelected

    const sameSelection =
      this._hasReturnedTable &&
      (Object.is(this._lastReturnedSelected, selected) ||
        (selector !== undefined &&
          shallowEqual(this._lastReturnedSelected, selected)))

    this._lastSelected = selected
    this._renderedInPass = true

    if (
      !this._hasReturnedTable ||
      this._returnedTableOptions !== this._table.options ||
      !Object.is(this._lastReturnedSnapshot, renderSnapshot) ||
      !sameSelection
    ) {
      this._returnedTable = cloneReturnedTable(
        this._table,
        subscribe,
        this._boundFlexRender!,
        selected,
      )
      this._returnedTableOptions = this._table.options
      this._lastReturnedSnapshot = renderSnapshot
      this._lastReturnedSelected = selected
      this._hasReturnedTable = true
    }

    return this._returnedTable as unknown as LitTable<
      TFeatures,
      TData,
      TSelected
    >
  }

  private _setupSubscriptions() {
    if (this._table && !this._storeSubscription) {
      this._storeSubscription = this._rootSource!.subscribe((state) => {
        // With a selector, only update the host when the selected state
        // actually changes (shallow compare). No selector keeps the previous
        // behavior of updating on every state change.
        if (this._hasSelector) {
          const nextSelected = this._latestSelector!(state)
          if (shallowEqual(this._lastSelected, nextSelected)) {
            return
          }
          this._lastSelected = nextSelected
        }
        this.host.requestUpdate()
      })
    }
  }

  hostConnected() {
    this._setupSubscriptions()
    if (this._table) {
      this.host.requestUpdate()
    }
  }

  hostUpdated() {
    if (!this._table || !this._renderedInPass) {
      return
    }
    this._renderedInPass = false
    if (this._capturedSnapshot !== undefined) {
      this._rootSource!.markCommitted(this._capturedSnapshot)
    }
    if (this._pendingPublish) {
      this._pendingPublish = false
      table_publishExternalState(
        this._table,
        this._capturedState ?? null,
        shallowEqual,
      )
      setLitReactivityControlledMode(this._reactivity!, false)
    }
  }

  hostDisconnected() {
    this._storeSubscription?.unsubscribe()
    this._storeSubscription = undefined
  }
}
