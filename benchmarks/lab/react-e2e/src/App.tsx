import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  aggregationFn_count,
  aggregationFn_extent,
  aggregationFn_max,
  aggregationFn_mean,
  aggregationFn_median,
  aggregationFn_min,
  aggregationFn_sum,
  aggregationFn_uniqueCount,
  columnFacetingFeature,
  columnFilteringFeature,
  columnGroupingFeature,
  columnPinningFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  createColumnHelper,
  createCoreRowModel,
  createExpandedRowModel,
  createFacetedMinMaxValues,
  createFacetedRowModel,
  createFacetedUniqueValues,
  createFilteredRowModel,
  createGroupedRowModel,
  createSortedRowModel,
  filterFn_arrIncludesSome,
  filterFn_inNumberRange,
  filterFn_includesString,
  flexRender,
  globalFilteringFeature,
  rowAggregationFeature,
  rowExpandingFeature,
  rowPinningFeature,
  rowSelectionFeature,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_basic,
  sortFn_datetime,
  sortFn_text,
  useTable,
} from '@tanstack/react-table'
import { useVirtualizer } from '@tanstack/react-virtual'
import { generateEmployeeDataset, generateScroll1mDataset } from './dataset'
import { Resize100cBench } from './Resize100cBench'
import { Select1mBench } from './Select1mBench'
import { Facet1mBench } from './Facet1mBench'
import { Group1mBench } from './Group1mBench'
import { Combo1mBench } from './Combo1mBench'
import { React60fpsBench } from './React60fpsBench'
import type { EmployeeRow, Scroll1mRow } from './dataset'

export interface BenchPerfMarks {
  inputStart: number
  commitEnd: number
  paintEnd: number
  commitSeq: number
  paintSeq: number
  rowModelMs: number
  cellEvalMs: number
  actionMs: number
  selectionMs: number
  facetMs: number
  tableCoreMs: number
}

export interface ScrollPerfMarks {
  mountStart: number
  mountCommitEnd: number
  mountPaintEnd: number
  mountTableCoreMs: number
  scrollStart: number
  commitEnd: number
  paintEnd: number
  commitSeq: number
  paintSeq: number
  tableCoreMs: number
  topRowsMs: number
  bottomRowsMs: number
  pinRowsMs: number
  centerRowsMs: number
  actionMs: number
  onPaintResolve: ((seq: number) => void) | null
}

declare global {
  interface Window {
    __perfMarks: BenchPerfMarks
    __scrollPerf: ScrollPerfMarks
  }
}

const features = {
  columnFilteringFeature,
  columnFacetingFeature,
  globalFilteringFeature,
  rowSortingFeature,
  columnGroupingFeature,
  rowAggregationFeature,
  rowExpandingFeature,
  rowSelectionFeature,
  columnSizingFeature,
  coreRowModel: createCoreRowModel(),
  filteredRowModel: createFilteredRowModel(),
  facetedRowModel: createFacetedRowModel(),
  facetedUniqueValues: createFacetedUniqueValues(),
  facetedMinMaxValues: createFacetedMinMaxValues(),
  groupedRowModel: createGroupedRowModel(),
  sortedRowModel: createSortedRowModel(),
  expandedRowModel: createExpandedRowModel(),
  filterFns: {
    includesString: filterFn_includesString,
    inNumberRange: filterFn_inNumberRange,
    arrIncludesSome: filterFn_arrIncludesSome,
  },
  sortFns: {
    alphanumeric: sortFn_alphanumeric,
    basic: sortFn_basic,
    text: sortFn_text,
    datetime: sortFn_datetime,
  },
  aggregationFns: {
    sum: aggregationFn_sum,
    mean: aggregationFn_mean,
    min: aggregationFn_min,
    max: aggregationFn_max,
    extent: aggregationFn_extent,
    median: aggregationFn_median,
    uniqueCount: aggregationFn_uniqueCount,
    count: aggregationFn_count,
  },
}

const columnHelper = createColumnHelper<typeof features, EmployeeRow>()

function formatDateIso(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10)
  }
  return ''
}

function formatAggregatedValue(value: unknown): string {
  if (value == null) return ''
  if (Array.isArray(value)) {
    const min = value[0]
    const max = value[1]
    if (min == null && max == null) return ''
    return `${String(min)}..${String(max)}`
  }
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return 'NaN'
    return Number.isInteger(value) ? value.toLocaleString('en-US') : value.toFixed(1)
  }
  return String(value)
}

function ensurePerfMarks(): BenchPerfMarks {
  if (!window.__perfMarks) {
    window.__perfMarks = {
      inputStart: 0,
      commitEnd: 0,
      paintEnd: 0,
      commitSeq: 0,
      paintSeq: 0,
      rowModelMs: 0,
      cellEvalMs: 0,
      actionMs: 0,
      selectionMs: 0,
      facetMs: 0,
      tableCoreMs: 0,
    }
  }
  return window.__perfMarks
}

let paintChannel: MessageChannel | null = null
function getPaintChannel(): MessageChannel {
  if (!paintChannel) {
    paintChannel = new MessageChannel()
    paintChannel.port1.onmessage = (event: MessageEvent<number>) => {
      const marks = ensurePerfMarks()
      const seq = event.data
      if (marks.commitSeq === seq) {
        marks.paintEnd = performance.now()
        marks.paintSeq = seq
      }
    }
  }
  return paintChannel
}

function parseQueryConfig(): {
  mode:
    | 'default'
    | 'scroll1m'
    | 'pin1m'
    | 'select1m'
    | 'select1m_audit'
    | 'facet1m'
    | 'group1m'
    | 'combo1m'
    | 'react60fps'
    | 'sort1m'
    | 'filter1m'
    | 'resize100c'
  rowCount: number
  seed: number
  deferMount: boolean
  customId: boolean
} {
  const params = new URLSearchParams(window.location.search)
  const rawMode = params.get('mode')
  const mode =
    rawMode === 'scroll1m'
      ? 'scroll1m'
      : rawMode === 'pin1m'
        ? 'pin1m'
        : rawMode === 'select1m'
          ? 'select1m'
          : rawMode === 'select1m_audit'
            ? 'select1m_audit'
            : rawMode === 'facet1m'
              ? 'facet1m'
              : rawMode === 'group1m'
                ? 'group1m'
                : rawMode === 'combo1m'
                  ? 'combo1m'
                  : rawMode === 'react60fps'
                    ? 'react60fps'
                    : rawMode === 'sort1m'
              ? 'sort1m'
              : rawMode === 'filter1m'
                ? 'filter1m'
                : rawMode === 'resize100c'
                  ? 'resize100c'
                  : 'default'
  const rawRows = Number.parseInt(params.get('rows') ?? '', 10)
  const rawSeed = Number.parseInt(params.get('seed') ?? '', 10)
  const defaultRows =
    mode === 'resize100c' ? 10_000 : mode === 'default' ? 100_000 : 1_000_000
  const defaultSeed =
    mode === 'pin1m' ||
    mode === 'select1m' ||
    mode === 'sort1m' ||
    mode === 'filter1m'
      ? 42
      : 20260401
  const deferParam = params.get('deferMount')
  const deferMount =
    deferParam !== null
      ? deferParam === '1'
      : mode === 'pin1m' ||
        mode === 'select1m' ||
        mode === 'sort1m' ||
        mode === 'filter1m'
  return {
    mode,
    rowCount: Number.isFinite(rawRows) && rawRows > 0 ? rawRows : defaultRows,
    seed: Number.isFinite(rawSeed) ? rawSeed : defaultSeed,
    deferMount,
    customId: params.get('customId') === '1',
  }
}

interface VirtualEmployeeTableProps {
  data: ReadonlyArray<EmployeeRow>
  useExplicitCanGlobalFilter: boolean
  onToggleFilterMode: () => void
}

