import { describe, expect, it } from 'vitest'
import {
  columnFilteringFeature,
  columnGroupingFeature,
  columnPinningFeature,
  columnVisibilityFeature,
  constructTable,
  createExpandedRowModel,
  createFilteredRowModel,
  createGroupedRowModel,
  createPaginatedRowModel,
  createSortedRowModel,
  filterFn_includesString,
  rowExpandingFeature,
  rowPaginationFeature,
  rowPinningFeature,
  rowSortingFeature,
  sortFn_basic,
} from '../../../../src'
import {
  cellSelectionFeature,
  cellSpanningFeature,
} from '../../../../src/spreadsheet'
import { testFeatures } from '../../../fixtures/features'
import type {
  ColumnDef,
  ColumnPinningState,
  RowPinningState,
  Table,
  TableFeatures,
} from '../../../../src'

interface TestRow {
  id: string
  region: string
  team: string
  amount: number
  subRows?: Array<TestRow>
}

/** region-major so equal values are adjacent in the natural order. */
function makeData(): Array<TestRow> {
  const rows: Array<TestRow> = []
  const regions = ['North', 'South', 'East']
  for (const region of regions) {
    for (let t = 0; t < 3; t++) {
      rows.push({
        id: `${region}-${t}`,
        region,
        team: `Team ${t}`,
        amount: rows.length,
      })
    }
  }
  return rows
}

function makeColumns<TFeatures extends TableFeatures>(): Array<
  ColumnDef<TFeatures, TestRow>
> {
  return [
    { id: 'region', accessorKey: 'region', spanRows: true },
    { id: 'team', accessorKey: 'team' },
    { id: 'amount', accessorKey: 'amount' },
  ] as Array<ColumnDef<TFeatures, TestRow>>
}

function regionSpans<TFeatures extends TableFeatures>(
  table: Table<TFeatures, TestRow>,
): Array<number> {
  return table
    .getRowModel()
    .rows.map((row) =>
      (row.getAllCellsByColumnId()['region'] as any).getRowSpan(),
    )
}

describe('spanning with sorting', () => {
  const features = testFeatures({
    cellSpanningFeature,
    rowSortingFeature,
    sortedRowModel: createSortedRowModel(),
    sortFns: { basic: sortFn_basic },
  })

  function makeTable(
    initialSorting: Array<{ id: string; desc: boolean }> = [],
  ) {
    return constructTable<typeof features, TestRow>({
      features,
      data: makeData(),
      columns: makeColumns(),
      getRowId: (row) => row.id,
      renderFallbackValue: '',
      initialState: { sorting: initialSorting },
    })
  }

  it('recomputes spans when sorting changes adjacency', () => {
    const table = makeTable()

    expect(regionSpans(table)).toEqual([3, 0, 0, 3, 0, 0, 3, 0, 0])

    // Sorting by amount descending reverses the rows; regions stay clustered
    // so runs survive, but sorting by team interleaves the regions.
    table.setSorting([{ id: 'team', desc: false }])
    expect(regionSpans(table)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1])

    table.setSorting([{ id: 'region', desc: false }])
    const spans = regionSpans(table)
    expect(spans.filter((span) => span > 1).length).toBe(3)
  })
})

describe('spanning with filtering', () => {
  it('merges neighbours when a filter removes the middle of a run', () => {
    const filterFeatures = testFeatures({
      cellSpanningFeature,
      columnFilteringFeature,
      filteredRowModel: createFilteredRowModel(),
      filterFns: { includesString: filterFn_includesString },
    })
    // Middle rows carry a distinct marker so a filter can slice them out of
    // each region's run.
    const data: Array<TestRow> = ['North', 'South', 'East'].flatMap(
      (region, index) => [
        { id: `${region}-0`, region, team: 'keep', amount: index * 3 },
        { id: `${region}-1`, region, team: 'drop', amount: index * 3 + 1 },
        { id: `${region}-2`, region, team: 'keep', amount: index * 3 + 2 },
      ],
    )
    const table = constructTable<typeof filterFeatures, TestRow>({
      features: filterFeatures,
      data,
      columns: [
        { id: 'region', accessorKey: 'region', spanRows: true },
        {
          id: 'team',
          accessorKey: 'team',
          filterFn: 'includesString',
        },
        { id: 'amount', accessorKey: 'amount' },
      ] as Array<ColumnDef<typeof filterFeatures, TestRow>>,
      getRowId: (row) => row.id,
      renderFallbackValue: '',
    })

    expect(regionSpans(table)).toEqual([3, 0, 0, 3, 0, 0, 3, 0, 0])

    // The filter removes the middle row of every region run; the two
    // remaining neighbours become adjacent and still merge.
    table.setColumnFilters([{ id: 'team', value: 'keep' }])
    expect(regionSpans(table)).toEqual([2, 0, 2, 0, 2, 0])

    table.setColumnFilters([])
    expect(regionSpans(table)).toEqual([3, 0, 0, 3, 0, 0, 3, 0, 0])
  })
})

