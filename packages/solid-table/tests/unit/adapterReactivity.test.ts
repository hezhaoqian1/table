import { describe, expect, test, vi } from 'vitest'
import {
  batch,
  createEffect,
  createMemo,
  createRoot,
  createSignal,
} from 'solid-js'
import { createStore } from 'solid-js/store'
import { createAtom } from '@tanstack/store'
import { stockFeatures } from '@tanstack/table-core'
import { createTable } from '../../src/createTable'
import type {
  ColumnDef,
  RowSelectionState,
  SortingState,
} from '@tanstack/table-core'

describe('Solid adapter lifecycle and option ownership', () => {
  type Data = { id: string; title: string }
  const idColumn: ColumnDef<typeof stockFeatures, Data> = {
    id: 'id',
    accessorKey: 'id',
  }
  const titleColumn: ColumnDef<typeof stockFeatures, Data> = {
    id: 'title',
    accessorKey: 'title',
  }

  function createEffectTestRoot<T>(setup: () => T) {
    let dispose!: () => void
    const value = createRoot((rootDispose) => {
      dispose = rootDispose
      return setup()
    })
    return { dispose, value }
  }

  test('disposing the owner unsubscribes external atoms and stops reactions', () => {
    const sourceAtom = createAtom<RowSelectionState>({})
    const subscribeSpy = vi.spyOn(sourceAtom, 'subscribe')

    const { dispose, value } = createEffectTestRoot(() => {
      const table = createTable({
        data: [{ id: '1', title: 'Title' }],
        columns: [idColumn, titleColumn],
        features: stockFeatures,
        getRowId: (row) => row.id,
        atoms: {
          rowSelection: sourceAtom,
        },
      })
      const stateCaptor = vi.fn<(state: RowSelectionState) => void>()

      createEffect(() => stateCaptor(table.atoms.rowSelection.get()))

      return { stateCaptor, table }
    })
    const { stateCaptor, table } = value

    expect(subscribeSpy).toHaveBeenCalledTimes(1)

    const subscription = subscribeSpy.mock.results[0]!.value
    const unsubscribeSpy = vi.spyOn(subscription, 'unsubscribe')

    sourceAtom.set({ 1: true })
    expect(stateCaptor.mock.calls).toEqual([[{}], [{ 1: true }]])

    dispose()

    expect(unsubscribeSpy).toHaveBeenCalledTimes(1)

    sourceAtom.set({ 2: true })

    expect(sourceAtom.get()).toEqual({ 2: true })
    expect(table.atoms.rowSelection.get()).toEqual({ 1: true })
    expect(stateCaptor.mock.calls).toEqual([[{}], [{ 1: true }]])

    table.setRowSelection({ 3: true })

    expect(sourceAtom.get()).toEqual({ 2: true })
  })

  test('controlled state can release and reacquire ownership without losing the latest value', () => {
    const { dispose, value } = createEffectTestRoot(() => {
      const [controlledState, setControlledState] = createSignal<{
        rowSelection?: RowSelectionState
      }>({ rowSelection: { 1: true } })
      const table = createTable({
        data: [
          { id: '1', title: 'One' },
          { id: '2', title: 'Two' },
        ],
        columns: [idColumn, titleColumn],
        features: stockFeatures,
        getRowId: (row) => row.id,
        get state() {
          return controlledState()
        },
      })
      const stateCaptor = vi.fn<(state: RowSelectionState) => void>()

      createEffect(() => stateCaptor(table.atoms.rowSelection.get()))

      return { setControlledState, stateCaptor, table }
    })
    const { setControlledState, stateCaptor, table } = value

    try {
      expect(table.atoms.rowSelection.get()).toEqual({ 1: true })

      setControlledState({})
      expect(table.options.state).toEqual({})
      expect(table.atoms.rowSelection.get()).toEqual({ 1: true })

      table.setRowSelection({ 2: true })
      expect(table.atoms.rowSelection.get()).toEqual({ 2: true })

      setControlledState({ rowSelection: { 1: true, 2: true } })
      expect(table.atoms.rowSelection.get()).toEqual({
        1: true,
        2: true,
      })

      table.setRowSelection({})
      expect(table.atoms.rowSelection.get()).toEqual({
        1: true,
        2: true,
      })

      setControlledState({})
      expect(table.atoms.rowSelection.get()).toEqual({})
      expect(stateCaptor.mock.calls).toEqual([
        [{ 1: true }],
        [{ 2: true }],
        [{ 1: true, 2: true }],
        [{}],
      ])
    } finally {
      dispose()
    }
  })

  test('an external atom takes precedence over controlled state and receives table writes', () => {
    const externalAtom = createAtom<RowSelectionState>({ 2: true })
    const { dispose, value } = createEffectTestRoot(() => {
      const [controlledSelection, setControlledSelection] =
        createSignal<RowSelectionState>({ 1: true })
      const table = createTable({
        data: [
          { id: '1', title: 'One' },
          { id: '2', title: 'Two' },
        ],
        columns: [idColumn, titleColumn],
        features: stockFeatures,
        getRowId: (row) => row.id,
        state: {
          get rowSelection() {
            return controlledSelection()
          },
        },
        atoms: {
          rowSelection: externalAtom,
        },
      })
      const stateCaptor = vi.fn<(state: RowSelectionState) => void>()
      const isSelectedCaptor = vi.fn<(selected: boolean) => void>()
      const isSelected = createMemo(() => table.getRow('1').getIsSelected())

      createEffect(() => stateCaptor(table.atoms.rowSelection.get()))
      createEffect(() => isSelectedCaptor(isSelected()))

      return { isSelectedCaptor, setControlledSelection, stateCaptor, table }
    })
    const { isSelectedCaptor, setControlledSelection, stateCaptor, table } =
      value

    try {
      expect(table.atoms.rowSelection.get()).toEqual({ 2: true })

      setControlledSelection({ 1: true, 2: true })
      expect(table.atoms.rowSelection.get()).toEqual({ 2: true })

      externalAtom.set({ 1: true })
      expect(table.atoms.rowSelection.get()).toEqual({ 1: true })

      table.setRowSelection({ 2: true })
      expect(externalAtom.get()).toEqual({ 2: true })
      expect(table.atoms.rowSelection.get()).toEqual({ 2: true })
      expect(stateCaptor.mock.calls).toEqual([
        [{ 2: true }],
        [{ 1: true }],
        [{ 2: true }],
      ])
      expect(isSelectedCaptor.mock.calls).toEqual([[false], [true], [false]])
    } finally {
      dispose()
    }
  })

  test('rapid batched option updates publish only the final data, columns, and option values', () => {
    const { dispose, value } = createEffectTestRoot(() => {
      const [data, setData] = createSignal<Array<Data>>([
        { id: '1', title: 'Initial' },
      ])
      const [columns, setColumns] = createSignal<
        Array<ColumnDef<typeof stockFeatures, Data>>
      >([idColumn])
      const [enableRowSelection, setEnableRowSelection] = createSignal(true)
      const table = createTable({
        features: stockFeatures,
        get data() {
          return data()
        },
        get columns() {
          return columns()
        },
        get enableRowSelection() {
          return enableRowSelection()
        },
        getRowId: (row) => row.id,
      })
      const snapshotCaptor =
        vi.fn<
          (snapshot: {
            canSelect: boolean
            columnIds: Array<string>
            values: Array<unknown>
          }) => void
        >()

      createEffect(() => {
        const row = table.getRowModel().rows[0]!
        snapshotCaptor({
          canSelect: row.getCanSelect(),
          columnIds: table.getAllLeafColumns().map((column) => column.id),
          values: row.getAllCells().map((cell) => cell.getValue()),
        })
      })

      return {
        setColumns,
        setData,
        setEnableRowSelection,
        snapshotCaptor,
      }
    })
    const { setColumns, setData, setEnableRowSelection, snapshotCaptor } = value

    try {
      batch(() => {
        setData([{ id: '2', title: 'Intermediate' }])
        setColumns([idColumn, titleColumn])
        setEnableRowSelection(false)
        setData([{ id: '3', title: 'Final' }])
        setColumns([titleColumn])
      })

      expect(snapshotCaptor.mock.calls).toEqual([
        [
          {
            canSelect: true,
            columnIds: ['id'],
            values: ['1'],
          },
        ],
        [
          {
            canSelect: false,
            columnIds: ['title'],
            values: ['Final'],
          },
        ],
      ])
    } finally {
      dispose()
    }
  })

  test('table APIs use the latest signal-backed option callback', () => {
    createRoot((dispose) => {
      const firstHandler = vi.fn()
      const secondHandler = vi.fn()
      const [onRowSelectionChange, setOnRowSelectionChange] =
        createSignal(firstHandler)
      const table = createTable({
        data: [{ id: '1', title: 'Title' }],
        columns: [idColumn, titleColumn],
        features: stockFeatures,
        getRowId: (row) => row.id,
        get onRowSelectionChange() {
          return onRowSelectionChange()
        },
      })

      table.toggleAllRowsSelected(true)
      expect(firstHandler).toHaveBeenCalledTimes(1)
      expect(secondHandler).not.toHaveBeenCalled()

      setOnRowSelectionChange(() => secondHandler)
      table.toggleAllRowsSelected(false)

      expect(firstHandler).toHaveBeenCalledTimes(1)
      expect(secondHandler).toHaveBeenCalledTimes(1)
      dispose()
    })
  })

  test('repeated controlled state ticks with unchanged slice refs keep options stable and avoid downstream storms', () => {
    const { dispose, value } = createEffectTestRoot(() => {
      const [tick, setTick] = createSignal(0)
      const [sorting] = createSignal<SortingState>([])
      const [rowSelection] = createSignal<RowSelectionState>({})
      let sortingGetterCalls = 0
      let selectionGetterCalls = 0

      const table = createTable({
        data: [
          { id: '1', title: 'One' },
          { id: '2', title: 'Two' },
        ],
        columns: [idColumn, titleColumn],
        features: stockFeatures,
        getRowId: (row) => row.id,
        get state() {
          tick()
          return {
            get sorting() {
              sortingGetterCalls++
              return sorting()
            },
            get rowSelection() {
              selectionGetterCalls++
              return rowSelection()
            },
          }
        },
      })

      const initialOptionsRef = table.options
      const storeCaptor = vi.fn()
      const sortingCaptor = vi.fn()
      const rowModelCaptor = vi.fn()
      const colSizeCaptor = vi.fn()

      createEffect(() => {
        storeCaptor(table.store.get())
      })
      createEffect(() => {
        sortingCaptor(table.atoms.sorting.get())
      })
      createEffect(() => {
        rowModelCaptor(table.getRowModel().rows.length)
      })
      createEffect(() => {
        colSizeCaptor(table.getColumn('id')!.getSize())
      })

      return {
        table,
        initialOptionsRef,
        setTick,
        storeCaptor,
        sortingCaptor,
        rowModelCaptor,
        colSizeCaptor,
        getGetterCounts: () => ({ sortingGetterCalls, selectionGetterCalls }),
      }
    })

    try {
      const beforeCounts = value.getGetterCounts()
      for (let i = 1; i <= 60; i++) {
        value.setTick(i)
      }
      const afterCounts = value.getGetterCounts()

      expect(value.table.options).toBe(value.initialOptionsRef)
      expect(value.storeCaptor).toHaveBeenCalledTimes(1)
      expect(value.sortingCaptor).toHaveBeenCalledTimes(1)
      expect(value.rowModelCaptor).toHaveBeenCalledTimes(1)
      expect(value.colSizeCaptor).toHaveBeenCalledTimes(1)
      // Each tick invokes each slice getter exactly once inside memoizedControlledState
      // without re-triggering table.atoms[key] or column.getSize().
      expect(
        afterCounts.sortingGetterCalls - beforeCounts.sortingGetterCalls,
      ).toBe(60)
      expect(
        afterCounts.selectionGetterCalls - beforeCounts.selectionGetterCalls,
      ).toBe(60)
    } finally {
      dispose()
    }
  })

  test('controlled state transitioning to undefined and explicit undefined slice behave accurately', () => {
    const initialSelection: RowSelectionState = { 1: true }
    const { dispose, value } = createEffectTestRoot(() => {
      const [controlledState, setControlledState] = createSignal<
        { rowSelection?: RowSelectionState } | undefined
      >({ rowSelection: initialSelection })

      const table = createTable({
        data: [
          { id: '1', title: 'One' },
          { id: '2', title: 'Two' },
        ],
        columns: [idColumn, titleColumn],
        features: stockFeatures,
        getRowId: (row) => row.id,
        get state() {
          return controlledState()
        },
      })

      return { table, setControlledState }
    })

    try {
      expect(value.table.atoms.rowSelection.get()).toBe(initialSelection)

      // Returning undefined from `get state()` must NOT fall back to the mount snapshot
      value.setControlledState(undefined)
      expect(value.table.options.state).toBeUndefined()
      expect(value.table.atoms.rowSelection.get()).toBe(initialSelection)

      value.table.setRowSelection({ 2: true })
      expect(value.table.atoms.rowSelection.get()).toEqual({ 2: true })

      // Reacquiring with the exact same initialSelection reference must re-sync baseAtoms
      value.setControlledState({ rowSelection: initialSelection })
      expect(value.table.atoms.rowSelection.get()).toBe(initialSelection)

      // Explicitly passing undefined for a controlled slice resets to initialState ({})
      value.setControlledState({ rowSelection: undefined })
      expect(value.table.atoms.rowSelection.get()).toEqual({})

      value.setControlledState({})
      expect(value.table.atoms.rowSelection.get()).toEqual({})
    } finally {
      dispose()
    }
  })

  test('imperative table.setOptions overrides survive subsequent controlled state updates and store-backed state syncs cleanly', () => {
    const { dispose, value } = createEffectTestRoot(() => {
      const [storeState, setStoreState] = createStore<{
        rowSelection?: RowSelectionState
        sorting?: SortingState
      }>({ rowSelection: { 1: true } })

      const table = createTable({
        data: [
          { id: '1', title: 'One' },
          { id: '2', title: 'Two' },
        ],
        columns: [idColumn, titleColumn],
        features: stockFeatures,
        enableRowSelection: true,
        getRowId: (row) => row.id,
        state: storeState,
      })

      return { table, setStoreState }
    })

    try {
      value.table.setOptions((prev) => ({
        ...prev,
        enableRowSelection: false,
      }))
      expect(value.table.options.enableRowSelection).toBe(false)

      // Updating a controlled slice must not clobber imperative setOptions overrides
      value.setStoreState('sorting', [{ id: 'id', desc: true }])
      expect(value.table.options.enableRowSelection).toBe(false)
      expect(value.table.atoms.sorting.get()).toEqual([
        { id: 'id', desc: true },
      ])
      expect(value.table.atoms.rowSelection.get()).toEqual({ 1: true })

      // Deleting the controlled slice via createStore releases ownership while
      // retaining the last synced controlled value and allowing internal writes
      value.setStoreState('rowSelection', undefined)
      expect(value.table.atoms.rowSelection.get()).toEqual({ 1: true })
      value.table.setRowSelection({ 2: true })
      expect(value.table.atoms.rowSelection.get()).toEqual({ 2: true })
    } finally {
      dispose()
    }
  })
})
