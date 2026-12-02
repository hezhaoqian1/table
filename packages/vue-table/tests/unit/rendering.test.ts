// @vitest-environment jsdom

import { afterEach, describe, expect, test, vi } from 'vitest'
import { defineComponent, h, markRaw, nextTick, ref } from 'vue'
import { cleanup, fireEvent, render, screen } from '@testing-library/vue'
import { stockFeatures } from '@tanstack/table-core'
import { FlexRender } from '../../src/FlexRender'
import { createTableHook } from '../../src/createTableHook'
import { useTable } from '../../src/useTable'
import type { ColumnDef } from '@tanstack/table-core'

afterEach(cleanup)

function outputText(name: string) {
  return screen.getByRole('status', { name }).textContent
}

describe('FlexRender', () => {
  test('supports cell modes, header/footer shorthand, and legacy props', () => {
    const normalContext = { value: 'Normal' }
    const aggregatedContext = { value: 'Aggregated' }
    const headerContext = { label: 'Title' }
    const footerContext = { label: 'Total' }
    const normalCellRenderer = vi.fn(
      (context: typeof normalContext) => `cell:${context.value}`,
    )
    const aggregatedCellRenderer = vi.fn(
      (context: typeof aggregatedContext) => `sum:${context.value}`,
    )
    const headerRenderer = vi.fn(
      (context: typeof headerContext) => `header:${context.label}`,
    )
    const footerRenderer = vi.fn(
      (context: typeof footerContext) => `footer:${context.label}`,
    )
    const placeholderRenderer = vi.fn(() => 'should-not-render')

    const Root = defineComponent({
      setup() {
        return () =>
          h('output', { 'aria-label': 'Flex render output' }, [
            h(FlexRender, {
              cell: {
                column: {
                  columnDef: {
                    cell: normalCellRenderer,
                  },
                },
                getContext: () => normalContext,
              },
            }),
            h(FlexRender, {
              cell: {
                column: {
                  columnDef: {
                    cell: normalCellRenderer,
                    aggregatedCell: aggregatedCellRenderer,
                  },
                },
                getContext: () => aggregatedContext,
                getIsAggregated: () => true,
              },
            }),
            h(FlexRender, {
              cell: {
                column: {
                  columnDef: {
                    cell: placeholderRenderer,
                  },
                },
                getContext: () => normalContext,
                getIsPlaceholder: () => true,
              },
            }),
            h(FlexRender, {
              header: {
                column: {
                  columnDef: {
                    header: headerRenderer,
                  },
                },
                getContext: () => headerContext,
              },
            }),
            h(FlexRender, {
              footer: {
                column: {
                  columnDef: {
                    footer: footerRenderer,
                  },
                },
                getContext: () => footerContext,
              },
            }),
            h(FlexRender, {
              render: (context: { value: string }) => `legacy:${context.value}`,
              props: { value: 'Legacy' },
            }),
          ])
      },
    })

    render(Root)

    expect(outputText('Flex render output')).toBe(
      'cell:Normalsum:Aggregatedheader:Titlefooter:Totallegacy:Legacy',
    )
    expect(normalCellRenderer).toHaveBeenCalledOnce()
    expect(normalCellRenderer).toHaveBeenCalledWith(normalContext)
    expect(aggregatedCellRenderer).toHaveBeenCalledWith(aggregatedContext)
    expect(placeholderRenderer).not.toHaveBeenCalled()
    expect(headerRenderer).toHaveBeenCalledWith(headerContext)
    expect(footerRenderer).toHaveBeenCalledWith(footerContext)
  })

  test('updates when the shorthand cell prop is replaced', async () => {
    const cell = ref({
      column: {
        columnDef: {
          cell: (context: { value: string }) => `cell:${context.value}`,
        },
      },
      getContext: () => ({ value: 'Ada' }),
    })
    const Root = defineComponent({
      setup() {
        return () =>
          h(
            'output',
            { 'aria-label': 'Reactive flex render' },
            h(FlexRender, { cell: cell.value }),
          )
      },
    })

    render(Root)

    expect(outputText('Reactive flex render')).toBe('cell:Ada')

    cell.value = {
      column: cell.value.column,
      getContext: () => ({ value: 'Grace' }),
    }
    await nextTick()

    expect(outputText('Reactive flex render')).toBe('cell:Grace')
  })
})

