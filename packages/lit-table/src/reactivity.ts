import { batch, createAtom, shallow } from '@tanstack/lit-store'
import type {
  RenderPhaseReactivityBindings,
  TableAtomOptions,
} from '@tanstack/table-core/reactivity'

export type LitTableReactivityBindings = RenderPhaseReactivityBindings

function shallowKind(value: unknown): number {
  if (typeof value !== 'object' || value === null) {
    return 0
  }
  if (Array.isArray(value)) {
    return 2
  }
  const proto = Object.getPrototypeOf(value) as unknown
  if (proto === Object.prototype || proto === null) {
    return 1
  }
  if (value instanceof Map) {
    return 3
  }
  if (value instanceof Set) {
    return 4
  }
  if (value instanceof Date) {
    return 5
  }
  return 0
}

/**
 * Internal shallow equality helper that only delegates same-kind plain objects,
 * arrays, `Map`, `Set`, and `Date` to `@tanstack/lit-store`'s `shallow`,
 * preventing distinct `RegExp`/class instances or cross-kind containers
 * (e.g. `new Map(...)` vs `{}`) from comparing equal.
 */
export function shallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true
  }
  const kindA = shallowKind(a)
  if (kindA === 0 || kindA !== shallowKind(b)) {
    return false
  }
  return shallow(a as never, b as never)
}

type ListenerEntry<T> = {
  next: (value: T) => void
  gen: number
  prev: ListenerEntry<T> | undefined
  nextEntry: ListenerEntry<T> | undefined
  unsubscribed: boolean
}

const NOOP_SUBSCRIPTION = {
  unsubscribe: () => {},
}

const controlledModeSetters = /* @__PURE__ */ new WeakMap<
  object,
  (active: boolean) => void
>()

const singleArgSources = /* @__PURE__ */ new WeakSet<object>()

/**
 * Internal check used by `SubscribeDirective` to identify `litReactivity`
 * readonly atoms whose `subscribe` callback is always invoked with the current
 * snapshot as argument 0, avoiding redundant `.get()` calls per subscriber.
 */
export function isSingleArgSource(source: object): boolean {
  return singleArgSources.has(source)
}

/**
 * Internal hook used by `TableController` to toggle O(1) cached readonly-atom
 * reads when no controlled `options.state` slice is pending publication.
 * Standalone `litReactivity()` instances default to live mode (`true`).
 */
export function setLitReactivityControlledMode(
  reactivity: object,
  active: boolean,
): void {
  controlledModeSetters.get(reactivity)?.(active)
}

/**
 * Creates the table-core reactivity bindings used by the Lit adapter.
 *
 * Lit calls `controller.table(options)` from the host's `render()`, so options
 * are plain values synchronized during the update cycle — writing a reactive
 * options store there would schedule a second update per interaction. The
 * render-phase preset supplies the live readonly-atom facades and the `commit`
 * hook; `TableController` publishes its captured controlled state from
 * `hostUpdated()`. Store primitives come from `@tanstack/lit-store` so all
 * atoms share one store instance with user-provided external atoms.
 *
 * When `TableController` confirms no controlled `options.state` change is
 * pending publication, readonly-atom `.get()` reads directly from the memoized
 * `reactiveAtom` in O(1) instead of recomputing and shallow-comparing snapshots
 * on every read. Subscribers to each readonly atom are multiplexed over a
 * single reactive effect via an O(1) doubly-linked list so hundreds or
 * thousands of `table.subscribe` islands avoid per-subscriber effect creation,
 * dependency relinking, and teardown during 60fps scrolling and resizing.
 */
export function litReactivity(): LitTableReactivityBindings {
  const commitAtom = createAtom(0)
  // Default to live render-phase reads so standalone `litReactivity()` callers
  // outside `TableController` always observe un-committed `options.state`.
  let controlledActive = true

  const bindings: LitTableReactivityBindings = {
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

      let head: ListenerEntry<T> | undefined
      let tail: ListenerEntry<T> | undefined
      let cursor: ListenerEntry<T> | undefined
      let listenerCount = 0
      let dirtySub: { unsubscribe: () => void } | undefined
      let upstreamSub: { unsubscribe: () => void } | undefined
      let notifyGen = 0
      const reentrant: { seq: number; value: T | undefined } = {
        seq: 0,
        value: undefined,
      }

      const onUpstreamDirty = (nextValue: T) => {
        reentrant.seq++
        reentrant.value = nextValue
      }

      const dispatch = (initialValue: T) => {
        const activeUpstream = upstreamSub
        let value = initialValue
        let skipEntry: ListenerEntry<T> | undefined
        let updated = true
        let seenSeq = reentrant.seq
        try {
          while (updated) {
            updated = false
            const gen = ++notifyGen
            let entry = head
            while (entry !== undefined) {
              cursor = entry.nextEntry
              if (entry.gen < gen && entry !== skipEntry) {
                entry.next(value)
                if (upstreamSub !== activeUpstream) {
                  return
                }
                if (reentrant.seq !== seenSeq) {
                  seenSeq = reentrant.seq
                  const nextValue = reentrant.value as T
                  if (!Object.is(value, nextValue)) {
                    value = nextValue
                    skipEntry = entry
                    updated = true
                    break
                  }
                }
              }
              entry = cursor
            }
          }
        } finally {
          if (upstreamSub === activeUpstream) {
            cursor = undefined
            reentrant.value = undefined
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

        if (listenerCount === 0) {
          dirtySub = reactiveAtom.subscribe(onUpstreamDirty)
          upstreamSub = reactiveAtom.subscribe(dispatch)
        }

        const entry: ListenerEntry<T> = {
          next,
          gen: notifyGen,
          prev: tail,
          nextEntry: undefined,
          unsubscribed: false,
        }
        if (tail !== undefined) {
          tail.nextEntry = entry
        } else {
          head = entry
        }
        tail = entry
        listenerCount++

        return {
          unsubscribe: () => {
            if (entry.unsubscribed) {
              return
            }
            entry.unsubscribed = true
            if (cursor === entry) {
              cursor = entry.nextEntry
            }
            if (entry.prev !== undefined) {
              entry.prev.nextEntry = entry.nextEntry
            } else {
              head = entry.nextEntry
            }
            if (entry.nextEntry !== undefined) {
              entry.nextEntry.prev = entry.prev
            } else {
              tail = entry.prev
            }
            entry.prev = undefined
            entry.nextEntry = undefined
            listenerCount--
            if (listenerCount === 0) {
              cursor = undefined
              reentrant.value = undefined
              const sub = upstreamSub
              const dSub = dirtySub
              upstreamSub = undefined
              dirtySub = undefined
              sub?.unsubscribe()
              dSub?.unsubscribe()
            }
          },
        }
      }

      const readonlyAtom = {
        get: () => (controlledActive ? getSnapshot() : reactiveAtom.get()),
        subscribe,
      }
      singleArgSources.add(readonlyAtom)
      return readonlyAtom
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
