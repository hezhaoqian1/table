// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { useLayoutEffect, useState } from 'preact/hooks'
import { act } from 'preact/test-utils'
import {
  createPaginatedRowModel,
  stockFeatures,
  tableFeatures,
} from '@tanstack/table-core'
import { createAtom } from '@tanstack/preact-store'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { useTable } from '../../src'
import { isSingleArgSource, preactReactivity } from '../../src/reactivity'
import type {
  ColumnDef,
  OnChangeFn,
  PaginationState,
  RowSelectionState,
} from '@tanstack/table-core'
import type { PreactTable } from '../../src'

type Data = {
  id: string
  title: string
}

const columns: Array<ColumnDef<typeof stockFeatures, Data>> = [
  {
    id: 'id',
    header: 'Id',
    accessorKey: 'id',
    cell: (context) => context.getValue(),
  },
  {
    id: 'title',
    header: 'Title',
    accessorKey: 'title',
    cell: (context) => context.getValue(),
  },
]

const paginatedFeatures = tableFeatures({
  ...stockFeatures,
  paginatedRowModel: createPaginatedRowModel(),
})
const paginatedColumns: Array<ColumnDef<typeof paginatedFeatures, Data>> = [
  {
    id: 'id',
    header: 'Id',
    accessorKey: 'id',
    cell: (context) => context.getValue(),
  },
  {
    id: 'title',
    header: 'Title',
    accessorKey: 'title',
    cell: (context) => context.getValue(),
  },
]

function text(name: string) {
  return screen.getByRole('status', { name }).textContent
}

