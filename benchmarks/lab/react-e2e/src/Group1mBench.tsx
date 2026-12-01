import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  aggregationFns,
  columnFilteringFeature,
  columnGroupingFeature,
  createCoreRowModel,
  createExpandedRowModel,
  createFilteredRowModel,
  createGroupedRowModel,
  createSortedRowModel,
  filterFns,
  rowAggregationFeature,
  rowExpandingFeature,
  rowSortingFeature,
  sortFns,
  tableFeatures,
  useTable,
} from '@tanstack/react-table'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { ColumnDef, Row } from '@tanstack/react-table'

interface GroupRowData {
  id: number
  region: string
  dept: string
  status: string
  team: string
  highG: string
  age: number
  salary: number
  score: number
  rating: number
  createdAt: Date
}

const ROW_HEIGHT = 28
const REGIONS = ['NA', 'EU', 'APAC', 'LATAM', 'MEA']
const DEPTS = [
  'Eng',
  'Sales',
  'Ops',
  'Fin',
  'HR',
  'Legal',
  'Mkt',
  'Prod',
  'Sec',
  'Data',
]
const STATUSES = ['Active', 'Onboarding', 'Leave', 'Contract']

const features = tableFeatures({
  columnGroupingFeature,
  rowAggregationFeature,
  rowSortingFeature,
  rowExpandingFeature,
  columnFilteringFeature,
  coreRowModel: createCoreRowModel(),
  filteredRowModel: createFilteredRowModel(),
  groupedRowModel: createGroupedRowModel(),
  sortedRowModel: createSortedRowModel(),
  expandedRowModel: createExpandedRowModel(),
  filterFns,
  sortFns,
  aggregationFns,
})

export interface Group1mPerf {
  mountStart: number
  mountCommitEnd: number
  mountPaintEnd: number
  inputStart: number
  commitEnd: number
  paintEnd: number
  paintSeq: number
  tableRenderCount: number
}

export interface Group1mInspect {
  visibleRows: number
  firstRowId: string
  firstRowSalary: unknown
  firstRowTeam: unknown
  firstRowScore: unknown
  footerSalary: unknown
  sampleRowIds: Array<string>
  lazyCoreFlatRows: boolean
  lazyGroupedFlatRows: boolean
  lazySortedFlatRows: boolean
  lazyDeepestSubRows: boolean
}

declare global {
  interface Window {
    __group1mPerf?: Group1mPerf
    __group1mInspect?: () => Group1mInspect
  }
}

function ensurePerf(): Group1mPerf {
  if (!window.__group1mPerf) {
    window.__group1mPerf = {
      mountStart: performance.now(),
      mountCommitEnd: 0,
      mountPaintEnd: 0,
      inputStart: 0,
      commitEnd: 0,
      paintEnd: 0,
      paintSeq: 0,
      tableRenderCount: 0,
    }
  }
  return window.__group1mPerf
}

let paintChannel: MessageChannel | null = null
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

function generateData(count: number, offset = 0): Array<GroupRowData> {
  const out = new Array<GroupRowData>(count)
  const baseMs = Date.UTC(2020, 0, 1)
  for (let i = 0; i < count; i++) {
    out[i] = {
      id: i,
      region: REGIONS[i % 5]!,
      dept: DEPTS[((i / 5) | 0) % 10]!,
      status: STATUSES[((i / 50) | 0) % 4]!,
      team: 'T' + (((i / 200) | 0) % 50),
      highG: 'G-' + (i % 200_000),
      age: 20 + ((i + offset) % 45),
      salary: 50000 + (((i + offset) * 37) % 150000),
      score: ((i + offset) * 13) % 1000,
      rating: ((i + offset) % 50) / 10,
      createdAt: new Date(baseMs + ((i + offset) % 2000) * 86400_000),
    }
  }
  return out
}

function formatCellValue(value: unknown): string {
  if (value == null) return ''
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10)
  }
  if (Array.isArray(value)) {
    return value.length >= 2
      ? `${String(value[0])}..${String(value[1])}`
      : String(value)
  }
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return 'NaN'
    return Number.isInteger(value)
      ? value.toLocaleString('en-US')
      : value.toFixed(2)
  }
  return String(value)
}

