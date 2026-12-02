import { batch, createAtom } from '@tanstack/react-store'
import type {
  RenderPhaseReactivityBindings,
  TableAtomOptions,
} from '@tanstack/table-core/reactivity'

export type ReactTableReactivityBindings = RenderPhaseReactivityBindings

type ListenerEntry<T> = {
  next: (value: T) => void
  gen: number
}

const NOOP_SUBSCRIPTION = {
  unsubscribe: () => {},
}

const controlledModeSetters = /* @__PURE__ */ new WeakMap<
  object,
  (active: boolean) => void
>()

/**
 * Internal hook used by `useTable` to toggle O(1) cached readonly-atom reads
 * when no controlled `options.state` slice is active or pending commit.
 * Standalone `reactReactivity()` instances default to live mode (`true`).
 */
export function setReactReactivityControlledMode(
  reactivity: object,
  active: boolean,
): void {
  controlledModeSetters.get(reactivity)?.(active)
}

/**
 * Creates the table-core reactivity bindings used by the React adapter.
 *
 * React stores table state in TanStack Store atoms and leaves options as plain
 * resolved data because `useTable` synchronizes options during render. The
 * render-phase preset supplies the live readonly-atom facades and the `commit`
 * hook; the store primitives are passed in from `@tanstack/react-store` so all
 * atoms share one store instance with user-provided external atoms.
 *
 * When `useTable` confirms no controlled `options.state` is active or pending
 * commit, readonly-atom `.get()` reads directly from the memoized computed
 * `reactiveAtom` in O(1) instead of recomputing and shallow-comparing snapshots
 * on every read. Subscribers to each readonly atom are multiplexed over a
 * single reactive effect so hundreds or thousands of fine-grained `<Subscribe>`
 * islands avoid per-subscriber effect creation, dependency relinking, and
 * teardown during 60fps scrolling and column resizing.
 */
export function reactReactivity(): ReactTableReactivityBindings {
  const commitAtom = createAtom(0)
  // Default to live render-phase reads so standalone `reactReactivity()` callers
  // outside `useTable` always observe un-committed `options.state` changes.
  let controlledActive = true

  const bindings: ReactTableReactivityBindings = {
    createOptionsStore: false,
    wrapExternalAtoms: false,
    addSubscription: () => {
      throw new Error(
        'Feature not supported in current reactivity implementation',
      )
    },
    unmount: () => {
      throw new Error(
        'Feature not supported in current reactivity implementation',
      )
    },
    schedule: (fn) => queueMicrotask(fn),
    batch,
    untrack: (fn) => fn(),
    createReadonlyAtom: <T>(fn: () => T, atomOptions?: TableAtomOptions<T>) => {
      const compare = atomOptions?.compare ?? Object.is
      let hasSnapshot = false
      let snapshot: T

      const getSnapshot = () => {
        const nextSnapshot = fn()

        if (!hasSnapshot || !compare(snapshot, nextSnapshot)) {
          snapshot = nextSnapshot
          hasSnapshot = true
        }

        return snapshot
      }

      const reactiveAtom = createAtom<T>(
        () => {
          commitAtom.get()
          return getSnapshot()
        },
        { compare },
      )

      const listeners = new Set<ListenerEntry<T>>()
      let upstreamSub: { unsubscribe: () => void } | undefined
      let notifyGen = 0

      const dispatch = (initialValue: T) => {
        let value = initialValue
        let skipEntry: ListenerEntry<T> | undefined
        let updated = true
        while (updated) {
          updated = false
          const gen = ++notifyGen
          for (const entry of listeners) {
            if (entry.gen < gen && entry !== skipEntry) {
              entry.next(value)
              if (listeners.size === 0) {
                return
              }
              const latest = reactiveAtom.get()
              if (!Object.is(value, latest)) {
                value = latest
                skipEntry = entry
                updated = true
                break
              }
            }
          }
        }
      }

      const subscribe = (
        observerOrFn:
          | ((value: T) => void)
          | { next?: (value: T) => void },
      ) => {
        const raw: unknown = observerOrFn
        const next =
          typeof raw === 'function'
            ? (raw as (value: T) => void)
            : typeof raw === 'object' &&
                raw !== null &&
                typeof (raw as { next?: unknown }).next === 'function'
              ? (
                  raw as { next: (value: T) => void }
                ).next.bind(raw)
              : undefined

        if (!next) {
          return NOOP_SUBSCRIPTION
        }

        const entry: ListenerEntry<T> = {
          next,
          gen: notifyGen,
        }

        if (listeners.size === 0) {
          upstreamSub = reactiveAtom.subscribe(dispatch)
        }
        listeners.add(entry)

        let unsubscribed = false
        return {
          unsubscribe: () => {
            if (unsubscribed) {
              return
            }
            unsubscribed = true
            listeners.delete(entry)
            if (listeners.size === 0 && upstreamSub) {
              const sub = upstreamSub
              upstreamSub = undefined
              sub.unsubscribe()
            }
          },
        }
      }

      return {
        get: () => (controlledActive ? getSnapshot() : reactiveAtom.get()),
        subscribe,
      }
    },
    createWritableAtom: <T>(value: T, atomOptions?: TableAtomOptions<T>) => {
      return createAtom(value, {
        compare: atomOptions?.compare,
      })
    },
    commit: () => {
      commitAtom.set((version) => version + 1)
    },
  }

  controlledModeSetters.set(bindings, (active) => {
    controlledActive = active
  })

  return bindings
}