function click(name: string) {
  fireEvent.click(screen.getByRole('button', { name }))
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

// Adapter contract only: Preact/store ownership, subscriptions, lifecycle, and
// option refreshes. Row-model algorithms remain covered by table-core.
describe('Preact adapter reactivity and lifecycle', () => {
  test('exposes Preact adapter APIs through the returned table surface', () => {
    function TableHarness() {
      const table = useTable(
        {
          data: [{ id: '1', title: 'Title' }],
          features: stockFeatures,
          columns,
          getRowId: (row) => row.id,
        },
        () => null,
      )

      return (
        <output aria-label="Table surface">
          {JSON.stringify({
            hasOptions: 'options' in table,
            hasState: 'state' in table,
            hasRowModel: 'getRowModel' in table,
            hasSubscribe: 'Subscribe' in table,
            hasFlexRender: 'FlexRender' in table,
            keys: Object.keys(table),
          })}
        </output>
      )
    }

    render(<TableHarness />)

    const surface = JSON.parse(text('Table surface')) as {
      hasOptions: boolean
      hasState: boolean
      hasRowModel: boolean
      hasSubscribe: boolean
      hasFlexRender: boolean
      keys: Array<string>
    }

    expect(surface).toEqual({
      hasOptions: true,
      hasState: true,
      hasRowModel: true,
      hasSubscribe: true,
      hasFlexRender: true,
      keys: expect.any(Array),
    })
    expect(surface.keys).toEqual(
      expect.arrayContaining([
        'options',
        'state',
        'Subscribe',
        'FlexRender',
        'getRowModel',
      ]),
    )
  })

  test('updates the paginated row model without invalidating the core row model', () => {
    const data = Array.from({ length: 10 }, (_, index) => ({
      id: String(index),
      title: `Title ${index}`,
    }))
    const coreRowModelCaptor = vi.fn()
    const rowModelCaptor = vi.fn()

    function TableHarness() {
      const [pagination, setPagination] = useState<PaginationState>({
        pageIndex: 0,
        pageSize: 5,
      })
      const table = useTable(
        {
          data,
          features: paginatedFeatures,
          columns: paginatedColumns,
          getRowId: (row) => row.id,
          state: { pagination },
          onPaginationChange: setPagination,
        },
        (state) => state.pagination,
      )
      const coreRowModel = table.getCoreRowModel()
      const rowModel = table.getRowModel()

      coreRowModelCaptor(coreRowModel)
      rowModelCaptor(rowModel)

      return (
        <>
          <output aria-label="Core row IDs">
            {coreRowModel.rows.map((row) => row.id).join(',')}
          </output>
          <output aria-label="Page row IDs">
            {rowModel.rows.map((row) => row.id).join(',')}
          </output>
          <button onClick={() => setPagination({ pageIndex: 0, pageSize: 3 })}>
            Set page size to 3
          </button>
        </>
      )
    }

    render(<TableHarness />)

    expect(text('Core row IDs')).toBe('0,1,2,3,4,5,6,7,8,9')
    expect(text('Page row IDs')).toBe('0,1,2,3,4')

    act(() => {
      click('Set page size to 3')
    })

    expect(text('Core row IDs')).toBe('0,1,2,3,4,5,6,7,8,9')
    expect(text('Page row IDs')).toBe('0,1,2')
    expect(coreRowModelCaptor).toHaveBeenCalledTimes(2)
    expect(rowModelCaptor).toHaveBeenCalledTimes(2)
    expect(coreRowModelCaptor.mock.calls[0]![0]).toBe(
      coreRowModelCaptor.mock.calls[1]![0],
    )
    expect(rowModelCaptor.mock.calls[0]![0].rows).toHaveLength(5)
    expect(rowModelCaptor.mock.calls[1]![0].rows).toHaveLength(3)
  })

  test('bridges external atoms through both Subscribe source overloads', () => {
    const rowSelectionAtom = createAtom<RowSelectionState>({})

    function TableHarness() {
      const table = useTable(
        {
          data: [{ id: '1', title: 'Title' }],
          features: stockFeatures,
          columns,
          getRowId: (row) => row.id,
          atoms: {
            rowSelection: rowSelectionAtom,
          },
        },
        () => null,
      )

      return (
        <>
          <table.Subscribe
            source={table.atoms.rowSelection}
            selector={(selection) => Boolean(selection['1'])}
          >
            {(selected) => (
              <output aria-label="External row selected">
                {String(selected)}
              </output>
            )}
          </table.Subscribe>
          <table.Subscribe source={table.atoms.rowSelection}>
            {(selection) => (
              <output aria-label="External row selection">
                {JSON.stringify(selection)}
              </output>
            )}
          </table.Subscribe>
          <button onClick={() => table.getRow('1').toggleSelected()}>
            Toggle external row
          </button>
        </>
      )
    }

    render(<TableHarness />)

    expect(text('External row selected')).toBe('false')
    expect(text('External row selection')).toBe('{}')

    act(() => {
      rowSelectionAtom.set({ 1: true })
    })

    expect(text('External row selected')).toBe('true')
    expect(text('External row selection')).toBe('{"1":true}')

    act(() => {
      click('Toggle external row')
    })

    expect(rowSelectionAtom.get()).toEqual({})
    expect(text('External row selected')).toBe('false')
    expect(text('External row selection')).toBe('{}')
  })

  test('isolates Subscribe render cycles to each selected dependency', () => {
    const ownerRenderCaptor = vi.fn()
    const selectedRowRenderCaptor = vi.fn<(selected: boolean) => void>()
    const selectionAtomRenderCaptor =
      vi.fn<(state: RowSelectionState) => void>()
    const pageSizeRenderCaptor = vi.fn<(pageSize: number) => void>()

    function TableHarness() {
      ownerRenderCaptor()
      const table = useTable(
        {
          data: [{ id: '1', title: 'Title' }],
          features: stockFeatures,
          columns,
          getRowId: (row) => row.id,
        },
        () => null,
      )

      return (
        <>
          <table.Subscribe
            selector={(state) => Boolean(state.rowSelection['1'])}
          >
            {(selected) => {
              selectedRowRenderCaptor(selected)
              return (
                <output aria-label="Selected row value">
                  {String(selected)}
                </output>
              )
            }}
          </table.Subscribe>
          <table.Subscribe source={table.atoms.rowSelection}>
            {(selection) => {
              selectionAtomRenderCaptor(selection)
              return (
                <output aria-label="Selection atom value">
                  {JSON.stringify(selection)}
                </output>
              )
            }}
          </table.Subscribe>
          <table.Subscribe selector={(state) => state.pagination.pageSize}>
            {(pageSize) => {
              pageSizeRenderCaptor(pageSize)
              return (
                <output aria-label="Subscribed page size">{pageSize}</output>
              )
            }}
          </table.Subscribe>
          <button onClick={() => table.setRowSelection({ 1: true })}>
            Select first row
          </button>
          <button onClick={() => table.setRowSelection({ 1: true, 2: true })}>
            Select second row too
          </button>
          <button onClick={() => table.setPageSize(20)}>
            Set page size to 20
          </button>
        </>
      )
    }

    render(<TableHarness />)

    expect(ownerRenderCaptor).toHaveBeenCalledTimes(1)
    expect(selectedRowRenderCaptor.mock.calls).toEqual([[false]])
    expect(selectionAtomRenderCaptor.mock.calls).toEqual([[{}]])
    expect(pageSizeRenderCaptor.mock.calls).toEqual([[10]])

    act(() => {
      click('Select first row')
    })

    expect(text('Selected row value')).toBe('true')
    expect(text('Selection atom value')).toBe('{"1":true}')
    expect(text('Subscribed page size')).toBe('10')
    expect(ownerRenderCaptor).toHaveBeenCalledTimes(1)
    expect(selectedRowRenderCaptor.mock.calls).toEqual([[false], [true]])
    expect(selectionAtomRenderCaptor.mock.calls).toEqual([[{}], [{ 1: true }]])
    expect(pageSizeRenderCaptor.mock.calls).toEqual([[10]])

    act(() => {
      click('Select second row too')
    })

    expect(text('Selected row value')).toBe('true')
    expect(text('Selection atom value')).toBe('{"1":true,"2":true}')
    expect(ownerRenderCaptor).toHaveBeenCalledTimes(1)
    expect(selectedRowRenderCaptor).toHaveBeenCalledTimes(2)
    expect(selectionAtomRenderCaptor.mock.calls).toEqual([
      [{}],
      [{ 1: true }],
      [{ 1: true, 2: true }],
    ])
    expect(pageSizeRenderCaptor).toHaveBeenCalledTimes(1)

    act(() => {
      click('Set page size to 20')
    })

    expect(text('Subscribed page size')).toBe('20')
    expect(ownerRenderCaptor).toHaveBeenCalledTimes(1)
    expect(selectedRowRenderCaptor).toHaveBeenCalledTimes(2)
    expect(selectionAtomRenderCaptor).toHaveBeenCalledTimes(3)
    expect(pageSizeRenderCaptor.mock.calls).toEqual([[10], [20]])

    act(() => {
      click('Select second row too')
      click('Set page size to 20')
    })

    expect(ownerRenderCaptor).toHaveBeenCalledTimes(1)
    expect(selectedRowRenderCaptor).toHaveBeenCalledTimes(2)
    expect(selectionAtomRenderCaptor).toHaveBeenCalledTimes(3)
    expect(pageSizeRenderCaptor).toHaveBeenCalledTimes(2)
  })

  test('stops root and isolated Preact observers after unmount', () => {
    const rowSelectionAtom = createAtom<RowSelectionState>({})
    const rootStoreSelectorCaptor = vi.fn()
    const isolatedStoreCaptor = vi.fn()
    const captureTable =
      vi.fn<(table: PreactTable<typeof stockFeatures, Data, boolean>) => void>()

    function TableHarness() {
      const table = useTable(
        {
          data: [{ id: '1', title: 'Title' }],
          features: stockFeatures,
          columns,
          getRowId: (row) => row.id,
          atoms: {
            rowSelection: rowSelectionAtom,
          },
        },
        (state) => {
          rootStoreSelectorCaptor({
            rowSelection: state.rowSelection,
            pageSize: state.pagination.pageSize,
          })
          return Boolean(state.rowSelection['1'])
        },
      )

      useLayoutEffect(() => {
        captureTable(table)
      }, [table])

      return (
        <table.Subscribe
          selector={(state) => ({
            selected: Boolean(state.rowSelection['1']),
            pageSize: state.pagination.pageSize,
          })}
        >
          {(snapshot) => {
            isolatedStoreCaptor(snapshot)
            return (
              <output aria-label="Lifecycle selection">
                {String(snapshot.selected)}
              </output>
            )
          }}
        </table.Subscribe>
      )
    }

    const view = render(<TableHarness />)

    act(() => {
      rowSelectionAtom.set({ 1: true })
    })

    expect(text('Lifecycle selection')).toBe('true')

    act(() => {
      view.unmount()
    })

    const rootCallsAfterUnmount = rootStoreSelectorCaptor.mock.calls.length
    const isolatedCallsAfterUnmount = isolatedStoreCaptor.mock.calls.length
    const table = captureTable.mock.lastCall![0]

    act(() => {
      rowSelectionAtom.set({})
      table.setPageSize(25)
    })

    expect(rootStoreSelectorCaptor).toHaveBeenCalledTimes(rootCallsAfterUnmount)
    expect(isolatedStoreCaptor).toHaveBeenCalledTimes(isolatedCallsAfterUnmount)
  })

  test('refreshes data, columns, and table options together on the next render', async () => {
    type DynamicData = {
      id: string
      alternateId: string
      title: string
      status: string
    }

    const initialColumns: Array<ColumnDef<typeof stockFeatures, DynamicData>> =
      [
        { id: 'title', header: 'Title', accessorKey: 'title' },
        { id: 'missing', header: 'Missing', accessorFn: () => undefined },
      ]
    const updatedColumns: Array<ColumnDef<typeof stockFeatures, DynamicData>> =
      [
        { id: 'status', header: 'Status', accessorKey: 'status' },
        { id: 'missing', header: 'Absent', accessorFn: () => undefined },
      ]
    const initialData: Array<DynamicData> = [
      {
        id: '1',
        alternateId: 'alternate-1',
        title: 'Alpha',
        status: 'draft',
      },
    ]
    const updatedData: Array<DynamicData> = [
      {
        id: '2',
        alternateId: 'alternate-2',
        title: 'Beta',
        status: 'ready',
      },
    ]
    const renderCaptor = vi.fn<(version: number) => void>()

    function TableHarness() {
      const [version, setVersion] = useState(0)
      const isUpdated = version === 1
      const table = useTable({
        data: isUpdated ? updatedData : initialData,
        features: stockFeatures,
        columns: isUpdated ? updatedColumns : initialColumns,
        getRowId: isUpdated ? (row) => row.alternateId : (row) => row.id,
        renderFallbackValue: isUpdated
          ? 'updated fallback'
          : 'initial fallback',
        autoResetAll: false,
      })
      const row = table.getRowModel().rows[0]!
      const cells = row.getAllCells()

      renderCaptor(version)

      return (
        <>
          <output aria-label="Dynamic row ID">{row.id}</output>
          <output aria-label="Dynamic column IDs">
            {table
              .getAllLeafColumns()
              .map((column) => column.id)
              .join(',')}
          </output>
          <output aria-label="Dynamic headers">
            {table
              .getAllLeafColumns()
              .map((column) => column.columnDef.header)
              .join(',')}
          </output>
          <output aria-label="Dynamic cell value">
            {String(cells[0]!.getValue())}
          </output>
          <output aria-label="Dynamic fallback">
            {String(cells[1]!.renderValue())}
          </output>
          <button onClick={() => setVersion(1)}>Refresh options</button>
        </>
      )
    }

    render(<TableHarness />)

    expect(text('Dynamic row ID')).toBe('1')
    expect(text('Dynamic column IDs')).toBe('title,missing')
    expect(text('Dynamic headers')).toBe('Title,Missing')
    expect(text('Dynamic cell value')).toBe('Alpha')
    expect(text('Dynamic fallback')).toBe('initial fallback')

    await act(async () => {
      click('Refresh options')
      await Promise.resolve()
    })

    expect(text('Dynamic row ID')).toBe('alternate-2')
    expect(text('Dynamic column IDs')).toBe('status,missing')
    expect(text('Dynamic headers')).toBe('Status,Absent')
    expect(text('Dynamic cell value')).toBe('ready')
    expect(text('Dynamic fallback')).toBe('updated fallback')
    expect(renderCaptor.mock.calls).toEqual([[0], [1]])
  })

  test('table APIs use the latest option callback', () => {
    const firstHandler = vi.fn<OnChangeFn<RowSelectionState>>()
    const secondHandler = vi.fn<OnChangeFn<RowSelectionState>>()

    function CallbackHarness() {
      const [useSecondHandler, setUseSecondHandler] = useState(false)
      const table = useTable(
        {
          data: [{ id: '1', title: 'Title' }],
          features: stockFeatures,
          columns,
          getRowId: (row) => row.id,
          onRowSelectionChange: useSecondHandler ? secondHandler : firstHandler,
        },
        () => null,
      )

      return (
        <>
          <output aria-label="Active selection handler">
            {useSecondHandler ? 'second' : 'first'}
          </output>
          <button onClick={() => table.setRowSelection({ 1: true })}>
            Request row selection
          </button>
          <button onClick={() => setUseSecondHandler(true)}>
            Use second selection handler
          </button>
        </>
      )
    }

    render(<CallbackHarness />)

    act(() => {
      click('Request row selection')
    })

    expect(firstHandler).toHaveBeenCalledTimes(1)
    expect(secondHandler).not.toHaveBeenCalled()

    act(() => {
      click('Use second selection handler')
    })

    expect(text('Active selection handler')).toBe('second')

    act(() => {
      click('Request row selection')
    })

    expect(firstHandler).toHaveBeenCalledTimes(1)
    expect(secondHandler).toHaveBeenCalledTimes(1)
  })

  test('multiplexes readonly-atom subscriptions cleanly across duplicate fns, observer objects, mid-notify add/remove, and full teardown/reattach', () => {
    const reactivity = preactReactivity()
    const base = reactivity.createWritableAtom(0)
    let resolverCalls = 0
    const readonlyAtom = reactivity.createReadonlyAtom(() => {
      resolverCalls++
      return base.get() * 10
    })
    expect(isSingleArgSource(readonlyAtom)).toBe(true)
    expect(isSingleArgSource(base)).toBe(false)

    const calls: Array<string> = []
    const sharedFn = (v: number) => {
      calls.push(`shared:${v}`)
    }

    // 1. Duplicate function references stay independent; double-unsubscribe is idempotent
    const s1 = readonlyAtom.subscribe(sharedFn)
    const s2 = readonlyAtom.subscribe(sharedFn)
    expect(resolverCalls).toBe(1) // single upstream effect regardless of subscriber count

    base.set(1)
    expect(calls).toEqual(['shared:10', 'shared:10'])

    calls.length = 0
    s1.unsubscribe()
    s1.unsubscribe() // idempotent
    base.set(2)
    expect(calls).toEqual(['shared:20'])

    // 2. Observer object preserves `this` binding; empty observer is a safe no-op
    const observer = {
      prefix: 'obs',
      next(v: number) {
        calls.push(`${this.prefix}:${v}`)
      },
    }
    const sObs = readonlyAtom.subscribe(observer)
    const sEmpty = readonlyAtom.subscribe({})

    calls.length = 0
    base.set(3)
    expect(calls).toEqual(['shared:30', 'obs:30'])

    // 3. Mid-notification subscribe (must NOT fire for current emission) & mid-notification unsubscribe
    let lateSub: { unsubscribe: () => void } | undefined
    let midRemoved = false
    const sLateAdder = readonlyAtom.subscribe((v) => {
      calls.push(`adder:${v}`)
      if (!lateSub) {
        lateSub = readonlyAtom.subscribe((lv) => {
          calls.push(`late:${lv}`)
        })
      }
      if (!midRemoved) {
        midRemoved = true
        sVictim.unsubscribe()
      }
    })
    const sVictim = readonlyAtom.subscribe((v) => {
      calls.push(`victim:${v}`)
    })

    calls.length = 0
    base.set(4)
    expect(calls).toEqual(['shared:40', 'obs:40', 'adder:40'])

    // Next emission notifies the newly added late subscriber
    calls.length = 0
    base.set(5)
    expect(calls).toEqual(['shared:50', 'obs:50', 'adder:50', 'late:50'])

    // 4. Full teardown stops upstream evaluation; re-subscribing re-attaches cleanly
    s2.unsubscribe()
    sObs.unsubscribe()
    sEmpty.unsubscribe()
    sLateAdder.unsubscribe()
    lateSub!.unsubscribe()

    const resolverBeforeIdle = resolverCalls
    base.set(6)
    expect(resolverCalls).toBe(resolverBeforeIdle)

    const reattached: Array<number> = []
    const sRe = readonlyAtom.subscribe((v) => reattached.push(v))
    expect(reattached).toEqual([])
    base.set(7)
    expect(reattached).toEqual([70])
    sRe.unsubscribe()
  })

  test('delivers monotonic latest values without stale out-of-order emissions or self-recursion loops on re-entrant writes', () => {
    const reactivity = preactReactivity()
    const base = reactivity.createWritableAtom(0)
    const readonlyAtom = reactivity.createReadonlyAtom(() => base.get() * 10)

    const logZ: Array<number> = []
    const logA: Array<number> = []
    const logB: Array<number> = []
    const logLate: Array<number> = []
    let lateSub: { unsubscribe: () => void } | undefined

    const sZ = readonlyAtom.subscribe((v) => {
      logZ.push(v)
    })
    const sA = readonlyAtom.subscribe((v) => {
      logA.push(v)
      if (v === 10) {
        lateSub = readonlyAtom.subscribe((lv) => {
          logLate.push(lv)
        })
        base.set(2)
      }
    })
    const sB = readonlyAtom.subscribe((v) => {
      logB.push(v)
      if (v === 20) {
        base.set(3)
      }
    })

    base.set(1)

    // No listener ever receives stale 10 after 20/30; values are strictly monotonic
    expect(logZ).toEqual([10, 20, 30])
    expect(logA).toEqual([10, 30])
    expect(logB).toEqual([20])
    expect(logLate).toEqual([30])
    expect(readonlyAtom.get()).toBe(30)

    sZ.unsubscribe()
    sA.unsubscribe()
    sB.unsubscribe()
    lateSub?.unsubscribe()

    // Self-writing listener must not infinitely recurse on its own write
    const selfBase = reactivity.createWritableAtom(0)
    const selfReadonly = reactivity.createReadonlyAtom(() => selfBase.get())
    const selfSeen: Array<number> = []
    const sSelf = selfReadonly.subscribe((v) => {
      selfSeen.push(v)
      if (selfSeen.length < 5) {
        selfBase.set(v + 1)
      }
    })

    selfBase.set(1)
    expect(selfSeen).toEqual([1])
    expect(selfReadonly.get()).toBe(2)
    sSelf.unsubscribe()
  })

  test('handles linked-list cursor unlinks, teardown-reattach re-entrancy, revert writes, external atom re-entrancy, and listener throws cleanly', () => {
    const reactivity = preactReactivity()
    const extAtom = createAtom(0)
    const ro = reactivity.createReadonlyAtom(() => extAtom.get() * 10)

    // 1. Reverse-order mid-dispatch unsubscribe of next+1 (C) then next (B) + self (A), while D still runs
    const log1: Array<string> = []
    let subA!: { unsubscribe: () => void }
    let subB!: { unsubscribe: () => void }
    let subC!: { unsubscribe: () => void }
    let subD!: { unsubscribe: () => void }
    subA = ro.subscribe((v) => {
      log1.push(`A:${v}`)
      subC.unsubscribe()
      subB.unsubscribe()
      subA.unsubscribe()
    })
    subB = ro.subscribe((v) => log1.push(`B:${v}`))
    subC = ro.subscribe((v) => log1.push(`C:${v}`))
    subD = ro.subscribe((v) => log1.push(`D:${v}`))

    extAtom.set(1)
    expect(log1).toEqual(['A:10', 'D:10'])
    subD.unsubscribe()

    // 2. Full teardown + synchronous re-subscribe + re-entrant write inside same listener
    const log2: Array<string> = []
    let sOld!: { unsubscribe: () => void }
    let sNew: { unsubscribe: () => void } | undefined
    sOld = ro.subscribe((v) => {
      log2.push(`old:${v}`)
      sOld.unsubscribe()
      sNew = ro.subscribe((nv) => log2.push(`new:${nv}`))
      extAtom.set(2)
    })

    extAtom.set(10)
    expect(log2).toEqual(['old:100', 'new:20'])
    sNew!.unsubscribe()

    // 3. Re-entrant write + revert back to same value inside listener does not double-emit
    const log3: Array<string> = []
    const s3a = ro.subscribe((v) => {
      log3.push(`3a:${v}`)
      if (v === 30) {
        extAtom.set(99)
        extAtom.set(3)
      }
    })
    const s3b = ro.subscribe((v) => log3.push(`3b:${v}`))
    extAtom.set(3)
    expect(log3).toEqual(['3a:30', '3b:30'])
    s3a.unsubscribe()
    s3b.unsubscribe()

    // 4. External atom re-entrant write is observed by dirty watcher synchronously
    const log4: Array<string> = []
    const s4a = ro.subscribe((v) => {
      log4.push(`4a:${v}`)
      if (v === 40) {
        extAtom.set(5)
      }
    })
    const s4b = ro.subscribe((v) => log4.push(`4b:${v}`))
    extAtom.set(4)
    expect(log4).toEqual(['4a:40', '4b:50'])
    s4a.unsubscribe()
    s4b.unsubscribe()

    // 5. Listener throw cleans up dispatch cursor/dirty state so subsequent emissions succeed
    const log5: Array<string> = []
    let shouldThrow = true
    const s5a = ro.subscribe((v) => {
      if (shouldThrow) {
        shouldThrow = false
        throw new Error('boom')
      }
      log5.push(`5a:${v}`)
    })
    const s5b = ro.subscribe((v) => log5.push(`5b:${v}`))
    expect(() => extAtom.set(6)).toThrow('boom')
    extAtom.set(7)
    expect(log5).toEqual(['5a:70', '5b:70'])
    s5a.unsubscribe()
    s5b.unsubscribe()
  })
})
