const hasOwn = Object.prototype.hasOwnProperty

/**
 * Creates a stable object that forwards every read to `getTarget()`.
 *
 * `App*` wrappers provide a cell or header through context once, while the
 * instance behind them can change (e.g. `data` is replaced and a keyed
 * `{#each}` reuses the component with a new cell). Reading `getTarget()` inside
 * a reactive scope also tracks the source prop, so consumers update with it.
 *
 * Prototype methods are called with the current instance as `this`, so
 * per-instance memos never see the proxy. The forwarders are cached per key so
 * method identity stays stable across target changes. Keys in `skipForwardKeys`
 * (e.g. registered Svelte components shared on the entity prototype) are
 * returned directly without prototype-method forwarding so component identity
 * remains intact.
 */
export function createLiveProxy<T extends object>(
  getTarget: () => T,
  skipForwardKeys?: Readonly<Record<PropertyKey, boolean>>,
): T {
  let forwarders: Record<PropertyKey, (...args: Array<any>) => any> | undefined

  return new Proxy({} as T, {
    get(_, key) {
      const target = getTarget()
      const value = Reflect.get(target, key, target)
      if (
        typeof value !== 'function' ||
        (skipForwardKeys !== undefined &&
          hasOwn.call(skipForwardKeys, key) &&
          skipForwardKeys[key]) ||
        hasOwn.call(target, key)
      ) {
        return value
      }
      if (!forwarders) {
        forwarders = Object.create(null) as Record<
          PropertyKey,
          (...args: Array<any>) => any
        >
      }
      let forwarder = forwarders[key]
      if (!forwarder) {
        forwarder = function (...args) {
          const current = getTarget() as Record<PropertyKey, any>
          return current[key](...args)
        }
        forwarders[key] = forwarder
      }
      return forwarder
    },
    set(_, key, value) {
      return Reflect.set(getTarget(), key, value)
    },
    has(_, key) {
      return key in getTarget()
    },
    ownKeys() {
      return Reflect.ownKeys(getTarget())
    },
    getOwnPropertyDescriptor(_, key) {
      const descriptor = Reflect.getOwnPropertyDescriptor(getTarget(), key)
      return descriptor && { ...descriptor, configurable: true }
    },
    getPrototypeOf() {
      return Reflect.getPrototypeOf(getTarget())
    },
  })
}