describe('table.Subscribe', () => {
  test('updates mounted content for the atom read by its child', async () => {
    const Root = defineComponent({
      setup() {
        const table = useTable<typeof stockFeatures, { id: string }>({
          data: [{ id: '1' }],
          columns: [{ id: 'id', accessorKey: 'id' }],
          features: stockFeatures,
          getRowId: (row) => row.id,
        })

        return () =>
          h('main', [
            table.Subscribe({
              children: (atoms) =>
                h(
                  'output',
                  { 'aria-label': 'Subscribed row selection' },
                  String(Boolean(atoms.rowSelection.get()['1'])),
                ),
            }),
            h(
              'button',
              {
                onClick: () => table.getRow('1').toggleSelected(true),
              },
              'Select subscribed row',
            ),
          ])
      },
    })

    render(Root)

    expect(outputText('Subscribed row selection')).toBe('false')

    await fireEvent.click(
      screen.getByRole('button', { name: 'Select subscribed row' }),
    )

    expect(outputText('Subscribed row selection')).toBe('true')
  })
})

describe('createTableHook', () => {
  type Data = { id: string; title: string }

  const TableBadge = defineComponent({
    setup() {
      return () => h('span', 'table-component')
    },
  })
  const CellBadge = defineComponent({
    setup() {
      return () => h('span', 'cell-component')
    },
  })
  const HeaderBadge = defineComponent({
    setup() {
      return () => h('span', 'header-component')
    },
  })

  const hook = createTableHook({
    features: stockFeatures,
    getRowId: (row: Data) => `row-${row.id}`,
    tableComponents: { TableBadge },
    cellComponents: { CellBadge },
    headerComponents: { HeaderBadge },
  })
  const columnHelper = hook.createAppColumnHelper<Data>()
  const columns = columnHelper.columns([
    columnHelper.accessor('title', {
      header: (context) => `header:${context.column.id}`,
      cell: (context) => `cell:${context.getValue()}`,
      aggregatedCell: (context) => `aggregate:${context.getValue()}`,
      footer: (context) => `footer:${context.column.id}`,
    }),
  ])

  test('binds defaults, wrapper components, and all three contexts', () => {
    const tableContextCaptor = vi.fn<(value: unknown) => void>()
    const cellContextCaptor = vi.fn<(value: unknown) => void>()
    const headerContextCaptor = vi.fn<(value: unknown) => void>()
    const footerContextCaptor = vi.fn<(value: unknown) => void>()
    let createdTable: unknown
    let originalCell: unknown
    let originalHeader: unknown
    let originalFooter: unknown
    let firstRowId: string | undefined

    const TableConsumer = defineComponent({
      setup() {
        const table = hook.useTableContext<Data>()
        tableContextCaptor(table)

        return () => h(table.TableBadge)
      },
    })
    const CellConsumer = defineComponent({
      setup() {
        const cell = hook.useCellContext<string>()
        cellContextCaptor(cell)

        return () => [h(cell.CellBadge), h(cell.FlexRender)]
      },
    })
    const HeaderConsumer = defineComponent({
      setup() {
        const header = hook.useHeaderContext<string>()
        headerContextCaptor(header)

        return () => [h(header.HeaderBadge), h(header.FlexRender)]
      },
    })
    const FooterConsumer = defineComponent({
      setup() {
        const header = hook.useHeaderContext<string>()
        footerContextCaptor(header)

        return () => h(header.FlexRender)
      },
    })
    const Root = defineComponent({
      setup() {
        const table = hook.useAppTable({
          data: [{ id: '1', title: 'First' }],
          columns,
        })
        const row = table.getRowModel().rows[0]!
        const cell = row.getAllCells()[0]!
        const header = table.getHeaderGroups()[0]!.headers[0]!
        const footer = table.getFooterGroups()[0]!.headers[0]!

        createdTable = table
        originalCell = cell
        originalHeader = header
        originalFooter = footer
        firstRowId = row.id

        return () =>
          h(
            'main',
            h(table.AppTable, null, {
              default: () => [
                h(TableConsumer),
                h(
                  table.AppCell,
                  { cell },
                  {
                    default: () => h(CellConsumer),
                  },
                ),
                h(
                  table.AppHeader,
                  { header },
                  {
                    default: () => h(HeaderConsumer),
                  },
                ),
                h(
                  table.AppFooter,
                  { header: footer },
                  {
                    default: () => h(FooterConsumer),
                  },
                ),
              ],
            }),
          )
      },
    })

    render(Root)

    expect(hook.appFeatures).toBe(stockFeatures)
    expect(firstRowId).toBe('row-1')
    expect(tableContextCaptor).toHaveBeenCalledWith(createdTable)
    expect(cellContextCaptor).toHaveBeenCalledWith(originalCell)
    expect(headerContextCaptor).toHaveBeenCalledWith(originalHeader)
    expect(footerContextCaptor).toHaveBeenCalledWith(originalFooter)
    expect(screen.getByText('table-component').textContent).toBe(
      'table-component',
    )
    expect(screen.getByText('cell-component').textContent).toBe(
      'cell-component',
    )
    expect(screen.getByText('header-component').textContent).toBe(
      'header-component',
    )
    expect(screen.getByRole('main').textContent).toBe(
      'table-componentcell-componentcell:First' +
        'header-componentheader:titlefooter:title',
    )
  })

  test('keyed wrappers follow new cells and headers with the same id', async () => {
    function titleColumns(label: string) {
      return columnHelper.columns([
        columnHelper.accessor('title', { header: 'Title', meta: { label } }),
      ])
    }

    const CellConsumer = defineComponent({
      setup() {
        const cell = hook.useCellContext<string>()
        return () =>
          h('output', { 'aria-label': 'Context cell' }, cell.getValue())
      },
    })
    const HeaderConsumer = defineComponent({
      setup() {
        const header = hook.useHeaderContext<string>()
        return () =>
          h(
            'output',
            { 'aria-label': 'Context header' },
            (header.column.columnDef.meta as { label: string }).label,
          )
      },
    })
    const data = ref<Array<Data>>([{ id: '1', title: 'First' }])
    const tableColumns = ref(titleColumns('Before'))
    const Root = defineComponent({
      setup() {
        const table = hook.useAppTable({
          data,
          get columns() {
            return tableColumns.value
          },
        })

        return () => [
          ...table
            .getHeaderGroups()[0]!
            .headers.map((header) =>
              h(
                table.AppHeader,
                { header, key: header.id },
                { default: () => h(HeaderConsumer) },
              ),
            ),
          ...table.getRowModel().rows.flatMap((row) =>
            row.getAllCells().map((cell) =>
              h(
                table.AppCell,
                { cell, key: cell.id },
                {
                  default: ({ cell: slotCell }: { cell: typeof cell }) => [
                    h(
                      'output',
                      { 'aria-label': 'Slot cell' },
                      slotCell.getValue() as string,
                    ),
                    h(CellConsumer),
                  ],
                },
              ),
            ),
          ),
        ]
      },
    })

    render(Root)

    expect(outputText('Slot cell')).toBe('First')
    expect(outputText('Context cell')).toBe('First')
    expect(outputText('Context header')).toBe('Before')

    data.value = [{ id: '1', title: 'Second' }]
    await nextTick()

    expect(outputText('Slot cell')).toBe('Second')
    expect(outputText('Context cell')).toBe('Second')

    tableColumns.value = titleColumns('After')
    await nextTick()

    expect(outputText('Context header')).toBe('After')
  })

  test('bound cell render helpers preserve aggregate and placeholder modes', async () => {
    const mode = ref<'aggregate' | 'placeholder'>('aggregate')
    const CellConsumer = defineComponent({
      setup() {
        const cell = hook.useCellContext<string>()
        return () =>
          h('output', { 'aria-label': 'Bound cell mode' }, h(cell.FlexRender))
      },
    })
    const Root = defineComponent({
      setup() {
        const table = hook.useAppTable({
          data: [{ id: '1', title: 'First' }],
          columns,
        })
        const cell = table.getRowModel().rows[0]!.getAllCells()[0]!

        vi.spyOn(cell, 'getIsAggregated').mockImplementation(
          () => mode.value === 'aggregate',
        )
        vi.spyOn(cell, 'getIsPlaceholder').mockImplementation(
          () => mode.value === 'placeholder',
        )

        return () =>
          h(
            table.AppCell,
            { cell },
            {
              default: () => h(CellConsumer),
            },
          )
      },
    })

    render(Root)

    expect(outputText('Bound cell mode')).toBe('aggregate:First')

    mode.value = 'placeholder'
    await nextTick()

    expect(outputText('Bound cell mode')).toBe('')
  })

  test.each([
    ['useTableContext', () => hook.useTableContext()],
    ['useCellContext', () => hook.useCellContext()],
    ['useHeaderContext', () => hook.useHeaderContext()],
  ])('%s throws a focused error outside its provider', (name, readContext) => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const Consumer = defineComponent({
      setup() {
        readContext()
        return () => null
      },
    })

    try {
      expect(() => render(Consumer)).toThrowError(
        new RegExp(`\\\`${name}\\\` must be used within`),
      )
    } finally {
      warning.mockRestore()
    }
  })
})

