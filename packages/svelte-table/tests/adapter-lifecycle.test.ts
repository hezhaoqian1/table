// @vitest-environment jsdom

import { describe, expect, test, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/svelte'
import { createAtom, shallow } from '@tanstack/svelte-store'
import { stockFeatures } from '@tanstack/table-core'
import { createTable } from '../src/createTable.svelte'
import { svelteReactivity } from '../src/reactivity.svelte'
import CallbackHarness from './fixtures/CallbackHarness.svelte'
import PaginationHarness from './fixtures/PaginationHarness.svelte'
import ReactivityHarness from './fixtures/ReactivityHarness.svelte'
import RuneStateHarness from './fixtures/RuneStateHarness.svelte'
import UncontrolledSizingAndTicksHarness from './fixtures/UncontrolledSizingAndTicksHarness.svelte'
import {
  runControlledStateReconcileCheck,
  runImperativeReconcileCheck,
  runInEffectRoot,
  runSymbolOptionCheck,
  runUntrackedListenerCheck,
} from './fixtures/effect-root-helper.svelte'
import type {
  OnChangeFn,
  RowSelectionState,
  TableState,
} from '@tanstack/table-core'

function outputText(name: string) {
  return screen.getByRole('status', { name }).textContent
}

describe('Svelte adapter lifecycle and reactive options', () => {
  test('unmount stops later external atom reactions', async () => {
    const externalRowSelection = createAtom<RowSelectionState>({ 2: true })
    const selectionCaptor = vi.fn<(selection: RowSelectionState) => void>()
    const { unmount } = render(ReactivityHarness, {
      externalRowSelection,
      selectionCaptor,
    })

    await act()

    expect(outputText('Selected rows')).toBe('{"2":true}')
    expect(selectionCaptor.mock.calls).toEqual([[{ 2: true }]])

    await act(() => externalRowSelection.set({ 1: true }))

    expect(outputText('Selected rows')).toBe('{"1":true}')
    expect(selectionCaptor.mock.calls).toEqual([[{ 2: true }], [{ 1: true }]])

    unmount()

    await act(() => externalRowSelection.set({ 2: true }))

    expect(selectionCaptor.mock.calls).toEqual([[{ 2: true }], [{ 1: true }]])
  })

  test('external atoms take precedence over controlled state and receive table updates', async () => {
    const externalRowSelection = createAtom<RowSelectionState>({ 2: true })
    render(ReactivityHarness, { externalRowSelection })

    expect(outputText('Selected rows')).toBe('{"2":true}')

    await fireEvent.click(
      screen.getByRole('button', { name: 'Control both rows' }),
    )
    expect(outputText('Selected rows')).toBe('{"2":true}')

    await act(() => externalRowSelection.set({ 1: true }))
    expect(outputText('Selected rows')).toBe('{"1":true}')

    await fireEvent.click(
      screen.getByRole('button', { name: 'Select second row' }),
    )
    expect(externalRowSelection.get()).toEqual({ 2: true })
    expect(outputText('Selected rows')).toBe('{"2":true}')
  })

  test('rapid updates publish only the final data, columns, and option values', async () => {
    const snapshotCaptor = vi.fn()
    render(ReactivityHarness, { snapshotCaptor })

    await act()

    expect(snapshotCaptor.mock.calls).toEqual([
      [
        {
          canSelect: true,
          columnIds: ['id'],
          rowIds: ['1', '2'],
          values: ['1'],
        },
      ],
    ])

    await fireEvent.click(
      screen.getByRole('button', { name: 'Publish rapid option updates' }),
    )

    expect(outputText('Row ids')).toBe('4')
    expect(outputText('Column ids')).toBe('title')
    expect(outputText('First row values')).toBe('Final')
    expect(outputText('First row can be selected')).toBe('false')
    expect(snapshotCaptor.mock.calls).toEqual([
      [
        {
          canSelect: true,
          columnIds: ['id'],
          rowIds: ['1', '2'],
          values: ['1'],
        },
      ],
      [
        {
          canSelect: false,
          columnIds: ['title'],
          rowIds: ['4'],
          values: ['Final'],
        },
      ],
    ])
  })

  test('table APIs use the latest rune-backed option callback', async () => {
    const firstHandler = vi.fn<OnChangeFn<RowSelectionState>>()
    const secondHandler = vi.fn<OnChangeFn<RowSelectionState>>()
    render(CallbackHarness, { firstHandler, secondHandler })

    await fireEvent.click(
      screen.getByRole('button', { name: 'Toggle all rows selected' }),
    )
    expect(firstHandler).toHaveBeenCalledOnce()
    expect(secondHandler).not.toHaveBeenCalled()

    await fireEvent.click(
      screen.getByRole('button', { name: 'Use second selection handler' }),
    )
    await fireEvent.click(
      screen.getByRole('button', { name: 'Toggle all rows selected' }),
    )

    expect(firstHandler).toHaveBeenCalledOnce()
    expect(secondHandler).toHaveBeenCalledOnce()
  })

  test('row models react to createTableState-controlled pagination', async () => {
    render(PaginationHarness)

    expect(outputText('Paginated row ids')).toBe('0,1,2,3,4')

    await fireEvent.click(
      screen.getByRole('button', { name: 'Show three rows' }),
    )

    expect(outputText('Paginated row ids')).toBe('0,1,2')
  })

  test('native rune projections only rerun for their tracked dependency', async () => {
    const selectedRowCaptor = vi.fn<(selected: boolean) => void>()
    const selectionCaptor = vi.fn<(selection: RowSelectionState) => void>()
    const stateCaptor =
      vi.fn<(state: TableState<typeof stockFeatures>) => void>()

    render(RuneStateHarness, {
      selectedRowCaptor,
      selectionCaptor,
      stateCaptor,
    })
    await act()

    expect(outputText('Selected first row')).toBe('false')
    expect(outputText('Whole row selection')).toBe('{}')
    expect(selectedRowCaptor.mock.calls).toEqual([[false]])
    expect(selectionCaptor.mock.calls).toEqual([[{}]])
    expect(stateCaptor).toHaveBeenCalledTimes(1)

    await fireEvent.click(
      screen.getByRole('button', { name: 'Select first row' }),
    )

    expect(selectedRowCaptor.mock.calls).toEqual([[false], [true]])
    expect(selectionCaptor.mock.calls).toEqual([[{}], [{ 1: true }]])
    expect(stateCaptor).toHaveBeenCalledTimes(2)

    await fireEvent.click(
      screen.getByRole('button', { name: 'Select second row too' }),
    )

    expect(outputText('Selected first row')).toBe('true')
    expect(outputText('Whole row selection')).toBe('{"1":true,"2":true}')
    expect(selectedRowCaptor).toHaveBeenCalledTimes(2)
    expect(selectionCaptor.mock.calls).toEqual([
      [{}],
      [{ 1: true }],
      [{ 1: true, 2: true }],
    ])
    expect(stateCaptor).toHaveBeenCalledTimes(3)

    await fireEvent.click(
      screen.getByRole('button', { name: 'Set unrelated page size' }),
    )

    expect(selectedRowCaptor).toHaveBeenCalledTimes(2)
    expect(selectionCaptor).toHaveBeenCalledTimes(3)
    expect(stateCaptor).toHaveBeenCalledTimes(4)
    expect(stateCaptor.mock.lastCall?.[0].pagination.pageSize).toBe(20)

    await fireEvent.click(
      screen.getByRole('button', { name: 'Publish same selection' }),
    )

    expect(selectedRowCaptor).toHaveBeenCalledTimes(2)
    expect(selectionCaptor).toHaveBeenCalledTimes(3)
    expect(stateCaptor).toHaveBeenCalledTimes(4)
  })

  test('uncontrolled baseAtoms column sizing updates DOM reactively, keeps raw data unproxied, and gates unchanged controlled ticks', async () => {
    const colSizeCaptor = vi.fn<(size: number) => void>()
    const storeCaptor = vi.fn<(state: unknown) => void>()
    const sortingCaptor = vi.fn()
    let readyInfo:
      | {
          rawData: Array<{ id: string; title: string }>
          uncontrolledTable: any
          controlledTable: any
        }
      | undefined

    render(UncontrolledSizingAndTicksHarness, {
      colSizeCaptor,
      storeCaptor,
      sortingCaptor,
      onTableReady: (info) => {
        readyInfo = info
      },
    })
    await act()

    // 1. `$state.raw` preserves raw data identity (no deep Svelte Proxy on 100k rows)
    expect(readyInfo).toBeDefined()
    expect(readyInfo!.uncontrolledTable.options.data).toBe(readyInfo!.rawData)

    // 2. Uncontrolled `column.getSize()` / `header.getSize()` / `table.getTotalSize()`
    // read `table.baseAtoms.columnSizing` and MUST update DOM reactively.
    expect(outputText('Uncontrolled col size')).toBe('100')
    expect(outputText('Uncontrolled header size')).toBe('100')
    expect(outputText('Uncontrolled total size')).toBe('250')
    expect(
      (screen.getByTestId('uncontrolled-col') as HTMLElement).style.width,
    ).toBe('100px')

    await fireEvent.click(
      screen.getByRole('button', { name: 'Resize id to 240' }),
    )

    expect(outputText('Uncontrolled col size')).toBe('240')
    expect(outputText('Uncontrolled header size')).toBe('240')
    expect(outputText('Uncontrolled total size')).toBe('390')
    expect(
      (screen.getByTestId('uncontrolled-col') as HTMLElement).style.width,
    ).toBe('240px')

    // 3. Controlled ticks with unchanged slices do not rewrite table.options or trigger subscribers.
    expect(colSizeCaptor).toHaveBeenCalledTimes(1)
    expect(storeCaptor).toHaveBeenCalledTimes(1)
    expect(sortingCaptor).toHaveBeenCalledTimes(1)

    const initialOptions = readyInfo!.controlledTable.options
    readyInfo!.controlledTable.setOptions((prev: any) => ({
      ...prev,
      debugTable: true,
    }))
    const overriddenOptions = readyInfo!.controlledTable.options
    expect(overriddenOptions).not.toBe(initialOptions)
    await act()

    const tickButton = screen.getByRole('button', { name: 'Bump tick' })
    for (let i = 0; i < 10; i++) {
      await fireEvent.click(tickButton)
    }

    expect(outputText('Tick count')).toBe('10')
    expect(readyInfo!.controlledTable.options).toBe(overriddenOptions)
    expect(readyInfo!.controlledTable.options.debugTable).toBe(true)
    expect(storeCaptor).toHaveBeenCalledTimes(1)
    expect(sortingCaptor).toHaveBeenCalledTimes(1)

    // Genuine controlled slice update propagates immediately.
    await fireEvent.click(screen.getByRole('button', { name: 'Sort desc' }))
    expect(outputText('Controlled sorting')).toBe('[{"id":"id","desc":true}]')
    expect(sortingCaptor).toHaveBeenCalledTimes(2)
    expect(storeCaptor).toHaveBeenCalledTimes(2)

    // Explicit `undefined` slice blocks internal writes; transitioning `state` to `undefined` releases ownership.
    await fireEvent.click(
      screen.getByRole('button', { name: 'Set undefined slice' }),
    )
    await fireEvent.click(
      screen.getByRole('button', { name: 'Toggle controlled selection' }),
    )
    expect(outputText('Controlled selection')).toBe('{}')

    await fireEvent.click(
      screen.getByRole('button', { name: 'Set undefined state' }),
    )
    expect(outputText('Controlled selection')).toBe('{"1":true}')
  })

  test('svelteReactivity honors options.compare on readonly and writable atoms', () => {
    const reactivity = svelteReactivity()
    const writableSub = vi.fn()
    const source = reactivity.createWritableAtom(
      { a: 1, b: 10 },
      { compare: shallow, debugName: 'source' },
    )
    source.subscribe(writableSub)

    const initialSource = source.get()
    source.set({ a: 1, b: 10 })
    source.set((prev) => ({ a: prev.a, b: prev.b }))
    expect(source.get()).toBe(initialSource)
    expect(writableSub).toHaveBeenCalledTimes(0)

    const projected = reactivity.createReadonlyAtom(
      () => ({ a: source.get().a }),
      { compare: shallow, debugName: 'projected' },
    )
    const firstProjection = projected.get()
    expect(firstProjection).toEqual({ a: 1 })

    source.set({ a: 1, b: 20 })
    expect(writableSub).toHaveBeenCalledTimes(1)
    expect(projected.get()).toBe(firstProjection)

    source.set({ a: 2, b: 20 })
    expect(writableSub).toHaveBeenCalledTimes(2)
    expect(projected.get()).toEqual({ a: 2 })
    expect(projected.get()).not.toBe(firstProjection)
  })

  test('synchronous $effect.root disposal immediately unsubscribes external atoms and writable listeners run untracked', () => {
    const externalAtom = createAtom<RowSelectionState>({ 1: true })
    let unsubscribedCount = 0
    const origSubscribe = externalAtom.subscribe.bind(externalAtom)
    const subscribeSpy = vi
      .spyOn(externalAtom, 'subscribe')
      .mockImplementation((observerOrNext: any) => {
        const sub = origSubscribe(observerOrNext)
        return {
          unsubscribe: () => {
            unsubscribedCount += 1
            sub.unsubscribe()
          },
        }
      })

    const cleanup = runInEffectRoot(() => {
      createTable({
        data: [{ id: '1' }],
        columns: [{ id: 'id', accessorKey: 'id' }],
        features: stockFeatures,
        getRowId: (row) => row.id,
        atoms: { rowSelection: externalAtom },
      })
    })

    expect(subscribeSpy).toHaveBeenCalledTimes(1)
    expect(unsubscribedCount).toBe(0)

    // Synchronous disposal before any microtask flush must still unsubscribe immediately.
    cleanup()
    expect(unsubscribedCount).toBe(1)

    // Synchronous listeners invoked by `writable.set(...)` inside an `$effect`
    // must run inside `untrack` so runes read by listeners are not tracked by the caller.
    const reactivity = svelteReactivity()
    const writable = reactivity.createWritableAtom(0, { debugName: 'counter' })
    const check = runUntrackedListenerCheck(writable)
    try {
      expect(check.effectRuns).toBe(1)
      check.bumpSibling()
      expect(check.effectRuns).toBe(1)
    } finally {
      check.cleanup()
    }
  })

  test('syncs reactive enumerable Symbol-keyed table options and skips non-enumerable symbols', () => {
    const symCheck = runSymbolOptionCheck()
    try {
      expect(symCheck.readOption()).toBe('v1')
      expect(symCheck.getHiddenGetterCalls()).toBe(0)
      expect(symCheck.hasHiddenOption()).toBe(false)
      symCheck.updateTag('v2')
      expect(symCheck.readOption()).toBe('v2')
      expect(symCheck.getHiddenGetterCalls()).toBe(0)
      expect(symCheck.hasHiddenOption()).toBe(false)
    } finally {
      symCheck.cleanup()
    }
  })

  test('reconciles owned reactive options after imperative table.setOptions while preserving unrelated overrides', () => {
    const check = runImperativeReconcileCheck()
    try {
      expect(check.readData()).toBe(check.d1)

      check.setDebugTable()
      const afterUnrelated = check.readOptionsRef()
      check.bumpTick()
      expect(check.readOptionsRef()).toBe(afterUnrelated)
      expect(check.readDebugTable()).toBe(true)

      check.overwriteData()
      expect(check.readData()).toBe(check.d2)
      check.bumpTick()
      expect(check.readData()).toBe(check.d1)
      expect(check.readDebugTable()).toBe(true)
    } finally {
      check.cleanup()
    }
  })

  test('reconciles undefined controlled slices and drops extra imperative state slices on next tick', () => {
    const check = runControlledStateReconcileCheck()
    try {
      check.overwriteToEmptyStateAndSort()
      expect(check.readSorting()).toEqual([{ id: 'id', desc: true }])

      check.bumpTick()
      expect(check.hasOwnSortingState()).toBe(true)
      expect(check.readSorting()).toEqual([])

      check.addExtraControlledSelection()
      expect(check.hasOwnSelectionState()).toBe(true)

      check.bumpTick()
      expect(check.hasOwnSelectionState()).toBe(false)
    } finally {
      check.cleanup()
    }
  })
})
