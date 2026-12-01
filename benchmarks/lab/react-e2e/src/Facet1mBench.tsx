import React, { useCallback, useLayoutEffect, useRef, useState } from 'react'
import {
  columnFacetingFeature,
  columnFilteringFeature,
  createCoreRowModel,
  createFacetedMinMaxValues,
  createFacetedRowModel,
  createFacetedUniqueValues,
  createFilteredRowModel,
  filterFn_equalsString,
  filterFn_inNumberRange,
  filterFn_includesString,
  globalFilteringFeature,
  tableFeatures,
  useTable,
} from '@tanstack/react-table'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { ColumnDef } from '@tanstack/react-table'

interface FacetRowData {
  id: number
  region: string
  dept: string
  status: string
  team: string
  age: number
  salary: number
  score: number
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
  columnFacetingFeature,
  columnFilteringFeature,
  globalFilteringFeature,
  coreRowModel: createCoreRowModel(),
  filteredRowModel: createFilteredRowModel(),
  facetedRowModel: createFacetedRowModel(),
  facetedUniqueValues: createFacetedUniqueValues(),
  facetedMinMaxValues: createFacetedMinMaxValues(),
  filterFns: {
    equalsString: filterFn_equalsString,
    includesString: filterFn_includesString,
    inNumberRange: filterFn_inNumberRange,
  },
})

export interface Facet1mPerf {
  inputStart: number
  commitEnd: number
  paintEnd: number
  mountStart: number
  mountCommitEnd: number
  mountPaintEnd: number
  tableRenderCount: number
  facetControlRenders: number
  paintSeq: number
}

declare global {
  interface Window {
    __facet1mPerf?: Facet1mPerf
    __facet1mInspect?: () => {
      filteredCount: number
      regionOpts: number
      deptOpts: number
      statusOpts: number
      teamOpts: number
      ageRange: [number, number] | undefined
      salaryRange: [number, number] | undefined
      scoreRange: [number, number] | undefined
      tableRenderCount: number
      facetControlRenders: number
      lazyFlatRows: boolean
      lazyById: boolean
    }
  }
}

