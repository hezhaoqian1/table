// @vitest-environment jsdom

import { afterEach, describe, expect, test, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/dom'
import { createAtom } from '@tanstack/lit-store'
import { stockFeatures } from '@tanstack/table-core'
import { LitElement, html } from 'lit'
import { createTableHook } from '../../src/createTableHook'
import { FlexRender } from '../../src/flexRender'
import { TableController } from '../../src/TableController'
import { subscribe } from '../../src/subscribe-directive'
import type { Cell, ColumnDef, Header, RowSelectionState } from '../../src'

type Data = { id: string; name: string }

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

let elementId = 0

function mount<TElement extends LitElement>(
  elementClass: CustomElementConstructor,
): TElement {
  const tagName = `lit-table-render-test-${elementId++}`
  customElements.define(tagName, elementClass)
  const element = document.createElement(tagName) as TElement
  document.body.append(element)
  return element
}

function outputText(name: string) {
  return screen.getByRole('status', { name }).textContent.trim()
}

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe('FlexRender', () => {
  test('renders normal, aggregate, placeholder, header, and footer templates reactively', async () => {
    class FlexRenderTable extends LitElement {
      private controller = new TableController<typeof stockFeatures, Data>(this)
      private mode: 'normal' | 'aggregate' | 'placeholder' = 'normal'
      private cell?: Cell<typeof stockFeatures, Data, string>
      private header?: Header<typeof stockFeatures, Data, string>
      private footer?: Header<typeof stockFeatures, Data, string>

      createRenderRoot() {
        return this
      }

      setMode(mode: 'normal' | 'aggregate' | 'placeholder') {
        this.mode = mode
        this.requestUpdate()
      }

      protected render() {
        const table = this.controller.table({
          data: [{ id: '1', name: 'Ada' }],
          columns,
          features: stockFeatures,
          getRowId: (row) => row.id,
        })

        if (!this.cell) {
          this.cell = table.getRow('1').getAllCells()[0] as Cell<
            typeof stockFeatures,
            Data,
            string
          >
          this.header = table.getHeaderGroups()[0]!.headers[0] as Header<
            typeof stockFeatures,
            Data,
            string
          >
          this.footer = table.getFooterGroups()[0]!.headers[0] as Header<
            typeof stockFeatures,
            Data,
            string
          >
          vi.spyOn(this.cell, 'getIsAggregated').mockImplementation(
            () => this.mode === 'aggregate',
          )
          vi.spyOn(this.cell, 'getIsPlaceholder').mockImplementation(
            () => this.mode === 'placeholder',
          )
        }

        return html`
          <output aria-label="Rendered cell">
            ${FlexRender({ cell: this.cell })}
          </output>
          <output aria-label="Rendered header">
            ${FlexRender({ header: this.header! })}
          </output>
          <output aria-label="Rendered footer">
            ${FlexRender({ footer: this.footer! })}
          </output>
        `
      }
    }

    const element = mount<FlexRenderTable>(FlexRenderTable)
    await element.updateComplete

    expect(outputText('Rendered cell')).toBe('cell:Ada')
    expect(outputText('Rendered header')).toBe('header:name')
    expect(outputText('Rendered footer')).toBe('footer:name')

    element.setMode('aggregate')
    await element.updateComplete

    expect(outputText('Rendered cell')).toBe('aggregate:Ada')

    element.setMode('placeholder')
    await element.updateComplete

    expect(outputText('Rendered cell')).toBe('')

    element.setMode('normal')
    await element.updateComplete

    expect(outputText('Rendered cell')).toBe('cell:Ada')
  })
})

describe('table.subscribe', () => {
  test('updates both source overloads without rerendering an opted-out host', async () => {
    const hostRenderCaptor = vi.fn()

    class SubscribeTable extends LitElement {
      private controller = new TableController<typeof stockFeatures, Data>(this)

      createRenderRoot() {
        return this
      }

      protected render() {
        hostRenderCaptor()
        const table = this.controller.table(
          {
            data: [{ id: '1', name: 'Ada' }],
            columns,
            features: stockFeatures,
            getRowId: (row) => row.id,
          },
          () => ({}),
        )

        return html`
          ${table.subscribe(
            table.atoms.rowSelection,
            (selection) => html`
              <output aria-label="Subscribed atom selection">
                ${JSON.stringify(selection)}
              </output>
            `,
          )}
          ${table.subscribe(
            table.store,
            (state) => Boolean(state.rowSelection['1']),
            (selected) => html`
              <output aria-label="Subscribed selected row">
                ${String(selected)}
              </output>
            `,
          )}
          <button @click=${() => table.getRow('1').toggleSelected(true)}>
            Select subscribed row
          </button>
        `
      }
    }

    const element = mount<SubscribeTable>(SubscribeTable)
    await element.updateComplete

    expect(outputText('Subscribed atom selection')).toBe('{}')
    expect(outputText('Subscribed selected row')).toBe('false')

    fireEvent.click(
      screen.getByRole('button', { name: 'Select subscribed row' }),
    )

    await waitFor(() => {
      expect(outputText('Subscribed atom selection')).toBe('{"1":true}')
      expect(outputText('Subscribed selected row')).toBe('true')
    })
    expect(hostRenderCaptor).toHaveBeenCalledOnce()
  })

  test('disconnecting a directive unsubscribes its source', async () => {
    const sourceAtom = createAtom<RowSelectionState>({})
    const subscribeSpy = vi.spyOn(sourceAtom, 'subscribe')
    const templateCaptor = vi.fn<(selection: RowSelectionState) => void>()

    class SubscribeLifecycle extends LitElement {
      createRenderRoot() {
        return this
      }

      protected render() {
        return html`
          ${subscribe(sourceAtom, (selection) => {
            templateCaptor(selection)
            return html`
              <output aria-label="Directive lifecycle selection">
                ${JSON.stringify(selection)}
              </output>
            `
          })}
        `
      }
    }

    const element = mount<SubscribeLifecycle>(SubscribeLifecycle)
    await element.updateComplete

    expect(subscribeSpy).toHaveBeenCalledOnce()

    sourceAtom.set({ 1: true })
    await waitFor(() => {
      expect(outputText('Directive lifecycle selection')).toBe('{"1":true}')
    })

    element.remove()

    const callsAfterDisconnect = templateCaptor.mock.calls.length
    sourceAtom.set({ 2: true })

    expect(templateCaptor).toHaveBeenCalledTimes(callsAfterDisconnect)

    document.body.append(element)
    await element.updateComplete

    expect(subscribeSpy).toHaveBeenCalledTimes(2)
    await waitFor(() => {
      expect(outputText('Directive lifecycle selection')).toBe('{"2":true}')
    })

    sourceAtom.set({ 3: true })
    await waitFor(() => {
      expect(outputText('Directive lifecycle selection')).toBe('{"3":true}')
    })
  })

  test('keeps subscription alive across inline selector host rerenders, evaluates selector once, and shallow-compares object slices', async () => {
    const sourceAtom = createAtom({ count: 0, unrelated: 0 })
    const subscribeSpy = vi.spyOn(sourceAtom, 'subscribe')
    let selectorCalls = 0
    let templateCalls = 0

    class InlineSelectorHost extends LitElement {
      private tick = 0

      createRenderRoot() {
        return this
      }

      bumpTick() {
        this.tick++
        this.requestUpdate()
      }

      protected render() {
        const currentTick = this.tick
        return html`
          ${subscribe(
            sourceAtom,
            (s) => {
              selectorCalls++
              return { count: s.count }
            },
            (slice) => {
              templateCalls++
              return html`
                <output aria-label="Inline selector output">
                  ${currentTick}:${slice.count}
                </output>
              `
            },
          )}
        `
      }
    }

    const element = mount<InlineSelectorHost>(InlineSelectorHost)
    await element.updateComplete

    expect(subscribeSpy).toHaveBeenCalledTimes(1)
    expect(selectorCalls).toBe(1)
    expect(templateCalls).toBe(1)
    expect(outputText('Inline selector output')).toBe('0:0')

    // Host rerenders with fresh inline selector arrows must NOT tear down / re-subscribe
    element.bumpTick()
    await element.updateComplete
    element.bumpTick()
    await element.updateComplete

    expect(subscribeSpy).toHaveBeenCalledTimes(1)
    expect(selectorCalls).toBe(3)
    expect(templateCalls).toBe(3)
    expect(outputText('Inline selector output')).toBe('2:0')

    // Unrelated atom mutation returns a new `{ count: 0 }` object that is shallow-equal:
    // selector runs once, template must NOT re-render!
    sourceAtom.set({ count: 0, unrelated: 1 })
    await element.updateComplete

    expect(selectorCalls).toBe(4)
    expect(templateCalls).toBe(3)

    // Genuine slice change updates the island using the latest tick closure (`2`)
    sourceAtom.set({ count: 7, unrelated: 1 })
    await waitFor(() => {
      expect(outputText('Inline selector output')).toBe('2:7')
    })
    expect(subscribeSpy).toHaveBeenCalledTimes(1)
    expect(templateCalls).toBe(4)

    // Disconnect and reconnect with UNCHANGED state must NOT re-render template
    element.remove()
    document.body.append(element)
    await element.updateComplete
    expect(subscribeSpy).toHaveBeenCalledTimes(2)
    expect(templateCalls).toBe(4)

    // Distinct RegExp selector values must NOT be treated as shallow-equal
    const regexAtom = createAtom(/alpha/)
    let regexRenders = 0
    class RegexSubscribeHost extends LitElement {
      createRenderRoot() {
        return this
      }

      protected render() {
        return html`
          ${subscribe(
            regexAtom,
            (rx) => rx,
            (rx) => {
              regexRenders++
              return html`<output aria-label="Regex output">${rx.source}</output>`
            },
          )}
        `
      }
    }
    const rxEl = mount<RegexSubscribeHost>(RegexSubscribeHost)
    await rxEl.updateComplete
    expect(outputText('Regex output')).toBe('alpha')
    expect(regexRenders).toBe(1)

    regexAtom.set(/beta/)
    await waitFor(() => {
      expect(outputText('Regex output')).toBe('beta')
    })
    expect(regexRenders).toBe(2)
  })
})

describe('createTableHook runtime', () => {
  test('binds defaults, registered renderers, wrappers, and table context', async () => {
    const tableBadge = vi.fn(() => html`<span>table-badge</span>`)
    const cellBadge = vi.fn(
      (cell: Cell<typeof stockFeatures, Data>) =>
        html`<span>cell-badge:${cell.id}</span>`,
    )
    const headerBadge = vi.fn(
      (header: Header<typeof stockFeatures, Data>) =>
        html`<span>header-badge:${header.id}</span>`,
    )
    const hook = createTableHook({
      features: stockFeatures,
      enableRowSelection: false,
      getRowId: (row: Data) => `row-${row.id}`,
      tableComponents: { tableBadge },
      cellComponents: { cellBadge },
      headerComponents: { headerBadge },
    })
    const columnHelper = hook.createAppColumnHelper<Data>()
    const appColumns = columnHelper.columns([
      columnHelper.accessor('name', {
        header: ({ column }) => `header:${column.id}`,
        cell: ({ getValue }) => `cell:${getValue()}`,
        footer: ({ column }) => `footer:${column.id}`,
      }),
    ])
    const tableContextCaptor = vi.fn<(table: unknown) => void>()

    class TableContextConsumer extends LitElement {
      private tableConsumer = hook.useTableContext<Data>(this)

      createRenderRoot() {
        return this
      }

      protected render() {
        const table = this.tableConsumer.value
        tableContextCaptor(table)

        return html`
          <output aria-label="Table context available">
            ${String(Boolean(table))}
          </output>
        `
      }
    }
    customElements.define(
      'lit-table-context-consumer-test',
      TableContextConsumer,
    )

    class AppTable extends LitElement {
      private appTable = hook.useAppTable(this, {
        data: [{ id: '1', name: 'Ada' }],
        columns: appColumns,
        enableRowSelection: true,
      })
      table?: ReturnType<(typeof this.appTable)['table']>

      createRenderRoot() {
        return this
      }

      protected render() {
        const table = this.appTable.table()
        this.table = table
        const row = table.getRowModel().rows[0]!
        const cell = row.getAllCells()[0]!
        const header = table.getHeaderGroups()[0]!.headers[0]!
        const footer = table.getFooterGroups()[0]!.headers[0]!

        return html`
          <output aria-label="Row can be selected">
            ${String(row.getCanSelect())}
          </output>
          ${table.tableBadge()}
          ${table.AppCell(
            cell,
            (appCell) => html`
              ${appCell.cellBadge()}
              <output aria-label="Bound cell"> ${appCell.FlexRender()} </output>
            `,
          )}
          ${table.AppHeader(
            header,
            (appHeader) => html`
              ${appHeader.headerBadge()}
              <output aria-label="Bound header">
                ${appHeader.FlexRender()}
              </output>
            `,
          )}
          ${table.AppFooter(
            footer,
            (appFooter) => html`
              <output aria-label="Bound footer">
                ${appFooter.FlexRender()}
              </output>
            `,
          )}
          <lit-table-context-consumer-test></lit-table-context-consumer-test>
        `
      }
    }

    const element = mount<AppTable>(AppTable)
    await element.updateComplete
    await waitFor(() => {
      expect(outputText('Table context available')).toBe('true')
    })

    const table = element.table!
    const cell = table.getRowModel().rows[0]!.getAllCells()[0]!
    const header = table.getHeaderGroups()[0]!.headers[0]!

    expect(hook.appFeatures).toBe(stockFeatures)
    expect(table.FlexRender).toBe(FlexRender)
    expect(table.AppCell).toEqual(expect.any(Function))
    expect(table.AppHeader).toEqual(expect.any(Function))
    expect(table.AppFooter).toEqual(expect.any(Function))
    expect(outputText('Row can be selected')).toBe('true')
    expect(outputText('Bound cell')).toBe('cell:Ada')
    expect(outputText('Bound header')).toBe('header:name')
    expect(outputText('Bound footer')).toBe('footer:name')
    expect(screen.getByText(`cell-badge:${cell.id}`)).toBeTruthy()
    expect(screen.getByText(`header-badge:${header.id}`)).toBeTruthy()
    expect(screen.getByText('table-badge')).toBeTruthy()
    expect(cellBadge).toHaveBeenCalledWith(cell)
    expect(headerBadge).toHaveBeenCalledWith(header)
    expect(tableContextCaptor).toHaveBeenCalledWith(table)
  })

  test('bound cell FlexRender preserves aggregate and placeholder modes', async () => {
    const hook = createTableHook({
      features: stockFeatures,
    })
    const columnHelper = hook.createAppColumnHelper<Data>()
    const appColumns = columnHelper.columns([
      columnHelper.accessor('name', {
        cell: ({ getValue }) => `cell:${getValue()}`,
        aggregatedCell: ({ getValue }) => `aggregate:${getValue()}`,
      }),
    ])

    class BoundCellTable extends LitElement {
      private appTable = hook.useAppTable(this, {
        data: [{ id: '1', name: 'Ada' }],
        columns: appColumns,
        getRowId: (row) => row.id,
      })
      private mode: 'aggregate' | 'placeholder' | 'normal' = 'aggregate'
      private cell?: Cell<typeof stockFeatures, Data, string>

      createRenderRoot() {
        return this
      }

      setMode(mode: 'aggregate' | 'placeholder' | 'normal') {
        this.mode = mode
        this.requestUpdate()
      }

      protected render() {
        const table = this.appTable.table()
        if (!this.cell) {
          this.cell = table.getRow('1').getAllCells()[0] as Cell<
            typeof stockFeatures,
            Data,
            string
          >
          vi.spyOn(this.cell, 'getIsAggregated').mockImplementation(
            () => this.mode === 'aggregate',
          )
          vi.spyOn(this.cell, 'getIsPlaceholder').mockImplementation(
            () => this.mode === 'placeholder',
          )
        }

        return table.AppCell(
          this.cell,
          (cell) => html`
            <output aria-label="Bound cell mode"> ${cell.FlexRender()} </output>
          `,
        )
      }
    }

    const element = mount<BoundCellTable>(BoundCellTable)
    await element.updateComplete

    expect(outputText('Bound cell mode')).toBe('aggregate:Ada')

    element.setMode('placeholder')
    await element.updateComplete

    expect(outputText('Bound cell mode')).toBe('')

    element.setMode('normal')
    await element.updateComplete

    expect(outputText('Bound cell mode')).toBe('cell:Ada')
  })

  test('caches lexical cell/header bindings without prototype pollution, preserves _memo_*/table/custom/Symbol keys, handles cross-hook ping-pong, and skips context cascades on unchanged renders', async () => {
    const cellBadge = (cell: Cell<typeof stockFeatures, Data>) =>
      `badgeA:${cell.id}`
    const headerBadge = (header: Header<typeof stockFeatures, Data>) =>
      `hdrA:${header.id}`

    const hookA = createTableHook({
      features: stockFeatures,
      cellComponents: { cellBadge },
      headerComponents: { headerBadge },
    })
    const hookB = createTableHook({
      features: stockFeatures,
      cellComponents: {
        cellBadge: (cell: Cell<typeof stockFeatures, Data>) =>
          `badgeB:${cell.id}`,
      },
    })
    const memoCollisionHook = createTableHook({
      features: stockFeatures,
      cellComponents: {
        _memo_custom: () => 'MEMO_COMP',
      },
    })
    const tableKeyCollisionHook = createTableHook({
      features: stockFeatures,
      cellComponents: {
        table: () => 'TABLE_COMP',
      },
    })

    const plainCols: Array<ColumnDef<typeof stockFeatures, Data>> = [
      { id: 'name', accessorKey: 'name', footer: 'FooterName' },
    ]
    const data: Array<Data> = [
      { id: '1', name: 'Ada' },
      { id: '2', name: 'Grace' },
    ]

    let contextConsumerRenders = 0
    class CountConsumer extends LitElement {
      private consumer = hookA.useTableContext<Data>(this)
      createRenderRoot() {
        return this
      }
      protected render() {
        contextConsumerRenders++
        return html`<span>${this.consumer.value ? 'ok' : 'none'}</span>`
      }
    }
    customElements.define('lit-l4-count-consumer', CountConsumer)

    let cell0!: Cell<typeof stockFeatures, Data>
    let cell1!: Cell<typeof stockFeatures, Data>
    let header0!: Header<typeof stockFeatures, Data>
    let tableAProto!: object
    let headerAProto!: object
    let memoProto!: object
    let tableKeyProto!: object

    class ProtoHost extends LitElement {
      private appA = hookA.useAppTable(
        this,
        { data, columns: plainCols, getRowId: (r) => r.id },
        (s) => ({ sorting: s.sorting }),
      )
      private appB = hookB.useAppTable(this, {
        data,
        columns: plainCols,
        getRowId: (r) => r.id,
      })
      private appMemo = memoCollisionHook.useAppTable(this, {
        data,
        columns: plainCols,
        getRowId: (r) => r.id,
      })
      private appTableKey = tableKeyCollisionHook.useAppTable(this, {
        data,
        columns: plainCols,
        getRowId: (r) => r.id,
      })
      private tick = 0
      private phase: 'A' | 'B' | 'A_AGAIN' = 'A'

      createRenderRoot() {
        return this
      }

      bumpTick() {
        this.tick++
        this.requestUpdate()
      }

      setPhase(phase: 'A' | 'B' | 'A_AGAIN') {
        this.phase = phase
        this.requestUpdate()
      }

      protected render() {
        const tA = this.appA.table()
        const tB = this.appB.table()
        const tMemo = this.appMemo.table()
        const tKey = this.appTableKey.table()

        const rowsA = tA.getRowModel().rows
        cell0 = rowsA[0]!.getAllCells()[0]!
        cell1 = rowsA[1]!.getAllCells()[0]!
        header0 = tA.getHeaderGroups()[0]!.headers[0]!
        tableAProto = Object.getPrototypeOf(cell0) as object
        headerAProto = Object.getPrototypeOf(header0) as object

        const memoCell = tMemo.getRowModel().rows[0]!.getAllCells()[0]!
        memoProto = Object.getPrototypeOf(memoCell) as object
        const keyCell = tKey.getRowModel().rows[0]!.getAllCells()[0]!
        tableKeyProto = Object.getPrototypeOf(keyCell) as object

        const pingPongOutput =
          this.phase === 'B'
            ? tB.AppCell(
                cell0,
                (c) => html`${c.cellBadge()}|${c.FlexRender()}`,
              )
            : tA.AppCell(
                cell0,
                (c) => html`${c.cellBadge()}|${c.FlexRender()}`,
              )

        return html`
          <output aria-label="Tick">${this.tick}</output>
          <output aria-label="PingPong">${pingPongOutput}</output>
          <output aria-label="Cell1">
            ${tA.AppCell(
              cell1,
              (c) => html`${c.cellBadge()}|${c.FlexRender()}`,
            )}
          </output>
          <output aria-label="Header0">
            ${tA.AppHeader(
              header0,
              (h) => html`${h.headerBadge()}|${h.FlexRender()}`,
            )}
          </output>
          <output aria-label="Footer0">
            ${tA.AppFooter(
              header0,
              (h) => html`${h.headerBadge()}|${h.FlexRender()}`,
            )}
          </output>
          <output aria-label="MemoComp">
            ${tMemo.AppCell(memoCell, (c) => c._memo_custom())}
          </output>
          <output aria-label="TableKeyComp">
            ${tKey.AppCell(keyCell, (c) => (c.table as unknown as () => string)())}
          </output>
          <lit-l4-count-consumer></lit-l4-count-consumer>
        `
      }
    }

    const el = mount<ProtoHost>(ProtoHost)
    await el.updateComplete

    expect(outputText('PingPong')).toBe('badgeA:1_name|Ada')
    expect(outputText('Cell1')).toBe('badgeA:2_name|Grace')
    expect(outputText('Header0')).toBe('hdrA:name|name')
    expect(outputText('Footer0')).toBe('hdrA:name|FooterName')
    expect(outputText('MemoComp')).toBe('MEMO_COMP')
    expect(outputText('TableKeyComp')).toBe('TABLE_COMP')

    // Cached lexical bindings verified: zero _cellPrototype/_headerPrototype
    // pollution, stock fast path kept cell1._context undefined, and bound
    // helper references stay stable across ticks (zero per-render rebinding)!
    expect(Object.hasOwn(tableAProto, 'FlexRender')).toBe(false)
    expect(Object.hasOwn(tableAProto, 'cellBadge')).toBe(false)
    expect(Object.hasOwn(headerAProto, 'headerBadge')).toBe(false)
    expect(
      (cell1 as unknown as { _context?: unknown })._context,
    ).toBeUndefined()
    const cell1FlexBefore = (cell1 as unknown as { FlexRender?: unknown })
      .FlexRender
    const cell1BadgeBefore = (cell1 as unknown as { cellBadge?: unknown })
      .cellBadge
    const header0BadgeBefore = (header0 as unknown as { headerBadge?: unknown })
      .headerBadge

    // Zero prototype pollution for _memo_* and table keys too
    expect(Object.hasOwn(memoProto, 'FlexRender')).toBe(false)
    expect(Object.hasOwn(memoProto, '_memo_custom')).toBe(false)
    expect(Object.hasOwn(tableKeyProto, 'FlexRender')).toBe(false)

    // Unchanged host ticks must NOT cascade context consumer re-renders or
    // re-allocate bound helper closures on cached cell/header instances
    const consumerCountBefore = contextConsumerRenders
    el.bumpTick()
    await el.updateComplete
    el.bumpTick()
    await el.updateComplete
    expect(outputText('Tick')).toBe('2')
    expect(contextConsumerRenders).toBe(consumerCountBefore)
    expect((cell1 as unknown as { FlexRender?: unknown }).FlexRender).toBe(
      cell1FlexBefore,
    )
    expect((cell1 as unknown as { cellBadge?: unknown }).cellBadge).toBe(
      cell1BadgeBefore,
    )
    expect((header0 as unknown as { headerBadge?: unknown }).headerBadge).toBe(
      header0BadgeBefore,
    )

    // Cross-hook ping-pong: A -> B -> A must cleanly override and restore
    el.setPhase('B')
    await el.updateComplete
    expect(outputText('PingPong')).toBe('badgeB:1_name|Ada')
    el.setPhase('A_AGAIN')
    await el.updateComplete
    expect(outputText('PingPong')).toBe('badgeA:1_name|Ada')
    // AppHeader still renders header (not FooterName) after AppFooter ran on the same Header instance,
    // AND header0's headerBadge closure identity is preserved without rebinding!
    expect(outputText('Header0')).toBe('hdrA:name|name')
    expect(outputText('Footer0')).toBe('hdrA:name|FooterName')
    expect((header0 as unknown as { headerBadge?: unknown }).headerBadge).toBe(
      header0BadgeBefore,
    )

    // Custom `FlexRender` overrides on `cellComponents`/`headerComponents` and
    // Symbol-keyed `cellComponents` must bypass prototype sharing and preserve custom behavior.
    const symComp = Symbol('symCellComp')
    const customFlexHook = createTableHook({
      features: stockFeatures,
      cellComponents: {
        FlexRender: () => 'CUSTOM_CELL_FLEX',
      },
      headerComponents: {
        FlexRender: () => 'CUSTOM_HEADER_FLEX',
      },
    })
    const symCellHook = createTableHook({
      features: stockFeatures,
      cellComponents: {
        [symComp]: (c: Cell<typeof stockFeatures, Data>) => `SYM:${c.id}`,
      } as Record<string, (c: Cell<typeof stockFeatures, Data>) => string>,
    })

    let customCellProto!: object
    let customHeaderProto!: object
    let symCellProto!: object

    class EdgeHookHost extends LitElement {
      private appCustom = customFlexHook.useAppTable(this, {
        data,
        columns: plainCols,
        getRowId: (r) => r.id,
      })
      private appSym = symCellHook.useAppTable(this, {
        data,
        columns: plainCols,
        getRowId: (r) => r.id,
      })

      createRenderRoot() {
        return this
      }

      protected render() {
        const tc = this.appCustom.table()
        const ts = this.appSym.table()
        const cCell = tc.getRowModel().rows[0]!.getAllCells()[0]!
        const cHeader = tc.getHeaderGroups()[0]!.headers[0]!
        const sCell = ts.getRowModel().rows[0]!.getAllCells()[0]!
        customCellProto = Object.getPrototypeOf(cCell) as object
        customHeaderProto = Object.getPrototypeOf(cHeader) as object
        symCellProto = Object.getPrototypeOf(sCell) as object

        return html`
          <output aria-label="CustomCellFlex">
            ${tc.AppCell(cCell, (c) => c.FlexRender())}
          </output>
          <output aria-label="CustomHeaderFlex">
            ${tc.AppHeader(cHeader, (h) => h.FlexRender())}
          </output>
          <output aria-label="CustomFooterFlex">
            ${tc.AppFooter(cHeader, (h) => h.FlexRender())}
          </output>
          <output aria-label="SymCellComp">
            ${ts.AppCell(
              sCell,
              (c) => (c as unknown as Record<symbol, () => string>)[symComp]!(),
            )}
          </output>
        `
      }
    }

    const edgeEl = mount<EdgeHookHost>(EdgeHookHost)
    await edgeEl.updateComplete
    expect(outputText('CustomCellFlex')).toBe('CUSTOM_CELL_FLEX')
    expect(outputText('CustomHeaderFlex')).toBe('CUSTOM_HEADER_FLEX')
    expect(outputText('CustomFooterFlex')).toBe('CUSTOM_HEADER_FLEX')
    expect(outputText('SymCellComp')).toBe('SYM:1_name')
    expect(Object.hasOwn(customCellProto, 'FlexRender')).toBe(false)
    expect(Object.hasOwn(customHeaderProto, 'FlexRender')).toBe(false)
    expect(Object.hasOwn(symCellProto, 'FlexRender')).toBe(false)
  })

  test('supports destructured FlexRender and component helpers inside async table.subscribe updates and AppFooter-only tables', async () => {
    const asyncHook = createTableHook({
      features: stockFeatures,
      cellComponents: {
        cellBadge: (cell: Cell<typeof stockFeatures, Data>) =>
          `badge:${cell.id}`,
      },
      headerComponents: {
        headerBadge: (header: Header<typeof stockFeatures, Data>) =>
          `hdr:${header.id}`,
      },
    })
    const plainCols: Array<ColumnDef<typeof stockFeatures, Data>> = [
      { id: 'name', accessorKey: 'name', footer: 'FooterName' },
    ]
    const rowsData: Array<Data> = [{ id: '1', name: 'Ada' }]

    class DestructuredSubscribeHost extends LitElement {
      private app = asyncHook.useAppTable(
        this,
        {
          data: rowsData,
          columns: plainCols,
          getRowId: (r) => r.id,
        },
        () => ({}),
      )
      table?: ReturnType<(typeof this.app)['table']>

      createRenderRoot() {
        return this
      }

      protected render() {
        const table = this.app.table()
        this.table = table
        const cell = table.getRowModel().rows[0]!.getAllCells()[0]!
        const header = table.getHeaderGroups()[0]!.headers[0]!
        return html`
          ${table.AppCell(cell, ({ FlexRender: CellFR, cellBadge }) =>
            table.subscribe(
              table.atoms.rowSelection,
              (sel) => html`
                <output aria-label="Async cell">
                  ${sel['1'] ? 'SEL' : 'UNSEL'}|${cellBadge()}|${CellFR()}
                </output>
              `,
            ),
          )}
          ${table.AppFooter(header, ({ FlexRender: FooterFR, headerBadge }) =>
            table.subscribe(
              table.atoms.rowSelection,
              (sel) => html`
                <output aria-label="Async footer">
                  ${sel['1'] ? 'SEL' : 'UNSEL'}|${headerBadge()}|${FooterFR()}
                </output>
              `,
            ),
          )}
          ${table.AppHeader(header, ({ FlexRender: HeaderFR, headerBadge }) =>
            table.subscribe(
              table.atoms.rowSelection,
              (sel) => html`
                <output aria-label="Async header">
                  ${sel['1'] ? 'SEL' : 'UNSEL'}|${headerBadge()}|${HeaderFR()}
                </output>
              `,
            ),
          )}
        `
      }
    }

    const hostEl = mount<DestructuredSubscribeHost>(DestructuredSubscribeHost)
    await hostEl.updateComplete

    expect(outputText('Async cell')).toBe('UNSEL|badge:1_name|Ada')
    expect(outputText('Async footer')).toBe('UNSEL|hdr:name|FooterName')
    expect(outputText('Async header')).toBe('UNSEL|hdr:name|name')

    hostEl.table!.getRow('1').toggleSelected(true)
    await waitFor(() => {
      expect(outputText('Async cell')).toBe('SEL|badge:1_name|Ada')
      expect(outputText('Async footer')).toBe('SEL|hdr:name|FooterName')
      expect(outputText('Async header')).toBe('SEL|hdr:name|name')
    })
  })
})
