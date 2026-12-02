import { useEffect, useState, useSyncExternalStore } from 'react'
import { shallow } from '@tanstack/react-store'
import { isSingleArgSource } from './reactivity'

export type SelectorSource<TValue> = {
  get: () => TValue
  subscribe: (listener: (value: TValue) => void) => {
    unsubscribe: () => void
  }
}

const UNSET_SNAPSHOT: unique symbol = /* @__PURE__ */ Symbol()

type RenderBinding<TSourceValue, TSelected> = {
  state: SelectorState<TSourceValue, TSelected>
  source: SelectorSource<TSourceValue>
  selector: (state: TSourceValue) => TSelected
  subscribe: (onStoreChange: () => void) => () => void
  getSnapshot: () => TSelected
  hasSnap: boolean
  lastSnap: TSourceValue | undefined
  lastSel: TSelected | undefined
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
  committedSnapshot: TSourceValue | typeof UNSET_SNAPSHOT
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

function createSelectorState<TSourceValue, TSelected>(): SelectorState<
  TSourceValue,
  TSelected
> {
  return {
    committedSource: undefined,
    committedSelector: undefined,
    committedSnapshot: UNSET_SNAPSHOT,
    committedSelection: undefined,
    pushed: null,
    onStoreChange: null,
    committedSubscribe: null,
    pendingSubscribeSource: undefined,
    pendingSubscribe: null,
    cachedBinding: null,
  }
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

function readBindingSnapshot<TSourceValue, TSelected>(
  binding: RenderBinding<TSourceValue, TSelected>,
): TSelected {
  const source = binding.source
  const snap = source.get()
  if (binding.hasSnap && Object.is(binding.lastSnap, snap)) {
    return binding.lastSel as TSelected
  }

  const state = binding.state
  const selector = binding.selector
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
    binding.lastSel = pushed.selection
    return binding.lastSel as TSelected
  }

  if (
    state.committedSelector === selector &&
    state.committedSource === source &&
    Object.is(state.committedSnapshot, snap)
  ) {
    binding.hasSnap = true
    binding.lastSnap = snap
    binding.lastSel = state.committedSelection
    return binding.lastSel as TSelected
  }

  const next = selector(snap)

  if (
    binding.hasSnap &&
    (Object.is(binding.lastSel, next) || shallow(binding.lastSel, next))
  ) {
    binding.lastSnap = snap
    return binding.lastSel as TSelected
  }

  if (
    state.committedSelector !== undefined &&
    (Object.is(state.committedSelection, next) ||
      shallow(state.committedSelection, next))
  ) {
    binding.hasSnap = true
    binding.lastSnap = snap
    binding.lastSel = state.committedSelection
    return binding.lastSel as TSelected
  }

  binding.hasSnap = true
  binding.lastSnap = snap
  binding.lastSel = next
  return next
}

function createRenderBinding<TSourceValue, TSelected>(
  state: SelectorState<TSourceValue, TSelected>,
  source: SelectorSource<TSourceValue>,
  selector: (state: TSourceValue) => TSelected,
  subscribe: (onStoreChange: () => void) => () => void,
): RenderBinding<TSourceValue, TSelected> {
  const binding: RenderBinding<TSourceValue, TSelected> = {
    state,
    source,
    selector,
    subscribe,
    hasSnap: false,
    lastSnap: undefined,
    lastSel: undefined,
    getSnapshot: () => readBindingSnapshot(binding),
  }

  return binding
}

function prepareSelector<TSourceValue, TSelected>(
  state: SelectorState<TSourceValue, TSelected>,
  source: SelectorSource<TSourceValue>,
  selector: (state: TSourceValue) => TSelected,
): RenderBinding<TSourceValue, TSelected> {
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
  const { state, source, selector, subscribe, hasSnap, lastSnap, lastSel } =
    binding
  // When `subscribe` changed (initial mount or source swap), React's
  // `useSyncExternalStore` passive `subscribeToStore` just called
  // `checkIfSnapshotChanged` -> `binding.getSnapshot()` -> `source.get()`
  // immediately before this effect on the same fiber.
  const sameSubscribe = state.committedSubscribe === subscribe
  // Guard invariant `selector(committedSnapshot) ≈ committedSelection`: if
  // `subscribeToStore` / `updateStoreInstance` already advanced `binding.lastSnap`
  // to a newer snapshot whose selection differs from `selected`, never pair that
  // newer snapshot with the stale `selected`.
  const snapMatchesSelected =
    hasSnap && (Object.is(lastSel, selected) || shallow(lastSel, selected))

  state.committedSource = source
  state.committedSelector = selector
  state.committedSubscribe = subscribe
  state.committedSelection = selected
  state.cachedBinding = binding
  state.pendingSubscribeSource = undefined
  state.pendingSubscribe = null
  clearPushed(state)
  if (snapMatchesSelected) {
    state.committedSnapshot = lastSnap as TSourceValue
  } else {
    state.committedSnapshot = UNSET_SNAPSHOT
    if (hasSnap) {
      setPushed(
        state,
        source,
        selector,
        lastSnap as TSourceValue,
        lastSel as TSelected,
      )
    }
  }

  // If the source mutated between render and this passive commit (e.g. a
  // layout effect wrote to the store while selector changed on the same
  // subscription), re-check against the newly committed selector so no
  // update is ever dropped.
  if (sameSubscribe && state.onStoreChange !== null && hasSnap) {
    const latest = source.get()
    if (!Object.is(latest, lastSnap)) {
      let nextSelected: TSelected
      try {
        nextSelected = selector(latest)
      } catch {
        clearPushed(state)
        state.onStoreChange()
        return
      }
      if (
        Object.is(selected, nextSelected) ||
        shallow(selected, nextSelected)
      ) {
        state.committedSnapshot = latest
        clearPushed(state)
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
  const [state] = useState(createSelectorState<TSourceValue, TSelected>)
  const binding = prepareSelector(state, source, selector)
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
