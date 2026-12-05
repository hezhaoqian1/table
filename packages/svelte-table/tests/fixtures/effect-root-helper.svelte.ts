import { flushSync } from 'svelte'
import type { Atom } from '@tanstack/svelte-store'

export function runInEffectRoot(fn: () => void): () => void {
  return $effect.root(fn)
}

export function runUntrackedListenerCheck(
  writable: Atom<number>,
): { effectRuns: number; bumpSibling: () => void; cleanup: () => void } {
  let sibling = $state(0)
  let trigger = $state(0)
  let effectRuns = 0

  const sub = writable.subscribe(() => {
    // Reading another rune inside a synchronous atom listener must NOT be
    // tracked by an effect that called `writable.set(...)`.
    void sibling
  })

  const cleanupRoot = $effect.root(() => {
    $effect(() => {
      const current = trigger
      effectRuns += 1
      writable.set(current + 1)
    })
  })

  flushSync()

  return {
    get effectRuns() {
      return effectRuns
    },
    bumpSibling: () => {
      sibling += 1
      flushSync()
    },
    cleanup: () => {
      cleanupRoot()
      sub.unsubscribe()
    },
  }
}
