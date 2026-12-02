import { batch, createAtom } from '@tanstack/preact-store'
import type {
  RenderPhaseReactivityBindings,
  TableAtomOptions,
} from '@tanstack/table-core/reactivity'

export type PreactTableReactivityBindings = RenderPhaseReactivityBindings

const controlledModeSetters = /* @__PURE__ */ new WeakMap<
  object,
  (active: boolean) => void
>()

/**
 * Internal hook used by `useTable` to toggle O(1) cached readonly-atom reads
 * when no controlled `options.state` slice is active or pending commit.
 * Standalone `preactReactivity()` instances default to live mode (`true`).
 */
export function setPreactReactivityControlledMode(
  reactivity: object,
  active: boolean,
): void {
  controlledModeSetters.get(reactivity)?.(active)
}

/**
 * Creates the table-core reactivity bindings used by the Preact adapter.
 *
 * Preact stores table state in TanStack Store atoms and leaves options as
 * plain resolved data because `useTable` synchronizes options during render.
 * The render-phase preset supplies the live readonly-atom facades and the
 * `commit` hook; the store primitives are passed in from
 * `@tanstack/preact-store` so all atoms share one store instance with
 * user-provided external atoms.
 *
 * When `useTable` confirms no controlled `options.state` is active or pending
 * commit, readonly-atom `.get()` reads directly from the memoized computed
 * `reactiveAtom` in O(1) instead of recomputing and shallow-comparing snapshots
 * on every read.
 */
export function preactReactivity(): PreactTableReactivityBindings {
  const commitAtom = createAtom(0)
  // Default to live render-phase reads so standalone `preactReactivity()`
  // callers outside `useTable` always observe un-committed `options.state`
  // changes.
  let controlledActive = true

  const bindings: PreactTableReactivityBindings = {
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

      return {
        get: () => (controlledActive ? getSnapshot() : reactiveAtom.get()),
        subscribe: reactiveAtom.subscribe.bind(reactiveAtom),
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
