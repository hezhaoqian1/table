// @vitest-environment jsdom

import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@solidjs/testing-library'
import { Show, createSignal, onCleanup } from 'solid-js'
import { createStore } from 'solid-js/store'
import { stockFeatures } from '@tanstack/table-core'
import { FlexRender } from '../../src/FlexRender'
import { createTable } from '../../src/createTable'
import { createTableHook } from '../../src/createTableHook'
import type { ColumnDef } from '@tanstack/table-core'

afterEach(() => cleanup())

describe('FlexRender', () => {
  type Data = { id: string; name: string }
  type CellMode = 'aggregate' | 'normal' | 'placeholder'
  const columns: Array<ColumnDef<typeof stockFeatures, Data>> = [
    {
      id: 'name',
      accessorKey: 'name',
      header: ({ column }) => `header:${column.id}`,
      cell: ({ getValue }) => `cell:${getValue()}`,
      aggregatedCell: ({ getValue }) => `aggregate:${getValue()}`,
      footer: ({ column }) => `footer:${column.id}`,
    },
  ]

  function CellHarness(props: { mode: CellMode }) {
    const table = createTable({
      data: [{ id: '1', name: 'Ada' }],
      columns,
      features: stockFeatures,
      getRowId: (row) => row.id,
    })
    const cell = table.getRowModel().rows[0]!.getAllCells()[0]!

    if (props.mode === 'aggregate') {
      vi.spyOn(cell, 'getIsAggregated').mockReturnValue(true)
    }

    if (props.mode === 'placeholder') {
      vi.spyOn(cell, 'getIsAggregated').mockReturnValue(false)
      vi.spyOn(cell, 'getIsPlaceholder').mockReturnValue(true)
    }

    return (
      <output aria-label={`${props.mode} cell`}>
        <FlexRender cell={cell} />
      </output>
    )
  }

  function HeaderFooterHarness() {
    const table = createTable({
      data: [{ id: '1', name: 'Ada' }],
      columns,
      features: stockFeatures,
      getRowId: (row) => row.id,
    })
    const header = table.getHeaderGroups()[0]!.headers[0]!
    const footer = table.getFooterGroups()[0]!.headers[0]!

    return (
      <>
        <output aria-label="header">
          <FlexRender header={header} />
        </output>
        <output aria-label="footer">
          <FlexRender footer={footer} />
        </output>
      </>
    )
  }

  test('renders cell, aggregate, placeholder, header, and footer templates', () => {
    render(() => (
      <>
        <CellHarness mode="normal" />
        <CellHarness mode="aggregate" />
        <CellHarness mode="placeholder" />
        <HeaderFooterHarness />
      </>
    ))

    expect(
      screen.getByRole('status', { name: 'normal cell' }).textContent,
    ).toBe('cell:Ada')
    expect(
      screen.getByRole('status', { name: 'aggregate cell' }).textContent,
    ).toBe('aggregate:Ada')
    expect(
      screen.getByRole('status', { name: 'placeholder cell' }).textContent,
    ).toBe('')
    expect(screen.getByRole('status', { name: 'header' }).textContent).toBe(
      'header:name',
    )
    expect(screen.getByRole('status', { name: 'footer' }).textContent).toBe(
      'footer:name',
    )
  })

  test('reacts when a cell changes grouping mode', () => {
    function GroupingCellHarness() {
      const [mode, setMode] = createSignal<CellMode>('normal')
      const table = createTable({
        data: [{ id: '1', name: 'Ada' }],
        columns,
        features: stockFeatures,
        getRowId: (row) => row.id,
      })
      const cell = table.getRowModel().rows[0]!.getAllCells()[0]!

      vi.spyOn(cell, 'getIsAggregated').mockImplementation(
        () => mode() === 'aggregate',
      )
      vi.spyOn(cell, 'getIsPlaceholder').mockImplementation(
        () => mode() === 'placeholder',
      )

      return (
        <>
          <output aria-label="grouping cell">
            <FlexRender cell={cell} />
          </output>
          <button onClick={() => setMode('aggregate')}>Show aggregate</button>
          <button onClick={() => setMode('placeholder')}>
            Show placeholder
          </button>
          <button onClick={() => setMode('normal')}>Show normal</button>
        </>
      )
    }

    render(() => <GroupingCellHarness />)

    const renderedCell = () =>
      screen.getByRole('status', { name: 'grouping cell' }).textContent

    expect(renderedCell()).toBe('cell:Ada')

    fireEvent.click(screen.getByRole('button', { name: 'Show aggregate' }))
    expect(renderedCell()).toBe('aggregate:Ada')

    fireEvent.click(screen.getByRole('button', { name: 'Show placeholder' }))
    expect(renderedCell()).toBe('')

    fireEvent.click(screen.getByRole('button', { name: 'Show normal' }))
    expect(renderedCell()).toBe('cell:Ada')
  })

  test('updates when a truthy cell prop is replaced with a new instance', () => {
    function ReactiveCellHarness() {
      const [data, setData] = createSignal<Array<Data>>([
        { id: '1', name: 'Ada' },
      ])
      const table = createTable({
        get data() {
          return data()
        },
        columns,
        features: stockFeatures,
        getRowId: (row) => row.id,
      })

      return (
        <>
          <output aria-label="rendered cell">
            <FlexRender cell={table.getRowModel().rows[0]!.getAllCells()[0]!} />
          </output>
          <button onClick={() => setData([{ id: '1', name: 'Grace' }])}>
            Replace cell
          </button>
        </>
      )
    }

    render(() => <ReactiveCellHarness />)

    expect(
      screen.getByRole('status', { name: 'rendered cell' }).textContent,
    ).toBe('cell:Ada')

    fireEvent.click(screen.getByRole('button', { name: 'Replace cell' }))

    expect(
      screen.getByRole('status', { name: 'rendered cell' }).textContent,
    ).toBe('cell:Grace')
  })
})