function VirtualEmployeeTable({
  data,
  useExplicitCanGlobalFilter,
  onToggleFilterMode,
}: VirtualEmployeeTableProps) {
  const columns = useMemo(
    () =>
      columnHelper.columns([
        columnHelper.display({
          id: 'select',
          size: 36,
          enableSorting: false,
          enableGrouping: false,
          enableColumnFilter: false,
          enableGlobalFilter: false,
          header: ({ table: t }) => {
            const perf = ensurePerfMarks()
            const tSel0 = performance.now()
            const isAllSelected = t.getIsAllRowsSelected()
            const selElapsed = performance.now() - tSel0
            perf.selectionMs += selElapsed
            perf.tableCoreMs += selElapsed
            const toggleAll = t.getToggleAllRowsSelectedHandler()
            return (
              <input
                type="checkbox"
                aria-label="Select all rows"
                data-testid="select-all-checkbox"
                checked={isAllSelected}
                onChange={(e) => {
                  const m = ensurePerfMarks()
                  const tAct0 = performance.now()
                  toggleAll(e)
                  const actElapsed = performance.now() - tAct0
                  m.actionMs += actElapsed
                  m.tableCoreMs += actElapsed
                }}
              />
            )
          },
          cell: ({ row }) => {
            const isSelected = row.getIsSelected()
            const toggleRow = row.getToggleSelectedHandler()
            return (
              <input
                type="checkbox"
                aria-label={`Select ${row.id}`}
                data-testid="row-select-checkbox"
                checked={isSelected}
                onChange={(e) => {
                  const m = ensurePerfMarks()
                  const tAct0 = performance.now()
                  toggleRow(e)
                  const actElapsed = performance.now() - tAct0
                  m.actionMs += actElapsed
                  m.tableCoreMs += actElapsed
                }}
              />
            )
          },
        }),
        columnHelper.accessor('id', {
          id: 'id',
          header: 'ID',
          size: 72,
          sortFn: 'alphanumeric',
        }),
        columnHelper.accessor('name', {
          id: 'name',
          header: 'Name',
          size: 135,
          sortFn: 'alphanumeric',
        }),
        columnHelper.accessor('department', {
          id: 'department',
          header: 'Department',
          size: 110,
          sortFn: 'alphanumeric',
          filterFn: 'includesString',
        }),
        columnHelper.accessor('region', {
          id: 'region',
          header: 'Region',
          size: 62,
          sortFn: 'text',
        }),
        columnHelper.accessor('role', {
          id: 'role',
          header: 'Role',
          size: 80,
          sortFn: 'text',
        }),
        columnHelper.accessor('salary', {
          id: 'salary',
          header: 'Salary',
          size: 80,
          enableGlobalFilter: false,
          sortFn: 'basic',
          filterFn: 'inNumberRange',
          aggregationFn: 'sum',
          cell: (info) => {
            const v = info.getValue()
            return v == null ? '-' : `$${v.toLocaleString('en-US')}`
          },
        }),
        columnHelper.accessor('bonus', {
          id: 'bonus',
          header: 'Bonus',
          size: 70,
          enableGlobalFilter: false,
          sortFn: 'basic',
          aggregationFn: 'mean',
        }),
        columnHelper.accessor('age', {
          id: 'age',
          header: 'Age',
          size: 48,
          enableGlobalFilter: false,
          sortFn: 'basic',
          aggregationFn: 'min',
        }),
        columnHelper.accessor('score', {
          id: 'score',
          header: 'Score',
          size: 58,
          enableGlobalFilter: false,
          sortFn: 'basic',
          aggregationFn: 'max',
        }),
        columnHelper.accessor('rating', {
          id: 'rating',
          header: 'Rating',
          size: 68,
          enableGlobalFilter: false,
          sortFn: 'basic',
          aggregationFn: 'extent',
        }),
        columnHelper.accessor('tenure', {
          id: 'tenure',
          header: 'Tenure',
          size: 60,
          enableGlobalFilter: false,
          sortFn: 'basic',
          aggregationFn: 'median',
        }),
        columnHelper.accessor('city', {
          id: 'city',
          header: 'City',
          size: 82,
          sortFn: 'text',
          aggregationFn: 'uniqueCount',
        }),
        columnHelper.accessor('status', {
          id: 'status',
          header: 'Status',
          size: 68,
          sortFn: 'text',
          aggregationFn: 'count',
        }),
        columnHelper.accessor('email', {
          id: 'email',
          header: 'Email',
          size: 175,
          sortFn: 'alphanumeric',
        }),
        columnHelper.accessor('createdAt', {
          id: 'createdAt',
          header: 'Created At',
          size: 92,
          enableGlobalFilter: false,
          sortFn: 'datetime',
          cell: (info) => formatDateIso(info.getValue()),
        }),
        columnHelper.accessor('sparseNotes', {
          id: 'sparseNotes',
          header: 'Sparse',
          size: 55,
          sortFn: 'text',
        }),
      ]),
    [],
  )

  const tableContainerRef = useRef<HTMLDivElement>(null)
  const [showFacetBar, setShowFacetBar] = useState(false)

  const explicitCanGlobalFilter = useCallback(() => true, [])

  const table = useTable(
    {
      features,
      columns,
      data,
      getRowId: (row) => row.id,
      globalFilterFn: 'includesString',
      ...(useExplicitCanGlobalFilter
        ? { getColumnCanGlobalFilter: explicitCanGlobalFilter }
        : {}),
    },
    (state) => state,
  )

  const marks = ensurePerfMarks()
  const tRowModel0 = performance.now()
  const { rows } = table.getRowModel()
  const rowModelElapsed = performance.now() - tRowModel0
  marks.rowModelMs += rowModelElapsed
  marks.tableCoreMs += rowModelElapsed

  const tSel0 = performance.now()
  const isSomeRowsSelected = table.getIsSomeRowsSelected()
  const selectedCount = isSomeRowsSelected
    ? table.getSelectedRowModel().rows.length
    : 0
  const selElapsed = performance.now() - tSel0
  marks.selectionMs += selElapsed
  marks.tableCoreMs += selElapsed

  const deptColumn = showFacetBar ? table.getColumn('department') : undefined
  const salaryColumn = showFacetBar ? table.getColumn('salary') : undefined
  const deptFilterValue = showFacetBar
    ? String(deptColumn?.getFilterValue() ?? '')
    : ''
  const salaryFilterValue = showFacetBar
    ? salaryColumn?.getFilterValue()
    : undefined

  let deptFacetCount = 0
  let deptFacetChecksum = ''
  let salaryFacetMinMax = ''

  if (showFacetBar) {
    const tFacet0 = performance.now()
    const deptUniqueValues = deptColumn?.getFacetedUniqueValues()
    const salaryMinMax = salaryColumn?.getFacetedMinMaxValues()
    const facetElapsed = performance.now() - tFacet0
    marks.facetMs += facetElapsed
    marks.tableCoreMs += facetElapsed

    if (deptUniqueValues) {
      deptFacetCount = deptUniqueValues.size
      deptFacetChecksum = Array.from(deptUniqueValues.entries())
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
        .map(([k, v]) => `${String(k)}=${v}`)
        .join('|')
    }
    if (salaryMinMax) {
      salaryFacetMinMax = `${salaryMinMax[0]}..${salaryMinMax[1]}`
    }
  }

  const rowVirtualizer = useVirtualizer<HTMLDivElement, HTMLTableRowElement>({
    count: rows.length,
    estimateSize: () => 34,
    getScrollElement: () => tableContainerRef.current,
    overscan: 5,
  })

  const virtualItems = rowVirtualizer.getVirtualItems()

  // Record exact React commit completion + first post-paint callback via MessageChannel
  // (avoids Chromium's 1-4ms setTimeout timer clamping on fast keystrokes)
  useLayoutEffect(() => {
    const seq = ++marks.commitSeq
    marks.commitEnd = performance.now()
    const channel = getPaintChannel()
    requestAnimationFrame(() => {
      channel.port2.postMessage(seq)
    })
  })

  const handleToggleGroup3Level = useCallback(() => {
    const isGrouped = table.state.grouping.length > 0
    table.setExpanded({})
    table.setGrouping(isGrouped ? [] : ['region', 'department', 'role'])
    if (tableContainerRef.current) {
      tableContainerRef.current.scrollTop = 0
    }
  }, [table])

  const handleToggleFacetFilters = useCallback(() => {
    if (!showFacetBar) {
      setShowFacetBar(true)
      table.setColumnFilters([{ id: 'salary', value: [70000, 180000] }])
    } else {
      setShowFacetBar(false)
      table.resetColumnFilters(true)
    }
    if (tableContainerRef.current) {
      tableContainerRef.current.scrollTop = 0
    }
  }, [showFacetBar, table])

  const handleResetAll = useCallback(() => {
    table.setGlobalFilter('')
    table.setSorting([])
    table.setGrouping([])
    table.setExpanded({})
    table.resetColumnFilters(true)
    table.resetRowSelection(true)
    setShowFacetBar(false)
    if (tableContainerRef.current) {
      tableContainerRef.current.scrollTop = 0
    }
  }, [table])

  const globalFilterValue = String(table.state.globalFilter ?? '')

  return (
    <div className="app" data-testid="app-ready">
      <div className="toolbar">
        <input
          id="global-search"
          data-testid="global-search"
          type="text"
          placeholder="Search 100k employees..."
          value={globalFilterValue}
          onChange={(e) => table.setGlobalFilter(e.target.value)}
        />
        <button
          type="button"
          data-testid="clear-search"
          onClick={() => table.setGlobalFilter('')}
        >
          Clear Search
        </button>
        <button
          type="button"
          data-testid="toggle-auto-filter"
          onClick={onToggleFilterMode}
        >
          Filter Mode: {useExplicitCanGlobalFilter ? 'Explicit () => true' : 'Default Auto'}
        </button>
        <button
          type="button"
          data-testid="toggle-group-3level"
          onClick={handleToggleGroup3Level}
        >
          {table.state.grouping.length > 0
            ? 'Ungroup'
            : 'Group by Region -> Dept -> Role'}
        </button>
        <button
          type="button"
          data-testid="toggle-facet-filters"
          onClick={handleToggleFacetFilters}
        >
          {showFacetBar ? 'Disable Facet Filters' : 'Enable Col Filter + Facets'}
        </button>
        <button type="button" data-testid="reset-all" onClick={handleResetAll}>
          Reset All
        </button>
      </div>

      <div className="status-bar">
        <span>
          Rows: <strong data-testid="row-count">{rows.length}</strong>
        </span>
        <span>
          First Row: <strong data-testid="first-row-id">{rows[0]?.id ?? ''}</strong>
        </span>
        <span>
          DOM Rows: <strong data-testid="rendered-dom-rows">{virtualItems.length}</strong>
        </span>
        <span>
          Selected: <strong data-testid="selected-count">{selectedCount}</strong>
        </span>
        <span>
          Filter Mode:{' '}
          <strong data-testid="filter-mode">
            {useExplicitCanGlobalFilter ? 'explicit' : 'auto'}
          </strong>
        </span>
        <span>
          Query: <strong data-testid="global-filter-value">{globalFilterValue}</strong>
        </span>
        <span>
          Sort:{' '}
          <strong data-testid="sort-state">
            {JSON.stringify(table.state.sorting)}
          </strong>
        </span>
        <span>
          Group:{' '}
          <strong data-testid="group-state">
            {table.state.grouping.join(',')}
          </strong>
        </span>
        <span>
          Expanded:{' '}
          <strong data-testid="expanded-state">
            {JSON.stringify(table.state.expanded)}
          </strong>
        </span>
      </div>

      {showFacetBar ? (
        <div className="facet-bar" data-testid="facet-bar">
          <label htmlFor="dept-filter-input">
            Department Filter:
            <input
              id="dept-filter-input"
              data-testid="dept-filter-input"
              type="text"
              placeholder="Filter department (e.g. eng)..."
              value={deptFilterValue}
              onChange={(e) => deptColumn?.setFilterValue(e.target.value)}
            />
          </label>
          <span>
            Dept Query:{' '}
            <strong data-testid="dept-filter-value">{deptFilterValue}</strong>
          </span>
          <span>
            Salary Range:{' '}
            <strong data-testid="salary-filter-value">
              {Array.isArray(salaryFilterValue)
                ? `${String(salaryFilterValue[0])}..${String(salaryFilterValue[1])}`
                : ''}
            </strong>
          </span>
          <span>
            Dept Facets:{' '}
            <strong
              data-testid="dept-facet-count"
              data-facet-checksum={deptFacetChecksum}
            >
              {deptFacetCount}
            </strong>
          </span>
          <span>
            Salary Facet Min..Max:{' '}
            <strong data-testid="salary-facet-minmax">
              {salaryFacetMinMax}
            </strong>
          </span>
        </div>
      ) : null}

      <div className="table-container" ref={tableContainerRef}>
        <table style={{ display: 'grid' }}>
          <thead style={{ display: 'grid', height: '34px' }}>
            {table.getHeaderGroups().map((headerGroup) => (
              <tr
                key={headerGroup.id}
                style={{ display: 'flex', height: '34px', width: '100%' }}
              >
                {headerGroup.headers.map((header) => {
                  const sorted = header.column.getIsSorted()
                  const canSort = header.column.getCanSort()
                  return (
                    <th
                      key={header.id}
                      data-testid={`header-${header.id}`}
                      className={canSort ? 'sortable' : ''}
                      onClick={
                        canSort
                          ? header.column.getToggleSortingHandler()
                          : undefined
                      }
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        height: '34px',
                        width: header.getSize(),
                      }}
                    >
                      <table.FlexRender header={header} />
                      {sorted === 'asc' ? ' ▲' : sorted === 'desc' ? ' ▼' : null}
                    </th>
                  )
                })}
              </tr>
            ))}
          </thead>
          <tbody
            style={{
              display: 'grid',
              height: `${rowVirtualizer.getTotalSize()}px`,
              position: 'relative',
            }}
          >
            {virtualItems.map((virtualRow) => {
              const row = rows[virtualRow.index]!
              const isGroupedRow = row.getIsGrouped()
              return (
                <tr
                  key={row.id}
                  data-testid="table-row"
                  data-row-id={row.id}
                  data-depth={row.depth}
                  className={isGroupedRow ? 'grouped-row' : undefined}
                  style={{
                    display: 'flex',
                    position: 'absolute',
                    transform: `translateY(${virtualRow.start}px)`,
                    height: '34px',
                    width: '100%',
                  }}
                >
                  {row.getAllCells().map((cell) => (
                    <td
                      key={cell.id}
                      data-col-id={cell.column.id}
                      data-aggregated={cell.getIsAggregated() ? '1' : undefined}
                      style={{
                        display: 'flex',
                        height: '34px',
                        width: cell.column.getSize(),
                      }}
                    >
                      {cell.getIsGrouped() ? (
                        <button
                          type="button"
                          className="expand-btn"
                          data-testid={`expand-btn-${row.id}`}
                          onClick={row.getToggleExpandedHandler()}
                        >
                          {row.getIsExpanded() ? '▼' : '▶'}{' '}
                          <table.FlexRender cell={cell} /> (
                          {row.subRows.length.toLocaleString('en-US')})
                        </button>
                      ) : cell.getIsAggregated() ? (
                        (() => {
                          const tAgg0 = performance.now()
                          const aggValue = cell.getValue()
                          const aggElapsed = performance.now() - tAgg0
                          marks.cellEvalMs += aggElapsed
                          marks.tableCoreMs += aggElapsed
                          return formatAggregatedValue(aggValue)
                        })()
                      ) : cell.getIsPlaceholder() ? null : (
                        <table.FlexRender cell={cell} />
                      )}
                    </td>
                  ))}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function DefaultBenchApp({
  rowCount,
  seed,
}: {
  rowCount: number
  seed: number
}) {
  const data = useMemo(
    () => generateEmployeeDataset(rowCount, seed),
    [rowCount, seed],
  )
  const [useExplicitCanGlobalFilter, setUseExplicitCanGlobalFilter] =
    useState(false)

  // Install capture-phase input listeners once so every real user keystroke/click
  // stamps performance.now() before React or TanStack Table work begins.
  useEffect(() => {
    const marks = ensurePerfMarks()
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'Shift' ||
        e.key === 'Control' ||
        e.key === 'Alt' ||
        e.key === 'Meta'
      ) {
        return
      }
      marks.inputStart = performance.now()
      marks.rowModelMs = 0
      marks.cellEvalMs = 0
      marks.actionMs = 0
      marks.selectionMs = 0
      marks.facetMs = 0
      marks.tableCoreMs = 0
    }
    const onClick = () => {
      marks.inputStart = performance.now()
      marks.rowModelMs = 0
      marks.cellEvalMs = 0
      marks.actionMs = 0
      marks.selectionMs = 0
      marks.facetMs = 0
      marks.tableCoreMs = 0
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('click', onClick, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('click', onClick, true)
    }
  }, [])

  const handleToggleFilterMode = useCallback(() => {
    setUseExplicitCanGlobalFilter((prev) => !prev)
  }, [])

  return (
    <VirtualEmployeeTable
      key={useExplicitCanGlobalFilter ? 'explicit' : 'auto'}
      data={data}
      useExplicitCanGlobalFilter={useExplicitCanGlobalFilter}
      onToggleFilterMode={handleToggleFilterMode}
    />
  )
}

// ---------------------------------------------------------------------------
// Dedicated 1,000,000-Row Virtualized Scroll Benchmark (?mode=scroll1m)
// ---------------------------------------------------------------------------

// Chromium caps element layout height at 33,554,428 px:
// 1,000,000 * 32 px = 32,000,000 px (natively scrollable end-to-end 0..999,999).
const SCROLL1M_ROW_HEIGHT = 32

const scroll1mFeatures = {
  columnVisibilityFeature,
  columnPinningFeature,
  rowSelectionFeature,
  rowPinningFeature,
  rowSortingFeature,
  columnSizingFeature,
  coreRowModel: createCoreRowModel(),
  sortedRowModel: createSortedRowModel(),
  sortFns: {
    alphanumeric: sortFn_alphanumeric,
    basic: sortFn_basic,
    text: sortFn_text,
  },
}

const filter1mFeatures = {
  ...scroll1mFeatures,
  columnFilteringFeature,
  globalFilteringFeature,
  filteredRowModel: createFilteredRowModel(),
  filterFns: {
    includesString: filterFn_includesString,
    inNumberRange: filterFn_inNumberRange,
  },
}

const scroll1mColumnHelper = createColumnHelper<
  typeof scroll1mFeatures,
  Scroll1mRow
>()

function ensureScrollPerf(): ScrollPerfMarks {
  if (!window.__scrollPerf) {
    window.__scrollPerf = {
      mountStart: 0,
      mountCommitEnd: 0,
      mountPaintEnd: 0,
      mountTableCoreMs: 0,
      scrollStart: 0,
      commitEnd: 0,
      paintEnd: 0,
      commitSeq: 0,
      paintSeq: 0,
      tableCoreMs: 0,
      topRowsMs: 0,
      bottomRowsMs: 0,
      pinRowsMs: 0,
      centerRowsMs: 0,
      actionMs: 0,
      onPaintResolve: null,
    }
  }
  return window.__scrollPerf
}

let scrollPaintChannel: MessageChannel | null = null
function getScrollPaintChannel(): MessageChannel {
  if (!scrollPaintChannel) {
    scrollPaintChannel = new MessageChannel()
    scrollPaintChannel.port1.onmessage = (event: MessageEvent<number>) => {
      const perf = ensureScrollPerf()
      const seq = event.data
      if (perf.commitSeq === seq) {
        const now = performance.now()
        perf.paintEnd = now
        perf.paintSeq = seq
        if (
          perf.mountPaintEnd === 0 &&
          perf.mountCommitEnd > 0 &&
          perf.mountStart > 0
        ) {
          perf.mountPaintEnd = now
          const mountEl = document.querySelector('[data-testid="mount-ms"]')
          if (mountEl) {
            mountEl.textContent = (now - perf.mountStart).toFixed(2)
          }
        }
        const resolver = perf.onPaintResolve
        if (resolver) {
          perf.onPaintResolve = null
          resolver(seq)
        }
      }
    }
  }
  return scrollPaintChannel
}

const PIN_BTN_STYLE: React.CSSProperties = {
  padding: '1px 5px',
  fontSize: '11px',
  lineHeight: '16px',
  border: '1px solid #cbd5e1',
  borderRadius: '3px',
  background: '#ffffff',
  cursor: 'pointer',
}

function Scroll1mTable({
  data,
  enableRowPinningControls = false,
  enableRowSelectionControls = false,
  enableRowSortingControls = false,
  enableFilteringControls = false,
}: {
  data: ReadonlyArray<Scroll1mRow>
  enableRowPinningControls?: boolean
  enableRowSelectionControls?: boolean
  enableRowSortingControls?: boolean
  enableFilteringControls?: boolean
}) {
  const columns = useMemo(() => {
    const baseCols = [
      scroll1mColumnHelper.accessor('id', {
        id: 'id',
        header: 'ID',
        size: 86,
        cell: (info) => `EMP-${info.getValue()}`,
      }),
      scroll1mColumnHelper.accessor('name', {
        id: 'name',
        header: 'Name',
        size: 130,
      }),
      scroll1mColumnHelper.accessor('dept', {
        id: 'dept',
        header: 'Dept',
        size: 110,
      }),
      scroll1mColumnHelper.accessor('region', {
        id: 'region',
        header: 'Region',
        size: 60,
      }),
      scroll1mColumnHelper.accessor('role', {
        id: 'role',
        header: 'Role',
        size: 82,
      }),
      scroll1mColumnHelper.accessor('city', {
        id: 'city',
        header: 'City',
        size: 84,
      }),
      scroll1mColumnHelper.accessor('status', {
        id: 'status',
        header: 'Status',
        size: 68,
      }),
      scroll1mColumnHelper.accessor('salary', {
        id: 'salary',
        header: 'Salary',
        size: 82,
        cell: (info) => `$${info.getValue().toLocaleString('en-US')}`,
      }),
      scroll1mColumnHelper.accessor('bonus', {
        id: 'bonus',
        header: 'Bonus',
        size: 68,
      }),
      scroll1mColumnHelper.accessor('age', {
        id: 'age',
        header: 'Age',
        size: 48,
      }),
      scroll1mColumnHelper.accessor('score', {
        id: 'score',
        header: 'Score',
        size: 62,
        sortFn: 'basic',
        cell: (info) => (info.getValue() / 100).toFixed(2),
      }),
      scroll1mColumnHelper.accessor('rating', {
        id: 'rating',
        header: 'Rating',
        size: 56,
        cell: (info) => (info.getValue() / 10).toFixed(1),
      }),
      scroll1mColumnHelper.accessor('tenure', {
        id: 'tenure',
        header: 'Tenure',
        size: 58,
      }),
      scroll1mColumnHelper.accessor('team', {
        id: 'team',
        header: 'Team',
        size: 74,
      }),
      scroll1mColumnHelper.accessor('notes', {
        id: 'notes',
        header: 'Notes',
        size: 180,
      }),
    ]

    if (enableRowSelectionControls) {
      return scroll1mColumnHelper.columns([
        scroll1mColumnHelper.display({
          id: 'select1m',
          size: 40,
          header: ({ table: t }) => {
            const p = ensureScrollPerf()
            const t0 = performance.now()
            const all = t.getIsAllRowsSelected()
            const some = t.getIsSomeRowsSelected()
            const dt = performance.now() - t0
            p.topRowsMs += dt
            p.tableCoreMs += dt
            return (
              <input
                type="checkbox"
                aria-label="Select all 1M rows"
                data-testid="select1m-all-checkbox"
                checked={all}
                ref={(el) => {
                  if (el) el.indeterminate = !all && some
                }}
                onChange={(e) => {
                  const perfNow = ensureScrollPerf()
                  const ts = performance.now()
                  t.toggleAllRowsSelected(e.target.checked)
                  const elapsed = performance.now() - ts
                  perfNow.actionMs += elapsed
                  perfNow.tableCoreMs += elapsed
                }}
              />
            )
          },
          cell: ({ row }) => {
            const checked = row.getIsSelected()
            return (
              <input
                type="checkbox"
                aria-label={`Select row ${row.id}`}
                data-testid={`select1m-row-${row.id}`}
                checked={checked}
                onChange={(e) => {
                  const perfNow = ensureScrollPerf()
                  const ts = performance.now()
                  row.toggleSelected(e.target.checked)
                  const elapsed = performance.now() - ts
                  perfNow.actionMs += elapsed
                  perfNow.tableCoreMs += elapsed
                }}
              />
            )
          },
        }),
        ...baseCols,
      ])
    }

    if (!enableRowPinningControls) {
      return scroll1mColumnHelper.columns(baseCols)
    }

    return scroll1mColumnHelper.columns([
      scroll1mColumnHelper.display({
        id: 'pinActions',
        header: 'Pin',
        size: 86,
        cell: ({ row }) => {
          const pinnedPos = row.getIsPinned()
          if (pinnedPos) {
            return (
              <button
                type="button"
                data-testid={`unpin-btn-${row.id}`}
                style={PIN_BTN_STYLE}
                onClick={() => {
                  const p = ensureScrollPerf()
                  const t0 = performance.now()
                  row.pin(false)
                  const dt = performance.now() - t0
                  p.actionMs += dt
                  p.tableCoreMs += dt
                }}
              >
                Unpin
              </button>
            )
          }
          return (
            <span style={{ display: 'inline-flex', gap: '4px' }}>
              <button
                type="button"
                data-testid={`pin-top-btn-${row.id}`}
                style={PIN_BTN_STYLE}
                onClick={() => {
                  const p = ensureScrollPerf()
                  const t0 = performance.now()
                  row.pin('top')
                  const dt = performance.now() - t0
                  p.actionMs += dt
                  p.tableCoreMs += dt
                }}
              >
                Top
              </button>
              <button
                type="button"
                data-testid={`pin-bottom-btn-${row.id}`}
                style={PIN_BTN_STYLE}
                onClick={() => {
                  const p = ensureScrollPerf()
                  const t0 = performance.now()
                  row.pin('bottom')
                  const dt = performance.now() - t0
                  p.actionMs += dt
                  p.tableCoreMs += dt
                }}
              >
                Bot
              </button>
            </span>
          )
        },
      }),
      ...baseCols,
    ])
  }, [enableRowPinningControls, enableRowSelectionControls])

  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const hasInteractiveControls =
    enableRowPinningControls ||
    enableRowSelectionControls ||
    enableRowSortingControls ||
    enableFilteringControls

  useEffect(() => {
    if (!hasInteractiveControls) return
    const onClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null
      if (!target?.closest('button, input[type="checkbox"]')) return
      const p = ensureScrollPerf()
      p.scrollStart = performance.now()
      p.commitEnd = 0
      p.paintEnd = 0
      p.tableCoreMs = 0
      p.topRowsMs = 0
      p.bottomRowsMs = 0
      p.pinRowsMs = 0
      p.centerRowsMs = 0
      p.actionMs = 0
    }
    window.addEventListener('click', onClick, true)
    return () => window.removeEventListener('click', onClick, true)
  }, [hasInteractiveControls])

  const perf = ensureScrollPerf()
  const isMountRender = perf.mountPaintEnd === 0
  let frameCoreMs = 0

  const tUseTable0 = performance.now()
  const table = useTable(
    {
      features: enableFilteringControls
        ? (filter1mFeatures as unknown as typeof scroll1mFeatures)
        : scroll1mFeatures,
      columns,
      data,
      initialState: {
        columnPinning: {
          start: enableRowPinningControls
            ? ['pinActions', 'id', 'name']
            : enableRowSelectionControls
              ? ['select1m', 'id', 'name']
              : ['id', 'name'],
          end: ['notes'],
        },
      },
    },
    (state) => state,
  )
  if (isMountRender) {
    frameCoreMs += performance.now() - tUseTable0
  }

  useEffect(() => {
    if (!enableRowSelectionControls) return
    const w = window as unknown as {
      __select1mInspect?: () => {
        flatRowsLazy: boolean
        rowsByIdLazy: boolean
        selectedKeyCount: number
        isAllSelected: boolean
        isSomeSelected: boolean
      }
    }
    w.__select1mInspect = () => {
      const core = table.getCoreRowModel()
      const sel = (table.state as { rowSelection?: Record<string, boolean> })
        .rowSelection
      return {
        flatRowsLazy:
          typeof Object.getOwnPropertyDescriptor(core, 'flatRows')?.get ===
          'function',
        rowsByIdLazy:
          typeof Object.getOwnPropertyDescriptor(core, 'rowsById')?.get ===
          'function',
        selectedKeyCount: sel ? Object.keys(sel).length : 0,
        isAllSelected: table.getIsAllRowsSelected(),
        isSomeSelected: table.getIsSomeRowsSelected(),
      }
    }
    return () => {
      delete w.__select1mInspect
    }
  }, [enableRowSelectionControls, table])

  useEffect(() => {
    if (!enableRowSortingControls) return
    const w = window as unknown as {
      __sort1mInspect?: () => {
        flatRowsLazy: boolean
        rowsByIdLazy: boolean
        sortedFlatRowsLazy: boolean
        sortedRowsByIdLazy: boolean
        sortingJson: string
      }
    }
    w.__sort1mInspect = () => {
      const core = table.getCoreRowModel()
      const sorted = table.getSortedRowModel()
      return {
        flatRowsLazy:
          typeof Object.getOwnPropertyDescriptor(core, 'flatRows')?.get ===
          'function',
        rowsByIdLazy:
          typeof Object.getOwnPropertyDescriptor(core, 'rowsById')?.get ===
          'function',
        sortedFlatRowsLazy:
          typeof Object.getOwnPropertyDescriptor(sorted, 'flatRows')?.get ===
          'function',
        sortedRowsByIdLazy:
          typeof Object.getOwnPropertyDescriptor(sorted, 'rowsById')?.get ===
          'function',
        sortingJson: JSON.stringify(table.state.sorting ?? []),
      }
    }
    return () => {
      delete w.__sort1mInspect
    }
  }, [enableRowSortingControls, table])

  const filterTable = table as unknown as {
    setColumnFilters: (
      filters: Array<{ id: string; value: unknown }>,
    ) => void
    resetColumnFilters: (defaultState?: boolean) => void
    setGlobalFilter: (val: string) => void
    getFilteredRowModel: () => {
      rows: ReadonlyArray<unknown>
      flatRows: unknown
      rowsById: unknown
    }
    state: {
      columnFilters?: Array<{ id: string; value: unknown }>
      globalFilter?: string
    }
  }

  useEffect(() => {
    if (!enableFilteringControls) return
    const w = window as unknown as {
      __filter1mInspect?: () => {
        flatRowsLazy: boolean
        rowsByIdLazy: boolean
        filteredFlatRowsLazy: boolean
        filteredRowsByIdLazy: boolean
        columnFiltersJson: string
        globalFilter: string
      }
    }
    w.__filter1mInspect = () => {
      const core = table.getCoreRowModel()
      const filtered = filterTable.getFilteredRowModel()
      return {
        flatRowsLazy:
          typeof Object.getOwnPropertyDescriptor(core, 'flatRows')?.get ===
          'function',
        rowsByIdLazy:
          typeof Object.getOwnPropertyDescriptor(core, 'rowsById')?.get ===
          'function',
        filteredFlatRowsLazy:
          typeof Object.getOwnPropertyDescriptor(filtered, 'flatRows')?.get ===
          'function',
        filteredRowsByIdLazy:
          typeof Object.getOwnPropertyDescriptor(filtered, 'rowsById')?.get ===
          'function',
        columnFiltersJson: JSON.stringify(
          filterTable.state.columnFilters ?? [],
        ),
        globalFilter: String(filterTable.state.globalFilter ?? ''),
      }
    }
    return () => {
      delete w.__filter1mInspect
    }
  }, [enableFilteringControls, table, filterTable])

  let topRows: ReturnType<typeof table.getTopRows> = []
  let bottomRows: ReturnType<typeof table.getBottomRows> = []
  let rows: ReturnType<typeof table.getCenterRows>

  if (enableRowPinningControls) {
    const tTop0 = performance.now()
    topRows = table.getTopRows()
    const topElapsed = performance.now() - tTop0

    const tCenter0 = performance.now()
    rows = table.getCenterRows()
    const centerElapsed = performance.now() - tCenter0

    const tBottom0 = performance.now()
    bottomRows = table.getBottomRows()
    const bottomElapsed = performance.now() - tBottom0

    const pinElapsed = topElapsed + bottomElapsed
    perf.topRowsMs += topElapsed
    perf.bottomRowsMs += bottomElapsed
    perf.pinRowsMs += pinElapsed
    perf.centerRowsMs += centerElapsed
    frameCoreMs += pinElapsed + centerElapsed
  } else {
    const tRows0 = performance.now()
    rows = table.getCenterRows()
    const rowsElapsed = performance.now() - tRows0
    perf.centerRowsMs += rowsElapsed
    frameCoreMs += rowsElapsed
  }

  const rowVirtualizer = useVirtualizer<HTMLDivElement, HTMLTableRowElement>({
    count: rows.length,
    estimateSize: () => SCROLL1M_ROW_HEIGHT,
    getScrollElement: () => scrollContainerRef.current,
    overscan: 5,
  })

  const virtualItems = rowVirtualizer.getVirtualItems()

  const preparePinnedRows = (pinnedList: typeof topRows) =>
    pinnedList.map((row) => {
      const tRow0 = performance.now()
      const isSelected = row.getIsSelected()
      const visibleCells = row.getVisibleCells()
      const cellContexts = new Array<
        ReturnType<(typeof visibleCells)[number]['getContext']>
      >(visibleCells.length)
      for (let i = 0; i < visibleCells.length; i++) {
        const cell = visibleCells[i]!
        cellContexts[i] = cell.getContext()
        cell.getValue()
      }
      frameCoreMs += performance.now() - tRow0
      return { row, isSelected, visibleCells, cellContexts }
    })

  const renderedTopRows =
    enableRowPinningControls && topRows.length > 0
      ? preparePinnedRows(topRows)
      : []
  const renderedBottomRows =
    enableRowPinningControls && bottomRows.length > 0
      ? preparePinnedRows(bottomRows)
      : []

  let firstVisibleRowId = ''
  let lastVisibleRowId = ''
  let cellChecksum = ''

  const renderedRows = virtualItems.map((virtualRow, idx) => {
    const row = rows[virtualRow.index]!
    const tRow0 = performance.now()
    const isSelected = row.getIsSelected()
    const visibleCells = row.getVisibleCells()
    const cellContexts = new Array<
      ReturnType<(typeof visibleCells)[number]['getContext']>
    >(visibleCells.length)
    const isBoundaryRow = idx === 0 || idx === virtualItems.length - 1
    const boundaryVals = isBoundaryRow
      ? new Array<string>(visibleCells.length)
      : null

    for (let i = 0; i < visibleCells.length; i++) {
      const cell = visibleCells[i]!
      const ctx = cell.getContext()
      cellContexts[i] = ctx
      const val = cell.getValue()
      if (boundaryVals) {
        boundaryVals[i] = `${cell.column.id}=${String(val)}`
      }
    }
    frameCoreMs += performance.now() - tRow0

    if (idx === 0) {
      firstVisibleRowId = row.id
      if (boundaryVals) {
        cellChecksum = `${row.id}:${boundaryVals.join(',')}`
      }
    }
    if (idx === virtualItems.length - 1) {
      lastVisibleRowId = row.id
      if (boundaryVals) {
        const lastPart = `${row.id}:${boundaryVals.join(',')}`
        cellChecksum =
          idx === 0 ? `${lastPart}||${lastPart}` : `${cellChecksum}||${lastPart}`
      }
    }

    return { virtualRow, row, isSelected, visibleCells, cellContexts }
  })

  perf.tableCoreMs += frameCoreMs
  if (isMountRender) {
    perf.mountTableCoreMs += frameCoreMs
  }

  useLayoutEffect(() => {
    const seq = ++perf.commitSeq
    const now = performance.now()
    perf.commitEnd = now
    if (perf.mountPaintEnd === 0 && virtualItems.length > 0) {
      perf.mountCommitEnd = now
    }
    const channel = getScrollPaintChannel()
    requestAnimationFrame(() => {
      channel.port2.postMessage(seq)
    })
  })

  const handleResetPinning = useCallback(() => {
    const p = ensureScrollPerf()
    const t0 = performance.now()
    table.resetRowPinning(true)
    const dt = performance.now() - t0
    p.actionMs += dt
    p.tableCoreMs += dt
  }, [table])

  const handleClearSelection = useCallback(() => {
    const p = ensureScrollPerf()
    const t0 = performance.now()
    table.toggleAllRowsSelected(false)
    const dt = performance.now() - t0
    p.actionMs += dt
    p.tableCoreMs += dt
  }, [table])

  const handleResetSorting = useCallback(() => {
    const p = ensureScrollPerf()
    const t0 = performance.now()
    table.resetSorting(true)
    const dt = performance.now() - t0
    p.actionMs += dt
    p.tableCoreMs += dt
  }, [table])

  const runFilterAction = useCallback((fn: () => void) => {
    const p = ensureScrollPerf()
    const t0 = performance.now()
    fn()
    const dt = performance.now() - t0
    p.actionMs += dt
    p.tableCoreMs += dt
  }, [])

  const handleFilterDeptEng = useCallback(() => {
    runFilterAction(() =>
      filterTable.setColumnFilters([{ id: 'dept', value: 'eng' }]),
    )
  }, [filterTable, runFilterAction])

  const handleFilterDeptAndSalary = useCallback(() => {
    runFilterAction(() =>
      filterTable.setColumnFilters([
        { id: 'dept', value: 'eng' },
        { id: 'salary', value: [120000, 180000] },
      ]),
    )
  }, [filterTable, runFilterAction])

  const handleClearColFilters = useCallback(() => {
    runFilterAction(() => filterTable.resetColumnFilters(true))
  }, [filterTable, runFilterAction])

  const handleGlobalAli = useCallback(() => {
    runFilterAction(() => filterTable.setGlobalFilter('ali'))
  }, [filterTable, runFilterAction])

  const handleGlobalAliceC = useCallback(() => {
    runFilterAction(() => filterTable.setGlobalFilter('alice c'))
  }, [filterTable, runFilterAction])

  const handleClearGlobal = useCallback(() => {
    runFilterAction(() => filterTable.setGlobalFilter(''))
  }, [filterTable, runFilterAction])

  const pinnedTopIds = enableRowPinningControls
    ? topRows.map((r) => r.id).join(',')
    : ''
  const pinnedBottomIds = enableRowPinningControls
    ? bottomRows.map((r) => r.id).join(',')
    : ''
  const sort1mStateJson = enableRowSortingControls
    ? JSON.stringify(table.state.sorting ?? [])
    : '[]'
  const filter1mStateJson = enableFilteringControls
    ? JSON.stringify({
        c: filterTable.state.columnFilters ?? [],
        g: filterTable.state.globalFilter ?? '',
      })
    : '{}'
  let select1mAllState = 'none'
  if (enableRowSelectionControls) {
    const tSel0 = performance.now()
    const isAll = table.getIsAllRowsSelected()
    const isSome = table.getIsSomeRowsSelected()
    const selDt = performance.now() - tSel0
    perf.bottomRowsMs += selDt
    perf.tableCoreMs += selDt
    select1mAllState = isAll ? 'all' : isSome ? 'some' : 'none'
  }
  const visibleSelectedIds = enableRowSelectionControls
    ? renderedRows
        .filter((r) => r.isSelected)
        .map((r) => r.row.id)
        .join(',')
    : ''

  return (
    <div
      className="app"
      data-testid={
        enableRowPinningControls
          ? 'pin1m-ready'
          : enableRowSelectionControls
            ? 'select1m-ready'
            : enableRowSortingControls
              ? 'sort1m-ready'
              : enableFilteringControls
                ? 'filter1m-ready'
                : 'scroll1m-ready'
      }
    >
      {enableRowPinningControls ? (
        <div className="toolbar">
          <button
            type="button"
            data-testid="reset-pinning-btn"
            onClick={handleResetPinning}
          >
            Reset Pinning
          </button>
          <span>
            Pinned Top:{' '}
            <strong data-testid="pinned-top-ids">{pinnedTopIds}</strong>
          </span>
          <span>
            Pinned Bottom:{' '}
            <strong data-testid="pinned-bottom-ids">{pinnedBottomIds}</strong>
          </span>
        </div>
      ) : null}
      {enableRowSelectionControls ? (
        <div className="toolbar">
          <button
            type="button"
            data-testid="clear-selection-btn"
            onClick={handleClearSelection}
          >
            Clear Selection (toggleAll false)
          </button>
          <span>
            Header State:{' '}
            <strong data-testid="select1m-all-state">{select1mAllState}</strong>
          </span>
          <span>
            Visible Selected:{' '}
            <strong data-testid="select1m-visible-selected">
              {visibleSelectedIds}
            </strong>
          </span>
        </div>
      ) : null}
      {enableRowSortingControls ? (
        <div className="toolbar">
          <button
            type="button"
            data-testid="reset-sort-btn"
            onClick={handleResetSorting}
          >
            Reset Sort
          </button>
          <span>
            Sort State:{' '}
            <strong data-testid="sort1m-state">{sort1mStateJson}</strong>
          </span>
        </div>
      ) : null}
      {enableFilteringControls ? (
        <div className="toolbar">
          <button
            type="button"
            data-testid="filter1m-dept-eng"
            onClick={handleFilterDeptEng}
          >
            Dept: eng
          </button>
          <button
            type="button"
            data-testid="filter1m-dept-salary"
            onClick={handleFilterDeptAndSalary}
          >
            Dept+Salary
          </button>
          <button
            type="button"
            data-testid="filter1m-clear-col"
            onClick={handleClearColFilters}
          >
            Clear Col
          </button>
          <button
            type="button"
            data-testid="filter1m-global-ali"
            onClick={handleGlobalAli}
          >
            Global: ali
          </button>
          <button
            type="button"
            data-testid="filter1m-global-alice-c"
            onClick={handleGlobalAliceC}
          >
            Global: alice c
          </button>
          <button
            type="button"
            data-testid="filter1m-clear-global"
            onClick={handleClearGlobal}
          >
            Clear Global
          </button>
          <span>
            Filter State:{' '}
            <strong data-testid="filter1m-state">{filter1mStateJson}</strong>
          </span>
        </div>
      ) : null}

      <div className="status-bar">
        <span>
          Total Rows: <strong data-testid="row-count">{rows.length}</strong>
        </span>
        <span>
          Mount (ms): <strong data-testid="mount-ms">0.00</strong>
        </span>
        <span>
          Visible Rows:{' '}
          <strong data-testid="visible-row-count">{virtualItems.length}</strong>
        </span>
        <span>
          First Row:{' '}
          <strong data-testid="first-visible-row-id">{firstVisibleRowId}</strong>
        </span>
        <span>
          Last Row:{' '}
          <strong data-testid="last-visible-row-id">{lastVisibleRowId}</strong>
        </span>
        <span>
          Checksum:{' '}
          <strong className="scroll1m-checksum" data-testid="cell-checksum">
            {cellChecksum}
          </strong>
        </span>
      </div>

      {enableRowPinningControls && renderedTopRows.length > 0 ? (
        <div
          style={{
            overflowX: 'hidden',
            background: '#fefce8',
            border: '1px solid #fde047',
            borderRadius: '4px',
            marginBottom: '4px',
          }}
        >
          <table style={{ display: 'grid' }}>
            <tbody style={{ display: 'grid' }}>
              {renderedTopRows.map(({ row, visibleCells, cellContexts }) => (
                <tr
                  key={row.id}
                  data-testid="pinned-top-row"
                  data-row-id={row.id}
                  style={{
                    display: 'flex',
                    height: `${SCROLL1M_ROW_HEIGHT}px`,
                    width: '100%',
                    background: '#fef9c3',
                  }}
                >
                  {visibleCells.map((cell, cIdx) => {
                    const pinned = cell.column.getIsPinned()
                    return (
                      <td
                        key={cell.id}
                        data-col-id={cell.column.id}
                        data-pinned={pinned || undefined}
                        style={{
                          display: 'flex',
                          height: `${SCROLL1M_ROW_HEIGHT}px`,
                          width: cell.column.getSize(),
                          background: 'transparent',
                        }}
                      >
                        {flexRender(
                          cell.column.columnDef.cell,
                          cellContexts[cIdx]!,
                        )}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <div
        className="scroll1m-container"
        data-testid="scroll-container"
        ref={scrollContainerRef}
        style={enableRowPinningControls ? { height: '540px' } : undefined}
      >
        <table style={{ display: 'grid' }}>
          <thead
            style={{
              display: 'grid',
              height: `${SCROLL1M_ROW_HEIGHT}px`,
            }}
          >
            {table.getHeaderGroups().map((headerGroup) => (
              <tr
                key={headerGroup.id}
                style={{
                  display: 'flex',
                  height: `${SCROLL1M_ROW_HEIGHT}px`,
                  width: '100%',
                }}
              >
                {headerGroup.headers.map((header) => {
                  const pinned = header.column.getIsPinned()
                  const sortDir = enableRowSortingControls
                    ? header.column.getIsSorted()
                    : false
                  return (
                    <th
                      key={header.id}
                      data-testid={`header-${header.id}`}
                      data-pinned={pinned || undefined}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        height: `${SCROLL1M_ROW_HEIGHT}px`,
                        width: header.getSize(),
                      }}
                    >
                      {enableRowSortingControls && header.column.getCanSort() ? (
                        <button
                          type="button"
                          data-testid={`sort1m-btn-${header.id}`}
                          style={{
                            ...PIN_BTN_STYLE,
                            border: 'none',
                            background: 'transparent',
                            fontWeight: 600,
                            padding: 0,
                          }}
                          onClick={(e) => {
                            const p = ensureScrollPerf()
                            const t0 = performance.now()
                            header.column.getToggleSortingHandler()?.(e)
                            const dt = performance.now() - t0
                            p.actionMs += dt
                            p.tableCoreMs += dt
                          }}
                        >
                          {flexRender(
                            header.column.columnDef.header,
                            header.getContext(),
                          )}
                          {sortDir === 'asc'
                            ? ' ↑'
                            : sortDir === 'desc'
                              ? ' ↓'
                              : ''}
                        </button>
                      ) : (
                        flexRender(
                          header.column.columnDef.header,
                          header.getContext(),
                        )
                      )}
                    </th>
                  )
                })}
              </tr>
            ))}
          </thead>
          <tbody
            style={{
              display: 'grid',
              height: `${rowVirtualizer.getTotalSize()}px`,
              position: 'relative',
            }}
          >
            {renderedRows.map(
              ({ virtualRow, row, isSelected, visibleCells, cellContexts }) => (
                <tr
                  key={row.id}
                  data-testid="scroll1m-row"
                  data-row-id={row.id}
                  className={isSelected ? 'selected-row' : undefined}
                  style={{
                    display: 'flex',
                    position: 'absolute',
                    transform: `translateY(${virtualRow.start}px)`,
                    height: `${SCROLL1M_ROW_HEIGHT}px`,
                    width: '100%',
                  }}
                >
                  {visibleCells.map((cell, cIdx) => {
                    const pinned = cell.column.getIsPinned()
                    return (
                      <td
                        key={cell.id}
                        data-col-id={cell.column.id}
                        data-pinned={pinned || undefined}
                        style={{
                          display: 'flex',
                          height: `${SCROLL1M_ROW_HEIGHT}px`,
                          width: cell.column.getSize(),
                        }}
                      >
                        {flexRender(
                          cell.column.columnDef.cell,
                          cellContexts[cIdx]!,
                        )}
                      </td>
                    )
                  })}
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>

      {enableRowPinningControls && renderedBottomRows.length > 0 ? (
        <div
          style={{
            overflowX: 'hidden',
            background: '#f0f9ff',
            border: '1px solid #7dd3fc',
            borderRadius: '4px',
            marginTop: '4px',
          }}
        >
          <table style={{ display: 'grid' }}>
            <tbody style={{ display: 'grid' }}>
              {renderedBottomRows.map(({ row, visibleCells, cellContexts }) => (
                <tr
                  key={row.id}
                  data-testid="pinned-bottom-row"
                  data-row-id={row.id}
                  style={{
                    display: 'flex',
                    height: `${SCROLL1M_ROW_HEIGHT}px`,
                    width: '100%',
                    background: '#e0f2fe',
                  }}
                >
                  {visibleCells.map((cell, cIdx) => {
                    const pinned = cell.column.getIsPinned()
                    return (
                      <td
                        key={cell.id}
                        data-col-id={cell.column.id}
                        data-pinned={pinned || undefined}
                        style={{
                          display: 'flex',
                          height: `${SCROLL1M_ROW_HEIGHT}px`,
                          width: cell.column.getSize(),
                          background: 'transparent',
                        }}
                      >
                        {flexRender(
                          cell.column.columnDef.cell,
                          cellContexts[cIdx]!,
                        )}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  )
}

function Scroll1mBenchmarkRoot({
  rowCount,
  seed,
  deferMount,
  enableRowPinningControls = false,
  enableRowSelectionControls = false,
  enableRowSortingControls = false,
  enableFilteringControls = false,
}: {
  rowCount: number
  seed: number
  deferMount: boolean
  enableRowPinningControls?: boolean
  enableRowSelectionControls?: boolean
  enableRowSortingControls?: boolean
  enableFilteringControls?: boolean
}) {
  const data = useMemo(
    () => generateScroll1mDataset(rowCount, seed),
    [rowCount, seed],
  )

  const [mounted, setMounted] = useState(() => {
    const perf = ensureScrollPerf()
    if (!deferMount) {
      perf.mountStart = performance.now()
      perf.mountCommitEnd = 0
      perf.mountPaintEnd = 0
      perf.mountTableCoreMs = 0
      perf.tableCoreMs = 0
      perf.topRowsMs = 0
      perf.bottomRowsMs = 0
      perf.pinRowsMs = 0
      perf.centerRowsMs = 0
      perf.actionMs = 0
      perf.commitSeq = 0
      perf.paintSeq = 0
      return true
    }
    return false
  })

  const handleMountTable = useCallback(() => {
    const perf = ensureScrollPerf()
    perf.mountStart = performance.now()
    perf.mountCommitEnd = 0
    perf.mountPaintEnd = 0
    perf.mountTableCoreMs = 0
    perf.tableCoreMs = 0
    perf.topRowsMs = 0
    perf.bottomRowsMs = 0
    perf.pinRowsMs = 0
    perf.centerRowsMs = 0
    perf.actionMs = 0
    perf.commitSeq = 0
    perf.paintSeq = 0
    setMounted(true)
  }, [])

  if (!mounted) {
    return (
      <div className="app" data-testid="data-ready" data-rows={data.length}>
        <div className="toolbar">
          <button
            type="button"
            data-testid="mount-table-btn"
            onClick={handleMountTable}
          >
            Mount {data.length.toLocaleString('en-US')}-Row Table
          </button>
          <span>
            Dataset ready: <strong>{data.length.toLocaleString('en-US')}</strong>{' '}
            rows (seed {seed})
          </span>
        </div>
      </div>
    )
  }

  return (
    <Scroll1mTable
      data={data}
      enableRowPinningControls={enableRowPinningControls}
      enableRowSelectionControls={enableRowSelectionControls}
      enableRowSortingControls={enableRowSortingControls}
      enableFilteringControls={enableFilteringControls}
    />
  )
}

export function App() {
  const { mode, rowCount, seed, deferMount, customId } = useMemo(
    () => parseQueryConfig(),
    [],
  )

  if (mode === 'select1m_audit') {
    return <Select1mBench rowCount={rowCount} customId={customId} />
  }
  if (mode === 'facet1m') {
    return <Facet1mBench rowCount={rowCount} />
  }
  if (mode === 'group1m') {
    return <Group1mBench rowCount={rowCount} />
  }
  if (mode === 'combo1m') {
    return <Combo1mBench rowCount={rowCount} />
  }
  if (mode === 'react60fps') {
    return <React60fpsBench />
  }

  if (
    mode === 'scroll1m' ||
    mode === 'pin1m' ||
    mode === 'select1m' ||
    mode === 'sort1m' ||
    mode === 'filter1m'
  ) {
    return (
      <Scroll1mBenchmarkRoot
        rowCount={rowCount}
        seed={seed}
        deferMount={deferMount}
        enableRowPinningControls={mode === 'pin1m'}
        enableRowSelectionControls={mode === 'select1m'}
        enableRowSortingControls={mode === 'sort1m'}
        enableFilteringControls={mode === 'filter1m'}
      />
    )
  }

  if (mode === 'resize100c') {
    return <Resize100cBench rowCount={rowCount} />
  }

  return <DefaultBenchApp rowCount={rowCount} seed={seed} />
}
