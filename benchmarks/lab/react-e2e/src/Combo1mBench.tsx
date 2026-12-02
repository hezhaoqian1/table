import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  aggregationFns,
  columnFacetingFeature,
  columnFilteringFeature,
  columnGroupingFeature,
  columnPinningFeature,
  columnResizingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  createCoreRowModel,
  createExpandedRowModel,
  createFacetedMinMaxValues,
  createFacetedRowModel,
  createFacetedUniqueValues,
  createFilteredRowModel,
  createGroupedRowModel,
  createSortedRowModel,
  filterFns,
  globalFilteringFeature,
  rowAggregationFeature,
  rowExpandingFeature,
  rowPinningFeature,
  rowSelectionFeature,
  rowSortingFeature,
  sortFns,
  tableFeatures,
  useTable,
} from '@tanstack/react-table'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { ColumnDef, Row } from '@tanstack/react-table'

interface ComboRowData {
  id: number
  region: string
  dept: string
  status: string
  team: string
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
  columnFilteringFeature,
  globalFilteringFeature,
  columnFacetingFeature,
  columnGroupingFeature,
  rowAggregationFeature,
  rowSortingFeature,
  rowExpandingFeature,
  rowSelectionFeature,
  rowPinningFeature,
  columnPinningFeature,
  columnSizingFeature,
  columnResizingFeature,
  columnVisibilityFeature,
  coreRowModel: createCoreRowModel(),
  filteredRowModel: createFilteredRowModel(),
  facetedRowModel: createFacetedRowModel(),
  facetedUniqueValues: createFacetedUniqueValues(),
  facetedMinMaxValues: createFacetedMinMaxValues(),
  groupedRowModel: createGroupedRowModel(),
  sortedRowModel: createSortedRowModel(),
  expandedRowModel: createExpandedRowModel(),
  filterFns,
  sortFns,
  aggregationFns,
})

export interface Combo1mPerf {
  mountStart: number
  mountCommitEnd: number
  mountPaintEnd: number
  inputStart: number
  commitEnd: number
  paintEnd: number
  paintSeq: number
  tableRenderCount: number
}

export interface Combo1mInspect {
  visibleRows: number
  topPinnedCount: number
  firstRowId: string
  firstRowSalary: unknown
  footerSalary: unknown
  regionFacetSize: number
  deptFacetSize: number
  salaryMinMax: [number, number] | undefined
  allSelected: boolean
  someSelected: boolean
  selectedCount: number
  salaryWidth: number
  sampleRowIds: Array<string>
  lazyCoreFlatRows: boolean
  lazyCoreRowsById: boolean
  lazyFilteredFlatRows: boolean
  lazyGroupedFlatRows: boolean
  lazySortedFlatRows: boolean
  lazyDeepestSubRows: boolean
}

declare global {
  interface Window {
    __combo1mPerf?: Combo1mPerf
    __combo1mInspect?: () => Combo1mInspect
  }
}

