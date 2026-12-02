import {
  For,
  Show,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onMount,
} from 'solid-js'
import {
  aggregationFns,
  columnFilteringFeature,
  columnPinningFeature,
  columnResizingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  createCoreRowModel,
  createExpandedRowModel,
  createFilteredRowModel,
  createGroupedRowModel,
  createSortedRowModel,
  filterFns,
  rowSelectionFeature,
  rowSortingFeature,
  sortFns,
  stockFeatures,
  tableFeatures,
} from '@tanstack/table-core'
import { createTable, createTableHook } from '@tanstack/solid-table'
import type {
  CellContext,
  ColumnDef,
  RowSelectionState,
  SortingState,
} from '@tanstack/table-core'
import type { SolidTable } from '@tanstack/solid-table'

type S60Scenario =
  | 'scroll_flex'
  | 'resize_100c_std'
  | 'resize_100c_sub'
  | 'composable_scroll'
  | 'live_ticks_sub'

interface R60Perf {
  mountStart: number
  mountCommitEnd: number
  mountPaintEnd: number
  inputStart: number
  commitEnd: number
  paintEnd: number
  paintSeq: number
  useTableMs: number
  renderCount: number
  subSelectorCalls: number
  subRenderCalls: number
  tableContextRenders: number
  memoGridRenders: number
}

declare global {
  interface Window {
    __r60Perf?: R60Perf
    __r60Inspect?: () => Record<string, unknown>
    __r60TriggerTick?: () => void
  }
}

const ROW_HEIGHT = 30
const VIEWPORT_HEIGHT = 600
const OVERSCAN = 5
const STATUS_VALUES = ['Active', 'Pending', 'Paused', 'Archived'] as const