export function Group1mBench({ rowCount }: { rowCount: number }) {
  ensurePerf()
  const [data, setData] = useState<Array<GroupRowData>>(() =>
    generateData(rowCount, 0),
  )
  const [rerenderTick, setRerenderTick] = useState(0)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const tableRenderRef = useRef(0)
  const seqRef = useRef(0)

  // Capture-phase click listener stamps inputStart before React / TanStack work begins
  useEffect(() => {
    const onClick = () => {
      ensurePerf().inputStart = performance.now()
    }
    window.addEventListener('click', onClick, true)
    return () => {
      window.removeEventListener('click', onClick, true)
    }
  }, [])

  // Deliberately inline columns array (realistic React pattern)
  const columns: Array<ColumnDef<typeof features, GroupRowData, unknown>> = [
    { id: 'region', accessorKey: 'region' },
    { id: 'dept', accessorKey: 'dept' },
    { id: 'status', accessorKey: 'status' },
    { id: 'team', accessorKey: 'team', aggregationFn: 'uniqueCount' },
    { id: 'highG', accessorKey: 'highG' },
    { id: 'age', accessorKey: 'age', aggregationFn: 'mean' },
    { id: 'salary', accessorKey: 'salary', aggregationFn: 'sum' },
    { id: 'score', accessorKey: 'score', aggregationFn: 'extent' },
    { id: 'rating', accessorKey: 'rating', aggregationFn: 'max' },
    { id: 'createdAt', accessorKey: 'createdAt', aggregationFn: 'min' },
    { id: 'cnt', accessorKey: 'id', aggregationFn: 'count' },
  ]

  const table = useTable(
    {
      features,
      data,
      columns,
    },
    (s) => ({
      grouping: s.grouping,
      sorting: s.sorting,
      expanded: s.expanded,
      columnFilters: s.columnFilters,
    }),
  )

  tableRenderRef.current++

  const core = table.getCoreRowModel()
  const grouped = table.getGroupedRowModel()
  const sorted = table.getSortedRowModel()
  const rowModel = table.getRowModel()
  const rows = rowModel.rows

  const footerSalary = table.getColumn('salary')?.getAggregationValue()
  const footerAge = table.getColumn('age')?.getAggregationValue()

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 3,
  })
  const virtualRows = rowVirtualizer.getVirtualItems()

  useLayoutEffect(() => {
    const perf = ensurePerf()
    const now = performance.now()
    perf.commitEnd = now
    const seq = ++seqRef.current
    if (seq === 1 && perf.mountCommitEnd === 0) {
      perf.mountCommitEnd = now
    }
    perf.tableRenderCount = tableRenderRef.current
    requestAnimationFrame(() => {
      getPaintChannel().port2.postMessage(seq)
    })
  })

  window.__group1mInspect = () => {
    const groupingDepth = table.state.grouping.length
    let lazyDeepestSubRows = false
    if (groupingDepth > 0 && sorted.rows.length > 0) {
      let node: Row<typeof features, GroupRowData> | undefined =
        sorted.rows[sorted.rows.length - 1]
      for (let d = 1; d < groupingDepth && node; d++) {
        const children = node.subRows
        node = children[children.length - 1]
      }
      if (node) {
        lazyDeepestSubRows = !Object.hasOwn(node, 'subRows')
      }
    }
    const firstRow = rows[0]
    return {
      visibleRows: rows.length,
      firstRowId: firstRow?.id ?? '',
      firstRowSalary: firstRow?.getValue('salary'),
      firstRowTeam: firstRow?.getValue('team'),
      firstRowScore: firstRow?.getValue('score'),
      footerSalary: table.getColumn('salary')?.getAggregationValue(),
      sampleRowIds: rows.slice(0, 8).map((r) => r.id),
      lazyCoreFlatRows:
        typeof Object.getOwnPropertyDescriptor(core, 'flatRows')?.get ===
        'function',
      lazyGroupedFlatRows:
        grouped !== core
          ? typeof Object.getOwnPropertyDescriptor(grouped, 'flatRows')?.get ===
            'function'
          : true,
      lazySortedFlatRows:
        sorted !== grouped
          ? typeof Object.getOwnPropertyDescriptor(sorted, 'flatRows')?.get ===
            'function'
          : true,
      lazyDeepestSubRows,
    }
  }

  return (
    <div style={{ fontFamily: 'sans-serif', padding: 12 }}>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 8,
          alignItems: 'center',
          marginBottom: 8,
        }}
      >
        <button
          type="button"
          data-testid="group-3lvl-btn"
          onClick={() => {
            table.setGrouping(['region', 'dept', 'status'])
            if (scrollRef.current) scrollRef.current.scrollTop = 0
          }}
        >
          Group 3-Level (region &gt; dept &gt; status)
        </button>
        <button
          type="button"
          data-testid="expand-top1-btn"
          onClick={() => {
            const top = rows[0]
            if (top) {
              table.setExpanded({ [top.id]: true })
            }
          }}
        >
          Expand Top 1
        </button>
        <button
          type="button"
          data-testid="sort-salary-desc-btn"
          onClick={() => {
            table.setSorting([{ id: 'salary', desc: true }])
          }}
        >
          Sort Salary Desc
        </button>
        <button
          type="button"
          data-testid="rerender-inline-btn"
          onClick={() => {
            setRerenderTick((x) => x + 1)
          }}
        >
          Re-render Inline Cols ({rerenderTick})
        </button>
        <button
          type="button"
          data-testid="expand-deepest1-btn"
          onClick={() => {
            const r0 = rows[0]
            const r1 = r0?.subRows[0]
            const r2 = r1?.subRows[0]
            if (r0 && r1 && r2) {
              table.setExpanded({
                [r0.id]: true,
                [r1.id]: true,
                [r2.id]: true,
              })
            }
          }}
        >
          Expand Deepest 1
        </button>
        <button
          type="button"
          data-testid="swap-data-btn"
          onClick={() => {
            const next = data.slice()
            if (next.length > 0) {
              next[0] = {
                ...next[0]!,
                salary: next[0]!.salary === 50000 ? 50001 : 50000,
              }
            }
            setData(next)
          }}
        >
          Swap 1M Data
        </button>
        <button
          type="button"
          data-testid="group-highcard-btn"
          onClick={() => {
            table.setSorting([])
            table.setExpanded({})
            table.setGrouping(['highG'])
            if (scrollRef.current) scrollRef.current.scrollTop = 0
          }}
        >
          Group High-Card (200k)
        </button>
        <button
          type="button"
          data-testid="ungroup-btn"
          onClick={() => {
            table.setSorting([])
            table.setExpanded({})
            table.setGrouping([])
            if (scrollRef.current) scrollRef.current.scrollTop = 0
          }}
        >
          Ungroup
        </button>
        <span data-testid="visible-rows">Visible: {rows.length}</span>
      </div>

      <div
        style={{
          display: 'flex',
          gap: 16,
          alignItems: 'center',
          marginBottom: 8,
          padding: '4px 8px',
          background: '#f3f4f6',
          fontSize: 12,
        }}
      >
        <span data-testid="footer-salary">
          Total Salary: {formatCellValue(footerSalary)}
        </span>
        <span data-testid="footer-age">
          Mean Age: {formatCellValue(footerAge)}
        </span>
        <span>Grouping: {table.state.grouping.join(' > ') || 'none'}</span>
        <span>Renders: {tableRenderRef.current}</span>
      </div>

      <div
        ref={scrollRef}
        style={{
          height: 500,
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
            const canExpand = row.getCanExpand()
            const isExpanded = row.getIsExpanded()
            const salary = row.getValue('salary')
            const age = row.getValue('age')
            const score = row.getValue('score')
            const rating = row.getValue('rating')
            const createdAt = row.getValue('createdAt')
            const team = row.getValue('team')
            const cnt = row.getValue('cnt')
            return (
              <div
                key={row.id}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  height: ROW_HEIGHT,
                  transform: `translateY(${vr.start}px)`,
                  display: 'flex',
                  gap: 10,
                  alignItems: 'center',
                  fontSize: 12,
                  padding: '0 8px',
                  paddingLeft: 8 + row.depth * 16,
                  borderBottom: '1px solid #eee',
                  boxSizing: 'border-box',
                  background: row.getIsGrouped() ? '#f9fafb' : '#fff',
                }}
              >
                {canExpand ? (
                  <button
                    type="button"
                    data-testid={`expand-${row.id}`}
                    onClick={row.getToggleExpandedHandler()}
                    style={{ width: 24, cursor: 'pointer' }}
                  >
                    {isExpanded ? '▼' : '▶'}
                  </button>
                ) : (
                  <span style={{ display: 'inline-block', width: 24 }} />
                )}
                <span
                  style={{
                    width: 240,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {row.id}
                </span>
                <span style={{ width: 110 }}>{formatCellValue(salary)}</span>
                <span style={{ width: 60 }}>{formatCellValue(age)}</span>
                <span style={{ width: 80 }}>{formatCellValue(score)}</span>
                <span style={{ width: 50 }}>{formatCellValue(rating)}</span>
                <span style={{ width: 90 }}>{formatCellValue(createdAt)}</span>
                <span style={{ width: 60 }}>{formatCellValue(team)}</span>
                <span style={{ width: 80 }}>{formatCellValue(cnt)}</span>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
