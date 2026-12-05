import { constructTable } from '@tanstack/table-core'
import { onDestroy, untrack } from 'svelte'
import { flatMerge } from './merge-objects'
import { svelteReactivity } from './reactivity.svelte'
import type {
  RowData,
  Table,
  TableFeatures,
  TableOptions,
} from '@tanstack/table-core'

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
  const rawOptions = tableOptions as Record<string, unknown>
  const resolvedFeatures = {
    coreReactivityFeature: reactivity,
    ...tableOptions.features,
  }

  let prevOptKeys: Array<string> = []
  let prevOptValues: Array<unknown> = []
  const initialOptions: Record<string, unknown> = {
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
  initialOptions.features = resolvedFeatures

  let table: Table<TFeatures, TData>
  try {
    table = constructTable(initialOptions as TableOptions<TFeatures, TData>)
  } catch (err) {
    reactivity.unmount?.()
    throw err
  }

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
      reactivity.unmount?.()
    })
  } catch {
    $effect.pre(() => {
      return () => {
        reactivity.unmount?.()
      }
    })
  }

  // Sync options reactively in `$effect.pre` so table internals see updated
  // options before DOM updates read table APIs such as `getRowModel()`.
  // Reactive getters and controlled state slices are read outside `untrack` to
  // register dependencies, while `table.setOptions` is skipped whenever every
  // non-static option and controlled slice reference is unchanged.
  $effect.pre(() => {
    let optIdx = 0
    let optionsChanged = false
    let nextOptKeys: Array<string> | undefined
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
          !Object.is(prevOptValues[optIdx], value))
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
    }
    if (
      !stateChanged &&
      (stateIdx !== prevStateKeys.length || (prevHadState && !stateObj))
    ) {
      stateChanged = true
      nextStateKeys = prevStateKeys.slice(0, stateIdx)
      nextStateValues = prevStateValues.slice(0, stateIdx)
    }

    if (!optionsChanged && !stateChanged) {
      return
    }

    const nextOptions: Record<string, unknown> = {}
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
    })
  })

  return table
}
