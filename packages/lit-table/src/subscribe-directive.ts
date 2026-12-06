import { AsyncDirective, directive } from 'lit/async-directive.js'
import { noChange } from 'lit'
import { isSingleArgSource, shallowEqual } from './reactivity'
import type { Part } from 'lit'
import type { DirectiveResult } from 'lit/async-directive.js'
import type {
  Atom,
  ReadonlyAtom,
  ReadonlyStore,
  Store,
} from '@tanstack/lit-store'

export type SelectionSource<TValue> =
  | Atom<TValue>
  | ReadonlyAtom<TValue>
  | Store<TValue>
  | ReadonlyStore<TValue>

/**
 * A function that selects a specific slice of state from the source.
 * @template TSource - The complete state type from the store/atom.
 * @template TSelected - The extracted or derived state type.
 */
type Selector<TSource, TSelected> = (state: TSource) => TSelected

/**
 * A render function that takes the selected state and returns content
 * (typically a `TemplateResult`) to be rendered by Lit.
 * @template TSelected - The selected state passed into the template.
 */
type TemplateFunction<TSelected> = (value: TSelected) => unknown

/**
 * A simple identity selector used when no specific selection is needed,
 * allowing the directive to subscribe to the entire state of the source.
 * @template T - The type of the state being passed through unchanged.
 */
const identitySelector = <T>(state: T): T => state

/**
 * An asynchronous Lit directive that subscribes to a `@tanstack/lit-store`
 * source and triggers re-renders specifically for the template portion it wraps.
 */
export class SubscribeDirective extends AsyncDirective {
  private _source?: SelectionSource<any>
  private _selector: Selector<any, any> = identitySelector
  private _isIdentity = true
  private _template?: TemplateFunction<any>
  private _subscription?: { unsubscribe: () => void }
  private _hasSelected = false
  private _lastSelected: unknown = undefined
  private _inUpdate = false

  /**
   * Renders the entire state of the source without a selector.
   * @param source - The store or atom to subscribe to.
   * @param template - The render function receiving the full state.
   */
  render<TSource>(
    source: SelectionSource<TSource>,
    template: TemplateFunction<TSource>,
  ): unknown

  /**
   * Renders a specific slice of state derived via a selector function.
   * @param source - The store or atom to subscribe to.
   * @param selector - A function to extract the relevant slice of state.
   * @param template - The render function receiving the selected state slice.
   */
  render<TSource, TSelected>(
    source: SelectionSource<TSource>,
    selector: Selector<TSource, TSelected>,
    template: TemplateFunction<TSelected>,
  ): unknown

  render(
    _source: SelectionSource<any>,
    _selectorOrTemplate: Selector<any, any> | TemplateFunction<any>,
    _template?: TemplateFunction<any>,
  ) {
    /** The actual rendering is handled in the {@link update} method to ensure that template is only evaluated if needed */
    return noChange
  }

  update(
    _part: Part,
    args:
      | [SelectionSource<any>, TemplateFunction<any>]
      | [SelectionSource<any>, Selector<any, any>, TemplateFunction<any>],
  ) {
    const [source, selectorOrTemplate, template] = args
    const isIdentitySubscription = template === undefined

    const selector = isIdentitySubscription
      ? identitySelector
      : (selectorOrTemplate as Selector<any, any>)

    const actualTemplate = isIdentitySubscription
      ? (selectorOrTemplate as TemplateFunction<any>)
      : template

    // Always adopt the latest selector and template closures from the current
    // host render without tearing down the underlying subscription when only an
    // inline arrow selector/template identity changed.
    this._selector = selector
    this._isIdentity = isIdentitySubscription
    this._template = actualTemplate

    if (this._source !== source) {
      this._subscription?.unsubscribe()
      this._subscription = undefined
      this._source = source
      this._hasSelected = false
      this._lastSelected = undefined
    }

    const snapshot = source.get()
    const selected = isIdentitySubscription ? snapshot : selector(snapshot)
    this._lastSelected = selected
    this._hasSelected = true

    if (this.isConnected && !this._subscription) {
      this._inUpdate = true
      try {
        this._subscribe(source)
      } finally {
        this._inUpdate = false
      }
    }

    // Always re-render on host-driven updates, even with an unchanged source
    // and selector: the template may read values that changed without a state
    // notification (e.g. row models after the host received new data).
    return actualTemplate(selected)
  }

  private _isSameSelection(next: unknown): boolean {
    if (!this._hasSelected) {
      return false
    }
    return this._isIdentity
      ? Object.is(this._lastSelected, next)
      : shallowEqual(this._lastSelected, next)
  }

  private _subscribe(source: SelectionSource<any>): void {
    const singleArg = isSingleArgSource(source)
    this._subscription = source.subscribe((pushedValue: unknown) => {
      if (
        this._inUpdate ||
        !this.isConnected ||
        this._source !== source ||
        !this._template
      ) {
        return
      }
      const snapshot = singleArg ? pushedValue : source.get()
      const next = this._isIdentity ? snapshot : this._selector(snapshot)
      if (this._isSameSelection(next)) {
        return
      }
      this._lastSelected = next
      this._hasSelected = true
      this.setValue(this._template(next))
    })
  }

  /** Cleans up the subscription when the directive is removed from the DOM. */
  disconnected() {
    this._subscription?.unsubscribe()
    this._subscription = undefined
  }

  /** Restores the subscription when the directive is re-attached to the DOM. */
  reconnected() {
    if (this._source && !this._subscription) {
      this._inUpdate = true
      try {
        this._subscribe(this._source)
      } finally {
        this._inUpdate = false
      }
      if (this._template) {
        const snapshot = this._source.get()
        const next = this._isIdentity ? snapshot : this._selector(snapshot)
        if (!this._isSameSelection(next)) {
          this._lastSelected = next
          this._hasSelected = true
          this.setValue(this._template(next))
        }
      }
    }
  }
}

/**
 * A Lit directive that subscribes to a source (Store or Atom)
 * and efficiently updates only the wrapped template
 * when the state or selected slice changes.
 * @example
 * ```ts
 * // Without a selector (subscribes to entire state)
 * html`<div>${subscribe(myStore, (state) => html`<span>${state.count}</span>`)}</div>`
 * * // With a selector (only updates when `count` changes)
 * html`<div>${subscribe(myStore, state => state.count, (count) => html`<span>${count}</span>`)}</div>`
 * ```
 */
export const subscribe = /* @__PURE__ */ directive(SubscribeDirective) as {
  /** Subscribes to the entire source state without filtering. */
  <TSource>(
    source: SelectionSource<TSource>,
    template: TemplateFunction<TSource>,
  ): DirectiveResult<typeof SubscribeDirective>

  /**
   * Subscribes to a specific slice of the source state via a selector,
   * preventing unnecessary re-renders when other parts of the state change.
   */
  <TSource, TSelected>(
    source: SelectionSource<TSource>,
    selector: Selector<TSource, TSelected>,
    template: TemplateFunction<TSelected>,
  ): DirectiveResult<typeof SubscribeDirective>
}