function createRng(seed: number): () => number {
  let s = seed | 0
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function ensurePerf(): R60Perf {
  if (!window.__r60Perf) {
    window.__r60Perf = {
      mountStart: performance.now(),
      mountCommitEnd: 0,
      mountPaintEnd: 0,
      inputStart: 0,
      commitEnd: 0,
      paintEnd: 0,
      paintSeq: 0,
      useTableMs: 0,
      renderCount: 0,
      subSelectorCalls: 0,
      subRenderCalls: 0,
      tableContextRenders: 0,
      memoGridRenders: 0,
    }
  }
  return window.__r60Perf
}

let paintChannel: MessageChannel | null = null
let pendingPaint = false
let commitCounter = 0

function getPaintChannel(): MessageChannel {
  if (!paintChannel) {
    paintChannel = new MessageChannel()
    paintChannel.port1.onmessage = (event: MessageEvent<number>) => {
      const perf = ensurePerf()
      const now = performance.now()
      perf.paintEnd = now
      if (event.data === 1 && perf.mountPaintEnd === 0) {
        perf.mountPaintEnd = now
      }
      perf.paintSeq = event.data
    }
  }
  return paintChannel
}

function markCommit(): void {
  const perf = ensurePerf()
  const now = performance.now()
  perf.commitEnd = now
  if (!pendingPaint) {
    pendingPaint = true
    const seq = ++commitCounter
    if (seq === 1 && perf.mountCommitEnd === 0) {
      perf.mountCommitEnd = now
    }
    requestAnimationFrame(() => {
      pendingPaint = false
      getPaintChannel().port2.postMessage(seq)
    })
  }
}

function parseParams(): { scenario: S60Scenario; controlled: boolean } {
  const params = new URLSearchParams(window.location.search)
  const raw = params.get('scenario')
  const scenario: S60Scenario =
    raw === 'resize_100c_std'
      ? 'resize_100c_std'
      : raw === 'resize_100c_sub'
        ? 'resize_100c_sub'
        : raw === 'composable_scroll'
          ? 'composable_scroll'
          : raw === 'live_ticks_sub'
            ? 'live_ticks_sub'
            : 'scroll_flex'
  return {
    scenario,
    controlled: params.get('controlled') === '1',
  }
}

function createSolidVirtualizer<TRow>(
  getRows: () => ReadonlyArray<TRow>,
  getScrollEl: () => HTMLDivElement | undefined,
) {
  const [scrollTop, setScrollTop] = createSignal(0)

  onMount(() => {
    const el = getScrollEl()
    if (!el) return
    const onScroll = () => {
      setScrollTop(el.scrollTop)
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    onCleanup(() => {
      el.removeEventListener('scroll', onScroll)
    })
  })

  const range = createMemo(() => {
    const rows = getRows()
    const count = rows.length
    const startIdx = Math.max(0, Math.floor(scrollTop() / ROW_HEIGHT) - OVERSCAN)
    const visibleCount = Math.ceil(VIEWPORT_HEIGHT / ROW_HEIGHT) + OVERSCAN * 2
    const endIdx = Math.min(count - 1, startIdx + visibleCount)
    return {
      startIdx,
      totalSize: count * ROW_HEIGHT,
      rows: count > 0 ? rows.slice(startIdx, endIdx + 1) : [],
    }
  })

  return range
}

// =============================================================================
// Scenario 1: scroll_flex (100,000 rows x 35 cols, stockFeatures + FlexRender)
// =============================================================================

type ScrollFlexRow = Record<string, string | number>

const scrollFlexFeatures = tableFeatures({
  ...stockFeatures,
  coreRowModel: createCoreRowModel(),
  sortedRowModel: createSortedRowModel(),
  filteredRowModel: createFilteredRowModel(),
  groupedRowModel: createGroupedRowModel(),
  expandedRowModel: createExpandedRowModel(),
  sortFns,
  filterFns,
  aggregationFns,
})

function generateScrollFlexData(count: number): Array<ScrollFlexRow> {
  const rng = createRng(60001)
  const out = new Array<ScrollFlexRow>(count)
  for (let i = 0; i < count; i++) {
    const row: ScrollFlexRow = {
      id: i,
      status: STATUS_VALUES[i % STATUS_VALUES.length]!,
    }
    for (let c = 0; c < 28; c++) {
      row[`c${c}`] =
        c === 0
          ? Math.floor(rng() * 100_000)
          : `R${i}C${c}_${Math.floor(rng() * 99)}`
    }
    for (let f = 0; f < 5; f++) {
      row[`f${f}`] = Math.floor(rng() * 10000) / 10
    }
    out[i] = row
  }
  return out
}

function StatusBadgeCell(
  info: CellContext<typeof scrollFlexFeatures, ScrollFlexRow, unknown>,
) {
  const raw = String(info.getValue() ?? '')
  const bg =
    raw === 'Active'
      ? '#dcfce7'
      : raw === 'Pending'
        ? '#fef3c7'
        : raw === 'Paused'
          ? '#e0e7ff'
          : '#f3f4f6'
  return (
    <span
      style={{
        padding: '1px 6px',
        'border-radius': '4px',
        background: bg,
        'font-size': '11px',
        display: 'inline-block',
      }}
    >
      {raw}
    </span>
  )
}

function ScrollFlexBench() {
  const perf = ensurePerf()
  const data = generateScrollFlexData(100_000)
  const columns: Array<
    ColumnDef<typeof scrollFlexFeatures, ScrollFlexRow, unknown>
  > = [
    {
      id: 'select',
      header: 'Sel',
      size: 40,
      enableSorting: false,
      cell: ({ row, table }) => (
        <input
          type="checkbox"
          data-testid={
            row.id === table.getRowModel().rows[0]?.id
              ? 'r60-select-r0'
              : undefined
          }
          aria-label={`Select row ${row.id}`}
          checked={row.getIsSelected()}
          onChange={row.getToggleSelectedHandler()}
        />
      ),
    },
  ]
  for (let c = 0; c < 28; c++) {
    columns.push({
      id: `c${c}`,
      accessorKey: `c${c}`,
      header: `Col ${c}`,
      size: 92,
    })
  }
  for (let f = 0; f < 5; f++) {
    columns.push({
      id: `f${f}`,
      accessorKey: `f${f}`,
      header: `Fmt ${f}`,
      size: 86,
      cell: (info) => {
        const n = Number(info.getValue() ?? 0)
        return f % 2 === 0 ? `$${n.toFixed(1)}` : `${n.toFixed(1)}%`
      },
    })
  }
  columns.push({
    id: 'status',
    accessorKey: 'status',
    header: 'Status',
    size: 84,
    cell: StatusBadgeCell,
  })

  let scrollEl: HTMLDivElement | undefined

  const t0 = performance.now()
  const table = createTable({
    features: scrollFlexFeatures,
    columns,
    data,
    initialState: {
      columnPinning: { start: ['select', 'c0', 'c1'], end: [] },
    },
  })
  perf.useTableMs = performance.now() - t0
  perf.renderCount++

  onMount(() => {
    const onClick = () => {
      ensurePerf().inputStart = performance.now()
    }
    const onScroll = () => {
      ensurePerf().inputStart = performance.now()
    }
    window.addEventListener('click', onClick, true)
    scrollEl?.addEventListener('scroll', onScroll, true)
    onCleanup(() => {
      window.removeEventListener('click', onClick, true)
      scrollEl?.removeEventListener('scroll', onScroll, true)
    })
  })

  const vRange = createSolidVirtualizer(
    () => table.getRowModel().rows,
    () => scrollEl,
  )

  createEffect(() => {
    vRange()
    table.atoms.sorting.get()
    table.atoms.rowSelection.get()
    markCommit()
  })

  window.__r60Inspect = () => {
    const domRows = scrollEl
      ? Array.from(scrollEl.querySelectorAll<HTMLElement>('[data-testid="r60-row"]'))
      : []
    const firstDom = domRows[0]
    const lastDom = domRows[domRows.length - 1]
    return {
      firstRowId: firstDom?.dataset.rowId ?? '',
      lastRowId: lastDom?.dataset.rowId ?? '',
      visibleRowCount: domRows.length,
      firstRowText: firstDom?.textContent ?? '',
      lastRowText: lastDom?.textContent ?? '',
      renderCount: perf.renderCount,
      subSelectorCalls: perf.subSelectorCalls,
      sortState: table.atoms.sorting.get(),
      selectedCount: Object.keys(table.atoms.rowSelection.get()).length,
    }
  }

  return (
    <div data-testid="r60-ready" style={{ 'font-family': 'sans-serif', padding: '8px' }}>
      <div style={{ display: 'flex', gap: '8px', 'margin-bottom': '6px', 'font-size': '12px' }}>
        <button
          type="button"
          data-testid="r60-sort-c0"
          onClick={() => table.getColumn('c0')?.toggleSorting()}
        >
          Sort c0
        </button>
        <span>Rows: {table.getRowModel().rows.length}</span>
        <span>Renders: {perf.renderCount}</span>
      </div>

      <div
        ref={scrollEl}
        data-testid="r60-scroller"
        style={{
          height: `${VIEWPORT_HEIGHT}px`,
          overflow: 'auto',
          border: '1px solid #cbd5e1',
          position: 'relative',
        }}
      >
        <div style={{ width: `${table.getTotalSize()}px`, position: 'relative' }}>
          <div
            style={{
              position: 'sticky',
              top: '0px',
              'z-index': 2,
              background: '#f8fafc',
              'border-bottom': '1px solid #cbd5e1',
            }}
          >
            <For each={table.getHeaderGroups()}>
              {(hg) => (
                <div style={{ display: 'flex', height: '30px', 'align-items': 'center' }}>
                  <For each={hg.headers}>
                    {(header) => {
                      const sortDir = createMemo(() => {
                        perf.subSelectorCalls++
                        const entry = table.atoms.sorting
                          .get()
                          .find((x) => x.id === header.column.id)
                        return entry ? (entry.desc ? 'desc' : 'asc') : ''
                      })
                      return (
                        <div
                          style={{
                            width: `${header.getSize()}px`,
                            'flex-shrink': 0,
                            padding: '0 6px',
                            'font-size': '12px',
                            'font-weight': 600,
                            'box-sizing': 'border-box',
                            'border-right': '1px solid #e2e8f0',
                            overflow: 'hidden',
                            'white-space': 'nowrap',
                          }}
                        >
                          <table.FlexRender header={header} />
                          {sortDir() === 'asc'
                            ? ' ▲'
                            : sortDir() === 'desc'
                              ? ' ▼'
                              : null}
                        </div>
                      )
                    }}
                  </For>
                </div>
              )}
            </For>
          </div>

          <div style={{ height: `${vRange().totalSize}px`, position: 'relative' }}>
            <For each={vRange().rows}>
              {(row, i) => {
                const isSelected = createMemo(() => {
                  perf.subSelectorCalls++
                  return Boolean(table.atoms.rowSelection.get()[row.id])
                })
                return (
                  <div
                    data-testid="r60-row"
                    data-row-id={row.id}
                    data-selected={isSelected() ? '1' : '0'}
                    style={{
                      position: 'absolute',
                      top: '0px',
                      left: '0px',
                      width: '100%',
                      height: `${ROW_HEIGHT}px`,
                      transform: `translateY(${(vRange().startIdx + i()) * ROW_HEIGHT}px)`,
                      display: 'flex',
                      'align-items': 'center',
                      'font-size': '12px',
                      'border-bottom': '1px solid #f1f5f9',
                      background: isSelected() ? '#e8f0fe' : '#fff',
                      'box-sizing': 'border-box',
                    }}
                  >
                    <For each={row.getVisibleCells()}>
                      {(cell) => (
                        <div
                          style={{
                            width: `${cell.column.getSize()}px`,
                            'flex-shrink': 0,
                            padding: '0 6px',
                            'box-sizing': 'border-box',
                            overflow: 'hidden',
                            'white-space': 'nowrap',
                          }}
                        >
                          <table.FlexRender cell={cell} />
                        </div>
                      )}
                    </For>
                  </div>
                )
              }}
            </For>
          </div>
        </div>
      </div>
    </div>
  )
}

// =============================================================================
// Scenarios 2 & 3: resize_100c_std & resize_100c_sub (10,000 rows x 100 cols)
// =============================================================================

type Wide100Row = Record<string, string | number>

const resize100Features = tableFeatures({
  columnPinningFeature,
  columnResizingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  coreRowModel: createCoreRowModel(),
})

function generateWide100Data(count: number): Array<Wide100Row> {
  const rng = createRng(60002)
  const out = new Array<Wide100Row>(count)
  for (let i = 0; i < count; i++) {
    const row: Wide100Row = { id: i }
    for (let c = 0; c < 100; c++) {
      row[`c${c}`] = c % 5 === 4 ? Math.floor(rng() * 9999) : `R${i}_${c}`
    }
    out[i] = row
  }
  return out
}

function generateWide100Columns(): Array<
  ColumnDef<typeof resize100Features, Wide100Row, unknown>
> {
  const groups: Array<ColumnDef<typeof resize100Features, Wide100Row, unknown>> =
    []
  for (let g = 0; g < 20; g++) {
    const leaves: Array<
      ColumnDef<typeof resize100Features, Wide100Row, unknown>
    > = []
    for (let k = 0; k < 5; k++) {
      const idx = g * 5 + k
      const base: ColumnDef<typeof resize100Features, Wide100Row, unknown> = {
        id: `col_${idx}`,
        accessorKey: `c${idx}`,
        header: `Col ${idx}`,
        size: 90 + (idx % 4) * 10,
        minSize: 40,
        maxSize: 500,
      }
      if (k === 4) {
        base.cell = (info) => `#${String(info.getValue() ?? '')}`
      }
      leaves.push(base)
    }
    groups.push({
      id: `grp_${g}`,
      header: `Group ${g}`,
      columns: leaves,
    })
  }
  return groups
}

function Resize100cBench(props: { mode: 'std' | 'sub' }) {
  const perf = ensurePerf()
  const data = generateWide100Data(10_000)
  const columns = generateWide100Columns()
  let scrollEl: HTMLDivElement | undefined

  const t0 = performance.now()
  const table = createTable({
    features: resize100Features,
    data,
    columns,
    columnResizeMode: 'onChange',
    initialState: {
      columnPinning: {
        start: ['col_0', 'col_1'],
        end: ['col_98', 'col_99'],
      },
    },
  })
  perf.useTableMs = performance.now() - t0
  perf.renderCount++

  onMount(() => {
    const onMouseMove = () => {
      ensurePerf().inputStart = performance.now()
    }
    const onMouseUp = () => {
      ensurePerf().inputStart = performance.now()
    }
    document.addEventListener('mousemove', onMouseMove, true)
    document.addEventListener('mouseup', onMouseUp, true)
    onCleanup(() => {
      document.removeEventListener('mousemove', onMouseMove, true)
      document.removeEventListener('mouseup', onMouseUp, true)
    })
  })

  const vRange = createSolidVirtualizer(
    () => table.getRowModel().rows,
    () => scrollEl,
  )

  createEffect(() => {
    table.atoms.columnSizing.get()
    table.atoms.columnResizing.get()
    markCommit()
  })

  window.__r60Inspect = () => {
    const hgs = table.getHeaderGroups()
    const firstDom = scrollEl?.querySelector<HTMLElement>('[data-testid="r60-row"]')
    return {
      totalSize: table.getTotalSize(),
      col2Size: table.getColumn('col_2')!.getSize(),
      col3Start: table.getColumn('col_3')!.getStart(),
      col50Start: table.getColumn('col_50')!.getStart(),
      grp0Size: hgs[0]!.headers[0]!.getSize(),
      firstRowId: firstDom?.dataset.rowId ?? '',
      firstRowSampleText: (firstDom?.textContent ?? '').slice(0, 120),
      renderCount: perf.renderCount,
      subSelectorCalls: perf.subSelectorCalls,
      subRenderCalls: perf.subRenderCalls,
      isResizing: table.atoms.columnResizing.get().isResizingColumn,
    }
  }

  return (
    <div data-testid="r60-ready" style={{ 'font-family': 'sans-serif', padding: '8px' }}>
      <div style={{ 'font-size': '12px', 'margin-bottom': '6px' }}>
        Mode: {props.mode === 'std' ? 'resize_100c_std' : 'resize_100c_sub'} |
        TotalWidth: {Math.round(table.getTotalSize())}px
      </div>
      <div
        ref={scrollEl}
        data-testid="r60-scroller"
        style={{
          height: `${VIEWPORT_HEIGHT}px`,
          width: '1240px',
          overflow: 'auto',
          border: '1px solid #cbd5e1',
          position: 'relative',
        }}
      >
        <div
          style={{
            width:
              props.mode === 'std'
                ? `${table.getTotalSize()}px`
                : 'max-content',
            position: 'relative',
          }}
        >
          <div
            style={{
              position: 'sticky',
              top: '0px',
              'z-index': 2,
              background: '#f8fafc',
              'border-bottom': '1px solid #cbd5e1',
            }}
          >
            <For each={table.getHeaderGroups()}>
              {(hg) => (
                <div style={{ display: 'flex', height: '30px', 'align-items': 'center' }}>
                  <For each={hg.headers}>
                    {(header) => {
                      const widthMemo = createMemo(() => {
                        if (props.mode === 'sub') perf.subSelectorCalls++
                        return header.getSize()
                      })
                      return (
                        <div
                          style={{
                            width: `${widthMemo()}px`,
                            'flex-shrink': 0,
                            height: '30px',
                            position: 'relative',
                            padding: '4px 6px',
                            'font-size': '12px',
                            'font-weight': 600,
                            'box-sizing': 'border-box',
                            'border-right': '1px solid #cbd5e1',
                            overflow: 'hidden',
                            'white-space': 'nowrap',
                            'user-select': 'none',
                          }}
                        >
                          <table.FlexRender header={header} />
                          <Show when={!header.isPlaceholder}>
                            <div
                              data-testid={`resizer-${header.column.id}`}
                              onMouseDown={header.getResizeHandler()}
                              onTouchStart={header.getResizeHandler()}
                              style={{
                                position: 'absolute',
                                right: '0px',
                                top: '0px',
                                width: '8px',
                                height: '100%',
                                cursor: 'col-resize',
                              }}
                            />
                          </Show>
                        </div>
                      )
                    }}
                  </For>
                </div>
              )}
            </For>
          </div>
          <div style={{ height: `${vRange().totalSize}px`, position: 'relative' }}>
            <For each={vRange().rows}>
              {(row, i) => (
                <div
                  data-testid="r60-row"
                  data-row-id={row.id}
                  style={{
                    position: 'absolute',
                    top: '0px',
                    left: '0px',
                    height: `${ROW_HEIGHT}px`,
                    transform: `translateY(${(vRange().startIdx + i()) * ROW_HEIGHT}px)`,
                    display: 'flex',
                    'align-items': 'center',
                    'font-size': '12px',
                    'border-bottom': '1px solid #f1f5f9',
                    'box-sizing': 'border-box',
                  }}
                >
                  <For each={row.getVisibleCells()}>
                    {(cell) => {
                      const widthMemo = createMemo(() => {
                        if (props.mode === 'sub') perf.subSelectorCalls++
                        return cell.column.getSize()
                      })
                      return (
                        <div
                          style={{
                            width: `${widthMemo()}px`,
                            'flex-shrink': 0,
                            padding: '0 6px',
                            'box-sizing': 'border-box',
                            overflow: 'hidden',
                            'white-space': 'nowrap',
                          }}
                        >
                          <table.FlexRender cell={cell} />
                        </div>
                      )
                    }}
                  </For>
                </div>
              )}
            </For>
          </div>
        </div>
      </div>
    </div>
  )
}

// =============================================================================
// Scenario 4: composable_scroll (100,000 rows x 25 cols via createTableHook)
// =============================================================================

type ComposableRow = Record<string, string | number>

const composableFeatures = tableFeatures({
  rowSortingFeature,
  columnFilteringFeature,
  coreRowModel: createCoreRowModel(),
  sortedRowModel: createSortedRowModel(),
  filteredRowModel: createFilteredRowModel(),
  sortFns,
  filterFns,
})

const compHook = createTableHook({
  features: composableFeatures,
  tableComponents: {
    StatusBar: function CompStatusBar() {
      ensurePerf().tableContextRenders++
      const t = compHook.useTableContext<ComposableRow>()
      return (
        <span data-testid="r60-comp-status">
          Sort: {JSON.stringify(t.atoms.sorting.get())}
        </span>
      )
    },
    RowCount: function CompRowCount() {
      ensurePerf().tableContextRenders++
      const t = compHook.useTableContext<ComposableRow>()
      return (
        <span data-testid="r60-comp-count">
          Rows: {t.getRowModel().rows.length}
        </span>
      )
    },
  },
  headerComponents: {
    SortBadge: function CompSortBadge() {
      const header = compHook.useHeaderContext()
      return (
        <span>
          {header.column.getIsSorted() === 'asc'
            ? ' ▲'
            : header.column.getIsSorted() === 'desc'
              ? ' ▼'
              : ''}
        </span>
      )
    },
  },
  cellComponents: {
    FormattedCell: function CompFormattedCell() {
      const cell = compHook.useCellContext<number>()
      const v = cell.getValue()
      return (
        <span>{typeof v === 'number' ? v.toFixed(1) : String(v ?? '')}</span>
      )
    },
  },
})

function generateComposableData(count: number): Array<ComposableRow> {
  const rng = createRng(60003)
  const out = new Array<ComposableRow>(count)
  for (let i = 0; i < count; i++) {
    const row: ComposableRow = { id: i }
    for (let c = 0; c < 18; c++) {
      row[`c${c}`] =
        c === 0
          ? Math.floor(rng() * 100_000)
          : `CR${i}_${c}_${Math.floor(rng() * 50)}`
    }
    for (let m = 0; m < 7; m++) {
      row[`m${m}`] = Math.floor(rng() * 5000) / 10
    }
    out[i] = row
  }
  return out
}

function ComposableScrollBench() {
  const perf = ensurePerf()
  const data = generateComposableData(100_000)
  const columns: Array<
    ColumnDef<typeof composableFeatures, ComposableRow, unknown>
  > = []
  for (let c = 0; c < 18; c++) {
    columns.push({
      id: `c${c}`,
      accessorKey: `c${c}`,
      header: `Col ${c}`,
      size: 92,
    })
  }
  for (let m = 0; m < 7; m++) {
    columns.push({
      id: `m${m}`,
      accessorKey: `m${m}`,
      header: `Metric ${m}`,
      size: 86,
    })
  }

  let scrollEl: HTMLDivElement | undefined

  const t0 = performance.now()
  const table = compHook.createAppTable({ columns, data })
  perf.useTableMs = performance.now() - t0
  perf.renderCount++

  onMount(() => {
    const onClick = () => {
      ensurePerf().inputStart = performance.now()
    }
    const onScroll = () => {
      ensurePerf().inputStart = performance.now()
    }
    window.addEventListener('click', onClick, true)
    scrollEl?.addEventListener('scroll', onScroll, true)
    onCleanup(() => {
      window.removeEventListener('click', onClick, true)
      scrollEl?.removeEventListener('scroll', onScroll, true)
    })
  })

  const vRange = createSolidVirtualizer(
    () => table.getRowModel().rows,
    () => scrollEl,
  )

  createEffect(() => {
    vRange()
    table.atoms.sorting.get()
    markCommit()
  })

  window.__r60Inspect = () => {
    const domRows = scrollEl
      ? Array.from(scrollEl.querySelectorAll<HTMLElement>('[data-testid="r60-row"]'))
      : []
    const firstDom = domRows[0]
    const lastDom = domRows[domRows.length - 1]
    return {
      firstRowId: firstDom?.dataset.rowId ?? '',
      lastRowId: lastDom?.dataset.rowId ?? '',
      visibleRowCount: domRows.length,
      firstRowText: firstDom?.textContent ?? '',
      lastRowText: lastDom?.textContent ?? '',
      renderCount: perf.renderCount,
      tableContextRenders: perf.tableContextRenders,
      sortState: table.atoms.sorting.get(),
    }
  }

  return (
    <table.AppTable>
      <div data-testid="r60-ready" style={{ 'font-family': 'sans-serif', padding: '8px' }}>
        <div
          style={{
            display: 'flex',
            gap: '12px',
            'margin-bottom': '6px',
            'font-size': '12px',
            'align-items': 'center',
          }}
        >
          <button
            type="button"
            data-testid="r60-sort-c0"
            onClick={() => table.getColumn('c0')?.toggleSorting()}
          >
            Sort c0
          </button>
          <table.StatusBar />
          <table.RowCount />
          <span>Renders: {perf.renderCount}</span>
        </div>

        <div
          ref={scrollEl}
          data-testid="r60-scroller"
          style={{
            height: `${VIEWPORT_HEIGHT}px`,
            overflow: 'auto',
            border: '1px solid #cbd5e1',
            position: 'relative',
          }}
        >
          <div style={{ width: `${18 * 92 + 7 * 86}px`, position: 'relative' }}>
            <div
              style={{
                position: 'sticky',
                top: '0px',
                'z-index': 2,
                background: '#f8fafc',
                'border-bottom': '1px solid #cbd5e1',
              }}
            >
              <For each={table.getHeaderGroups()}>
                {(hg) => (
                  <div style={{ display: 'flex', height: '30px', 'align-items': 'center' }}>
                    <For each={hg.headers}>
                      {(header) => (
                        <table.AppHeader header={header}>
                          {(h) => (
                            <div
                              style={{
                                width: h.column.id.startsWith('m')
                                  ? '86px'
                                  : '92px',
                                'flex-shrink': 0,
                                padding: '0 6px',
                                'font-size': '12px',
                                'font-weight': 600,
                                'box-sizing': 'border-box',
                                'border-right': '1px solid #e2e8f0',
                                overflow: 'hidden',
                                'white-space': 'nowrap',
                              }}
                            >
                              <h.FlexRender />
                              <h.SortBadge />
                            </div>
                          )}
                        </table.AppHeader>
                      )}
                    </For>
                  </div>
                )}
              </For>
            </div>

            <div style={{ height: `${vRange().totalSize}px`, position: 'relative' }}>
              <For each={vRange().rows}>
                {(row, i) => (
                  <div
                    data-testid="r60-row"
                    data-row-id={row.id}
                    style={{
                      position: 'absolute',
                      top: '0px',
                      left: '0px',
                      width: '100%',
                      height: `${ROW_HEIGHT}px`,
                      transform: `translateY(${(vRange().startIdx + i()) * ROW_HEIGHT}px)`,
                      display: 'flex',
                      'align-items': 'center',
                      'font-size': '12px',
                      'border-bottom': '1px solid #f1f5f9',
                      'box-sizing': 'border-box',
                    }}
                  >
                    <For each={row.getAllCells()}>
                      {(cell) => {
                        const isMetric = cell.column.id.startsWith('m')
                        return (
                          <table.AppCell cell={cell}>
                            {(c) => (
                              <div
                                style={{
                                  width: isMetric ? '86px' : '92px',
                                  'flex-shrink': 0,
                                  padding: '0 6px',
                                  'box-sizing': 'border-box',
                                  overflow: 'hidden',
                                  'white-space': 'nowrap',
                                }}
                              >
                                {isMetric ? (
                                  <c.FormattedCell />
                                ) : (
                                  <c.FlexRender />
                                )}
                              </div>
                            )}
                          </table.AppCell>
                        )
                      }}
                    </For>
                  </div>
                )}
              </For>
            </div>
          </div>
        </div>
      </div>
    </table.AppTable>
  )
}

// =============================================================================
// Scenario 5: live_ticks_sub (10,000 rows x 20 cols, 400 fine-grained islands)
// =============================================================================

type LiveTickRow = Record<string, string | number>

const liveTicksFeatures = tableFeatures({
  rowSortingFeature,
  rowSelectionFeature,
  columnSizingFeature,
  coreRowModel: createCoreRowModel(),
  sortedRowModel: createSortedRowModel(),
  sortFns,
})

function generateLiveTickData(count: number): Array<LiveTickRow> {
  const rng = createRng(60004)
  const out = new Array<LiveTickRow>(count)
  for (let i = 0; i < count; i++) {
    const row: LiveTickRow = { id: i }
    for (let c = 0; c < 20; c++) {
      row[`c${c}`] = c === 0 ? Math.floor(rng() * 50_000) : `T${i}_${c}`
    }
    out[i] = row
  }
  return out
}

function LiveTicksGrid(props: {
  table: SolidTable<typeof liveTicksFeatures, LiveTickRow>
}) {
  const perf = ensurePerf()
  perf.memoGridRenders++
  const table = props.table
  const visibleRows = table.getCoreRowModel().rows.slice(0, 20)

  return (
    <div style={{ border: '1px solid #cbd5e1', overflow: 'auto', 'max-height': '640px' }}>
      <For each={table.getHeaderGroups()}>
        {(hg) => (
          <div
            style={{
              display: 'flex',
              height: '30px',
              'align-items': 'center',
              background: '#f8fafc',
              'border-bottom': '1px solid #cbd5e1',
            }}
          >
            <For each={hg.headers}>
              {(header) => {
                const dir = createMemo(() => {
                  perf.subSelectorCalls++
                  const entry = table.atoms.sorting
                    .get()
                    .find((x) => x.id === header.column.id)
                  return entry ? (entry.desc ? 'desc' : 'asc') : ''
                })
                return (
                  <div
                    data-testid={
                      header.column.id === 'c0'
                        ? 'r60-sort-indicator-c0'
                        : undefined
                    }
                    style={{
                      width: '82px',
                      'flex-shrink': 0,
                      padding: '0 6px',
                      'font-size': '12px',
                      'font-weight': 600,
                      'box-sizing': 'border-box',
                    }}
                  >
                    <table.FlexRender header={header} />
                    {dir() === 'asc' ? ' ▲' : dir() === 'desc' ? ' ▼' : ''}
                  </div>
                )
              }}
            </For>
          </div>
        )}
      </For>

      <For each={visibleRows}>
        {(row) => {
          const cells = row.getAllCells()
          return (
            <div
              data-testid="r60-row"
              data-row-id={row.id}
              style={{
                display: 'flex',
                height: `${ROW_HEIGHT}px`,
                'align-items': 'center',
                'font-size': '12px',
                'border-bottom': '1px solid #f1f5f9',
              }}
            >
              <For each={cells.slice(0, 19)}>
                {(cell, ci) => {
                  const idx = ci()
                  if (idx === 0) {
                    const selected = createMemo(() => {
                      perf.subSelectorCalls++
                      return Boolean(table.atoms.rowSelection.get()[row.id])
                    })
                    return (
                      <div
                        data-testid={
                          row.id === '0' ? 'r60-sel-indicator-r0' : undefined
                        }
                        style={{
                          width: '82px',
                          'flex-shrink': 0,
                          padding: '0 6px',
                          background: selected() ? '#dbeafe' : 'transparent',
                          'box-sizing': 'border-box',
                        }}
                      >
                        {selected() ? '[*]' : ''}
                        <table.FlexRender cell={cell} />
                      </div>
                    )
                  }
                  if (idx <= 9) {
                    const colWidth = createMemo(() => {
                      perf.subSelectorCalls++
                      return cell.column.getSize()
                    })
                    return (
                      <div
                        style={{
                          width: `${colWidth()}px`,
                          'flex-shrink': 0,
                          padding: '0 6px',
                          'box-sizing': 'border-box',
                          overflow: 'hidden',
                          'white-space': 'nowrap',
                        }}
                      >
                        <table.FlexRender cell={cell} />
                      </div>
                    )
                  }
                  const sortLen = createMemo(() => {
                    perf.subSelectorCalls++
                    return table.atoms.sorting.get().length
                  })
                  return (
                    <div
                      data-sort-len={sortLen()}
                      style={{
                        width: '82px',
                        'flex-shrink': 0,
                        padding: '0 6px',
                        'box-sizing': 'border-box',
                        overflow: 'hidden',
                        'white-space': 'nowrap',
                      }}
                    >
                      <table.FlexRender cell={cell} />
                    </div>
                  )
                }}
              </For>
              <div style={{ width: '82px', 'flex-shrink': 0, padding: '0 6px' }}>
                <table.FlexRender cell={cells[19]!} />
              </div>
            </div>
          )
        }}
      </For>
    </div>
  )
}

function LiveTicksSubBench(props: { controlled: boolean }) {
  const perf = ensurePerf()
  const data = generateLiveTickData(10_000)
  const columns: Array<
    ColumnDef<typeof liveTicksFeatures, LiveTickRow, unknown>
  > = []
  for (let c = 0; c < 20; c++) {
    columns.push({
      id: `c${c}`,
      accessorKey: `c${c}`,
      header: `Col ${c}`,
      size: 82,
    })
  }

  const [tick, setTick] = createSignal(0)
  const [sorting, setSorting] = createSignal<SortingState>([])
  const [rowSelection, setRowSelection] = createSignal<RowSelectionState>({})

  const t0 = performance.now()
  const table = props.controlled
    ? createTable({
        features: liveTicksFeatures,
        columns,
        data,
        get state() {
          tick()
          return { sorting: sorting(), rowSelection: rowSelection() }
        },
        onSortingChange: setSorting,
        onRowSelectionChange: setRowSelection,
      })
    : createTable({
        features: liveTicksFeatures,
        columns,
        data,
      })
  perf.useTableMs = performance.now() - t0
  perf.renderCount++

  onMount(() => {
    const onClick = () => {
      ensurePerf().inputStart = performance.now()
    }
    window.addEventListener('click', onClick, true)
    onCleanup(() => {
      window.removeEventListener('click', onClick, true)
    })
  })

  createEffect(() => {
    tick()
    table.atoms.sorting.get()
    table.atoms.rowSelection.get()
    markCommit()
  })

  window.__r60TriggerTick = () => {
    ensurePerf().inputStart = performance.now()
    setTick((x) => x + 1)
  }

  window.__r60Inspect = () => {
    const sortEl = document.querySelector<HTMLElement>(
      '[data-testid="r60-sort-indicator-c0"]',
    )
    const selEl = document.querySelector<HTMLElement>(
      '[data-testid="r60-sel-indicator-r0"]',
    )
    const firstRow = table.getRowModel().rows[0]
    const firstRowText = firstRow
      ? `${firstRow.id}:${String(firstRow.getValue('c0'))}:${String(firstRow.getValue('c1'))}`
      : ''
    return {
      tick: tick(),
      memoGridRenders: perf.memoGridRenders,
      subSelectorCalls: perf.subSelectorCalls,
      subRenderCalls: perf.subRenderCalls,
      sortIndicatorText: (sortEl?.textContent ?? '').trim(),
      selectedRow0Text: (selEl?.textContent ?? '').trim(),
      firstRowId: firstRow?.id ?? '',
      firstRowText,
    }
  }

  return (
    <div data-testid="r60-ready" style={{ 'font-family': 'sans-serif', padding: '8px' }}>
      <div
        style={{
          display: 'flex',
          gap: '8px',
          'margin-bottom': '6px',
          'font-size': '12px',
          'align-items': 'center',
        }}
      >
        <button
          type="button"
          data-testid="r60-tick"
          onClick={() => setTick((x) => x + 1)}
        >
          Tick ({tick()})
        </button>
        <button
          type="button"
          data-testid="r60-sort-c0"
          onClick={() => table.getColumn('c0')?.toggleSorting()}
        >
          Sort c0
        </button>
        <button
          type="button"
          data-testid="r60-select-r0"
          onClick={() => table.getCoreRowModel().rows[0]?.toggleSelected(true)}
        >
          Select r0
        </button>
        <span>Mode: {props.controlled ? 'controlled' : 'uncontrolled'}</span>
        <span>MemoGrid Renders: {perf.memoGridRenders}</span>
      </div>

      <LiveTicksGrid table={table} />
    </div>
  )
}

export function Solid60fpsBench() {
  const { scenario, controlled } = parseParams()
  if (scenario === 'resize_100c_std') return <Resize100cBench mode="std" />
  if (scenario === 'resize_100c_sub') return <Resize100cBench mode="sub" />
  if (scenario === 'composable_scroll') return <ComposableScrollBench />
  if (scenario === 'live_ticks_sub') {
    return <LiveTicksSubBench controlled={controlled} />
  }
  return <ScrollFlexBench />
}
