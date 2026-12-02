import { useEffect, useState, useSyncExternalStore } from 'react'
import { shallow } from '@tanstack/react-store'
import { isSingleArgSource } from './reactivity'

export type SelectorSource<TValue> = {
  get: () => TValue
  subscribe: (listener: (value: TValue) => void) => {
    unsubscribe: () => void
  }
}

type SelectorHandle = {
  readonly __brand?: 'SelectorHandle'
}

type RenderBinding<TSourceValue, TSelected> = {
  state: SelectorState<TSourceValue, TSelected>
  source: SelectorSource<TSourceValue>
  selector: (state: TSourceValue) => TSelected
  subscribe: (onStoreChange: () => void) => () => void
  getSnapshot: () => TSelected
  hasSnap: boolean
  lastSnap: TSourceValue | undefined
}

type SelectorState<TSourceValue, TSelected> = {
  onStoreChange: (() => void) | null

  // Committed baseline — updated ONLY in useEffect after commit so abandoned
  // concurrent renders can never corrupt push-listener filtering.
  hasCommitted: boolean
  committedSource: SelectorSource<TSourceValue> | undefined
  committedSelector: ((state: TSourceValue) => TSelected) | undefined
  committedSubscribe: ((onStoreChange: () => void) => () => void) | null
  committedSnapshot: TSourceValue | undefined
  committedSelection: TSelected | undefined

  // Push-listener cache — avoids running selector(snap) a second time when
  // React immediately verifies/re-renders after onStoreChange().
  hasPushed: boolean
  pushedSource: SelectorSource<TSourceValue> | undefined
  pushedSelector: ((state: TSourceValue) => TSelected) | undefined
  pushedSnapshot: TSourceValue | undefined
  pushedSelection: TSelected | undefined

  // Pending subscribe fn cache for source swaps before commit.
  pendingSubscribeSource: SelectorSource<TSourceValue> | undefined
  pendingSubscribe: ((onStoreChange: () => void) => () => void) | null

  // Cached per-render binding when (source, selector) are unchanged.
  cachedBinding: RenderBinding<TSourceValue, TSelected> | null
}

const selectorStates = /* @__PURE__ */ new WeakMap<
  SelectorHandle,
  SelectorState<unknown, unknown>
>()

function clearPushed<TSourceValue, TSelected>(
  state: SelectorState<TSourceValue, TSelected>,
): void {
  state.hasPushed = false
  state.pushedSource = undefined
  state.pushedSelector = undefined
  state.pushedSnapshot = undefined
  state.pushedSelection = undefined
}

function createSelectorHandle(): SelectorHandle {
  const handle: SelectorHandle = {}
  selectorStates.set(handle, {
    onStoreChange: null,
    hasCommitted: false,
    committedSource: undefined,
    committedSelector: undefined,
    committedSubscribe: null,
    committedSnapshot: undefined,
    committedSelection: undefined,
    hasPushed: false,
    pushedSource: undefined,
    pushedSelector: undefined,
    pushedSnapshot: undefined,
    pushedSelection: undefined,
    pendingSubscribeSource: undefined,
    pendingSubscribe: null,
    cachedBinding: null,
  })
  return handle
}

function createSubscribeFn<TSourceValue, TSelected>(
  state: SelectorState<TSourceValue, TSelected>,
  subscribedSource: SelectorSource<TSourceValue>,
): (onStoreChange: () => void) => () => void {
  return (onStoreChange: () => void) => {
    let active = true
    state.onStoreChange = onStoreChange

    const handlePush = (nextSnap: TSourceValue) => {
      if (!active) {
        return
      }

      const activeSelector = state.committedSelector
      if (
        !state.hasCommitted ||
        state.committedSource !== subscribedSource ||
        activeSelector === undefined
      ) {
        if (state.hasPushed) {
          clearPushed(state)
        }
        onStoreChange()
        return
      }

      if (Object.is(state.committedSnapshot, nextSnap)) {
        return
      }

      if (
        state.hasPushed &&
        state.pushedSource === subscribedSource &&
        state.pushedSelector === activeSelector &&
        Object.is(state.pushedSnapshot, nextSnap)
      ) {
        return
      }

      let nextSelected: TSelected
      try {
        nextSelected = activeSelector(nextSnap)
      } catch {
        // Defer throws (e.g. zombie child before parent unmounts) to React's
        // top-down render instead of throwing synchronously during store flush.
        if (state.hasPushed) {
          clearPushed(state)
        }
        onStoreChange()
        return
      }

      const prevSelected = state.committedSelection as TSelected
      if (
        Object.is(prevSelected, nextSelected) ||
        shallow(prevSelected, nextSelected)
      ) {
        // Selected slice unchanged: advance committedSnapshot and skip waking
        // React's checkIfSnapshotChanged entirely.
        state.committedSnapshot = nextSnap
        if (state.hasPushed) {
          clearPushed(state)
        }
        return
      }

      state.hasPushed = true
      state.pushedSource = subscribedSource
      state.pushedSelector = activeSelector
      state.pushedSnapshot = nextSnap
      state.pushedSelection = nextSelected
      onStoreChange()
    }

    const sub = subscribedSource.subscribe(
      isSingleArgSource(subscribedSource)
        ? handlePush
        : (...args: Array<unknown>) => {
            if (!active) {
              return
            }
            handlePush(
              args.length > 0
                ? (args[0] as TSourceValue)
                : subscribedSource.get(),
            )
          },
    )

    return () => {
      active = false
      if (state.onStoreChange === onStoreChange) {
        state.onStoreChange = null
      }
      sub.unsubscribe()
    }
  }
}

