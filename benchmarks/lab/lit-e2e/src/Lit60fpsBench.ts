import { LitElement, html, nothing } from 'lit'
import { ifDefined } from 'lit/directives/if-defined.js'
import { live } from 'lit/directives/live.js'
import { repeat } from 'lit/directives/repeat.js'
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
import { TableController, createTableHook } from '@tanstack/lit-table'
import type { ReactiveControllerHost, TemplateResult } from 'lit'
import type {
  Cell,
  CellContext,
  ColumnDef,
  Header,
  RowSelectionState,
  SortingState,
} from '@tanstack/table-core'
import type { LitTable } from '@tanstack/lit-table'

type L60Scenario =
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
    if (seq === 1) {
      perf.mountCommitEnd = now
    }
    requestAnimationFrame(() => {
      pendingPaint = false
      getPaintChannel().port2.postMessage(seq)
    })
  } else if (commitCounter === 1) {
    perf.mountCommitEnd = now
  }
}

function attachCommitController(host: ReactiveControllerHost): void {
  host.addController({
    hostUpdated() {
      markCommit()
    },
  })
}

function parseParams(): { scenario: L60Scenario; controlled: boolean } {
  const params = new URLSearchParams(window.location.search)
  const raw = params.get('scenario')
  const scenario: L60Scenario =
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

function computeVirtualRange<TRow>(
  rows: ReadonlyArray<TRow>,
  scrollTop: number,
): { startIdx: number; totalSize: number; rows: Array<TRow> } {
  const count = rows.length
  const firstVisible = Math.floor(scrollTop / ROW_HEIGHT)
  const visibleRows = Math.ceil(VIEWPORT_HEIGHT / ROW_HEIGHT)
  const startIdx = Math.max(0, firstVisible - OVERSCAN)
  const endIdx = Math.min(count - 1, firstVisible + visibleRows + OVERSCAN - 1)
  return {
    startIdx,
    totalSize: count * ROW_HEIGHT,
    rows: count > 0 && endIdx >= startIdx ? rows.slice(startIdx, endIdx + 1) : [],
  }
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
): TemplateResult {
  const raw = String(info.getValue() ?? '')
  const bg =
    raw === 'Active'
      ? '#dcfce7'
      : raw === 'Pending'
        ? '#fef3c7'
        : raw === 'Paused'
          ? '#e0e7ff'
          : '#f3f4f6'
  return html`<span
    style=${`padding:1px 6px;border-radius:4px;background:${bg};font-size:11px;display:inline-block;`}
  >${raw}</span>`
}

function createScrollFlexColumns(): Array<
  ColumnDef<typeof scrollFlexFeatures, ScrollFlexRow, unknown>
> {
  const cols: Array<
    ColumnDef<typeof scrollFlexFeatures, ScrollFlexRow, unknown>
  > = [
    {
      id: 'select',
      header: 'Sel',
      size: 40,
      enableSorting: false,
      cell: ({ row, table }) => html`<input
        type="checkbox"
        data-testid=${ifDefined(
          row.id === table.getRowModel().rows[0]?.id
            ? 'r60-select-r0'
            : undefined,
        )}
        aria-label=${`Select row ${row.id}`}
        .checked=${live(row.getIsSelected())}
        @change=${row.getToggleSelectedHandler()}
      />`,
    },
  ]
  for (let c = 0; c < 28; c++) {
    cols.push({
      id: `c${c}`,
      accessorKey: `c${c}`,
      header: `Col ${c}`,
      size: 92,
    })
  }
  for (let f = 0; f < 5; f++) {
    cols.push({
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
  cols.push({
    id: 'status',
    accessorKey: 'status',
    header: 'Status',
    size: 84,
    cell: StatusBadgeCell,
  })
  return cols
}

class LitScrollFlexBench extends LitElement {
  private readonly _perf = ensurePerf()
  private readonly _data = generateScrollFlexData(100_000)
  private readonly _columns = createScrollFlexColumns()
  private readonly _tableController = new TableController<
    typeof scrollFlexFeatures,
    ScrollFlexRow
  >(this)

  private _scrollTop = 0
  private _scrollEl: HTMLDivElement | null = null
  private _table: LitTable<
    typeof scrollFlexFeatures,
    ScrollFlexRow,
    unknown
  > | null = null

  constructor() {
    super()
    attachCommitController(this)
  }

  override createRenderRoot() {
    return this
  }

  private readonly _onClickCapture = () => {
    ensurePerf().inputStart = performance.now()
  }

  private readonly _onScrollCapture = () => {
    ensurePerf().inputStart = performance.now()
  }

  private readonly _onScroll = () => {
    if (this._scrollEl) {
      this._scrollTop = this._scrollEl.scrollTop
      this.requestUpdate()
    }
  }

  override connectedCallback() {
    super.connectedCallback()
    window.addEventListener('click', this._onClickCapture, true)
    window.__r60Inspect = () => {
      const domRows = this._scrollEl
        ? Array.from(
            this._scrollEl.querySelectorAll<HTMLElement>(
              '[data-testid="r60-row"]',
            ),
          )
        : []
      const firstDom = domRows[0]
      const lastDom = domRows[domRows.length - 1]
      return {
        firstRowId: firstDom?.dataset.rowId ?? '',
        lastRowId: lastDom?.dataset.rowId ?? '',
        visibleRowCount: domRows.length,
        firstRowText: firstDom?.textContent ?? '',
        lastRowText: lastDom?.textContent ?? '',
        renderCount: this._perf.renderCount,
        subSelectorCalls: this._perf.subSelectorCalls,
        sortState: this._table ? this._table.atoms.sorting.get() : [],
        selectedCount: this._table
          ? Object.keys(this._table.atoms.rowSelection.get()).length
          : 0,
      }
    }
  }

  override firstUpdated() {
    this._scrollEl = this.querySelector<HTMLDivElement>(
      '[data-testid="r60-scroller"]',
    )
    this._scrollEl?.addEventListener('scroll', this._onScrollCapture, true)
    this._scrollEl?.addEventListener('scroll', this._onScroll, {
      passive: true,
    })
  }

  override disconnectedCallback() {
    super.disconnectedCallback()
    window.removeEventListener('click', this._onClickCapture, true)
    this._scrollEl?.removeEventListener('scroll', this._onScrollCapture, true)
    this._scrollEl?.removeEventListener('scroll', this._onScroll)
  }

  protected override render() {
    const perf = this._perf
    const t0 = performance.now()
    const table = this._tableController.table(
      {
        features: scrollFlexFeatures,
        columns: this._columns,
        data: this._data,
        initialState: {
          columnPinning: { start: ['select', 'c0', 'c1'], end: [] },
        },
      },
      (s) => ({
        sorting: s.sorting,
        columnFilters: s.columnFilters,
        grouping: s.grouping,
        expanded: s.expanded,
      }),
    )
    perf.useTableMs = performance.now() - t0
    perf.renderCount++
    this._table = table

    const rows = table.getRowModel().rows
    const headerGroups = table.getHeaderGroups()
    const range = computeVirtualRange(rows, this._scrollTop)

    return html`
      <div data-testid="r60-ready" style="font-family:sans-serif;padding:8px;">
        <div
          style="display:flex;gap:8px;margin-bottom:6px;font-size:12px;align-items:center;"
        >
          <button
            type="button"
            data-testid="r60-sort-c0"
            @click=${() => table.getColumn('c0')?.toggleSorting()}
          >
            Sort c0
          </button>
          <span>Rows: ${rows.length}</span>
          <span>Renders: ${perf.renderCount}</span>
        </div>

        <div
          data-testid="r60-scroller"
          style=${`height:${VIEWPORT_HEIGHT}px;overflow:auto;border:1px solid #cbd5e1;position:relative;`}
        >
          <div style=${`width:${table.getTotalSize()}px;position:relative;`}>
            <div
              style="position:sticky;top:0;z-index:2;background:#f8fafc;border-bottom:1px solid #cbd5e1;"
            >
              ${headerGroups.map(
                (hg) => html`
                  <div style="display:flex;height:30px;align-items:center;">
                    ${hg.headers.map(
                      (header) => html`<div
                        style=${`width:${header.getSize()}px;flex-shrink:0;padding:0 6px;font-size:12px;font-weight:600;box-sizing:border-box;border-right:1px solid #e2e8f0;overflow:hidden;white-space:nowrap;`}
                      >${table.FlexRender({ header })}${table.subscribe(
                        table.store,
                        (s) => {
                          perf.subSelectorCalls++
                          const entry = s.sorting.find(
                            (x) => x.id === header.column.id,
                          )
                          return entry ? (entry.desc ? 'desc' : 'asc') : ''
                        },
                        (dir) =>
                          dir === 'asc'
                            ? ' ▲'
                            : dir === 'desc'
                              ? ' ▼'
                              : nothing,
                      )}</div>`,
                    )}
                  </div>
                `,
              )}
            </div>

            <div style=${`height:${range.totalSize}px;position:relative;`}>
              ${repeat(
                range.rows,
                (row) => row.id,
                (row, i) => {
                  const cells = row.getVisibleCells()
                  const top = (range.startIdx + i) * ROW_HEIGHT
                  return table.subscribe(
                    table.atoms.rowSelection,
                    (sel) => {
                      perf.subSelectorCalls++
                      return Boolean(sel[row.id])
                    },
                    (isSelected) =>
                      html`<div
                        data-testid="r60-row"
                        data-row-id=${row.id}
                        data-selected=${isSelected ? '1' : '0'}
                        style=${`position:absolute;top:0;left:0;width:100%;height:${ROW_HEIGHT}px;transform:translateY(${top}px);display:flex;align-items:center;font-size:12px;border-bottom:1px solid #f1f5f9;background:${isSelected ? '#e8f0fe' : '#fff'};box-sizing:border-box;`}
                      >${cells.map(
                        (cell) =>
                          html`<div
                            style=${`width:${cell.column.getSize()}px;flex-shrink:0;padding:0 6px;box-sizing:border-box;overflow:hidden;white-space:nowrap;`}
                          >${table.FlexRender({ cell })}</div>`,
                      )}</div>`,
                  )
                },
              )}
            </div>
          </div>
        </div>

        ${table.subscribe(table.atoms.rowSelection, () => {
          markCommit()
          return nothing
        })}
      </div>
    `
  }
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
  const groups: Array<
    ColumnDef<typeof resize100Features, Wide100Row, unknown>
  > = []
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

class LitResize100cStdBench extends LitElement {
  private readonly _perf = ensurePerf()
  private readonly _data = generateWide100Data(10_000)
  private readonly _columns = generateWide100Columns()
  private readonly _tableController = new TableController<
    typeof resize100Features,
    Wide100Row
  >(this)

  private _scrollTop = 0
  private _scrollEl: HTMLDivElement | null = null
  private _table: LitTable<
    typeof resize100Features,
    Wide100Row,
    unknown
  > | null = null

  constructor() {
    super()
    attachCommitController(this)
  }

  override createRenderRoot() {
    return this
  }

  private readonly _onMouseMove = () => {
    ensurePerf().inputStart = performance.now()
  }

  private readonly _onMouseUp = () => {
    ensurePerf().inputStart = performance.now()
  }

  private readonly _onScroll = () => {
    if (this._scrollEl) {
      this._scrollTop = this._scrollEl.scrollTop
      this.requestUpdate()
    }
  }

  override connectedCallback() {
    super.connectedCallback()
    document.addEventListener('mousemove', this._onMouseMove, true)
    document.addEventListener('mouseup', this._onMouseUp, true)
    window.__r60Inspect = () => {
      const table = this._table
      if (!table) return {}
      const hgs = table.getHeaderGroups()
      const firstDom = this._scrollEl?.querySelector<HTMLElement>(
        '[data-testid="r60-row"]',
      )
      return {
        totalSize: table.getTotalSize(),
        col2Size: table.getColumn('col_2')!.getSize(),
        col3Start: table.getColumn('col_3')!.getStart(),
        col50Start: table.getColumn('col_50')!.getStart(),
        grp0Size: hgs[0]!.headers[0]!.getSize(),
        firstRowId: firstDom?.dataset.rowId ?? '',
        firstRowSampleText: (firstDom?.textContent ?? '').slice(0, 120),
        renderCount: this._perf.renderCount,
        subSelectorCalls: this._perf.subSelectorCalls,
        subRenderCalls: this._perf.subRenderCalls,
        isResizing: table.atoms.columnResizing.get().isResizingColumn,
      }
    }
  }

  override firstUpdated() {
    this._scrollEl = this.querySelector<HTMLDivElement>(
      '[data-testid="r60-scroller"]',
    )
    this._scrollEl?.addEventListener('scroll', this._onScroll, {
      passive: true,
    })
  }

  override disconnectedCallback() {
    super.disconnectedCallback()
    document.removeEventListener('mousemove', this._onMouseMove, true)
    document.removeEventListener('mouseup', this._onMouseUp, true)
    this._scrollEl?.removeEventListener('scroll', this._onScroll)
  }

  protected override render() {
    const perf = this._perf
    const t0 = performance.now()
    const table = this._tableController.table(
      {
        features: resize100Features,
        data: this._data,
        columns: this._columns,
        columnResizeMode: 'onChange',
        initialState: {
          columnPinning: {
            start: ['col_0', 'col_1'],
            end: ['col_98', 'col_99'],
          },
        },
      },
      (s) => ({
        columnSizing: s.columnSizing,
        columnResizing: s.columnResizing,
      }),
    )
    perf.useTableMs = performance.now() - t0
    perf.renderCount++
    this._table = table

    const headerGroups = table.getHeaderGroups()
    const rows = table.getRowModel().rows
    const totalSize = table.getTotalSize()
    const range = computeVirtualRange(rows, this._scrollTop)

    return html`
      <div data-testid="r60-ready" style="font-family:sans-serif;padding:8px;">
        <div style="font-size:12px;margin-bottom:6px;">
          Mode: resize_100c_std | Total: ${Math.round(totalSize)}px | Renders:
          ${perf.renderCount}
        </div>
        <div
          data-testid="r60-scroller"
          style=${`height:${VIEWPORT_HEIGHT}px;width:1240px;overflow:auto;border:1px solid #cbd5e1;position:relative;`}
        >
          <div style=${`width:${totalSize}px;position:relative;`}>
            <div
              style="position:sticky;top:0;z-index:2;background:#f8fafc;border-bottom:1px solid #cbd5e1;"
            >
              ${headerGroups.map(
                (hg) => html`
                  <div style="display:flex;height:30px;align-items:center;">
                    ${hg.headers.map(
                      (header) => html`<div
                        style=${`width:${header.getSize()}px;flex-shrink:0;height:30px;position:relative;padding:4px 6px;font-size:12px;font-weight:600;box-sizing:border-box;border-right:1px solid #cbd5e1;overflow:hidden;white-space:nowrap;user-select:none;`}
                      >${table.FlexRender({ header })}${!header.isPlaceholder
                        ? html`<div
                            data-testid=${`resizer-${header.column.id}`}
                            @mousedown=${header.getResizeHandler()}
                            @touchstart=${header.getResizeHandler()}
                            style=${`position:absolute;right:0;top:0;width:8px;height:100%;cursor:col-resize;background:${header.column.getIsResizing() ? '#2563eb' : 'transparent'};`}
                          ></div>`
                        : nothing}</div>`,
                    )}
                  </div>
                `,
              )}
            </div>
            <div style=${`height:${range.totalSize}px;position:relative;`}>
              ${repeat(
                range.rows,
                (row) => row.id,
                (row, i) => {
                  const cells = row.getVisibleCells()
                  const top = (range.startIdx + i) * ROW_HEIGHT
                  return html`<div
                    data-testid="r60-row"
                    data-row-id=${row.id}
                    style=${`position:absolute;top:0;left:0;width:${totalSize}px;height:${ROW_HEIGHT}px;transform:translateY(${top}px);display:flex;align-items:center;font-size:12px;border-bottom:1px solid #f1f5f9;box-sizing:border-box;`}
                  >${cells.map(
                    (cell) =>
                      html`<div
                        style=${`width:${cell.column.getSize()}px;flex-shrink:0;padding:0 6px;box-sizing:border-box;overflow:hidden;white-space:nowrap;`}
                      >${table.FlexRender({ cell })}</div>`,
                  )}</div>`
                },
              )}
            </div>
          </div>
        </div>
      </div>
    `
  }
}

class LitResize100cSubBench extends LitElement {
  private readonly _perf = ensurePerf()
  private readonly _data = generateWide100Data(10_000)
  private readonly _columns = generateWide100Columns()
  private readonly _tableController = new TableController<
    typeof resize100Features,
    Wide100Row
  >(this)

  private _scrollTop = 0
  private _scrollEl: HTMLDivElement | null = null
  private _table: LitTable<
    typeof resize100Features,
    Wide100Row,
    unknown
  > | null = null

  constructor() {
    super()
    attachCommitController(this)
  }

  override createRenderRoot() {
    return this
  }

  private readonly _onMouseMove = () => {
    ensurePerf().inputStart = performance.now()
  }

  private readonly _onMouseUp = () => {
    ensurePerf().inputStart = performance.now()
  }

  private readonly _onScroll = () => {
    if (this._scrollEl) {
      this._scrollTop = this._scrollEl.scrollTop
      this.requestUpdate()
    }
  }

  override connectedCallback() {
    super.connectedCallback()
    document.addEventListener('mousemove', this._onMouseMove, true)
    document.addEventListener('mouseup', this._onMouseUp, true)
    window.__r60Inspect = () => {
      const table = this._table
      if (!table) return {}
      const hgs = table.getHeaderGroups()
      const firstDom = this._scrollEl?.querySelector<HTMLElement>(
        '[data-testid="r60-row"]',
      )
      return {
        totalSize: table.getTotalSize(),
        col2Size: table.getColumn('col_2')!.getSize(),
        col3Start: table.getColumn('col_3')!.getStart(),
        col50Start: table.getColumn('col_50')!.getStart(),
        grp0Size: hgs[0]!.headers[0]!.getSize(),
        firstRowId: firstDom?.dataset.rowId ?? '',
        firstRowSampleText: (firstDom?.textContent ?? '').slice(0, 120),
        renderCount: this._perf.renderCount,
        subSelectorCalls: this._perf.subSelectorCalls,
        subRenderCalls: this._perf.subRenderCalls,
        isResizing: table.atoms.columnResizing.get().isResizingColumn,
      }
    }
  }

  override firstUpdated() {
    this._scrollEl = this.querySelector<HTMLDivElement>(
      '[data-testid="r60-scroller"]',
    )
    this._scrollEl?.addEventListener('scroll', this._onScroll, {
      passive: true,
    })
  }

  override disconnectedCallback() {
    super.disconnectedCallback()
    document.removeEventListener('mousemove', this._onMouseMove, true)
    document.removeEventListener('mouseup', this._onMouseUp, true)
    this._scrollEl?.removeEventListener('scroll', this._onScroll)
  }

  protected override render() {
    const perf = this._perf
    const t0 = performance.now()
    const table = this._tableController.table(
      {
        features: resize100Features,
        data: this._data,
        columns: this._columns,
        columnResizeMode: 'onChange',
        initialState: {
          columnPinning: {
            start: ['col_0', 'col_1'],
            end: ['col_98', 'col_99'],
          },
        },
      },
      () => ({}),
    )
    perf.useTableMs = performance.now() - t0
    perf.renderCount++
    this._table = table

    const headerGroups = table.getHeaderGroups()
    const rows = table.getRowModel().rows
    const range = computeVirtualRange(rows, this._scrollTop)

    return html`
      <div data-testid="r60-ready" style="font-family:sans-serif;padding:8px;">
        <div style="font-size:12px;margin-bottom:6px;">
          Mode: resize_100c_sub | Total:
          ${table.subscribe(
            table.atoms.columnSizing,
            () => Math.round(table.getTotalSize()),
            (w) => `${w}px`,
          )}
          | Root Renders: ${perf.renderCount}
        </div>
        <div
          data-testid="r60-scroller"
          style=${`height:${VIEWPORT_HEIGHT}px;width:1240px;overflow:auto;border:1px solid #cbd5e1;position:relative;`}
        >
          <div style="min-width:max-content;position:relative;">
            <div
              style="position:sticky;top:0;z-index:2;background:#f8fafc;border-bottom:1px solid #cbd5e1;"
            >
              ${headerGroups.map(
                (hg) => html`
                  <div style="display:flex;height:30px;align-items:center;">
                    ${hg.headers.map((header) =>
                      table.subscribe(
                        table.atoms.columnSizing,
                        (cs) => {
                          perf.subSelectorCalls++
                          return header.subHeaders.length > 0
                            ? header.getSize()
                            : cs[header.column.id]
                        },
                        () => {
                          perf.subRenderCalls++
                          return html`<div
                            style=${`width:${header.getSize()}px;flex-shrink:0;height:30px;position:relative;padding:4px 6px;font-size:12px;font-weight:600;box-sizing:border-box;border-right:1px solid #cbd5e1;overflow:hidden;white-space:nowrap;user-select:none;`}
                          >${table.FlexRender({ header })}${!header.isPlaceholder
                            ? html`<div
                                data-testid=${`resizer-${header.column.id}`}
                                @mousedown=${header.getResizeHandler()}
                                @touchstart=${header.getResizeHandler()}
                                style="position:absolute;right:0;top:0;width:8px;height:100%;cursor:col-resize;"
                              ></div>`
                            : nothing}</div>`
                        },
                      ),
                    )}
                  </div>
                `,
              )}
            </div>
            <div style=${`height:${range.totalSize}px;position:relative;`}>
              ${repeat(
                range.rows,
                (row) => row.id,
                (row, i) => {
                  const cells = row.getVisibleCells()
                  const top = (range.startIdx + i) * ROW_HEIGHT
                  return html`<div
                    data-testid="r60-row"
                    data-row-id=${row.id}
                    style=${`position:absolute;top:0;left:0;height:${ROW_HEIGHT}px;transform:translateY(${top}px);display:flex;align-items:center;font-size:12px;border-bottom:1px solid #f1f5f9;box-sizing:border-box;`}
                  >${cells.map((cell) =>
                    table.subscribe(
                      table.atoms.columnSizing,
                      (cs) => {
                        perf.subSelectorCalls++
                        return cs[cell.column.id]
                      },
                      () => {
                        perf.subRenderCalls++
                        return html`<div
                          style=${`width:${cell.column.getSize()}px;flex-shrink:0;padding:0 6px;box-sizing:border-box;overflow:hidden;white-space:nowrap;`}
                        >${table.FlexRender({ cell })}</div>`
                      },
                    ),
                  )}</div>`
                },
              )}
            </div>
          </div>
        </div>

        ${table.subscribe(table.atoms.columnSizing, () => {
          markCommit()
          return nothing
        })}
        ${table.subscribe(table.atoms.columnResizing, () => {
          markCommit()
          return nothing
        })}
      </div>
    `
  }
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
    StatusBar: () => html`<lit-comp-status-bar></lit-comp-status-bar>`,
    RowCount: () => html`<lit-comp-row-count></lit-comp-row-count>`,
  },
  headerComponents: {
    SortBadge: (
      header: Header<typeof composableFeatures, ComposableRow, unknown>,
    ) => {
      const dir = header.column.getIsSorted()
      return html`<span>${dir === 'asc' ? ' ▲' : dir === 'desc' ? ' ▼' : ''}</span>`
    },
  },
  cellComponents: {
    FormattedCell: (
      cell: Cell<typeof composableFeatures, ComposableRow, unknown>,
    ) => {
      const v = cell.getValue()
      return html`<span>${typeof v === 'number' ? v.toFixed(1) : String(v ?? '')}</span>`
    },
  },
})

class LitCompStatusBar extends LitElement {
  private readonly _tableConsumer =
    compHook.useTableContext<ComposableRow>(this)

  override createRenderRoot() {
    return this
  }

  override updated() {
    markCommit()
  }

  protected override render() {
    ensurePerf().tableContextRenders++
    const t = this._tableConsumer.value
    if (!t) return nothing
    return html`<span data-testid="r60-comp-status"
      >Sort: ${JSON.stringify(t.atoms.sorting.get())}</span
    >`
  }
}

class LitCompRowCount extends LitElement {
  private readonly _tableConsumer =
    compHook.useTableContext<ComposableRow>(this)

  override createRenderRoot() {
    return this
  }

  override updated() {
    markCommit()
  }

  protected override render() {
    ensurePerf().tableContextRenders++
    const t = this._tableConsumer.value
    if (!t) return nothing
    return html`<span data-testid="r60-comp-count"
      >Rows: ${t.getRowModel().rows.length}</span
    >`
  }
}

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

function createComposableColumns(): Array<
  ColumnDef<typeof composableFeatures, ComposableRow, unknown>
> {
  const cols: Array<
    ColumnDef<typeof composableFeatures, ComposableRow, unknown>
  > = []
  for (let c = 0; c < 18; c++) {
    cols.push({
      id: `c${c}`,
      accessorKey: `c${c}`,
      header: `Col ${c}`,
      size: 92,
    })
  }
  for (let m = 0; m < 7; m++) {
    cols.push({
      id: `m${m}`,
      accessorKey: `m${m}`,
      header: `Metric ${m}`,
      size: 86,
    })
  }
  return cols
}

class LitComposableScrollBench extends LitElement {
  private readonly _perf = ensurePerf()
  private readonly _data = generateComposableData(100_000)
  private readonly _columns = createComposableColumns()
  private readonly _appTable = compHook.useAppTable(
    this,
    {
      columns: this._columns,
      data: this._data,
    },
    (s) => ({ sorting: s.sorting }),
  )

  private _scrollTop = 0
  private _scrollEl: HTMLDivElement | null = null
  private _table: ReturnType<LitComposableScrollBench['_appTable']['table']> | null =
    null

  constructor() {
    super()
    attachCommitController(this)
  }

  override createRenderRoot() {
    return this
  }

  private readonly _onClickCapture = () => {
    ensurePerf().inputStart = performance.now()
  }

  private readonly _onScrollCapture = () => {
    ensurePerf().inputStart = performance.now()
  }

  private readonly _onScroll = () => {
    if (this._scrollEl) {
      this._scrollTop = this._scrollEl.scrollTop
      this.requestUpdate()
    }
  }

  override connectedCallback() {
    super.connectedCallback()
    window.addEventListener('click', this._onClickCapture, true)
    window.__r60Inspect = () => {
      const domRows = this._scrollEl
        ? Array.from(
            this._scrollEl.querySelectorAll<HTMLElement>(
              '[data-testid="r60-row"]',
            ),
          )
        : []
      const firstDom = domRows[0]
      const lastDom = domRows[domRows.length - 1]
      return {
        firstRowId: firstDom?.dataset.rowId ?? '',
        lastRowId: lastDom?.dataset.rowId ?? '',
        visibleRowCount: domRows.length,
        firstRowText: firstDom?.textContent ?? '',
        lastRowText: lastDom?.textContent ?? '',
        renderCount: this._perf.renderCount,
        tableContextRenders: this._perf.tableContextRenders,
        sortState: this._table ? this._table.atoms.sorting.get() : [],
      }
    }
  }

  override firstUpdated() {
    this._scrollEl = this.querySelector<HTMLDivElement>(
      '[data-testid="r60-scroller"]',
    )
    this._scrollEl?.addEventListener('scroll', this._onScrollCapture, true)
    this._scrollEl?.addEventListener('scroll', this._onScroll, {
      passive: true,
    })
  }

  override disconnectedCallback() {
    super.disconnectedCallback()
    window.removeEventListener('click', this._onClickCapture, true)
    this._scrollEl?.removeEventListener('scroll', this._onScrollCapture, true)
    this._scrollEl?.removeEventListener('scroll', this._onScroll)
  }

  protected override render() {
    const perf = this._perf
    const t0 = performance.now()
    const table = this._appTable.table()
    perf.useTableMs = performance.now() - t0
    perf.renderCount++
    this._table = table

    const rows = table.getRowModel().rows
    const headerGroups = table.getHeaderGroups()
    const range = computeVirtualRange(rows, this._scrollTop)

    return html`
      <div data-testid="r60-ready" style="font-family:sans-serif;padding:8px;">
        <div
          style="display:flex;gap:12px;margin-bottom:6px;font-size:12px;align-items:center;"
        >
          <button
            type="button"
            data-testid="r60-sort-c0"
            @click=${() => table.getColumn('c0')?.toggleSorting()}
          >
            Sort c0
          </button>
          ${table.StatusBar()}
          ${table.RowCount()}
          <span>Renders: ${perf.renderCount}</span>
        </div>

        <div
          data-testid="r60-scroller"
          style=${`height:${VIEWPORT_HEIGHT}px;overflow:auto;border:1px solid #cbd5e1;position:relative;`}
        >
          <div style=${`width:${18 * 92 + 7 * 86}px;position:relative;`}>
            <div
              style="position:sticky;top:0;z-index:2;background:#f8fafc;border-bottom:1px solid #cbd5e1;"
            >
              ${headerGroups.map(
                (hg) => html`
                  <div style="display:flex;height:30px;align-items:center;">
                    ${hg.headers.map((header) =>
                      table.AppHeader(
                        header,
                        (h) =>
                          html`<div
                            style=${`width:${h.column.id.startsWith('m') ? 86 : 92}px;flex-shrink:0;padding:0 6px;font-size:12px;font-weight:600;box-sizing:border-box;border-right:1px solid #e2e8f0;overflow:hidden;white-space:nowrap;`}
                          >${h.FlexRender()}${h.SortBadge()}</div>`,
                      ),
                    )}
                  </div>
                `,
              )}
            </div>

            <div style=${`height:${range.totalSize}px;position:relative;`}>
              ${repeat(
                range.rows,
                (row) => row.id,
                (row, i) => {
                  const cells = row.getAllCells()
                  const top = (range.startIdx + i) * ROW_HEIGHT
                  return html`<div
                    data-testid="r60-row"
                    data-row-id=${row.id}
                    style=${`position:absolute;top:0;left:0;width:100%;height:${ROW_HEIGHT}px;transform:translateY(${top}px);display:flex;align-items:center;font-size:12px;border-bottom:1px solid #f1f5f9;box-sizing:border-box;`}
                  >${cells.map((cell) => {
                    const isMetric = cell.column.id.startsWith('m')
                    return table.AppCell(
                      cell,
                      (c) =>
                        html`<div
                          style=${`width:${isMetric ? 86 : 92}px;flex-shrink:0;padding:0 6px;box-sizing:border-box;overflow:hidden;white-space:nowrap;`}
                        >${isMetric ? c.FormattedCell() : c.FlexRender()}</div>`,
                    )
                  })}</div>`
                },
              )}
            </div>
          </div>
        </div>
      </div>
    `
  }
}

// =============================================================================
// Scenarios 5 & 6: live_ticks_sub (10,000 rows x 20 cols, 400 Subscribe islands)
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

function createLiveTickColumns(): Array<
  ColumnDef<typeof liveTicksFeatures, LiveTickRow, unknown>
> {
  const cols: Array<ColumnDef<typeof liveTicksFeatures, LiveTickRow, unknown>> =
    []
  for (let c = 0; c < 20; c++) {
    cols.push({
      id: `c${c}`,
      accessorKey: `c${c}`,
      header: `Col ${c}`,
      size: 82,
    })
  }
  return cols
}

class LitLiveTicksGrid extends LitElement {
  static override properties = {
    table: { attribute: false },
  }

  declare table: LitTable<typeof liveTicksFeatures, LiveTickRow, unknown> | undefined

  override createRenderRoot() {
    return this
  }

  override updated() {
    markCommit()
  }

  protected override render() {
    const table = this.table
    if (!table) return nothing

    const perf = ensurePerf()
    perf.memoGridRenders++

    const headerGroups = table.getHeaderGroups()
    const visibleRows = table.getCoreRowModel().rows.slice(0, 20)

    return html`
      <div style="border:1px solid #cbd5e1;overflow:auto;max-height:640px;">
        ${headerGroups.map(
          (hg) => html`
            <div
              style="display:flex;height:30px;align-items:center;background:#f8fafc;border-bottom:1px solid #cbd5e1;"
            >
              ${hg.headers.map((header) =>
                table.subscribe(
                  table.store,
                  (s) => {
                    perf.subSelectorCalls++
                    const entry = s.sorting.find(
                      (x) => x.id === header.column.id,
                    )
                    return entry ? (entry.desc ? 'desc' : 'asc') : ''
                  },
                  (dir) => {
                    perf.subRenderCalls++
                    return html`<div
                      data-testid=${ifDefined(
                        header.column.id === 'c0'
                          ? 'r60-sort-indicator-c0'
                          : undefined,
                      )}
                      style="width:82px;flex-shrink:0;padding:0 6px;font-size:12px;font-weight:600;box-sizing:border-box;"
                    >${table.FlexRender({ header })}${dir === 'asc'
                      ? ' ▲'
                      : dir === 'desc'
                        ? ' ▼'
                        : ''}</div>`
                  },
                ),
              )}
            </div>
          `,
        )}
        ${visibleRows.map((row) => {
          const cells = row.getAllCells()
          return html`<div
            data-testid="r60-row"
            data-row-id=${row.id}
            style=${`display:flex;height:${ROW_HEIGHT}px;align-items:center;font-size:12px;border-bottom:1px solid #f1f5f9;`}
          >${cells.slice(0, 19).map((cell, ci) => {
            if (ci === 0) {
              return table.subscribe(
                table.atoms.rowSelection,
                (sel) => {
                  perf.subSelectorCalls++
                  return Boolean(sel[row.id])
                },
                (selected) => {
                  perf.subRenderCalls++
                  return html`<div
                    data-testid=${ifDefined(
                      row.id === '0' ? 'r60-sel-indicator-r0' : undefined,
                    )}
                    style=${`width:82px;flex-shrink:0;padding:0 6px;background:${selected ? '#dbeafe' : 'transparent'};box-sizing:border-box;`}
                  >${selected ? '[*]' : ''}${table.FlexRender({ cell })}</div>`
                },
              )
            }
            if (ci <= 9) {
              return table.subscribe(
                table.atoms.columnSizing,
                (cs) => {
                  perf.subSelectorCalls++
                  return cs[cell.column.id]
                },
                () => {
                  perf.subRenderCalls++
                  return html`<div
                    style=${`width:${cell.column.getSize()}px;flex-shrink:0;padding:0 6px;box-sizing:border-box;overflow:hidden;white-space:nowrap;`}
                  >${table.FlexRender({ cell })}</div>`
                },
              )
            }
            return table.subscribe(
              table.store,
              (s) => {
                perf.subSelectorCalls++
                return s.sorting.length
              },
              () => {
                perf.subRenderCalls++
                return html`<div
                  style="width:82px;flex-shrink:0;padding:0 6px;box-sizing:border-box;overflow:hidden;white-space:nowrap;"
                >${table.FlexRender({ cell })}</div>`
              },
            )
          })}<div style="width:82px;flex-shrink:0;padding:0 6px;">${table.FlexRender({ cell: cells[19]! })}</div></div>`
        })}
        ${table.subscribe(table.store, () => {
          markCommit()
          return nothing
        })}
      </div>
    `
  }
}

class LitLiveTicksSubBench extends LitElement {
  static override properties = {
    controlled: { type: Boolean },
  }

  declare controlled: boolean

  private readonly _perf = ensurePerf()
  private readonly _data = generateLiveTickData(10_000)
  private readonly _columns = createLiveTickColumns()
  private readonly _tableController = new TableController<
    typeof liveTicksFeatures,
    LiveTickRow
  >(this)

  private _tick = 0
  private _sorting: SortingState = []
  private _rowSelection: RowSelectionState = {}
  private _table: LitTable<
    typeof liveTicksFeatures,
    LiveTickRow,
    unknown
  > | null = null

  constructor() {
    super()
    this.controlled = false
    attachCommitController(this)
  }

  override createRenderRoot() {
    return this
  }

  private readonly _onClickCapture = () => {
    ensurePerf().inputStart = performance.now()
  }

  override connectedCallback() {
    super.connectedCallback()
    window.addEventListener('click', this._onClickCapture, true)
    window.__r60TriggerTick = () => {
      ensurePerf().inputStart = performance.now()
      this._tick++
      this.requestUpdate()
    }
    window.__r60Inspect = () => {
      const sortEl = document.querySelector<HTMLElement>(
        '[data-testid="r60-sort-indicator-c0"]',
      )
      const selEl = document.querySelector<HTMLElement>(
        '[data-testid="r60-sel-indicator-r0"]',
      )
      const firstRow = this._table?.getRowModel().rows[0]
      const firstRowText = firstRow
        ? `${firstRow.id}:${String(firstRow.getValue('c0'))}:${String(firstRow.getValue('c1'))}`
        : ''
      return {
        tick: this._tick,
        memoGridRenders: this._perf.memoGridRenders,
        subSelectorCalls: this._perf.subSelectorCalls,
        subRenderCalls: this._perf.subRenderCalls,
        sortIndicatorText: (sortEl?.textContent ?? '').trim(),
        selectedRow0Text: (selEl?.textContent ?? '').trim(),
        firstRowId: firstRow?.id ?? '',
        firstRowText,
      }
    }
  }

  override disconnectedCallback() {
    super.disconnectedCallback()
    window.removeEventListener('click', this._onClickCapture, true)
  }

  protected override render() {
    const perf = this._perf
    const t0 = performance.now()
    const table = this._tableController.table(
      {
        features: liveTicksFeatures,
        columns: this._columns,
        data: this._data,
        ...(this.controlled
          ? {
              state: {
                sorting: this._sorting,
                rowSelection: this._rowSelection,
              },
              onSortingChange: (updater) => {
                this._sorting =
                  typeof updater === 'function'
                    ? updater(this._sorting)
                    : updater
                this.requestUpdate()
              },
              onRowSelectionChange: (updater) => {
                this._rowSelection =
                  typeof updater === 'function'
                    ? updater(this._rowSelection)
                    : updater
                this.requestUpdate()
              },
            }
          : {}),
      },
      () => ({}),
    )
    perf.useTableMs = performance.now() - t0
    perf.renderCount++
    this._table = table

    return html`
      <div data-testid="r60-ready" style="font-family:sans-serif;padding:8px;">
        <div
          style="display:flex;gap:8px;margin-bottom:6px;font-size:12px;align-items:center;"
        >
          <button
            type="button"
            data-testid="r60-tick"
            @click=${() => {
              this._tick++
              this.requestUpdate()
            }}
          >
            Tick (${this._tick})
          </button>
          <button
            type="button"
            data-testid="r60-sort-c0"
            @click=${() => table.getColumn('c0')?.toggleSorting()}
          >
            Sort c0
          </button>
          <button
            type="button"
            data-testid="r60-select-r0"
            @click=${() =>
              table.getCoreRowModel().rows[0]?.toggleSelected(true)}
          >
            Select r0
          </button>
          <span>Mode: ${this.controlled ? 'controlled' : 'uncontrolled'}</span>
          <span>MemoGrid Renders: ${perf.memoGridRenders}</span>
        </div>

        <lit-live-ticks-grid .table=${table}></lit-live-ticks-grid>
      </div>
    `
  }
}

function registerCustomElements(): void {
  if (!customElements.get('lit-scroll-flex-bench')) {
    customElements.define('lit-scroll-flex-bench', LitScrollFlexBench)
  }
  if (!customElements.get('lit-resize-100c-std-bench')) {
    customElements.define('lit-resize-100c-std-bench', LitResize100cStdBench)
  }
  if (!customElements.get('lit-resize-100c-sub-bench')) {
    customElements.define('lit-resize-100c-sub-bench', LitResize100cSubBench)
  }
  if (!customElements.get('lit-comp-status-bar')) {
    customElements.define('lit-comp-status-bar', LitCompStatusBar)
  }
  if (!customElements.get('lit-comp-row-count')) {
    customElements.define('lit-comp-row-count', LitCompRowCount)
  }
  if (!customElements.get('lit-composable-scroll-bench')) {
    customElements.define(
      'lit-composable-scroll-bench',
      LitComposableScrollBench,
    )
  }
  if (!customElements.get('lit-live-ticks-grid')) {
    customElements.define('lit-live-ticks-grid', LitLiveTicksGrid)
  }
  if (!customElements.get('lit-live-ticks-sub-bench')) {
    customElements.define('lit-live-ticks-sub-bench', LitLiveTicksSubBench)
  }
}

export function mountLit60fpsBench(root: HTMLElement): void {
  registerCustomElements()
  const { scenario, controlled } = parseParams()
  let el: HTMLElement
  if (scenario === 'resize_100c_std') {
    el = document.createElement('lit-resize-100c-std-bench')
  } else if (scenario === 'resize_100c_sub') {
    el = document.createElement('lit-resize-100c-sub-bench')
  } else if (scenario === 'composable_scroll') {
    el = document.createElement('lit-composable-scroll-bench')
  } else if (scenario === 'live_ticks_sub') {
    const bench = document.createElement(
      'lit-live-ticks-sub-bench',
    ) as LitLiveTicksSubBench
    bench.controlled = controlled
    el = bench
  } else {
    el = document.createElement('lit-scroll-flex-bench')
  }
  root.replaceChildren(el)
}