describe('table.Subscribe', () => {
  test('updates mounted content for the atom read by its child', () => {
    function SubscribeHarness() {
      const table = createTable({
        data: [{ id: '1' }],
        columns: [{ id: 'id', accessorKey: 'id' }],
        features: stockFeatures,
        getRowId: (row) => row.id,
      })

      return (
        <>
          <output aria-label="subscribed selection">
            <table.Subscribe>
              {(atoms) => (
                <span>{String(Boolean(atoms.rowSelection.get()['1']))}</span>
              )}
            </table.Subscribe>
          </output>
          <button onClick={() => table.getRow('1').toggleSelected(true)}>
            Select subscribed row
          </button>
        </>
      )
    }

    render(() => <SubscribeHarness />)

    expect(
      screen.getByRole('status', { name: 'subscribed selection' }).textContent,
    ).toBe('false')

    fireEvent.click(
      screen.getByRole('button', { name: 'Select subscribed row' }),
    )

    expect(
      screen.getByRole('status', { name: 'subscribed selection' }).textContent,
    ).toBe('true')
  })
})

describe('createTableHook runtime', () => {
  type Data = { id: string; name: string }
  const TableBadge = () => <span>table-badge</span>
  const CellBadge = () => <span>cell-badge</span>
  const HeaderBadge = () => <span>header-badge</span>

  function createTestHook() {
    return createTableHook({
      features: stockFeatures,
      enableRowSelection: false,
      getRowId: (row) => row.id,
      tableComponents: { TableBadge },
      cellComponents: { CellBadge },
      headerComponents: { HeaderBadge },
    })
  }

  test('binds features and components while per-table options override defaults', () => {
    const hook = createTestHook()
    const columnHelper = hook.createAppColumnHelper<Data>()
    const columns = columnHelper.columns([
      columnHelper.accessor('name', {
        header: 'Name',
        cell: ({ getValue }) => getValue(),
      }),
    ])
    let tableRef: ReturnType<typeof hook.createAppTable<Data>> | undefined

    function Harness() {
      const table = hook.createAppTable({
        data: [{ id: '1', name: 'Ada' }],
        columns,
        enableRowSelection: true,
      })
      tableRef = table

      return (
        <table.AppTable>
          <output aria-label="row can be selected">
            {String(table.getRow('1').getCanSelect())}
          </output>
          <table.TableBadge />
        </table.AppTable>
      )
    }

    render(() => <Harness />)

    expect(
      screen.getByRole('status', { name: 'row can be selected' }).textContent,
    ).toBe('true')
    expect(screen.getByText('table-badge').textContent).toBe('table-badge')
    expect(hook.appFeatures).toBe(stockFeatures)
    expect(tableRef?.TableBadge).toBe(TableBadge)
    expect(tableRef?.FlexRender).toBe(FlexRender)
    expect(tableRef?.AppTable).toEqual(expect.any(Function))
    expect(tableRef?.AppCell).toEqual(expect.any(Function))
    expect(tableRef?.AppHeader).toEqual(expect.any(Function))
    expect(tableRef?.AppFooter).toEqual(expect.any(Function))
  })

  test('provides table, cell, and header contexts with bound render helpers', () => {
    const hook = createTestHook()
    const columnHelper = hook.createAppColumnHelper<Data>()
    const columns = columnHelper.columns([
      columnHelper.accessor('name', {
        header: ({ column }) => `header:${column.id}`,
        cell: ({ getValue }) => `cell:${getValue()}`,
        footer: ({ column }) => `footer:${column.id}`,
      }),
    ])
    let tableFromContext: unknown
    let cellFromContext: unknown
    let headerFromContext: unknown
    let footerFromContext: unknown
    let tableRef: ReturnType<typeof hook.createAppTable<Data>> | undefined

    function Harness() {
      const table = hook.createAppTable({
        data: [{ id: '1', name: 'Ada' }],
        columns,
      })
      tableRef = table
      const cell = table.getRow('1').getAllCells()[0]!
      const header = table.getHeaderGroups()[0]!.headers[0]!
      const footer = table.getFooterGroups()[0]!.headers[0]!

      function TableContextProbe() {
        tableFromContext = hook.useTableContext<Data>()
        return (
          <output aria-label="table context matches">
            {String(tableFromContext === table)}
          </output>
        )
      }

      return (
        <table.AppTable>
          <TableContextProbe />
          <table.TableBadge />
          <table.AppCell cell={cell}>
            {(value) => {
              cellFromContext = hook.useCellContext<string>()
              return (
                <>
                  <output aria-label="cell context matches">
                    {String(cellFromContext === cell)}
                  </output>
                  <output aria-label="cell component is bound">
                    {String(value.CellBadge === CellBadge)}
                  </output>
                  <value.CellBadge />
                  <output aria-label="rendered cell">
                    <value.FlexRender />
                  </output>
                </>
              )
            }}
          </table.AppCell>
          <table.AppHeader header={header}>
            {(value) => {
              headerFromContext = hook.useHeaderContext<string>()
              return (
                <>
                  <output aria-label="header context matches">
                    {String(headerFromContext === header)}
                  </output>
                  <output aria-label="header component is bound">
                    {String(value.HeaderBadge === HeaderBadge)}
                  </output>
                  <value.HeaderBadge />
                  <output aria-label="rendered header">
                    <value.FlexRender />
                  </output>
                </>
              )
            }}
          </table.AppHeader>
          <table.AppFooter header={footer}>
            {(value) => {
              footerFromContext = hook.useHeaderContext<string>()
              return (
                <>
                  <output aria-label="footer context matches">
                    {String(footerFromContext === footer)}
                  </output>
                  <output aria-label="rendered footer">
                    <value.FlexRender />
                  </output>
                </>
              )
            }}
          </table.AppFooter>
        </table.AppTable>
      )
    }

    render(() => <Harness />)

    expect(
      screen.getByRole('status', { name: 'table context matches' }).textContent,
    ).toBe('true')
    expect(
      screen.getByRole('status', { name: 'cell context matches' }).textContent,
    ).toBe('true')
    expect(
      screen.getByRole('status', { name: 'header context matches' })
        .textContent,
    ).toBe('true')
    expect(
      screen.getByRole('status', { name: 'footer context matches' })
        .textContent,
    ).toBe('true')
    expect(
      screen.getByRole('status', { name: 'cell component is bound' })
        .textContent,
    ).toBe('true')
    expect(
      screen.getByRole('status', { name: 'header component is bound' })
        .textContent,
    ).toBe('true')
    expect(screen.getByText('table-badge').textContent).toBe('table-badge')
    expect(screen.getByText('cell-badge').textContent).toBe('cell-badge')
    expect(screen.getByText('header-badge').textContent).toBe('header-badge')
    expect(
      screen.getByRole('status', { name: 'rendered cell' }).textContent,
    ).toBe('cell:Ada')
    expect(
      screen.getByRole('status', { name: 'rendered header' }).textContent,
    ).toBe('header:name')
    expect(
      screen.getByRole('status', { name: 'rendered footer' }).textContent,
    ).toBe('footer:name')
    expect(tableFromContext).toBe(tableRef)
  })

  test('context hooks fail with actionable errors outside their providers', () => {
    const hook = createTestHook()

    function TableContextFailure() {
      hook.useTableContext()
      return null
    }

    function CellContextFailure() {
      hook.useCellContext()
      return null
    }

    function HeaderContextFailure() {
      hook.useHeaderContext()
      return null
    }

    expect(() => render(() => <TableContextFailure />)).toThrow(
      '`useTableContext` must be used within an `AppTable` component',
    )
    cleanup()
    expect(() => render(() => <CellContextFailure />)).toThrow(
      '`useCellContext` must be used within an `AppCell` component',
    )
    cleanup()
    expect(() => render(() => <HeaderContextFailure />)).toThrow(
      '`useHeaderContext` must be used within an `AppHeader` or `AppFooter` component',
    )
  })
})

