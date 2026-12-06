import { flushSync } from 'svelte'
import { stockFeatures } from '@tanstack/table-core'
import { createTable } from '../../src/createTable.svelte'
import type { Atom } from '@tanstack/svelte-store'
import type { TableOptions } from '@tanstack/table-core'

export function runInEffectRoot(fn: () => void): () => void {
  return $effect.root(fn)
}

export function runSymbolOptionCheck(): {
  readOption: () => unknown
  hasHiddenOption: () => boolean
  getHiddenGetterCalls: () => number
  updateTag: (next: string) => void
  cleanup: () => void
} {
  const optSym = Symbol('svelteOptTag')
  const hiddenSym = Symbol('svelteHiddenTag')
  let tag = $state('v1')
  let hiddenGetterCalls = 0
  let tableRef!: ReturnType<
    typeof createTable<typeof stockFeatures, { id: string }>
  >

  const rawOpts = {
    data: [{ id: '1' }],
    columns: [{ id: 'id', accessorKey: 'id' }],
    features: stockFeatures,
    get [optSym]() {
      return tag
    },
  }
  Object.defineProperty(rawOpts, hiddenSym, {
    enumerable: false,
    configurable: true,
    get() {
      hiddenGetterCalls += 1
      return 'secret'
    },
  })

  const cleanup = $effect.root(() => {
    tableRef = createTable(
      rawOpts as unknown as TableOptions<typeof stockFeatures, { id: string }>,
    )
  })

  flushSync()

  return {
    readOption: () =>
      (tableRef.options as unknown as Record<symbol, unknown>)[optSym],
    hasHiddenOption: () =>
      Object.prototype.hasOwnProperty.call(tableRef.options, hiddenSym),
    getHiddenGetterCalls: () => hiddenGetterCalls,
    updateTag: (next: string) => {
      tag = next
      flushSync()
    },
    cleanup,
  }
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

export function runImperativeReconcileCheck(): {
  readData: () => unknown
  readOptionsRef: () => unknown
  readDebugTable: () => unknown
  setDebugTable: () => void
  overwriteData: () => void
  bumpTick: () => void
  d1: Array<{ id: string }>
  d2: Array<{ id: string }>
  cleanup: () => void
} {
  const d1 = [{ id: '1' }]
  const d2 = [{ id: '2' }]
  let tick = $state(0)
  let tableRef!: ReturnType<
    typeof createTable<typeof stockFeatures, { id: string }>
  >

  const cleanup = $effect.root(() => {
    tableRef = createTable({
      get data() {
        void tick
        return d1
      },
      columns: [{ id: 'id', accessorKey: 'id' }],
      features: stockFeatures,
    })
  })

  flushSync()

  return {
    readData: () => tableRef.options.data,
    readOptionsRef: () => tableRef.options,
    readDebugTable: () => tableRef.options.debugTable,
    setDebugTable: () => {
      tableRef.setOptions((prev) => ({ ...prev, debugTable: true }))
    },
    overwriteData: () => {
      tableRef.setOptions((prev) => ({ ...prev, data: d2 }))
    },
    bumpTick: () => {
      tick += 1
      flushSync()
    },
    d1,
    d2,
    cleanup,
  }
}

export function runControlledStateReconcileCheck(): {
  overwriteToEmptyStateAndSort: () => void
  addExtraControlledSelection: () => void
  bumpTick: () => void
  hasOwnSortingState: () => boolean
  readSorting: () => unknown
  hasOwnSelectionState: () => boolean
  cleanup: () => void
} {
  let tick = $state(0)
  let tableRef!: ReturnType<
    typeof createTable<typeof stockFeatures, { id: string }>
  >

  const cleanup = $effect.root(() => {
    tableRef = createTable({
      data: [{ id: '1' }],
      columns: [{ id: 'id', accessorKey: 'id' }],
      features: stockFeatures,
      getRowId: (row) => row.id,
      state: {
        get sorting() {
          void tick
          return undefined
        },
      } as unknown as TableOptions<typeof stockFeatures, { id: string }>['state'],
    })
  })

  flushSync()

  return {
    overwriteToEmptyStateAndSort: () => {
      tableRef.setOptions((prev) => ({ ...prev, state: {} }))
      tableRef.setSorting([{ id: 'id', desc: true }])
    },
    addExtraControlledSelection: () => {
      tableRef.setOptions((prev) => ({
        ...prev,
        state: {
          sorting: undefined,
          rowSelection: { 1: true },
        } as unknown as TableOptions<typeof stockFeatures, { id: string }>['state'],
      }))
    },
    bumpTick: () => {
      tick += 1
      flushSync()
    },
    hasOwnSortingState: () =>
      Object.prototype.hasOwnProperty.call(
        tableRef.options.state ?? {},
        'sorting',
      ),
    readSorting: () => tableRef.atoms.sorting.get(),
    hasOwnSelectionState: () =>
      Object.prototype.hasOwnProperty.call(
        tableRef.options.state ?? {},
        'rowSelection',
      ),
    cleanup,
  }
}