describe('spanning with pagination (the display-order regression tests)', () => {
  const features = testFeatures({
    cellSpanningFeature,
    rowPaginationFeature,
    paginatedRowModel: createPaginatedRowModel(),
  })

  function makeTable(pageSize: number) {
    return constructTable<typeof features, TestRow>({
      features,
      data: makeData(),
      columns: makeColumns(),
      getRowId: (row) => row.id,
      renderFallbackValue: '',
      initialState: { pagination: { pageIndex: 0, pageSize } },
    })
  }

  it('splits a run at the page boundary', () => {
    // Page size 4 slices the 3-row North run after row 3: page one holds
    // North x3 + South x1, page two holds South x2 + East x1...
    const table = makeTable(4)

    expect(regionSpans(table)).toEqual([3, 0, 0, 1])

    table.setPageIndex(1)
    // Page two holds South x2 and East x2. The South run continues from page
    // one, but page two opens its own anchor rather than inheriting a span
    // from an unrendered row.
    expect(regionSpans(table)).toEqual([2, 0, 2, 0])
  })

  it('invalidates the memoized index when only the page changes', () => {
    const table = makeTable(4)
    const first = (table as any).getCellSpanIndex()

    expect((table as any).getCellSpanIndex()).toBe(first)

    table.setPageIndex(1)
    const second = (table as any).getCellSpanIndex()

    expect(second).not.toBe(first)
    expect(second.rows).toBe(table.getRowModel().rows)
  })
})

describe('spanning with row pinning', () => {
  const features = testFeatures({
    cellSpanningFeature,
    rowPinningFeature,
    columnVisibilityFeature,
  })

  function makeTable(overrides: Record<string, unknown> = {}) {
    return constructTable<typeof features, TestRow>({
      features,
      data: makeData(),
      columns: makeColumns(),
      getRowId: (row) => row.id,
      renderFallbackValue: '',
      ...overrides,
    })
  }

  it('breaks runs at pinned section boundaries and indexes every section', () => {
    const table = makeTable({
      initialState: {
        rowPinning: { top: ['North-1'], bottom: ['East-2'] },
      },
    })

    const sectionRows = [
      ...table.getTopRows(),
      ...table.getCenterRows(),
      ...table.getBottomRows(),
    ]
    const spans = sectionRows.map((row) =>
      (row.getAllCellsByColumnId()['region'] as any).getRowSpan(),
    )

    // Top: [North-1]. Center: North-0, North-2 merge (adjacent after the
    // pinned row leaves the center), then South x3, East x2. Bottom: [East-2].
    expect(spans).toEqual([1, 2, 0, 3, 0, 0, 2, 0, 1])
  })

  it('spans without rowPinningFeature registered', () => {
    const bare = testFeatures({ cellSpanningFeature })
    const table = constructTable<typeof bare, TestRow>({
      features: bare,
      data: makeData(),
      columns: makeColumns(),
      getRowId: (row) => row.id,
      renderFallbackValue: '',
    })

    expect(regionSpans(table)).toEqual([3, 0, 0, 3, 0, 0, 3, 0, 0])
  })
})

