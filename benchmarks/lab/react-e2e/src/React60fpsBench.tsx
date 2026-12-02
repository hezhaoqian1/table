import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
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
  createTableHook,
  createTableHookContexts,
  filterFns,
  rowSelectionFeature,
  rowSortingFeature,
  sortFns,
  stockFeatures,
  tableFeatures,
  useTable,
} from '@tanstack/react-table'
import { useVirtualizer } from '@tanstack/react-virtual'
import type {
  CellContext,
  ColumnDef,
  ReactTable,
  RowSelectionState,
  SortingState,
} from '@tanstack/react-table'

export type R60Scenario =
  | 'scroll_flex'
  | 'resize_100c_std'
  | 'resize_100c_sub'
  | 'composable_scroll'
  | 'live_ticks_sub'

export interface R60Perf {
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

function CommitMarker({ dep }: { dep: unknown }) {
  useLayoutEffect(() => {
    markCommit()
  }, [dep])
  return null
}

function parseR60Params(): { scenario: R60Scenario; controlled: boolean } {
  const params = new URLSearchParams(window.location.search)
  const raw = params.get('scenario')
  const scenario: R60Scenario =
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
  const style = useMemo<React.CSSProperties>(() => {
    const bg =
      raw === 'Active'
        ? '#dcfce7'
        : raw === 'Pending'
          ? '#fef3c7'
          : raw === 'Paused'
            ? '#e0e7ff'
            : '#f3f4f6'
    return {
      padding: '1px 6px',
      borderRadius: 4,
      background: bg,
      fontSize: 11,
      display: 'inline-block',
    }
  }, [raw])
  return <span style={style}>{raw}</span>
}

function ScrollFlexBench() {
  const perf = ensurePerf()
  const data = useMemo(() => generateScrollFlexData(100_000), [])
  const columns = useMemo<
    Array<ColumnDef<typeof scrollFlexFeatures, ScrollFlexRow, unknown>>
  >(() => {
    const cols: Array<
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
  }, [])

  const scrollRef = useRef<HTMLDivElement | null>(null)

  const t0 = performance.now()
  const table = useTable(
    {
      features: scrollFlexFeatures,
      columns,
      data,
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

  useEffect(() => {
    const onClick = () => {
      ensurePerf().inputStart = performance.now()
    }
    const el = scrollRef.current
    const onScroll = () => {
      ensurePerf().inputStart = performance.now()
    }
    window.addEventListener('click', onClick, true)
    el?.addEventListener('scroll', onScroll, true)
    return () => {
      window.removeEventListener('click', onClick, true)
      el?.removeEventListener('scroll', onScroll, true)
    }
  }, [])

  const rows = table.getRowModel().rows
  const headerGroups = table.getHeaderGroups()

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: OVERSCAN,
  })
  const virtualRows = rowVirtualizer.getVirtualItems()

  useLayoutEffect(() => {
    markCommit()
  })

  window.__r60Inspect = () => {
    const domRows = scrollRef.current
      ? Array.from(
          scrollRef.current.querySelectorAll<HTMLElement>(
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
      renderCount: perf.renderCount,
      subSelectorCalls: perf.subSelectorCalls,
      sortState: table.atoms.sorting.get(),
      selectedCount: Object.keys(table.atoms.rowSelection.get()).length,
    }
  }

  return (
    <div data-testid="r60-ready" style={{ fontFamily: 'sans-serif', padding: 8 }}>
      <div style={{ display: 'flex', gap: 8, marginBottom: 6, fontSize: 12 }}>
        <button
          type="button"
          data-testid="r60-sort-c0"
          onClick={() => table.getColumn('c0')?.toggleSorting()}
        >
          Sort c0
        </button>
        <span>Rows: {rows.length}</span>
        <span>Renders: {perf.renderCount}</span>
      </div>

      <div
        ref={scrollRef}
        data-testid="r60-scroller"
        style={{
          height: VIEWPORT_HEIGHT,
          overflow: 'auto',
          border: '1px solid #cbd5e1',
          position: 'relative',
        }}
      >
        <div style={{ width: table.getTotalSize(), position: 'relative' }}>
          <div
            style={{
              position: 'sticky',
              top: 0,
              zIndex: 2,
              background: '#f8fafc',
              borderBottom: '1px solid #cbd5e1',
            }}
          >
            {headerGroups.map((hg) => (
              <div
                key={hg.id}
                style={{ display: 'flex', height: 30, alignItems: 'center' }}
              >
                {hg.headers.map((header) => (
                  <div
                    key={header.id}
                    style={{
                      width: header.getSize(),
                      flexShrink: 0,
                      padding: '0 6px',
                      fontSize: 12,
                      fontWeight: 600,
                      boxSizing: 'border-box',
                      borderRight: '1px solid #e2e8f0',
                      overflow: 'hidden',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    <table.FlexRender header={header} />
                    <table.Subscribe
                      selector={(s) => {
                        perf.subSelectorCalls++
                        const entry = s.sorting.find(
                          (x) => x.id === header.column.id,
                        )
                        return entry ? (entry.desc ? 'desc' : 'asc') : ''
                      }}
                    >
                      {(dir) =>
                        dir === 'asc' ? ' ▲' : dir === 'desc' ? ' ▼' : null
                      }
                    </table.Subscribe>
                  </div>
                ))}
              </div>
            ))}
          </div>

          <div
            style={{
              height: rowVirtualizer.getTotalSize(),
              position: 'relative',
            }}
          >
            {virtualRows.map((vr) => {
              const row = rows[vr.index]!
              const cells = row.getVisibleCells()
              return (
                <table.Subscribe
                  key={row.id}
                  source={table.atoms.rowSelection}
                  selector={(sel) => {
                    perf.subSelectorCalls++
                    return Boolean(sel[row.id])
                  }}
                >
                  {(isSelected) => (
                    <div
                      data-testid="r60-row"
                      data-row-id={row.id}
                      data-selected={isSelected ? '1' : '0'}
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        width: '100%',
                        height: ROW_HEIGHT,
                        transform: `translateY(${vr.start}px)`,
                        display: 'flex',
                        alignItems: 'center',
                        fontSize: 12,
                        borderBottom: '1px solid #f1f5f9',
                        background: isSelected ? '#e8f0fe' : '#fff',
                        boxSizing: 'border-box',
                      }}
                    >
                      {cells.map((cell) => (
                        <div
                          key={cell.id}
                          style={{
                            width: cell.column.getSize(),
                            flexShrink: 0,
                            padding: '0 6px',
                            boxSizing: 'border-box',
                            overflow: 'hidden',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          <table.FlexRender cell={cell} />
                        </div>
                      ))}
                    </div>
                  )}
                </table.Subscribe>
              )
            })}
          </div>
        </div>
      </div>

      <table.Subscribe source={table.atoms.rowSelection}>
        {(sel) => <CommitMarker dep={sel} />}
      </table.Subscribe>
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
      row[`c${c}`] =
        c % 5 === 4 ? Math.floor(rng() * 9999) : `R${i}_${c}`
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

function Resize100cStdBench() {
  const perf = ensurePerf()
  const data = useMemo(() => generateWide100Data(10_000), [])
  const columns = useMemo(() => generateWide100Columns(), [])
  const scrollRef = useRef<HTMLDivElement | null>(null)

  const t0 = performance.now()
  const table = useTable(
    {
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
    },
    (s) => ({
      columnSizing: s.columnSizing,
      columnResizing: s.columnResizing,
    }),
  )
  perf.useTableMs = performance.now() - t0
  perf.renderCount++

  useEffect(() => {
    const onMouseMove = () => {
      ensurePerf().inputStart = performance.now()
    }
    const onMouseUp = () => {
      ensurePerf().inputStart = performance.now()
    }
    document.addEventListener('mousemove', onMouseMove, true)
    document.addEventListener('mouseup', onMouseUp, true)
    return () => {
      document.removeEventListener('mousemove', onMouseMove, true)
      document.removeEventListener('mouseup', onMouseUp, true)
    }
  }, [])

  const headerGroups = table.getHeaderGroups()
  const rows = table.getRowModel().rows
  const totalSize = table.getTotalSize()

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: OVERSCAN,
  })
  const virtualRows = rowVirtualizer.getVirtualItems()

  useLayoutEffect(() => {
    markCommit()
  })

  window.__r60Inspect = () => {
    const hgs = table.getHeaderGroups()
    const firstDom = scrollRef.current?.querySelector<HTMLElement>(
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

  return (
    <div data-testid="r60-ready" style={{ fontFamily: 'sans-serif', padding: 8 }}>
      <div style={{ fontSize: 12, marginBottom: 6 }}>
        Mode: resize_100c_std | Total: {Math.round(totalSize)}px | Renders:{' '}
        {perf.renderCount}
      </div>
      <div
        ref={scrollRef}
        data-testid="r60-scroller"
        style={{
          height: VIEWPORT_HEIGHT,
          width: 1240,
          overflow: 'auto',
          border: '1px solid #cbd5e1',
          position: 'relative',
        }}
      >
        <div style={{ width: totalSize, position: 'relative' }}>
          <div
            style={{
              position: 'sticky',
              top: 0,
              zIndex: 2,
              background: '#f8fafc',
              borderBottom: '1px solid #cbd5e1',
            }}
          >
            {headerGroups.map((hg) => (
              <div
                key={hg.id}
                style={{ display: 'flex', height: 30, alignItems: 'center' }}
              >
                {hg.headers.map((header) => (
                  <div
                    key={header.id}
                    style={{
                      width: header.getSize(),
                      flexShrink: 0,
                      height: 30,
                      position: 'relative',
                      padding: '4px 6px',
                      fontSize: 12,
                      fontWeight: 600,
                      boxSizing: 'border-box',
                      borderRight: '1px solid #cbd5e1',
                      overflow: 'hidden',
                      whiteSpace: 'nowrap',
                      userSelect: 'none',
                    }}
                  >
                    <table.FlexRender header={header} />
                    {!header.isPlaceholder ? (
                      <div
                        data-testid={`resizer-${header.column.id}`}
                        onMouseDown={header.getResizeHandler()}
                        onTouchStart={header.getResizeHandler()}
                        style={{
                          position: 'absolute',
                          right: 0,
                          top: 0,
                          width: 8,
                          height: '100%',
                          cursor: 'col-resize',
                          background: header.column.getIsResizing()
                            ? '#2563eb'
                            : 'transparent',
                        }}
                      />
                    ) : null}
                  </div>
                ))}
              </div>
            ))}
          </div>
          <div
            style={{
              height: rowVirtualizer.getTotalSize(),
              position: 'relative',
            }}
          >
            {virtualRows.map((vr) => {
              const row = rows[vr.index]!
              const cells = row.getVisibleCells()
              return (
                <div
                  key={row.id}
                  data-testid="r60-row"
                  data-row-id={row.id}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: totalSize,
                    height: ROW_HEIGHT,
                    transform: `translateY(${vr.start}px)`,
                    display: 'flex',
                    alignItems: 'center',
                    fontSize: 12,
                    borderBottom: '1px solid #f1f5f9',
                    boxSizing: 'border-box',
                  }}
                >
                  {cells.map((cell) => (
                    <div
                      key={cell.id}
                      style={{
                        width: cell.column.getSize(),
                        flexShrink: 0,
                        padding: '0 6px',
                        boxSizing: 'border-box',
                        overflow: 'hidden',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      <table.FlexRender cell={cell} />
                    </div>
                  ))}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}

function Resize100cSubBench() {
  const perf = ensurePerf()
  const data = useMemo(() => generateWide100Data(10_000), [])
  const columns = useMemo(() => generateWide100Columns(), [])
  const scrollRef = useRef<HTMLDivElement | null>(null)

  const t0 = performance.now()
  const table = useTable(
    {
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
    },
    () => null,
  )
  perf.useTableMs = performance.now() - t0
  perf.renderCount++

  useEffect(() => {
    const onMouseMove = () => {
      ensurePerf().inputStart = performance.now()
    }
    const onMouseUp = () => {
      ensurePerf().inputStart = performance.now()
    }
    document.addEventListener('mousemove', onMouseMove, true)
    document.addEventListener('mouseup', onMouseUp, true)
    return () => {
      document.removeEventListener('mousemove', onMouseMove, true)
      document.removeEventListener('mouseup', onMouseUp, true)
    }
  }, [])

  const headerGroups = table.getHeaderGroups()
  const rows = table.getRowModel().rows

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: OVERSCAN,
  })
  const virtualRows = rowVirtualizer.getVirtualItems()

  useLayoutEffect(() => {
    markCommit()
  })

  window.__r60Inspect = () => {
    const hgs = table.getHeaderGroups()
    const firstDom = scrollRef.current?.querySelector<HTMLElement>(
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

  return (
    <div data-testid="r60-ready" style={{ fontFamily: 'sans-serif', padding: 8 }}>
      <div style={{ fontSize: 12, marginBottom: 6 }}>
        Mode: resize_100c_sub | Root Renders: {perf.renderCount}
      </div>
      <div
        ref={scrollRef}
        data-testid="r60-scroller"
        style={{
          height: VIEWPORT_HEIGHT,
          width: 1240,
          overflow: 'auto',
          border: '1px solid #cbd5e1',
          position: 'relative',
        }}
      >
        <div style={{ minWidth: 'max-content', position: 'relative' }}>
          <div
            style={{
              position: 'sticky',
              top: 0,
              zIndex: 2,
              background: '#f8fafc',
              borderBottom: '1px solid #cbd5e1',
            }}
          >
            {headerGroups.map((hg) => (
              <div
                key={hg.id}
                style={{ display: 'flex', height: 30, alignItems: 'center' }}
              >
                {hg.headers.map((header) => (
                  <table.Subscribe
                    key={header.id}
                    source={table.atoms.columnSizing}
                    selector={(cs) => {
                      perf.subSelectorCalls++
                      return header.subHeaders.length > 0
                        ? header.getSize()
                        : cs[header.column.id]
                    }}
                  >
                    {() => {
                      perf.subRenderCalls++
                      return (
                        <div
                          style={{
                            width: header.getSize(),
                            flexShrink: 0,
                            height: 30,
                            position: 'relative',
                            padding: '4px 6px',
                            fontSize: 12,
                            fontWeight: 600,
                            boxSizing: 'border-box',
                            borderRight: '1px solid #cbd5e1',
                            overflow: 'hidden',
                            whiteSpace: 'nowrap',
                            userSelect: 'none',
                          }}
                        >
                          <table.FlexRender header={header} />
                          {!header.isPlaceholder ? (
                            <div
                              data-testid={`resizer-${header.column.id}`}
                              onMouseDown={header.getResizeHandler()}
                              onTouchStart={header.getResizeHandler()}
                              style={{
                                position: 'absolute',
                                right: 0,
                                top: 0,
                                width: 8,
                                height: '100%',
                                cursor: 'col-resize',
                              }}
                            />
                          ) : null}
                        </div>
                      )
                    }}
                  </table.Subscribe>
                ))}
              </div>
            ))}
          </div>
          <div
            style={{
              height: rowVirtualizer.getTotalSize(),
              position: 'relative',
            }}
          >
            {virtualRows.map((vr) => {
              const row = rows[vr.index]!
              const cells = row.getVisibleCells()
              return (
                <div
                  key={row.id}
                  data-testid="r60-row"
                  data-row-id={row.id}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    height: ROW_HEIGHT,
                    transform: `translateY(${vr.start}px)`,
                    display: 'flex',
                    alignItems: 'center',
                    fontSize: 12,
                    borderBottom: '1px solid #f1f5f9',
                    boxSizing: 'border-box',
                  }}
                >
                  {cells.map((cell) => (
                    <table.Subscribe
                      key={cell.id}
                      source={table.atoms.columnSizing}
                      selector={(cs) => {
                        perf.subSelectorCalls++
                        return cs[cell.column.id]
                      }}
                    >
                      {() => {
                        perf.subRenderCalls++
                        return (
                          <div
                            style={{
                              width: cell.column.getSize(),
                              flexShrink: 0,
                              padding: '0 6px',
                              boxSizing: 'border-box',
                              overflow: 'hidden',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            <table.FlexRender cell={cell} />
                          </div>
                        )
                      }}
                    </table.Subscribe>
                  ))}
                </div>
              )
            })}
          </div>
        </div>
      </div>

      <table.Subscribe source={table.atoms.columnSizing}>
        {(cs) => <CommitMarker dep={cs} />}
      </table.Subscribe>
      <table.Subscribe source={table.atoms.columnResizing}>
        {(cr) => <CommitMarker dep={cr} />}
      </table.Subscribe>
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

const {
  tableContext: compTableContext,
  cellContext: compCellContext,
  headerContext: compHeaderContext,
  useTableContext: useCompTableContext,
  useCellContext: useCompCellContext,
  useHeaderContext: useCompHeaderContext,
} = createTableHookContexts<typeof composableFeatures, ComposableRow>()

const CompStatusBar = React.memo(function CompStatusBar() {
  ensurePerf().tableContextRenders++
  const t = useCompTableContext()
  return (
    <span data-testid="r60-comp-status">
      Sort: {JSON.stringify(t.atoms.sorting.get())}
    </span>
  )
})

const CompRowCount = React.memo(function CompRowCount() {
  ensurePerf().tableContextRenders++
  const t = useCompTableContext()
  return (
    <span data-testid="r60-comp-count">
      Rows: {t.getRowModel().rows.length}
    </span>
  )
})

function CompSortBadge() {
  const header = useCompHeaderContext()
  const sorted = header.column.getIsSorted()
  return <span>{sorted === 'asc' ? ' ▲' : sorted === 'desc' ? ' ▼' : ''}</span>
}

function CompFormattedCell() {
  const cell = useCompCellContext<number>()
  const v = cell.getValue()
  return <span>{typeof v === 'number' ? v.toFixed(1) : String(v ?? '')}</span>
}

const { useAppTable } = createTableHook({
  features: composableFeatures,
  tableContext: compTableContext,
  cellContext: compCellContext,
  headerContext: compHeaderContext,
  tableComponents: {
    StatusBar: CompStatusBar,
    RowCount: CompRowCount,
  },
  headerComponents: {
    SortBadge: CompSortBadge,
  },
  cellComponents: {
    FormattedCell: CompFormattedCell,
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
  const data = useMemo(() => generateComposableData(100_000), [])
  const columns = useMemo<
    Array<ColumnDef<typeof composableFeatures, ComposableRow, unknown>>
  >(() => {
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
  }, [])

  const scrollRef = useRef<HTMLDivElement | null>(null)

  const t0 = performance.now()
  // Deliberately inline options object (real-world caller pattern!)
  const table = useAppTable(
    { columns, data },
    (s) => ({ sorting: s.sorting }),
  )
  perf.useTableMs = performance.now() - t0
  perf.renderCount++

  useEffect(() => {
    const onClick = () => {
      ensurePerf().inputStart = performance.now()
    }
    const el = scrollRef.current
    const onScroll = () => {
      ensurePerf().inputStart = performance.now()
    }
    window.addEventListener('click', onClick, true)
    el?.addEventListener('scroll', onScroll, true)
    return () => {
      window.removeEventListener('click', onClick, true)
      el?.removeEventListener('scroll', onScroll, true)
    }
  }, [])

  const rows = table.getRowModel().rows
  const headerGroups = table.getHeaderGroups()

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: OVERSCAN,
  })
  const virtualRows = rowVirtualizer.getVirtualItems()

  useLayoutEffect(() => {
    markCommit()
  })

  window.__r60Inspect = () => {
    const domRows = scrollRef.current
      ? Array.from(
          scrollRef.current.querySelectorAll<HTMLElement>(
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
      renderCount: perf.renderCount,
      tableContextRenders: perf.tableContextRenders,
      sortState: table.atoms.sorting.get(),
    }
  }

  return (
    <table.AppTable>
      <div
        data-testid="r60-ready"
        style={{ fontFamily: 'sans-serif', padding: 8 }}
      >
        <div
          style={{
            display: 'flex',
            gap: 12,
            marginBottom: 6,
            fontSize: 12,
            alignItems: 'center',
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
          ref={scrollRef}
          data-testid="r60-scroller"
          style={{
            height: VIEWPORT_HEIGHT,
            overflow: 'auto',
            border: '1px solid #cbd5e1',
            position: 'relative',
          }}
        >
          <div style={{ width: 18 * 92 + 7 * 86, position: 'relative' }}>
            <div
              style={{
                position: 'sticky',
                top: 0,
                zIndex: 2,
                background: '#f8fafc',
                borderBottom: '1px solid #cbd5e1',
              }}
            >
              {headerGroups.map((hg) => (
                <div
                  key={hg.id}
                  style={{ display: 'flex', height: 30, alignItems: 'center' }}
                >
                  {hg.headers.map((header) => (
                    <table.AppHeader key={header.id} header={header}>
                      {(h) => (
                        <div
                          style={{
                            width: h.column.id.startsWith('m') ? 86 : 92,
                            flexShrink: 0,
                            padding: '0 6px',
                            fontSize: 12,
                            fontWeight: 600,
                            boxSizing: 'border-box',
                            borderRight: '1px solid #e2e8f0',
                            overflow: 'hidden',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          <h.FlexRender />
                          <h.SortBadge />
                        </div>
                      )}
                    </table.AppHeader>
                  ))}
                </div>
              ))}
            </div>

            <div
              style={{
                height: rowVirtualizer.getTotalSize(),
                position: 'relative',
              }}
            >
              {virtualRows.map((vr) => {
                const row = rows[vr.index]!
                const cells = row.getAllCells()
                return (
                  <div
                    key={row.id}
                    data-testid="r60-row"
                    data-row-id={row.id}
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      height: ROW_HEIGHT,
                      transform: `translateY(${vr.start}px)`,
                      display: 'flex',
                      alignItems: 'center',
                      fontSize: 12,
                      borderBottom: '1px solid #f1f5f9',
                      boxSizing: 'border-box',
                    }}
                  >
                    {cells.map((cell) => {
                      const isMetric = cell.column.id.startsWith('m')
                      return (
                        <table.AppCell key={cell.id} cell={cell}>
                          {(c) => (
                            <div
                              style={{
                                width: isMetric ? 86 : 92,
                                flexShrink: 0,
                                padding: '0 6px',
                                boxSizing: 'border-box',
                                overflow: 'hidden',
                                whiteSpace: 'nowrap',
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
                    })}
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      </div>
    </table.AppTable>
  )
}

// =============================================================================
// Scenario 5: live_ticks_sub (10,000 rows x 20 cols, 400 Subscribe islands)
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
      row[`c${c}`] =
        c === 0 ? Math.floor(rng() * 50_000) : `T${i}_${c}`
    }
    out[i] = row
  }
  return out
}

const LiveTicksMemoGrid = React.memo(function LiveTicksMemoGrid({
  table,
}: {
  table: ReactTable<typeof liveTicksFeatures, LiveTickRow, null>
}) {
  const perf = ensurePerf()
  perf.memoGridRenders++

  const headerGroups = table.getHeaderGroups()
  const visibleRows = table.getCoreRowModel().rows.slice(0, 20)

  return (
    <div style={{ border: '1px solid #cbd5e1', overflow: 'auto', maxHeight: 640 }}>
      {headerGroups.map((hg) => (
        <div
          key={hg.id}
          style={{
            display: 'flex',
            height: 30,
            alignItems: 'center',
            background: '#f8fafc',
            borderBottom: '1px solid #cbd5e1',
          }}
        >
          {hg.headers.map((header) => (
            <table.Subscribe
              key={header.id}
              selector={(s) => {
                perf.subSelectorCalls++
                const entry = s.sorting.find((x) => x.id === header.column.id)
                return entry ? (entry.desc ? 'desc' : 'asc') : ''
              }}
            >
              {(dir) => {
                perf.subRenderCalls++
                return (
                  <div
                    data-testid={
                      header.column.id === 'c0'
                        ? 'r60-sort-indicator-c0'
                        : undefined
                    }
                    style={{
                      width: 82,
                      flexShrink: 0,
                      padding: '0 6px',
                      fontSize: 12,
                      fontWeight: 600,
                      boxSizing: 'border-box',
                    }}
                  >
                    <table.FlexRender header={header} />
                    {dir === 'asc' ? ' ▲' : dir === 'desc' ? ' ▼' : ''}
                  </div>
                )
              }}
            </table.Subscribe>
          ))}
        </div>
      ))}

      {visibleRows.map((row) => {
        const cells = row.getAllCells()
        return (
          <div
            key={row.id}
            data-testid="r60-row"
            data-row-id={row.id}
            style={{
              display: 'flex',
              height: ROW_HEIGHT,
              alignItems: 'center',
              fontSize: 12,
              borderBottom: '1px solid #f1f5f9',
            }}
          >
            {/* 19 Subscribe cells per row x 20 rows = 380 + 20 headers = 400 subscribers */}
            {cells.slice(0, 19).map((cell, ci) => {
              if (ci === 0) {
                return (
                  <table.Subscribe
                    key={cell.id}
                    source={table.atoms.rowSelection}
                    selector={(sel) => {
                      perf.subSelectorCalls++
                      return Boolean(sel[row.id])
                    }}
                  >
                    {(selected) => {
                      perf.subRenderCalls++
                      return (
                        <div
                          data-testid={
                            row.id === '0' ? 'r60-sel-indicator-r0' : undefined
                          }
                          style={{
                            width: 82,
                            flexShrink: 0,
                            padding: '0 6px',
                            background: selected ? '#dbeafe' : 'transparent',
                            boxSizing: 'border-box',
                          }}
                        >
                          {selected ? '[*]' : ''}
                          <table.FlexRender cell={cell} />
                        </div>
                      )
                    }}
                  </table.Subscribe>
                )
              }
              if (ci <= 9) {
                return (
                  <table.Subscribe
                    key={cell.id}
                    source={table.atoms.columnSizing}
                    selector={(cs) => {
                      perf.subSelectorCalls++
                      return cs[cell.column.id]
                    }}
                  >
                    {() => {
                      perf.subRenderCalls++
                      return (
                        <div
                          style={{
                            width: cell.column.getSize(),
                            flexShrink: 0,
                            padding: '0 6px',
                            boxSizing: 'border-box',
                            overflow: 'hidden',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          <table.FlexRender cell={cell} />
                        </div>
                      )
                    }}
                  </table.Subscribe>
                )
              }
              return (
                <table.Subscribe
                  key={cell.id}
                  selector={(s) => {
                    perf.subSelectorCalls++
                    return s.sorting.length
                  }}
                >
                  {() => {
                    perf.subRenderCalls++
                    return (
                      <div
                        style={{
                          width: 82,
                          flexShrink: 0,
                          padding: '0 6px',
                          boxSizing: 'border-box',
                          overflow: 'hidden',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        <table.FlexRender cell={cell} />
                      </div>
                    )
                  }}
                </table.Subscribe>
              )
            })}
            <div style={{ width: 82, flexShrink: 0, padding: '0 6px' }}>
              <table.FlexRender cell={cells[19]!} />
            </div>
          </div>
        )
      })}
    </div>
  )
})

function LiveTicksSubBench({ controlled }: { controlled: boolean }) {
  const perf = ensurePerf()
  const data = useMemo(() => generateLiveTickData(10_000), [])
  const columns = useMemo<
    Array<ColumnDef<typeof liveTicksFeatures, LiveTickRow, unknown>>
  >(() => {
    const cols: Array<
      ColumnDef<typeof liveTicksFeatures, LiveTickRow, unknown>
    > = []
    for (let c = 0; c < 20; c++) {
      cols.push({
        id: `c${c}`,
        accessorKey: `c${c}`,
        header: `Col ${c}`,
        size: 82,
      })
    }
    return cols
  }, [])

  const [tick, setTick] = useState(0)
  const [sorting, setSorting] = useState<SortingState>([])
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({})

  const t0 = performance.now()
  const table = useTable(
    {
      features: liveTicksFeatures,
      columns,
      data,
      ...(controlled
        ? {
            state: { sorting, rowSelection },
            onSortingChange: setSorting,
            onRowSelectionChange: setRowSelection,
          }
        : {}),
    },
    () => null,
  )
  perf.useTableMs = performance.now() - t0
  perf.renderCount++

  useEffect(() => {
    const onClick = () => {
      ensurePerf().inputStart = performance.now()
    }
    window.addEventListener('click', onClick, true)
    return () => {
      window.removeEventListener('click', onClick, true)
    }
  }, [])

  useLayoutEffect(() => {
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
      tick,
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
    <div data-testid="r60-ready" style={{ fontFamily: 'sans-serif', padding: 8 }}>
      <div
        style={{
          display: 'flex',
          gap: 8,
          marginBottom: 6,
          fontSize: 12,
          alignItems: 'center',
        }}
      >
        <button
          type="button"
          data-testid="r60-tick"
          onClick={() => setTick((x) => x + 1)}
        >
          Tick ({tick})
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
        <span>Mode: {controlled ? 'controlled' : 'uncontrolled'}</span>
        <span>MemoGrid Renders: {perf.memoGridRenders}</span>
      </div>

      <LiveTicksMemoGrid table={table} />

      <table.Subscribe source={table.atoms.sorting}>
        {(s) => <CommitMarker dep={s} />}
      </table.Subscribe>
      <table.Subscribe source={table.atoms.rowSelection}>
        {(s) => <CommitMarker dep={s} />}
      </table.Subscribe>
    </div>
  )
}

export function React60fpsBench() {
  const { scenario, controlled } = useMemo(() => parseR60Params(), [])
  if (scenario === 'resize_100c_std') return <Resize100cStdBench />
  if (scenario === 'resize_100c_sub') return <Resize100cSubBench />
  if (scenario === 'composable_scroll') return <ComposableScrollBench />
  if (scenario === 'live_ticks_sub') {
    return <LiveTicksSubBench controlled={controlled} />
  }
  return <ScrollFlexBench />
}
