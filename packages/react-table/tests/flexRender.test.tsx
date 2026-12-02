// @vitest-environment jsdom

import * as React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import {
  aggregationFns,
  assignPrototypeAPIs,
  coreColumnsFeature,
  createGroupedRowModel,
  stockFeatures,
  tableFeatures,
} from '@tanstack/table-core'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { FlexRender, flexRender, useTable } from '../src'
import type { ColumnDef, TableFeature } from '@tanstack/table-core'

type RowItem = {
  id: string
  text: string
  num: number
  negZero: number
  notNum: number
  flag: boolean
  big: bigint
  sym: symbol
  missing: string | null | undefined
  nullProto: object
  customToString: { toString: () => string }
  undefinedToString: { toString: () => undefined }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('FlexRender and flexRender fast paths & component semantics', () => {
  test('renders all stock default cell value edge cases and renderFallbackValue identically', () => {
    const nullProtoObj = Object.create(null) as object
    const customObj = { toString: () => 'custom-str' }
    const undefToStringObj = { toString: () => undefined }
    const symVal = Symbol('cell-sym')
    const data: Array<RowItem> = [
      {
        id: 'r0',
        text: 'hello',
        num: 0,
        negZero: -0,
        notNum: Number.NaN,
        flag: false,
        big: 9007199254740993n,
        sym: symVal,
        missing: undefined,
        nullProto: nullProtoObj,
        customToString: customObj,
        undefinedToString: undefToStringObj,
      },
      {
        id: 'r1',
        text: '',
        num: 42,
        negZero: 1,
        notNum: 2,
        flag: true,
        big: 1n,
        sym: symVal,
        missing: null,
        nullProto: nullProtoObj,
        customToString: customObj,
        undefinedToString: undefToStringObj,
      },
    ]

    const columns: Array<ColumnDef<typeof stockFeatures, RowItem, unknown>> = [
      { id: 'text', accessorKey: 'text' },
      { id: 'num', accessorKey: 'num' },
      { id: 'negZero', accessorKey: 'negZero' },
      { id: 'notNum', accessorKey: 'notNum' },
      { id: 'flag', accessorKey: 'flag' },
      { id: 'big', accessorKey: 'big' },
      { id: 'sym', accessorKey: 'sym' },
      { id: 'missing', accessorKey: 'missing' },
      { id: 'nullProto', accessorKey: 'nullProto' },
      { id: 'customToString', accessorKey: 'customToString' },
      { id: 'undefinedToString', accessorKey: 'undefinedToString' },
      { id: 'fnCol', accessorFn: (r) => r.text.toUpperCase() },
      { id: 'emptyKey', accessorKey: '' as keyof RowItem },
      { id: 'displayOnly' },
    ]

    function Harness() {
      const table = useTable({
        features: stockFeatures,
        data,
        columns,
        renderFallbackValue: 'N/A',
      })

      const headers = table.getHeaderGroups()[0]!.headers
      const rows = table.getRowModel().rows

      return (
        <div>
          <div data-testid="headers-component">
            {headers.map((h) => (
              <span key={h.id} data-testid={`hc-${h.id}`}>
                <table.FlexRender header={h} />
              </span>
            ))}
          </div>
          <div data-testid="headers-fn">
            {headers.map((h) => (
              <span key={h.id} data-testid={`hf-${h.id}`}>
                {flexRender(h.column.columnDef.header, h.getContext())}
              </span>
            ))}
          </div>
          {rows.map((row, ri) => (
            <div key={row.id}>
              {row.getAllCells().map((cell) => (
                <React.Fragment key={cell.id}>
                  <span data-testid={`cc-${ri}-${cell.column.id}`}>
                    <table.FlexRender cell={cell} />
                  </span>
                  <span data-testid={`cf-${ri}-${cell.column.id}`}>
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </span>
                </React.Fragment>
              ))}
            </div>
          ))}
        </div>
      )
    }

    render(<Harness />)

    // Headers: accessorKey, accessorFn -> id, empty accessorKey -> null, display -> null
    expect(screen.getByTestId('hc-text').textContent).toBe('text')
    expect(screen.getByTestId('hf-text').textContent).toBe('text')
    expect(screen.getByTestId('hc-fnCol').textContent).toBe('fnCol')
    expect(screen.getByTestId('hf-fnCol').textContent).toBe('fnCol')
    expect(screen.getByTestId('hc-emptyKey').textContent).toBe('')
    expect(screen.getByTestId('hf-emptyKey').textContent).toBe('')
    expect(screen.getByTestId('hc-displayOnly').textContent).toBe('')
    expect(screen.getByTestId('hf-displayOnly').textContent).toBe('')

    // Row 0 values (both <FlexRender> and flexRender() must match identically)
    const expectedR0: Record<string, string> = {
      text: 'hello',
      num: '0',
      negZero: '0',
      notNum: 'NaN',
      flag: 'false',
      big: '9007199254740993',
      sym: 'Symbol(cell-sym)',
      missing: 'N/A',
      nullProto: '',
      customToString: 'custom-str',
      undefinedToString: '',
      fnCol: 'HELLO',
      displayOnly: 'N/A',
    }
    for (const [colId, val] of Object.entries(expectedR0)) {
      expect(screen.getByTestId(`cc-0-${colId}`).textContent).toBe(val)
      expect(screen.getByTestId(`cf-0-${colId}`).textContent).toBe(val)
    }

    // Row 1 values
    expect(screen.getByTestId('cc-1-text').textContent).toBe('')
    expect(screen.getByTestId('cf-1-text').textContent).toBe('')
    expect(screen.getByTestId('cc-1-missing').textContent).toBe('N/A')
    expect(screen.getByTestId('cf-1-missing').textContent).toBe('N/A')
  })

  test('preserves deferred React element & ErrorBoundary semantics for flexRender and catches TypeError inside FlexRender', () => {
    const badObj = { toString: 123 }
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {})

    class Boundary extends React.Component<
      { label: string; children: React.ReactNode },
      { error: Error | null }
    > {
      override state: { error: Error | null } = { error: null }
      static getDerivedStateFromError(error: Error) {
        return { error }
      }
      override render() {
        if (this.state.error) {
          return (
            <span data-testid={`err-${this.props.label}`}>
              {this.state.error.name}
            </span>
          )
        }
        return this.props.children
      }
    }

    let returnedIsElement = false
    function Harness() {
      const table = useTable({
        features: stockFeatures,
        data: [{ bad: badObj }],
        columns: [{ id: 'bad', accessorKey: 'bad' }],
      })
      const cell = table.getRowModel().rows[0]!.getAllCells()[0]!
      // Standalone flexRender MUST return a deferred React element and NOT throw
      // synchronously before <Boundary> wraps it.
      const el = flexRender(cell.column.columnDef.cell, cell.getContext())
      returnedIsElement = React.isValidElement(el)
      return (
        <>
          <Boundary label="fn">{el}</Boundary>
          <Boundary label="comp">
            <FlexRender cell={cell} />
          </Boundary>
        </>
      )
    }

    render(<Harness />)
    expect(returnedIsElement).toBe(true)
    expect(screen.getByTestId('err-fn').textContent).toBe('TypeError')
    expect(screen.getByTestId('err-comp').textContent).toBe('TypeError')
    consoleErrorSpy.mockRestore()
  })

  test('never bypasses custom defaultColumn cell/header components that use React hooks', () => {
    function HookDefaultCell({ getValue }: { getValue: () => unknown }) {
      const [clicks, setClicks] = React.useState(0)
      return (
        <button
          data-testid="hook-default-cell"
          onClick={() => setClicks((c) => c + 1)}
        >
          {`${String(getValue())}:${clicks}`}
        </button>
      )
    }

    function HookDefaultHeader() {
      const [label] = React.useState('hook-hdr')
      return <span data-testid="hook-default-header">{label}</span>
    }

    const columns: Array<ColumnDef<typeof stockFeatures, { name: string }>> = [
      { id: 'name', accessorKey: 'name' },
    ]
    const data = [{ name: 'Ada' }]

    function Harness() {
      const [useCustomDefault, setUseCustomDefault] = React.useState(false)
      const defaultColumn = React.useMemo(
        () =>
          useCustomDefault
            ? { cell: HookDefaultCell, header: HookDefaultHeader }
            : { minSize: 50 },
        [useCustomDefault],
      )
      const table = useTable({
        features: stockFeatures,
        data,
        columns,
        defaultColumn,
      })

      const header = table.getHeaderGroups()[0]!.headers[0]!
      const cell = table.getRowModel().rows[0]!.getAllCells()[0]!

      return (
        <>
          <div data-testid="hdr-out">
            <FlexRender header={header} />
          </div>
          <div data-testid="cell-out">
            <FlexRender cell={cell} />
          </div>
          <button
            data-testid="toggle-default"
            onClick={() => setUseCustomDefault((v) => !v)}
          >
            Toggle
          </button>
        </>
      )
    }

    render(<Harness />)

    expect(screen.getByTestId('hdr-out').textContent).toBe('name')
    expect(screen.getByTestId('cell-out').textContent).toBe('Ada')

    act(() => {
      fireEvent.click(screen.getByTestId('toggle-default'))
    })

    expect(screen.getByTestId('hook-default-header').textContent).toBe(
      'hook-hdr',
    )
    expect(screen.getByTestId('hook-default-cell').textContent).toBe('Ada:0')

    act(() => {
      fireEvent.click(screen.getByTestId('hook-default-cell'))
    })
    expect(screen.getByTestId('hook-default-cell').textContent).toBe('Ada:1')
  })

  test('never bypasses custom feature getDefaultColumnDef, constructTableAPIs, getDefaultTableOptions, or coreColumnsFeature overrides', () => {
    function HookCell({ getValue }: { getValue: () => unknown }) {
      const [tag] = React.useState('hook')
      return (
        <span data-testid="override-cell">{`${tag}:${String(getValue())}`}</span>
      )
    }

    function HookHeader() {
      const [tag] = React.useState('hook-h')
      return <span data-testid="override-hdr">{tag}</span>
    }

    // 1. Custom feature getDefaultColumnDef
    const feat1: TableFeature = {
      getDefaultColumnDef: () => ({ cell: HookCell, header: HookHeader }),
    }
    const f1 = tableFeatures({ columnSizingFeature: feat1 })
    function H1() {
      const table = useTable({
        features: f1,
        data: [{ name: 'Grace' }],
        columns: [{ id: 'name', accessorKey: 'name' }],
      })
      const header = table.getHeaderGroups()[0]!.headers[0]!
      const cell = table.getRowModel().rows[0]!.getAllCells()[0]!
      return (
        <>
          <FlexRender header={header} />
          <FlexRender cell={cell} />
        </>
      )
    }
    render(<H1 />)
    expect(screen.getByTestId('override-hdr').textContent).toBe('hook-h')
    expect(screen.getByTestId('override-cell').textContent).toBe('hook:Grace')
    cleanup()

    // 2. Custom TableFeature.constructTableAPIs overriding table.getDefaultColumnDef
    const feat2: TableFeature = {
      constructTableAPIs: (table) => {
        const orig = table.getDefaultColumnDef
        table.getDefaultColumnDef = () => ({
          ...orig(),
          cell: HookCell,
          header: HookHeader,
        })
      },
    }
    const f2 = tableFeatures({ columnSizingFeature: feat2 })
    function H2() {
      const table = useTable({
        features: f2,
        data: [{ name: 'Alan' }],
        columns: [{ id: 'name', accessorKey: 'name' }],
      })
      const header = table.getHeaderGroups()[0]!.headers[0]!
      const cell = table.getRowModel().rows[0]!.getAllCells()[0]!
      return (
        <>
          <FlexRender header={header} />
          <FlexRender cell={cell} />
        </>
      )
    }
    render(<H2 />)
    expect(screen.getByTestId('override-hdr').textContent).toBe('hook-h')
    expect(screen.getByTestId('override-cell').textContent).toBe('hook:Alan')
    cleanup()

    // 3. Feature getDefaultTableOptions providing defaultColumn + unmerged reactTable passed to flexRender
    const feat3: TableFeature = {
      getDefaultTableOptions: () => ({
        defaultColumn: { cell: HookCell, header: HookHeader } as never,
      }),
    }
    const f3 = tableFeatures({ columnSizingFeature: feat3 })
    function H3() {
      const table = useTable({
        features: f3,
        data: [{ name: 'Linus' }],
        columns: [{ id: 'name', accessorKey: 'name' }],
      })
      const cell = table.getRowModel().rows[0]!.getAllCells()[0]!
      return (
        <>
          {flexRender(cell.column.columnDef.cell, {
            ...cell.getContext(),
            table,
          })}
        </>
      )
    }
    render(<H3 />)
    expect(screen.getByTestId('override-cell').textContent).toBe('hook:Linus')
    cleanup()

    // 4. Custom coreColumnsFeature override
    const customCoreColumns: TableFeature = {
      ...coreColumnsFeature,
      constructTableAPIs: (table) => {
        coreColumnsFeature.constructTableAPIs?.(table)
        const orig = table.getDefaultColumnDef
        table.getDefaultColumnDef = () => ({
          ...orig(),
          cell: HookCell,
        })
      },
    }
    const f4 = tableFeatures({ coreColumnsFeature: customCoreColumns })
    function H4() {
      const table = useTable({
        features: f4,
        data: [{ name: 'Barbara' }],
        columns: [{ id: 'name', accessorKey: 'name' }],
      })
      const cell = table.getRowModel().rows[0]!.getAllCells()[0]!
      return <FlexRender cell={cell} />
    }
    render(<H4 />)
    expect(screen.getByTestId('override-cell').textContent).toBe('hook:Barbara')
  })

  test('does not invoke table.getDefaultColumnDef per cell on steady-state renders', () => {
    let getDefaultSpy: ReturnType<typeof vi.spyOn> | undefined
    const rowsData = Array.from({ length: 10 }, (_, i) => ({
      a: `A${i}`,
      b: `B${i}`,
    }))
    const cols: Array<
      ColumnDef<Record<string, never>, { a: string; b: string }>
    > = [
      { id: 'a', accessorKey: 'a' },
      { id: 'b', accessorKey: 'b' },
    ]
    const emptyFeatures = tableFeatures({})

    function Harness() {
      const [tick, setTick] = React.useState(0)
      const table = useTable({
        features: emptyFeatures,
        data: rowsData,
        columns: cols,
      })
      const coreTable = table.getRowModel().rows[0]!.table
      // Construct columns before spying so only FlexRender's own calls are counted
      table.getAllLeafColumns()
      if (!getDefaultSpy) {
        getDefaultSpy = vi.spyOn(coreTable, 'getDefaultColumnDef')
      }
      return (
        <div>
          <button data-testid="rerender-btn" onClick={() => setTick((t) => t + 1)}>
            {tick}
          </button>
          {table.getRowModel().rows.map((row) => (
            <div key={row.id}>
              {row.getAllCells().map((cell) => (
                <span key={cell.id}>
                  <FlexRender cell={cell} />
                </span>
              ))}
            </div>
          ))}
        </div>
      )
    }

    render(<Harness />)
    // First render calls getDefaultColumnDef at most once to populate WeakMap cache
    expect(getDefaultSpy!.mock.calls.length).toBeLessThanOrEqual(1)

    getDefaultSpy!.mockClear()
    act(() => {
      fireEvent.click(screen.getByTestId('rerender-btn'))
    })
    // Steady-state re-render across 20 cells must not call getDefaultColumnDef at all
    expect(getDefaultSpy).not.toHaveBeenCalled()
  })

  test('respects custom cell.getContext and header.getContext overrides and spies', () => {
    const emptyFeatures = tableFeatures({})
    const cellContextSpy = vi.fn()
    const headerContextSpy = vi.fn()

    function Harness() {
      const table = useTable({
        features: emptyFeatures,
        data: [{ name: 'Original' }],
        columns: [{ id: 'name', accessorKey: 'name' }],
      })
      const header = table.getHeaderGroups()[0]!.headers[0]!
      const cell = table.getRowModel().rows[0]!.getAllCells()[0]!

      const origCellGetContext = cell.getContext.bind(cell)
      cell.getContext = () => {
        cellContextSpy()
        return {
          ...origCellGetContext(),
          renderValue: (() => 'OverriddenCell') as typeof cell.renderValue,
        }
      }

      const origHeaderGetContext = header.getContext.bind(header)
      header.getContext = () => {
        headerContextSpy()
        const ctx = origHeaderGetContext()
        return {
          ...ctx,
          header: {
            ...ctx.header,
            column: {
              ...ctx.header.column,
              columnDef: {
                ...ctx.header.column.columnDef,
                accessorKey: 'OverriddenHeader',
              },
            },
          },
        }
      }

      return (
        <>
          <div data-testid="ctx-hdr">
            <FlexRender header={header} />
          </div>
          <div data-testid="ctx-cell">
            <FlexRender cell={cell} />
          </div>
        </>
      )
    }

    render(<Harness />)
    expect(screen.getByTestId('ctx-hdr').textContent).toBe('OverriddenHeader')
    expect(screen.getByTestId('ctx-cell').textContent).toBe('OverriddenCell')
    expect(headerContextSpy).toHaveBeenCalledTimes(1)
    expect(cellContextSpy).toHaveBeenCalledTimes(1)
  })

  test('handles class components, null-prototype functions, exotic components, primitives, aggregated fallback, and non-exotic objects', () => {
    class ClassComp extends React.Component<{ label: string }> {
      override render() {
        return <span data-testid="class-comp">{this.props.label}</span>
      }
    }

    const nullProtoFn = ({ label }: { label: string }) => (
      <span data-testid="null-proto-fn">{label}</span>
    )
    Object.setPrototypeOf(nullProtoFn, null)

    const MemoComp = React.memo(function MemoComp({ label }: { label: string }) {
      return <span data-testid="memo-comp">{label}</span>
    })

    // eslint-disable-next-line @eslint-react/no-forward-ref -- Covers React 18 forwardRef exotic component shape.
    const ForwardComp = React.forwardRef<HTMLSpanElement, { label: string }>(
      function ForwardComp({ label }, ref) {
        return (
          <span ref={ref} data-testid="forward-comp">
            {label}
          </span>
        )
      },
    )

    const customRenderValue = vi.fn(() => 'mocked-val')

    function Harness() {
      const table = useTable({
        features: stockFeatures,
        data: [
          { name: 'Ada' },
          { name: 'Grace' },
        ],
        columns: [
          { id: 'name', accessorKey: 'name' },
          { id: 'aggFallback', accessorKey: 'name', aggregatedCell: undefined },
        ],
      })
      const cell = table.getRowModel().rows[0]!.getAllCells()[0]!
      const aggCell = table.getRowModel().rows[0]!.getAllCells()[1]!
      const placeholderCell = table.getRowModel().rows[1]!.getAllCells()[0]!
      vi.spyOn(aggCell, 'getIsAggregated').mockReturnValue(true)
      vi.spyOn(placeholderCell, 'getIsAggregated').mockReturnValue(false)
      vi.spyOn(placeholderCell, 'getIsPlaceholder').mockReturnValue(true)

      const stockDefCell = cell.column.columnDef.cell
      return (
        <>
          {flexRender(ClassComp, { label: 'cls' })}
          {flexRender(nullProtoFn, { label: 'npf' })}
          {flexRender(MemoComp, { label: 'mem' })}
          {flexRender(ForwardComp, { label: 'fwd' })}
          <span data-testid="prim-zero">{flexRender(0, {})}</span>
          <span data-testid="prim-empty">{flexRender('', {})}</span>
          <span data-testid="prim-false">{flexRender(false, {})}</span>
          <span data-testid="prim-null">{flexRender(null, {})}</span>
          <span data-testid="prim-undef">{flexRender(undefined, {})}</span>
          <span data-testid="jsx-node">
            {flexRender(<em>raw-jsx</em>, {})}
          </span>
          <span data-testid="agg-fallback">
            <FlexRender cell={aggCell} />
          </span>
          <span data-testid="placeholder-out">
            <FlexRender cell={placeholderCell} />
          </span>
          <span data-testid="mocked-rv">
            {flexRender(stockDefCell, {
              ...cell.getContext(),
              renderValue: customRenderValue as typeof cell.renderValue,
            })}
          </span>
        </>
      )
    }

    render(<Harness />)
    expect(screen.getByTestId('class-comp').textContent).toBe('cls')
    expect(screen.getByTestId('null-proto-fn').textContent).toBe('npf')
    expect(screen.getByTestId('memo-comp').textContent).toBe('mem')
    expect(screen.getByTestId('forward-comp').textContent).toBe('fwd')
    expect(screen.getByTestId('prim-zero').textContent).toBe('0')
    expect(screen.getByTestId('prim-empty').textContent).toBe('')
    expect(screen.getByTestId('prim-false').textContent).toBe('')
    expect(screen.getByTestId('prim-null').textContent).toBe('')
    expect(screen.getByTestId('prim-undef').textContent).toBe('')
    expect(screen.getByTestId('jsx-node').textContent).toBe('raw-jsx')
    expect(screen.getByTestId('agg-fallback').textContent).toBe('Ada')
    expect(screen.getByTestId('placeholder-out').textContent).toBe('')
    expect(screen.getByTestId('mocked-rv').textContent).toBe('mocked-val')
    expect(customRenderValue).toHaveBeenCalled()

    // Non-global Symbol('react.memo') / Symbol('react.forward_ref') exotic shape
    const localMemo = { $$typeof: Symbol('react.memo') }
    const localForward = { $$typeof: Symbol('react.forward_ref') }
    const plainObj = { $$typeof: Symbol('not.exotic') }
    const thenable = Promise.resolve('x')
    expect(React.isValidElement(flexRender(localMemo as never, {}))).toBe(true)
    expect(React.isValidElement(flexRender(localForward as never, {}))).toBe(
      true,
    )
    expect(flexRender(plainObj as never, {})).toBe(plainObj)
    expect(flexRender(thenable as never, {})).toBe(thenable)
  })

  test('enables stock fast path on stockFeatures tables while respecting per-cell spies and dynamic getDefaultColumnDef', () => {
    let spiedCellGetContext: ReturnType<typeof vi.spyOn> | undefined
    let spiedHeaderGetContext: ReturnType<typeof vi.spyOn> | undefined
    let untouchedCellGetContextReads = 0
    let dynamicMode = 'A'

    const dynamicDefaultFeature = {
      constructTableAPIs: (table: { getDefaultColumnDef?: unknown }) => {
        table.getDefaultColumnDef = () => ({
          cell: ({ getValue }: { getValue: () => unknown }) => (
            <span data-testid="dyn-def">{`${dynamicMode}:${String(getValue())}`}</span>
          ),
        })
      },
    }

    function Harness() {
      const table = useTable({
        features: stockFeatures,
        data: [{ name: 'Ada' }, { name: 'Grace' }],
        columns: [{ id: 'name', accessorKey: 'name' }],
      })
      const header = table.getHeaderGroups()[0]!.headers[0]!
      const cells = table.getRowModel().rows.map((r) => r.getAllCells()[0]!)
      const stockCell = cells[0]!
      const spiedCell = cells[1]!

      // Install a transparent getter returning the canonical prototype getContext
      // so we verify FlexRender checks `cell.getContext` once without invoking
      // `getContext()` (which would read `cell.getContext` and build a context object).
      const origCellGetContext = Object.getPrototypeOf(stockCell).getContext
      Object.defineProperty(stockCell, 'getContext', {
        configurable: true,
        get() {
          untouchedCellGetContextReads++
          return origCellGetContext
        },
      })

      spiedCellGetContext = vi.spyOn(spiedCell, 'getContext')
      spiedHeaderGetContext = vi.spyOn(header, 'getContext')

      return (
        <>
          <div data-testid="sf-hdr">
            <FlexRender header={header} />
          </div>
          <div data-testid="sf-cell-0">
            <FlexRender cell={stockCell} />
          </div>
          <div data-testid="sf-cell-1">
            <FlexRender cell={spiedCell} />
          </div>
        </>
      )
    }

    render(<Harness />)
    expect(screen.getByTestId('sf-hdr').textContent).toBe('name')
    expect(screen.getByTestId('sf-cell-0').textContent).toBe('Ada')
    expect(screen.getByTestId('sf-cell-1').textContent).toBe('Grace')
    // Read once to verify canonical identity; NOT called a second time to invoke getContext()!
    expect(untouchedCellGetContextReads).toBe(1)
    expect(spiedCellGetContext).toHaveBeenCalledTimes(1)
    expect(spiedHeaderGetContext).toHaveBeenCalledTimes(1)

    // Verify dynamic custom getDefaultColumnDef is never cached stale
    cleanup()
    function DynamicHarness() {
      const [, setTick] = React.useState(0)
      const table = useTable({
        features: {
          ...stockFeatures,
          dynamicDefaultFeature: dynamicDefaultFeature as never,
        },
        data: [{ name: 'Ada' }],
        columns: [{ id: 'name', accessorKey: 'name' }],
      })
      const cell = table.getRowModel().rows[0]!.getAllCells()[0]!
      return (
        <>
          <FlexRender cell={cell} />
          <button
            data-testid="flip-dyn"
            onClick={() => {
              dynamicMode = 'B'
              setTick((t) => t + 1)
            }}
          >
            Flip
          </button>
        </>
      )
    }

    render(<DynamicHarness />)
    expect(screen.getByTestId('dyn-def').textContent).toBe('A:Ada')
    fireEvent.click(screen.getByTestId('flip-dyn'))
    expect(screen.getByTestId('dyn-def').textContent).toBe('B:Ada')
  })

  test('never bypasses custom TableFeature cell_getContext or header_getContext overrides via assignPrototypeAPIs or wrapper features', () => {
    const customContextFeature: TableFeature = {
      assignCellPrototype: (prototype, table) => {
        assignPrototypeAPIs(
          'customContextFeature' as never,
          prototype,
          table,
          {
            cell_getContext: {
              fn: (cell) => ({
                table: cell.table,
                column: cell.column,
                row: cell.row,
                cell,
                getValue: () => cell.getValue(),
                renderValue: () => `API:${String(cell.renderValue())}`,
              }),
            },
          },
        )
      },
      assignHeaderPrototype: (prototype, table) => {
        assignPrototypeAPIs(
          'customContextFeature' as never,
          prototype,
          table,
          {
            header_getContext: {
              fn: (header) => ({
                table: header.column.table,
                column: header.column,
                header: {
                  ...header,
                  column: {
                    ...header.column,
                    columnDef: {
                      ...header.column.columnDef,
                      accessorKey: 'API_HEADER',
                    },
                  },
                },
              }),
            },
          },
        )
      },
    }

    const wrapContextFeature: TableFeature = {
      assignCellPrototype: (prototype) => {
        const orig = (
          prototype as {
            getContext: (this: unknown) => { renderValue: () => unknown }
          }
        ).getContext
        ;(
          prototype as {
            getContext: (this: unknown) => { renderValue: () => unknown }
          }
        ).getContext = function () {
          const ctx = orig.call(this)
          return {
            ...ctx,
            renderValue: () => `WRAP:${String(ctx.renderValue())}`,
          }
        }
      },
    }

    const apiFeatures = tableFeatures({
      ...stockFeatures,
      customContextFeature,
    })
    const wrapFeatures = tableFeatures({
      ...stockFeatures,
      wrapContextFeature,
    })

    function Harness() {
      const apiTable = useTable({
        features: apiFeatures,
        data: [{ name: 'Ada' }],
        columns: [{ id: 'name', accessorKey: 'name' }],
      })
      const wrapTable = useTable({
        features: wrapFeatures,
        data: [{ name: 'Grace' }],
        columns: [{ id: 'name', accessorKey: 'name' }],
      })

      const apiHeader = apiTable.getHeaderGroups()[0]!.headers[0]!
      const apiCell = apiTable.getRowModel().rows[0]!.getAllCells()[0]!
      const wrapCell = wrapTable.getRowModel().rows[0]!.getAllCells()[0]!

      return (
        <>
          <div data-testid="api-hdr">
            <FlexRender header={apiHeader} />
          </div>
          <div data-testid="api-cell">
            <FlexRender cell={apiCell} />
          </div>
          <div data-testid="wrap-cell">
            <FlexRender cell={wrapCell} />
          </div>
        </>
      )
    }

    render(<Harness />)
    expect(screen.getByTestId('api-hdr').textContent).toBe('API_HEADER')
    expect(screen.getByTestId('api-cell').textContent).toBe('API:Ada')
    expect(screen.getByTestId('wrap-cell').textContent).toBe('WRAP:Grace')
  })

  test('plain-accessor cell fast path honors renderFallbackValue, _valuesCache, grouped rows, column swaps, and method overrides', () => {
    // 1. Plain keys, falsy values, renderFallbackValue, nested dot key, accessorFn, _valuesCache override, dynamic column swap, cross-table cell
    type RowItem = {
      a: string
      b: string
      num: number
      nil: string | null
      nested: { x: string }
    }
    const items: Array<RowItem> = [
      { a: 'Alpha', b: 'Beta', num: 0, nil: null, nested: { x: 'Deep' } },
      { a: 'Gamma', b: 'Delta', num: 42, nil: 'Present', nested: { x: 'D2' } },
    ]

    function BasicHarness() {
      const [useB, setUseB] = React.useState(false)
      const [overrideCache, setOverrideCache] = React.useState(false)
      const columns = React.useMemo(
        () => [
          { id: 'main', accessorKey: useB ? ('b' as const) : ('a' as const) },
          { id: 'num', accessorKey: 'num' as const },
          { id: 'nil', accessorKey: 'nil' as const },
          { id: 'deep', accessorKey: 'nested.x' as const },
          {
            id: 'computed',
            accessorFn: (r: RowItem) => `${r.a}+${r.b}`,
          },
        ],
        [useB],
      )

      const tableA = useTable({
        features: stockFeatures,
        data: items,
        columns,
        renderFallbackValue: 'FALLBACK',
      })
      const tableB = useTable({
        features: stockFeatures,
        data: [{ a: 'FromB' }],
        columns: [{ id: 'a', accessorKey: 'a' as const }],
      })

      const row0 = tableA.getRowModel().rows[0]!
      if (overrideCache) {
        ;(row0 as unknown as { _valuesCache: Record<string, unknown> })._valuesCache.main =
          'CACHED_MAIN'
      }
      const cells = row0.getAllCells()
      const cellB = tableB.getRowModel().rows[0]!.getAllCells()[0]!

      return (
        <>
          <div data-testid="c-main">
            <tableA.FlexRender cell={cells[0]!} />
          </div>
          <div data-testid="c-num">
            <tableA.FlexRender cell={cells[1]!} />
          </div>
          <div data-testid="c-nil">
            <tableA.FlexRender cell={cells[2]!} />
          </div>
          <div data-testid="c-deep">
            <tableA.FlexRender cell={cells[3]!} />
          </div>
          <div data-testid="c-comp">
            <tableA.FlexRender cell={cells[4]!} />
          </div>
          <div data-testid="c-cross">
            <tableA.FlexRender cell={cellB as never} />
          </div>
          <button onClick={() => setUseB(true)}>SwapCol</button>
          <button onClick={() => setOverrideCache(true)}>CacheMain</button>
        </>
      )
    }

    render(<BasicHarness />)
    expect(screen.getByTestId('c-main').textContent).toBe('Alpha')
    expect(screen.getByTestId('c-num').textContent).toBe('0')
    expect(screen.getByTestId('c-nil').textContent).toBe('FALLBACK')
    expect(screen.getByTestId('c-deep').textContent).toBe('Deep')
    expect(screen.getByTestId('c-comp').textContent).toBe('Alpha+Beta')
    expect(screen.getByTestId('c-cross').textContent).toBe('FromB')

    fireEvent.click(screen.getByText('CacheMain'))
    expect(screen.getByTestId('c-main').textContent).toBe('CACHED_MAIN')

    fireEvent.click(screen.getByText('SwapCol'))
    expect(screen.getByTestId('c-main').textContent).toBe('Beta')
    cleanup()

    // 2. Grouped rows must NEVER read raw row.original instead of grouped/aggregated values
    const groupedFeatures = tableFeatures({
      ...stockFeatures,
      groupedRowModel: createGroupedRowModel(),
      aggregationFns,
    })
    function GroupedHarness() {
      const table = useTable({
        features: groupedFeatures,
        data: [
          { dept: 'Eng', salary: 100 },
          { dept: 'Eng', salary: 250 },
        ],
        columns: [
          { id: 'dept', accessorKey: 'dept' as const },
          {
            id: 'salary',
            accessorKey: 'salary' as const,
            aggregationFn: 'sum',
          },
        ],
        initialState: { grouping: ['dept'] },
      })
      const gRow = table.getGroupedRowModel().rows[0]!
      const gCells = gRow.getAllCells()
      return (
        <>
          <div data-testid="g-dept">
            <table.FlexRender cell={gCells[0]!} />
          </div>
          <div data-testid="g-salary">
            <table.FlexRender cell={gCells[1]!} />
          </div>
        </>
      )
    }

    render(<GroupedHarness />)
    expect(screen.getByTestId('g-dept').textContent).toBe('Eng')
    expect(screen.getByTestId('g-salary').textContent).toBe('350')
    cleanup()

    // 3. Custom feature overrides of cell.renderValue, cell.getValue, row.getValue, and table.getColumn
    const overrideRenderValueFeature: TableFeature = {
      assignCellPrototype: (prototype, table) => {
        assignPrototypeAPIs(
          'overrideRenderValueFeature' as never,
          prototype,
          table,
          {
            cell_renderValue: {
              fn: (cell) => `RV:${String(cell.getValue())}`,
            },
          },
        )
      },
    }
    const overrideCellGetValueFeature: TableFeature = {
      assignCellPrototype: (prototype, table) => {
        assignPrototypeAPIs(
          'overrideCellGetValueFeature' as never,
          prototype,
          table,
          {
            cell_getValue: {
              fn: (cell) => `CGV:${String(cell.row.original)}`,
            },
          },
        )
      },
    }
    const overrideRowGetValueFeature: TableFeature = {
      assignRowPrototype: (prototype, table) => {
        assignPrototypeAPIs(
          'overrideRowGetValueFeature' as never,
          prototype,
          table,
          {
            row_getValue: {
              fn: (_row, colId) => `RGV:${colId}`,
            },
          },
        )
      },
    }
    const overrideGetColumnFeature: TableFeature = {
      constructTableAPIs: (table) => {
        const orig = table.getColumn
        table.getColumn = (id) => orig(id === 'a' ? 'b' : id)
      },
    }

    const fRV = tableFeatures({ ...stockFeatures, overrideRenderValueFeature })
    const fCGV = tableFeatures({
      ...stockFeatures,
      overrideCellGetValueFeature,
    })
    const fRGV = tableFeatures({ ...stockFeatures, overrideRowGetValueFeature })
    const fGC = tableFeatures({ ...stockFeatures, overrideGetColumnFeature })

    function OverridesHarness() {
      const tRV = useTable({
        features: fRV,
        data: [{ a: 'Ada' }],
        columns: [{ id: 'a', accessorKey: 'a' as const }],
      })
      const tCGV = useTable({
        features: fCGV,
        data: [{ a: 'Ada' }],
        columns: [{ id: 'a', accessorKey: 'a' as const }],
      })
      const tRGV = useTable({
        features: fRGV,
        data: [{ a: 'Ada' }],
        columns: [{ id: 'a', accessorKey: 'a' as const }],
      })
      const tGC = useTable({
        features: fGC,
        data: [{ a: 'AVal', b: 'BVal' }],
        columns: [
          { id: 'a', accessorKey: 'a' as const },
          { id: 'b', accessorKey: 'b' as const },
        ],
      })
      const tSpy = useTable({
        features: stockFeatures,
        data: [{ a: 'Orig' }],
        columns: [{ id: 'a', accessorKey: 'a' as const }],
      })

      const spyCell = tSpy.getRowModel().rows[0]!.getAllCells()[0]!
      vi.spyOn(spyCell, 'renderValue').mockReturnValue('SPIED_RV' as never)

      return (
        <>
          <div data-testid="ov-rv">
            <tRV.FlexRender
              cell={tRV.getRowModel().rows[0]!.getAllCells()[0]!}
            />
          </div>
          <div data-testid="ov-cgv">
            <tCGV.FlexRender
              cell={tCGV.getRowModel().rows[0]!.getAllCells()[0]!}
            />
          </div>
          <div data-testid="ov-rgv">
            <tRGV.FlexRender
              cell={tRGV.getRowModel().rows[0]!.getAllCells()[0]!}
            />
          </div>
          <div data-testid="ov-gc">
            <tGC.FlexRender
              cell={tGC.getRowModel().rows[0]!.getAllCells()[0]!}
            />
          </div>
          <div data-testid="ov-spy">
            <tSpy.FlexRender cell={spyCell} />
          </div>
        </>
      )
    }

    render(<OverridesHarness />)
    expect(screen.getByTestId('ov-rv').textContent).toBe('RV:Ada')
    expect(screen.getByTestId('ov-cgv').textContent).toBe(
      'CGV:[object Object]',
    )
    expect(screen.getByTestId('ov-rgv').textContent).toBe('RGV:a')
    expect(screen.getByTestId('ov-gc').textContent).toBe('BVal')
    expect(screen.getByTestId('ov-spy').textContent).toBe('SPIED_RV')
  })

  test('guards null-prototype plainById lookup against prototype-named column ids and forged same-id columns', () => {
    type ProtoRow = {
      constructor: string
      toString: string
      name: string
      other: string
    }
    const rowData: Array<ProtoRow> = [
      {
        constructor: 'ctor-val',
        toString: 'str-val',
        name: 'RealName',
        other: 'OtherVal',
      },
    ]

    function ProtoIdHarness() {
      const table = useTable({
        features: stockFeatures,
        data: rowData,
        columns: [
          { id: 'constructor', accessorKey: 'constructor' as const },
          { id: 'toString', accessorKey: 'toString' as const },
          { id: 'name', accessorKey: 'name' as const },
        ],
      })
      const cells = table.getRowModel().rows[0]!.getAllCells()
      const canonicalNameCell = cells[2]!
      const forgedCol = Object.assign(
        Object.create(Object.getPrototypeOf(canonicalNameCell.column) as object),
        canonicalNameCell.column,
        {
          columnDef: {
            ...canonicalNameCell.column.columnDef,
            accessorKey: 'other',
          },
        },
      )
      const forgedCell = Object.assign(
        Object.create(Object.getPrototypeOf(canonicalNameCell) as object),
        canonicalNameCell,
        {
          column: forgedCol,
        },
      )

      return (
        <>
          <div data-testid="pid-ctor">
            <table.FlexRender cell={cells[0]!} />
          </div>
          <div data-testid="pid-tostr">
            <table.FlexRender cell={cells[1]!} />
          </div>
          <div data-testid="pid-canon">
            <table.FlexRender cell={canonicalNameCell} />
          </div>
          <div data-testid="pid-forged">
            <table.FlexRender cell={forgedCell} />
          </div>
          <div data-testid="pid-canon-after">
            <table.FlexRender cell={canonicalNameCell} />
          </div>
        </>
      )
    }

    render(<ProtoIdHarness />)
    expect(screen.getByTestId('pid-ctor').textContent).toBe('ctor-val')
    expect(screen.getByTestId('pid-tostr').textContent).toBe('str-val')
    expect(screen.getByTestId('pid-canon').textContent).toBe('RealName')
    // Non-canonical forged column falls back to cell.renderValue() -> table.getColumn('name')
    // and must NOT corrupt the canonical plainById['name'] entry.
    expect(screen.getByTestId('pid-forged').textContent).toBe('RealName')
    expect(screen.getByTestId('pid-canon-after').textContent).toBe('RealName')
  })

  test('flexRender handles key in props without React jsx-runtime warnings and tolerates nullish runtime props', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    function LabelComp({ label }: { label?: string }) {
      return <span data-testid="key-label">{label ?? 'empty'}</span>
    }

    const keyedEl = flexRender(LabelComp, {
      key: 'explicit-key',
      label: 'hello',
    } as { label: string }) as React.ReactElement

    expect(keyedEl.key).toBe('explicit-key')
    render(keyedEl)
    expect(screen.getByTestId('key-label').textContent).toBe('hello')
    expect(errorSpy).not.toHaveBeenCalled()
    expect(warnSpy).not.toHaveBeenCalled()

    cleanup()
    const nullishEl = flexRender(
      LabelComp,
      undefined as unknown as { label?: string },
    )
    render(<>{nullishEl}</>)
    expect(screen.getByTestId('key-label').textContent).toBe('empty')
  })
})
