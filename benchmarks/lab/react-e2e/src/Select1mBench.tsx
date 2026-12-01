import React, { useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  createCoreRowModel,
  rowSelectionFeature,
  tableFeatures,
  useTable,
} from '@tanstack/react-table'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { ColumnDef, Row } from '@tanstack/react-table'

interface SelectRowData {
  uid: string
  idx: number
  region: string
  dept: string
  val: number
}

const ROW_HEIGHT = 30
const REGIONS = ['NA', 'EU', 'APAC', 'LATAM', 'MEA']
const DEPTS = ['Eng', 'Sales', 'Ops', 'Fin', 'HR', 'Legal', 'Mkt', 'Prod']

const features = tableFeatures({
  rowSelectionFeature,
  coreRowModel: createCoreRowModel(),
})

export interface Select1mPerf {
  inputStart: number
  commitEnd: number
  paintEnd: number
  tableRenderCount: number
  rowRenderCount: number
  paintSeq: number
  onPaintResolve: ((seq: number) => void) | null
}

declare global {
  interface Window {
    __select1mPerf?: Select1mPerf
    __select1mInspect?: () => {
      selectedCount: number
      isAll: boolean
      isSome: boolean
      tableRenderCount: number
      rowRenderCount: number
      lazyById: boolean
      lazyFlatRows: boolean
      row10Selected: boolean
      row50Selected: boolean
      row200Selected: boolean
    }
    __select1mScrollTo?: (index: number) => void
  }
}

function ensurePerf(): Select1mPerf {
  if (!window.__select1mPerf) {
    window.__select1mPerf = {
      inputStart: 0,
      commitEnd: 0,
      paintEnd: 0,
      tableRenderCount: 0,
      rowRenderCount: 0,
      paintSeq: 0,
      onPaintResolve: null,
    }
  }
  return window.__select1mPerf
}

let paintChannel: MessageChannel | null = null
function getPaintChannel(): MessageChannel {
  if (!paintChannel) {
    paintChannel = new MessageChannel()
    paintChannel.port1.onmessage = (event: MessageEvent<number>) => {
      const perf = ensurePerf()
      perf.paintEnd = performance.now()
      perf.paintSeq = event.data
      const resolve = perf.onPaintResolve
      if (resolve) {
        perf.onPaintResolve = null
        resolve(event.data)
      }
    }
  }
  return paintChannel
}

interface MemoRowProps {
  row: Row<typeof features, SelectRowData>
  isSelected: boolean
  onToggle: (e: unknown) => void
  top: number
  rowRenderRef: React.MutableRefObject<number>
}

const MemoSelectRow = React.memo(function MemoSelectRow({
  row,
  isSelected,
  onToggle,
  top,
  rowRenderRef,
}: MemoRowProps) {
  rowRenderRef.current++
  const d = row.original
  return (
    <div
      data-testid={`row-${row.index}`}
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        width: '100%',
        height: ROW_HEIGHT,
        transform: `translateY(${top}px)`,
        display: 'flex',
        alignItems: 'center',
        borderBottom: '1px solid #eee',
        background: isSelected ? '#e8f0fe' : '#fff',
        fontSize: 12,
        padding: '0 8px',
        boxSizing: 'border-box',
      }}
    >
      <div style={{ width: 40 }}>
        <input
          type="checkbox"
          data-testid={`row-chk-${row.index}`}
          checked={isSelected}
          onChange={(e) => {
            ensurePerf().inputStart = performance.now()
            onToggle(e)
          }}
        />
      </div>
      <div style={{ width: 110 }}>{d.uid}</div>
      <div style={{ width: 90 }}>{d.region}</div>
      <div style={{ width: 90 }}>{d.dept}</div>
      <div style={{ width: 80 }}>{d.val}</div>
    </div>
  )
})

function generateData(count: number): Array<SelectRowData> {
  const out = new Array<SelectRowData>(count)
  for (let i = 0; i < count; i++) {
    out[i] = {
      uid: `R-${i}`,
      idx: i,
      region: REGIONS[i % REGIONS.length]!,
      dept: DEPTS[((i / 5) | 0) % DEPTS.length]!,
      val: (i % 1000) + 1,
    }
  }
  return out
}