function createRenderBinding<TSourceValue, TSelected>(
  state: SelectorState<TSourceValue, TSelected>,
  source: SelectorSource<TSourceValue>,
  selector: (state: TSourceValue) => TSelected,
  subscribe: (onStoreChange: () => void) => () => void,
): RenderBinding<TSourceValue, TSelected> {
  let localSel: TSelected | undefined

  const binding: RenderBinding<TSourceValue, TSelected> = {
    state,
    source,
    selector,
    subscribe,
    hasSnap: false,
    lastSnap: undefined,
    getSnapshot: () => {
      const snap = source.get()
      if (binding.hasSnap && Object.is(binding.lastSnap, snap)) {
        return localSel as TSelected
      }

      if (
        state.hasPushed &&
        state.pushedSource === source &&
        state.pushedSelector === selector &&
        Object.is(state.pushedSnapshot, snap)
      ) {
        binding.hasSnap = true
        binding.lastSnap = snap
        localSel = state.pushedSelection
        return localSel as TSelected
      }

      if (
        state.hasCommitted &&
        state.committedSource === source &&
        state.committedSelector === selector &&
        Object.is(state.committedSnapshot, snap)
      ) {
        binding.hasSnap = true
        binding.lastSnap = snap
        localSel = state.committedSelection
        return localSel as TSelected
      }

      const next = selector(snap)

      if (
        binding.hasSnap &&
        (Object.is(localSel, next) || shallow(localSel, next))
      ) {
        binding.lastSnap = snap
        return localSel as TSelected
      }

      if (
        state.hasCommitted &&
        (Object.is(state.committedSelection, next) ||
          shallow(state.committedSelection, next))
      ) {
        binding.hasSnap = true
        binding.lastSnap = snap
        localSel = state.committedSelection
        return localSel as TSelected
      }

      binding.hasSnap = true
      binding.lastSnap = snap
      localSel = next
      return next
    },
  }

  return binding
}

function prepareSelector<TSourceValue, TSelected>(
  handle: SelectorHandle,
  source: SelectorSource<TSourceValue>,
  selector: (state: TSourceValue) => TSelected,
): RenderBinding<TSourceValue, TSelected> {
  const state = selectorStates.get(handle) as unknown as SelectorState<
    TSourceValue,
    TSelected
  >

  const cached = state.cachedBinding
  if (
    cached !== null &&
    cached.source === source &&
    cached.selector === selector
  ) {
    return cached
  }

  let subscribe: (onStoreChange: () => void) => () => void
  if (state.committedSource === source && state.committedSubscribe !== null) {
    subscribe = state.committedSubscribe
  } else if (
    state.pendingSubscribeSource === source &&
    state.pendingSubscribe !== null
  ) {
    subscribe = state.pendingSubscribe
  } else {
    subscribe = createSubscribeFn(state, source)
    state.pendingSubscribeSource = source
    state.pendingSubscribe = subscribe
  }

  const binding = createRenderBinding(state, source, selector, subscribe)
  state.cachedBinding = binding
  return binding
}

function commitSelectorState<TSourceValue, TSelected>(
  binding: RenderBinding<TSourceValue, TSelected>,
  selected: TSelected,
): void {
  const { state, source, selector, subscribe, hasSnap, lastSnap } = binding

  state.hasCommitted = true
  state.committedSource = source
  state.committedSelector = selector
  state.committedSubscribe = subscribe
  state.committedSelection = selected
  state.cachedBinding = binding
  state.pendingSubscribeSource = undefined
  state.pendingSubscribe = null
  clearPushed(state)
  if (hasSnap) {
    state.committedSnapshot = lastSnap
  }

  // If the source mutated between render and this passive commit (e.g. a
  // layout effect wrote to the store while selector changed), re-check against
  // the newly committed selector so no update is ever dropped.
  if (state.onStoreChange !== null && hasSnap) {
    const latest = source.get()
    if (!Object.is(latest, lastSnap)) {
      let nextSelected: TSelected
      try {
        nextSelected = selector(latest)
      } catch {
        state.onStoreChange()
        return
      }
      if (
        Object.is(selected, nextSelected) ||
        shallow(selected, nextSelected)
      ) {
        state.committedSnapshot = latest
      } else {
        state.hasPushed = true
        state.pushedSource = source
        state.pushedSelector = selector
        state.pushedSnapshot = latest
        state.pushedSelection = nextSelected
        state.onStoreChange()
      }
    }
  }
}

/**
 * Internal shallow-comparing selector hook backed directly by native React 18+
 * `useSyncExternalStore`. Filters unchanged projections inside the store push
 * listener before invoking React's `onStoreChange`, avoiding React's
 * `checkIfSnapshotChanged` and `use-sync-external-store/shim/with-selector`
 * overhead when thousands of fine-grained `<Subscribe>` islands share an atom.
 */
export function useShallowSelector<TSourceValue, TSelected>(
  source: SelectorSource<TSourceValue>,
  selector: (state: TSourceValue) => TSelected,
): TSelected {
  const [handle] = useState(createSelectorHandle)
  const binding = prepareSelector(handle, source, selector)
  const selected = useSyncExternalStore(
    binding.subscribe,
    binding.getSnapshot,
    binding.getSnapshot,
  )

  useEffect(() => {
    commitSelectorState(binding, selected)
  }, [binding, selected])

  return selected
}