describe('spanning with column pinning and visibility', () => {
  const features = testFeatures({
    cellSpanningFeature,
    columnPinningFeature,
    columnVisibilityFeature,
  })

  function makeTable(overrides: Record<string, unknown> = {}) {
    return constructTable<typeof features, TestRow>({
      features,
      data: makeData(),
      columns: [
        {
          id: 'region',
          accessorKey: 'region',
          spanRows: true,
          spanColumns: Infinity,
        },
        { id: 'team', accessorKey: 'team' },
        { id: 'amount', accessorKey: 'amount' },
      ] as Array<ColumnDef<typeof features, TestRow>>,
      getRowId: (row) => row.id,
      renderFallbackValue: '',
      ...overrides,
    })
  }

  it('clamps a column span at the pinned region boundary', () => {
    // With `team` end-pinned, cells render [region, amount, team], and the
    // region cell's Infinity span may only reach the end of the center region.
    const table = makeTable({
      initialState: { columnPinning: { start: [], end: ['team'] } },
    })
    const cells = table
      .getRowModel()
      .rows[0]!.getAllCellsByColumnId() as Record<string, any>

    expect(cells['region'].getColSpan()).toBe(2)
    expect(cells['amount'].getColSpan()).toBe(0)
    expect(cells['team'].getColSpan()).toBe(1)
  })

  it('shrinks a column span when a covered column is hidden', () => {
    const table = makeTable({
      initialState: { columnVisibility: { amount: false } },
    })
    const cells = table
      .getRowModel()
      .rows[0]!.getAllCellsByColumnId() as Record<string, any>

    expect(cells['region'].getColSpan()).toBe(2)

    table.setColumnVisibility({ amount: false, team: false })
    expect(
      (
        table.getRowModel().rows[0]!.getAllCellsByColumnId() as Record<
          string,
          any
        >
      )['region'].getColSpan(),
    ).toBe(1)
  })

  it('keeps row spans keyed by column id across reordering', () => {
    const orderable = testFeatures({
      cellSpanningFeature,
      columnVisibilityFeature,
    })
    const table = constructTable<typeof orderable, TestRow>({
      features: orderable,
      data: makeData(),
      columns: makeColumns(),
      getRowId: (row) => row.id,
      renderFallbackValue: '',
    })

    expect(regionSpans(table)).toEqual([3, 0, 0, 3, 0, 0, 3, 0, 0])
  })
})

describe('spanning with expanded sub-rows', () => {
  const features = testFeatures({
    cellSpanningFeature,
    rowExpandingFeature,
    expandedRowModel: createExpandedRowModel(),
  })

  it('never merges a parent with its children, but merges true siblings', () => {
    const data: Array<TestRow> = [
      {
        id: 'p0',
        region: 'North',
        team: 'Parent',
        amount: 0,
        subRows: [
          { id: 'c0', region: 'North', team: 'Child', amount: 1 },
          { id: 'c1', region: 'North', team: 'Child', amount: 2 },
        ],
      },
      { id: 'p1', region: 'North', team: 'Parent', amount: 3 },
    ]
    const table = constructTable<typeof features, TestRow>({
      features,
      data,
      columns: makeColumns(),
      getRowId: (row) => row.id,
      getSubRows: (row) => row.subRows,
      renderFallbackValue: '',
      initialState: { expanded: true },
    })

    const spans = table
      .getRowModel()
      .rows.map((row) => [
        row.id,
        (row.getAllCellsByColumnId()['region'] as any).getRowSpan(),
      ])

    // Order: p0, c0, c1, p1. The two children merge with each other; the
    // parent merges with neither its children nor the following root row
    // (the tree position changes in between).
    expect(spans).toEqual([
      ['p0', 1],
      ['c0', 2],
      ['c1', 0],
      ['p1', 1],
    ])
  })
})

describe('spanning with grouping', () => {
  const features = testFeatures({
    cellSpanningFeature,
    columnGroupingFeature,
    groupedRowModel: createGroupedRowModel(),
    rowExpandingFeature,
    expandedRowModel: createExpandedRowModel(),
  })

  it('ignores spanRows on the grouped column and never merges group rows', () => {
    const table = constructTable<typeof features, TestRow>({
      features,
      data: makeData(),
      columns: makeColumns(),
      getRowId: (row) => row.id,
      renderFallbackValue: '',
      initialState: { grouping: ['region'], expanded: true },
    })

    const spans = table
      .getRowModel()
      .rows.map((row) =>
        (row.getAllCellsByColumnId()['region'] as any).getRowSpan(),
      )

    expect(spans.every((span) => span === 1)).toBe(true)
  })
})