describe('FlexRender stock fast path & functional component semantics', () => {
  test('renders stock plain accessor types, fallbacks, null-proto values, dotted keys, accessorFn, and stock headers', () => {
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

    const Root = defineComponent({
      setup() {
        const table = useTable<typeof stockFeatures, RowItem>({
          data,
          columns,
          features: stockFeatures,
          renderFallbackValue: 'N/A',
          getRowId: (row) => row.id,
        })
        const row = table.getRowModel().rows[0]!
        const headers = table.getHeaderGroups()[0]!.headers

        return () =>
          h('div', [
            ...row.getAllCells().map((cell) =>
              h(
                'output',
                { 'aria-label': `cell:${cell.column.id}` },
                h(FlexRender, { cell }),
              ),
            ),
            ...headers.map((header) =>
              h(
                'output',
                { 'aria-label': `header:${header.column.id}` },
                h(FlexRender, { header }),
              ),
            ),
          ])
      },
    })

    render(Root)

    expect(outputText('cell:str')).toBe('Ada')
    expect(outputText('cell:num')).toBe('42')
    expect(outputText('cell:zero')).toBe('0')
    expect(outputText('cell:boolFalse')).toBe('false')
    expect(outputText('cell:boolTrue')).toBe('true')
    expect(outputText('cell:missing')).toBe('N/A')
    expect(outputText('cell:noProto')).toBe('')
    expect(outputText('cell:customStr')).toBe('custom-str')
    expect(outputText('cell:nested')).toBe('deep')
    expect(outputText('cell:computed')).toBe('fn:Ada')
    expect(outputText('cell:displayOnly')).toBe('N/A')

    expect(outputText('header:str')).toBe('str')
    expect(outputText('header:computed')).toBe('computed')
    expect(outputText('header:displayOnly')).toBe('')
  })

  test('respects _valuesCache and custom overrides of cell/header methods', () => {
    type SimpleRow = { id: string; name: string }
    const Root = defineComponent({
      setup() {
        const t1 = useTable<typeof stockFeatures, SimpleRow>({
          data: [{ id: '1', name: 'Original' }],
          columns: [{ accessorKey: 'name' }],
          features: stockFeatures,
          getRowId: (row) => row.id,
        })
        const row1 = t1.getRowModel().rows[0]!
        const cachedCell = row1.getAllCells()[0]!
        ;(row1 as unknown as { _valuesCache: Record<string, unknown> })._valuesCache =
          { name: 'FromCache' }

        const t2 = useTable<typeof stockFeatures, SimpleRow>({
          data: [{ id: '1', name: 'Original' }],
          columns: [{ accessorKey: 'name' }],
          features: stockFeatures,
          getRowId: (row) => row.id,
        })
        const overrideGetVal = t2.getRowModel().rows[0]!.getAllCells()[0]!
        overrideGetVal.getValue = (() => 'OverrideGetValue') as never

        const t3 = useTable<typeof stockFeatures, SimpleRow>({
          data: [{ id: '1', name: 'Original' }],
          columns: [{ accessorKey: 'name' }],
          features: stockFeatures,
          getRowId: (row) => row.id,
        })
        const overrideCtx = t3.getRowModel().rows[0]!.getAllCells()[0]!
        overrideCtx.getContext = () =>
          ({ renderValue: () => 'OverrideCtx' }) as never

        const t4 = useTable<typeof stockFeatures, SimpleRow>({
          data: [{ id: '1', name: 'Original' }],
          columns: [{ accessorKey: 'name' }],
          features: stockFeatures,
          getRowId: (row) => row.id,
        })
        const overrideHeader = t4.getHeaderGroups()[0]!.headers[0]!
        overrideHeader.getContext = () =>
          ({
            header: {
              column: { columnDef: { accessorKey: 'OverrideHeader' } },
            },
          }) as never

        return () =>
          h('div', [
            h('output', { 'aria-label': 'cached' }, h(FlexRender, { cell: cachedCell })),
            h('output', { 'aria-label': 'override-val' }, h(FlexRender, { cell: overrideGetVal })),
            h('output', { 'aria-label': 'override-ctx' }, h(FlexRender, { cell: overrideCtx })),
            h('output', { 'aria-label': 'override-hdr' }, h(FlexRender, { header: overrideHeader })),
          ])
      },
    })

    render(Root)

    expect(outputText('cached')).toBe('FromCache')
    expect(outputText('override-val')).toBe('OverrideGetValue')
    expect(outputText('override-ctx')).toBe('OverrideCtx')
    expect(outputText('override-hdr')).toBe('OverrideHeader')
  })

  test('invalidates plainById on columns ref swap, handles prototype column ids, Vue component objects, and real setGrouping', async () => {
    type RowItem = { id: string; a: string; b: string }
    const CustomComp = markRaw(
      defineComponent({
        props: { getValue: { type: Function, required: true } },
        setup(props) {
          return () => h('span', `comp:${String(props.getValue())}`)
        },
      }),
    )

    const colsA: Array<ColumnDef<typeof stockFeatures, RowItem>> = [
      { id: 'slot', accessorKey: 'a' },
      { id: 'toString', accessorKey: 'a' },
      { id: 'constructor', accessorKey: 'b' },
      { id: 'compCol', accessorKey: 'a', cell: CustomComp as never },
    ]
    const colsB: Array<ColumnDef<typeof stockFeatures, RowItem>> = [
      { id: 'slot', accessorKey: 'b' },
      { id: 'toString', accessorKey: 'b' },
      { id: 'constructor', accessorKey: 'a' },
      { id: 'compCol', accessorKey: 'b', cell: CustomComp as never },
    ]

    const activeCols = ref(colsA)
    let tableRef!: ReturnType<typeof useTable<typeof stockFeatures, RowItem>>

    const Root = defineComponent({
      setup() {
        const table = useTable<typeof stockFeatures, RowItem>({
          data: [{ id: '1', a: 'Alpha', b: 'Beta' }],
          columns: activeCols,
          features: stockFeatures,
          getRowId: (row) => row.id,
        })
        tableRef = table

        return () => {
          const cells = table.getRowModel().rows[0]!.getAllCells()
          return h('div', [
            h('output', { 'aria-label': 'slot' }, h(FlexRender, { cell: cells[0]! })),
            h('output', { 'aria-label': 'toString' }, h(FlexRender, { cell: cells[1]! })),
            h('output', { 'aria-label': 'constructor' }, h(FlexRender, { cell: cells[2]! })),
            h('output', { 'aria-label': 'compCol' }, h(FlexRender, { cell: cells[3]! })),
          ])
        }
      },
    })

    render(Root)

    expect(outputText('slot')).toBe('Alpha')
    expect(outputText('toString')).toBe('Alpha')
    expect(outputText('constructor')).toBe('Beta')
    expect(outputText('compCol')).toBe('comp:Alpha')

    activeCols.value = colsB
    await nextTick()

    expect(outputText('slot')).toBe('Beta')
    expect(outputText('toString')).toBe('Beta')
    expect(outputText('constructor')).toBe('Alpha')
    expect(outputText('compCol')).toBe('comp:Beta')

    tableRef.setGrouping(['slot'])
    await nextTick()
    expect(outputText('slot')).toBe('')
    expect(outputText('compCol')).toBe('comp:Beta')

    tableRef.setGrouping([])
    await nextTick()
    expect(outputText('slot')).toBe('Beta')
  })

  test('renders VNode array fragments and pre-built VNode templates without leaking context attributes or warnings', () => {
    type RowItem = { id: string; name: string }
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    try {
      const Root = defineComponent({
        setup() {
          const table = useTable<typeof stockFeatures, RowItem>({
            data: [{ id: '1', name: 'Ada' }],
            columns: [
              {
                id: 'multi',
                accessorKey: 'name',
                header: h('strong', 'User Header') as never,
                cell: ({ getValue }) => [
                  h('strong', 'User: '),
                  h('span', String(getValue())),
                ],
                footer: [h('em', 'Foot: '), h('span', 'End')] as never,
              },
              {
                id: 'staticVNode',
                accessorKey: 'name',
                cell: h('span', 'Static VNode') as never,
              },
            ],
            features: stockFeatures,
            getRowId: (row) => row.id,
          })

          const cells = table.getRowModel().rows[0]!.getAllCells()
          const header = table.getHeaderGroups()[0]!.headers[0]!
          const footer = table.getFooterGroups()[0]!.headers[0]!

          return () =>
            h('div', [
              h(
                'output',
                { 'aria-label': 'vnode-header' },
                h(FlexRender, { header }),
              ),
              h(
                'output',
                { 'aria-label': 'array-cell' },
                h(FlexRender, { cell: cells[0]! }),
              ),
              h(
                'output',
                { 'aria-label': 'vnode-cell' },
                h(FlexRender, { cell: cells[1]! }),
              ),
              h(
                'output',
                { 'aria-label': 'array-footer' },
                h(FlexRender, { footer }),
              ),
            ])
        },
      })

      render(Root)

      const headerOut = screen.getByRole('status', { name: 'vnode-header' })
      expect(headerOut.textContent).toBe('User Header')
      const strongEl = headerOut.querySelector('strong')!
      expect(strongEl.hasAttribute('column')).toBe(false)
      expect(strongEl.hasAttribute('header')).toBe(false)
      expect(strongEl.hasAttribute('table')).toBe(false)

      const cellOut = screen.getByRole('status', { name: 'vnode-cell' })
      expect(cellOut.textContent).toBe('Static VNode')
      const spanEl = cellOut.querySelector('span')!
      expect(spanEl.hasAttribute('cell')).toBe(false)
      expect(spanEl.hasAttribute('column')).toBe(false)
      expect(spanEl.hasAttribute('row')).toBe(false)
      expect(spanEl.hasAttribute('table')).toBe(false)

      expect(outputText('array-cell')).toBe('User: Ada')
      expect(outputText('array-footer')).toBe('Foot: End')
      expect(warnSpy).not.toHaveBeenCalled()
    } finally {
      warnSpy.mockRestore()
    }
  })
})
