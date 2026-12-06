import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  columnFilteringFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  createCoreRowModel,
  createFilteredRowModel,
  createSortedRowModel,
  filterFns,
  globalFilteringFeature,
  rowSelectionFeature,
  rowSortingFeature,
  sortFns,
  tableFeatures,
  useTable,
} from '@tanstack/react-table'
import { cellSelectionFeature } from '@tanstack/table-core/spreadsheet'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { CellSelectionDirection } from '@tanstack/table-core/spreadsheet'
import type { ColumnDef } from '@tanstack/react-table'

export type KbScenario =
  | 'kbd_global_filter'
  | 'kbd_col_filter'
  | 'kbd_sort_toggle'
  | 'kbd_cell_nav'
  | 'kbd_row_select'

export interface KeyboardPerf {
  mountStart: number
  mountCommitEnd: number
  mountPaintEnd: number
  keyStart: number
  commitEnd: number
  paintEnd: number
  paintSeq: number
  renderCount: number
  lastKey: string
}

declare global {
  interface Window {
    __kbPerf?: KeyboardPerf
    __kbInspect?: () => Record<string, unknown>
  }
}

export interface KeyboardRow {
  id: number
  name: string
  email: string
  status: string
  region: string
  score: number
  notes: string | null
  amount: number
}

const ROW_COUNT = 100_000
const ROW_HEIGHT = 32
const OVERSCAN = 3
const CELL_NAV_START_INDEX = 80_000

const NAME_PREFIXES = [
  'alpha',
  'alpo',
  'beta',
  'gamma',
  'delta',
  'omega',
  'sigma',
  'zeta',
  'nova',
  'apex',
  'echo',
  'kilo',
  'lima',
  'oscar',
  'prism',
  'pulse',
  'quix',
  'ruby',
  'volt',
  'zero',
] as const

const EMAIL_NAMES = [
  'Åsa',
  'Élodie',
  'Müller',
  'İstanbul',
  '张伟',
  'alice',
  'bob',
  'carol',
  'dave',
  'erin',
  'frank',
  'grace',
  'heidi',
  'ivan',
  'judy',
  'karl',
] as const

const EMAIL_DOMAINS = [
  'acme.dev',
  'corp.io',
  'globex.net',
  'initech.org',
  'northstar.io',
  'vertex.co',
] as const

const STATUS_VALUES = [
  'Active',
  'Pending',
  'Archived',
  'Backlog',
  'Review',
  'Blocked',
  'Paused',
  'Escalated',
  'Closed',
  'Verified',
  'Onboarding',
  'Suspended',
] as const

const REGION_VALUES = [
  'US-East',
  'US-West',
  'US-Central',
  'CA-East',
  'CA-West',
  'EU-North',
  'EU-West',
  'EU-Central',
  'EU-South',
  'UK-South',
  'AP-East',
  'AP-South',
  'AP-Northeast',
  'AP-Southeast',
  'AU-East',
  'NZ-North',
  'SA-East',
  'SA-West',
  'ME-Central',
  'AF-South',
  'AF-North',
  'Nordics',
  'Benelux',
  'DACH',
] as const

