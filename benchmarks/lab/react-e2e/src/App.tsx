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
  columnSizingFeature,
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
  globalFilteringFeature,
  rowAggregationFeature,
  rowExpandingFeature,
  rowSelectionFeature,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_basic,
  sortFn_datetime,
  sortFn_text,
  useTable,
} from '@tanstack/react-table'
import { useVirtualizer } from '@tanstack/react-virtual'
import { generateEmployeeDataset } from './dataset'
import type { EmployeeRow } from './dataset'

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

declare global {
  interface Window {
    __perfMarks: BenchPerfMarks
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

function parseQueryConfig(): { rowCount: number; seed: number } {
  const params = new URLSearchParams(window.location.search)
  const rawRows = Number.parseInt(params.get('rows') ?? '', 10)
  const rawSeed = Number.parseInt(params.get('seed') ?? '', 10)
  return {
    rowCount: Number.isFinite(rawRows) && rawRows > 0 ? rawRows : 100_000,
    seed: Number.isFinite(rawSeed) ? rawSeed : 20260401,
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

export function App() {
  const { rowCount, seed } = useMemo(() => parseQueryConfig(), [])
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
