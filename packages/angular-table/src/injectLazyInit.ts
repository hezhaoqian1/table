import {
  DestroyRef,
  assertInInjectionContext,
  inject,
  untracked,
} from '@angular/core'

const notInitializedObject = /* @__PURE__ */ Symbol('notInitializedObject')

export function injectLazyInit<T extends object>(
  initializer: () => T,
  cleanup: (object: T) => void,
): T {
  assertInInjectionContext(injectLazyInit)
  const destroyRef = injectCompatibleDestroyRef()
  let object: T | typeof notInitializedObject = notInitializedObject

  destroyRef.onDestroy(() => {
    if (object !== notInitializedObject) {
      cleanup(object)
    }
  })

  const getObject = () => {
    if (destroyRef.destroyed && object === notInitializedObject) {
      throw new Error(
        '[@tanstack/angular-table] Cannot initialize object after view is destroyed',
      )
    }
    if (object === notInitializedObject) {
      object = untracked(initializer)
    }
    return object
  }

  const proxy: T = new Proxy<T>({} as T, {
    get(_, prop, receiver) {
      const target = getObject()
      return Reflect.get(target, prop, receiver === proxy ? target : receiver)
    },
    set(_, prop, value, receiver) {
      const target = getObject()
      return Reflect.set(
        target,
        prop,
        value,
        receiver === proxy ? target : receiver,
      )
    },
    has(_, prop) {
      return Reflect.has(getObject(), prop)
    },
    ownKeys() {
      return Reflect.ownKeys(getObject())
    },
    getOwnPropertyDescriptor(_, prop) {
      const descriptor = Reflect.getOwnPropertyDescriptor(getObject(), prop)
      return descriptor ? { ...descriptor, configurable: true } : undefined
    },
    defineProperty(_, prop, attributes) {
      return Reflect.defineProperty(getObject(), prop, attributes)
    },
    deleteProperty(_, prop) {
      return Reflect.deleteProperty(getObject(), prop)
    },
    getPrototypeOf() {
      return Reflect.getPrototypeOf(getObject())
    },
  })

  return proxy
}

type CompatibleDestroyRef = DestroyRef & { readonly destroyed: boolean }

function injectCompatibleDestroyRef(): CompatibleDestroyRef {
  const destroyRef = inject(DestroyRef)
  if ('destroyed' in destroyRef) return destroyRef
  return injectLegacyDestroyRef(destroyRef)
}
function injectLegacyDestroyRef(destroyRef: DestroyRef) {
  // Compatibility for Angular version < 20
  let destroyed = false
  destroyRef.onDestroy(() => (destroyed = true))
  return {
    get destroyed() {
      return destroyed
    },
    onDestroy(callback: () => void) {
      if (destroyed) {
        return () => {}
      }
      return destroyRef.onDestroy(callback)
    },
  }
}
