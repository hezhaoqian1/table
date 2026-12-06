import { describe, expect, test, vi } from 'vitest'
import { html, nothing } from 'lit'
import { coreFeatures, tableFeatures } from '@tanstack/table-core'
import { FlexRender, flexRender } from '../../src/flexRender'
import { TableController } from '../../src/TableController'
import type { ColumnDef } from '@tanstack/table-core'
import type { ReactiveController, ReactiveControllerHost } from 'lit'

function createMockHost(): ReactiveControllerHost {
  const controllers: Array<ReactiveController> = []
  return {
    addController(controller) {
      controllers.push(controller)
    },
    removeController(controller) {
      const idx = controllers.indexOf(controller)
      if (idx >= 0) controllers.splice(idx, 1)
    },
    requestUpdate() {},
    updateComplete: Promise.resolve(true),
  }
}

describe('flexRender', () => {
  test('handles empty, static, template, and callback renderers', () => {
    const props = { value: 'Ada' }
    const callback = vi.fn(
      (context: typeof props) => html`<strong>${context.value}</strong>`,
    )
    const existingTemplate = html`<span>Existing</span>`

    expect(flexRender(undefined, props)).toBeNull()
    expect(flexRender(null, props)).toBeNull()
    expect(flexRender('', props)).toBe('')
    expect(flexRender(0, props)).toBe(0)
    expect(flexRender(false, props)).toBe(false)
    expect(flexRender(nothing, props)).toBe(nothing)
    expect(flexRender(['Ada', 0], props)).toEqual(['Ada', 0])
    expect(flexRender('Plain text', props)).toBe('Plain text')
    expect(flexRender(existingTemplate, props)).toBe(existingTemplate)
    expect(flexRender(callback, props)).toEqual(
      html`<strong>${props.value}</strong>`,
    )
    expect(callback).toHaveBeenCalledOnce()
    expect(callback).toHaveBeenCalledWith(props)
    expect(flexRender(() => 0, props)).toBe(0)
  })

  test('FlexRender skips getContext on static/null/stock templates and preserves plain-accessor, fallback, cache, override, and cross-table semantics', () => {
    const features = tableFeatures({ ...coreFeatures })
    const customToString = { toString: () => 'custom-str' }
    const nullProtoObj = Object.create(null) as { tag: string }
    nullProtoObj.tag = 'np'

    type Row = {
      id: string
      name: string
      score: number
      flag: boolean
      missing?: string | null
      custom: unknown
      nullProto: unknown
      nested: { label: string }
      constructor?: string
    }

    const data: Array<Row> = [
      {
        id: '1',
        name: 'Ada',
        score: 0,
        flag: false,
        missing: undefined,
        custom: customToString,
        nullProto: nullProtoObj,
        nested: { label: 'deep' },
        constructor: 'proto-id-val',
      },
    ]

    const staticTemplate = html`<span>Static</span>`
    const columns: Array<ColumnDef<typeof features, Row, any>> = [
      { accessorKey: 'name' },
      { accessorKey: 'score' },
      { accessorKey: 'flag' },
      { accessorKey: 'missing' },
      { accessorKey: 'custom' },
      { accessorKey: 'nullProto' },
      { id: 'nestedLabel', accessorKey: 'nested.label' },
      { id: 'computed', accessorFn: (row) => `fn:${row.name}` },
      { id: 'constructor', accessorKey: 'constructor' },
      {
        id: 'staticCol',
        header: staticTemplate as never,
        cell: nothing as never,
        footer: 0 as never,
      },
      {
        id: 'nullCol',
        header: () => null,
        cell: undefined,
        footer: undefined,
      },
      {
        id: 'customFnCol',
        accessorKey: 'name',
        cell: (ctx) => `fn-cell:${ctx.getValue()}`,
      },
    ]

    const controller = new TableController<typeof features, Row>(
      createMockHost(),
    )
    const table = controller.table({
      data,
      columns,
      features,
      renderFallbackValue: 'N/A',
    })

    const row = table.getRowModel().rows[0]!
    const cells = row.getAllCells()
    const headers = table.getHeaderGroups()[0]!.headers
    const footers = table.getFooterGroups()[0]!.headers

    const staticHeaderSpy = vi.spyOn(headers[9]!, 'getContext')
    const fnHeaderSpy = vi.spyOn(headers[10]!, 'getContext')
    const staticCellSpy = vi.spyOn(cells[9]!, 'getContext')
    const nullCellSpy = vi.spyOn(cells[10]!, 'getContext')
    const footer9Spy = vi.spyOn(footers[9]!, 'getContext')
    const footer10Spy = vi.spyOn(footers[10]!, 'getContext')

    // Render plain-accessor columns first and prove lazy `_valuesCache` is NOT materialized on `row`.
    expect(table.FlexRender({ cell: cells[0]! })).toBe('Ada')
    expect(table.FlexRender({ cell: cells[1]! })).toBe('0')
    expect(table.FlexRender({ cell: cells[2]! })).toBe('false')
    expect(table.FlexRender({ cell: cells[3]! })).toBe('N/A')
    expect(table.FlexRender({ cell: cells[4]! })).toBe('custom-str')
    expect(table.FlexRender({ cell: cells[5]! })).toBeNull()
    expect(table.FlexRender({ cell: cells[8]! })).toBe('proto-id-val')
    expect(Object.hasOwn(row, '_valuesCache')).toBe(false)

    // Render all cells via both bound `table.FlexRender` and standalone `FlexRender`
    const rendered = cells.map((cell) => table.FlexRender({ cell }))
    expect(rendered).toEqual([
      'Ada',
      '0',
      'false',
      'N/A',
      'custom-str',
      null,
      'deep',
      'fn:Ada',
      'proto-id-val',
      nothing,
      null,
      'fn-cell:Ada',
    ])
    expect(cells.map((cell) => FlexRender({ cell }))).toEqual(rendered)

    // Stock default cells and static/null cells never populate `cell._context`;
    // custom function cell (`cells[11]`) DOES populate `cell._context`, proving discrimination.
    for (let i = 0; i < 11; i++) {
      expect(
        (cells[i]! as unknown as { _context?: unknown })._context,
      ).toBeUndefined()
    }
    expect(
      (cells[11]! as unknown as { _context?: unknown })._context,
    ).toBeDefined()
    expect(staticCellSpy).toHaveBeenCalledTimes(0)
    expect(nullCellSpy).toHaveBeenCalledTimes(0)

    // Headers: stock headers & static headers skip header.getContext()
    expect(table.FlexRender({ header: headers[0]! })).toBe('name')
    expect(table.FlexRender({ header: headers[7]! })).toBe('computed')
    expect(table.FlexRender({ header: headers[9]! })).toBe(staticTemplate)
    expect(Object.hasOwn(headers[0]!, '_memo_getContext')).toBe(false)
    expect(Object.hasOwn(headers[7]!, '_memo_getContext')).toBe(false)
    expect(staticHeaderSpy).toHaveBeenCalledTimes(0)
    // Custom function header DOES call header.getContext()
    expect(table.FlexRender({ header: headers[10]! })).toBeNull()
    expect(fnHeaderSpy).toHaveBeenCalledTimes(1)

    // Footers: static `0` and `undefined` skip footer.getContext()
    footer9Spy.mockClear()
    footer10Spy.mockClear()
    expect(table.FlexRender({ footer: footers[9]! })).toBe(0)
    expect(table.FlexRender({ footer: footers[10]! })).toBeNull()
    expect(footer9Spy).toHaveBeenCalledTimes(0)
    expect(footer10Spy).toHaveBeenCalledTimes(0)

    // Pre-populated row._valuesCache falls through to cell.renderValue() and wins
    ;(row as unknown as { _valuesCache: Record<string, unknown> })._valuesCache[
      'name'
    ] = 'CachedAda'
    expect(table.FlexRender({ cell: cells[0]! })).toBe('CachedAda')

    // Overriding cell.getContext bypasses stock fast path cleanly
    const customCtxCell = cells[1]!
    const origGetCtx = customCtxCell.getContext
    customCtxCell.getContext = (() => ({
      ...origGetCtx.call(customCtxCell),
      renderValue: () => 'override-ctx',
    })) as typeof customCtxCell.getContext
    expect(table.FlexRender({ cell: customCtxCell })).toBe('override-ctx')
    customCtxCell.getContext = origGetCtx

    // Cross-table isolation: tableA.FlexRender({ cell: cellB }) must respect cellB's custom getContext
    const controllerB = new TableController<typeof features, Row>(
      createMockHost(),
    )
    const tableB = controllerB.table({
      data,
      columns: [{ accessorKey: 'name' }],
      features,
    })
    const cellB = tableB.getRowModel().rows[0]!.getAllCells()[0]!
    cellB.getContext = (() => ({
      renderValue: () => 'from-table-B',
    })) as unknown as typeof cellB.getContext
    expect(table.FlexRender({ cell: cellB })).toBe('from-table-B')

    // Column swap (accessorKey -> accessorFn -> accessorKey on SAME data ref)
    // must invalidate stale row._valuesCache and plainById cleanly!
    const swapData = [{ id: '1', first: 'Ada', last: 'Lovelace' }]
    const swapCtrl = new TableController<
      typeof features,
      (typeof swapData)[number]
    >(createMockHost())
    const swapT1 = swapCtrl.table({
      data: swapData,
      columns: [{ id: 'col', accessorFn: (r) => r.first }],
      features,
    })
    const swapCell1 = swapT1.getRowModel().rows[0]!.getAllCells()[0]!
    expect(swapT1.FlexRender({ cell: swapCell1 })).toBe('Ada')
    const swapT2 = swapCtrl.table({
      data: swapData,
      columns: [{ id: 'col', accessorKey: 'last' }],
      features,
    })
    const swapCell2 = swapT2.getRowModel().rows[0]!.getAllCells()[0]!
    expect(swapT2.FlexRender({ cell: swapCell2 })).toBe('Lovelace')

    // Duplicate column IDs must match `cell.renderValue()` (first column wins)
    const dupCtrl = new TableController<
      typeof features,
      (typeof swapData)[number]
    >(createMockHost())
    const dupTable = dupCtrl.table({
      data: swapData,
      columns: [
        { id: 'dup', accessorKey: 'first' },
        { id: 'dup', accessorKey: 'last' },
      ],
      features,
    })
    const dupCells = dupTable.getRowModel().rows[0]!.getAllCells()
    expect(dupTable.FlexRender({ cell: dupCells[0]! })).toBe(
      dupCells[0]!.renderValue(),
    )
    expect(dupTable.FlexRender({ cell: dupCells[1]! })).toBe(
      dupCells[1]!.renderValue(),
    )
    expect(dupTable.FlexRender({ cell: dupCells[0]! })).toBe('Lovelace')
    expect(dupTable.FlexRender({ cell: dupCells[1]! })).toBe('Lovelace')

    // Grouping modes: aggregated cell must NOT read raw row.original[plainKey]
    // directly (`allowPlainAccessor = false`), and placeholder cell returns null.
    const grpCtrl = new TableController<
      typeof features,
      (typeof swapData)[number]
    >(createMockHost())
    const grpTable = grpCtrl.table({
      data: swapData,
      columns: [
        { id: 'first', accessorKey: 'first' },
        {
          id: 'last',
          accessorKey: 'last',
          aggregatedCell: () => 'agg-custom',
        } as ColumnDef<typeof features, (typeof swapData)[number], any>,
      ],
      features,
    })
    const grpCells = grpTable.getRowModel().rows[0]!.getAllCells()
    const aggStockCell = grpCells[0]! as (typeof grpCells)[number] & {
      getIsAggregated?: () => boolean
      getIsPlaceholder?: () => boolean
    }
    aggStockCell.getIsAggregated = () => true
    vi.spyOn(aggStockCell, 'renderValue').mockReturnValue('aggregated-value')
    expect(grpTable.FlexRender({ cell: aggStockCell })).toBe('aggregated-value')
    aggStockCell.getIsAggregated = () => false
    aggStockCell.getIsPlaceholder = () => true
    expect(grpTable.FlexRender({ cell: aggStockCell })).toBeNull()

    const aggCustomCell = grpCells[1]! as (typeof grpCells)[number] & {
      getIsAggregated?: () => boolean
    }
    aggCustomCell.getIsAggregated = () => true
    expect(grpTable.FlexRender({ cell: aggCustomCell })).toBe('agg-custom')
  })
})
