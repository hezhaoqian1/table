import { describe, expect, test, vi } from 'vitest'
import { effectScope, nextTick, watchEffect } from 'vue'
import { createAtom, shallow } from '@tanstack/store'
import { vueReactivity } from '../../src/reactivity'

describe('vueReactivity', () => {
  test('creates writable and readonly atoms from Vue refs', async () => {
    const reactivity = vueReactivity()
    const count = reactivity.createWritableAtom(1, { debugName: 'count' })
    const doubled = reactivity.createReadonlyAtom(() => count.get() * 2, {
      debugName: 'doubled',
    })

    expect(count.get()).toBe(1)
    expect(doubled.get()).toBe(2)

    count.set((value) => value + 1)
    await nextTick()

    expect(count.get()).toBe(2)
    expect(doubled.get()).toBe(4)
  })

  test('readonly atoms update when wrapped external TanStack Store atoms update', async () => {
    const reactivity = vueReactivity()
    const external = createAtom(1)
    const wrapped = reactivity.createWritableAtom(external.get(), {
      debugName: 'wrapped',
    })
    reactivity.addSubscription(
      external.subscribe((value) => {
        wrapped.set(value)
      }),
    )
    const doubled = reactivity.createReadonlyAtom(() => wrapped.get() * 2, {
      debugName: 'doubled',
    })

    expect(doubled.get()).toBe(2)

    external.set(2)
    await nextTick()

    expect(doubled.get()).toBe(4)
  })

  test('createReadonlyAtom honors options.compare and suppresses equivalent snapshots', () => {
    const reactivity = vueReactivity()
    const scope = effectScope()
    const source = reactivity.createWritableAtom({ a: 1, b: 10 })
    const subscriber = vi.fn()
    const effectSpy = vi.fn()

    const projected = scope.run(() => {
      const atom = reactivity.createReadonlyAtom(
        () => ({ a: source.get().a }),
        { compare: shallow, debugName: 'projected' },
      )
      atom.subscribe(subscriber)
      watchEffect(() => effectSpy(atom.get()), { flush: 'sync' })
      return atom
    })!

    const firstSnapshot = projected.get()
    expect(firstSnapshot).toEqual({ a: 1 })
    expect(effectSpy).toHaveBeenCalledTimes(1)
    expect(subscriber).toHaveBeenCalledTimes(0)

    // Changing only `b` produces a shallow-equal `{ a: 1 }` snapshot.
    source.set({ a: 1, b: 20 })
    expect(projected.get()).toBe(firstSnapshot)
    expect(effectSpy).toHaveBeenCalledTimes(1)
    expect(subscriber).toHaveBeenCalledTimes(0)

    // Changing `a` produces a distinct snapshot and notifies subscribers.
    source.set({ a: 2, b: 20 })
    expect(projected.get()).toEqual({ a: 2 })
    expect(projected.get()).not.toBe(firstSnapshot)
    expect(effectSpy).toHaveBeenCalledTimes(2)
    expect(subscriber).toHaveBeenCalledTimes(1)

    scope.stop()
  })

  test('createWritableAtom honors options.compare for direct and updater writes', () => {
    const reactivity = vueReactivity()
    const scope = effectScope()
    const subscriber = vi.fn()

    const atom = scope.run(() => {
      const writable = reactivity.createWritableAtom(
        { count: 1 },
        { compare: shallow, debugName: 'writable' },
      )
      writable.subscribe(subscriber)
      return writable
    })!

    const initial = atom.get()
    atom.set({ count: 1 })
    atom.set((prev) => ({ count: prev.count }))
    expect(atom.get()).toBe(initial)
    expect(subscriber).toHaveBeenCalledTimes(0)

    atom.set({ count: 2 })
    expect(atom.get()).toEqual({ count: 2 })
    expect(subscriber).toHaveBeenCalledTimes(1)

    atom.set((prev) => ({ count: prev.count + 1 }))
    expect(atom.get()).toEqual({ count: 3 })
    expect(subscriber).toHaveBeenCalledTimes(2)

    scope.stop()
  })
})
