import {
  computed,
  defineComponent,
  h,
  onBeforeUnmount,
  onMounted,
  onUpdated,
  ref,
  watch,
} from 'vue'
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
import { FlexRender, createTableHook, useTable } from '@tanstack/vue-table'
import type {
  Cell,
  CellContext,
  ColumnDef,
  Header,
  Row,
  RowSelectionState,
  SortingState,
} from '@tanstack/table-core'
import type { VueTable } from '@tanstack/vue-table'
import type { PropType, Ref } from 'vue'

type V60Scenario =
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

function parseParams(): { scenario: V60Scenario; controlled: boolean } {
  const params = new URLSearchParams(window.location.search)
  const raw = params.get('scenario')
  const scenario: V60Scenario =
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

function useVueVirtualizer<TRow>(
  getRows: () => ReadonlyArray<TRow>,
  scrollElRef: Ref<HTMLDivElement | null>,
) {
  const scrollTop = ref(0)

  const onScroll = () => {
    const el = scrollElRef.value
    if (el) {
      scrollTop.value = el.scrollTop
    }
  }

  onMounted(() => {
    scrollElRef.value?.addEventListener('scroll', onScroll, { passive: true })
  })
  onBeforeUnmount(() => {
    scrollElRef.value?.removeEventListener('scroll', onScroll)
  })

  return computed(() => {
    const rows = getRows()
    const count = rows.length
    const startIdx = Math.max(0, Math.floor(scrollTop.value / ROW_HEIGHT) - OVERSCAN)
    const visibleCount = Math.ceil(VIEWPORT_HEIGHT / ROW_HEIGHT) + OVERSCAN * 2
    const endIdx = Math.min(count - 1, startIdx + visibleCount)
    return {
      startIdx,
      totalSize: count * ROW_HEIGHT,
      rows: count > 0 ? rows.slice(startIdx, endIdx + 1) : [],
    }
  })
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
  return h(
    'span',
    {
      style: {
        padding: '1px 6px',
        borderRadius: '4px',
        background: bg,
        fontSize: '11px',
        display: 'inline-block',
      },
    },
    raw,
  )
}

const ScrollFlexBench = defineComponent({
  name: 'ScrollFlexBench',
  setup() {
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
        cell: ({ row, table }) =>
          h('input', {
            type: 'checkbox',
            'data-testid':
              row.id === table.getRowModel().rows[0]?.id
                ? 'r60-select-r0'
                : undefined,
            'aria-label': `Select row ${row.id}`,
            checked: row.getIsSelected(),
            onChange: row.getToggleSelectedHandler(),
          }),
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

    const scrollEl = ref<HTMLDivElement | null>(null)

    const t0 = performance.now()
    const table = useTable({
      features: scrollFlexFeatures,
      columns,
      data,
      initialState: {
        columnPinning: { start: ['select', 'c0', 'c1'], end: [] },
      },
    })
    perf.useTableMs = performance.now() - t0

    const onClickCapture = () => {
      ensurePerf().inputStart = performance.now()
    }
    const onScrollCapture = () => {
      ensurePerf().inputStart = performance.now()
    }

    onMounted(() => {
      window.addEventListener('click', onClickCapture, true)
      scrollEl.value?.addEventListener('scroll', onScrollCapture, true)
      markCommit()
    })
    onUpdated(() => {
      markCommit()
    })
    onBeforeUnmount(() => {
      window.removeEventListener('click', onClickCapture, true)
      scrollEl.value?.removeEventListener('scroll', onScrollCapture, true)
    })

    const vRange = useVueVirtualizer(
      () => table.getRowModel().rows,
      scrollEl,
    )

    window.__r60Inspect = () => {
      const domRows = scrollEl.value
        ? Array.from(
            scrollEl.value.querySelectorAll<HTMLElement>('[data-testid="r60-row"]'),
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
        renderCount: perf.renderCount,
        subSelectorCalls: perf.subSelectorCalls,
        sortState: table.atoms.sorting.get(),
        selectedCount: Object.keys(table.atoms.rowSelection.get()).length,
      }
    }

    return () => {
      perf.renderCount++
      const range = vRange.value
      const sorting = table.atoms.sorting.get()
      const rowSelection = table.atoms.rowSelection.get()

      return h(
        'div',
        { 'data-testid': 'r60-ready', style: { fontFamily: 'sans-serif', padding: '8px' } },
        [
          h(
            'div',
            { style: { display: 'flex', gap: '8px', marginBottom: '6px', fontSize: '12px' } },
            [
              h(
                'button',
                {
                  type: 'button',
                  'data-testid': 'r60-sort-c0',
                  onClick: () => table.getColumn('c0')?.toggleSorting(),
                },
                'Sort c0',
              ),
              h('span', `Rows: ${table.getRowModel().rows.length}`),
              h('span', `Renders: ${perf.renderCount}`),
            ],
          ),
          h(
            'div',
            {
              ref: scrollEl,
              'data-testid': 'r60-scroller',
              style: {
                height: `${VIEWPORT_HEIGHT}px`,
                overflow: 'auto',
                border: '1px solid #cbd5e1',
                position: 'relative',
              },
            },
            [
              h(
                'div',
                { style: { width: `${table.getTotalSize()}px`, position: 'relative' } },
                [
                  h(
                    'div',
                    {
                      style: {
                        position: 'sticky',
                        top: '0px',
                        zIndex: 2,
                        background: '#f8fafc',
                        borderBottom: '1px solid #cbd5e1',
                      },
                    },
                    table.getHeaderGroups().map((hg) =>
                      h(
                        'div',
                        {
                          key: hg.id,
                          style: { display: 'flex', height: '30px', alignItems: 'center' },
                        },
                        hg.headers.map((header) => {
                          perf.subSelectorCalls++
                          const entry = sorting.find((x) => x.id === header.column.id)
                          const dir = entry ? (entry.desc ? ' ▼' : ' ▲') : ''
                          return h(
                            'div',
                            {
                              key: header.id,
                              style: {
                                width: `${header.getSize()}px`,
                                flexShrink: 0,
                                padding: '0 6px',
                                fontSize: '12px',
                                fontWeight: 600,
                                boxSizing: 'border-box',
                                borderRight: '1px solid #e2e8f0',
                                overflow: 'hidden',
                                whiteSpace: 'nowrap',
                              },
                            },
                            [h(FlexRender, { header }), dir],
                          )
                        }),
                      ),
                    ),
                  ),
                  h(
                    'div',
                    { style: { height: `${range.totalSize}px`, position: 'relative' } },
                    range.rows.map((row, i) => {
                      perf.subSelectorCalls++
                      const isSelected = Boolean(rowSelection[row.id])
                      return h(
                        'div',
                        {
                          key: row.id,
                          'data-testid': 'r60-row',
                          'data-row-id': row.id,
                          'data-selected': isSelected ? '1' : '0',
                          style: {
                            position: 'absolute',
                            top: '0px',
                            left: '0px',
                            width: '100%',
                            height: `${ROW_HEIGHT}px`,
                            transform: `translateY(${(range.startIdx + i) * ROW_HEIGHT}px)`,
                            display: 'flex',
                            alignItems: 'center',
                            fontSize: '12px',
                            borderBottom: '1px solid #f1f5f9',
                            background: isSelected ? '#e8f0fe' : '#fff',
                            boxSizing: 'border-box',
                          },
                        },
                        row.getVisibleCells().map((cell) =>
                          h(
                            'div',
                            {
                              key: cell.id,
                              style: {
                                width: `${cell.column.getSize()}px`,
                                flexShrink: 0,
                                padding: '0 6px',
                                boxSizing: 'border-box',
                                overflow: 'hidden',
                                whiteSpace: 'nowrap',
                              },
                            },
                            [h(FlexRender, { cell })],
                          ),
                        ),
                      )
                    }),
                  ),
                ],
              ),
            ],
          ),
        ],
      )
    }
  },
})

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

const ResizeHeaderIsland = defineComponent({
  name: 'ResizeHeaderIsland',
  props: {
    header: {
      type: Object as PropType<Header<typeof resize100Features, Wide100Row, unknown>>,
      required: true,
    },
  },
  setup(props) {
    const perf = ensurePerf()
    const width = computed(() => {
      perf.subSelectorCalls++
      return props.header.getSize()
    })
    return () => {
      perf.subRenderCalls++
      const header = props.header
      return h(
        'div',
        {
          style: {
            width: `${width.value}px`,
            flexShrink: 0,
            height: '30px',
            position: 'relative',
            padding: '4px 6px',
            fontSize: '12px',
            fontWeight: 600,
            boxSizing: 'border-box',
            borderRight: '1px solid #cbd5e1',
            overflow: 'hidden',
            whiteSpace: 'nowrap',
            userSelect: 'none',
          },
        },
        [
          h(FlexRender, { header }),
          !header.isPlaceholder
            ? h('div', {
                'data-testid': `resizer-${header.column.id}`,
                onMousedown: header.getResizeHandler(),
                onTouchstart: header.getResizeHandler(),
                style: {
                  position: 'absolute',
                  right: '0px',
                  top: '0px',
                  width: '8px',
                  height: '100%',
                  cursor: 'col-resize',
                },
              })
            : null,
        ],
      )
    }
  },
})

const ResizeCellIsland = defineComponent({
  name: 'ResizeCellIsland',
  props: {
    cell: {
      type: Object as PropType<Cell<typeof resize100Features, Wide100Row, unknown>>,
      required: true,
    },
  },
  setup(props) {
    const perf = ensurePerf()
    const width = computed(() => {
      perf.subSelectorCalls++
      return props.cell.column.getSize()
    })
    return () => {
      perf.subRenderCalls++
      return h(
        'div',
        {
          style: {
            width: `${width.value}px`,
            flexShrink: 0,
            padding: '0 6px',
            boxSizing: 'border-box',
            overflow: 'hidden',
            whiteSpace: 'nowrap',
          },
        },
        [h(FlexRender, { cell: props.cell })],
      )
    }
  },
})

const Resize100cBench = defineComponent({
  name: 'Resize100cBench',
  props: {
    mode: {
      type: String as PropType<'std' | 'sub'>,
      required: true,
    },
  },
  setup(props) {
    const perf = ensurePerf()
    const data = generateWide100Data(10_000)
    const columns = generateWide100Columns()
    const scrollEl = ref<HTMLDivElement | null>(null)

    const t0 = performance.now()
    const table = useTable({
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

    const onMouseMove = () => {
      ensurePerf().inputStart = performance.now()
    }
    const onMouseUp = () => {
      ensurePerf().inputStart = performance.now()
    }

    onMounted(() => {
      document.addEventListener('mousemove', onMouseMove, true)
      document.addEventListener('mouseup', onMouseUp, true)
      markCommit()
    })
    onBeforeUnmount(() => {
      document.removeEventListener('mousemove', onMouseMove, true)
      document.removeEventListener('mouseup', onMouseUp, true)
    })

    const vRange = useVueVirtualizer(
      () => table.getRowModel().rows,
      scrollEl,
    )

    watch(
      () => [table.atoms.columnSizing.get(), table.atoms.columnResizing.get()],
      () => markCommit(),
      { flush: 'post' },
    )

    window.__r60Inspect = () => {
      const hgs = table.getHeaderGroups()
      const firstDom = scrollEl.value?.querySelector<HTMLElement>(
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
        renderCount: perf.renderCount,
        subSelectorCalls: perf.subSelectorCalls,
        subRenderCalls: perf.subRenderCalls,
        isResizing: table.atoms.columnResizing.get().isResizingColumn,
      }
    }

    return () => {
      perf.renderCount++
      const range = vRange.value
      const isStd = props.mode === 'std'
      const totalWidth = isStd ? table.getTotalSize() : 0

      return h(
        'div',
        { 'data-testid': 'r60-ready', style: { fontFamily: 'sans-serif', padding: '8px' } },
        [
          h(
            'div',
            { style: { fontSize: '12px', marginBottom: '6px' } },
            isStd
              ? `Mode: resize_100c_std | TotalWidth: ${Math.round(totalWidth)}px`
              : 'Mode: resize_100c_sub | Fine-grained islands',
          ),
          h(
            'div',
            {
              ref: scrollEl,
              'data-testid': 'r60-scroller',
              style: {
                height: `${VIEWPORT_HEIGHT}px`,
                width: '1240px',
                overflow: 'auto',
                border: '1px solid #cbd5e1',
                position: 'relative',
              },
            },
            [
              h(
                'div',
                {
                  style: {
                    width: isStd ? `${totalWidth}px` : 'max-content',
                    position: 'relative',
                  },
                },
                [
                  h(
                    'div',
                    {
                      style: {
                        position: 'sticky',
                        top: '0px',
                        zIndex: 2,
                        background: '#f8fafc',
                        borderBottom: '1px solid #cbd5e1',
                      },
                    },
                    table.getHeaderGroups().map((hg) =>
                      h(
                        'div',
                        {
                          key: hg.id,
                          style: { display: 'flex', height: '30px', alignItems: 'center' },
                        },
                        hg.headers.map((header) =>
                          isStd
                            ? h(
                                'div',
                                {
                                  key: header.id,
                                  style: {
                                    width: `${header.getSize()}px`,
                                    flexShrink: 0,
                                    height: '30px',
                                    position: 'relative',
                                    padding: '4px 6px',
                                    fontSize: '12px',
                                    fontWeight: 600,
                                    boxSizing: 'border-box',
                                    borderRight: '1px solid #cbd5e1',
                                    overflow: 'hidden',
                                    whiteSpace: 'nowrap',
                                    userSelect: 'none',
                                  },
                                },
                                [
                                  h(FlexRender, { header }),
                                  !header.isPlaceholder
                                    ? h('div', {
                                        'data-testid': `resizer-${header.column.id}`,
                                        onMousedown: header.getResizeHandler(),
                                        onTouchstart: header.getResizeHandler(),
                                        style: {
                                          position: 'absolute',
                                          right: '0px',
                                          top: '0px',
                                          width: '8px',
                                          height: '100%',
                                          cursor: 'col-resize',
                                        },
                                      })
                                    : null,
                                ],
                              )
                            : h(ResizeHeaderIsland, { key: header.id, header }),
                        ),
                      ),
                    ),
                  ),
                  h(
                    'div',
                    { style: { height: `${range.totalSize}px`, position: 'relative' } },
                    range.rows.map((row, i) =>
                      h(
                        'div',
                        {
                          key: row.id,
                          'data-testid': 'r60-row',
                          'data-row-id': row.id,
                          style: {
                            position: 'absolute',
                            top: '0px',
                            left: '0px',
                            height: `${ROW_HEIGHT}px`,
                            transform: `translateY(${(range.startIdx + i) * ROW_HEIGHT}px)`,
                            display: 'flex',
                            alignItems: 'center',
                            fontSize: '12px',
                            borderBottom: '1px solid #f1f5f9',
                            boxSizing: 'border-box',
                          },
                        },
                        row.getVisibleCells().map((cell) =>
                          isStd
                            ? h(
                                'div',
                                {
                                  key: cell.id,
                                  style: {
                                    width: `${cell.column.getSize()}px`,
                                    flexShrink: 0,
                                    padding: '0 6px',
                                    boxSizing: 'border-box',
                                    overflow: 'hidden',
                                    whiteSpace: 'nowrap',
                                  },
                                },
                                [h(FlexRender, { cell })],
                              )
                            : h(ResizeCellIsland, { key: cell.id, cell }),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ],
      )
    }
  },
})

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
    StatusBar: defineComponent({
      name: 'CompStatusBar',
      setup() {
        const t = compHook.useTableContext<ComposableRow>()
        return () => {
          ensurePerf().tableContextRenders++
          return h(
            'span',
            { 'data-testid': 'r60-comp-status' },
            `Sort: ${JSON.stringify(t.atoms.sorting.get())}`,
          )
        }
      },
    }),
    RowCount: defineComponent({
      name: 'CompRowCount',
      setup() {
        const t = compHook.useTableContext<ComposableRow>()
        return () => {
          ensurePerf().tableContextRenders++
          return h(
            'span',
            { 'data-testid': 'r60-comp-count' },
            `Rows: ${t.getRowModel().rows.length}`,
          )
        }
      },
    }),
  },
  headerComponents: {
    SortBadge: defineComponent({
      name: 'CompSortBadge',
      setup() {
        const header = compHook.useHeaderContext()
        return () => {
          const dir = header.column.getIsSorted()
          return h('span', dir === 'asc' ? ' ▲' : dir === 'desc' ? ' ▼' : '')
        }
      },
    }),
  },
  cellComponents: {
    FormattedCell: defineComponent({
      name: 'CompFormattedCell',
      setup() {
        const cell = compHook.useCellContext<number>()
        return () => {
          const v = cell.getValue()
          return h(
            'span',
            typeof v === 'number' ? v.toFixed(1) : String(v ?? ''),
          )
        }
      },
    }),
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

const ComposableScrollBench = defineComponent({
  name: 'ComposableScrollBench',
  setup() {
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

    const scrollEl = ref<HTMLDivElement | null>(null)

    const t0 = performance.now()
    const table = compHook.useAppTable({ columns, data })
    perf.useTableMs = performance.now() - t0

    const onClickCapture = () => {
      ensurePerf().inputStart = performance.now()
    }
    const onScrollCapture = () => {
      ensurePerf().inputStart = performance.now()
    }

    onMounted(() => {
      window.addEventListener('click', onClickCapture, true)
      scrollEl.value?.addEventListener('scroll', onScrollCapture, true)
      markCommit()
    })
    onUpdated(() => {
      markCommit()
    })
    onBeforeUnmount(() => {
      window.removeEventListener('click', onClickCapture, true)
      scrollEl.value?.removeEventListener('scroll', onScrollCapture, true)
    })

    const vRange = useVueVirtualizer(
      () => table.getRowModel().rows,
      scrollEl,
    )

    window.__r60Inspect = () => {
      const domRows = scrollEl.value
        ? Array.from(
            scrollEl.value.querySelectorAll<HTMLElement>('[data-testid="r60-row"]'),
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
        renderCount: perf.renderCount,
        tableContextRenders: perf.tableContextRenders,
        sortState: table.atoms.sorting.get(),
      }
    }

    return () => {
      perf.renderCount++
      const range = vRange.value

      return h(table.AppTable, null, {
        default: () =>
          h(
            'div',
            { 'data-testid': 'r60-ready', style: { fontFamily: 'sans-serif', padding: '8px' } },
            [
              h(
                'div',
                {
                  style: {
                    display: 'flex',
                    gap: '12px',
                    marginBottom: '6px',
                    fontSize: '12px',
                    alignItems: 'center',
                  },
                },
                [
                  h(
                    'button',
                    {
                      type: 'button',
                      'data-testid': 'r60-sort-c0',
                      onClick: () => table.getColumn('c0')?.toggleSorting(),
                    },
                    'Sort c0',
                  ),
                  h(table.StatusBar),
                  h(table.RowCount),
                  h('span', `Renders: ${perf.renderCount}`),
                ],
              ),
              h(
                'div',
                {
                  ref: scrollEl,
                  'data-testid': 'r60-scroller',
                  style: {
                    height: `${VIEWPORT_HEIGHT}px`,
                    overflow: 'auto',
                    border: '1px solid #cbd5e1',
                    position: 'relative',
                  },
                },
                [
                  h(
                    'div',
                    { style: { width: `${18 * 92 + 7 * 86}px`, position: 'relative' } },
                    [
                      h(
                        'div',
                        {
                          style: {
                            position: 'sticky',
                            top: '0px',
                            zIndex: 2,
                            background: '#f8fafc',
                            borderBottom: '1px solid #cbd5e1',
                          },
                        },
                        table.getHeaderGroups().map((hg) =>
                          h(
                            'div',
                            {
                              key: hg.id,
                              style: { display: 'flex', height: '30px', alignItems: 'center' },
                            },
                            hg.headers.map((header) =>
                              h(
                                table.AppHeader,
                                { key: header.id, header },
                                {
                                  default: ({
                                    header: hdr,
                                  }: {
                                    header: typeof header & {
                                      FlexRender: any
                                      SortBadge: any
                                    }
                                  }) =>
                                    h(
                                      'div',
                                      {
                                        style: {
                                          width: hdr.column.id.startsWith('m')
                                            ? '86px'
                                            : '92px',
                                          flexShrink: 0,
                                          padding: '0 6px',
                                          fontSize: '12px',
                                          fontWeight: 600,
                                          boxSizing: 'border-box',
                                          borderRight: '1px solid #e2e8f0',
                                          overflow: 'hidden',
                                          whiteSpace: 'nowrap',
                                        },
                                      },
                                      [h(hdr.FlexRender), h(hdr.SortBadge)],
                                    ),
                                },
                              ),
                            ),
                          ),
                        ),
                      ),
                      h(
                        'div',
                        { style: { height: `${range.totalSize}px`, position: 'relative' } },
                        range.rows.map((row, i) =>
                          h(
                            'div',
                            {
                              key: row.id,
                              'data-testid': 'r60-row',
                              'data-row-id': row.id,
                              style: {
                                position: 'absolute',
                                top: '0px',
                                left: '0px',
                                width: '100%',
                                height: `${ROW_HEIGHT}px`,
                                transform: `translateY(${(range.startIdx + i) * ROW_HEIGHT}px)`,
                                display: 'flex',
                                alignItems: 'center',
                                fontSize: '12px',
                                borderBottom: '1px solid #f1f5f9',
                                boxSizing: 'border-box',
                              },
                            },
                            row.getAllCells().map((cell) => {
                              const isMetric = cell.column.id.startsWith('m')
                              return h(
                                table.AppCell,
                                { key: cell.id, cell },
                                {
                                  default: ({
                                    cell: c,
                                  }: {
                                    cell: typeof cell & {
                                      FlexRender: any
                                      FormattedCell: any
                                    }
                                  }) =>
                                    h(
                                      'div',
                                      {
                                        style: {
                                          width: isMetric ? '86px' : '92px',
                                          flexShrink: 0,
                                          padding: '0 6px',
                                          boxSizing: 'border-box',
                                          overflow: 'hidden',
                                          whiteSpace: 'nowrap',
                                        },
                                      },
                                      [isMetric ? h(c.FormattedCell) : h(c.FlexRender)],
                                    ),
                                },
                              )
                            }),
                          ),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ],
          ),
      })
    }
  },
})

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

const LiveSortHeaderIsland = defineComponent({
  name: 'LiveSortHeaderIsland',
  props: {
    table: {
      type: Object as PropType<VueTable<typeof liveTicksFeatures, LiveTickRow>>,
      required: true,
    },
    header: {
      type: Object as PropType<Header<typeof liveTicksFeatures, LiveTickRow, unknown>>,
      required: true,
    },
  },
  setup(props) {
    const perf = ensurePerf()
    const dir = computed(() => {
      perf.subSelectorCalls++
      const entry = props.table.atoms.sorting
        .get()
        .find((x) => x.id === props.header.column.id)
      return entry ? (entry.desc ? 'desc' : 'asc') : ''
    })
    return () => {
      perf.subRenderCalls++
      const header = props.header
      return h(
        'div',
        {
          'data-testid':
            header.column.id === 'c0' ? 'r60-sort-indicator-c0' : undefined,
          style: {
            width: '82px',
            flexShrink: 0,
            padding: '0 6px',
            fontSize: '12px',
            fontWeight: 600,
            boxSizing: 'border-box',
          },
        },
        [
          h(FlexRender, { header }),
          dir.value === 'asc' ? ' ▲' : dir.value === 'desc' ? ' ▼' : '',
        ],
      )
    }
  },
})

const LiveSelectCellIsland = defineComponent({
  name: 'LiveSelectCellIsland',
  props: {
    table: {
      type: Object as PropType<VueTable<typeof liveTicksFeatures, LiveTickRow>>,
      required: true,
    },
    row: {
      type: Object as PropType<Row<typeof liveTicksFeatures, LiveTickRow>>,
      required: true,
    },
    cell: {
      type: Object as PropType<Cell<typeof liveTicksFeatures, LiveTickRow, unknown>>,
      required: true,
    },
  },
  setup(props) {
    const perf = ensurePerf()
    const selected = computed(() => {
      perf.subSelectorCalls++
      return Boolean(props.table.atoms.rowSelection.get()[props.row.id])
    })
    return () => {
      perf.subRenderCalls++
      return h(
        'div',
        {
          'data-testid':
            props.row.id === '0' ? 'r60-sel-indicator-r0' : undefined,
          style: {
            width: '82px',
            flexShrink: 0,
            padding: '0 6px',
            background: selected.value ? '#dbeafe' : 'transparent',
            boxSizing: 'border-box',
          },
        },
        [selected.value ? '[*]' : '', h(FlexRender, { cell: props.cell })],
      )
    }
  },
})

const LiveColWidthCellIsland = defineComponent({
  name: 'LiveColWidthCellIsland',
  props: {
    cell: {
      type: Object as PropType<Cell<typeof liveTicksFeatures, LiveTickRow, unknown>>,
      required: true,
    },
  },
  setup(props) {
    const perf = ensurePerf()
    const colWidth = computed(() => {
      perf.subSelectorCalls++
      return props.cell.column.getSize()
    })
    return () => {
      perf.subRenderCalls++
      return h(
        'div',
        {
          style: {
            width: `${colWidth.value}px`,
            flexShrink: 0,
            padding: '0 6px',
            boxSizing: 'border-box',
            overflow: 'hidden',
            whiteSpace: 'nowrap',
          },
        },
        [h(FlexRender, { cell: props.cell })],
      )
    }
  },
})

const LiveSortLenCellIsland = defineComponent({
  name: 'LiveSortLenCellIsland',
  props: {
    table: {
      type: Object as PropType<VueTable<typeof liveTicksFeatures, LiveTickRow>>,
      required: true,
    },
    cell: {
      type: Object as PropType<Cell<typeof liveTicksFeatures, LiveTickRow, unknown>>,
      required: true,
    },
  },
  setup(props) {
    const perf = ensurePerf()
    const sortLen = computed(() => {
      perf.subSelectorCalls++
      return props.table.atoms.sorting.get().length
    })
    return () => {
      perf.subRenderCalls++
      return h(
        'div',
        {
          'data-sort-len': sortLen.value,
          style: {
            width: '82px',
            flexShrink: 0,
            padding: '0 6px',
            boxSizing: 'border-box',
            overflow: 'hidden',
            whiteSpace: 'nowrap',
          },
        },
        [h(FlexRender, { cell: props.cell })],
      )
    }
  },
})

const LiveTicksGrid = defineComponent({
  name: 'LiveTicksGrid',
  props: {
    table: {
      type: Object as PropType<VueTable<typeof liveTicksFeatures, LiveTickRow>>,
      required: true,
    },
  },
  setup(props) {
    const perf = ensurePerf()
    const table = props.table
    const headerGroups = table.getHeaderGroups()
    const visibleRows = table.getCoreRowModel().rows.slice(0, 20)
    const rowCells = visibleRows.map((row) => ({
      row,
      cells: row.getAllCells(),
    }))

    return () => {
      perf.memoGridRenders++
      return h(
        'div',
        {
          style: {
            border: '1px solid #cbd5e1',
            overflow: 'auto',
            maxHeight: '640px',
          },
        },
        [
          ...headerGroups.map((hg) =>
            h(
              'div',
              {
                key: hg.id,
                style: {
                  display: 'flex',
                  height: '30px',
                  alignItems: 'center',
                  background: '#f8fafc',
                  borderBottom: '1px solid #cbd5e1',
                },
              },
              hg.headers.map((header) =>
                h(LiveSortHeaderIsland, { key: header.id, table, header }),
              ),
            ),
          ),
          ...rowCells.map(({ row, cells }) =>
            h(
              'div',
              {
                key: row.id,
                'data-testid': 'r60-row',
                'data-row-id': row.id,
                style: {
                  display: 'flex',
                  height: `${ROW_HEIGHT}px`,
                  alignItems: 'center',
                  fontSize: '12px',
                  borderBottom: '1px solid #f1f5f9',
                },
              },
              [
                ...cells.slice(0, 19).map((cell, idx) => {
                  if (idx === 0) {
                    return h(LiveSelectCellIsland, {
                      key: cell.id,
                      table,
                      row,
                      cell,
                    })
                  }
                  if (idx <= 9) {
                    return h(LiveColWidthCellIsland, {
                      key: cell.id,
                      cell,
                    })
                  }
                  return h(LiveSortLenCellIsland, {
                    key: cell.id,
                    table,
                    cell,
                  })
                }),
                h(
                  'div',
                  {
                    key: cells[19]!.id,
                    style: { width: '82px', flexShrink: 0, padding: '0 6px' },
                  },
                  [h(FlexRender, { cell: cells[19]! })],
                ),
              ],
            ),
          ),
        ],
      )
    }
  },
})

const LiveTicksSubBench = defineComponent({
  name: 'LiveTicksSubBench',
  props: {
    controlled: {
      type: Boolean,
      required: true,
    },
  },
  setup(props) {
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

    const tick = ref(0)
    const sorting = ref<SortingState>([])
    const rowSelection = ref<RowSelectionState>({})
    const controlledState = computed(() => {
      void tick.value
      return {
        sorting: sorting.value,
        rowSelection: rowSelection.value,
      }
    })

    const t0 = performance.now()
    const table = props.controlled
      ? useTable({
          features: liveTicksFeatures,
          columns,
          data,
          state: controlledState,
          onSortingChange: (updater) => {
            sorting.value =
              typeof updater === 'function' ? updater(sorting.value) : updater
          },
          onRowSelectionChange: (updater) => {
            rowSelection.value =
              typeof updater === 'function'
                ? updater(rowSelection.value)
                : updater
          },
        })
      : useTable({
          features: liveTicksFeatures,
          columns,
          data,
        })
    perf.useTableMs = performance.now() - t0

    const onClickCapture = () => {
      ensurePerf().inputStart = performance.now()
    }

    onMounted(() => {
      window.addEventListener('click', onClickCapture, true)
      markCommit()
    })
    onUpdated(() => {
      markCommit()
    })
    onBeforeUnmount(() => {
      window.removeEventListener('click', onClickCapture, true)
    })

    watch(
      () => [
        tick.value,
        table.atoms.sorting.get(),
        table.atoms.rowSelection.get(),
      ],
      () => markCommit(),
      { flush: 'post' },
    )

    window.__r60TriggerTick = () => {
      ensurePerf().inputStart = performance.now()
      tick.value++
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
        tick: tick.value,
        memoGridRenders: perf.memoGridRenders,
        subSelectorCalls: perf.subSelectorCalls,
        subRenderCalls: perf.subRenderCalls,
        sortIndicatorText: (sortEl?.textContent ?? '').trim(),
        selectedRow0Text: (selEl?.textContent ?? '').trim(),
        firstRowId: firstRow?.id ?? '',
        firstRowText,
      }
    }

    return () => {
      perf.renderCount++
      return h(
        'div',
        { 'data-testid': 'r60-ready', style: { fontFamily: 'sans-serif', padding: '8px' } },
        [
          h(
            'div',
            {
              style: {
                display: 'flex',
                gap: '8px',
                marginBottom: '6px',
                fontSize: '12px',
                alignItems: 'center',
              },
            },
            [
              h(
                'button',
                {
                  type: 'button',
                  'data-testid': 'r60-tick',
                  onClick: () => {
                    tick.value++
                  },
                },
                `Tick (${tick.value})`,
              ),
              h(
                'button',
                {
                  type: 'button',
                  'data-testid': 'r60-sort-c0',
                  onClick: () => table.getColumn('c0')?.toggleSorting(),
                },
                'Sort c0',
              ),
              h(
                'button',
                {
                  type: 'button',
                  'data-testid': 'r60-select-r0',
                  onClick: () =>
                    table.getCoreRowModel().rows[0]?.toggleSelected(true),
                },
                'Select r0',
              ),
              h('span', `Mode: ${props.controlled ? 'controlled' : 'uncontrolled'}`),
              h('span', `MemoGrid Renders: ${perf.memoGridRenders}`),
            ],
          ),
          h(LiveTicksGrid, { table }),
        ],
      )
    }
  },
})

export const Vue60fpsBench = defineComponent({
  name: 'Vue60fpsBench',
  setup() {
    const { scenario, controlled } = parseParams()
    return () => {
      if (scenario === 'resize_100c_std') {
        return h(Resize100cBench, { mode: 'std' })
      }
      if (scenario === 'resize_100c_sub') {
        return h(Resize100cBench, { mode: 'sub' })
      }
      if (scenario === 'composable_scroll') {
        return h(ComposableScrollBench)
      }
      if (scenario === 'live_ticks_sub') {
        return h(LiveTicksSubBench, { controlled })
      }
      return h(ScrollFlexBench)
    }
  },
})
