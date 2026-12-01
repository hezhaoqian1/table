import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  columnPinningFeature,
  columnResizingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  createCoreRowModel,
  tableFeatures,
  useTable,
} from '@tanstack/react-table'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { ColumnDef, ColumnResizeMode } from '@tanstack/react-table'

const N_GROUPS = 10
const COLS_PER_GROUP = 10
const N_COLS = N_GROUPS * COLS_PER_GROUP
const ROW_HEIGHT = 30

type WideRow = Record<string, string | number>

export interface Resize100cPerf {
  inputStart: number
  commitEnd: number
  paintEnd: number
  tableCoreMs: number
  subscriberMs: number
  renderCount: number
  paintSeq: number
  onPaintResolve: ((seq: number) => void) | null
}

declare global {
  interface Window {
    __resize100cPerf?: Resize100cPerf
    __resize100cInspect?: () => {
      totalSize: number
      startTotalSize: number
      centerTotalSize: number
      endTotalSize: number
      col2Size: number
      col3Start: number
      col50Start: number
      col99Start: number
      grp0Size: number
      grp1Start: number
      renderCount: number
      isResizing: string | false
    }
  }
}

const features = tableFeatures({
  columnPinningFeature,
  columnResizingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  coreRowModel: createCoreRowModel(),
})

function ensureResizePerf(): Resize100cPerf {
  if (!window.__resize100cPerf) {
    window.__resize100cPerf = {
      inputStart: 0,
      commitEnd: 0,
      paintEnd: 0,
      tableCoreMs: 0,
      subscriberMs: 0,
      renderCount: 0,
      paintSeq: 0,
      onPaintResolve: null,
    }
  }
  return window.__resize100cPerf
}

let resizePaintChannel: MessageChannel | null = null
function scheduleAfterPaint(cb: () => void) {
  requestAnimationFrame(() => {
    if (!resizePaintChannel) {
      resizePaintChannel = new MessageChannel()
    }
    const ch = resizePaintChannel
    ch.port1.onmessage = () => {
      ch.port1.onmessage = null
      cb()
    }
    ch.port2.postMessage(null)
  })
}

function generateWideData(rowCount: number): Array<WideRow> {
  const rows = new Array<WideRow>(rowCount)
  for (let r = 0; r < rowCount; r++) {
    const row: WideRow = { id: r }
    for (let c = 0; c < N_COLS; c++) {
      row[`c${c}`] = `R${r}·${c}`
    }
    rows[r] = row
  }
  return rows
}

function generateWideColumns(): Array<ColumnDef<typeof features, WideRow, any>> {
  const groups: Array<ColumnDef<typeof features, WideRow, any>> = []
  for (let g = 0; g < N_GROUPS; g++) {
    const subCols: Array<ColumnDef<typeof features, WideRow, any>> = []
    for (let c = 0; c < COLS_PER_GROUP; c++) {
      const idx = g * COLS_PER_GROUP + c
      subCols.push({
        id: `col_${idx}`,
        accessorKey: `c${idx}`,
        header: `Col ${idx}`,
        size: 110 + (idx % 4) * 10,
        minSize: 50,
        maxSize: 500,
      })
    }
    groups.push({
      id: `grp_${g}`,
      header: `Group ${g}`,
      columns: subCols,
    })
  }
  return groups
}

