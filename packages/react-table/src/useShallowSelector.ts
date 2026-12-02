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

type PushedSelection<TSourceValue, TSelected> = {
  active: boolean
  source: SelectorSource<TSourceValue> | undefined
  selector: ((state: TSourceValue) => TSelected) | undefined
  snapshot: TSourceValue | undefined
  selection: TSelected | undefined
}

type SelectorState<TSourceValue, TSelected> = {
  // Hot push-listener fields packed first into a single cache line.
  // `committedSelector !== undefined` serves as the committed-baseline flag
  // (updated ONLY in useEffect after commit so abandoned concurrent renders
  // can never corrupt push-listener filtering).
  committedSource: SelectorSource<TSourceValue> | undefined
  committedSelector: ((state: TSourceValue) => TSelected) | undefined
  committedSnapshot: TSourceValue | undefined
  committedSelection: TSelected | undefined
  // Lazy push-listener cache — allocated only when a push actually changes
  // the selected value, keeping 99% of idle subscribers compact.
  pushed: PushedSelection<TSourceValue, TSelected> | null

  // Cold lifecycle / render-cache fields.
  onStoreChange: (() => void) | null
  committedSubscribe: ((onStoreChange: () => void) => () => void) | null
  pendingSubscribeSource: SelectorSource<TSourceValue> | undefined
  pendingSubscribe: ((onStoreChange: () => void) => () => void) | null
  cachedBinding: RenderBinding<TSourceValue, TSelected> | null
}

const selectorStates = /* @__PURE__ */ new WeakMap<
  SelectorHandle,
  SelectorState<unknown, unknown>
>()

function clearPushed<TSourceValue, TSelected>(
  state: SelectorState<TSourceValue, TSelected>,
): void {
  const pushed = state.pushed
  if (pushed !== null && pushed.active) {
    pushed.active = false
    pushed.source = undefined
    pushed.selector = undefined
    pushed.snapshot = undefined
    pushed.selection = undefined
  }
}

function setPushed<TSourceValue, TSelected>(
  state: SelectorState<TSourceValue, TSelected>,
  source: SelectorSource<TSourceValue>,
  selector: (state: TSourceValue) => TSelected,
  snapshot: TSourceValue,
  selection: TSelected,
): void {
  const existing = state.pushed
  if (existing !== null) {
    existing.active = true
    existing.source = source
    existing.selector = selector
    existing.snapshot = snapshot
    existing.selection = selection
  } else {
    state.pushed = {
      active: true,
      source,
      selector,
      snapshot,
      selection,
    }
  }
}

function createSelectorHandle(): SelectorHandle {
  const handle: SelectorHandle = {}
  selectorStates.set(handle, {
    committedSource: undefined,
    committedSelector: undefined,
    committedSnapshot: undefined,
    committedSelection: undefined,
    pushed: null,
    onStoreChange: null,
    committedSubscribe: null,
    pendingSubscribeSource: undefined,
    pendingSubscribe: null,
    cachedBinding: null,
  })
  return handle
}

function attachSourceListener<TSourceValue, TSelected>(
  state: SelectorState<TSourceValue, TSelected>,
  subscribedSource: SelectorSource<TSourceValue>,
  onStoreChange: () => void,
): () => void {
  let active = true
  state.onStoreChange = onStoreChange

  const handlePush = (nextSnap: TSourceValue) => {
    if (!active) {
      return
    }

    const activeSelector = state.committedSelector
    if (
      activeSelector === undefined ||
      state.committedSource !== subscribedSource
    ) {
      clearPushed(state)
      onStoreChange()
      return
    }

    if (Object.is(state.committedSnapshot, nextSnap)) {
      return
    }

    const pushed = state.pushed
    if (
      pushed !== null &&
      pushed.active &&
      pushed.source === subscribedSource &&
      pushed.selector === activeSelector &&
      Object.is(pushed.snapshot, nextSnap)
    ) {
      return
    }

    let nextSelected: TSelected
    try {
      nextSelected = activeSelector(nextSnap)
    } catch {
      // Defer throws (e.g. zombie child before parent unmounts) to React's
      // top-down render instead of throwing synchronously during store flush.
      clearPushed(state)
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
      if (pushed !== null && pushed.active) {
        clearPushed(state)
      }
      return
    }

    setPushed(state, subscribedSource, activeSelector, nextSnap, nextSelected)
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

function createSubscribeFn<TSourceValue, TSelected>(
  state: SelectorState<TSourceValue, TSelected>,
  subscribedSource: SelectorSource<TSourceValue>,
): (onStoreChange: () => void) => () => void {
  return (onStoreChange: () => void) =>
    attachSourceListener(state, subscribedSource, onStoreChange)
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

      const pushed = state.pushed
      if (
        pushed !== null &&
        pushed.active &&
        pushed.source === source &&
        pushed.selector === selector &&
        Object.is(pushed.snapshot, snap)
      ) {
        binding.hasSnap = true
        binding.lastSnap = snap
        localSel = pushed.selection
        return localSel as TSelected
      }

      if (
        state.committedSelector === selector &&
        state.committedSource === source &&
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
        state.committedSelector !== undefined &&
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
        setPushed(state, source, selector, latest, nextSelected)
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