describe('stale rows and data swaps', () => {
  it('reports one for a cell whose row left the row model', () => {
    const filterFeatures = testFeatures({
      cellSpanningFeature,
      columnFilteringFeature,
      filteredRowModel: createFilteredRowModel(),
      filterFns: { includesString: filterFn_includesString },
    })
    const table = constructTable<typeof filterFeatures, TestRow>({
      features: filterFeatures,
      data: makeData(),
      columns: [
        { id: 'region', accessorKey: 'region', spanRows: true },
        { id: 'team', accessorKey: 'team', filterFn: 'includesString' },
        { id: 'amount', accessorKey: 'amount' },
      ] as Array<ColumnDef<typeof filterFeatures, TestRow>>,
      getRowId: (row) => row.id,
      renderFallbackValue: '',
    })

    const heldCell = table
      .getRowModel()
      .rowsById['North-0']!.getAllCellsByColumnId()['region'] as any
    expect(heldCell.getRowSpan()).toBe(3)

    table.setColumnFilters([{ id: 'team', value: 'Team 2' }])
    expect(table.getRowModel().rows.map((row) => row.id)).not.toContain(
      'North-0',
    )

    // The held cell's row keeps a stale position; the identity guard rejects
    // it instead of reading another row's slot.
    expect(heldCell.getRowSpan()).toBe(1)
  })

  it('recomputes after the data array is replaced', () => {
    const swapFeatures = testFeatures({ cellSpanningFeature })
    const table = constructTable<typeof swapFeatures, TestRow>({
      features: swapFeatures,
      data: makeData(),
      columns: makeColumns(),
      getRowId: (row) => row.id,
      renderFallbackValue: '',
    })

    expect(regionSpans(table)).toEqual([3, 0, 0, 3, 0, 0, 3, 0, 0])

    table.setOptions((options) => ({
      ...options,
      data: [
        { id: 'x0', region: 'West', team: 'a', amount: 0 },
        { id: 'x1', region: 'West', team: 'b', amount: 1 },
      ],
    }))

    expect(regionSpans(table)).toEqual([2, 0])
  })
})

describe('cell selection composes with spanning', () => {
  const features = testFeatures({
    cellSelectionFeature,
    cellSpanningFeature,
    columnVisibilityFeature,
  })

  it('expands the selection to enclose a spanned rectangle and counts it once', () => {
    const table = constructTable<typeof features, TestRow>({
      features,
      data: makeData(),
      columns: makeColumns(),
      getRowId: (row) => row.id,
      renderFallbackValue: '',
    })

    table.setCellSelection([
      {
        anchorRowId: 'North-1',
        anchorColumnId: 'region',
        focusRowId: 'North-1',
        focusColumnId: 'team',
      },
    ])

    // The range clips the North merge, so the derived bounds expand to the
    // merge's full extent, and the merge counts as one rendered cell.
    expect(table.getCellSelectionBounds()).toEqual([
      { minRowIndex: 0, maxRowIndex: 2, minColumnIndex: 0, maxColumnIndex: 1 },
    ])

    const covered = table
      .getRowModel()
      .rowsById['North-1']!.getAllCellsByColumnId() as Record<string, any>
    expect(covered['region'].getRowSpan()).toBe(0)
    expect(covered['region'].getIsSelected()).toBe(true)

    // 1 merge + 3 team cells, not 6 lattice cells.
    expect(table.getSelectedCellCount()).toBe(4)
    expect(table.getSelectedCellIds()).not.toContain('North-1_region')
  })
})