export function Select1mBench({
  rowCount,
  customId,
}: {
  rowCount: number
  customId: boolean
}) {
  const [data] = useState(() => generateData(rowCount))
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const tableRenderRef = useRef(0)
  const rowRenderRef = useRef(0)
  const seqRef = useRef(0)

  const columns = useMemo<
    Array<ColumnDef<typeof features, SelectRowData, unknown>>
  >(
    () => [
      { id: 'uid', accessorKey: 'uid' },
      { id: 'region', accessorKey: 'region' },
      { id: 'dept', accessorKey: 'dept' },
      { id: 'val', accessorKey: 'val' },
    ],
    [],
  )

  const table = useTable(
    {
      features,
      data,
      columns,
      ...(customId ? { getRowId: (r) => r.uid } : {}),
    },
    (s) => ({
      rowSelection: s.rowSelection,
    }),
  )

  tableRenderRef.current++

  const core = table.getCoreRowModel()
  const rows = core.rows
  const isAll = table.getIsAllRowsSelected()
  const isSome = table.getIsSomeRowsSelected()
  const selectedCount = table.getSelectedRowModel().rows.length
  const toggleAllHandler = table.getToggleAllRowsSelectedHandler()

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 4,
  })

  const virtualRows = rowVirtualizer.getVirtualItems()

  useLayoutEffect(() => {
    const perf = ensurePerf()
    perf.commitEnd = performance.now()
    perf.tableRenderCount = tableRenderRef.current
    perf.rowRenderCount = rowRenderRef.current
    const seq = ++seqRef.current
    requestAnimationFrame(() => {
      getPaintChannel().port2.postMessage(seq)
    })
  })

  window.__select1mInspect = () => ({
    selectedCount,
    isAll,
    isSome,
    tableRenderCount: tableRenderRef.current,
    rowRenderCount: rowRenderRef.current,
    lazyById:
      typeof Object.getOwnPropertyDescriptor(core, 'rowsById')?.get ===
      'function',
    lazyFlatRows:
      typeof Object.getOwnPropertyDescriptor(core, 'flatRows')?.get ===
      'function',
    row10Selected: rows[10]?.getIsSelected() ?? false,
    row50Selected: rows[50]?.getIsSelected() ?? false,
    row200Selected: rows[200]?.getIsSelected() ?? false,
  })

  window.__select1mScrollTo = (index: number) => {
    rowVirtualizer.scrollToIndex(index, { align: 'start' })
  }

  return (
    <div style={{ fontFamily: 'sans-serif', padding: 12 }}>
      <div
        style={{
          display: 'flex',
          gap: 12,
          alignItems: 'center',
          marginBottom: 8,
        }}
      >
        <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input
            type="checkbox"
            data-testid="select-all-chk"
            checked={isAll}
            ref={(el) => {
              if (el) el.indeterminate = isSome && !isAll
            }}
            onChange={(e) => {
              ensurePerf().inputStart = performance.now()
              toggleAllHandler(e)
            }}
          />
          Select All ({rows.length.toLocaleString('en-US')})
        </label>
        <button
          type="button"
          data-testid="clear-all-btn"
          onClick={() => {
            ensurePerf().inputStart = performance.now()
            table.toggleAllRowsSelected(false)
          }}
        >
          Clear All
        </button>
        <button
          type="button"
          data-testid="select-all-btn"
          onClick={() => {
            ensurePerf().inputStart = performance.now()
            table.toggleAllRowsSelected(true)
          }}
        >
          Force Select All
        </button>
        <span data-testid="selected-count">Selected: {selectedCount}</span>
        <span data-testid="render-stats">
          renders={tableRenderRef.current} rowRenders={rowRenderRef.current}
        </span>
      </div>

      <div
        ref={scrollRef}
        data-testid="select1m-scroller"
        style={{
          height: 600,
          overflow: 'auto',
          border: '1px solid #ccc',
          position: 'relative',
        }}
      >
        <div
          style={{
            height: rowVirtualizer.getTotalSize(),
            width: '100%',
            position: 'relative',
          }}
        >
          {virtualRows.map((vr) => {
            const row = rows[vr.index]!
            return (
              <MemoSelectRow
                key={row.id}
                row={row}
                isSelected={row.getIsSelected()}
                onToggle={row.getToggleSelectedHandler()}
                top={vr.start}
                rowRenderRef={rowRenderRef}
              />
            )
          })}
        </div>
      </div>
    </div>
  )
}