function ensurePerf(): Combo1mPerf {
  if (!window.__combo1mPerf) {
    window.__combo1mPerf = {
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
  return window.__combo1mPerf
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

function generateData(count: number, offset = 0): Array<ComboRowData> {
  const out = new Array<ComboRowData>(count)
  const baseMs = Date.UTC(2020, 0, 1)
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

function isLazyGetter(obj: object, prop: string): boolean {
  return typeof Object.getOwnPropertyDescriptor(obj, prop)?.get === 'function'
}

export function Combo1mBench({ rowCount }: { rowCount: number }) {
  ensurePerf()
  const [data] = useState<Array<ComboRowData>>(() => generateData(rowCount, 0))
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
  const columns: Array<ColumnDef<typeof features, ComboRowData, unknown>> = [
    { id: 'region', accessorKey: 'region', filterFn: 'equalsString', size: 90 },
    { id: 'dept', accessorKey: 'dept', filterFn: 'equalsString', size: 90 },
    { id: 'status', accessorKey: 'status', filterFn: 'equalsString', size: 100 },
    { id: 'team', accessorKey: 'team', aggregationFn: 'uniqueCount', size: 70 },
    { id: 'age', accessorKey: 'age', aggregationFn: 'mean', size: 65 },
    { id: 'salary', accessorKey: 'salary', aggregationFn: 'sum', size: 110 },
    { id: 'score', accessorKey: 'score', aggregationFn: 'extent', size: 90 },
    { id: 'rating', accessorKey: 'rating', aggregationFn: 'max', size: 70 },
    {
      id: 'createdAt',
      accessorKey: 'createdAt',
      aggregationFn: 'min',
      size: 100,
    },
    { id: 'cnt', accessorKey: 'id', aggregationFn: 'count', size: 80 },
  ]

  const table = useTable(
    {
      features,
      data,
      columns,
      columnResizeMode: 'onChange',
      initialState: {
        columnPinning: { start: ['region'] },
      },
    },
    (s) => ({
      grouping: s.grouping,
      sorting: s.sorting,
      expanded: s.expanded,
      columnFilters: s.columnFilters,
      globalFilter: s.globalFilter,
      rowSelection: s.rowSelection,
      rowPinning: s.rowPinning,
      columnPinning: s.columnPinning,
      columnSizing: s.columnSizing,
      columnVisibility: s.columnVisibility,
    }),
  )

  tableRenderRef.current++

  const core = table.getCoreRowModel()
  const filtered = table.getFilteredRowModel()
  const grouped = table.getGroupedRowModel()
  const sorted = table.getSortedRowModel()
  const rowModel = table.getRowModel()

  const topRows = table.getTopRows()
  const centerRows = table.getCenterRows()
  const bottomRows = table.getBottomRows()

  const footerSalary = table.getColumn('salary')?.getAggregationValue()
  const footerAge = table.getColumn('age')?.getAggregationValue()

  const regionFacetSize =
    table.getColumn('region')?.getFacetedUniqueValues().size ?? 0
  const deptFacetSize =
    table.getColumn('dept')?.getFacetedUniqueValues().size ?? 0
  const salaryMinMax = table.getColumn('salary')?.getFacetedMinMaxValues()

  const allSelected = table.getIsAllRowsSelected()
  const someSelected = table.getIsSomeRowsSelected()
  const selectedCount = Object.keys(table.state.rowSelection).length

  const rowVirtualizer = useVirtualizer({
    count: centerRows.length,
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

  window.__combo1mInspect = () => {
    const groupingDepth = table.state.grouping.length
    let lazyDeepestSubRows = true
    if (groupingDepth > 0 && sorted.rows.length > 0) {
      let node: Row<typeof features, ComboRowData> | undefined =
        sorted.rows[sorted.rows.length - 1]
      for (let d = 1; d < groupingDepth && node; d++) {
        const children = node.subRows
        node = children[children.length - 1]
      }
      lazyDeepestSubRows = node ? !Object.hasOwn(node, 'subRows') : true
    }
    const firstRow = centerRows[0]
    return {
      visibleRows: centerRows.length,
      topPinnedCount: topRows.length,
      firstRowId: firstRow?.id ?? '',
      firstRowSalary: firstRow?.getValue('salary'),
      footerSalary,
      regionFacetSize,
      deptFacetSize,
      salaryMinMax,
      allSelected,
      someSelected,
      selectedCount,
      salaryWidth: table.getColumn('salary')?.getSize() ?? 0,
      sampleRowIds: centerRows.slice(0, 6).map((r) => r.id),
      lazyCoreFlatRows: isLazyGetter(core, 'flatRows'),
      lazyCoreRowsById: isLazyGetter(core, 'rowsById'),
      lazyFilteredFlatRows:
        filtered !== core ? isLazyGetter(filtered, 'flatRows') : true,
      lazyGroupedFlatRows:
        grouped !== filtered ? isLazyGetter(grouped, 'flatRows') : true,
      lazySortedFlatRows:
        sorted !== grouped ? isLazyGetter(sorted, 'flatRows') : true,
      lazyDeepestSubRows,
    }
  }

  const renderRow = (
    row: Row<typeof features, ComboRowData>,
    style: React.CSSProperties,
  ) => {
    const cells = row.getVisibleCells()
    const isSelected = row.getIsSelected()
    const isSomeSelected = row.getIsSomeSelected()
    const canExpand = row.getCanExpand()
    const isExpanded = row.getIsExpanded()
    const pinnedPos = row.getIsPinned()
    return (
      <div
        key={`${pinnedPos || 'c'}-${row.id}`}
        data-row-id={row.id}
        data-pinned={pinnedPos || undefined}
        style={{
          ...style,
          height: ROW_HEIGHT,
          display: 'flex',
          gap: 6,
          alignItems: 'center',
          fontSize: 12,
          padding: '0 8px',
          paddingLeft: 8 + row.depth * 14,
          borderBottom: '1px solid #eee',
          boxSizing: 'border-box',
          background: pinnedPos
            ? '#fef3c7'
            : isSelected
              ? '#e8f0fe'
              : row.getIsGrouped()
                ? '#f9fafb'
                : '#fff',
        }}
      >
        <input
          type="checkbox"
          checked={isSelected}
          aria-label={`Select ${row.id}`}
          ref={(el) => {
            if (el) el.indeterminate = isSomeSelected && !isSelected
          }}
          onChange={row.getToggleSelectedHandler()}
        />
        {canExpand ? (
          <button
            type="button"
            data-testid={`expand-${row.id}`}
            onClick={row.getToggleExpandedHandler()}
            style={{ width: 22, cursor: 'pointer' }}
          >
            {isExpanded ? '▼' : '▶'}
          </button>
        ) : (
          <span style={{ display: 'inline-block', width: 22 }} />
        )}
        <span
          style={{
            width: 170,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {row.id}
        </span>
        {cells.map((cell) => (
          <span
            key={cell.id}
            style={{
              width: cell.column.getSize(),
              flexShrink: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {formatCellValue(cell.getValue())}
          </span>
        ))}
      </div>
    )
  }

  return (
    <div style={{ fontFamily: 'sans-serif', padding: 12 }}>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 6,
          alignItems: 'center',
          marginBottom: 8,
        }}
      >
        <button
          type="button"
          data-testid="combo-filter-dept-btn"
          onClick={() => {
            table.setColumnFilters([{ id: 'dept', value: 'Eng' }])
          }}
        >
          Filter Dept=Eng
        </button>
        <button
          type="button"
          data-testid="combo-group-2lvl-btn"
          onClick={() => {
            table.setGrouping(['region', 'status'])
          }}
        >
          Group region &gt; status
        </button>
        <button
          type="button"
          data-testid="combo-sort-salary-btn"
          onClick={() => {
            table.setSorting([{ id: 'salary', desc: true }])
          }}
        >
          Sort Salary Desc
        </button>
        <button
          type="button"
          data-testid="combo-expand-select-btn"
          onClick={() => {
            const r0 = centerRows[0]
            if (r0) {
              table.setExpanded({ [r0.id]: true })
              r0.toggleSelected(true)
            }
          }}
        >
          Expand + Select Top
        </button>
        <button
          type="button"
          data-testid="combo-pin-top-btn"
          onClick={() => {
            if (centerRows[0]) {
              table.setRowPinning({ top: [centerRows[0].id], bottom: [] })
            }
          }}
        >
          Pin Top Row
        </button>
        <button
          type="button"
          data-testid="combo-resize-rerender-btn"
          onClick={() => {
            table.setColumnSizing((old) => ({ ...old, salary: 180 }))
            setRerenderTick((x) => x + 1)
          }}
        >
          Resize Salary + Re-render ({rerenderTick})
        </button>
        <button
          type="button"
          data-testid="combo-global-search-btn"
          onClick={() => {
            table.setGlobalFilter('APAC')
          }}
        >
          Global Search APAC
        </button>
        <button
          type="button"
          data-testid="combo-select-all-btn"
          onClick={() => {
            table.toggleAllRowsSelected(true)
          }}
        >
          Select All
        </button>
        <button
          type="button"
          data-testid="combo-clear-select-btn"
          onClick={() => {
            table.toggleAllRowsSelected(false)
          }}
        >
          Clear Selection
        </button>
        <button
          type="button"
          data-testid="combo-reset-all-btn"
          onClick={() => {
            table.setGrouping([])
            table.setSorting([])
            table.setExpanded({})
            table.setColumnFilters([])
            table.setGlobalFilter('')
            table.setRowPinning({ top: [], bottom: [] })
            table.setRowSelection({})
            if (scrollRef.current) scrollRef.current.scrollTop = 0
          }}
        >
          Reset All
        </button>
      </div>

      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 12,
          alignItems: 'center',
          marginBottom: 8,
          padding: '4px 8px',
          background: '#f3f4f6',
          fontSize: 12,
        }}
      >
        <span data-testid="combo-row-counts">
          Model: {rowModel.rows.length} | Top: {topRows.length} | Center:{' '}
          {centerRows.length} | Bottom: {bottomRows.length}
        </span>
        <span data-testid="combo-facets">
          Facets: region={regionFacetSize}, dept={deptFacetSize}, salary=
          {salaryMinMax ? `${salaryMinMax[0]}..${salaryMinMax[1]}` : '—'}
        </span>
        <span data-testid="combo-footer">
          Salary Sum: {formatCellValue(footerSalary)} | Age Mean:{' '}
          {formatCellValue(footerAge)}
        </span>
        <span data-testid="combo-selection">
          Sel: {selectedCount} (all={String(allSelected)}, some=
          {String(someSelected)})
        </span>
        <span>Renders: {tableRenderRef.current}</span>
      </div>

      {topRows.length > 0 ? (
        <div
          data-testid="combo-pinned-top"
          style={{
            border: '1px solid #d97706',
            borderBottom: 'none',
            background: '#fffbeb',
          }}
        >
          {topRows.map((row) =>
            renderRow(row, { position: 'relative', width: '100%' }),
          )}
        </div>
      ) : null}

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
            const row = centerRows[vr.index]!
            return renderRow(row, {
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              transform: `translateY(${vr.start}px)`,
            })
          })}
        </div>
      </div>

      {bottomRows.length > 0 ? (
        <div
          data-testid="combo-pinned-bottom"
          style={{
            border: '1px solid #d97706',
            borderTop: 'none',
            background: '#fffbeb',
          }}
        >
          {bottomRows.map((row) =>
            renderRow(row, { position: 'relative', width: '100%' }),
          )}
        </div>
      ) : null}
    </div>
  )
}