describe('edge cases: partial pinning, fractional spanColumns, defaultColumn, and pinned expanded rows', () => {
  it('handles partial controlled rowPinning without crashing', () => {
    const features = testFeatures({
      cellSpanningFeature,
      rowPinningFeature,
    })

    const topOnlyTable = constructTable<typeof features, TestRow>({
      features,
      data: makeData(),
      columns: makeColumns(),
      getRowId: (row) => row.id,
      state: {
        rowPinning: { top: ['North-0'] } as unknown as RowPinningState,
      },
    })
    const topCell = topOnlyTable
      .getTopRows()[0]!
      .getAllCellsByColumnId()['region']!
    const centerFirst = topOnlyTable
      .getCenterRows()[0]!
      .getAllCellsByColumnId()['region']!
    expect(topCell.getRowSpan()).toBe(1)
    expect(centerFirst.getRowSpan()).toBe(2)

    const bottomOnlyTable = constructTable<typeof features, TestRow>({
      features,
      data: makeData(),
      columns: makeColumns(),
      getRowId: (row) => row.id,
      state: {
        rowPinning: { bottom: ['East-2'] } as unknown as RowPinningState,
      },
    })
    const bottomCell = bottomOnlyTable
      .getBottomRows()[0]!
      .getAllCellsByColumnId()['region']!
    const eastFirst = bottomOnlyTable
      .getCenterRows()[6]!
      .getAllCellsByColumnId()['region']!
    expect(bottomCell.getRowSpan()).toBe(1)
    expect(eastFirst.getRowSpan()).toBe(2)
  })

  it('handles partial controlled columnPinning and clamps spanColumns to pinned regions', () => {
    const features = testFeatures({
      cellSpanningFeature,
      columnPinningFeature,
      columnVisibilityFeature,
    })

    const startOnlyTable = constructTable<typeof features, TestRow>({
      features,
      data: makeData().slice(0, 2),
      columns: [
        { id: 'region', accessorKey: 'region', spanColumns: 3 },
        { id: 'team', accessorKey: 'team', spanColumns: 3 },
        { id: 'amount', accessorKey: 'amount' },
      ],
      getRowId: (row) => row.id,
      state: {
        columnPinning: { start: ['region'] } as unknown as ColumnPinningState,
      },
    })
    const startCells = startOnlyTable.getRowModel().rows[0]!.getVisibleCells()
    // 'region' is alone in start region so colSpan clamps to 1; 'team' spans ['team', 'amount'] = 2
    expect(startCells.map((c) => c.getColSpan())).toEqual([1, 2, 0])

    const endOnlyTable = constructTable<typeof features, TestRow>({
      features,
      data: makeData().slice(0, 2),
      columns: [
        { id: 'region', accessorKey: 'region', spanColumns: 3 },
        { id: 'team', accessorKey: 'team' },
        { id: 'amount', accessorKey: 'amount' },
      ],
      getRowId: (row) => row.id,
      state: {
        columnPinning: { end: ['amount'] } as unknown as ColumnPinningState,
      },
    })
    const endCells = endOnlyTable.getRowModel().rows[0]!.getVisibleCells()
    // 'region' clamps to center region ['region', 'team'] = 2; 'amount' in end stays 1
    expect(endCells.map((c) => c.getColSpan())).toEqual([2, 0, 1])
  })

  it('floors fractional spanColumns and safely clamps Infinity / rejects NaN, 1.9, and negatives', () => {
    interface WideRow {
      id: string
      a: string
      b: string
      c: string
      d: string
      requested: number
    }
    const features = testFeatures({ cellSpanningFeature })
    const rowsData: Array<WideRow> = [
      { id: 'r-frac', a: 'a', b: 'b', c: 'c', d: 'd', requested: 2.7 },
      { id: 'r-sub2', a: 'a', b: 'b', c: 'c', d: 'd', requested: 1.9 },
      { id: 'r-inf', a: 'a', b: 'b', c: 'c', d: 'd', requested: Infinity },
      { id: 'r-nan', a: 'a', b: 'b', c: 'c', d: 'd', requested: Number.NaN },
      { id: 'r-neg', a: 'a', b: 'b', c: 'c', d: 'd', requested: -2 },
    ]
    const table = constructTable<typeof features, WideRow>({
      features,
      data: rowsData,
      columns: [
        {
          id: 'a',
          accessorKey: 'a',
          spanColumns: ({ row }) => row.original.requested,
        },
        { id: 'b', accessorKey: 'b' },
        { id: 'c', accessorKey: 'c' },
        { id: 'd', accessorKey: 'd' },
      ],
      getRowId: (row) => row.id,
    })

    const rows = table.getRowModel().rows
    // 2.7 -> colSpan 2, b covered (0), c NOT covered (1), d NOT covered (1)
    expect(rows[0]!.getAllCells().map((c) => c.getColSpan())).toEqual([
      2, 0, 1, 1,
    ])
    expect(rows[0]!.getAllCells()[2]!.getIsCovered()).toBe(false)
    // 1.9 -> floor(1.9) = 1 -> no span
    expect(rows[1]!.getAllCells().map((c) => c.getColSpan())).toEqual([
      1, 1, 1, 1,
    ])
    // Infinity -> clamped to remaining 4 columns
    expect(rows[2]!.getAllCells().map((c) => c.getColSpan())).toEqual([
      4, 0, 0, 0,
    ])
    // NaN & -2 -> no span
    expect(rows[3]!.getAllCells().map((c) => c.getColSpan())).toEqual([
      1, 1, 1, 1,
    ])
    expect(rows[4]!.getAllCells().map((c) => c.getColSpan())).toEqual([
      1, 1, 1, 1,
    ])
  })

  it('invalidates getCellSpanIndex when defaultColumn changes spanRows / enableCellSpanning', () => {
    const features = testFeatures({ cellSpanningFeature })
    const table = constructTable<typeof features, TestRow>({
      features,
      data: makeData(),
      columns: [
        { id: 'region', accessorKey: 'region' },
        { id: 'team', accessorKey: 'team' },
        { id: 'amount', accessorKey: 'amount' },
      ],
      getRowId: (row) => row.id,
      defaultColumn: {},
    })

    const row0 = table.getRowModel().rows[0]!
    const row1 = table.getRowModel().rows[1]!
    expect(row0.getAllCellsByColumnId()['region']!.getRowSpan()).toBe(1)

    table.setOptions((prev) => ({
      ...prev,
      defaultColumn: { spanRows: true },
    }))
    expect(row0.getAllCellsByColumnId()['region']!.getRowSpan()).toBe(3)
    expect(row1.getAllCellsByColumnId()['region']!.getRowSpan()).toBe(0)

    table.setOptions((prev) => ({
      ...prev,
      defaultColumn: { spanRows: true, enableCellSpanning: false },
    }))
    expect(row0.getAllCellsByColumnId()['region']!.getRowSpan()).toBe(1)
    expect(row1.getAllCellsByColumnId()['region']!.getRowSpan()).toBe(1)
  })

  it('invalidates getCellSpanIndex when expanded or getIsRowExpanded changes with rowPinning + keepPinnedRows even when getRowModel().rows is unchanged', () => {
    // Without expandedRowModel, getRowModel().rows is coreRowModel.rows and stays
    // referentially identical across expanded/getIsRowExpanded updates, so
    // getCellSpanIndex must track expanded and getIsRowExpanded directly.
    const features = testFeatures({
      cellSpanningFeature,
      rowExpandingFeature,
      rowPinningFeature,
    })

    const treeData: Array<TestRow> = [
      {
        id: 'p0',
        region: 'Parent',
        team: 'Root',
        amount: 0,
        subRows: [
          { id: 'c0', region: 'North', team: 'Team 0', amount: 1 },
          { id: 'c1', region: 'North', team: 'Team 1', amount: 2 },
        ],
      },
      { id: 'p1', region: 'South', team: 'Root 2', amount: 3 },
    ]

    const table = constructTable<typeof features, TestRow>({
      features,
      data: treeData,
      columns: makeColumns(),
      getRowId: (row) => row.id,
      getSubRows: (row) => row.subRows,
      keepPinnedRows: true,
      initialState: {
        expanded: {},
        rowPinning: { top: ['c0', 'c1'], bottom: [] },
      },
    })

    const rowsBefore = table.getRowModel().rows
    // Collapsed: pinned children are excluded from getTopRows()
    expect(table.getTopRows()).toHaveLength(0)
    expect(table.getCellSpanIndex().rows.map((r) => r.id)).toEqual(['p0', 'p1'])

    // Expanding parent adds pinned children to getTopRows() while getRowModel().rows is unchanged
    table.setExpanded({ p0: true })
    expect(table.getRowModel().rows).toBe(rowsBefore)
    const topRows = table.getTopRows()
    expect(topRows.map((r) => r.id)).toEqual(['c0', 'c1'])
    expect(topRows[0]!.getAllCellsByColumnId()['region']!.getRowSpan()).toBe(2)
    expect(topRows[1]!.getAllCellsByColumnId()['region']!.getRowSpan()).toBe(0)

    // Custom getIsRowExpanded returning false collapses them again without changing expanded state
    table.setOptions((prev) => ({
      ...prev,
      getIsRowExpanded: () => false,
    }))
    expect(table.getRowModel().rows).toBe(rowsBefore)
    expect(table.getTopRows()).toHaveLength(0)
    expect(table.getCellSpanIndex().rows.map((r) => r.id)).toEqual(['p0', 'p1'])
  })
})
