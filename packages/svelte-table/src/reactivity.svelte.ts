import { untrack } from 'svelte'
import { batch } from '@tanstack/svelte-store'
import type {
  TableAtomOptions,
  TableReactivityBindings,
} from '@tanstack/table-core/reactivity'
import type {
  Atom,
  Observer,
  ReadonlyAtom,
  Subscription,
} from '@tanstack/svelte-store'

function observerToCallback<T>(
  observerOrNext: Observer<T> | ((value: T) => void),
): (value: T) => void {
  return typeof observerOrNext === 'function'
    ? observerOrNext
    : (value) => observerOrNext.next?.(value)
}

function subscribeToRune<T>(
  getValue: () => T,
  observerOrNext: Observer<T> | ((value: T) => void),
) {
  const callback = observerToCallback(observerOrNext)
  const unsubscribe = $effect.root(() => {
    $effect(() => {
      const value = getValue()
      untrack(() => callback(value))
    })
  })

  return { unsubscribe }
}

function createRuneWritableAtom<T>(
  initialValue: T,
  compare?: (prevVal: T, nextVal: T) => boolean,
): Atom<T> {
  // Use `$state.raw` so table options (including large `data` arrays) and
  // state slices are tracked by reference without deep-proxying every row.
  let value = $state.raw(initialValue)
  let listeners: Array<(val: T) => void> | undefined

  return {
    set: (updater: T | ((prevVal: T) => T)) => {
      const prevValue = untrack(() => value)
      const nextValue =
        typeof updater === 'function'
          ? (updater as (prevVal: T) => T)(prevValue)
          : updater
      if (
        compare
          ? compare(prevValue, nextValue)
          : Object.is(prevValue, nextValue)
      ) {
        return
      }
      value = nextValue
      if (listeners && listeners.length > 0) {
        const snapshot = listeners.slice()
        untrack(() => {
          for (let i = 0; i < snapshot.length; i++) {
            snapshot[i]!(nextValue)
          }
        })
      }
    },
    get: () => value,
    subscribe: ((observerOrNext: Observer<T> | ((value: T) => void)) => {
      const callback = observerToCallback(observerOrNext)
      if (!listeners) {
        listeners = [callback]
      } else {
        listeners.push(callback)
      }
      let active = true
      return {
        unsubscribe: () => {
          if (!active || !listeners) {
            return
          }
          active = false
          const idx = listeners.indexOf(callback)
          if (idx !== -1) {
            listeners.splice(idx, 1)
          }
        },
      }
    }) as Atom<T>['subscribe'],
  }
}

function createRuneReadonlyAtom<T>(
  fn: () => T,
  compare?: (prevVal: T, nextVal: T) => boolean,
): ReadonlyAtom<T> {
  if (!compare) {
    const derivedValue = $derived.by(() => fn())
    return {
      get: () => derivedValue,
      subscribe: ((observerOrNext: Observer<T> | ((value: T) => void)) => {
        return subscribeToRune(() => derivedValue, observerOrNext)
      }) as ReadonlyAtom<T>['subscribe'],
    }
  }

  let hasPrev = false
  let prevValue: T
  const derivedValue = $derived.by(() => {
    const nextValue = fn()
    if (hasPrev && compare(prevValue, nextValue)) {
      return prevValue
    }
    hasPrev = true
    prevValue = nextValue
    return nextValue
  })

  return {
    get: () => derivedValue,
    subscribe: ((observerOrNext: Observer<T> | ((value: T) => void)) => {
      return subscribeToRune(() => derivedValue, observerOrNext)
    }) as ReadonlyAtom<T>['subscribe'],
  }
}

/**
 * Creates the table-core reactivity bindings used by the Svelte adapter.
 *
 * Table options and base state atoms are backed directly by `$state.raw` runes
 * so both `table.atoms.*` and uncontrolled `table.baseAtoms.*` reads (such as
 * `column.getSize()` / `table.getTotalSize()`) participate natively in Svelte 5
 * dependency tracking without deep-proxying row data. External TanStack Store
 * atoms are bridged via `wrapExternalAtoms` and torn down on `unmount()`.
 */
export function svelteReactivity(): TableReactivityBindings {
  const subscriptions: Array<Subscription> = []

  return {
    createOptionsStore: true,
    wrapExternalAtoms: true,
    addSubscription: (subscription) => {
      subscriptions.push(subscription)
    },
    unmount: () => {
      for (let i = 0; i < subscriptions.length; i++) {
        subscriptions[i]!.unsubscribe()
      }
      subscriptions.length = 0
    },
    schedule: (fn) => queueMicrotask(() => fn()),
    createReadonlyAtom: <T>(fn: () => T, options?: TableAtomOptions<T>) => {
      return createRuneReadonlyAtom(fn, options?.compare)
    },
    createWritableAtom: <T>(
      initialValue: T,
      options?: TableAtomOptions<T>,
    ): Atom<T> => {
      return createRuneWritableAtom(initialValue, options?.compare)
    },
    untrack,
    batch,
  }
}