describe('FlexRender stock fast path & edge cases', () => {
  test('renders stock plain accessor types, fallbacks, null-proto values, dotted keys, and accessorFn', () => {
    type RowItem = {
      id: string
      str: string
      num: number
      zero: number
      boolFalse: boolean
      boolTrue: boolean
      missing?: string | null
      noProto: object
      customStr: { toString: () => string }
      nested: { label: string }
    }

    const noProtoVal = Object.create(null) as object
    const data: Array<RowItem> = [
      {
        id: '1',
        str: 'Ada',
        num: 42,
        zero: 0,
        boolFalse: false,
        boolTrue: true,
        missing: undefined,
        noProto: noProtoVal,
        customStr: { toString: () => 'custom-str' },
        nested: { label: 'deep' },
      },
    ]

    const columns: Array<ColumnDef<typeof stockFeatures, RowItem>> = [
      { accessorKey: 'str' },
      { accessorKey: 'num' },
      { accessorKey: 'zero' },
      { accessorKey: 'boolFalse' },
      { accessorKey: 'boolTrue' },
      { accessorKey: 'missing' },
      { accessorKey: 'noProto' },
      { accessorKey: 'customStr' },
      { id: 'nested', accessorKey: 'nested.label' },
      { id: 'computed', accessorFn: (row) => `fn:${row.str}` },
      { id: 'displayOnly' },
    ]

    function Harness() {
      const table = createTable({
        data,
        columns,
        features: stockFeatures,
        renderFallbackValue: 'N/A',
        getRowId: (row) => row.id,
      })
      const row = table.getRowModel().rows[0]!
      const headers = table.getHeaderGroups()[0]!.headers

      return (
        <>
          {row.getAllCells().map((cell) => (
            <output aria-label={`cell:${cell.column.id}`}>
              <table.FlexRender cell={cell} />
            </output>
          ))}
          {headers.map((header) => (
            <output aria-label={`header:${header.column.id}`}>
              <table.FlexRender header={header} />
            </output>
          ))}
        </>
      )
    }

    render(() => <Harness />)

    expect(screen.getByRole('status', { name: 'cell:str' }).textContent).toBe(
      'Ada',
    )
    expect(screen.getByRole('status', { name: 'cell:num' }).textContent).toBe(
      '42',
    )
    expect(screen.getByRole('status', { name: 'cell:zero' }).textContent).toBe(
      '0',
    )
    expect(
      screen.getByRole('status', { name: 'cell:boolFalse' }).textContent,
    ).toBe('false')
    expect(
      screen.getByRole('status', { name: 'cell:boolTrue' }).textContent,
    ).toBe('true')
    expect(
      screen.getByRole('status', { name: 'cell:missing' }).textContent,
    ).toBe('N/A')
    expect(
      screen.getByRole('status', { name: 'cell:noProto' }).textContent,
    ).toBe('')
    expect(
      screen.getByRole('status', { name: 'cell:customStr' }).textContent,
    ).toBe('custom-str')
    expect(
      screen.getByRole('status', { name: 'cell:nested' }).textContent,
    ).toBe('deep')
    expect(
      screen.getByRole('status', { name: 'cell:computed' }).textContent,
    ).toBe('fn:Ada')
    expect(
      screen.getByRole('status', { name: 'cell:displayOnly' }).textContent,
    ).toBe('N/A')

    expect(screen.getByRole('status', { name: 'header:str' }).textContent).toBe(
      'str',
    )
    expect(
      screen.getByRole('status', { name: 'header:computed' }).textContent,
    ).toBe('computed')
    expect(
      screen.getByRole('status', { name: 'header:displayOnly' }).textContent,
    ).toBe('')
  })

  test('respects _valuesCache and custom overrides of cell/row/table/header methods', () => {
    function Harness() {
      const table = createTable({
        data: [{ id: '1', name: 'Original' }],
        columns: [{ accessorKey: 'name' }],
        features: stockFeatures,
        getRowId: (row) => row.id,
      })

      const row = table.getRowModel().rows[0]!
      const cachedCell = row.getAllCells()[0]!
      ;(row as unknown as { _valuesCache: Record<string, unknown> })._valuesCache =
        { name: 'FromCache' }

      const table2 = createTable({
        data: [{ id: '1', name: 'Original' }],
        columns: [{ accessorKey: 'name' }],
        features: stockFeatures,
        getRowId: (row) => row.id,
      })
      const overriddenGetValueCell = table2.getRowModel().rows[0]!.getAllCells()[0]!
      overriddenGetValueCell.getValue = (() => 'OverrideGetValue') as never

      const table3 = createTable({
        data: [{ id: '1', name: 'Original' }],
        columns: [{ accessorKey: 'name' }],
        features: stockFeatures,
        getRowId: (row) => row.id,
      })
      const overriddenCtxCell = table3.getRowModel().rows[0]!.getAllCells()[0]!
      overriddenCtxCell.getContext = () =>
        ({ renderValue: () => 'OverrideCtx' }) as never

      const table4 = createTable({
        data: [{ id: '1', name: 'Original' }],
        columns: [{ accessorKey: 'name' }],
        features: stockFeatures,
        getRowId: (row) => row.id,
      })
      const header = table4.getHeaderGroups()[0]!.headers[0]!
      header.getContext = () =>
        ({
          header: { column: { columnDef: { accessorKey: 'OverrideHeader' } } },
        }) as never

      return (
        <>
          <output aria-label="cached">
            <FlexRender cell={cachedCell} />
          </output>
          <output aria-label="override-get-value">
            <FlexRender cell={overriddenGetValueCell} />
          </output>
          <output aria-label="override-ctx">
            <FlexRender cell={overriddenCtxCell} />
          </output>
          <output aria-label="override-header">
            <FlexRender header={header} />
          </output>
        </>
      )
    }

    render(() => <Harness />)

    expect(screen.getByRole('status', { name: 'cached' }).textContent).toBe(
      'FromCache',
    )
    expect(
      screen.getByRole('status', { name: 'override-get-value' }).textContent,
    ).toBe('OverrideGetValue')
    expect(
      screen.getByRole('status', { name: 'override-ctx' }).textContent,
    ).toBe('OverrideCtx')
    expect(
      screen.getByRole('status', { name: 'override-header' }).textContent,
    ).toBe('OverrideHeader')
  })

  test('invalidates plainById on columns swap and handles prototype property column ids safely', () => {
    type RowItem = {
      id: string
      a: string
      b: string
      toString: string
      constructor: string
    }

    function Harness() {
      const [useB, setUseB] = createSignal(false)
      const colsA: Array<ColumnDef<typeof stockFeatures, RowItem>> = [
        { id: 'slot', accessorKey: 'a' },
        { id: 'toString', accessorKey: 'a' },
        { id: 'constructor', accessorKey: 'b' },
      ]
      const colsB: Array<ColumnDef<typeof stockFeatures, RowItem>> = [
        { id: 'slot', accessorKey: 'b' },
        { id: 'toString', accessorKey: 'b' },
        { id: 'constructor', accessorKey: 'a' },
      ]

      const table = createTable({
        data: [
          {
            id: '1',
            a: 'Alpha',
            b: 'Beta',
            toString: 'TS',
            constructor: 'Ctor',
          },
        ],
        get columns() {
          return useB() ? colsB : colsA
        },
        features: stockFeatures,
        getRowId: (row) => row.id,
      })

      return (
        <>
          <output aria-label="slot">
            <FlexRender cell={table.getRowModel().rows[0]!.getAllCells()[0]!} />
          </output>
          <output aria-label="toString">
            <FlexRender cell={table.getRowModel().rows[0]!.getAllCells()[1]!} />
          </output>
          <output aria-label="constructor">
            <FlexRender cell={table.getRowModel().rows[0]!.getAllCells()[2]!} />
          </output>
          <button onClick={() => setUseB(true)}>Swap columns</button>
        </>
      )
    }

    render(() => <Harness />)

    expect(screen.getByRole('status', { name: 'slot' }).textContent).toBe(
      'Alpha',
    )
    expect(screen.getByRole('status', { name: 'toString' }).textContent).toBe(
      'Alpha',
    )
    expect(
      screen.getByRole('status', { name: 'constructor' }).textContent,
    ).toBe('Beta')

    fireEvent.click(screen.getByRole('button', { name: 'Swap columns' }))

    expect(screen.getByRole('status', { name: 'slot' }).textContent).toBe(
      'Beta',
    )
    expect(screen.getByRole('status', { name: 'toString' }).textContent).toBe(
      'Beta',
    )
    expect(
      screen.getByRole('status', { name: 'constructor' }).textContent,
    ).toBe('Alpha')
  })

  test('reacts to real table.setGrouping toggle, createStore row updates, accessor templates, and preserves stateful custom cells', () => {
    type RowItem = { id: string; name: string }
    let customCellExecutions = 0
    let customCellCleanups = 0
    let accessorCellExecutions = 0
    let accessorCellCleanups = 0
    let showCellExecutions = 0
    let showCellCleanups = 0

    function Harness() {
      const [rows, setRows] = createStore<Array<RowItem>>([
        { id: '1', name: 'Ada' },
      ])
      const [unrelatedMeta, setUnrelatedMeta] = createSignal(0)
      const [accessorSig, setAccessorSig] = createSignal('sig-1')

      const table = createTable({
        data: rows,
        get meta() {
          return { tick: unrelatedMeta() }
        },
        columns: [
          { id: 'plain', accessorKey: 'name' },
          {
            id: 'storeCell',
            accessorKey: 'name',
            cell: ({ row }) => {
              customCellExecutions++
              const [localCount, setLocalCount] = createSignal(0)
              onCleanup(() => {
                customCellCleanups++
              })
              return (
                <>
                  <span>
                    {row.original.name}:{localCount()}
                  </span>
                  <button onClick={() => setLocalCount((c) => c + 1)}>
                    Inc local
                  </button>
                </>
              )
            },
          },
          {
            id: 'accessorCell',
            accessorKey: 'name',
            cell: () => {
              accessorCellExecutions++
              onCleanup(() => {
                accessorCellCleanups++
              })
              return () => accessorSig()
            },
          },
          {
            id: 'showCell',
            accessorKey: 'name',
            cell: () => {
              showCellExecutions++
              const [editing, setEditing] = createSignal(false)
              onCleanup(() => {
                showCellCleanups++
              })
              return (
                <Show
                  when={editing()}
                  fallback={
                    <button onClick={() => setEditing(true)}>Edit cell</button>
                  }
                >
                  <span>EDITING</span>
                </Show>
              )
            },
          },
        ],
        features: stockFeatures,
        getRowId: (row) => row.id,
      })

      const cells = table.getRowModel().rows[0]!.getAllCells()

      return (
        <>
          <output aria-label="plain-groupable">
            <FlexRender cell={cells[0]!} />
          </output>
          <output aria-label="store-cell">
            <FlexRender cell={cells[1]!} />
          </output>
          <output aria-label="accessor-cell">
            <FlexRender cell={cells[2]!} />
          </output>
          <output aria-label="show-cell">
            <FlexRender cell={cells[3]!} />
          </output>
          <button onClick={() => table.setGrouping(['plain'])}>
            Group plain
          </button>
          <button onClick={() => table.setGrouping([])}>Ungroup</button>
          <button onClick={() => setRows(0, 'name', 'Grace')}>
            Update store
          </button>
          <button onClick={() => setUnrelatedMeta((v) => v + 1)}>
            Bump meta
          </button>
          <button onClick={() => setAccessorSig('sig-2')}>Bump accessor</button>
        </>
      )
    }

    render(() => <Harness />)

    expect(
      screen.getByRole('status', { name: 'plain-groupable' }).textContent,
    ).toBe('Ada')
    expect(screen.getByRole('status', { name: 'store-cell' }).textContent).toBe(
      'Ada:0Inc local',
    )
    expect(
      screen.getByRole('status', { name: 'accessor-cell' }).textContent,
    ).toBe('sig-1')
    expect(customCellExecutions).toBe(1)
    expect(accessorCellExecutions).toBe(1)
    expect(showCellExecutions).toBe(1)

    // Stateful <Show> child updates without destroying/remounting cell factory
    fireEvent.click(screen.getByRole('button', { name: 'Edit cell' }))
    expect(screen.getByRole('status', { name: 'show-cell' }).textContent).toBe(
      'EDITING',
    )
    expect(showCellExecutions).toBe(1)
    expect(showCellCleanups).toBe(0)

    // Local cell signal state survives unrelated meta & grouping changes
    fireEvent.click(screen.getByRole('button', { name: 'Inc local' }))
    expect(screen.getByRole('status', { name: 'store-cell' }).textContent).toBe(
      'Ada:1Inc local',
    )

    fireEvent.click(screen.getByRole('button', { name: 'Bump meta' }))
    expect(customCellExecutions).toBe(1)

    fireEvent.click(screen.getByRole('button', { name: 'Update store' }))
    expect(screen.getByRole('status', { name: 'store-cell' }).textContent).toBe(
      'Grace:1Inc local',
    )
    expect(customCellExecutions).toBe(1)

    // Reactive accessor template updates without re-running factory or cleanup
    fireEvent.click(screen.getByRole('button', { name: 'Bump accessor' }))
    expect(
      screen.getByRole('status', { name: 'accessor-cell' }).textContent,
    ).toBe('sig-2')
    expect(accessorCellExecutions).toBe(1)
    expect(accessorCellCleanups).toBe(0)

    // Grouping an unrelated column must NOT tear down or remount storeCell/showCell
    fireEvent.click(screen.getByRole('button', { name: 'Group plain' }))
    expect(
      screen.getByRole('status', { name: 'plain-groupable' }).textContent,
    ).toBe('')
    expect(screen.getByRole('status', { name: 'store-cell' }).textContent).toBe(
      'Grace:1Inc local',
    )
    expect(screen.getByRole('status', { name: 'show-cell' }).textContent).toBe(
      'EDITING',
    )
    expect(customCellExecutions).toBe(1)
    expect(customCellCleanups).toBe(0)
    expect(showCellExecutions).toBe(1)
    expect(showCellCleanups).toBe(0)

    fireEvent.click(screen.getByRole('button', { name: 'Ungroup' }))
    expect(
      screen.getByRole('status', { name: 'plain-groupable' }).textContent,
    ).toBe('Grace')
    expect(customCellExecutions).toBe(1)
    expect(customCellCleanups).toBe(0)
    expect(showCellExecutions).toBe(1)
    expect(showCellCleanups).toBe(0)
  })

  test('handles standalone FlexRender without createTable and reactive prop kind switching', () => {
    const fakeCell = {
      table: {},
      column: { columnDef: { cell: 'standalone-cell' } },
      getContext: () => ({}),
    } as never
    const fakeHeader = {
      column: { table: {}, columnDef: { header: 'standalone-header' } },
      getContext: () => ({}),
    } as never
    const fakeFooter = {
      column: { table: {}, columnDef: { footer: 'standalone-footer' } },
      getContext: () => ({}),
    } as never

    function Harness() {
      const [kind, setKind] = createSignal<'cell' | 'header' | 'footer' | 'none'>(
        'cell',
      )

      const dynamicProps = {
        get cell() {
          return kind() === 'cell' ? fakeCell : undefined
        },
        get header() {
          return kind() === 'header' ? fakeHeader : undefined
        },
        get footer() {
          return kind() === 'footer' ? fakeFooter : undefined
        },
      } as unknown as { cell: never }

      return (
        <>
          <output aria-label="switched">
            <FlexRender {...dynamicProps} />
          </output>
          <button onClick={() => setKind('header')}>To header</button>
          <button onClick={() => setKind('footer')}>To footer</button>
          <button onClick={() => setKind('none')}>To none</button>
        </>
      )
    }

    render(() => <Harness />)

    expect(screen.getByRole('status', { name: 'switched' }).textContent).toBe(
      'standalone-cell',
    )
    fireEvent.click(screen.getByRole('button', { name: 'To header' }))
    expect(screen.getByRole('status', { name: 'switched' }).textContent).toBe(
      'standalone-header',
    )
    fireEvent.click(screen.getByRole('button', { name: 'To footer' }))
    expect(screen.getByRole('status', { name: 'switched' }).textContent).toBe(
      'standalone-footer',
    )
    fireEvent.click(screen.getByRole('button', { name: 'To none' }))
    expect(screen.getByRole('status', { name: 'switched' }).textContent).toBe('')
  })
})
