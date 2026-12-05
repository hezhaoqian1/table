// @vitest-environment jsdom

import { describe, expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/svelte'
import { stockFeatures } from '@tanstack/table-core'
import { renderComponent } from '../src/render-component'
import ContextFailure from './fixtures/ContextFailure.svelte'
import FlexRenderHarness from './fixtures/FlexRenderHarness.svelte'
import HookContextScope from './fixtures/HookContextScope.svelte'
import HookDataRefresh from './fixtures/HookDataRefresh.svelte'
import HookHarness from './fixtures/HookHarness.svelte'
import HookProtoSharingHarness from './fixtures/HookProtoSharingHarness.svelte'
import RenderBadge from './fixtures/RenderBadge.svelte'
import StockFastPathHarness from './fixtures/StockFastPathHarness.svelte'
import { hook } from './fixtures/hook-fixture'
import type { AppSvelteTable } from '../src/createTableHook.svelte'

function outputText(name: string) {
  return screen.getByRole('status', { name }).textContent
}

function createCell(
  renderer: (context: { value: string }) => unknown,
  value: string,
  modes: {
    aggregatedRenderer?: (context: { value: string }) => unknown
    aggregated?: boolean
    placeholder?: boolean
  } = {},
) {
  return {
    column: {
      columnDef: {
        cell: renderer,
        aggregatedCell: modes.aggregatedRenderer,
      },
    },
    getContext: () => ({ value }),
    getIsAggregated: () => modes.aggregated ?? false,
    getIsPlaceholder: () => modes.placeholder ?? false,
  }
}

describe('FlexRender', () => {
  test('supports cell modes, header/footer shorthand, legacy props, and components', () => {
    const normalRenderer = vi.fn(
      (context: { value: string }) => `cell:${context.value}`,
    )
    const aggregatedRenderer = vi.fn(
      (context: { value: string }) => `aggregate:${context.value}`,
    )
    const placeholderRenderer = vi.fn(() => 'should-not-render')
    const headerRenderer = vi.fn(
      (context: { value: string }) => `header:${context.value}`,
    )
    const footerRenderer = vi.fn(
      (context: { value: string }) => `footer:${context.value}`,
    )
    const legacyContent = vi.fn(
      (context: { value: string }) => `legacy:${context.value}`,
    )
    const componentRenderer = vi.fn((context: { value: string }) =>
      renderComponent(RenderBadge, {
        label: `component:${context.value}`,
      }),
    )
    const normalCell = createCell(normalRenderer, 'Ada')
    const aggregatedCell = createCell(normalRenderer, 'Ada', {
      aggregated: true,
      aggregatedRenderer,
    })
    const placeholderCell = createCell(placeholderRenderer, 'Ada', {
      placeholder: true,
    })
    const header = {
      column: { columnDef: { header: headerRenderer } },
      getContext: () => ({ value: 'Name' }),
    }
    const footer = {
      column: { columnDef: { footer: footerRenderer } },
      getContext: () => ({ value: 'Total' }),
    }
    const componentCell = createCell(componentRenderer, 'Ada')

    render(FlexRenderHarness, {
      normalCell,
      aggregatedCell,
      placeholderCell,
      header,
      footer,
      legacyContent,
      componentCell,
      reactiveCell: normalCell,
    })

    expect(outputText('Normal cell')).toBe('cell:Ada')
    expect(outputText('Aggregated cell')).toBe('aggregate:Ada')
    expect(outputText('Placeholder cell')).toBe('')
    expect(outputText('Header')).toBe('header:Name')
    expect(outputText('Footer')).toBe('footer:Total')
    expect(outputText('Static header')).toBe('Static header')
    expect(outputText('Legacy render')).toBe('legacy:Legacy')
    expect(outputText('Component render')).toBe('component:Ada')
    expect(outputText('Snippet render')).toBe('snippet:Ada')
    expect(normalRenderer).toHaveBeenCalled()
    expect(aggregatedRenderer).toHaveBeenCalledWith({ value: 'Ada' })
    expect(placeholderRenderer).not.toHaveBeenCalled()
    expect(headerRenderer).toHaveBeenCalledWith({ value: 'Name' })
    expect(footerRenderer).toHaveBeenCalledWith({ value: 'Total' })
    expect(legacyContent).toHaveBeenCalledWith({ value: 'Legacy' })
  })

  test('reacts when a stable cell changes grouping mode', async () => {
    const cell = createCell(() => '', '')
    const header = {
      column: { columnDef: { header: '' } },
      getContext: () => ({}),
    }
    const footer = {
      column: { columnDef: { footer: '' } },
      getContext: () => ({}),
    }
    render(FlexRenderHarness, {
      normalCell: cell,
      aggregatedCell: cell,
      placeholderCell: cell,
      header,
      footer,
      legacyContent: () => '',
      componentCell: cell,
      reactiveCell: cell,
    })

    expect(outputText('Grouping cell')).toBe('cell:Grouped')

    await fireEvent.click(
      screen.getByRole('button', { name: 'Show aggregate cell' }),
    )
    expect(outputText('Grouping cell')).toBe('aggregate:Grouped')

    await fireEvent.click(
      screen.getByRole('button', { name: 'Show placeholder cell' }),
    )
    expect(outputText('Grouping cell')).toBe('')

    await fireEvent.click(
      screen.getByRole('button', { name: 'Show normal cell' }),
    )
    expect(outputText('Grouping cell')).toBe('cell:Grouped')
  })

  test('updates when a truthy cell prop is replaced', async () => {
    const cell = createCell(() => '', '')
    const header = {
      column: { columnDef: { header: '' } },
      getContext: () => ({}),
    }
    const footer = {
      column: { columnDef: { footer: '' } },
      getContext: () => ({}),
    }
    const reactiveCell = createCell((context) => `cell:${context.value}`, 'Ada')
    const { rerender } = render(FlexRenderHarness, {
      normalCell: cell,
      aggregatedCell: cell,
      placeholderCell: cell,
      header,
      footer,
      legacyContent: () => '',
      componentCell: cell,
      reactiveCell,
    })

    expect(outputText('Reactive cell')).toBe('cell:Ada')

    await rerender({
      reactiveCell: createCell((context) => `cell:${context.value}`, 'Grace'),
    })

    expect(outputText('Reactive cell')).toBe('cell:Grace')
  })

  test('renders stock plain accessors, reactive fallbacks, null-proto values, overrides, column swaps, and grouping', async () => {
    render(StockFastPathHarness)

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
    expect(outputText('cell:toString')).toBe('Ada')
    expect(outputText('cell:constructor')).toBe('Beta')
    expect(outputText('cell:objReturn')).toBe('obj-return')

    expect(outputText('header:str')).toBe('str')
    expect(outputText('header:computed')).toBe('computed')
    expect(outputText('header:displayOnly')).toBe('')

    expect(outputText('cached')).toBe('FromCache')
    expect(outputText('override-val')).toBe('OverrideGetValue')
    expect(outputText('override-ctx')).toBe('OverrideCtx')
    expect(outputText('override-hdr')).toBe('OverrideHeader')

    // Reactive renderFallbackValue updates missing plain-accessor cells cleanly
    await fireEvent.click(
      screen.getByRole('button', { name: 'Change fallback' }),
    )
    expect(outputText('cell:missing')).toBe('EMPTY')

    // Swap columns ref -> invalidates plainById cache cleanly
    await fireEvent.click(screen.getByRole('button', { name: 'Swap columns' }))
    expect(outputText('cell:str')).toBe('Beta')
    expect(outputText('cell:computed')).toBe('fn:Beta')
    expect(outputText('cell:toString')).toBe('Beta')
    expect(outputText('cell:constructor')).toBe('Ada')
    expect(outputText('cell:objReturn')).toBe('obj-return-b')

    // Real setGrouping switches cell to placeholder/aggregated and back
    await fireEvent.click(screen.getByRole('button', { name: 'Group str' }))
    expect(outputText('cell:str')).toBe('')
    expect(outputText('cell:objReturn')).toBe('obj-return-b')

    await fireEvent.click(
      screen.getByRole('button', { name: 'Clear grouping' }),
    )
    expect(outputText('cell:str')).toBe('Beta')
  })
})

describe('createTableHook', () => {
  test('binds defaults, wrapper components, contexts, and render helpers', () => {
    const tableCaptor =
      vi.fn<(table: AppSvelteTable<any, any, any, any, any>) => void>()
    render(HookHarness, { tableCaptor })

    const table = tableCaptor.mock.lastCall?.[0]

    expect(hook.appFeatures).toBe(stockFeatures)
    expect(table).not.toHaveProperty('state')
    expect(table?.getRowModel().rows[0]?.id).toBe('row-1')
    expect(table?.TableBadge).toEqual(expect.any(Function))
    expect(table?.AppTable).toEqual(expect.any(Function))
    expect(table?.AppCell).toEqual(expect.any(Function))
    expect(table?.AppHeader).toEqual(expect.any(Function))
    expect(table?.AppFooter).toEqual(expect.any(Function))
    expect(table?.FlexRender).toEqual(expect.any(Function))
    expect(outputText('Hook row can be selected')).toBe('true')
    expect(screen.getByText('table-component:row-1').textContent).toBe(
      'table-component:row-1',
    )
    expect(screen.getByText('cell-component:First').textContent).toBe(
      'cell-component:First',
    )
    expect(screen.getByText('header-component:title').textContent).toBe(
      'header-component:title',
    )
    expect(outputText('Hook cell')).toBe('cell:First')
    expect(outputText('Hook header')).toBe('header:title')
    expect(outputText('Hook footer')).toBe('footer:title')
  })

  // https://github.com/TanStack/table/issues/6614
  test('wrapper contexts stay inside the wrappers', () => {
    render(HookContextScope)

    expect(screen.getByText('table-component:row-1')).toBeTruthy()
    expect(screen.getByText('cell-component:First')).toBeTruthy()
    expect(screen.getAllByText('header-component:title')).toHaveLength(2)
    expect(outputText('Contexts outside the wrappers')).toBe('')
  })

  test('keyed wrappers follow new cells and headers with the same id', async () => {
    render(HookDataRefresh)

    expect(outputText('Snippet cell')).toBe('First')
    expect(screen.getByText('cell-component:First')).toBeTruthy()
    expect(screen.getByText('header-label:Before')).toBeTruthy()

    await fireEvent.click(screen.getByRole('button', { name: 'Replace data' }))

    expect(outputText('Snippet cell')).toBe('Second')
    expect(screen.getByText('cell-component:Second')).toBeTruthy()

    await fireEvent.click(
      screen.getByRole('button', { name: 'Replace columns' }),
    )

    expect(screen.getByText('header-label:After')).toBeTruthy()
  })

  test('shares cell/header extras on prototypes, preserves context identity, isolates cross-hook ping-pong, and falls back safely', () => {
    let snapshot: any
    let cellIdentity: any
    let headerIdentity: any
    let skipParity: any

    render(HookProtoSharingHarness, {
      onSnapshot: (s: any) => {
        snapshot = s
      },
      onCellIdentity: (r: any) => {
        cellIdentity = r
      },
      onHeaderIdentity: (r: any) => {
        headerIdentity = r
      },
      onSkipParity: (r: any) => {
        skipParity = r
      },
    })

    expect(outputText('proto:cell-plain')).toBe('Alpha')
    expect(outputText('proto:header-plain')).toBe('Title')
    expect(outputText('probe:cell')).toBe('Alpha')
    expect(outputText('probe:header')).toBe('title')
    expect(outputText('pingpong:a1')).toBe('Plain')
    expect(outputText('pingpong:b')).toBe('alt-badge:fromB')
    expect(outputText('pingpong:a2')).toBe('Plain')
    expect(outputText('pingpong:hb')).toBe('alt-badge:hdrB')
    expect(outputText('pingpong:ha2')).toBe('Note')
    expect(outputText('fallback:override-cell')).toBe('custom-flex:Alpha')
    expect(outputText('fallback:override-header')).toBe('custom-flex:title')
    expect(outputText('fallback:collision-cell')).toBe('alt-badge:col-cell')
    expect(outputText('fallback:collision-header')).toBe('alt-badge:col-hdr')
    expect(outputText('fallback:symbol-cell')).toBe('alt-badge:sym')
    expect(outputText('fallback:init-cell')).toBe('alt-badge:init-c')
    expect(outputText('fallback:init-header')).toBe('alt-badge:init-h')
    expect(outputText('fallback:memo-cell')).toBe('alt-badge:memo-c')
    expect(outputText('fallback:memo-header')).toBe('alt-badge:memo-h')
    expect(outputText('probe:skip-parity')).toBe('Alpha')
    expect(outputText('skip-parity:late')).toBe('alt-badge:late')

    expect(cellIdentity).toEqual({
      sameProxy: true,
      sameBadge: true,
      sameFlexRender: true,
      value: 'Alpha',
    })
    expect(headerIdentity).toEqual({
      sameProxy: true,
      sameBadge: true,
      sameFlexRender: true,
      value: 'title',
    })
    expect(skipParity).toEqual({
      detachedGetValue: 'Alpha',
      dynamicBadgeSameRef: true,
    })
    expect(snapshot).toEqual({
      cellOwnFlexRender: false,
      cellOwnBadge: false,
      headerOwnFlexRender: false,
      headerOwnBadge: false,
      cellProtoHasBadge: true,
      headerProtoHasBadge: true,
      overrideProtoPolluted: false,
      collisionProtoPolluted: false,
      symbolProtoPolluted: false,
      initFnProtoPolluted: false,
      memoCollisionProtoPolluted: false,
      memoHeaderContextWorks: true,
      pingPongProtoIntact: true,
      pingPongCellBackMatchesA: true,
      pingPongHeaderBackMatchesA: true,
    })
  })

  test.each([
    ['useTableContext', () => hook.useTableContext()],
    ['useCellContext', () => hook.useCellContext()],
    ['useHeaderContext', () => hook.useHeaderContext()],
  ])('%s throws a focused error outside its provider', (name, readContext) => {
    expect(() => render(ContextFailure, { readContext })).toThrowError(
      new RegExp(`\\\`${name}\\\` must be used within`),
    )
  })
})
