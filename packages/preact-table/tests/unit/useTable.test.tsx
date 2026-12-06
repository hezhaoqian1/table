import { cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { Component } from 'preact'
import { memo } from 'preact/compat'
import { useLayoutEffect, useState } from 'preact/hooks'
import { act } from 'preact/test-utils'
import {
  columnFilteringFeature,
  constructTable,
  createPaginatedRowModel,
  globalFilteringFeature,
  rowPaginationFeature,
  tableFeatures,
} from '@tanstack/table-core'
import { table_setOptions } from '@tanstack/table-core/static-functions'
import { createAtom } from '@tanstack/preact-store'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { preactReactivity } from '../../src/reactivity'
import { useTable } from '../../src/useTable'
import type { ColumnDef, PaginationState } from '@tanstack/table-core'
import type { PreactTable } from '../../src/useTable'

const features = tableFeatures({
  rowPaginationFeature,
  paginatedRowModel: createPaginatedRowModel(),
})

type TestRow = {
  id: number
}

const data: ReadonlyArray<TestRow> = Array.from({ length: 100 }, (_, id) => ({
  id,
}))
const columns: ReadonlyArray<ColumnDef<typeof features, TestRow>> = []

function text(name: string) {
  return screen.getByRole('status', { name }).textContent
}

function clickButton(name = 'Next page') {
  fireEvent.click(screen.getByRole('button', { name }))
}

type NullSelectedTable = PreactTable<typeof features, TestRow, null>

const IsolatedPaginationSubscriber = memo(
  function IsolatedPaginationSubscriber({
    Subscribe,
  }: {
    Subscribe: NullSelectedTable['Subscribe']
  }) {
    return (
      <Subscribe selector={(state) => state.pagination.pageIndex}>
        {(pageIndex) => (
          <output aria-label="Isolated page index">{pageIndex}</output>
        )}
      </Subscribe>
    )
  },
)

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('useTable controlled state', () => {
  it('renders each controlled update in a single pass with consistent reads', () => {
    const renderSnapshots: Array<{
      controlled: number
      selected: number
      atom: number
      store: number
      firstRow: number
    }> = []

    function ControlledPaginationHarness() {
      const [pagination, setPagination] = useState<PaginationState>({
        pageIndex: 0,
        pageSize: 10,
      })
      const table = useTable(
        {
          features,
          columns,
          data,
          state: {
            pagination,
          },
          onPaginationChange: setPagination,
        },
        (state) => state.pagination,
      )

      renderSnapshots.push({
        controlled: pagination.pageIndex,
        selected: table.state.pageIndex,
        atom: table.atoms.pagination.get().pageIndex,
        store: table.store.get().pagination.pageIndex,
        firstRow: table.getRowModel().rows[0]?.original.id ?? -1,
      })

      return <button onClick={() => table.nextPage()}>Next page</button>
    }

    render(<ControlledPaginationHarness />)
    expect(renderSnapshots).toHaveLength(1)

    act(() => {
      clickButton()
    })
    // One render pass per controlled update: the root subscription must not
    // forward the post-commit publication back into the owner.
    expect(renderSnapshots).toHaveLength(2)

    act(() => {
      clickButton()
    })
    expect(renderSnapshots).toHaveLength(3)

    // Controlled prop, selected state, slice atom, aggregate store, and the
    // row model agree within every render pass.
    expect(
      renderSnapshots.every(
        ({ controlled, selected, atom, store, firstRow }) =>
          controlled === selected &&
          selected === atom &&
          atom === store &&
          firstRow === controlled * 10,
      ),
    ).toBe(true)
    expect(renderSnapshots).toEqual([
      {
        controlled: 0,
        selected: 0,
        atom: 0,
        store: 0,
        firstRow: 0,
      },
      {
        controlled: 1,
        selected: 1,
        atom: 1,
        store: 1,
        firstRow: 10,
      },
      {
        controlled: 2,
        selected: 2,
        atom: 2,
        store: 2,
        firstRow: 20,
      },
    ])
  })

  it('notifies external store subscribers exactly once per controlled update, after commit', () => {
    let latestTable:
      PreactTable<typeof features, TestRow, PaginationState> | undefined
    let harnessRenderCount = 0

    function PublicationHarness() {
      harnessRenderCount++
      const [pagination, setPagination] = useState<PaginationState>({
        pageIndex: 0,
        pageSize: 10,
      })
      const table = useTable(
        {
          features,
          columns,
          data,
          state: {
            pagination,
          },
          onPaginationChange: setPagination,
        },
        (state) => state.pagination,
      )
      latestTable = table

      return <button onClick={() => table.nextPage()}>Next page</button>
    }

    render(<PublicationHarness />)

    const notifications: Array<number> = []
    const subscription = latestTable!.store.subscribe((state) => {
      notifications.push(state.pagination.pageIndex)
    })

    act(() => {
      clickButton()
    })

    // The unfiltered public store still publishes the committed snapshot for
    // isolated consumers, without re-rendering the owner a second time.
    expect(notifications).toEqual([1])
    expect(harnessRenderCount).toBe(2)

    subscription.unsubscribe()
  })

  it('still re-renders for uncontrolled internal updates', () => {
    let harnessRenderCount = 0

    function UncontrolledHarness() {
      harnessRenderCount++
      const table = useTable(
        {
          features,
          columns,
          data,
        },
        (state) => state.pagination.pageIndex,
      )

      return (
        <>
          <output aria-label="Uncontrolled page index">{table.state}</output>
          <button onClick={() => table.nextPage()}>Next page</button>
        </>
      )
    }

    render(<UncontrolledHarness />)
    expect(harnessRenderCount).toBe(1)
    expect(text('Uncontrolled page index')).toBe('0')

    act(() => {
      clickButton()
    })

    expect(harnessRenderCount).toBe(2)
    expect(text('Uncontrolled page index')).toBe('1')
  })

  it('releases and reacquires ownership when the controlled slice is omitted', () => {
    let harnessRenderCount = 0

    function OwnershipHarness() {
      harnessRenderCount++
      const [controlled, setControlled] = useState(true)
      const [pagination] = useState<PaginationState>({
        pageIndex: 5,
        pageSize: 10,
      })
      const table = useTable(
        {
          features,
          columns,
          data,
          state: controlled ? { pagination } : {},
        },
        (state) => state.pagination,
      )

      return (
        <>
          <output aria-label="Ownership page index">
            {table.state.pageIndex}
          </output>
          <button onClick={() => setControlled((value) => !value)}>
            Toggle ownership
          </button>
          <button onClick={() => table.nextPage()}>Next page</button>
        </>
      )
    }

    render(<OwnershipHarness />)

    expect(text('Ownership page index')).toBe('5')
    expect(harnessRenderCount).toBe(1)

    act(() => {
      clickButton('Toggle ownership')
    })

    expect(text('Ownership page index')).toBe('5')
    expect(harnessRenderCount).toBe(2)

    act(() => {
      clickButton()
    })

    expect(text('Ownership page index')).toBe('6')
    expect(harnessRenderCount).toBe(3)

    act(() => {
      clickButton('Toggle ownership')
    })

    expect(text('Ownership page index')).toBe('5')
    expect(harnessRenderCount).toBe(4)

    act(() => {
      clickButton()
    })

    expect(text('Ownership page index')).toBe('5')
    expect(harnessRenderCount).toBe(4)
  })

  it('invalidates an isolated subscriber when the controlled slice is omitted', () => {
    function OwnershipReleaseHarness() {
      const [controlled, setControlled] = useState(true)
      const [pagination] = useState<PaginationState>({
        pageIndex: 5,
        pageSize: 10,
      })
      const table = useTable(
        {
          features,
          columns,
          data,
          state: controlled ? { pagination } : {},
        },
        () => null,
      )

      return (
        <>
          <table.Subscribe selector={(state) => state.pagination.pageIndex}>
            {(pageIndex) => (
              <output aria-label="Isolated page index">{pageIndex}</output>
            )}
          </table.Subscribe>
          <button onClick={() => table.nextPage()}>Change base</button>
          <button onClick={() => setControlled(false)}>Release control</button>
        </>
      )
    }

    render(<OwnershipReleaseHarness />)

    expect(text('Isolated page index')).toBe('5')

    act(() => {
      clickButton('Change base')
    })

    expect(text('Isolated page index')).toBe('5')

    act(() => {
      clickButton('Release control')
    })

    expect(text('Isolated page index')).toBe('6')
  })

  it('gives an external atom precedence over controlled state and writes back to it', () => {
    const paginationAtom = createAtom<PaginationState>({
      pageIndex: 3,
      pageSize: 10,
    })

    function ExternalAtomHarness() {
      const [pagination, setPagination] = useState<PaginationState>({
        pageIndex: 0,
        pageSize: 10,
      })
      const table = useTable(
        {
          features,
          columns,
          data,
          state: { pagination },
          atoms: {
            pagination: paginationAtom,
          },
        },
        (state) => state.pagination.pageIndex,
      )

      return (
        <>
          <output aria-label="External page index">{table.state}</output>
          <button
            onClick={() =>
              setPagination({
                pageIndex: 7,
                pageSize: 10,
              })
            }
          >
            Change controlled page
          </button>
          <button onClick={() => table.nextPage()}>Next page</button>
        </>
      )
    }

    render(<ExternalAtomHarness />)

    expect(text('External page index')).toBe('3')

    act(() => {
      clickButton('Change controlled page')
    })

    expect(text('External page index')).toBe('3')
    expect(paginationAtom.get().pageIndex).toBe(3)

    act(() => {
      clickButton()
    })

    expect(paginationAtom.get().pageIndex).toBe(4)
    expect(text('External page index')).toBe('4')
  })

  it('keeps the owner stable when an update misses its selected slice', () => {
    let harnessRenderCount = 0

    function SelectedPageIndexHarness() {
      harnessRenderCount++
      const table = useTable(
        {
          features,
          columns,
          data,
        },
        (state) => state.pagination.pageIndex,
      )

      return (
        <>
          <output aria-label="Selected page index">{table.state}</output>
          <table.Subscribe selector={(state) => state.pagination.pageSize}>
            {(pageSize) => (
              <output aria-label="Isolated page size">{pageSize}</output>
            )}
          </table.Subscribe>
          <button onClick={() => table.setPageSize(20)}>
            Set page size to 20
          </button>
          <button onClick={() => table.nextPage()}>Next page</button>
        </>
      )
    }

    render(<SelectedPageIndexHarness />)

    expect(harnessRenderCount).toBe(1)
    expect(text('Selected page index')).toBe('0')
    expect(text('Isolated page size')).toBe('10')

    act(() => {
      clickButton('Set page size to 20')
    })

    expect(harnessRenderCount).toBe(1)
    expect(text('Selected page index')).toBe('0')
    expect(text('Isolated page size')).toBe('20')

    act(() => {
      clickButton()
    })

    expect(harnessRenderCount).toBe(2)
    expect(text('Selected page index')).toBe('1')
  })

  it('publishes the final value after rapid controlled updates', () => {
    function RapidUpdateHarness() {
      const [pagination, setPagination] = useState<PaginationState>({
        pageIndex: 0,
        pageSize: 10,
      })
      const table = useTable(
        {
          features,
          columns,
          data,
          state: { pagination },
          onPaginationChange: setPagination,
        },
        () => null,
      )

      return (
        <>
          <output aria-label="Controlled page index">
            {pagination.pageIndex}
          </output>
          <table.Subscribe selector={(state) => state.pagination.pageIndex}>
            {(pageIndex) => (
              <output aria-label="Rapid isolated page index">
                {pageIndex}
              </output>
            )}
          </table.Subscribe>
          <button
            onClick={() => {
              table.nextPage()
              table.nextPage()
              table.nextPage()
            }}
          >
            Advance three pages
          </button>
        </>
      )
    }

    render(<RapidUpdateHarness />)

    expect(text('Controlled page index')).toBe('0')
    expect(text('Rapid isolated page index')).toBe('0')

    act(() => {
      clickButton('Advance three pages')
    })

    expect(text('Controlled page index')).toBe('3')
    expect(text('Rapid isolated page index')).toBe('3')
  })

  it.each([
    ['uncontrolled', false],
    ['controlled', true],
  ])(
    'skips redundant Subscribe invalidations and stabilizes table identity across unrelated %s renders with inline options',
    (_label, controlled) => {
      let memoChildRenders = 0
      let storeSelectorCalls = 0
      let atomSelectorCalls = 0

      const MemoChild = memo(function MemoChild({
        table,
      }: {
        table: NullSelectedTable
      }) {
        memoChildRenders++
        return (
          <>
            <table.Subscribe
              selector={(state) => {
                storeSelectorCalls++
                return state.pagination.pageIndex
              }}
            >
              {(pageIndex) => (
                <output aria-label="Memo store page">{pageIndex}</output>
              )}
            </table.Subscribe>
            <table.Subscribe
              source={table.atoms.pagination}
              selector={(p) => {
                atomSelectorCalls++
                return p.pageIndex
              }}
            >
              {(pageIndex) => (
                <output aria-label="Memo atom page">{pageIndex}</output>
              )}
            </table.Subscribe>
          </>
        )
      })

      function InlineOptionsHarness() {
        const [tick, setTick] = useState(0)
        const [pagination, setPagination] = useState<PaginationState>({
          pageIndex: 0,
          pageSize: 10,
        })
        const table = useTable(
          {
            features,
            columns,
            data,
            ...(controlled
              ? {
                  state: { pagination },
                  onPaginationChange: setPagination,
                }
              : {}),
          },
          () => null,
        )

        return (
          <>
            <output aria-label="Tick count">{tick}</output>
            <MemoChild table={table} />
            <button onClick={() => setTick((t) => t + 1)}>Tick</button>
            <button onClick={() => table.nextPage()}>Next page</button>
          </>
        )
      }

      render(<InlineOptionsHarness />)

      expect(memoChildRenders).toBe(1)
      expect(text('Memo store page')).toBe('0')
      expect(text('Memo atom page')).toBe('0')

      const storeCallsBefore = storeSelectorCalls
      const atomCallsBefore = atomSelectorCalls

      for (let i = 0; i < 5; i++) {
        act(() => {
          clickButton('Tick')
        })
      }

      expect(text('Tick count')).toBe('5')
      expect(memoChildRenders).toBe(1)
      expect(storeSelectorCalls).toBe(storeCallsBefore)
      expect(atomSelectorCalls).toBe(atomCallsBefore)

      act(() => {
        clickButton('Next page')
      })

      expect(text('Memo store page')).toBe('1')
      expect(text('Memo atom page')).toBe('1')
    },
  )

  it('invalidates returned table reference under () => null selector when uncontrolled state changed before an unrelated render', () => {
    const seenTables: Array<NullSelectedTable> = []

    function Harness() {
      const [, setTick] = useState(0)
      const table = useTable(
        {
          features,
          columns,
          data,
        },
        () => null,
      )
      seenTables.push(table)

      return (
        <>
          <button onClick={() => setTick((t) => t + 1)}>Tick</button>
          <button onClick={() => table.nextPage()}>Next page</button>
        </>
      )
    }

    render(<Harness />)
    expect(seenTables).toHaveLength(1)

    act(() => {
      clickButton('Tick')
    })
    expect(seenTables).toHaveLength(2)
    expect(seenTables[1]).toBe(seenTables[0])

    act(() => {
      clickButton('Next page')
    })
    expect(seenTables).toHaveLength(2)

    act(() => {
      clickButton('Tick')
    })
    expect(seenTables).toHaveLength(3)
    expect(seenTables[2]).not.toBe(seenTables[1])
    expect(seenTables[2]!.atoms.pagination.get().pageIndex).toBe(1)
  })

  it('publishes updates when caller mutates controlled options.state object in place', () => {
    const mutableState: { pagination: PaginationState } = {
      pagination: { pageIndex: 0, pageSize: 10 },
    }

    function Harness() {
      const [, setTick] = useState(0)
      const table = useTable(
        {
          features,
          columns,
          data,
          state: mutableState,
        },
        () => null,
      )

      return (
        <>
          <IsolatedPaginationSubscriber Subscribe={table.Subscribe} />
          <button
            onClick={() => {
              mutableState.pagination = { pageIndex: 4, pageSize: 10 }
              setTick((t) => t + 1)
            }}
          >
            Mutate in place
          </button>
        </>
      )
    }

    render(<Harness />)
    expect(text('Isolated page index')).toBe('0')

    act(() => {
      clickButton('Mutate in place')
    })
    expect(text('Isolated page index')).toBe('4')
  })

  it('keeps standalone preactReactivity() in live mode outside useTable', () => {
    const standaloneFeatures = tableFeatures({
      coreReactivityFeature: preactReactivity(),
      rowPaginationFeature,
      paginatedRowModel: createPaginatedRowModel(),
    })
    const table = constructTable({
      features: standaloneFeatures,
      columns: [],
      data,
    })

    expect(table.atoms.pagination.get().pageIndex).toBe(0)

    table_setOptions(
      table,
      (prev) => ({
        ...prev,
        state: { pagination: { pageIndex: 7, pageSize: 10 } },
      }),
      { syncExternalState: false },
    )

    expect(table.atoms.pagination.get().pageIndex).toBe(7)
    expect(table.store.get().pagination.pageIndex).toBe(7)
  })

  it('publishes controlled non-plain slice values like RegExp to isolated subscribers', () => {
    const gfFeatures = tableFeatures({
      columnFilteringFeature,
      globalFilteringFeature,
    })

    function RegExpHarness() {
      const [globalFilter, setGlobalFilter] = useState<unknown>(() => /alpha/)
      const table = useTable(
        {
          features: gfFeatures,
          columns: [],
          data,
          state: { globalFilter },
        },
        () => null,
      )

      return (
        <>
          <table.Subscribe selector={(s) => String(s.globalFilter)}>
            {(pattern) => <output aria-label="RegExp pattern">{pattern}</output>}
          </table.Subscribe>
          <button onClick={() => setGlobalFilter(/beta/)}>Change pattern</button>
        </>
      )
    }

    render(<RegExpHarness />)
    expect(text('RegExp pattern')).toBe('/alpha/')

    act(() => {
      clickButton('Change pattern')
    })
    expect(text('RegExp pattern')).toBe('/beta/')
  })

  it('observes in-place mutations on a stable tableOptions object reference', () => {
    const mutableOptions = {
      features,
      columns,
      data: [{ id: 10 }, { id: 11 }],
    }

    function MutableOptionsHarness() {
      const [, setTick] = useState(0)
      const table = useTable(mutableOptions, () => null)

      return (
        <>
          <output aria-label="First row id">
            {String(table.getRowModel().rows[0]?.original.id ?? '')}
          </output>
          <button
            onClick={() => {
              mutableOptions.data = [{ id: 99 }]
              setTick((t) => t + 1)
            }}
          >
            Mutate options data
          </button>
        </>
      )
    }

    render(<MutableOptionsHarness />)
    expect(text('First row id')).toBe('10')

    act(() => {
      clickButton('Mutate options data')
    })
    expect(text('First row id')).toBe('99')
  })

  it('recovers cleanly when an uncontrolled table abandons a controlled render before commit and reverts to uncontrolled', () => {
    const seenStores = new Set<object>()
    let didThrow = false

    function RecoveryHarness({
      controlled,
      tick,
      onStartControlled,
    }: {
      controlled: boolean
      tick: number
      onStartControlled: () => void
    }) {
      const table = useTable(
        {
          features,
          columns,
          data,
          state: controlled
            ? { pagination: { pageIndex: 9, pageSize: 10 } }
            : undefined,
        },
        () => null,
      )
      seenStores.add(table.store)

      if (controlled) {
        didThrow = true
        throw new Error('abandoned controlled render')
      }

      return (
        <>
          <output aria-label="Recovery tick">{tick}</output>
          <IsolatedPaginationSubscriber Subscribe={table.Subscribe} />
          <button onClick={onStartControlled}>Start throwing controlled</button>
          <button onClick={() => table.nextPage()}>Next page</button>
        </>
      )
    }

    class RecoveryBoundary extends Component<
      Record<string, never>,
      { controlled: boolean; tick: number }
    > {
      override state = { controlled: false, tick: 0 }

      static getDerivedStateFromError() {
        return { controlled: false, tick: 1 }
      }

      override render() {
        return (
          <RecoveryHarness
            controlled={this.state.controlled}
            tick={this.state.tick}
            onStartControlled={() => this.setState({ controlled: true })}
          />
        )
      }
    }

    render(<RecoveryBoundary />)
    expect(text('Isolated page index')).toBe('0')
    expect(seenStores.size).toBe(1)

    act(() => {
      clickButton('Start throwing controlled')
    })

    expect(didThrow).toBe(true)
    expect(seenStores.size).toBe(1)
    expect(text('Recovery tick')).toBe('1')
    expect(text('Isolated page index')).toBe('0')

    act(() => {
      clickButton('Next page')
    })
    expect(text('Isolated page index')).toBe('1')
  })

  it('reconciles imperative table.setOptions under () => null selector across subsequent owner renders', () => {
    let latestTable: NullSelectedTable | undefined

    function ImperativeNullHarness() {
      const [tick, setTick] = useState(0)
      const table = useTable(
        {
          features,
          columns,
          data,
        },
        () => null,
      )
      useLayoutEffect(() => {
        latestTable = table
      }, [table])

      return (
        <>
          <output aria-label="Tick">{tick}</output>
          <IsolatedPaginationSubscriber Subscribe={table.Subscribe} />
          <button onClick={() => setTick((t) => t + 1)}>Rerender</button>
        </>
      )
    }

    render(<ImperativeNullHarness />)
    expect(text('Isolated page index')).toBe('0')

    act(() => {
      latestTable!.setOptions((prev) => ({
        ...prev,
        state: { pagination: { pageIndex: 4, pageSize: 10 } },
      }))
    })
    expect(text('Isolated page index')).toBe('4')

    act(() => {
      clickButton('Rerender')
    })
    expect(text('Tick')).toBe('1')
    expect(text('Isolated page index')).toBe('4')
  })

  it('stabilizes returned table identity when inline mount-only setup keys change and preserves own keys on refresh', () => {
    const customSym = Symbol('customTableProp')
    const seenTables: Array<NullSelectedTable> = []
    let memoRenders = 0

    const MemoSurface = memo(function MemoSurface({
      table,
    }: {
      table: NullSelectedTable
    }) {
      memoRenders++
      return (
        <>
          <table.Subscribe selector={(s) => s.pagination.pageIndex}>
            {(pageIndex) => (
              <output aria-label="Setup-stable page">{pageIndex}</output>
            )}
          </table.Subscribe>
          <table.Subscribe source={table.atoms.pagination}>
            {(p) => (
              <output aria-label="Setup-stable size">{p.pageSize}</output>
            )}
          </table.Subscribe>
          <table.Subscribe selector={(s) => s.pagination.pageIndex}>
            <output aria-label="Static child">static</output>
          </table.Subscribe>
        </>
      )
    })

    function InlineSetupHarness() {
      const [tick, setTick] = useState(0)
      const [metaTag, setMetaTag] = useState('v1')
      const table = useTable(
        {
          features: { ...features },
          columns,
          data,
          initialState: {
            pagination: { pageIndex: 1, pageSize: 15 },
          },
          meta: metaTag as never,
        },
        () => null,
      )
      seenTables.push(table)

      return (
        <>
          <output aria-label="Setup tick">{tick}</output>
          <MemoSurface table={table} />
          <button onClick={() => setTick((t) => t + 1)}>Tick</button>
          <button onClick={() => setMetaTag('v2')}>Change meta</button>
          <button
            onClick={() => {
              const core = (
                table.getRowModel().rows[0] as unknown as {
                  table: Record<symbol, unknown>
                }
              ).table
              core[customSym] = 'kept'
              table.nextPage()
            }}
          >
            Attach symbol and advance
          </button>
        </>
      )
    }

    render(<InlineSetupHarness />)
    expect(seenTables).toHaveLength(1)
    expect(memoRenders).toBe(1)
    expect(text('Setup-stable page')).toBe('1')
    expect(text('Setup-stable size')).toBe('15')
    expect(text('Static child')).toBe('static')

    act(() => {
      clickButton('Tick')
    })
    act(() => {
      clickButton('Tick')
    })
    expect(text('Setup tick')).toBe('2')
    expect(seenTables).toHaveLength(3)
    expect(seenTables[1]).toBe(seenTables[0])
    expect(seenTables[2]).toBe(seenTables[0])
    expect(memoRenders).toBe(1)

    act(() => {
      clickButton('Change meta')
    })
    expect(seenTables).toHaveLength(4)
    expect(seenTables[3]).not.toBe(seenTables[2])
    expect(seenTables[3]!.options.meta).toBe('v2')
    expect(Object.keys(seenTables[3]!)).toEqual(Object.keys(seenTables[0]!))

    act(() => {
      clickButton('Attach symbol and advance')
      clickButton('Tick')
    })
    const latest = seenTables[seenTables.length - 1]!
    expect(text('Setup-stable page')).toBe('2')
    expect((latest as unknown as Record<symbol, unknown>)[customSym]).toBe(
      'kept',
    )
  })

  it('syncs Symbol-keyed table option updates instead of returning a stale cached table', () => {
    const optSym = Symbol('optTag')
    let latestOptVal: unknown

    function SymbolOptionHarness() {
      const [tag, setTag] = useState('v1')
      const table = useTable(
        {
          features,
          columns,
          data,
          [optSym]: tag,
        } as never,
        () => null,
      )
      latestOptVal = (table.options as unknown as Record<symbol, unknown>)[
        optSym
      ]

      return (
        <>
          <output aria-label="Symbol opt">{String(latestOptVal)}</output>
          <button onClick={() => setTag('v2')}>Update symbol opt</button>
        </>
      )
    }

    render(<SymbolOptionHarness />)
    expect(text('Symbol opt')).toBe('v1')

    act(() => {
      clickButton('Update symbol opt')
    })
    expect(text('Symbol opt')).toBe('v2')
    expect(latestOptVal).toBe('v2')
  })

  it('re-renders selectors and syncs controlled baseAtoms for distinct RegExp and cross-kind container values', () => {
    const shallowFeatures = tableFeatures({
      rowPaginationFeature,
      columnFilteringFeature,
      globalFilteringFeature,
    })
    let latestBaseGlobalFilter: (() => unknown) | undefined

    function ShallowKindHarness() {
      const [useBeta, setUseBeta] = useState(false)
      const [releaseControlled, setReleaseControlled] = useState(false)
      const table = useTable(
        {
          features: shallowFeatures,
          columns: [],
          data,
          state: releaseControlled
            ? {}
            : {
                pagination: {
                  pageIndex: useBeta ? 1 : 0,
                  pageSize: 10,
                },
                globalFilter: useBeta ? /beta/ : /alpha/,
              },
        },
        (s) =>
          s.pagination.pageIndex > 0
            ? { rx: /beta/, box: {} as unknown }
            : { rx: /alpha/, box: new Map([['a', 1]]) as unknown },
      )
      latestBaseGlobalFilter = () => table.baseAtoms.globalFilter.get()

      return (
        <>
          <output aria-label="Root rx">{table.state.rx.source}</output>
          <output aria-label="Root box">
            {table.state.box instanceof Map ? 'map' : 'plain'}
          </output>
          <table.Subscribe
            selector={(s) => (s.pagination.pageIndex > 0 ? /beta/ : /alpha/)}
          >
            {(rx) => <output aria-label="Sub rx">{rx.source}</output>}
          </table.Subscribe>
          <table.Subscribe
            selector={(s) =>
              s.pagination.pageIndex > 0
                ? ({} as unknown)
                : (new Map([['a', 1]]) as unknown)
            }
          >
            {(box) => (
              <output aria-label="Sub box">
                {box instanceof Map ? 'map' : 'plain'}
              </output>
            )}
          </table.Subscribe>
          <output aria-label="Base rx">
            {(
              table.baseAtoms.globalFilter.get() as RegExp | undefined
            )?.source ?? 'none'}
          </output>
          <button onClick={() => setUseBeta(true)}>Switch beta</button>
          <button onClick={() => setReleaseControlled(true)}>Release</button>
        </>
      )
    }

    render(<ShallowKindHarness />)
    expect(text('Root rx')).toBe('alpha')
    expect(text('Root box')).toBe('map')
    expect(text('Sub rx')).toBe('alpha')
    expect(text('Sub box')).toBe('map')
    expect((latestBaseGlobalFilter?.() as RegExp | undefined)?.source).toBe(
      'alpha',
    )

    act(() => {
      clickButton('Switch beta')
    })
    expect(text('Root rx')).toBe('beta')
    expect(text('Root box')).toBe('plain')
    expect(text('Sub rx')).toBe('beta')
    expect(text('Sub box')).toBe('plain')
    expect((latestBaseGlobalFilter?.() as RegExp | undefined)?.source).toBe(
      'beta',
    )

    act(() => {
      clickButton('Release')
    })
    expect(text('Base rx')).toBe('beta')
  })
})