function Resize100cStandardTable({
  data,
  columns,
  resizeMode,
}: {
  data: Array<WideRow>
  columns: Array<ColumnDef<typeof features, WideRow, any>>
  resizeMode: ColumnResizeMode
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const perf = ensureResizePerf()

  const table = useTable(
    {
      features,
      data,
      columns,
      columnResizeMode: resizeMode,
      initialState: {
        columnPinning: {
          start: ['col_0', 'col_1'],
          end: ['col_98', 'col_99'],
        },
      },
    },
    (state) => ({
      columnSizing: state.columnSizing,
      columnResizing: state.columnResizing,
      columnPinning: state.columnPinning,
    }),
  )

  const tc0 = performance.now()
  const headerGroups = table.getHeaderGroups()
  const rows = table.getRowModel().rows
  const totalSize = table.getTotalSize()
  const startTotalSize = table.getStartTotalSize()
  const centerTotalSize = table.getCenterTotalSize()
  const endTotalSize = table.getEndTotalSize()

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 5,
  })
  const virtualRows = rowVirtualizer.getVirtualItems()

  // Measure all table-core layout/handler calls used during a 100-col frame
  const headerRenderData = headerGroups.map((hg) => ({
    id: hg.id,
    headers: hg.headers.map((h) => ({
      header: h,
      size: h.getSize(),
      start: h.getStart(),
      isResizing: h.column.getIsResizing(),
      onMouseDown: h.getResizeHandler(),
      onTouchStart: h.getResizeHandler(),
    })),
  }))

  const visibleRowRenderData = virtualRows.map((vr) => {
    const row = rows[vr.index]!
    const cells = row.getVisibleCells()
    const cellMetrics = new Array<{
      id: string
      left: number
      width: number
      text: string
    }>(cells.length)
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i]!
      cellMetrics[i] = {
        id: cell.id,
        left: cell.column.getStart(),
        width: cell.column.getSize(),
        text: String(cell.getValue() ?? ''),
      }
    }
    return {
      key: row.id,
      top: vr.start,
      cellMetrics,
    }
  })
  perf.tableCoreMs = performance.now() - tc0
  perf.renderCount += 1

  useLayoutEffect(() => {
    perf.commitEnd = performance.now()
    const seq = perf.paintSeq + 1
    scheduleAfterPaint(() => {
      perf.paintEnd = performance.now()
      perf.paintSeq = seq
      if (perf.onPaintResolve) {
        const resolve = perf.onPaintResolve
        perf.onPaintResolve = null
        resolve(seq)
      }
    })
  })

  useEffect(() => {
    window.__resize100cInspect = () => {
      const hgs = table.getHeaderGroups()
      const c2 = table.getColumn('col_2')!
      const c3 = table.getColumn('col_3')!
      const c50 = table.getColumn('col_50')!
      const c99 = table.getColumn('col_99')!
      return {
        totalSize: table.getTotalSize(),
        startTotalSize: table.getStartTotalSize(),
        centerTotalSize: table.getCenterTotalSize(),
        endTotalSize: table.getEndTotalSize(),
        col2Size: c2.getSize(),
        col3Start: c3.getStart(),
        col50Start: c50.getStart(),
        col99Start: c99.getStart(),
        grp0Size: hgs[0]!.headers[0]!.getSize(),
        grp1Start: hgs[0]!.headers[1]!.getStart(),
        renderCount: perf.renderCount,
        isResizing: table.atoms.columnResizing.get().isResizingColumn,
      }
    }
    return () => {
      delete window.__resize100cInspect
    }
  }, [table, perf])

  return (
    <div style={{ padding: 12, fontFamily: 'sans-serif', fontSize: 12 }}>
      <div
        data-testid="resize100c-status"
        style={{ marginBottom: 8, display: 'flex', gap: 16 }}
      >
        <span>Mode: standard-{resizeMode}</span>
        <span>Cols: {N_COLS}</span>
        <span>Total: {Math.round(totalSize)}px</span>
        <span>
          S/C/E: {Math.round(startTotalSize)}/{Math.round(centerTotalSize)}/
          {Math.round(endTotalSize)}
        </span>
      </div>
      <div
        ref={scrollRef}
        data-testid="resize100c-scroller"
        style={{
          height: 600,
          width: 1360,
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
            {headerRenderData.map((hg) => (
              <div
                key={hg.id}
                style={{ position: 'relative', height: 32, width: totalSize }}
              >
                {hg.headers.map((item) => (
                  <div
                    key={item.header.id}
                    data-testid={
                      item.header.isPlaceholder
                        ? undefined
                        : `hdr-${item.header.column.id}`
                    }
                    style={{
                      position: 'absolute',
                      left: item.start,
                      width: item.size,
                      height: 32,
                      boxSizing: 'border-box',
                      borderRight: '1px solid #cbd5e1',
                      padding: '6px 8px',
                      overflow: 'hidden',
                      whiteSpace: 'nowrap',
                      userSelect: 'none',
                    }}
                  >
                    {String(item.header.column.columnDef.header ?? item.header.id)}
                    <div
                      data-testid={
                        item.header.isPlaceholder
                          ? undefined
                          : `resizer-${item.header.column.id}`
                      }
                      onMouseDown={item.onMouseDown}
                      onTouchStart={item.onTouchStart}
                      style={{
                        position: 'absolute',
                        right: 0,
                        top: 0,
                        width: 8,
                        height: '100%',
                        cursor: 'col-resize',
                        background: item.isResizing ? '#2563eb' : 'transparent',
                        transform:
                          resizeMode === 'onEnd' && item.isResizing
                            ? `translateX(${table.state.columnResizing.deltaOffset ?? 0}px)`
                            : undefined,
                      }}
                    />
                  </div>
                ))}
              </div>
            ))}
          </div>
          <div
            style={{
              position: 'relative',
              height: rowVirtualizer.getTotalSize(),
              width: totalSize,
            }}
          >
            {visibleRowRenderData.map((vr) => (
              <div
                key={vr.key}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  transform: `translateY(${vr.top}px)`,
                  height: ROW_HEIGHT,
                  width: totalSize,
                  borderBottom: '1px solid #f1f5f9',
                }}
              >
                {vr.cellMetrics.map((cm) => (
                  <div
                    key={cm.id}
                    style={{
                      position: 'absolute',
                      left: cm.left,
                      width: cm.width,
                      height: ROW_HEIGHT,
                      boxSizing: 'border-box',
                      borderRight: '1px solid #f1f5f9',
                      padding: '6px 8px',
                      overflow: 'hidden',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {cm.text}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

function Resize100cCssVarsTable({
  data,
  columns,
}: {
  data: Array<WideRow>
  columns: Array<ColumnDef<typeof features, WideRow, any>>
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const perf = ensureResizePerf()

  // Zero React re-renders during drag!
  const table = useTable(
    {
      features,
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
    () => ({}),
  )

  perf.renderCount += 1

  const headerGroups = table.getHeaderGroups()
  const rows = table.getRowModel().rows

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 5,
  })
  const virtualRows = rowVirtualizer.getVirtualItems()

  useLayoutEffect(() => {
    const prevSizes = new Map<string, number>()
    const writeVars = (isInit: boolean) => {
      const el = containerRef.current
      if (!el) return
      const t0 = performance.now()
      const flatHeaders = table.getFlatHeaders()
      for (let i = 0; i < flatHeaders.length; i++) {
        const h = flatHeaders[i]!
        const hs = h.getSize()
        const hKey = `h:${h.id}`
        if (isInit || prevSizes.get(hKey) !== hs) {
          prevSizes.set(hKey, hs)
          el.style.setProperty(`--hdr-${h.id}-w`, `${hs}px`)
        }
        const cs = h.column.getSize()
        const cKey = `c:${h.column.id}`
        if (isInit || prevSizes.get(cKey) !== cs) {
          prevSizes.set(cKey, cs)
          el.style.setProperty(`--col-${h.column.id}-w`, `${cs}px`)
        }
      }
      el.style.width = `${table.getTotalSize()}px`
      const dt = performance.now() - t0
      perf.tableCoreMs = dt
      perf.subscriberMs = dt
      perf.commitEnd = performance.now()
      const seq = perf.paintSeq + 1
      scheduleAfterPaint(() => {
        perf.paintEnd = performance.now()
        perf.paintSeq = seq
        if (perf.onPaintResolve) {
          const resolve = perf.onPaintResolve
          perf.onPaintResolve = null
          resolve(seq)
        }
      })
    }
    writeVars(true)
    const { unsubscribe } = table.atoms.columnSizing.subscribe(() =>
      writeVars(false),
    )
    return () => unsubscribe()
  }, [table, perf])

  useEffect(() => {
    window.__resize100cInspect = () => {
      const hgs = table.getHeaderGroups()
      const c2 = table.getColumn('col_2')!
      const c3 = table.getColumn('col_3')!
      const c50 = table.getColumn('col_50')!
      const c99 = table.getColumn('col_99')!
      return {
        totalSize: table.getTotalSize(),
        startTotalSize: table.getStartTotalSize(),
        centerTotalSize: table.getCenterTotalSize(),
        endTotalSize: table.getEndTotalSize(),
        col2Size: c2.getSize(),
        col3Start: c3.getStart(),
        col50Start: c50.getStart(),
        col99Start: c99.getStart(),
        grp0Size: hgs[0]!.headers[0]!.getSize(),
        grp1Start: hgs[0]!.headers[1]!.getStart(),
        renderCount: perf.renderCount,
        isResizing: table.atoms.columnResizing.get().isResizingColumn,
      }
    }
    return () => {
      delete window.__resize100cInspect
    }
  }, [table, perf])

  return (
    <div style={{ padding: 12, fontFamily: 'sans-serif', fontSize: 12 }}>
      <div data-testid="resize100c-status" style={{ marginBottom: 8 }}>
        Mode: cssvars-onChange | Cols: {N_COLS}
      </div>
      <div
        ref={scrollRef}
        data-testid="resize100c-scroller"
        style={{
          height: 600,
          width: 1360,
          overflow: 'auto',
          border: '1px solid #cbd5e1',
          position: 'relative',
        }}
      >
        <div ref={containerRef} style={{ position: 'relative' }}>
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
                style={{ display: 'flex', height: 32, width: '100%' }}
              >
                {hg.headers.map((h) => (
                  <div
                    key={h.id}
                    data-testid={
                      h.isPlaceholder ? undefined : `hdr-${h.column.id}`
                    }
                    style={{
                      position: 'relative',
                      flexShrink: 0,
                      width: `var(--hdr-${h.id}-w)`,
                      height: 32,
                      boxSizing: 'border-box',
                      borderRight: '1px solid #cbd5e1',
                      padding: '6px 8px',
                      overflow: 'hidden',
                      whiteSpace: 'nowrap',
                      userSelect: 'none',
                    }}
                  >
                    {String(h.column.columnDef.header ?? h.id)}
                    <div
                      data-testid={
                        h.isPlaceholder ? undefined : `resizer-${h.column.id}`
                      }
                      onMouseDown={h.getResizeHandler()}
                      onTouchStart={h.getResizeHandler()}
                      style={{
                        position: 'absolute',
                        right: 0,
                        top: 0,
                        width: 8,
                        height: '100%',
                        cursor: 'col-resize',
                      }}
                    />
                  </div>
                ))}
              </div>
            ))}
          </div>
          <div
            style={{
              position: 'relative',
              height: rowVirtualizer.getTotalSize(),
              width: '100%',
            }}
          >
            {virtualRows.map((vr) => {
              const row = rows[vr.index]!
              return (
                <div
                  key={row.id}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    transform: `translateY(${vr.start}px)`,
                    display: 'flex',
                    height: ROW_HEIGHT,
                    width: '100%',
                    borderBottom: '1px solid #f1f5f9',
                  }}
                >
                  {row.getVisibleCells().map((cell) => (
                    <div
                      key={cell.id}
                      style={{
                        flexShrink: 0,
                        width: `var(--col-${cell.column.id}-w)`,
                        height: ROW_HEIGHT,
                        boxSizing: 'border-box',
                        borderRight: '1px solid #f1f5f9',
                        padding: '6px 8px',
                        overflow: 'hidden',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {String(cell.getValue() ?? '')}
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

function Resize100cVirtColsTable({
  data,
  columns,
}: {
  data: Array<WideRow>
  columns: Array<ColumnDef<typeof features, WideRow, any>>
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const perf = ensureResizePerf()

  const table = useTable(
    {
      features,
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
    (state) => ({
      columnSizing: state.columnSizing,
      columnPinning: state.columnPinning,
    }),
  )

  const tc0 = performance.now()
  const headerGroups = table.getHeaderGroups()
  const leafHeaders = headerGroups[headerGroups.length - 1]!.headers
  const rows = table.getRowModel().rows
  const totalSize = table.getTotalSize()
  const startTotalSize = table.getStartTotalSize()
  const centerTotalSize = table.getCenterTotalSize()
  const endTotalSize = table.getEndTotalSize()

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 5,
  })
  const colVirtualizer = useVirtualizer({
    horizontal: true,
    count: leafHeaders.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => leafHeaders[index]!.getSize(),
    overscan: 3,
  })
  // Keep column virtualizer in sync with resized column widths
  const virtualCols = colVirtualizer.getVirtualItems()
  const virtualRows = rowVirtualizer.getVirtualItems()

  const visibleHeaders = virtualCols.map((vc) => {
    const h = leafHeaders[vc.index]!
    return {
      header: h,
      index: vc.index,
      size: h.getSize(),
      start: h.getStart(),
      onMouseDown: h.getResizeHandler(),
      onTouchStart: h.getResizeHandler(),
    }
  })

  const visibleRowRenderData = virtualRows.map((vr) => {
    const row = rows[vr.index]!
    const cells = row.getVisibleCells()
    const cellMetrics = new Array<{
      id: string
      left: number
      width: number
      text: string
    }>(virtualCols.length)
    for (let i = 0; i < virtualCols.length; i++) {
      const cell = cells[virtualCols[i]!.index]!
      cellMetrics[i] = {
        id: cell.id,
        left: cell.column.getStart(),
        width: cell.column.getSize(),
        text: String(cell.getValue() ?? ''),
      }
    }
    return {
      key: row.id,
      top: vr.start,
      cellMetrics,
    }
  })
  perf.tableCoreMs = performance.now() - tc0
  perf.renderCount += 1

  useLayoutEffect(() => {
    perf.commitEnd = performance.now()
    const seq = perf.paintSeq + 1
    scheduleAfterPaint(() => {
      perf.paintEnd = performance.now()
      perf.paintSeq = seq
      if (perf.onPaintResolve) {
        const resolve = perf.onPaintResolve
        perf.onPaintResolve = null
        resolve(seq)
      }
    })
  })

  useEffect(() => {
    window.__resize100cInspect = () => {
      const hgs = table.getHeaderGroups()
      const c2 = table.getColumn('col_2')!
      const c3 = table.getColumn('col_3')!
      const c50 = table.getColumn('col_50')!
      const c99 = table.getColumn('col_99')!
      return {
        totalSize: table.getTotalSize(),
        startTotalSize: table.getStartTotalSize(),
        centerTotalSize: table.getCenterTotalSize(),
        endTotalSize: table.getEndTotalSize(),
        col2Size: c2.getSize(),
        col3Start: c3.getStart(),
        col50Start: c50.getStart(),
        col99Start: c99.getStart(),
        grp0Size: hgs[0]!.headers[0]!.getSize(),
        grp1Start: hgs[0]!.headers[1]!.getStart(),
        renderCount: perf.renderCount,
        isResizing: table.atoms.columnResizing.get().isResizingColumn,
      }
    }
    return () => {
      delete window.__resize100cInspect
    }
  }, [table, perf])

  return (
    <div style={{ padding: 12, fontFamily: 'sans-serif', fontSize: 12 }}>
      <div
        data-testid="resize100c-status"
        style={{ marginBottom: 8, display: 'flex', gap: 16 }}
      >
        <span>Mode: virtcols-onChange</span>
        <span>
          Cols: {N_COLS} (mounted: {virtualCols.length})
        </span>
        <span>Total: {Math.round(totalSize)}px</span>
        <span>
          S/C/E: {Math.round(startTotalSize)}/{Math.round(centerTotalSize)}/
          {Math.round(endTotalSize)}
        </span>
      </div>
      <div
        ref={scrollRef}
        data-testid="resize100c-scroller"
        style={{
          height: 600,
          width: 1360,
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
              height: 32,
              width: totalSize,
            }}
          >
            {visibleHeaders.map((item) => (
              <div
                key={item.header.id}
                data-testid={`hdr-${item.header.column.id}`}
                style={{
                  position: 'absolute',
                  left: item.start,
                  width: item.size,
                  height: 32,
                  boxSizing: 'border-box',
                  borderRight: '1px solid #cbd5e1',
                  padding: '6px 8px',
                  overflow: 'hidden',
                  whiteSpace: 'nowrap',
                  userSelect: 'none',
                }}
              >
                {String(item.header.column.columnDef.header ?? item.header.id)}
                <div
                  data-testid={`resizer-${item.header.column.id}`}
                  onMouseDown={item.onMouseDown}
                  onTouchStart={item.onTouchStart}
                  style={{
                    position: 'absolute',
                    right: 0,
                    top: 0,
                    width: 8,
                    height: '100%',
                    cursor: 'col-resize',
                  }}
                />
              </div>
            ))}
          </div>
          <div
            style={{
              position: 'relative',
              height: rowVirtualizer.getTotalSize(),
              width: totalSize,
            }}
          >
            {visibleRowRenderData.map((vr) => (
              <div
                key={vr.key}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  transform: `translateY(${vr.top}px)`,
                  height: ROW_HEIGHT,
                  width: totalSize,
                  borderBottom: '1px solid #f1f5f9',
                }}
              >
                {vr.cellMetrics.map((cm) => (
                  <div
                    key={cm.id}
                    style={{
                      position: 'absolute',
                      left: cm.left,
                      width: cm.width,
                      height: ROW_HEIGHT,
                      boxSizing: 'border-box',
                      borderRight: '1px solid #f1f5f9',
                      padding: '6px 8px',
                      overflow: 'hidden',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {cm.text}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

export function Resize100cBench({ rowCount }: { rowCount: number }) {
  const params = useMemo(() => new URLSearchParams(window.location.search), [])
  const variant = params.get('variant') ?? 'standard'
  const effectiveRows = rowCount > 50_000 ? 10_000 : rowCount
  const data = useMemo(() => generateWideData(effectiveRows), [effectiveRows])
  const columns = useMemo(() => generateWideColumns(), [])

  // Capture-phase mousemove timestamp for exact input-to-paint measurement
  useEffect(() => {
    const perf = ensureResizePerf()
    const onMove = () => {
      perf.inputStart = performance.now()
    }
    document.addEventListener('mousemove', onMove, true)
    return () => document.removeEventListener('mousemove', onMove, true)
  }, [])

  if (variant === 'cssvars') {
    return <Resize100cCssVarsTable data={data} columns={columns} />
  }
  if (variant === 'virtcols') {
    return <Resize100cVirtColsTable data={data} columns={columns} />
  }
  return (
    <Resize100cStandardTable
      data={data}
      columns={columns}
      resizeMode={variant === 'onend' ? 'onEnd' : 'onChange'}
    />
  )
}
