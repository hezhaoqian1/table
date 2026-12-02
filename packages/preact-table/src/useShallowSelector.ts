import { useEffect, useLayoutEffect, useReducer, useState } from 'preact/hooks'
import { shallow } from '@tanstack/preact-store'
import { isSingleArgSource } from './reactivity'

const useIsomorphicLayoutEffect =
  typeof window === 'undefined' ? useEffect : useLayoutEffect

export type SelectorSource<TValue> = {
  get: () => TValue
  subscribe: (listener: (value: TValue) => void) => {
    unsubscribe: () => void
  }
}

const UNSET_SNAPSHOT: unique symbol = /* @__PURE__ */ Symbol()

function increment(count: number): number {
  return count + 1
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
  // (updated ONLY in layout effect after commit so abandoned renders can never
  // corrupt push-listener filtering).
  committedSource: SelectorSource<TSourceValue> | undefined
  committedSelector: ((state: TSourceValue) => TSelected) | undefined
  committedSnapshot: TSourceValue | typeof UNSET_SNAPSHOT
  committedSelection: TSelected | undefined
  // Lazy push-listener cache — allocated only when a push actually changes
  // the selected value, keeping idle subscribers compact.
  pushed: PushedSelection<TSourceValue, TSelected> | null
  forceUpdate: ((action: number) => void) | null
  unsubscribe: (() => void) | null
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
    forceUpdate: null,
    unsubscribe: null,
  }
}

function selectSnapshot<TSourceValue, TSelected>(
  state: SelectorState<TSourceValue, TSelected>,
  source: SelectorSource<TSourceValue>,
  selector: (state: TSourceValue) => TSelected,
  snap: TSourceValue,
): TSelected {
  const pushed = state.pushed
  if (
    pushed !== null &&
    pushed.active &&
    pushed.source === source &&
    pushed.selector === selector &&
    Object.is(pushed.snapshot, snap)
  ) {
    return pushed.selection as TSelected
  }

  if (
    state.committedSelector === selector &&
    state.committedSource === source &&
    Object.is(state.committedSnapshot, snap)
  ) {
    return state.committedSelection as TSelected
  }

  const next = selector(snap)

  if (
    state.committedSelector !== undefined &&
    (Object.is(state.committedSelection, next) ||
      shallow(state.committedSelection, next))
  ) {
    return state.committedSelection as TSelected
  }

  return next
}

function attachSourceListener<TSourceValue, TSelected>(
  state: SelectorState<TSourceValue, TSelected>,
  subscribedSource: SelectorSource<TSourceValue>,
  forceUpdate: (action: number) => void,
): () => void {
  // Defensive teardown: Preact 11 retains `_renderCallbacks` across an
  // ErrorBoundary-caught throw and can invoke the same `useLayoutEffect` twice
  // in a row on recovery, overwriting its cleanup handle. Ensure at most one
  // upstream subscription is ever active at any time.
  if (state.unsubscribe !== null) {
    state.unsubscribe()
  }

  let active = true
  state.forceUpdate = forceUpdate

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
      forceUpdate(0)
      return
    }

    if (Object.is(state.committedSnapshot, nextSnap)) {
      if (state.pushed !== null && state.pushed.active) {
        clearPushed(state)
      }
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
      // Defer throws (e.g. zombie child before parent unmounts) to Preact's
      // depth-sorted top-down render instead of throwing during store flush.
      clearPushed(state)
      forceUpdate(0)
      return
    }

    const prevSelected = state.committedSelection as TSelected
    if (
      Object.is(prevSelected, nextSelected) ||
      shallow(prevSelected, nextSelected)
    ) {
      // Selected slice unchanged: advance committedSnapshot and skip waking
      // Preact entirely.
      state.committedSnapshot = nextSnap
      if (pushed !== null && pushed.active) {
        clearPushed(state)
      }
      return
    }

    setPushed(state, subscribedSource, activeSelector, nextSnap, nextSelected)
    forceUpdate(0)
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

  const cleanup = () => {
    if (!active) {
      return
    }
    active = false
    if (state.unsubscribe === cleanup) {
      state.unsubscribe = null
    }
    if (state.forceUpdate === forceUpdate) {
      state.forceUpdate = null
    }
    sub.unsubscribe()
  }
  state.unsubscribe = cleanup
  return cleanup
}

function commitSelectorState<TSourceValue, TSelected>(
  state: SelectorState<TSourceValue, TSelected>,
  source: SelectorSource<TSourceValue>,
  selector: (state: TSourceValue) => TSelected,
  renderSnap: TSourceValue,
  selected: TSelected,
): void {
  state.committedSource = source
  state.committedSelector = selector
  state.committedSelection = selected
  state.committedSnapshot = renderSnap
  clearPushed(state)

  const forceUpdate = state.forceUpdate
  if (forceUpdate === null) {
    return
  }

  // Re-check once against live `source.get()` to catch mutations that occurred
  // between render and this commit effect (e.g. an earlier sibling's
  // `useLayoutEffect` on mount, source swap, or selector change where the
  // previous selector filtered out the push).
  const latest = source.get()
  if (!Object.is(latest, renderSnap)) {
    let nextSelected: TSelected
    try {
      nextSelected = selector(latest)
    } catch {
      state.committedSnapshot = UNSET_SNAPSHOT
      clearPushed(state)
      forceUpdate(0)
      return
    }
    if (
      Object.is(selected, nextSelected) ||
      shallow(selected, nextSelected)
    ) {
      state.committedSnapshot = latest
    } else {
      // Guard invariant `selector(committedSnapshot) ≈ committedSelection`:
      // never pair the newer snapshot `latest` with the stale `selected`.
      state.committedSnapshot = UNSET_SNAPSHOT
      setPushed(state, source, selector, latest, nextSelected)
      forceUpdate(0)
    }
  }
}

/**
 * Internal shallow-comparing selector hook tailored for Preact. Filters
 * unchanged projections directly inside the store push listener before
 * scheduling a Preact update, avoiding `@tanstack/preact-store`'s 7-hook
 * `useSyncExternalStore` shim and per-render `useLayoutEffect` snapshot checks
 * when thousands of fine-grained `<Subscribe>` islands share an atom.
 */
export function useShallowSelector<TSourceValue, TSelected>(
  source: SelectorSource<TSourceValue>,
  selector: (state: TSourceValue) => TSelected,
): TSelected {
  const [state] = useState(createSelectorState<TSourceValue, TSelected>)
  const [, forceUpdate] = useReducer(increment, 0)

  const snap = source.get()
  const selected = selectSnapshot(state, source, selector, snap)

  useIsomorphicLayoutEffect(
    () => attachSourceListener(state, source, forceUpdate),
    [state, source, forceUpdate],
  )

  useIsomorphicLayoutEffect(() => {
    commitSelectorState(state, source, selector, snap, selected)
  }, [state, source, selector, snap, selected])

  return selected
}
