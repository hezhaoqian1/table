import { computed, shallowRef, watch } from 'vue'
import type {
  TableAtomOptions,
  TableReactivityBindings,
} from '@tanstack/table-core/reactivity'
import type {
  Atom,
  Observer,
  ReadonlyAtom,
  Subscription,
} from '@tanstack/store'
import type { ComputedRef, ShallowRef } from 'vue'

function observerToCallback<T>(
  observerOrNext: Observer<T> | ((value: T) => void),
): (value: T) => void {
  return typeof observerOrNext === 'function'
    ? observerOrNext
    : (value) => observerOrNext.next?.(value)
}

function refToReadonlyAtom<T>(
  source: ComputedRef<T> | ShallowRef<T>,
): ReadonlyAtom<T> {
  return Object.assign(source, {
    get: () => source.value,
    subscribe: ((observerOrNext: Observer<T> | ((value: T) => void)) => {
      const stop = watch(source, observerToCallback(observerOrNext), {
        flush: 'sync',
      })
      return { unsubscribe: stop }
    }) as ReadonlyAtom<T>['subscribe'],
  })
}

const writableAtomPeeks = /* @__PURE__ */ new WeakMap<object, () => unknown>()

/**
 * Internal check identifying writable atoms created by `vueReactivity()`.
 */
export function hasWritableAtomPeek(atom: object): boolean {
  return writableAtomPeeks.has(atom)
}

/**
 * Internal untracked snapshot reader for writable atoms created by
 * `vueReactivity()`, allowing `useTable` to inspect live `table.options`
 * inside a `watch` getter without subscribing to `optionsStore`.
 */
export function peekWritableAtom(atom: object): unknown {
  return writableAtomPeeks.get(atom)?.()
}

function refToWritableAtom<T>(
  source: ShallowRef<T>,
  compare?: (prevVal: T, nextVal: T) => boolean,
): Atom<T> {
  let current = source.value
  const valueDesc =
    Object.getOwnPropertyDescriptor(source, 'value') ??
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(source), 'value')
  const atom = Object.assign(source, {
    set: (updater: T | ((prevVal: T) => T)) => {
      if (typeof updater === 'function') {
        const prevValue = source.value
        const nextValue = (updater as (prevVal: T) => T)(prevValue)
        if (compare?.(prevValue, nextValue)) {
          return
        }
        current = nextValue
        source.value = nextValue
      } else {
        if (compare && compare(source.value, updater)) {
          return
        }
        current = updater
        source.value = updater
      }
    },
    get: () => source.value,
    subscribe: ((observerOrNext: Observer<T> | ((value: T) => void)) => {
      const stop = watch(source, observerToCallback(observerOrNext), {
        flush: 'sync',
      })
      return { unsubscribe: stop }
    }) as Atom<T>['subscribe'],
  })
  if (valueDesc?.get && valueDesc.set) {
    const rawGet = valueDesc.get
    const rawSet = valueDesc.set
    Object.defineProperty(atom, 'value', {
      configurable: true,
      enumerable: valueDesc.enumerable ?? true,
      get() {
        return rawGet.call(this) as T
      },
      set(nextValue: T) {
        current = nextValue
        rawSet.call(this, nextValue)
      },
    })
    writableAtomPeeks.set(atom, () => current)
  }
  return atom
}

/**
 * Creates the table-core reactivity bindings used by the Vue adapter.
 *
 * Table state atoms are backed by TanStack Store atoms. The options store stays
 * framework-native because row-model APIs read `table.options` directly during
 * render. Readonly table atoms bridge Store dependency tracking into Vue computed
 * refs.
 */
export function vueReactivity(): TableReactivityBindings {
  const subscriptions = new Set<Subscription>()

  return {
    createOptionsStore: true,
    wrapExternalAtoms: true,
    addSubscription: (subscription) => {
      subscriptions.add(subscription)
    },
    unmount: () => {
      subscriptions.forEach((s) => s.unsubscribe())
      subscriptions.clear()
    },
    schedule: (fn) => queueMicrotask(() => fn()),
    createReadonlyAtom: <T>(fn: () => T, options?: TableAtomOptions<T>) => {
      const compare = options?.compare
      if (!compare) {
        return refToReadonlyAtom(computed(() => fn()))
      }
      // Keep previous value in closure rather than relying on Vue 3.4+'s
      // `computed((prev) => ...)` parameter so `peerDependencies: "vue": ">=3.2"`
      // stays compatible across all supported Vue 3 versions.
      let hasPrev = false
      let prevValue: T
      return refToReadonlyAtom(
        computed(() => {
          const nextValue = fn()
          if (hasPrev && compare(prevValue, nextValue)) {
            return prevValue
          }
          hasPrev = true
          prevValue = nextValue
          return nextValue
        }),
      )
    },
    createWritableAtom: <T>(
      value: T,
      options?: TableAtomOptions<T>,
    ): Atom<T> => {
      return refToWritableAtom(
        shallowRef(value) as ShallowRef<T>,
        options?.compare,
      )
    },
    untrack: (fn) => fn(),
    batch: (fn) => fn(),
  }
}