function ensurePerf(): Facet1mPerf {
  if (!window.__facet1mPerf) {
    window.__facet1mPerf = {
      inputStart: 0,
      commitEnd: 0,
      paintEnd: 0,
      mountStart: performance.now(),
      mountCommitEnd: 0,
      mountPaintEnd: 0,
      tableRenderCount: 0,
      facetControlRenders: 0,
      paintSeq: 0,
    }
  }
  return window.__facet1mPerf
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

const MemoSelectFacet = React.memo(function MemoSelectFacet({
  colId,
  values,
  selected,
  onSelect,
  counterRef,
}: {
  colId: string
  values: Map<any, number>
  selected: string
  onSelect: (colId: string, val: string) => void
  counterRef: React.MutableRefObject<number>
}) {
  counterRef.current++
  return (
    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      <span>{colId}:</span>
      <select
        data-testid={`facet-select-${colId}`}
        value={selected}
        onChange={(e) => {
          ensurePerf().inputStart = performance.now()
          onSelect(colId, e.target.value)
        }}
      >
        <option value="">All ({values.size})</option>
        {Array.from(values.entries())
          .slice(0, 12)
          .map(([k, cnt]) => (
            <option key={String(k)} value={String(k)}>
              {String(k)} ({cnt})
            </option>
          ))}
      </select>
    </label>
  )
})

const MemoRangeFacet = React.memo(function MemoRangeFacet({
  colId,
  range,
  counterRef,
}: {
  colId: string
  range: [number, number] | undefined
  counterRef: React.MutableRefObject<number>
}) {
  counterRef.current++
  return (
    <span
      data-testid={`facet-range-${colId}`}
      style={{ fontSize: 12, padding: '2px 6px', background: '#f3f4f6' }}
    >
      {colId}: {range ? `${range[0]}..${range[1]}` : '—'}
    </span>
  )
})

function generateData(count: number, offset = 0): Array<FacetRowData> {
  const out = new Array<FacetRowData>(count)
  for (let i = 0; i < count; i++) {
    out[i] = {
      id: i,
      region: REGIONS[i % 5]!,
      dept: DEPTS[((i / 5) | 0) % 10]!,
      status: STATUSES[((i / 50) | 0) % 4]!,
      team: 'T' + (((i / 200) | 0) % 50),
      age: 20 + ((i + offset) % 45),
      salary: 50000 + (((i + offset) * 37) % 150000),
      score: ((i + offset) * 13) % 1000,
    }
  }
  return out
}

export function Facet1mBench({ rowCount }: { rowCount: number }) {
  ensurePerf()
  const [data, setData] = useState<Array<FacetRowData>>(() =>
    generateData(rowCount, 0),
  )
  const [rerenderTick, setRerenderTick] = useState(0)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const tableRenderRef = useRef(0)
  const facetCtrlRenderRef = useRef(0)
  const seqRef = useRef(0)

  // Deliberately inline columns array (the #1 real-world React pattern!)
  const columns: Array<ColumnDef<typeof features, FacetRowData, unknown>> = [
    { id: 'region', accessorKey: 'region', filterFn: 'equalsString' },
    { id: 'dept', accessorKey: 'dept', filterFn: 'equalsString' },
    { id: 'status', accessorKey: 'status', filterFn: 'equalsString' },
    { id: 'team', accessorKey: 'team', filterFn: 'includesString' },
    { id: 'age', accessorKey: 'age', filterFn: 'inNumberRange' },
    { id: 'salary', accessorKey: 'salary', filterFn: 'inNumberRange' },
    { id: 'score', accessorKey: 'score', filterFn: 'inNumberRange' },
  ]

  const table = useTable(
    {
      features,
      data,
      columns,
    },
    (s) => ({
      columnFilters: s.columnFilters,
      globalFilter: s.globalFilter,
    }),
  )

  const tableRef = useRef(table)
  tableRef.current = table
  const handleFacetSelect = useCallback((colId: string, val: string) => {
    tableRef.current.getColumn(colId)?.setFilterValue(val || undefined)
  }, [])

  tableRenderRef.current++

  const core = table.getCoreRowModel()
  const filtered = table.getFilteredRowModel()
  const rows = filtered.rows

  const colRegion = table.getColumn('region')!
  const colDept = table.getColumn('dept')!
  const colStatus = table.getColumn('status')!
  const colTeam = table.getColumn('team')!
  const colAge = table.getColumn('age')!
  const colSalary = table.getColumn('salary')!
  const colScore = table.getColumn('score')!

  const uRegion = colRegion.getFacetedUniqueValues()
  const uDept = colDept.getFacetedUniqueValues()
  const uStatus = colStatus.getFacetedUniqueValues()
  const uTeam = colTeam.getFacetedUniqueValues()
  const mmAge = colAge.getFacetedMinMaxValues()
  const mmSalary = colSalary.getFacetedMinMaxValues()
  const mmScore = colScore.getFacetedMinMaxValues()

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
    perf.facetControlRenders = facetCtrlRenderRef.current
    requestAnimationFrame(() => {
      getPaintChannel().port2.postMessage(seq)
    })
  })

  window.__facet1mInspect = () => ({
    filteredCount: rows.length,
    regionOpts: uRegion.size,
    deptOpts: uDept.size,
    statusOpts: uStatus.size,
    teamOpts: uTeam.size,
    ageRange: mmAge,
    salaryRange: mmSalary,
    scoreRange: mmScore,
    tableRenderCount: tableRenderRef.current,
    facetControlRenders: facetCtrlRenderRef.current,
    lazyFlatRows:
      typeof Object.getOwnPropertyDescriptor(core, 'flatRows')?.get ===
      'function',
    lazyById:
      typeof Object.getOwnPropertyDescriptor(core, 'rowsById')?.get ===
      'function',
  })

  return (
    <div style={{ fontFamily: 'sans-serif', padding: 12 }}>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 10,
          alignItems: 'center',
          marginBottom: 8,
        }}
      >
        <MemoSelectFacet
          colId="region"
          values={uRegion}
          selected={String(colRegion.getFilterValue() ?? '')}
          onSelect={handleFacetSelect}
          counterRef={facetCtrlRenderRef}
        />
        <MemoSelectFacet
          colId="dept"
          values={uDept}
          selected={String(colDept.getFilterValue() ?? '')}
          onSelect={handleFacetSelect}
          counterRef={facetCtrlRenderRef}
        />
        <MemoSelectFacet
          colId="status"
          values={uStatus}
          selected={String(colStatus.getFilterValue() ?? '')}
          onSelect={handleFacetSelect}
          counterRef={facetCtrlRenderRef}
        />
        <MemoSelectFacet
          colId="team"
          values={uTeam}
          selected={String(colTeam.getFilterValue() ?? '')}
          onSelect={handleFacetSelect}
          counterRef={facetCtrlRenderRef}
        />
        <MemoRangeFacet
          colId="age"
          range={mmAge}
          counterRef={facetCtrlRenderRef}
        />
        <MemoRangeFacet
          colId="salary"
          range={mmSalary}
          counterRef={facetCtrlRenderRef}
        />
        <MemoRangeFacet
          colId="score"
          range={mmScore}
          counterRef={facetCtrlRenderRef}
        />
      </div>

      <div
        style={{
          display: 'flex',
          gap: 8,
          alignItems: 'center',
          marginBottom: 8,
        }}
      >
        <button
          type="button"
          data-testid="rerender-inline-btn"
          onClick={() => {
            ensurePerf().inputStart = performance.now()
            setRerenderTick((x) => x + 1)
          }}
        >
          Re-render Inline Cols ({rerenderTick})
        </button>
        <button
          type="button"
          data-testid="clear-filters-btn"
          onClick={() => {
            ensurePerf().inputStart = performance.now()
            table.setColumnFilters([])
          }}
        >
          Clear Filters
        </button>
        <button
          type="button"
          data-testid="swap-data-btn"
          onClick={() => {
            const next = data.slice()
            if (next.length > 0) {
              next[0] = {
                ...next[0]!,
                age: next[0]!.age === 20 ? 19 : 20,
                salary: next[0]!.salary === 50000 ? 49999 : 50000,
              }
            }
            ensurePerf().inputStart = performance.now()
            setData(next)
          }}
        >
          Swap 1M Data
        </button>
        <span data-testid="filtered-count">Rows: {rows.length}</span>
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
            const d = rows[vr.index]!.original
            return (
              <div
                key={vr.index}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  height: ROW_HEIGHT,
                  transform: `translateY(${vr.start}px)`,
                  display: 'flex',
                  gap: 12,
                  alignItems: 'center',
                  fontSize: 12,
                  padding: '0 8px',
                  borderBottom: '1px solid #eee',
                }}
              >
                <span style={{ width: 70 }}>{d.id}</span>
                <span style={{ width: 60 }}>{d.region}</span>
                <span style={{ width: 60 }}>{d.dept}</span>
                <span style={{ width: 80 }}>{d.status}</span>
                <span style={{ width: 50 }}>{d.team}</span>
                <span style={{ width: 40 }}>{d.age}</span>
                <span style={{ width: 70 }}>{d.salary}</span>
                <span style={{ width: 50 }}>{d.score}</span>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