function createRng(seed: number): () => number {
  let s = seed | 0
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function generateKeyboardDataset(count: number): Array<KeyboardRow> {
  const rng = createRng(90001)
  const out = new Array<KeyboardRow>(count)
  for (let i = 0; i < count; i++) {
    const hash = Math.floor(rng() * 1_679_616)
      .toString(36)
      .padStart(4, '0')
    const prefix = NAME_PREFIXES[Math.floor(rng() * NAME_PREFIXES.length)]!
    const emailName = EMAIL_NAMES[Math.floor(rng() * EMAIL_NAMES.length)]!
    const domain = EMAIL_DOMAINS[Math.floor(rng() * EMAIL_DOMAINS.length)]!
    const status = STATUS_VALUES[Math.floor(rng() * STATUS_VALUES.length)]!
    const region = REGION_VALUES[Math.floor(rng() * REGION_VALUES.length)]!
    const score = Math.round(rng() * 100_000) / 100
    const amount = Math.floor(rng() * 1_000_000)

    let notes: string | null = null
    if (i >= 50_000) {
      const mod = i & 3
      if (mod === 0) {
        notes = `tag-priority-${i % 97}`
      } else if (mod === 1) {
        notes = `tag-review-${i % 89}`
      } else if (mod === 2) {
        notes = `task-follow-${i % 83}`
      } else {
        notes = `memo-audit-${i % 79}`
      }
    }

    out[i] = {
      id: i,
      name: `User_${hash}_${prefix}_${i}`,
      email: `${emailName}.${i % 997}@${domain}`,
      status,
      region,
      score,
      notes,
      amount,
    }
  }
  return out
}

function ensurePerf(): KeyboardPerf {
  if (!window.__kbPerf) {
    window.__kbPerf = {
      mountStart: performance.now(),
      mountCommitEnd: 0,
      mountPaintEnd: 0,
      keyStart: 0,
      commitEnd: 0,
      paintEnd: 0,
      paintSeq: 0,
      renderCount: 0,
      lastKey: '',
    }
  }
  return window.__kbPerf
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

function useKeyDownCapture(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const perf = ensurePerf()
      perf.keyStart = performance.now()
      perf.lastKey = e.key
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [])
}

function parseScenario(): KbScenario {
  const params = new URLSearchParams(window.location.search)
  const raw = params.get('scenario')
  if (raw === 'kbd_col_filter') return 'kbd_col_filter'
  if (raw === 'kbd_sort_toggle') return 'kbd_sort_toggle'
  if (raw === 'kbd_cell_nav') return 'kbd_cell_nav'
  if (raw === 'kbd_row_select') return 'kbd_row_select'
  return 'kbd_global_filter'
}

// =============================================================================
// Feature Bundles
// =============================================================================

const filterSortFeatures = tableFeatures({
  columnFilteringFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  globalFilteringFeature,
  rowSortingFeature,
  coreRowModel: createCoreRowModel(),
  filteredRowModel: createFilteredRowModel(),
  sortedRowModel: createSortedRowModel(),
  filterFns,
  sortFns,
})

const cellNavFeatures = tableFeatures({
  cellSelectionFeature,
  columnFilteringFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  rowSortingFeature,
  coreRowModel: createCoreRowModel(),
  filteredRowModel: createFilteredRowModel(),
  sortedRowModel: createSortedRowModel(),
  filterFns,
  sortFns,
})

const rowSelectFeatures = tableFeatures({
  rowSelectionFeature,
  columnFilteringFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  rowSortingFeature,
  coreRowModel: createCoreRowModel(),
  filteredRowModel: createFilteredRowModel(),
  sortedRowModel: createSortedRowModel(),
  filterFns,
  sortFns,
})

function buildBaseColumns<
  TFeatures extends
    | typeof filterSortFeatures
    | typeof cellNavFeatures
    | typeof rowSelectFeatures,
>(): Array<ColumnDef<TFeatures, KeyboardRow, unknown>> {
  return [
    {
      id: 'id',
      accessorKey: 'id',
      header: 'ID',
      size: 76,
    },
    {
      id: 'name',
      accessorKey: 'name',
      header: 'Name',
      size: 210,
      sortDescFirst: false,
    },
    {
      id: 'email',
      accessorKey: 'email',
      header: 'Email',
      size: 210,
    },
    {
      id: 'status',
      accessorKey: 'status',
      header: 'Status',
      size: 110,
    },
    {
      id: 'region',
      accessorKey: 'region',
      header: 'Region',
      size: 120,
    },
    {
      id: 'score',
      accessorKey: 'score',
      header: 'Score',
      size: 96,
      sortDescFirst: false,
    },
    {
      id: 'notes',
      accessorKey: 'notes',
      header: 'Notes',
      size: 170,
    },
    {
      id: 'amount',
      accessorKey: 'amount',
      header: 'Amount',
      size: 100,
    },
  ]
}

// =============================================================================
// Scenarios 1, 2, 3: kbd_global_filter / kbd_col_filter / kbd_sort_toggle
// =============================================================================

function FilterSortKeyboardBench({ scenario }: { scenario: KbScenario }) {
  const perf = ensurePerf()
  useKeyDownCapture()

  const data = useMemo(() => generateKeyboardDataset(ROW_COUNT), [])
  const columns = useMemo(
    () => buildBaseColumns<typeof filterSortFeatures>(),
    [],
  )
  const scrollRef = useRef<HTMLDivElement | null>(null)

  const table = useTable(
    {
      features: filterSortFeatures,
      columns,
      data,
    },
    (s) => ({
      globalFilter: s.globalFilter,
      columnFilters: s.columnFilters,
      sorting: s.sorting,
    }),
  )
  perf.renderCount++

  const rows = table.getRowModel().rows
  const headerGroups = table.getHeaderGroups()
  const totalWidth = table.getTotalSize()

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

  const globalFilterValue = String(table.state.globalFilter ?? '')
  const statusFilterValue = String(
    table.getColumn('status')?.getFilterValue() ?? '',
  )
  const notesFilterValue = String(
    table.getColumn('notes')?.getFilterValue() ?? '',
  )

  window.__kbInspect = () => {
    const domRows = scrollRef.current
      ? Array.from(
          scrollRef.current.querySelectorAll<HTMLElement>(
            '[data-testid="kb-row"]',
          ),
        )
      : []
    const firstDom = domRows[0]
    const lastDom = domRows[domRows.length - 1]
    return {
      scenario,
      filteredRowCount: rows.length,
      visibleRowCount: domRows.length,
      visibleRowIds: domRows.map((el) => el.dataset.rowId ?? ''),
      firstRowId: firstDom?.dataset.rowId ?? '',
      lastRowId: lastDom?.dataset.rowId ?? '',
      firstRowText: (firstDom?.textContent ?? '').slice(0, 120),
      lastRowText: (lastDom?.textContent ?? '').slice(0, 120),
      globalFilter: globalFilterValue,
      columnFilters: table.atoms.columnFilters.get(),
      sorting: table.atoms.sorting.get(),
      selectedCount: 0,
      selectedCellCount: 0,
      focusedCoord: '',
      rangeFocusCoord: '',
      renderCount: perf.renderCount,
    }
  }

  return (
    <div data-testid="kb-ready">
      <div className="kb-toolbar">
        <strong>{scenario}</strong>
        <label>
          Global:
          <input
            data-testid="kb-global-input"
            type="text"
            value={globalFilterValue}
            placeholder="Global filter..."
            onChange={(e) => table.setGlobalFilter(e.target.value)}
          />
        </label>
        <label>
          Status:
          <input
            data-testid="kb-col-status-input"
            type="text"
            value={statusFilterValue}
            placeholder="Filter status..."
            onChange={(e) =>
              table
                .getColumn('status')
                ?.setFilterValue(e.target.value || undefined)
            }
          />
        </label>
        <label>
          Notes:
          <input
            data-testid="kb-col-notes-input"
            type="text"
            value={notesFilterValue}
            placeholder="Filter notes..."
            onChange={(e) =>
              table
                .getColumn('notes')
                ?.setFilterValue(e.target.value || undefined)
            }
          />
        </label>
        <span data-testid="kb-row-count">Rows: {rows.length}</span>
        <span>Renders: {perf.renderCount}</span>
      </div>

      <div ref={scrollRef} data-testid="kb-scroller" className="kb-scroller">
        <div style={{ width: totalWidth, position: 'relative' }}>
          <div
            style={{
              position: 'sticky',
              top: 0,
              zIndex: 2,
              background: '#f3f4f6',
              borderBottom: '1px solid #cbd5e1',
            }}
          >
            {headerGroups.map((hg) => (
              <div
                key={hg.id}
                style={{ display: 'flex', height: 34, alignItems: 'center' }}
              >
                {hg.headers.map((header) => {
                  const dir = header.column.getIsSorted()
                  return (
                    <div
                      key={header.id}
                      style={{
                        width: header.getSize(),
                        flexShrink: 0,
                        padding: '0 4px',
                        borderRight: '1px solid #e5e7eb',
                        overflow: 'hidden',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      <button
                        type="button"
                        className="kb-sort-btn"
                        data-testid={`kb-sort-${header.column.id}`}
                        onClick={() => header.column.toggleSorting()}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            header.column.toggleSorting()
                          }
                        }}
                      >
                        <span>
                          <table.FlexRender header={header} />
                        </span>
                        <span>
                          {dir === 'asc' ? '▲' : dir === 'desc' ? '▼' : ''}
                        </span>
                      </button>
                    </div>
                  )
                })}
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
                  data-testid="kb-row"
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
                    background: vr.index % 2 === 0 ? '#ffffff' : '#f8fafc',
                  }}
                >
                  {cells.map((cell) => (
                    <div
                      key={cell.id}
                      style={{
                        width: cell.column.getSize(),
                        flexShrink: 0,
                        padding: '0 8px',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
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

// =============================================================================
// Scenario 4: kbd_cell_nav (cellSelectionFeature at row 80,000)
// =============================================================================

function CellNavKeyboardBench() {
  const perf = ensurePerf()
  useKeyDownCapture()

  const data = useMemo(() => generateKeyboardDataset(ROW_COUNT), [])
  const columns = useMemo(
    () => buildBaseColumns<typeof cellNavFeatures>(),
    [],
  )
  const scrollRef = useRef<HTMLDivElement | null>(null)

  const table = useTable(
    {
      features: cellNavFeatures,
      columns,
      data,
      initialState: {
        cellSelection: [
          {
            anchorRowId: String(CELL_NAV_START_INDEX),
            anchorColumnId: 'name',
            focusRowId: String(CELL_NAV_START_INDEX),
            focusColumnId: 'name',
          },
        ],
      },
    },
    (s) => ({
      cellSelection: s.cellSelection,
      sorting: s.sorting,
      columnFilters: s.columnFilters,
    }),
  )
  perf.renderCount++

  const rows = table.getRowModel().rows
  const headerGroups = table.getHeaderGroups()
  const totalWidth = table.getTotalSize()
  const selectedCellCount = table.getSelectedCellCount()
  const focusedCell = table.getFocusedCell()
  const ranges = table.state.cellSelection
  const activeRange = ranges[ranges.length - 1]

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: OVERSCAN,
  })
  const virtualRows = rowVirtualizer.getVirtualItems()

  useEffect(() => {
    const scroller = scrollRef.current
    if (scroller) {
      scroller.scrollTop = (CELL_NAV_START_INDEX - 2) * ROW_HEIGHT
    }
  }, [])

  useLayoutEffect(() => {
    markCommit()
  })

  const handleGridKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    let dir: CellSelectionDirection | null = null
    if (e.key === 'ArrowDown') dir = 'down'
    else if (e.key === 'ArrowUp') dir = 'up'
    else if (e.key === 'ArrowRight') dir = 'right'
    else if (e.key === 'ArrowLeft') dir = 'left'
    if (!dir) return
    e.preventDefault()
    if (e.shiftKey) {
      table.extendCellSelection(dir)
    } else {
      table.moveCellSelection(dir)
    }
  }

  const focusedCoord = focusedCell
    ? `${focusedCell.row.id}:${focusedCell.column.id}`
    : ''
  const rangeFocusCoord = activeRange
    ? `${activeRange.focusRowId}:${activeRange.focusColumnId}`
    : ''

  window.__kbInspect = () => {
    const domRows = scrollRef.current
      ? Array.from(
          scrollRef.current.querySelectorAll<HTMLElement>(
            '[data-testid="kb-row"]',
          ),
        )
      : []
    const firstDom = domRows[0]
    const lastDom = domRows[domRows.length - 1]
    return {
      scenario: 'kbd_cell_nav',
      filteredRowCount: rows.length,
      visibleRowCount: domRows.length,
      visibleRowIds: domRows.map((el) => el.dataset.rowId ?? ''),
      firstRowId: firstDom?.dataset.rowId ?? '',
      lastRowId: lastDom?.dataset.rowId ?? '',
      firstRowText: (firstDom?.textContent ?? '').slice(0, 120),
      lastRowText: (lastDom?.textContent ?? '').slice(0, 120),
      globalFilter: '',
      columnFilters: [],
      sorting: table.atoms.sorting.get(),
      selectedCount: 0,
      selectedCellCount,
      focusedCoord,
      rangeFocusCoord,
      renderCount: perf.renderCount,
    }
  }

  return (
    <div data-testid="kb-ready">
      <div className="kb-toolbar">
        <strong>kbd_cell_nav</strong>
        <span data-testid="kb-focused-coord">Focused: {focusedCoord}</span>
        <span data-testid="kb-range-focus">RangeFocus: {rangeFocusCoord}</span>
        <span data-testid="kb-selected-cells">
          Selected Cells: {selectedCellCount}
        </span>
        <span>Rows: {rows.length}</span>
        <span>Renders: {perf.renderCount}</span>
      </div>

      <div
        ref={scrollRef}
        data-testid="kb-grid"
        className="kb-scroller kb-grid"
        tabIndex={0}
        role="grid"
        aria-label="Cell Navigation Grid"
        onKeyDown={handleGridKeyDown}
      >
        <div style={{ width: totalWidth, position: 'relative' }}>
          <div
            style={{
              position: 'sticky',
              top: 0,
              zIndex: 2,
              background: '#f3f4f6',
              borderBottom: '1px solid #cbd5e1',
            }}
          >
            {headerGroups.map((hg) => (
              <div
                key={hg.id}
                style={{ display: 'flex', height: 34, alignItems: 'center' }}
              >
                {hg.headers.map((header) => (
                  <div
                    key={header.id}
                    style={{
                      width: header.getSize(),
                      flexShrink: 0,
                      padding: '0 8px',
                      fontSize: 12,
                      fontWeight: 600,
                      borderRight: '1px solid #e5e7eb',
                      overflow: 'hidden',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    <table.FlexRender header={header} />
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
                  data-testid="kb-row"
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
                    background: '#ffffff',
                  }}
                >
                  {cells.map((cell) => {
                    const isFocused = cell.getIsFocused()
                    const isSelected = cell.getIsSelected()
                    const edges = cell.getSelectionEdges()
                    const cls = isFocused
                      ? 'kb-cell-focused'
                      : isSelected
                        ? 'kb-cell-selected'
                        : undefined
                    return (
                      <div
                        key={cell.id}
                        data-focused={isFocused ? '1' : '0'}
                        data-selected={isSelected ? '1' : '0'}
                        data-edges={`${edges.top ? 'T' : ''}${edges.right ? 'R' : ''}${edges.bottom ? 'B' : ''}${edges.left ? 'L' : ''}`}
                        tabIndex={cell.getTabIndex()}
                        className={cls}
                        style={{
                          width: cell.column.getSize(),
                          height: ROW_HEIGHT,
                          lineHeight: `${ROW_HEIGHT}px`,
                          flexShrink: 0,
                          padding: '0 8px',
                          borderRight: '1px solid #f1f5f9',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        <table.FlexRender cell={cell} />
                      </div>
                    )
                  })}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}

// =============================================================================
// Scenario 5: kbd_row_select (rowSelectionFeature + Selected: N toolbar)
// =============================================================================

function RowSelectKeyboardBench() {
  const perf = ensurePerf()
  useKeyDownCapture()

  const data = useMemo(() => generateKeyboardDataset(ROW_COUNT), [])
  const columns = useMemo<
    Array<ColumnDef<typeof rowSelectFeatures, KeyboardRow, unknown>>
  >(() => {
    const selectCol: ColumnDef<typeof rowSelectFeatures, KeyboardRow, unknown> =
      {
        id: 'select',
        header: 'Sel',
        size: 40,
        cell: ({ row }) => (
          <input
            type="checkbox"
            tabIndex={-1}
            aria-label={`Select row ${row.id}`}
            checked={row.getIsSelected()}
            onChange={row.getToggleSelectedHandler()}
          />
        ),
      }
    return [selectCol, ...buildBaseColumns<typeof rowSelectFeatures>()]
  }, [])

  const scrollRef = useRef<HTMLDivElement | null>(null)
  const [activeRowIndex, setActiveRowIndex] = useState(0)

  const table = useTable(
    {
      features: rowSelectFeatures,
      columns,
      data,
    },
    (s) => ({
      rowSelection: s.rowSelection,
      sorting: s.sorting,
      columnFilters: s.columnFilters,
    }),
  )
  perf.renderCount++

  const rows = table.getRowModel().rows
  const headerGroups = table.getHeaderGroups()
  const totalWidth = table.getTotalSize()
  const selectedCount = table.getSelectedRowModel().rows.length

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

  const handleGridKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveRowIndex((idx) => Math.min(rows.length - 1, idx + 1))
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveRowIndex((idx) => Math.max(0, idx - 1))
      return
    }
    if (e.key === ' ') {
      e.preventDefault()
      rows[activeRowIndex]?.toggleSelected()
      return
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault()
      table.toggleAllRowsSelected(true)
    }
  }

  window.__kbInspect = () => {
    const domRows = scrollRef.current
      ? Array.from(
          scrollRef.current.querySelectorAll<HTMLElement>(
            '[data-testid="kb-row"]',
          ),
        )
      : []
    const firstDom = domRows[0]
    const lastDom = domRows[domRows.length - 1]
    return {
      scenario: 'kbd_row_select',
      filteredRowCount: rows.length,
      visibleRowCount: domRows.length,
      visibleRowIds: domRows.map((el) => el.dataset.rowId ?? ''),
      firstRowId: firstDom?.dataset.rowId ?? '',
      lastRowId: lastDom?.dataset.rowId ?? '',
      firstRowText: (firstDom?.textContent ?? '').slice(0, 120),
      lastRowText: (lastDom?.textContent ?? '').slice(0, 120),
      globalFilter: '',
      columnFilters: [],
      sorting: table.atoms.sorting.get(),
      selectedCount,
      selectedCellCount: 0,
      focusedCoord: `row:${activeRowIndex}`,
      rangeFocusCoord: '',
      activeRowIndex,
      renderCount: perf.renderCount,
    }
  }

  return (
    <div data-testid="kb-ready">
      <div className="kb-toolbar">
        <strong>kbd_row_select</strong>
        <span data-testid="kb-selected-count">Selected: {selectedCount}</span>
        <span data-testid="kb-active-row">Active Row: {activeRowIndex}</span>
        <span>Rows: {rows.length}</span>
        <span>Renders: {perf.renderCount}</span>
      </div>

      <div
        ref={scrollRef}
        data-testid="kb-select-grid"
        className="kb-scroller kb-grid"
        tabIndex={0}
        role="grid"
        aria-label="Row Selection Grid"
        onKeyDown={handleGridKeyDown}
      >
        <div style={{ width: totalWidth, position: 'relative' }}>
          <div
            style={{
              position: 'sticky',
              top: 0,
              zIndex: 2,
              background: '#f3f4f6',
              borderBottom: '1px solid #cbd5e1',
            }}
          >
            {headerGroups.map((hg) => (
              <div
                key={hg.id}
                style={{ display: 'flex', height: 34, alignItems: 'center' }}
              >
                {hg.headers.map((header) => (
                  <div
                    key={header.id}
                    style={{
                      width: header.getSize(),
                      flexShrink: 0,
                      padding: '0 8px',
                      fontSize: 12,
                      fontWeight: 600,
                      borderRight: '1px solid #e5e7eb',
                      overflow: 'hidden',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    <table.FlexRender header={header} />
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
              const isSelected = row.getIsSelected()
              const isActive = vr.index === activeRowIndex
              return (
                <div
                  key={row.id}
                  data-testid="kb-row"
                  data-row-id={row.id}
                  data-selected={isSelected ? '1' : '0'}
                  data-active={isActive ? '1' : '0'}
                  className={isActive ? 'kb-row-active' : undefined}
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
                    background: isSelected ? '#dbeafe' : '#ffffff',
                  }}
                >
                  {cells.map((cell) => (
                    <div
                      key={cell.id}
                      style={{
                        width: cell.column.getSize(),
                        flexShrink: 0,
                        padding: '0 8px',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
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

export function KeyboardBench() {
  const scenario = useMemo(() => parseScenario(), [])
  if (scenario === 'kbd_cell_nav') return <CellNavKeyboardBench />
  if (scenario === 'kbd_row_select') return <RowSelectKeyboardBench />
  return <FilterSortKeyboardBench scenario={scenario} />
}
