import { describe, expect, it, vi } from 'vitest'
import { createAtom } from '@tanstack/store'
import {
  aggregationFns,
  columnFacetingFeature,
  columnFilteringFeature,
  columnGroupingFeature,
  columnOrderingFeature,
  columnPinningFeature,
  columnResizingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  constructAggregationFn,
  constructSortFn,
  constructTable,
  createCoreRowModel,
  createExpandedRowModel,
  createFacetedMinMaxValues,
  createFacetedRowModel,
  createFacetedUniqueValues,
  createFilteredRowModel,
  createGroupedRowModel,
  createPaginatedRowModel,
  createSortedRowModel,
  filterFns,
  globalFilteringFeature,
  rowAggregationFeature,
  rowExpandingFeature,
  rowPaginationFeature,
  rowPinningFeature,
  rowSelectionFeature,
  rowSortingFeature,
  sortFns,
} from '../../src'
import { cellSelectionFeature } from '../../src/spreadsheet'
import { getRowModelRevision } from '../../src/core/internalCache'
import { aggregateColumnValue } from '../../src/static-functions'
import { testFeatures } from '../fixtures/features'
import type { ColumnDef, Row, RowModel, TableFeature } from '../../src'

function isLazyProtoProp(obj: object, key: string): boolean {
  if (Object.hasOwn(obj, key)) return false
  let proto: object | null = Object.getPrototypeOf(obj)
  while (proto) {
    const desc = Object.getOwnPropertyDescriptor(proto, key)
    if (desc) return typeof desc.get === 'function'
    proto = Object.getPrototypeOf(proto)
  }
  return false
}

interface AuditRow {
  id: string
  groupA: string
  groupB: string
  score: number
  tag: string
  subRows?: Array<AuditRow>
}

const fullFeatures = testFeatures({
  aggregationFns,
  columnFilteringFeature,
  columnGroupingFeature,
  columnPinningFeature,
  columnVisibilityFeature,
  expandedRowModel: createExpandedRowModel(),
  filterFns,
  filteredRowModel: createFilteredRowModel(),
  globalFilteringFeature,
  groupedRowModel: createGroupedRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  rowAggregationFeature,
  rowExpandingFeature,
  rowPaginationFeature,
  rowPinningFeature,
  rowSelectionFeature,
  rowSortingFeature,
  sortFns,
  sortedRowModel: createSortedRowModel(),
})

function makeAuditRows(count: number): Array<AuditRow> {
  const rows = new Array<AuditRow>(count)
  for (let i = 0; i < count; i++) {
    rows[i] = {
      id: `item-${i}`,
      groupA: i % 2 === 0 ? 'X' : 'Y',
      groupB: i % 3 === 0 ? 'P' : 'Q',
      score: (i + 1) * 10,
      tag: `tag-${i % 4}`,
    }
  }
  return rows
}

const flushMicrotasks = () =>
  new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('red-team audit regressions', () => {
  it('1. createSortedRowModel updates rowModelRevision and resets pageIndex when columns change sort order', async () => {
    const data = makeAuditRows(6)
    const makeCols = (
      invertSorting: boolean,
    ): Array<ColumnDef<typeof fullFeatures, AuditRow, unknown>> => [
      { id: 'score', accessorKey: 'score', invertSorting },
    ]

    const table = constructTable({
      features: fullFeatures,
      data,
      columns: makeCols(false),
      autoResetPageIndex: true,
      initialState: {
        sorting: [{ id: 'score', desc: false }],
        pagination: { pageIndex: 1, pageSize: 2 },
      },
    })

    const sorted1 = table.getSortedRowModel()
    const rev1 = getRowModelRevision(sorted1)
    expect(rev1).toBeDefined()
    expect(sorted1.rows.map((r) => r.original.score)).toEqual([
      10, 20, 30, 40, 50, 60,
    ])
    expect(table.store.state.pagination.pageIndex).toBe(1)

    // Flipping invertSorting changes sort output -> revision bumps and pageIndex resets
    table.setOptions((prev) => ({ ...prev, columns: makeCols(true) }))

    const sorted2 = table.getSortedRowModel()
    const rev2 = getRowModelRevision(sorted2)
    expect(sorted2.rows.map((r) => r.original.score)).toEqual([
      60, 50, 40, 30, 20, 10,
    ])
    expect(rev2).toBeDefined()
    expect(rev2).not.toBe(rev1)
    await flushMicrotasks()
    expect(table.store.state.pagination.pageIndex).toBe(0)

    // Re-passing equivalent columns keeps revision stable and avoids spurious reset
    table.setPageIndex(1)
    expect(table.store.state.pagination.pageIndex).toBe(1)
    table.setOptions((prev) => ({ ...prev, columns: makeCols(true) }))

    const sorted3 = table.getSortedRowModel()
    expect(getRowModelRevision(sorted3)).toBe(rev2)
    await flushMicrotasks()
    expect(table.store.state.pagination.pageIndex).toBe(1)
  })

  it('2. createGroupedRowModel updates rowModelRevision and resets expanded + pageIndex when getGroupingValue changes', async () => {
    const data: Array<AuditRow> = [
      { id: 'a', groupA: 'X', groupB: 'P', score: 10, tag: 't1' },
      { id: 'b', groupA: 'X', groupB: 'Q', score: 20, tag: 't2' },
      { id: 'c', groupA: 'Y', groupB: 'P', score: 30, tag: 't3' },
      { id: 'd', groupA: 'Y', groupB: 'Q', score: 40, tag: 't4' },
    ]

    const makeCols = (
      byField: 'groupA' | 'groupB',
    ): Array<ColumnDef<typeof fullFeatures, AuditRow, unknown>> => [
      {
        id: 'bucket',
        accessorKey: 'groupA',
        getGroupingValue: (row) => row[byField],
      },
      { id: 'score', accessorKey: 'score' },
    ]

    const table = constructTable({
      features: fullFeatures,
      data,
      columns: makeCols('groupA'),
      autoResetExpanded: true,
      autoResetPageIndex: true,
      initialState: {
        grouping: ['bucket'],
        pagination: { pageIndex: 1, pageSize: 1 },
      },
    })

    table.setExpanded({ 'bucket:X': true })
    const grouped1 = table.getGroupedRowModel()
    const rev1 = getRowModelRevision(grouped1)
    expect(rev1).toBeDefined()
    expect(grouped1.rows.map((r) => r.id)).toEqual(['bucket:X', 'bucket:Y'])
    expect(table.store.state.expanded).toEqual({ 'bucket:X': true })
    expect(table.store.state.pagination.pageIndex).toBe(1)

    // Swapping getGroupingValue alters group membership/ids -> revision bumps & state resets
    table.setOptions((prev) => ({ ...prev, columns: makeCols('groupB') }))

    const grouped2 = table.getGroupedRowModel()
    const rev2 = getRowModelRevision(grouped2)
    expect(grouped2.rows.map((r) => r.id)).toEqual(['bucket:P', 'bucket:Q'])
    expect(rev2).toBeDefined()
    expect(rev2).not.toBe(rev1)
    await flushMicrotasks()
    expect(table.store.state.expanded).toEqual({})
    expect(table.store.state.pagination.pageIndex).toBe(0)

    // Re-passing equivalent inline columns keeps revision stable, avoids spurious reset,
    // AND preserves lazy subRows descriptors on collapsed group rows
    table.setExpanded({ 'bucket:P': true })
    table.setPageIndex(1)
    table.setOptions((prev) => ({ ...prev, columns: makeCols('groupB') }))

    const grouped3 = table.getGroupedRowModel()
    expect(getRowModelRevision(grouped3)).toBe(rev2)
    await flushMicrotasks()
    expect(table.store.state.expanded).toEqual({ 'bucket:P': true })
    expect(table.store.state.pagination.pageIndex).toBe(1)
    expect(isLazyProtoProp(grouped3.rows[0]!, 'subRows')).toBe(true)
  })

  it('3. aggregateColumnValue does not return stale aggPartialCache entries across direct calls with different rows or maxDepth', () => {
    const data: Array<AuditRow> = [
      {
        id: 'r0',
        groupA: 'G',
        groupB: 'P',
        score: 10,
        tag: 'a',
        subRows: [
          {
            id: 'r0-c0',
            groupA: 'G',
            groupB: 'P',
            score: 500,
            tag: 'b',
            subRows: [
              { id: 'r0-gc0', groupA: 'G', groupB: 'P', score: 100, tag: 'x' },
              { id: 'r0-gc1', groupA: 'G', groupB: 'P', score: 200, tag: 'y' },
            ],
          },
        ],
      },
      {
        id: 'r1',
        groupA: 'G',
        groupB: 'P',
        score: 20,
        tag: 'a',
      },
      {
        id: 'r2',
        groupA: 'G',
        groupB: 'Q',
        score: 50,
        tag: 'z',
        subRows: [
          {
            id: 'r2-c0',
            groupA: 'G',
            groupB: 'Q',
            score: 999,
            tag: 'w',
            subRows: [
              { id: 'r2-gc0', groupA: 'G', groupB: 'Q', score: 300, tag: 'm' },
              { id: 'r2-gc1', groupA: 'G', groupB: 'Q', score: 500, tag: 'n' },
            ],
          },
        ],
      },
    ]

    const columns: Array<ColumnDef<typeof fullFeatures, AuditRow, unknown>> = [
      { id: 'groupA', accessorKey: 'groupA' },
      { id: 'score', accessorKey: 'score', aggregationFn: 'mean' },
      { id: 'tag', accessorKey: 'tag', aggregationFn: 'unique' },
    ]

    const table = constructTable({
      features: fullFeatures,
      data,
      columns,
      getRowId: (row) => row.id,
      getSubRows: (row) => row.subRows,
      initialState: { grouping: ['groupA'] },
    })

    const groupingRow = table.getGroupedRowModel().rows[0]!
    const scoreCol = table.getColumn('score')!
    const tagCol = table.getColumn('tag')!

    // Prime internal aggPartialCache on groupingRow via grouped getValue
    expect(groupingRow.getValue('score')).toBe((10 + 20 + 50) / 3)
    expect(groupingRow.getValue('tag')).toEqual(['a', 'z'])

    const coreRows = table.getCoreRowModel().rows
    const rowsA = [coreRows[0]!, coreRows[1]!]
    const rowsB = [coreRows[2]!]

    // Direct call with (rowsA, maxDepth: 0) -> mean(10, 20) = 15, unique(['a'])
    expect(
      aggregateColumnValue({
        column: scoreCol,
        groupingRow,
        rows: rowsA,
        maxDepth: 0,
      }),
    ).toBe(15)
    expect(
      aggregateColumnValue({
        column: tagCol,
        groupingRow,
        rows: rowsA,
        maxDepth: 0,
      }),
    ).toEqual(['a'])

    // Direct call on the same groupingRow with (rowsB, maxDepth: 2) -> mean(300, 500) = 400
    expect(
      aggregateColumnValue({
        column: scoreCol,
        groupingRow,
        rows: rowsB,
        maxDepth: 2,
      }),
    ).toBe(400)
    expect(
      aggregateColumnValue({
        column: tagCol,
        groupingRow,
        rows: rowsB,
        maxDepth: 2,
      }),
    ).toEqual(['m', 'n'])

    // Direct call on the same groupingRow with (rowsA, maxDepth: 2) -> mean(100, 200, 20) = 320 / 3
    expect(
      aggregateColumnValue({
        column: scoreCol,
        groupingRow,
        rows: rowsA,
        maxDepth: 2,
      }),
    ).toBeCloseTo((100 + 200 + 20) / 3)
  })

  it('4. copyInstancePropertiesWithoutMemos does not alias _groupingValuesCache between core rows and cloned grouped leaves', () => {
    const data: Array<AuditRow> = [
      { id: 'r0', groupA: 'A', groupB: 'P', score: 10, tag: 'alpha' },
      { id: 'r1', groupA: 'A', groupB: 'Q', score: 20, tag: 'beta' },
    ]

    const columns: Array<ColumnDef<typeof fullFeatures, AuditRow, unknown>> = [
      { id: 'groupA', accessorKey: 'groupA' },
      {
        id: 'tag',
        accessorKey: 'tag',
        getGroupingValue: (original, _index, row) =>
          `${original.tag}:d${row.depth}`,
      },
    ]

    const table = constructTable({
      features: fullFeatures,
      data,
      columns,
      initialState: { grouping: ['groupA'] },
    })

    const coreRow0 = table.getCoreRowModel().rows[0]!
    expect(coreRow0.depth).toBe(0)

    const groupRow = table.getGroupedRowModel().rows[0]!
    const clonedLeaf0 = groupRow.subRows[0]!
    expect(clonedLeaf0).not.toBe(coreRow0)
    expect(clonedLeaf0.depth).toBe(1)

    // Reading depth-dependent grouping value on cloned leaf first must NOT
    // poison coreRow0's _groupingValuesCache (and vice versa)
    expect(clonedLeaf0.getGroupingValue('tag')).toBe('alpha:d1')
    expect(coreRow0.getGroupingValue('tag')).toBe('alpha:d0')
    expect(clonedLeaf0.getGroupingValue('tag')).toBe('alpha:d1')
    expect(
      (clonedLeaf0 as unknown as Record<string, unknown>)._groupingValuesCache,
    ).not.toBe(
      (coreRow0 as unknown as Record<string, unknown>)._groupingValuesCache,
    )
  })

  it('5. tableRowCellCaches avoids thrashing on 3,000-row sequential passes and preserves entry.s/entry.e when getVisibleCells runs after getStartVisibleCells', () => {
    // 5a: 3,000-row table preserves Cell & getContext() identity across repeated full passes
    const rowCount = 3000
    const columns: Array<ColumnDef<typeof fullFeatures, AuditRow, unknown>> = [
      { id: 'id', accessorKey: 'id' },
      { id: 'groupA', accessorKey: 'groupA' },
      { id: 'score', accessorKey: 'score' },
    ]

    const table3k = constructTable({
      features: fullFeatures,
      data: makeAuditRows(rowCount),
      columns,
    })

    const rows = table3k.getCoreRowModel().rows
    const firstCells = new Array<unknown>(rowCount)
    const firstCell0 = new Array<unknown>(rowCount)
    const firstCtx0 = new Array<unknown>(rowCount)

    for (let i = 0; i < rowCount; i++) {
      const cells = rows[i]!.getVisibleCells()
      firstCells[i] = cells
      firstCell0[i] = cells[0]!
      firstCtx0[i] = cells[0]!.getContext()
    }

    // Second full pass must achieve 100% cache hit rate (no rotation thrashing)
    for (let i = 0; i < rowCount; i++) {
      const cells = rows[i]!.getVisibleCells()
      expect(cells).toBe(firstCells[i])
      expect(cells[0]).toBe(firstCell0[i])
      expect(cells[0]!.getContext()).toBe(firstCtx0[i])
    }

    // Swapping columns invalidates entries even for rows still resident in prev generation
    table3k.setOptions((prev) => ({ ...prev, columns: [...columns] }))
    const prevGenCellsAfter = rows[1500]!.getVisibleCells()
    expect(prevGenCellsAfter).not.toBe(firstCells[1500])
    expect(rows[1500]!.getVisibleCells()).toBe(prevGenCellsAfter)

    // 5b: calling getStartVisibleCells/getEndVisibleCells with no pinned cols before
    // getVisibleCells must keep start/end arrays referentially stable
    const pinTable = constructTable({
      features: fullFeatures,
      data: makeAuditRows(5),
      columns,
      initialState: {
        columnPinning: { start: [], end: [] },
      },
    })

    const row0 = pinTable.getCoreRowModel().rows[0]!
    const startBefore = row0.getStartVisibleCells()
    const endBefore = row0.getEndVisibleCells()
    expect(startBefore).toEqual([])
    expect(endBefore).toEqual([])

    const visible = row0.getVisibleCells()
    expect(visible).toHaveLength(3)

    expect(row0.getStartVisibleCells()).toBe(startBefore)
    expect(row0.getEndVisibleCells()).toBe(endBefore)
  })

  it('6. createFilteredRowModel keeps coreRowModel.flatRows lazy when 0 filters are active', () => {
    const columns: Array<ColumnDef<typeof fullFeatures, AuditRow, unknown>> = [
      { id: 'id', accessorKey: 'id' },
      { id: 'score', accessorKey: 'score' },
    ]

    const table = constructTable({
      features: fullFeatures,
      data: makeAuditRows(50),
      columns,
    })

    const filtered = table.getFilteredRowModel()
    const core = table.getCoreRowModel()

    expect(filtered).toBe(core)
    expect(
      typeof Object.getOwnPropertyDescriptor(core, 'flatRows')?.get,
    ).toBe('function')
    expect(
      typeof Object.getOwnPropertyDescriptor(core, 'rowsById')?.get,
    ).toBe('function')
  })

  it('7. rowPinning handles removing options.getRowId without rebuilding data and pinning 16 rows accurately', () => {
    const columns: Array<ColumnDef<typeof fullFeatures, AuditRow, unknown>> = [
      { id: 'id', accessorKey: 'id' },
      { id: 'score', accessorKey: 'score' },
    ]

    // 7a: removing options.getRowId without changing data must still resolve pinned row '0' at index 1
    const data = makeAuditRows(10)
    const table = constructTable({
      features: fullFeatures,
      data,
      columns,
      getRowId: (_row, index) => (index === 1 ? '0' : `custom-${index}`),
      initialState: {
        rowPinning: { top: ['0'], bottom: [] },
      },
    })

    const coreBefore = table.getCoreRowModel()
    expect(coreBefore.rows[0]!.id).toBe('custom-0')
    expect(coreBefore.rows[1]!.id).toBe('0')

    table.setOptions((prev) => ({ ...prev, getRowId: undefined }))

    expect(table.getCoreRowModel()).toBe(coreBefore)
    const topRows = table.getTopRows()
    expect(topRows).toHaveLength(1)
    expect(topRows[0]).toBe(coreBefore.rows[1])
    expect(table.getCenterRows()).toHaveLength(9)
    expect(table.getCenterRows().includes(coreBefore.rows[1]!)).toBe(false)

    // 7b: pinning 16 rows '0'..'15' on >256 rows produces exact getCenterRows()
    const largeCount = 320
    const pin16 = Array.from({ length: 16 }, (_, i) => String(i))
    const largeTable = constructTable({
      features: fullFeatures,
      data: makeAuditRows(largeCount),
      columns,
      manualPagination: true,
      initialState: {
        rowPinning: { top: pin16, bottom: [] },
      },
    })

    const center16 = largeTable.getCenterRows()
    expect(center16).toHaveLength(largeCount - 16)
    expect(center16.map((r) => r.id)).toEqual(
      Array.from({ length: largeCount - 16 }, (_, i) => String(i + 16)),
    )

    // Also verify <= 3 fast path boundary (3 pinned rows) and 4-row fallback boundary
    largeTable.setRowPinning({ top: ['0', '160'], bottom: ['319'] })
    const center3 = largeTable.getCenterRows()
    expect(center3).toHaveLength(largeCount - 3)
    expect(center3[0]!.id).toBe('1')
    expect(center3[158]!.id).toBe('159')
    expect(center3[159]!.id).toBe('161')
    expect(center3[center3.length - 1]!.id).toBe('318')

    largeTable.setRowPinning({ top: ['0', '1', '2', '3'], bottom: [] })
    const center4 = largeTable.getCenterRows()
    expect(center4).toHaveLength(largeCount - 4)
    expect(center4[0]!.id).toBe('4')
  })

  it('8. rowPinning does not treat custom getRowId coreRowModel as flat stock when row 0 happens to have id "0"', () => {
    const columns: Array<ColumnDef<typeof fullFeatures, AuditRow, unknown>> = [
      { id: 'id', accessorKey: 'id' },
      { id: 'score', accessorKey: 'score' },
    ]

    const table = constructTable({
      features: fullFeatures,
      data: makeAuditRows(300),
      columns,
      manualPagination: true,
      getRowId: (_row, i) => (i === 0 ? '0' : i === 1 ? '2' : `custom-${i}`),
      initialState: {
        rowPinning: { top: ['2'], bottom: [] },
      },
    })

    const coreBefore = table.getCoreRowModel()
    expect(coreBefore.rows[0]!.id).toBe('0')
    expect(coreBefore.rows[1]!.id).toBe('2')

    // Removing getRowId without rebuilding data must not activate stock-index lookup
    table.setOptions((prev) => ({ ...prev, getRowId: undefined }))

    expect(table.getCoreRowModel()).toBe(coreBefore)
    const topRows = table.getTopRows()
    expect(topRows).toHaveLength(1)
    expect(topRows[0]).toBe(coreBefore.rows[1])
    const centerRows = table.getCenterRows()
    expect(centerRows).toHaveLength(299)
    expect(centerRows.includes(coreBefore.rows[1]!)).toBe(false)
  })

  it('9. grouped leaf cloning does not leak pre-read depth-0 _groupingValuesCache entries for non-grouped columns', () => {
    const data: Array<AuditRow> = [
      { id: 'r0', groupA: 'A', groupB: 'P', score: 10, tag: 'alpha' },
      { id: 'r1', groupA: 'A', groupB: 'Q', score: 20, tag: 'beta' },
    ]

    const columns: Array<ColumnDef<typeof fullFeatures, AuditRow, unknown>> = [
      { id: 'groupA', accessorKey: 'groupA' },
      {
        id: 'tag',
        accessorKey: 'tag',
        getGroupingValue: (original, _index, row) =>
          `${original.tag}:d${row.depth}`,
      },
    ]

    const table = constructTable({
      features: fullFeatures,
      data,
      columns,
      initialState: { grouping: ['groupA'] },
    })

    const coreRow0 = table.getCoreRowModel().rows[0]!
    // Pre-populate depth-0 _groupingValuesCache['tag'] BEFORE grouping runs
    expect(coreRow0.getGroupingValue('tag')).toBe('alpha:d0')

    const groupRow = table.getGroupedRowModel().rows[0]!
    const clonedLeaf0 = groupRow.subRows[0]!
    expect(clonedLeaf0.depth).toBe(1)

    // Depth-1 cloned leaf must NOT inherit stale depth-0 cached value for non-grouped 'tag'
    expect(clonedLeaf0.getGroupingValue('tag')).toBe('alpha:d1')
    expect(coreRow0.getGroupingValue('tag')).toBe('alpha:d0')
  })

  it('10. table.getHeaderGroups and cellSelection.getCellSelectionColumnIndexes invalidate when defaultColumn changes', () => {
    const sheetFeatures = testFeatures({
      cellSelectionFeature,
      columnVisibilityFeature,
      columnPinningFeature,
    })

    const columns: Array<ColumnDef<typeof sheetFeatures, AuditRow, unknown>> = [
      { accessorKey: 'id' },
      {} as ColumnDef<typeof sheetFeatures, AuditRow, unknown>,
    ]

    const table = constructTable({
      features: sheetFeatures,
      data: makeAuditRows(3),
      columns,
      defaultColumn: { header: 'colX' },
    })

    expect(table.getHeaderGroups()[0]!.headers[0]!.column.columnDef.header).toBe(
      'colX',
    )
    expect(table.getCellSelectionColumnIndexes()).toEqual({ id: 0, colX: 1 })

    table.setOptions((prev) => ({
      ...prev,
      defaultColumn: { header: 'colY' },
    }))

    expect(table.getHeaderGroups()[0]!.headers[0]!.column.columnDef.header).toBe(
      'colY',
    )
    expect(table.getCellSelectionColumnIndexes()).toEqual({ id: 0, colY: 1 })
  })

  it('11. createSortedRowModel does not serve stale sortKeysCache across re-sorts for stateful custom constructSortFn', () => {
    let factor = 1
    const statefulSort = constructSortFn({
      resolveDataValue: (v) => (v as number) * factor,
      sort: (a, b) => ((a as number) > (b as number) ? 1 : (a as number) < (b as number) ? -1 : 0),
    })

    const data: Array<AuditRow> = [
      { id: 'a', groupA: 'X', groupB: 'P', score: 10, tag: 't1' },
      { id: 'b', groupA: 'X', groupB: 'Q', score: 20, tag: 't2' },
    ]
    const columns: Array<ColumnDef<typeof fullFeatures, AuditRow, unknown>> = [
      { id: 'score', accessorKey: 'score', sortFn: statefulSort },
    ]

    const table = constructTable({
      features: fullFeatures,
      data,
      columns,
      initialState: { sorting: [{ id: 'score', desc: false }] },
    })

    // factor = 1: a=10, b=20 -> asc = ['a', 'b']
    expect(table.getSortedRowModel().rows.map((r) => r.original.id)).toEqual([
      'a',
      'b',
    ])

    // Flip external factor = -1 -> resolved values become a=-10, b=-20, so desc MUST be ['a', 'b']
    factor = -1
    table.setSorting([{ id: 'score', desc: true }])
    expect(table.getSortedRowModel().rows.map((r) => r.original.id)).toEqual([
      'a',
      'b',
    ])
  })

  it('12. rowSelection empty-state checks, globalFiltering canFilter probe, and flat grouping keep coreRowModel.flatRows lazy', () => {
    const columns: Array<ColumnDef<typeof fullFeatures, AuditRow, unknown>> = [
      { id: 'groupA', accessorKey: 'groupA' },
      { id: 'score', accessorKey: 'score' },
    ]

    const table = constructTable({
      features: fullFeatures,
      data: makeAuditRows(20),
      columns,
      manualPagination: true,
      initialState: { grouping: ['groupA'] },
    })

    const core = table.getCoreRowModel()
    expect(table.getIsAllRowsSelected()).toBe(false)
    expect(table.getIsAllPageRowsSelected()).toBe(false)
    expect(table.getIsSomePageRowsSelected()).toBe(false)
    expect(table.getColumn('score')!.getCanGlobalFilter()).toBe(true)
    expect(table.getGroupedRowModel().rows).toHaveLength(2)

    expect(
      typeof Object.getOwnPropertyDescriptor(core, 'flatRows')?.get,
    ).toBe('function')
  })

  it('13. cell.getValue matches row.getValue on duplicate column IDs both before and after _valuesCache materializes', () => {
    const columns: Array<ColumnDef<typeof fullFeatures, AuditRow, unknown>> = [
      { id: 'dup', accessorKey: 'groupA' },
      { id: 'dup', accessorKey: 'groupB' },
      { id: 'calc', accessorFn: (r) => r.score * 2 },
    ]

    const table = constructTable({
      features: fullFeatures,
      data: makeAuditRows(2),
      columns,
    })

    const row = table.getCoreRowModel().rows[0]!
    const cells = row.getAllCells()

    // Before _valuesCache materializes, cells[0] must match row.getValue('dup') ('P', last wins)
    expect(row.getValue('dup')).toBe('P')
    expect(cells[0]!.getValue()).toBe('P')

    // Materialize row._valuesCache via accessorFn column
    expect(row.getValue('calc')).toBe(20)

    // Value must remain consistent after _valuesCache exists
    expect(cells[0]!.getValue()).toBe('P')
    expect(row.getValue('dup')).toBe('P')
  })

  it('14. cell.getValue and row.getValue honor custom table.getColumn overrides before and after _valuesCache materializes', () => {
    const columns: Array<ColumnDef<typeof fullFeatures, AuditRow, unknown>> = [
      { id: 'groupA', accessorKey: 'groupA' },
      { id: 'groupB', accessorKey: 'groupB' },
      { id: 'calc', accessorFn: (r) => r.score * 2 },
    ]

    const table = constructTable({
      features: fullFeatures,
      data: makeAuditRows(2),
      columns,
    })

    const origGetColumn = table.getColumn
    table.getColumn = (id) =>
      origGetColumn(id === 'groupA' ? 'groupB' : id)

    const row = table.getCoreRowModel().rows[0]!
    const cellA = row.getAllCells()[0]!

    expect(row.getValue('groupA')).toBe('P')
    expect(cellA.getValue()).toBe('P')

    // Materialize _valuesCache and verify still consistent
    expect(row.getValue('calc')).toBe(20)
    expect(cellA.getValue()).toBe('P')
    expect(row.getValue('groupA')).toBe('P')
  })

  it('15. createSortedRowModel reuses cached RowModel on equivalent inline columns re-render and invalidates on sort option changes', () => {
    const data = makeAuditRows(10)
    let sortCalls = 0
    const trackedSort = (
      rowA: { getValue: (id: string) => unknown },
      rowB: { getValue: (id: string) => unknown },
      id: string,
    ) => {
      sortCalls++
      return (rowA.getValue(id) as number) - (rowB.getValue(id) as number)
    }

    const makeCols = (
      invertSorting = false,
      accessorKey: 'score' | 'id' = 'score',
    ): Array<ColumnDef<typeof fullFeatures, AuditRow, unknown>> => [
      { id: 'score', accessorKey, sortFn: trackedSort, invertSorting },
    ]

    const table = constructTable({
      features: fullFeatures,
      data,
      columns: makeCols(false),
      initialState: { sorting: [{ id: 'score', desc: false }] },
    })

    const sorted1 = table.getSortedRowModel()
    expect(sortCalls).toBeGreaterThan(0)
    const callsAfterFirst = sortCalls

    // Equivalent inline columns array re-render must reuse cached RowModel in O(C)
    table.setOptions((prev) => ({ ...prev, columns: makeCols(false) }))
    const sorted2 = table.getSortedRowModel()
    expect(sorted2).toBe(sorted1)
    expect(sortCalls).toBe(callsAfterFirst)

    // Changing invertSorting must invalidate and re-sort
    table.setOptions((prev) => ({ ...prev, columns: makeCols(true) }))
    const sorted3 = table.getSortedRowModel()
    expect(sorted3).not.toBe(sorted1)
    expect(sorted3.rows[0]!.original.score).toBe(100)
    expect(sortCalls).toBeGreaterThan(callsAfterFirst)
  })

  it('16. createFilteredRowModel reuses cached RowModel on equivalent inline columns re-render and invalidates on filter option changes', () => {
    const data = makeAuditRows(10)
    let filterCalls = 0
    const trackedFilter = (
      row: { getValue: (id: string) => unknown },
      id: string,
      value: unknown,
    ) => {
      filterCalls++
      return row.getValue(id) === value
    }

    const makeCols = (
      accessorKey: 'groupA' | 'groupB' = 'groupA',
    ): Array<ColumnDef<typeof fullFeatures, AuditRow, unknown>> => [
      { id: 'group', accessorKey, filterFn: trackedFilter },
      { id: 'score', accessorKey: 'score' },
    ]

    const table = constructTable({
      features: fullFeatures,
      data,
      columns: makeCols('groupA'),
      initialState: { columnFilters: [{ id: 'group', value: 'X' }] },
    })

    const filtered1 = table.getFilteredRowModel()
    expect(filtered1.rows).toHaveLength(5)
    const callsAfterFirst = filterCalls

    // Equivalent inline columns must reuse cached filtered RowModel in O(C)
    table.setOptions((prev) => ({ ...prev, columns: makeCols('groupA') }))
    const filtered2 = table.getFilteredRowModel()
    expect(filtered2).toBe(filtered1)
    expect(filterCalls).toBe(callsAfterFirst)

    // Changing accessorKey must invalidate and re-filter
    table.setOptions((prev) => ({ ...prev, columns: makeCols('groupB') }))
    const filtered3 = table.getFilteredRowModel()
    expect(filtered3).not.toBe(filtered1)
    expect(filtered3.rows).toHaveLength(0)
  })

  it('17. createGroupedRowModel reuses cached RowModel on equivalent inline columns re-render and invalidates on aggregationFn changes', () => {
    const data = makeAuditRows(6)
    const makeCols = (
      aggregationFn: 'sum' | 'mean' = 'sum',
    ): Array<ColumnDef<typeof fullFeatures, AuditRow, unknown>> => [
      { id: 'groupA', accessorKey: 'groupA' },
      { id: 'score', accessorKey: 'score', aggregationFn },
    ]

    const table = constructTable({
      features: fullFeatures,
      data,
      columns: makeCols('sum'),
      initialState: { grouping: ['groupA'] },
    })

    const grouped1 = table.getGroupedRowModel()
    expect(grouped1.rows[0]!.getValue('score')).toBe(10 + 30 + 50)

    // Equivalent inline columns must reuse cached grouped RowModel in O(C)
    table.setOptions((prev) => ({ ...prev, columns: makeCols('sum') }))
    const grouped2 = table.getGroupedRowModel()
    expect(grouped2).toBe(grouped1)

    // Changing aggregationFn on non-grouped column MUST invalidate so new aggregation runs
    table.setOptions((prev) => ({ ...prev, columns: makeCols('mean') }))
    const grouped3 = table.getGroupedRowModel()
    expect(grouped3).not.toBe(grouped1)
    expect(grouped3.rows[0]!.getValue('score')).toBe(30)
  })

  it('18. collapsed grouped row selection checks and toggleSelected preserve lazy subRows while honoring depth-dependent enableRowSelection predicates', () => {
    const columns: Array<ColumnDef<typeof fullFeatures, AuditRow, unknown>> = [
      { id: 'groupA', accessorKey: 'groupA' },
      { id: 'groupB', accessorKey: 'groupB' },
      { id: 'score', accessorKey: 'score' },
    ]

    const table = constructTable({
      features: fullFeatures,
      data: makeAuditRows(20),
      columns,
      initialState: { grouping: ['groupA', 'groupB'] },
    })

    const topGroup = table.getGroupedRowModel().rows[0]!
    const deepGroup = topGroup.subRows[0]!
    const isLazy = () => isLazyProtoProp(deepGroup, 'subRows')

    expect(isLazy()).toBe(true)

    // Empty selection checks must stay lazy
    expect(topGroup.getIsSomeSelected()).toBe(false)
    expect(deepGroup.getIsSomeSelected()).toBe(false)
    expect(deepGroup.getIsAllSubRowsSelected()).toBe(false)
    expect(table.getIsSomePageRowsSelected()).toBe(false)
    expect(isLazy()).toBe(true)

    // Partial leaf selection + indeterminate check must stay lazy
    table.setRowSelection({ '0': true })
    expect(deepGroup.getIsSomeSelected()).toBe(true)
    expect(deepGroup.getIsAllSubRowsSelected()).toBe(false)
    expect(topGroup.getIsSomeSelected()).toBe(true)
    expect(table.getIsSomePageRowsSelected()).toBe(true)
    expect(isLazy()).toBe(true)

    // Toggling collapsed group selection on default boolean enableRowSelection must stay lazy
    deepGroup.toggleSelected(true)
    expect(deepGroup.getIsSelected()).toBe(true)
    expect(deepGroup.getIsAllSubRowsSelected()).toBe(true)
    expect(isLazy()).toBe(true)

    // Depth/parentId-dependent enableRowSelection predicate MUST still receive cloned leaf metadata
    const predTable = constructTable({
      features: fullFeatures,
      data: makeAuditRows(6),
      columns,
      enableRowSelection: (r) =>
        r.depth === 0 || (r.depth === 1 && r.parentId === 'groupA:X'),
      initialState: {
        grouping: ['groupA'],
        rowSelection: { '0': true, '2': true, '4': true },
      },
    })
    const groupX = predTable.getGroupedRowModel().rows[0]!
    const groupY = predTable.getGroupedRowModel().rows[1]!
    expect(groupX.getIsAllSubRowsSelected()).toBe(true)
    expect(groupY.getIsAllSubRowsSelected()).toBe(false)
    expect(groupY.getIsSomeSelected()).toBe(false)
  })

  it('19. flat row selection lifecycle keeps coreRowModel.flatRows & rowsById lazy and tracks excluded ids accurately', () => {
    const columns: Array<ColumnDef<typeof fullFeatures, AuditRow, unknown>> = [
      { id: 'score', accessorKey: 'score' },
    ]
    const table = constructTable({
      features: fullFeatures,
      data: makeAuditRows(5),
      columns,
    })

    const core = table.getCoreRowModel()
    const isFlatLazy = () =>
      typeof Object.getOwnPropertyDescriptor(core, 'flatRows')?.get ===
      'function'
    const isByIdLazy = () =>
      typeof Object.getOwnPropertyDescriptor(core, 'rowsById')?.get ===
      'function'

    expect(isFlatLazy()).toBe(true)
    expect(isByIdLazy()).toBe(true)

    // Step 1: Select row 0 -> getIsAllRowsSelected must NOT materialize flatRows
    core.rows[0]!.toggleSelected(true)
    expect(table.getIsSomeRowsSelected()).toBe(true)
    expect(table.getIsAllRowsSelected()).toBe(false)
    expect(isFlatLazy()).toBe(true)
    expect(isByIdLazy()).toBe(true)

    // Step 2: Select All after row 0 already selected -> stays lazy & all selected
    table.toggleAllRowsSelected(true)
    expect(table.getIsAllRowsSelected()).toBe(true)
    expect(table.getSelectedRowModel().rows).toHaveLength(5)
    expect(isFlatLazy()).toBe(true)
    expect(isByIdLazy()).toBe(true)

    // Step 3: Uncheck last row -> not all selected, 4 selected rows
    core.rows[4]!.toggleSelected(false)
    expect(table.getIsAllRowsSelected()).toBe(false)
    expect(table.getIsSomeRowsSelected()).toBe(true)
    expect(table.getSelectedRowModel().rows).toHaveLength(4)
    expect(isFlatLazy()).toBe(true)

    // Step 4: Re-check last row -> back to all selected
    core.rows[4]!.toggleSelected(true)
    expect(table.getIsAllRowsSelected()).toBe(true)
    expect(table.getSelectedRowModel().rows).toHaveLength(5)

    // Step 5: Uncheck last row then Clear All -> 0 selected, still lazy
    core.rows[4]!.toggleSelected(false)
    table.toggleAllRowsSelected(false)
    expect(table.getIsSomeRowsSelected()).toBe(false)
    expect(table.getIsAllRowsSelected()).toBe(false)
    expect(Object.keys(table.atoms.rowSelection.get())).toHaveLength(0)
    expect(isFlatLazy()).toBe(true)
    expect(isByIdLazy()).toBe(true)

    // 1-row edge case: Select All then uncheck sole row -> not some, not all
    const oneTable = constructTable({
      features: fullFeatures,
      data: makeAuditRows(1),
      columns,
    })
    oneTable.toggleAllRowsSelected(true)
    expect(oneTable.getIsAllRowsSelected()).toBe(true)
    oneTable.getCoreRowModel().rows[0]!.toggleSelected(false)
    expect(oneTable.getIsSomeRowsSelected()).toBe(false)
    expect(oneTable.getIsAllRowsSelected()).toBe(false)
  })

  it('20. allSelectedRowModelMap preserves foreign keys, filtered subsets, and enableRowSelection predicates', () => {
    const columns: Array<ColumnDef<typeof fullFeatures, AuditRow, unknown>> = [
      { id: 'groupA', accessorKey: 'groupA' },
      { id: 'score', accessorKey: 'score' },
    ]
    const table = constructTable({
      features: fullFeatures,
      data: makeAuditRows(4),
      columns,
      initialState: { rowSelection: { ghost: true } },
    })

    // Foreign key 'ghost' must survive Select All, single-row uncheck, and Clear All
    table.toggleAllRowsSelected(true)
    expect(table.getIsAllRowsSelected()).toBe(true)
    expect(table.getSelectedRowModel().rows).toHaveLength(4)
    expect(table.atoms.rowSelection.get().ghost).toBe(true)

    table.getCoreRowModel().rows[3]!.toggleSelected(false)
    expect(table.getIsAllRowsSelected()).toBe(false)
    expect(table.atoms.rowSelection.get().ghost).toBe(true)

    table.toggleAllRowsSelected(false)
    expect(table.atoms.rowSelection.get()).toEqual({ ghost: true })

    // Filtering out the unchecked row makes the filtered view all-selected
    const filterTable = constructTable({
      features: fullFeatures,
      data: makeAuditRows(4),
      columns,
    })
    filterTable.toggleAllRowsSelected(true)
    // Row 3 has groupA: 'Y' (odd index), rows 0 & 2 have groupA: 'X'
    filterTable.getCoreRowModel().rows[3]!.toggleSelected(false)
    expect(filterTable.getIsAllRowsSelected()).toBe(false)
    filterTable.setColumnFilters([{ id: 'groupA', value: 'X' }])
    expect(filterTable.getIsAllRowsSelected()).toBe(true)

    // Unfiltered table with predicate marking the unchecked row non-selectable -> all selectable rows ARE selected
    filterTable.setColumnFilters([])
    filterTable.setOptions((prev) => ({
      ...prev,
      enableRowSelection: (r) => r.id !== '3',
    }))
    expect(filterTable.getIsAllRowsSelected()).toBe(true)
  })

  it('21. column auto-sort resolution & toggleSorting keep coreRowModel.flatRows/rowsById lazy', () => {
    const columns: Array<ColumnDef<typeof fullFeatures, AuditRow, unknown>> = [
      { id: 'groupA', accessorKey: 'groupA' },
      { id: 'score', accessorKey: 'score' },
    ]
    const table = constructTable({
      features: fullFeatures,
      data: makeAuditRows(20),
      columns,
    })

    const core = table.getCoreRowModel()
    const isFlatLazy = () =>
      typeof Object.getOwnPropertyDescriptor(core, 'flatRows')?.get ===
      'function'
    const isByIdLazy = () =>
      typeof Object.getOwnPropertyDescriptor(core, 'rowsById')?.get ===
      'function'

    expect(isFlatLazy()).toBe(true)
    expect(isByIdLazy()).toBe(true)

    const scoreCol = table.getColumn('score')!
    const groupCol = table.getColumn('groupA')!
    expect(scoreCol.getAutoSortDir()).toBe('desc')
    expect(groupCol.getAutoSortDir()).toBe('asc')
    expect(isFlatLazy()).toBe(true)
    expect(isByIdLazy()).toBe(true)

    // Full toggleSorting -> sortedRowModel -> flip -> clear must keep core lazy
    scoreCol.toggleSorting()
    expect(table.getSortedRowModel().rows).toHaveLength(20)
    expect(isFlatLazy()).toBe(true)
    expect(isByIdLazy()).toBe(true)

    scoreCol.toggleSorting()
    expect(table.getSortedRowModel().rows).toHaveLength(20)
    expect(isFlatLazy()).toBe(true)
    expect(isByIdLazy()).toBe(true)

    table.resetSorting(true)
    expect(isFlatLazy()).toBe(true)
    expect(isByIdLazy()).toBe(true)
  })

  it('22. fast Int32 radix sort matches compareBasic across asc/desc, ties, negatives, -0, and bailouts', () => {
    interface NumRow {
      id: number
      small: number
      wide: number
      mixed: number | string | null | undefined
    }

    const rows: Array<NumRow> = []
    for (let i = 0; i < 400; i++) {
      // small: range <= 65535 (includes negatives, -0/+0, repeated ties)
      const small = i % 7 === 0 ? -0 : (i % 19) - 9
      // wide: range > 65535 (includes extremes near Int32 bounds + duplicates)
      const wide =
        i % 50 === 0
          ? -2_147_483_648
          : i % 50 === 1
            ? 2_147_483_647
            : ((i * 7919) % 500_000) - 250_000
      const mixed =
        i === 350
          ? 1.5
          : i === 351
            ? Number.NaN
            : i === 352
              ? null
              : i === 353
                ? undefined
                : i % 11
      rows.push({ id: i, small, wide, mixed })
    }

    const columns: Array<ColumnDef<typeof fullFeatures, NumRow, unknown>> = [
      { id: 'small', accessorKey: 'small', sortFn: 'basic' },
      { id: 'wide', accessorKey: 'wide', sortFn: 'basic' },
      { id: 'mixed', accessorKey: 'mixed', sortFn: 'basic' },
    ]
    const table = constructTable({
      features: fullFeatures,
      data: rows,
      columns,
    })

    const assertMatchesOracle = (col: 'small' | 'wide', desc: boolean) => {
      table.setSorting([{ id: col, desc }])
      const got = table.getSortedRowModel().rows.map((r) => r.original.id)
      const expected = [...rows]
        .sort((a, b) => {
          const av = a[col]
          const bv = b[col]
          if (av !== bv) return (av > bv ? 1 : -1) * (desc ? -1 : 1)
          return a.id - b.id
        })
        .map((r) => r.id)
      expect(got).toEqual(expected)
    }

    assertMatchesOracle('small', false)
    assertMatchesOracle('small', true)
    assertMatchesOracle('wide', false)
    assertMatchesOracle('wide', true)

    // Mixed non-Int32 values (float, NaN, null, undefined) must cleanly fall back
    // Default sortUndefined: 1 places undefined last, right after NaN in asc.
    table.setSorting([{ id: 'mixed', desc: false }])
    const mixedAsc = table.getSortedRowModel().rows
    expect(mixedAsc).toHaveLength(400)
    expect(mixedAsc.some((r) => r.original.id === 350)).toBe(true)
    expect(Number.isNaN(mixedAsc[398]!.original.mixed)).toBe(true)
    expect(mixedAsc[399]!.original.mixed).toBeUndefined()
  })

  it('23. small-dict string counting sort preserves alphanumeric/text/basic tie stability, prototype safety, case sensitivity, and bailouts', () => {
    interface StrRow {
      id: number
      label: string
      proto: string
      sameCi: string
      mixed: string | number | null | undefined
      uniq: string
    }

    const labels = [
      'item1',
      'item01',
      'item2',
      'item10',
      'Item01',
      'alpha',
      'BETA',
      'item02',
    ]
    const protos = ['__proto__', 'constructor', 'toString', '', 'valueOf']
    const rows: Array<StrRow> = []
    for (let i = 0; i < 2300; i++) {
      rows.push({
        id: i,
        label: labels[i % labels.length]!,
        proto: protos[i % protos.length]!,
        sameCi: i % 2 === 0 ? 'Alpha' : 'alpha',
        mixed:
          i === 400
            ? undefined
            : i === 401
              ? null
              : i === 402
                ? 42
                : labels[i % labels.length]!,
        uniq: `u-${(i * 131) % 2300}`,
      })
    }

    const columns: Array<ColumnDef<typeof fullFeatures, StrRow, unknown>> = [
      { id: 'label', accessorKey: 'label', sortFn: 'alphanumeric' },
      {
        id: 'labelCs',
        accessorKey: 'label',
        sortFn: 'alphanumericCaseSensitive',
      },
      { id: 'labelText', accessorKey: 'label', sortFn: 'text' },
      { id: 'protoBasic', accessorKey: 'proto', sortFn: 'basic' },
      { id: 'sameCi', accessorKey: 'sameCi', sortFn: 'alphanumeric' },
      { id: 'mixed', accessorKey: 'mixed', sortFn: 'alphanumeric' },
      { id: 'uniq', accessorKey: 'uniq', sortFn: 'alphanumeric' },
    ]
    const table = constructTable({
      features: fullFeatures,
      data: rows,
      columns,
    })

    // Under alphanumeric, "item1", "item01", and "Item01" compare equal (0)
    // and MUST preserve original row.id order in both asc and desc!
    for (const desc of [false, true]) {
      table.setSorting([{ id: 'label', desc }])
      const sorted = table.getSortedRowModel().rows
      const eqRun = sorted
        .filter(
          (r) =>
            r.original.label.toLowerCase().replace(/^item0+/, 'item') ===
            'item1',
        )
        .map((r) => r.original.id)
      for (let i = 1; i < eqRun.length; i++) {
        expect(eqRun[i]!).toBeGreaterThan(eqRun[i - 1]!)
      }
      const first2 = sorted.findIndex((r) => r.original.label === 'item2')
      const first10 = sorted.findIndex((r) => r.original.label === 'item10')
      expect(desc ? first10 < first2 : first2 < first10).toBe(true)
    }

    // Case-sensitive alphanumeric separates "Item01" ('I' < 'i') from "item1"/"item01",
    // while keeping "item1" and "item01" tie-stable!
    table.setSorting([{ id: 'labelCs', desc: false }])
    const csRows = table.getSortedRowModel().rows
    expect(
      csRows.findIndex((r) => r.original.label === 'Item01'),
    ).toBeLessThan(csRows.findIndex((r) => r.original.label === 'item1'))
    const csEqRun = csRows
      .filter(
        (r) => r.original.label === 'item1' || r.original.label === 'item01',
      )
      .map((r) => r.original.id)
    for (let i = 1; i < csEqRun.length; i++) {
      expect(csEqRun[i]!).toBeGreaterThan(csEqRun[i - 1]!)
    }

    // Text sort (lexicographical case-insensitive: "item01" < "item1" < "item10" < "item2")
    table.setSorting([{ id: 'labelText', desc: false }])
    const textRows = table.getSortedRowModel().rows
    expect(
      textRows.findIndex((r) => r.original.label === 'item10'),
    ).toBeLessThan(textRows.findIndex((r) => r.original.label === 'item2'))

    // Prototype-polluting keys under basic string sort
    table.setSorting([{ id: 'protoBasic', desc: false }])
    const protoVals = table
      .getSortedRowModel()
      .rows.map((r) => r.original.proto)
    expect(protoVals[0]).toBe('')
    expect(protoVals[protoVals.length - 1]).toBe('valueOf')

    // All-equal equivalence class under CI sort preserves original order
    table.setSorting([{ id: 'sameCi', desc: true }])
    const sameIds = table.getSortedRowModel().rows.map((r) => r.original.id)
    expect(sameIds[0]).toBe(0)
    expect(sameIds[1]).toBe(1)
    expect(sameIds[sameIds.length - 1]).toBe(2299)

    // Mixed non-string values cleanly bail out to full sort with sortUndefined: 1
    table.setSorting([{ id: 'mixed', desc: false }])
    const mixedRows = table.getSortedRowModel().rows
    expect(mixedRows).toHaveLength(2300)
    expect(mixedRows[mixedRows.length - 1]!.original.id).toBe(400)
    expect(mixedRows[0]!.original.id).toBe(401)

    // >2048 unique strings must cleanly bail out to full TimSort with exact order
    table.setSorting([{ id: 'uniq', desc: false }])
    const uniqIds = table.getSortedRowModel().rows.map((r) => r.original.uniq)
    expect(uniqIds[0]).toBe('u-0')
    expect(uniqIds[1]).toBe('u-1')
    expect(uniqIds[2]).toBe('u-2')
    expect(uniqIds[uniqIds.length - 1]).toBe('u-2299')
  })

  it('24. lazy row columnFilters/columnFiltersMeta keep coreRowModel flatRows/rowsById lazy and match faceted/clear/throw semantics', () => {
    interface FiltRow {
      id: number
      dept: string
      salary: number
    }
    const data: Array<FiltRow> = [
      { id: 0, dept: 'Engineering', salary: 150_000 },
      { id: 1, dept: 'Sales', salary: 130_000 },
      { id: 2, dept: 'Engineering', salary: 90_000 },
      { id: 3, dept: 'Design', salary: 160_000 },
    ]
    const facetFeatures = testFeatures({
      ...fullFeatures,
      columnFacetingFeature,
      facetedRowModel: createFacetedRowModel(),
    })
    const table = constructTable({
      features: facetFeatures,
      data,
      columns: [
        { id: 'dept', accessorKey: 'dept' },
        { id: 'salary', accessorKey: 'salary' },
      ],
    })

    const core = table.getCoreRowModel()
    const isFlatLazy = () =>
      typeof Object.getOwnPropertyDescriptor(core, 'flatRows')?.get ===
      'function'
    const isByIdLazy = () =>
      typeof Object.getOwnPropertyDescriptor(core, 'rowsById')?.get ===
      'function'

    for (const row of core.rows) {
      expect(Object.prototype.hasOwnProperty.call(row, 'columnFilters')).toBe(
        false,
      )
      expect(
        Object.prototype.hasOwnProperty.call(row, 'columnFiltersMeta'),
      ).toBe(false)
    }

    table.setColumnFilters([
      { id: 'dept', value: 'eng' },
      { id: 'salary', value: [120_000, 180_000] },
    ])
    const filtered = table.getFilteredRowModel()
    expect(filtered.rows.map((r) => r.original.id)).toEqual([0])
    expect(isFlatLazy()).toBe(true)
    expect(isByIdLazy()).toBe(true)
    expect(
      Object.prototype.hasOwnProperty.call(core.rows[0]!, 'columnFilters'),
    ).toBe(false)
    expect(
      Object.prototype.hasOwnProperty.call(core.rows[0]!, 'columnFiltersMeta'),
    ).toBe(false)

    expect(
      table
        .getColumn('dept')!
        .getFacetedRowModel()
        .rows.map((r) => r.original.id),
    ).toEqual([0, 1, 3])
    expect(
      table
        .getColumn('salary')!
        .getFacetedRowModel()
        .rows.map((r) => r.original.id),
    ).toEqual([0, 2])

    expect(core.rows[0]!.columnFilters).toEqual({ dept: true, salary: true })
    expect(core.rows[1]!.columnFilters).toEqual({ dept: false, salary: true })
    expect(core.rows[2]!.columnFilters).toEqual({ dept: true, salary: false })
    expect(core.rows[3]!.columnFilters).toEqual({ dept: false, salary: true })
    expect(core.rows[0]!.columnFilters).toBe(core.rows[0]!.columnFilters)

    table.resetColumnFilters(true)
    expect(table.getFilteredRowModel().rows).toHaveLength(4)
    expect(isFlatLazy()).toBe(true)
    expect(isByIdLazy()).toBe(true)
    expect(core.rows[0]!.columnFilters).toEqual({})
    expect(core.rows[1]!.columnFilters).toEqual({})

    table.setGlobalFilter('e')
    const allMatch = table.getFilteredRowModel()
    expect(allMatch.rows).toHaveLength(4)
    expect(isFlatLazy()).toBe(true)
    expect(isByIdLazy()).toBe(true)
    expect(
      typeof Object.getOwnPropertyDescriptor(allMatch, 'rowsById')?.get,
    ).toBe('function')
  })

  it('25. streaming >200k global search preserves text narrowing, numeric/NaN/Infinity matching, and lazy core', () => {
    interface BigRow {
      id: number
      name: string
      num: number
    }
    const count = 200_005
    const data = new Array<BigRow>(count)
    for (let i = 0; i < count; i++) {
      data[i] = {
        id: i,
        name:
          i === 10
            ? 'Alice Chen'
            : i === 20
              ? 'Alina Park'
              : i === 30
                ? 'Bob'
                : 'Zed',
        num:
          i === 40
            ? Number.NaN
            : i === 50
              ? Number.POSITIVE_INFINITY
              : i === 60
                ? -987654
                : 100 + (i % 50),
      }
    }
    const table = constructTable({
      features: fullFeatures,
      data,
      columns: [
        { id: 'name', accessorKey: 'name' },
        { id: 'num', accessorKey: 'num' },
      ],
    })

    // Non-numeric text query skips numeric cells & supports monotonic narrowing
    table.setGlobalFilter('ali')
    expect(
      table.getFilteredRowModel().rows.map((r) => r.original.id),
    ).toEqual([10, 20])
    table.setGlobalFilter('alice c')
    expect(
      table.getFilteredRowModel().rows.map((r) => r.original.id),
    ).toEqual([10])

    // Numeric, NaN, and Infinity queries still match exact rows in streaming mode
    table.setGlobalFilter('-987654')
    expect(
      table.getFilteredRowModel().rows.map((r) => r.original.id),
    ).toEqual([60])
    table.setGlobalFilter('nan')
    expect(
      table.getFilteredRowModel().rows.map((r) => r.original.id),
    ).toEqual([40])
    table.setGlobalFilter('inf')
    expect(
      table.getFilteredRowModel().rows.map((r) => r.original.id),
    ).toEqual([50])

    // Clear resets O(1) while keeping core.flatRows & core.rowsById lazy
    table.setGlobalFilter('')
    const core = table.getCoreRowModel()
    expect(table.getFilteredRowModel().rows).toHaveLength(count)
    expect(
      typeof Object.getOwnPropertyDescriptor(core, 'flatRows')?.get,
    ).toBe('function')
    expect(
      typeof Object.getOwnPropertyDescriptor(core, 'rowsById')?.get,
    ).toBe('function')
  })

  it('26. custom getRowId flat tables unlock lazy bitset filtering, lazy flatRows, and selection while keeping row-pinning index fast path strictly default-ID only', () => {
    interface UidRow {
      uid: string
      dept: string
      salary: number
    }
    // Deliberately include swapped numeric-looking IDs ('2' at index 0, '0' at index 2)
    // to prove row pinning does NOT mistakenly index core.rows[+rowId].
    const data: Array<UidRow> = [
      { uid: '2', dept: 'Engineering', salary: 150000 },
      { uid: 'uuid-beta', dept: 'Sales', salary: 90000 },
      { uid: '0', dept: 'Engineering', salary: 110000 },
      { uid: 'uuid-delta', dept: 'Finance', salary: 170000 },
    ]
    const uidFeatures = testFeatures({
      ...fullFeatures,
      columnFacetingFeature,
      facetedRowModel: createFacetedRowModel(),
    })
    const table = constructTable({
      features: uidFeatures,
      data,
      columns: [
        { id: 'dept', accessorKey: 'dept' },
        { id: 'salary', accessorKey: 'salary' },
      ],
      getRowId: (r) => r.uid,
    })

    const core = table.getCoreRowModel()
    expect(typeof Object.getOwnPropertyDescriptor(core, 'flatRows')?.get).toBe(
      'function',
    )

    // Column filtering + faceting on custom getRowId uses lazy Uint32Array bitset (zero own columnFilters)
    table.setColumnFilters([
      { id: 'dept', value: 'eng' },
      { id: 'salary', value: [120000, 180000] },
    ])
    const filtered = table.getFilteredRowModel()
    expect(filtered.rows.map((r) => r.id)).toEqual(['2'])
    expect(
      core.rows.every(
        (r) => !Object.prototype.hasOwnProperty.call(r, 'columnFilters'),
      ),
    ).toBe(true)
    // Faceting excludes self filter cleanly via bitset
    expect(
      table
        .getColumn('dept')!
        .getFacetedRowModel()
        .rows.map((r) => r.id),
    ).toEqual(['2', 'uuid-delta'])
    expect(core.rows[0]!.columnFilters).toEqual({ dept: true, salary: true })
    expect(core.rows[2]!.columnFilters).toEqual({ dept: true, salary: false })

    // Global search + clear keeps core.flatRows lazy
    table.setColumnFilters([])
    table.setGlobalFilter('fin')
    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
      'uuid-delta',
    ])
    table.setGlobalFilter('')
    expect(table.getFilteredRowModel().rows).toHaveLength(4)
    expect(core.rows[0]!.columnFilters).toEqual({})

    // Auto-sort & row selection preserve lazy core.flatRows
    table.setSorting([{ id: 'salary', desc: true }])
    expect(table.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'uuid-delta',
      '2',
      '0',
      'uuid-beta',
    ])
    table.setSorting([])

    // Selection: single -> Select All -> uncheck -> recheck -> Clear All + foreign key preservation
    table.setRowSelection({ 'uuid-beta': true })
    table.toggleAllRowsSelected(true)
    expect(table.getIsAllRowsSelected()).toBe(true)
    expect(table.getIsSomeRowsSelected()).toBe(true)
    core.rows[1]!.toggleSelected(false)
    expect(table.getIsAllRowsSelected()).toBe(false)
    expect(table.getIsSomeRowsSelected()).toBe(true)
    core.rows[1]!.toggleSelected(true)
    expect(table.getIsAllRowsSelected()).toBe(true)
    expect(table.getIsSomeRowsSelected()).toBe(true)
    table.toggleAllRowsSelected(false)
    expect(table.getIsAllRowsSelected()).toBe(false)
    expect(table.getIsSomeRowsSelected()).toBe(false)

    // Foreign key in prior rowSelection is preserved on Select All
    table.setRowSelection({
      'foreign-id': true,
      'foreign-false': false as unknown as true,
    })
    table.toggleAllRowsSelected(true)
    expect(table.store.state.rowSelection).toEqual({
      '2': true,
      'uuid-beta': true,
      '0': true,
      'uuid-delta': true,
      'foreign-id': true,
      'foreign-false': false,
    })
    expect(table.getIsAllRowsSelected()).toBe(true)
    expect(typeof Object.getOwnPropertyDescriptor(core, 'flatRows')?.get).toBe(
      'function',
    )

    // Row pinning MUST resolve '0' to index 2 (salary 110000), NOT index 0 (salary 150000)
    table.setRowPinning({ top: ['0'], bottom: [] })
    expect(table.getTopRows().map((r) => r.original.salary)).toEqual([110000])
    expect(table.getCenterRows().map((r) => r.id)).toEqual([
      '2',
      'uuid-beta',
      'uuid-delta',
    ])
  })

  it('27. duplicate custom getRowId stays accurate across Select All -> uncheck to empty and bitset filtering', () => {
    interface DupRow {
      uid: string
      name: string
    }
    const twoDup: Array<DupRow> = [
      { uid: 'dup', name: 'Alice' },
      { uid: 'dup', name: 'Bob' },
    ]
    const t2 = constructTable({
      features: fullFeatures,
      data: twoDup,
      columns: [{ id: 'name', accessorKey: 'name' }],
      getRowId: (r) => r.uid,
    })

    // Select All -> uncheck row 0 empties selection completely (must NOT keep stale allSelectedRowModelMap entry)
    t2.toggleAllRowsSelected(true)
    expect(t2.getIsAllRowsSelected()).toBe(true)
    t2.getCoreRowModel().rows[0]!.toggleSelected(false)
    expect(t2.store.state.rowSelection).toEqual({})
    expect(t2.getIsAllRowsSelected()).toBe(false)
    expect(t2.getIsSomeRowsSelected()).toBe(false)

    // Bitset filtering indexes strictly by row.index, keeping duplicate-ID rows isolated
    t2.setColumnFilters([{ id: 'name', value: 'ali' }])
    expect(t2.getFilteredRowModel().rows.map((r) => r.original.name)).toEqual([
      'Alice',
    ])
    expect(t2.getCoreRowModel().rows[0]!.columnFilters).toEqual({ name: true })
    expect(t2.getCoreRowModel().rows[1]!.columnFilters).toEqual({ name: false })

    // 3 rows ('dup', 'dup', 'uniq'): Select All -> uncheck 'dup' -> still has 'uniq' selected -> recheck 'dup' -> all selected
    const t3 = constructTable({
      features: fullFeatures,
      data: [
        { uid: 'dup', name: 'Alice' },
        { uid: 'dup', name: 'Bob' },
        { uid: 'uniq', name: 'Carol' },
      ],
      columns: [{ id: 'name', accessorKey: 'name' }],
      getRowId: (r) => r.uid,
    })
    t3.toggleAllRowsSelected(true)
    t3.getCoreRowModel().rows[0]!.toggleSelected(false)
    expect(t3.getIsAllRowsSelected()).toBe(false)
    expect(t3.getIsSomeRowsSelected()).toBe(true)
    t3.getCoreRowModel().rows[0]!.toggleSelected(true)
    expect(t3.getIsAllRowsSelected()).toBe(true)
    expect(t3.getIsSomeRowsSelected()).toBe(true)
  })

  it('28. filterRowsByFlags falls back to filterRows on canFuseFlat subRows bailout and own row.columnFilters override', () => {
    const facetingFeatures = testFeatures({
      columnFilteringFeature,
      columnFacetingFeature,
      globalFilteringFeature,
      filterFns,
      filteredRowModel: createFilteredRowModel(),
      facetedRowModel: createFacetedRowModel(),
    })

    // (a) Stock-flat table where a row dynamically acquires subRows (triggers canFuseFlat bailout)
    const tSub = constructTable({
      features: facetingFeatures,
      data: [
        { id: 'p0', dept: 'Sales', salary: 50 },
        { id: 'p1', dept: 'Engineering', salary: 120 },
      ],
      columns: [
        { id: 'dept', accessorKey: 'dept', filterFn: 'includesString' },
        { id: 'salary', accessorKey: 'salary', filterFn: 'inNumberRange' },
      ],
      getRowId: (r) => r.id,
      filterFromLeafRows: true,
    })
    const coreSub = tSub.getCoreRowModel()
    // Dynamically attach a matching child row without triggering prototype columnFilters setter
    const childRow = Object.create(Object.getPrototypeOf(coreSub.rows[1]))
    Object.assign(childRow, {
      id: 'p0.0',
      index: 0,
      depth: 1,
      parentId: 'p0',
      original: { id: 'p0.0', dept: 'Engineering', salary: 150 },
      subRows: [],
    })
    Object.defineProperty(childRow, 'columnFilters', {
      value: { dept: true, salary: true },
      configurable: true,
      enumerable: true,
      writable: true,
    })
    coreSub.rows[0]!.subRows = [childRow]

    tSub.setColumnFilters([
      { id: 'dept', value: 'eng' },
      { id: 'salary', value: [100, 200] },
    ])
    const filteredSub = tSub.getFilteredRowModel()
    // Confirm bitset mode was active before bailout (no own columnFilters on root rows)
    expect(
      Object.prototype.hasOwnProperty.call(coreSub.rows[0]!, 'columnFilters'),
    ).toBe(false)
    // filterFromLeafRows must keep p0 because its child p0.0 matched, and include p0.0 in flatRows
    expect(filteredSub.rows.map((r) => r.id)).toEqual(['p0', 'p1'])
    expect(filteredSub.flatRows.map((r) => r.id)).toEqual(['p0', 'p0.0', 'p1'])
    expect(
      tSub
        .getColumn('salary')!
        .getFacetedRowModel()
        .flatRows.map((r) => r.id),
    ).toEqual(['p0', 'p0.0', 'p1'])

    // (b) Own row.columnFilters override after bitset filtering must not be ignored by getFacetedRowModel
    const tOwn = constructTable({
      features: facetingFeatures,
      data: [
        { id: 'a', dept: 'Engineering', salary: 150 },
        { id: 'b', dept: 'Engineering', salary: 160 },
      ],
      columns: [
        { id: 'dept', accessorKey: 'dept', filterFn: 'includesString' },
        { id: 'salary', accessorKey: 'salary', filterFn: 'inNumberRange' },
      ],
      getRowId: (r) => r.id,
    })
    tOwn.setColumnFilters([
      { id: 'dept', value: 'eng' },
      { id: 'salary', value: [100, 200] },
    ])
    expect(tOwn.getFilteredRowModel().rows.map((r) => r.id)).toEqual(['a', 'b'])
    expect(
      Object.prototype.hasOwnProperty.call(
        tOwn.getCoreRowModel().rows[0]!,
        'columnFilters',
      ),
    ).toBe(false)
    // Override own columnFilters on row 0 (sets rf.o = true)
    tOwn.getCoreRowModel().rows[0]!.columnFilters = {
      dept: false,
      salary: true,
    }
    expect(
      tOwn
        .getColumn('salary')!
        .getFacetedRowModel()
        .rows.map((r) => r.id),
    ).toEqual(['b'])
  })

  it('29. monomorphic range/sum/median aggregations and auto-aggregation preserve lazy core.flatRows and NaN/Date/cache parity', () => {
    interface AggRow {
      id: string
      g1: string
      g2: string
      num: number | Date | null | undefined
      nanFirst: number
      nanSecond: number
      dt: Date | number | null
    }
    const d1 = new Date(Date.UTC(2021, 0, 1))
    const d2 = new Date(Date.UTC(2023, 5, 15))
    const dBad = new Date('invalid')
    const data: Array<AggRow> = [
      {
        id: 'r0',
        g1: 'A',
        g2: 'x',
        num: 10,
        nanFirst: Number.NaN,
        nanSecond: 5,
        dt: d2,
      },
      {
        id: 'r1',
        g1: 'A',
        g2: 'x',
        num: d1,
        nanFirst: 3,
        nanSecond: Number.NaN,
        dt: dBad,
      },
      {
        id: 'r2',
        g1: 'A',
        g2: 'y',
        num: -1e308,
        nanFirst: 7,
        nanSecond: 2,
        dt: d1,
      },
      {
        id: 'r3',
        g1: 'A',
        g2: 'y',
        num: 1e308,
        nanFirst: 1,
        nanSecond: 9,
        dt: 999,
      },
    ]

    const table = constructTable({
      features: fullFeatures,
      data,
      columns: [
        { id: 'g1', accessorKey: 'g1' },
        { id: 'g2', accessorKey: 'g2' },
        { id: 'num', accessorKey: 'num', aggregationFn: 'extent' },
        { id: 'numMin', accessorKey: 'num', aggregationFn: 'min' },
        { id: 'numMax', accessorKey: 'num', aggregationFn: 'max' },
        { id: 'nanFirst', accessorKey: 'nanFirst', aggregationFn: 'extent' },
        { id: 'nanSecond', accessorKey: 'nanSecond', aggregationFn: 'extent' },
        { id: 'dt', accessorKey: 'dt' }, // auto -> extent on Date
      ],
      getRowId: (r) => r.id,
    })

    const core = table.getCoreRowModel()
    expect(typeof Object.getOwnPropertyDescriptor(core, 'flatRows')?.get).toBe(
      'function',
    )

    // Auto-aggregation on Date column must NOT materialize core.flatRows
    table.setGrouping(['g1', 'g2'])
    const gRow = table.getGroupedRowModel().rows[0]!
    expect(gRow.getValue('dt')).toEqual([d1, d2])
    expect(typeof Object.getOwnPropertyDescriptor(core, 'flatRows')?.get).toBe(
      'function',
    )

    // Number-first ignores Date in same group & handles +/-1e308 without subtraction overflow
    expect(gRow.getValue('num')).toEqual([-1e308, 1e308])
    expect(gRow.getValue('numMin')).toBe(-1e308)
    expect(gRow.getValue('numMax')).toBe(1e308)

    // NaN seeding: group x starts with NaN -> [NaN, NaN], group y has [1, 7]; merge skips NaN/merges valid or keeps NaN parity
    expect(gRow.subRows[0]!.getValue('nanFirst')).toEqual([
      Number.NaN,
      Number.NaN,
    ])
    expect(gRow.subRows[0]!.getValue('nanSecond')).toEqual([5, 5])
    expect(gRow.getValue('nanSecond')).toEqual([2, 9])

    // Own _valuesCache override forces fallbackRead cleanly
    const tOverride = constructTable({
      features: fullFeatures,
      data: [
        { id: 'a', g: 'G', v: 10 },
        { id: 'b', g: 'G', v: 20 },
      ],
      columns: [
        { id: 'g', accessorKey: 'g' },
        { id: 'v', accessorKey: 'v', aggregationFn: 'sum' },
      ],
      getRowId: (r) => r.id,
    })
    Object.defineProperty(tOverride.getCoreRowModel().rows[0]!, '_valuesCache', {
      value: { v: 100 },
      configurable: true,
      enumerable: true,
      writable: true,
    })
    tOverride.setGrouping(['g'])
    expect(tOverride.getGroupedRowModel().rows[0]!.getValue('v')).toBe(120)
  })

  it('30. prevents O(N*K) rowSelection enumeration in isSubRowSelected and enforces duplicate-id / custom getColumn parity', () => {
    // (a) isSubRowSelected must enumerate rowSelection at most once per selection ref (not per row)
    interface TreeNode {
      id: string
      subRows?: Array<TreeNode>
    }
    const treeData: Array<TreeNode> = Array.from({ length: 20 }, (_, p) => ({
      id: `p-${p}`,
      subRows: [
        { id: `p-${p}-0` },
        { id: `p-${p}-1` },
        { id: `p-${p}-2` },
      ],
    }))
    const treeTable = constructTable({
      features: fullFeatures,
      data: treeData,
      columns: [{ id: 'id', accessorKey: 'id' }],
      getRowId: (r) => r.id,
      getSubRows: (r) => r.subRows,
      initialState: { expanded: true },
    })
    const expandedRows = treeTable.getExpandedRowModel().rows

    const rawPartial: Record<string, true> = Object.create(null)
    for (let p = 0; p < 20; p++) {
      rawPartial[`p-${p}-0`] = true
      if (p % 2 === 0) {
        rawPartial[`p-${p}-1`] = true
        rawPartial[`p-${p}-2`] = true
      }
    }
    let ownKeysCalls = 0
    const trackedSelection = new Proxy(rawPartial, {
      ownKeys(target) {
        ownKeysCalls++
        return Reflect.ownKeys(target)
      },
    })
    treeTable.setRowSelection(trackedSelection)

    let someCount = 0
    let allSubCount = 0
    for (const row of expandedRows) {
      if (row.getIsSomeSelected()) someCount++
      if (row.getIsAllSubRowsSelected()) allSubCount++
    }
    expect(someCount).toBe(10)
    expect(allSubCount).toBe(10)
    expect(ownKeysCalls).toBeLessThanOrEqual(1)

    // Empty / falsy-only selection also enumerates at most once and returns false
    let emptyOwnKeys = 0
    const trackedFalsy = new Proxy(
      Object.assign(Object.create(null), {
        'p-0-0': false as unknown as true,
      }) as Record<string, true>,
      {
        ownKeys(target) {
          emptyOwnKeys++
          return Reflect.ownKeys(target)
        },
      },
    )
    treeTable.setRowSelection(trackedFalsy)
    for (const row of expandedRows) {
      expect(row.getIsSomeSelected()).toBe(false)
      expect(row.getIsAllSubRowsSelected()).toBe(false)
    }
    expect(emptyOwnKeys).toBeLessThanOrEqual(1)

    // (b) Duplicate column IDs in global search follow last-wins semantics (matching row.getValue)
    const dupTable = constructTable({
      features: fullFeatures,
      data: [{ a: 'needle', b: 'haystack' }],
      columns: [
        { id: 'dup', accessorKey: 'a' },
        { id: 'dup', accessorKey: 'b' },
      ],
      globalFilterFn: 'includesString',
    })
    dupTable.setGlobalFilter('needle')
    expect(dupTable.getFilteredRowModel().rows.length).toBe(0)
    dupTable.setGlobalFilter('haystack')
    expect(dupTable.getFilteredRowModel().rows.length).toBe(1)

    // defaultCanGlobalFilter also follows last-wins semantics for duplicate IDs
    const dupAutoTable = constructTable({
      features: fullFeatures,
      data: [{ a: 'searchable', b: { nested: 1 } as unknown as string }],
      columns: [
        { id: 'dup', accessorKey: 'a' },
        { id: 'dup', accessorKey: 'b' },
      ],
    })
    expect(dupAutoTable.getAllLeafColumns()[0]!.getCanGlobalFilter()).toBe(
      false,
    )

    // (c) Custom table.getColumn override must not be bypassed by plain-key fast paths
    const customColTable = constructTable({
      features: fullFeatures,
      data: [
        { id: 'r0', a: 'needle', b: 'haystack' },
        { id: 'r1', a: 'haystack', b: 'needle' },
      ],
      columns: [
        { id: 'a', accessorKey: 'a', filterFn: 'includesString', sortFn: 'text' },
        { id: 'b', accessorKey: 'b', filterFn: 'includesString', sortFn: 'text' },
      ],
      getRowId: (r) => r.id,
    })
    const origGetColumn = customColTable.getColumn.bind(customColTable)
    const colB = origGetColumn('b')!
    customColTable.getColumn = (id: string) =>
      id === 'a' ? colB : origGetColumn(id)

    customColTable.setColumnFilters([{ id: 'a', value: 'needle' }])
    expect(customColTable.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
      'r1',
    ])
    customColTable.setColumnFilters([])
    customColTable.setSorting([{ id: 'a', desc: false }])
    expect(customColTable.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'r0',
      'r1',
    ])
  })

  it('31. preserves lazy bitset row.columnFilters across grouped clones, custom filterFns, and subRow bailout clones', () => {
    // (a) Grouped leaf rows must preserve row.columnFilters from lazy flat bitset
    const grpTable = constructTable({
      features: fullFeatures,
      data: [
        { id: 'r0', dept: 'eng', name: 'Alice' },
        { id: 'r1', dept: 'sales', name: 'Bob' },
      ],
      columns: [
        { id: 'dept', accessorKey: 'dept' },
        { id: 'name', accessorKey: 'name', filterFn: 'includesString' },
      ],
      getRowId: (r) => r.id,
      globalFilterFn: 'includesString',
    })
    grpTable.setColumnFilters([{ id: 'name', value: 'al' }])
    grpTable.setGrouping(['dept'])
    expect(
      grpTable.getGroupedRowModel().rows[0]!.subRows[0]!.columnFilters,
    ).toEqual({ name: true })

    grpTable.setColumnFilters([])
    grpTable.setGlobalFilter('al')
    expect(
      grpTable.getGroupedRowModel().rows[0]!.subRows[0]!.columnFilters,
    ).toEqual({ __global__: true })

    // (b) Custom filterFn at j > 0 must observe earlier filter's row.columnFilters synchronously
    const depFilterTable = constructTable({
      features: fullFeatures,
      data: [
        { id: 'r0', a: 'match', b: 10 },
        { id: 'r1', a: 'other', b: 10 },
      ],
      columns: [
        { id: 'a', accessorKey: 'a', filterFn: 'includesString' },
        {
          id: 'b',
          accessorKey: 'b',
          filterFn: (row, colId, val) =>
            row.columnFilters.a === true && row.getValue(colId) === val,
        },
      ],
      getRowId: (r) => r.id,
    })
    depFilterTable.setColumnFilters([
      { id: 'a', value: 'match' },
      { id: 'b', value: 10 },
    ])
    expect(depFilterTable.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
      'r0',
    ])

    // (c) cloneRowWithSubRows must preserve lazy bitset row.columnFilters on canFuseFlat bailout
    const subBailTable = constructTable({
      features: fullFeatures,
      data: [
        { id: 'p0', dept: 'Engineering' },
        { id: 'p1', dept: 'Sales' },
      ],
      columns: [{ id: 'dept', accessorKey: 'dept', filterFn: 'includesString' }],
      getRowId: (r) => r.id,
    })
    const core = subBailTable.getCoreRowModel()
    const failingChild = Object.create(Object.getPrototypeOf(core.rows[1]))
    Object.assign(failingChild, {
      id: 'p0.0',
      index: 0,
      depth: 1,
      parentId: 'p0',
      original: { id: 'p0.0', dept: 'Sales' },
      subRows: [],
    })
    Object.defineProperty(failingChild, 'columnFilters', {
      value: { dept: false },
      configurable: true,
      enumerable: true,
      writable: true,
    })
    core.rows[0]!.subRows = [failingChild]
    subBailTable.setColumnFilters([{ id: 'dept', value: 'eng' }])
    const filtered = subBailTable.getFilteredRowModel()
    expect(filtered.rows.map((r) => r.id)).toEqual(['p0'])
    expect(filtered.rows[0]!.columnFilters).toEqual({ dept: true })
  })

  it('32. multi-column LSD radix, lazy prefix-int splitMode, and nullable-Int32 sortUndefined parity', () => {
    interface MultiRow {
      id: number
      dept: string
      salary: number | null | undefined
      name: string
      allNullish: null | undefined
      bailSalary: number | null
      bailBigNum: string
      bailInternalDigit: string
    }

    const depts = ['Eng', 'Sales', 'Ops', 'HR']
    const edgeNames = [
      'alice 0',
      'alice 00',
      'alice 01',
      'alice 1',
      'alice 10',
      'Alice 1',
      'alice ',
      'alice',
      'alice!',
      '',
      '0',
      '2',
      '10',
      'Bob 0',
      'bob 2',
      'bob 10',
    ]
    const rows: Array<MultiRow> = []
    // 2500 rows (> 2048 unique names) to deterministically trigger lazy splitMode
    for (let i = 0; i < 2500; i++) {
      const salary =
        i % 17 === 0
          ? null
          : i % 23 === 0
            ? undefined
            : ((i * 7919) % 4000) - 2000
      const name =
        i < edgeNames.length * 4
          ? edgeNames[i % edgeNames.length]!
          : `${i % 3 === 0 ? 'Alice ' : i % 3 === 1 ? 'alice ' : 'Zed-'}${((i * 131) % 2400) + 1}`
      rows.push({
        id: i,
        dept: depts[i % depts.length]!,
        salary,
        name,
        allNullish: i % 2 === 0 ? null : undefined,
        bailSalary:
          i === 10
            ? -2_147_483_648
            : i === 20
              ? 2_147_483_647
              : i % 5 === 0
                ? null
                : (i % 9) - 4,
        bailBigNum: i === 2400 ? 'user 2097152' : `user ${i}`,
        bailInternalDigit: i === 2400 ? 'v1.2.3' : `item ${i}`,
      })
    }

    const makeRowProxy = (r: MultiRow) =>
      ({
        getValue: (colId: string) => r[colId as keyof MultiRow],
      }) as never

    const compareOracle = (
      specs: Array<{
        id: keyof MultiRow
        desc: boolean
        fn: 'alphanumeric' | 'alphanumericCaseSensitive' | 'basic'
        sortUndefined?: false | -1 | 1 | 'first' | 'last'
      }>,
    ) => {
      const proxies = rows.map(makeRowProxy)
      const idxs = rows.map((_, i) => i)
      idxs.sort((ia, ib) => {
        for (const s of specs) {
          const dir = s.desc ? -1 : 1
          const su = s.sortUndefined ?? 1
          const uo = !su
            ? 0
            : su === 'first'
              ? -1
              : su === 'last'
                ? 1
                : su * dir
          const va = rows[ia]![s.id]
          const vb = rows[ib]![s.id]
          if (uo !== 0 && (va === undefined || vb === undefined)) {
            if (va === vb) continue
            return va === undefined ? uo : -uo
          }
          const r = sortFns[s.fn](proxies[ia]!, proxies[ib]!, s.id) * dir
          if (r !== 0) return r
        }
        return ia - ib
      })
      return idxs
    }

    // (a) Multi-column LSD radix (dept + nullable salary + splitMode name) across asc/desc + case sensitivity
    const multiTable = constructTable({
      features: fullFeatures,
      data: rows,
      columns: [
        { id: 'dept', accessorKey: 'dept', sortFn: 'alphanumeric' },
        { id: 'salary', accessorKey: 'salary', sortFn: 'basic' },
        { id: 'name', accessorKey: 'name', sortFn: 'alphanumeric' },
        {
          id: 'nameCs',
          accessorKey: 'name',
          sortFn: 'alphanumericCaseSensitive',
        },
        { id: 'bailSalary', accessorKey: 'bailSalary', sortFn: 'basic' },
        { id: 'bailBigNum', accessorKey: 'bailBigNum', sortFn: 'alphanumeric' },
        {
          id: 'bailInternalDigit',
          accessorKey: 'bailInternalDigit',
          sortFn: 'alphanumeric',
        },
      ],
    })

    for (const [d0, d1, d2] of [
      [false, false, false],
      [false, true, false],
      [true, false, true],
      [true, true, true],
    ] as const) {
      multiTable.setSorting([
        { id: 'dept', desc: d0 },
        { id: 'salary', desc: d1 },
        { id: 'name', desc: d2 },
      ])
      expect(
        multiTable.getSortedRowModel().rows.map((r) => r.original.id),
      ).toEqual(
        compareOracle([
          { id: 'dept', desc: d0, fn: 'alphanumeric' },
          { id: 'salary', desc: d1, fn: 'basic' },
          { id: 'name', desc: d2, fn: 'alphanumeric' },
        ]),
      )
    }

    // Case-sensitive splitMode asc & desc
    for (const desc of [false, true]) {
      multiTable.setSorting([{ id: 'nameCs', desc }])
      expect(
        multiTable.getSortedRowModel().rows.map((r) => r.original.id),
      ).toEqual(
        compareOracle([{ id: 'name', desc, fn: 'alphanumericCaseSensitive' }]),
      )
    }

    // Clean bailouts: Int32 bounds + null, num > 0x1fffff, internal digits
    for (const col of ['bailSalary', 'bailBigNum', 'bailInternalDigit'] as const) {
      const fn = col === 'bailSalary' ? 'basic' : 'alphanumeric'
      for (const desc of [false, true]) {
        multiTable.setSorting([{ id: col, desc }])
        expect(
          multiTable.getSortedRowModel().rows.map((r) => r.original.id),
        ).toEqual(compareOracle([{ id: col, desc, fn }]))
      }
    }

    // (b) All 5 sortUndefined modes on nullable Int32 AND all-nullish ([null, undefined] with 0 numbers)
    for (const sortUndefined of [false, 1, -1, 'first', 'last'] as const) {
      const suTable = constructTable({
        features: fullFeatures,
        data: rows.slice(0, 320),
        columns: [
          {
            id: 'salary',
            accessorKey: 'salary',
            sortFn: 'basic',
            sortUndefined,
          },
          {
            id: 'allNullish',
            accessorKey: 'allNullish',
            sortFn: 'basic',
            sortUndefined,
          },
        ],
      })
      const subRows = rows.slice(0, 320)
      const subProxies = subRows.map(makeRowProxy)
      for (const col of ['salary', 'allNullish'] as const) {
        for (const desc of [false, true]) {
          suTable.setSorting([{ id: col, desc }])
          const got = suTable.getSortedRowModel().rows.map((r) => r.original.id)
          const dir = desc ? -1 : 1
          const uo = !sortUndefined
            ? 0
            : sortUndefined === 'first'
              ? -1
              : sortUndefined === 'last'
                ? 1
                : sortUndefined * dir
          const expected = subRows
            .map((_, i) => i)
            .sort((ia, ib) => {
              const va = subRows[ia]![col]
              const vb = subRows[ib]![col]
              if (uo !== 0 && (va === undefined || vb === undefined)) {
                if (va === vb) return ia - ib
                return va === undefined ? uo : -uo
              }
              const r = sortFns.basic(subProxies[ia]!, subProxies[ib]!, col) * dir
              return r !== 0 ? r : ia - ib
            })
          expect(got).toEqual(expected)
        }
      }
    }
  })

  it('33. lazy _valuesCache peek stays zero-alloc, resets on throwing getter, and Date range fast path matches generic semantics', () => {
    interface AggDateRow {
      id: string
      grp: string
      num: number
      dt: Date | number | null
      badFirst: Date | number
    }
    const d1 = new Date('2022-01-10T00:00:00Z')
    const d2 = new Date('2024-06-15T00:00:00Z')
    const d3 = new Date('2020-03-01T00:00:00Z')
    const badDate = new Date(Number.NaN)
    const rows: Array<AggDateRow> = [
      { id: 'r0', grp: 'A', num: 10, dt: d1, badFirst: badDate },
      { id: 'r1', grp: 'A', num: 20, dt: badDate, badFirst: 5 },
      { id: 'r2', grp: 'A', num: 30, dt: 9999999999999, badFirst: d2 },
      { id: 'r3', grp: 'A', num: 40, dt: d2, badFirst: 2 },
      { id: 'r4', grp: 'A', num: 50, dt: null, badFirst: 9 },
      { id: 'r5', grp: 'A', num: 60, dt: d3, badFirst: d3 },
    ]
    const table = constructTable({
      features: fullFeatures,
      data: rows,
      columns: [
        { id: 'grp', accessorKey: 'grp' },
        { id: 'num', accessorKey: 'num', aggregationFn: 'sum' },
        { id: 'dtExt', accessorKey: 'dt', aggregationFn: 'extent' },
        { id: 'dtMin', accessorKey: 'dt', aggregationFn: 'min' },
        { id: 'dtMax', accessorKey: 'dt', aggregationFn: 'max' },
        { id: 'badFirst', accessorKey: 'badFirst', aggregationFn: 'extent' },
      ],
      getRowId: (r) => r.id,
    })
    table.setGrouping(['grp'])
    const gRow = table.getGroupedRowModel().rows[0]!
    expect(gRow.getValue('num')).toBe(210)
    // Date-first ignores invalid Date, numbers, and null
    expect(gRow.getValue('dtExt')).toEqual([d3, d2])
    expect(gRow.getValue('dtMin')).toBe(d3)
    expect(gRow.getValue('dtMax')).toBe(d2)
    // Leading invalid Date falls back to generic loop and seeds from first valid number (5..9), ignoring Dates
    expect(gRow.getValue('badFirst')).toEqual([2, 9])

    // Cold core rows must NEVER materialize own _valuesCache after peek scans
    const coreRows = table.getCoreRowModel().rows
    for (let i = 0; i < coreRows.length; i++) {
      expect(Object.hasOwn(coreRows[i]!, '_valuesCache')).toBe(false)
    }

    // Throwing own _valuesCache getter must reset peekVC so sibling rows still materialize cleanly
    const tThrow = constructTable({
      features: fullFeatures,
      data: [
        { id: 'a', g: 'G', v: 10 },
        { id: 'b', g: 'G', v: 20 },
      ],
      columns: [
        { id: 'g', accessorKey: 'g' },
        { id: 'v', accessorKey: 'v', aggregationFn: 'sum' },
      ],
      getRowId: (r) => r.id,
    })
    const throwRow = tThrow.getCoreRowModel().rows[0]!
    const siblingRow = tThrow.getCoreRowModel().rows[1]!
    Object.defineProperty(throwRow, '_valuesCache', {
      configurable: true,
      get() {
        throw new Error('spy-boom')
      },
    })
    tThrow.setGrouping(['g'])
    expect(() => tThrow.getGroupedRowModel().rows[0]!.getValue('v')).toThrow(
      'spy-boom',
    )
    // peekVC must be false now: accessing siblingRow._valuesCache must materialize an object
    expect(typeof siblingRow._valuesCache).toBe('object')
    expect(Object.hasOwn(siblingRow, '_valuesCache')).toBe(true)
  })

  it('34. 54-bit Date LSD radix matches sortFn_datetime oracle across boundaries, ties, multi-col, sortUndefined, and bailouts', () => {
    interface DateRow {
      id: string
      grp: string
      num: number
      dt: Date | null | undefined | number | string
    }
    const edgeMs = [
      -8_640_000_000_000_000, // min valid JS Date
      -1_700_000_000_000,
      -4_294_967_297,
      -4_294_967_296,
      -4_294_967_295,
      -1,
      -0,
      0,
      1,
      4_294_967_295,
      4_294_967_296,
      4_294_967_297,
      1_700_000_000_000,
      8_640_000_000_000_000, // max valid JS Date
    ]
    const makeRows = (
      mode: 'pure' | 'undef' | 'allUndef' | 'nullMix' | 'invalidDate' | 'strMix',
    ): Array<DateRow> => {
      const out: Array<DateRow> = []
      for (let i = 0; i < 300; i++) {
        let dt: DateRow['dt']
        if (mode === 'allUndef') {
          dt = undefined
        } else if (mode === 'undef' && i % 7 === 0) {
          dt = undefined
        } else if (mode === 'nullMix' && i % 11 === 0) {
          dt = null
        } else if (mode === 'invalidDate' && i === 150) {
          dt = new Date(Number.NaN)
        } else if (mode === 'strMix' && i === 0) {
          dt = '2022-01-01'
        } else if (i < edgeMs.length * 3) {
          // Repeat every boundary timestamp 3x to verify tie stability
          dt = new Date(edgeMs[i % edgeMs.length]!)
        } else {
          // Pseudo-random timestamps across pre- and post-1970 + exact duplicates
          const bucket = ((i * 7919) % 193) - 96
          dt = new Date(bucket * 1_000_000_000 + ((i * 37) % 13) * 1000)
        }
        out.push({
          id: `d${i}`,
          grp: `Item ${i % 5}`,
          num: (i * 17) % 19,
          dt,
        })
      }
      return out
    }

    const oracleDatetime = constructSortFn({ ...sortFns.datetime })
    const oracleBasic = constructSortFn({ ...sortFns.basic })
    const oracleAlpha = constructSortFn({ ...sortFns.alphanumeric })

    const checkParity = (
      rows: Array<DateRow>,
      sorting: Array<{ id: string; desc: boolean }>,
      sortUndefined?: false | 1 | -1 | 'first' | 'last',
    ) => {
      const fastTable = constructTable({
        features: fullFeatures,
        data: rows,
        columns: [
          { id: 'grp', accessorKey: 'grp', sortFn: 'alphanumeric' },
          { id: 'num', accessorKey: 'num', sortFn: 'basic' },
          {
            id: 'dt',
            accessorKey: 'dt',
            sortFn: 'datetime',
            ...(sortUndefined !== undefined ? { sortUndefined } : {}),
          },
        ],
        getRowId: (r) => r.id,
        initialState: { sorting },
      })
      const oracleTable = constructTable({
        features: fullFeatures,
        data: rows,
        columns: [
          { id: 'grp', accessorKey: 'grp', sortFn: oracleAlpha },
          { id: 'num', accessorKey: 'num', sortFn: oracleBasic },
          {
            id: 'dt',
            accessorKey: 'dt',
            sortFn: oracleDatetime,
            ...(sortUndefined !== undefined ? { sortUndefined } : {}),
          },
        ],
        getRowId: (r) => r.id,
        initialState: { sorting },
      })
      const fastIds = fastTable.getSortedRowModel().rows.map((r) => r.id)
      const oracleIds = oracleTable.getSortedRowModel().rows.map((r) => r.id)
      expect(fastIds).toEqual(oracleIds)
    }

    // 1. Pure valid Dates across full [-8.64e15, +8.64e15] range + 2^32 boundaries + ties (asc/desc)
    const pureRows = makeRows('pure')
    checkParity(pureRows, [{ id: 'dt', desc: false }])
    checkParity(pureRows, [{ id: 'dt', desc: true }])

    // 2. Multi-column LSD combining datetime + alphanumeric + basic (both primary & secondary)
    checkParity(pureRows, [
      { id: 'grp', desc: false },
      { id: 'dt', desc: true },
    ])
    checkParity(pureRows, [
      { id: 'dt', desc: false },
      { id: 'num', desc: true },
    ])

    // 3. All 5 sortUndefined modes with Date + undefined & all-undefined
    const undefRows = makeRows('undef')
    const allUndefRows = makeRows('allUndef')
    for (const su of [false, 1, -1, 'first', 'last'] as const) {
      for (const desc of [false, true]) {
        checkParity(undefRows, [{ id: 'dt', desc }], su)
        checkParity(allUndefRows, [{ id: 'dt', desc }], su)
      }
    }

    // 4. Clean bailouts: null (compares as 0 in compareDatetime!), Invalid Date, leading string
    for (const mode of ['nullMix', 'invalidDate', 'strMix'] as const) {
      const bailRows = makeRows(mode)
      checkParity(bailRows, [{ id: 'dt', desc: false }])
      checkParity(bailRows, [{ id: 'dt', desc: true }])
    }

    // 5. compareBasic cleanup parity: bigint vs number vs boolean vs function vs Date vs NaN
    const mixedBasic: Array<{ id: string; v: unknown }> = [
      { id: 'fn', v: () => 1 },
      { id: 'obj', v: { a: 1 } },
      { id: 'd1', v: new Date(1000) },
      { id: 'd2', v: new Date(500) },
      { id: 'big', v: 10n },
      { id: 'num', v: 5 },
      { id: 'boolT', v: true },
      { id: 'boolF', v: false },
      { id: 'nan', v: Number.NaN },
      { id: 'sym', v: Symbol('s') },
      { id: 'nil', v: null },
    ]
    const tBasic = constructTable({
      features: fullFeatures,
      data: mixedBasic,
      columns: [{ id: 'v', accessorKey: 'v', sortFn: 'basic' }],
      getRowId: (r) => r.id,
      initialState: { sorting: [{ id: 'v', desc: false }] },
    })
    expect(tBasic.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'nil',
      'boolF',
      'boolT',
      'num',
      'big',
      'd2',
      'd1',
      'obj',
      'fn',
      'sym',
      'nan',
    ])
  })

  it('35. zero-alloc ASCII Irregexp filter matcher matches toLowerCase().includes() across Unicode foldings, metacharacters, dict saturation, and arrIncludes NaN', () => {
    interface StrRow {
      id: string
      text: string
      num: number | typeof Number.NaN
      tags: Array<number>
    }
    const edgeStrings = [
      'ALİ', // U+0130 -> 'i\u0307': matches 'ali' & 'i', NOT 'alic'
      'ALİCE', // U+0130 in middle: must NOT match 'alic' or 'alice'
      'İalice', // U+0130 before match: MUST match 'alice'
      'OKAY', // U+212A Kelvin -> 'k': MUST match 'ok', 'k', 'kay'
      'K.İ',
      'A.B',
      'AxB',
      'A+B',
      'AAAB',
      'A*B',
      'A?B',
      '(TEST)',
      '[0-9]',
      '$100',
      '^A$',
      'A|B',
      'A\\B',
      '{1,2}',
      'CAFÉ',
      '北京',
      'ÜBER',
      'Line1\nLine2',
      'Col1\tCol2',
      'a'.repeat(320),
    ]
    const rows: Array<StrRow> = []
    // 2,200 unique rows (> 256 col cap & > 2,048 global cap) to force dict saturation
    for (let i = 0; i < 2200; i++) {
      rows.push({
        id: `s${i}`,
        text:
          i < edgeStrings.length
            ? edgeStrings[i]!
            : i === 2150
              ? 'Trailing_ALİ_2150'
              : i === 2160
                ? 'Trailing_OKAY_2160'
                : i === 2170
                  ? 'Trailing_A.B_2170'
                  : `User_${i}_${i % 3 === 0 ? 'Alice' : 'Bob'}`,
        num: i === 5 ? Number.NaN : i % 10,
        tags: i === 5 ? [Number.NaN, 1] : [i % 10],
      })
    }

    const oracleIncludes = (
      row: { getValue: (id: string) => unknown },
      colId: string,
      val: unknown,
    ) => filterFns.includesString(row as never, colId, val, () => {})

    const fastTable = constructTable({
      features: fullFeatures,
      data: rows,
      columns: [
        { id: 'text', accessorKey: 'text', filterFn: 'includesString' },
        {
          id: 'textCs',
          accessorKey: 'text',
          filterFn: 'includesStringSensitive',
          enableGlobalFilter: false,
        },
        {
          id: 'textEq',
          accessorKey: 'text',
          filterFn: 'equalsString',
          enableGlobalFilter: false,
        },
        { id: 'num', accessorKey: 'num', filterFn: 'arrHas' },
        { id: 'tags', accessorKey: 'tags', filterFn: 'arrIncludesSome' },
      ],
      globalFilterFn: 'includesString',
      getRowId: (r) => r.id,
    })
    const oracleTable = constructTable({
      features: fullFeatures,
      data: rows,
      columns: [
        { id: 'text', accessorKey: 'text', filterFn: oracleIncludes as never },
        { id: 'num', accessorKey: 'num', filterFn: oracleIncludes as never },
        { id: 'tags', accessorKey: 'tags', filterFn: oracleIncludes as never },
      ],
      globalFilterFn: oracleIncludes as never,
      getRowId: (r) => r.id,
    })

    const queries = [
      'ali',
      'alic',
      'alice',
      'i',
      'k',
      'ok',
      'kay',
      'k.i',
      'a.b',
      'a+b',
      'a*b',
      'a?b',
      '(test)',
      '[0-9]',
      '$100',
      '^a$',
      'a|b',
      'a\\b',
      '{1,2}',
      'café',
      '北京',
      'über',
      'line1\nline2',
      'col1\tcol2',
      'a'.repeat(300),
      'trailing_oKay'.toLowerCase(),
      'trailing_a.b',
    ]

    for (const q of queries) {
      // Column filter parity (hits cap=256 saturation)
      fastTable.setGlobalFilter('')
      oracleTable.setGlobalFilter('')
      fastTable.setColumnFilters([{ id: 'text', value: q }])
      oracleTable.setColumnFilters([{ id: 'text', value: q }])
      expect(
        fastTable.getFilteredRowModel().rows.map((r) => r.id),
      ).toEqual(oracleTable.getFilteredRowModel().rows.map((r) => r.id))

      // Global filter parity (hits cap=2048 saturation + narrowing)
      fastTable.setColumnFilters([])
      oracleTable.setColumnFilters([])
      fastTable.setGlobalFilter(q)
      oracleTable.setGlobalFilter(q)
      expect(
        fastTable.getFilteredRowModel().rows.map((r) => r.id),
      ).toEqual(oracleTable.getFilteredRowModel().rows.map((r) => r.id))
    }

    // Specific Unicode assertions for Turkish İ and Kelvin K
    fastTable.setGlobalFilter('')
    fastTable.setColumnFilters([{ id: 'text', value: 'ali' }])
    const aliIds = fastTable.getFilteredRowModel().rows.map((r) => r.id)
    expect(aliIds).toContain('s0') // ALİ matches 'ali'
    expect(aliIds).toContain('s1') // ALİCE -> 'ali\u0307ce' contains 'ali'!
    expect(aliIds).toContain('s2150') // saturated row Trailing_ALİ_2150

    fastTable.setColumnFilters([{ id: 'text', value: 'alic' }])
    const alicIds = fastTable.getFilteredRowModel().rows.map((r) => r.id)
    expect(alicIds).not.toContain('s1') // ALİCE -> 'ali\u0307ce' does NOT contain 'alic'
    expect(alicIds).toContain('s2') // İalice DOES contain 'alice'

    fastTable.setColumnFilters([{ id: 'text', value: 'ok' }])
    const okIds = fastTable.getFilteredRowModel().rows.map((r) => r.id)
    expect(okIds).toContain('s3') // OKAY matches 'ok'
    expect(okIds).toContain('s2160') // saturated row Trailing_OKAY_2160

    // Case-sensitive and equalsString paths
    fastTable.setColumnFilters([{ id: 'textCs', value: 'A.B' }])
    expect(fastTable.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
      's5',
      's2170',
    ])
    fastTable.setColumnFilters([{ id: 'textEq', value: 'a.b' }])
    expect(fastTable.getFilteredRowModel().rows.map((r) => r.id)).toEqual(['s5'])

    // arrHas (>=4 items with NaN) uses strict === (NaN never matches),
    // while arrIncludesSome (>=4 items with NaN) uses SameValueZero (NaN matches).
    fastTable.setColumnFilters([
      { id: 'num', value: [Number.NaN, 99, 100, 101] },
    ])
    expect(fastTable.getFilteredRowModel().rows).toHaveLength(0)

    fastTable.setColumnFilters([
      { id: 'num', value: [Number.NaN, 1, 100, 101] },
    ])
    const num1Ids = fastTable.getFilteredRowModel().rows.map((r) => r.id)
    expect(num1Ids).toContain('s1')
    expect(num1Ids).not.toContain('s5')

    fastTable.setColumnFilters([
      { id: 'tags', value: [Number.NaN, 99, 100, 101] },
    ])
    expect(fastTable.getFilteredRowModel().rows.map((r) => r.id)).toEqual(['s5'])
  })

  it('36. null-proto+list grouping Trie preserves Map insertion order (numeric/proto keys, 1..4 levels, warm _valuesCache) and Date range fast path preserves tie identity', () => {
    interface GrpRow {
      id: string
      g1: string | number | null | undefined
      g2: string
      g3: string
      g4: string
      dt: Date | number | null
    }
    const dEarly1 = new Date('2021-01-01T00:00:00Z')
    const dEarly2 = new Date('2021-01-01T00:00:00Z') // distinct Date instance, same timestamp!
    const dLate1 = new Date('2025-12-31T00:00:00Z')
    const dLate2 = new Date('2025-12-31T00:00:00Z') // distinct Date instance, same timestamp!
    const dMid = new Date('2023-06-15T00:00:00Z')

    const rows: Array<GrpRow> = [
      // Numeric string keys in non-ascending order MUST stay ["10", "2", "0", "__proto__", "constructor", "", "null", "undefined"]
      { id: 'r0', g1: '10', g2: '20', g3: 'A', g4: 'X', dt: dMid },
      { id: 'r1', g1: '2', g2: '1', g3: 'B', g4: 'Y', dt: dEarly1 },
      { id: 'r2', g1: '0', g2: '0', g3: 'A', g4: 'X', dt: dLate1 },
      { id: 'r3', g1: '__proto__', g2: 'constructor', g3: 'toString', g4: 'Z', dt: dMid },
      { id: 'r4', g1: 'constructor', g2: '__proto__', g3: 'valueOf', g4: 'Z', dt: dMid },
      { id: 'r5', g1: '', g2: '10', g3: '2', g4: '0', dt: dMid },
      { id: 'r6', g1: null, g2: 'x', g3: 'y', g4: 'z', dt: dMid },
      { id: 'r7', g1: undefined, g2: 'x', g3: 'y', g4: 'z', dt: dMid },
      // Second entries in '10' group to verify Date fast path ties + NaN + non-Date ignoring
      { id: 'r8', g1: '10', g2: '20', g3: 'A', g4: 'X', dt: dEarly1 },
      { id: 'r9', g1: '10', g2: '20', g3: 'A', g4: 'X', dt: dEarly2 },
      { id: 'r10', g1: '10', g2: '20', g3: 'A', g4: 'X', dt: new Date(Number.NaN) },
      { id: 'r11', g1: '10', g2: '20', g3: 'A', g4: 'X', dt: 0 },
      { id: 'r12', g1: '10', g2: '20', g3: 'A', g4: 'X', dt: null },
      { id: 'r13', g1: '10', g2: '20', g3: 'A', g4: 'X', dt: dLate1 },
      { id: 'r14', g1: '10', g2: '20', g3: 'A', g4: 'X', dt: dLate2 },
      // Second child under '10' with numeric key '3' after '20'
      { id: 'r15', g1: '10', g2: '3', g3: 'A', g4: 'W', dt: dMid },
    ]

    const table = constructTable({
      features: fullFeatures,
      data: rows,
      columns: [
        { id: 'g1', accessorKey: 'g1' },
        { id: 'g2', accessorKey: 'g2' },
        { id: 'g3', accessorKey: 'g3' },
        { id: 'g4', accessorKey: 'g4' },
        { id: 'dtMin', accessorKey: 'dt', aggregationFn: 'min' },
        { id: 'dtMax', accessorKey: 'dt', aggregationFn: 'max' },
        { id: 'dtExt', accessorKey: 'dt', aggregationFn: 'extent' },
      ],
      getRowId: (r) => r.id,
    })

    // 1. Cold 3-level fast path: strict insertion order for numeric & proto keys
    table.setGrouping(['g1', 'g2', 'g3'])
    const g3Model = table.getGroupedRowModel()
    expect(g3Model.rows.map((r) => r.groupingValue)).toEqual([
      '10',
      '2',
      '0',
      '__proto__',
      'constructor',
      '',
      'null',
      'undefined',
    ])
    const g10 = g3Model.rows[0]!
    expect(g10.subRows.map((r) => r.groupingValue)).toEqual(['20', '3'])

    // Date range fast path preserves exact FIRST min and FIRST max Date references on ties,
    // ignores Date(NaN), numbers, and null
    expect(g10.getValue('dtMin')).toBe(dEarly1)
    expect(g10.getValue('dtMax')).toBe(dLate1)
    const ext = g10.getValue<[Date, Date]>('dtExt')
    expect(ext[0]).toBe(dEarly1)
    expect(ext[1]).toBe(dLate1)

    // Cold core rows must NOT have materialized own _valuesCache
    for (const r of table.getCoreRowModel().rows) {
      expect(Object.hasOwn(r, '_valuesCache')).toBe(false)
    }

    // 2. 4-level fallback (depthCount > 3) preserves identical order
    table.setGrouping(['g1', 'g2', 'g3', 'g4'])
    const g4Model = table.getGroupedRowModel()
    expect(g4Model.rows.map((r) => r.groupingValue)).toEqual([
      '10',
      '2',
      '0',
      '__proto__',
      'constructor',
      '',
      'null',
      'undefined',
    ])
    expect(g4Model.rows[0]!.subRows.map((r) => r.groupingValue)).toEqual([
      '20',
      '3',
    ])

    // 3. Warm row own _valuesCache override forces fallback path and honors overridden value
    const coreRow0 = table.getCoreRowModel().rows[0]!
    coreRow0._valuesCache.g1 = 'OVERRIDE'
    table.setGrouping(['g1', 'g2'])
    expect(table.getGroupedRowModel().rows[0]!.groupingValue).toBe('OVERRIDE')
  })

  it('37. checkPlainRows isolates unrelated accessorFn _valuesCache entries and GroupTrieNode promotes cleanly to Map above 256 groups', () => {
    interface HighCardRow {
      id: string
      g: string
      val: number
      first: string
      last: string
    }

    // 305 distinct groups (>256 promotion threshold), each appearing twice,
    // including non-sorted numeric strings and prototype keys before & after 256
    const orderedKeys: Array<string> = [
      '10',
      '2',
      '0',
      '__proto__',
      'constructor',
    ]
    for (let i = 0; i < 298; i++) orderedKeys.push(`grp_${i}`)
    orderedKeys.push('99', '7') // added AFTER index 256 (post-Map promotion)

    const rows: Array<HighCardRow> = []
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < orderedKeys.length; i++) {
        rows.push({
          id: `r_${pass}_${i}`,
          g: orderedKeys[i]!,
          val: pass === 0 ? i + 1 : 1000,
          first: 'A',
          last: String(i),
        })
      }
    }

    const table = constructTable({
      features: fullFeatures,
      data: rows,
      columns: [
        { id: 'g', accessorKey: 'g' },
        { id: 'val', accessorKey: 'val', aggregationFn: 'sum' },
        { id: 'computed', accessorFn: (r) => `${r.first}-${r.last}` },
      ],
      getRowId: (r) => r.id,
    })

    // Warm unrelated accessorFn column on row 0: must NOT poison plain 'g' / 'val'
    const coreRows = table.getCoreRowModel().rows
    expect(coreRows[0]!.getValue('computed')).toBe('A-0')
    expect(Object.hasOwn(coreRows[0]!, '_valuesCache')).toBe(true)

    table.setGrouping(['g'])
    const gm = table.getGroupedRowModel()
    expect(gm.rows.map((r) => r.groupingValue)).toEqual(orderedKeys)
    // Verify sums both before and after 256 promotion boundary
    expect(gm.rows[0]!.getValue('val')).toBe(1001)
    expect(gm.rows[255]!.getValue('val')).toBe(1256)
    expect(gm.rows[256]!.getValue('val')).toBe(1257)
    expect(gm.rows[orderedKeys.length - 1]!.getValue('val')).toBe(
      1000 + orderedKeys.length,
    )

    // Unrelated 'computed' warm cache on row 0 must NOT force rows[1..N] to materialize _valuesCache
    for (let i = 1; i < coreRows.length; i++) {
      expect(Object.hasOwn(coreRows[i]!, '_valuesCache')).toBe(false)
    }

    // Mutating the ACTUAL target column ('val') on row 0 MUST still be honored
    coreRows[0]!._valuesCache.val = 5000
    table.setGrouping([])
    table.setGrouping(['g'])
    expect(table.getGroupedRowModel().rows[0]!.getValue('val')).toBe(6000)
  })

  it('38. reorderColumns preserves duplicate-ID columns and first-match order, and synthetic empty touchmove does not throw', () => {
    const orderResizeFeatures = testFeatures({
      columnGroupingFeature,
      columnOrderingFeature,
      columnResizingFeature,
      columnSizingFeature,
    })
    const table = constructTable({
      features: orderResizeFeatures,
      data: [{ a: 1, b: 2 }],
      columns: [
        { id: 'a', accessorKey: 'a', header: 'A1' },
        { id: 'b', accessorKey: 'b', header: 'B' },
      ],
      initialState: {
        columnOrder: ['b', 'a'],
        grouping: ['a'],
      },
      groupedColumnMode: 'reorder',
    })

    const colA1 = { ...table.getColumn('a')!, _tag: 'A1' }
    const colA2 = { ...table.getColumn('a')!, _tag: 'A2' }
    const colB = { ...table.getColumn('b')!, _tag: 'B' }

    // 1. table_getOrderColumnsFn must not drop duplicate-ID columns
    table.setGrouping([])
    const orderFn = table.getOrderColumnsFn()
    const ordered = orderFn([colA1, colA2, colB] as never) as unknown as Array<{
      id: string
      _tag: string
    }>
    expect(ordered.map((c) => c._tag)).toEqual(['B', 'A1', 'A2'])

    // 2. orderColumns ('reorder') must pick FIRST match (A1) for duplicate IDs
    table.setColumnOrder([])
    table.setGrouping(['a'])
    const groupedOrdered = table.getOrderColumnsFn()(
      [colA1, colA2, colB] as never,
    ) as unknown as Array<{ id: string; _tag: string }>
    expect(groupedOrdered.map((c) => c._tag)).toEqual(['A1', 'B'])

    // 3. Synthetic touchmove with empty touches array must not throw
    const listeners = new Map<string, EventListener>()
    const fakeDoc = {
      addEventListener: (type: string, fn: EventListener) =>
        listeners.set(type, fn),
      removeEventListener: (type: string) => listeners.delete(type),
    } as unknown as Document
    const header = table.getHeaderGroups()[0]!.headers[0]!
    const startResize = header.getResizeHandler(fakeDoc)
    startResize({
      type: 'touchstart',
      touches: [{ clientX: 100 }],
    })
    const onTouchMove = listeners.get('touchmove')!
    expect(onTouchMove).toBeTypeOf('function')
    expect(() =>
      onTouchMove({
        type: 'touchmove',
        touches: [],
        cancelable: false,
      } as unknown as Event),
    ).not.toThrow()
    listeners.get('touchend')?.({
      type: 'touchend',
      touches: [],
      cancelable: false,
    } as unknown as Event)
  })

  it('39. 11-bit LSD radix, zero-slice DirectMap splitMode, radixKeysCache invalidation, and grouped->sorted parity', () => {
    // 1. 11-bit LSD radix boundary values, 54-bit negative/positive Dates, null/undefined across sortUndefined modes
    interface RadixRow {
      id: number
      num: number | null | undefined
      dt: Date | undefined
      flt: number
    }
    const baseDates = [
      new Date('1900-01-01T00:00:00.000Z'),
      new Date('1969-12-31T23:59:59.999Z'),
      new Date(0),
      new Date('2038-01-19T03:14:07.000Z'),
      new Date('2100-06-01T12:00:00.000Z'),
    ]
    const baseNums = [
      -2147483640, -50, 0, 2047, 2048, 4096, 2147483640, null, undefined,
    ]
    const radixData: Array<RadixRow> = []
    for (let i = 0; i < 300; i++) {
      radixData.push({
        id: i,
        num: baseNums[i % baseNums.length],
        dt: i % 11 === 0 ? undefined : baseDates[i % baseDates.length],
        flt: ((i * 37) % 100) + 0.25,
      })
    }

    for (const sortUndefined of [false, 'first', 'last', 1, -1] as const) {
      const makeTbl = (useCustomOracle: boolean) =>
        constructTable({
          features: fullFeatures,
          data: radixData,
          columns: [
            {
              id: 'num',
              accessorKey: 'num',
              sortUndefined,
              sortFn: useCustomOracle
                ? (a, b, colId) => sortFns.basic(a, b, colId)
                : 'basic',
            },
            {
              id: 'dt',
              accessorKey: 'dt',
              sortUndefined,
              sortFn: useCustomOracle
                ? (a, b, colId) => sortFns.datetime(a, b, colId)
                : 'datetime',
            },
            { id: 'flt', accessorKey: 'flt', sortFn: 'basic' },
          ],
        })

      const fast = makeTbl(false)
      const oracle = makeTbl(true)
      for (const colId of ['num', 'dt'] as const) {
        for (const desc of [false, true]) {
          fast.setSorting([{ id: colId, desc }])
          oracle.setSorting([{ id: colId, desc }])
          expect(
            fast.getSortedRowModel().rows.map((r) => r.original.id),
          ).toEqual(oracle.getSortedRowModel().rows.map((r) => r.original.id))
        }
      }
      // Float O(1) first-row bailout must still produce exact sorted order
      fast.setSorting([{ id: 'flt', desc: true }])
      const fltVals = fast
        .getSortedRowModel()
        .rows.map((r) => r.original.flt)
      for (let i = 1; i < fltVals.length; i++) {
        expect(fltVals[i]!).toBeLessThanOrEqual(fltVals[i - 1]!)
      }
    }

    // 2. DirectMap zero-slice splitMode (>2,048 raw strings, edge prefixes, Turkish İ, hash collisions, /\d\D/ bailout)
    interface SplitRow {
      id: number
      name: string
      colliding: string
      iso: string
      score: number
      computedTag: string
    }
    const edgeNames = [
      '',
      '0',
      '5',
      '10',
      'alice',
      'alice ',
      'alice 0',
      'alice 01',
      'Alice 1',
      'alice 2',
      'alice 10',
      'alice 2048',
      'alice 2097151',
      'alice0',
      'alice1',
      'İzmir 2',
      'İzmir 10',
      'izmir 5',
    ]
    const splitData: Array<SplitRow> = []
    for (let i = 0; i < 2400; i++) {
      const name =
        i < edgeNames.length
          ? edgeNames[i]!
          : `${i % 2 === 0 ? 'User ' : 'Admin '}${i}`
      // 1,200 distinct prefixes × 2 trailing numbers => 2,400 raw strings > 2,048 (triggers splitMode & hash collisions)
      const pIdx = i % 1200
      const colliding = `grp_${String.fromCharCode(65 + (pIdx % 26))}_${String.fromCharCode(97 + ((pIdx >> 5) % 26))}_${String.fromCharCode(65 + ((pIdx >> 10) % 26))} ${i % 13}`
      splitData.push({
        id: i,
        name,
        colliding,
        iso: `2026-0${(i % 9) + 1}-${String((i % 28) + 1).padStart(2, '0')}`,
        score: (i * 17) % 50,
        computedTag: `c-${i}`,
      })
    }

    const makeSplitCols = (
      oracle: boolean,
      nameSortFn: 'alphanumeric' | 'text' = 'alphanumeric',
    ): Array<ColumnDef<typeof fullFeatures, SplitRow, unknown>> => [
      {
        id: 'name',
        accessorKey: 'name',
        sortFn: oracle
          ? (a, b, colId) => sortFns[nameSortFn](a, b, colId)
          : nameSortFn,
      },
      {
        id: 'colliding',
        accessorKey: 'colliding',
        sortFn: oracle
          ? (a, b, colId) => sortFns.alphanumeric(a, b, colId)
          : 'alphanumeric',
      },
      {
        id: 'iso',
        accessorKey: 'iso',
        sortFn: oracle
          ? (a, b, colId) => sortFns.alphanumeric(a, b, colId)
          : 'alphanumeric',
      },
      {
        id: 'score',
        accessorKey: 'score',
        sortFn: oracle
          ? (a, b, colId) => sortFns.basic(a, b, colId)
          : 'basic',
      },
      { id: 'computed', accessorFn: (r) => r.computedTag },
    ]
    const splitFast = constructTable({
      features: fullFeatures,
      data: splitData,
      columns: makeSplitCols(false),
    })
    const splitOracle = constructTable({
      features: fullFeatures,
      data: splitData,
      columns: makeSplitCols(true),
    })

    // Warming an unrelated accessorFn column on row 0 must NOT poison plain sorting or materialize other rows' _valuesCache
    const splitCore = splitFast.getCoreRowModel().rows
    expect(splitCore[0]!.getValue('computed')).toBe('c-0')
    expect(Object.hasOwn(splitCore[0]!, '_valuesCache')).toBe(true)

    for (const sorting of [
      [{ id: 'name', desc: false }],
      [{ id: 'name', desc: true }],
      [
        { id: 'name', desc: false },
        { id: 'score', desc: true },
      ],
      [
        { id: 'name', desc: true },
        { id: 'score', desc: false },
      ],
      [{ id: 'colliding', desc: false }],
      [{ id: 'colliding', desc: true }],
      [{ id: 'iso', desc: false }],
    ]) {
      splitFast.setSorting(sorting)
      splitOracle.setSorting(sorting)
      expect(
        splitFast.getSortedRowModel().rows.map((r) => r.original.id),
      ).toEqual(splitOracle.getSortedRowModel().rows.map((r) => r.original.id))
    }

    for (let i = 1; i < splitCore.length; i++) {
      expect(Object.hasOwn(splitCore[i]!, '_valuesCache')).toBe(false)
    }

    // Swapping columns (alphanumeric -> text) must invalidate radixKeysCache via columnsVersion
    splitFast.setOptions((prev) => ({
      ...prev,
      columns: makeSplitCols(false, 'text'),
    }))
    splitOracle.setOptions((prev) => ({
      ...prev,
      columns: makeSplitCols(true, 'text'),
    }))
    splitFast.setSorting([{ id: 'name', desc: false }])
    splitOracle.setSorting([{ id: 'name', desc: false }])
    expect(
      splitFast.getSortedRowModel().rows.map((r) => r.original.id),
    ).toEqual(splitOracle.getSortedRowModel().rows.map((r) => r.original.id))

    // 3. Bug #7 regression: mutating row._valuesCache[targetCol] must invalidate sort on BOTH <256 (sortLevel) and >=256 (tryFastFlatSort)
    for (const count of [5, 300]) {
      const mutData = Array.from({ length: count }, (_, i) => ({
        id: i,
        name: i === 0 ? 'Alpha' : `Item ${String(i).padStart(3, '0')}`,
      }))
      const mutTable = constructTable({
        features: fullFeatures,
        data: mutData,
        columns: [{ id: 'name', accessorKey: 'name', sortFn: 'alphanumeric' }],
      })
      mutTable.setSorting([{ id: 'name', desc: false }])
      expect(mutTable.getSortedRowModel().rows[0]!.original.id).toBe(0)

      // Mutate cached value of row 0 directly and flip direction
      mutTable.getCoreRowModel().rows[0]!._valuesCache.name = 'Zebra'
      mutTable.setSorting([{ id: 'name', desc: true }])
      expect(mutTable.getSortedRowModel().rows[0]!.original.id).toBe(0)
    }

    // 4. Sorting-over-grouping (grouped -> sorted): 3-level & >256 root groups (triggers tryFastFlatSort guard)
    interface GroupSortRow {
      id: number
      bucket: string
      region: string
      tier: string
      amount: number | undefined
      tag: string
    }
    const gsData: Array<GroupSortRow> = []
    for (let i = 0; i < 600; i++) {
      gsData.push({
        id: i,
        bucket: `B-${String(i % 300).padStart(3, '0')}`,
        region: ['EU', 'US', 'APAC'][i % 3]!,
        tier: ['T1', 'T2'][i % 2]!,
        amount: i % 29 === 0 ? undefined : ((i * 53) % 500) + 10,
        tag: `t${i % 7}`,
      })
    }
    const makeGsCols = (
      oracle: boolean,
    ): Array<ColumnDef<typeof fullFeatures, GroupSortRow, unknown>> => [
      { id: 'bucket', accessorKey: 'bucket' },
      { id: 'region', accessorKey: 'region' },
      { id: 'tier', accessorKey: 'tier' },
      {
        id: 'sumAmt',
        accessorKey: 'amount',
        aggregationFn: 'sum',
        sortUndefined: 'last',
        sortFn: oracle
          ? (a, b, colId) => sortFns.basic(a, b, colId)
          : 'basic',
      },
      {
        id: 'meanAmt',
        accessorKey: 'amount',
        aggregationFn: 'mean',
        sortUndefined: 'first',
        sortFn: oracle
          ? (a, b, colId) => sortFns.basic(a, b, colId)
          : 'basic',
      },
      {
        id: 'uniqTag',
        accessorKey: 'tag',
        aggregationFn: 'uniqueCount',
        sortFn: oracle
          ? (a, b, colId) => sortFns.basic(a, b, colId)
          : 'basic',
      },
    ]
    const gsFast = constructTable({
      features: fullFeatures,
      data: gsData,
      columns: makeGsCols(false),
    })
    const gsOracle = constructTable({
      features: fullFeatures,
      data: gsData,
      columns: makeGsCols(true),
    })

    for (const grouping of [['bucket'], ['region', 'tier']]) {
      gsFast.setGrouping(grouping)
      gsOracle.setGrouping(grouping)
      gsFast.setExpanded(true)
      gsOracle.setExpanded(true)
      for (const sorting of [
        [{ id: 'sumAmt', desc: true }],
        [{ id: 'sumAmt', desc: false }],
        [{ id: 'meanAmt', desc: true }],
        [{ id: 'uniqTag', desc: false }],
        [
          { id: grouping[0]!, desc: true },
          { id: 'sumAmt', desc: false },
        ],
      ]) {
        gsFast.setSorting(sorting)
        gsOracle.setSorting(sorting)
        const smF = gsFast.getSortedRowModel()
        const smO = gsOracle.getSortedRowModel()
        expect(smF.rows.map((r) => r.id)).toEqual(smO.rows.map((r) => r.id))
        expect(smF.flatRows.map((r) => r.id)).toEqual(
          smO.flatRows.map((r) => r.id),
        )
        for (const r of smF.flatRows) {
          expect(smF.rowsById[r.id]).toBe(r)
        }
        expect(
          gsFast.getExpandedRowModel().rows.map((r) => r.id),
        ).toEqual(gsOracle.getExpandedRowModel().rows.map((r) => r.id))
      }
    }
  })

  it('40. global search startCols narrowing (incl. >16 tail cols, _valuesCache mutation reset, qLen Unicode parity, and non-plain isolation)', () => {
    // 1. Wide 20-column table exercising unrolled 0..15 + tail 16..19 startCols narrowing,
    //    allMatched -> narrowing, backspacing reset, _valuesCache mutation reset, and Unicode qLen parity
    type WideRow = Record<string, unknown> & { id: string }
    const colNames = Array.from({ length: 20 }, (_, i) => `c${i}`)
    const makeRow = (id: string, overrides: Record<string, unknown>): WideRow =>
      Object.assign(
        { id },
        Object.fromEntries(colNames.map((c) => [c, 'zzz'])),
        overrides,
      )

    const wideData: Array<WideRow> = [
      makeRow('r0-col0', { c0: 'alpha one', c18: 'tail' }),
      makeRow('r1-col5', { c5: 'Alpha Beta', c19: 'alpha gamma' }),
      makeRow('r2-col17', { c17: 'alpha tail17' }),
      makeRow('r3-col19', { c19: 'alpha tail19' }),
      makeRow('r4-unicode', { c2: '\u0130', c3: '\u212a' }), // Turkish İ (len 1 -> 'i\u0307' len 2), Kelvin K
      makeRow('r5-all', { c1: 'a', c18: 'alpha deep' }),
    ]

    const makeTable = (
      oracle: boolean,
      globalFilterFn: 'includesString' | 'includesStringSensitive' = 'includesString',
    ) =>
      constructTable({
        features: fullFeatures,
        data: wideData,
        columns: [
          ...colNames.map((c) => ({
            id: c,
            accessorKey: c,
            enableGlobalFilter: true,
          })),
          {
            id: 'computed',
            accessorFn: (r: WideRow) => `comp:${r.id}`,
            enableGlobalFilter: false,
          },
        ],
        getRowId: (r) => r.id,
        globalFilterFn: oracle
          ? (row, colId, val) => filterFns[globalFilterFn](row, colId, val, () => {})
          : globalFilterFn,
      })

    const fast = makeTable(false)
    const oracle = makeTable(true)

    // Warm unrelated non-global accessorFn column on row 0: must NOT poison plain global filtering
    const coreRows = fast.getCoreRowModel().rows
    expect(coreRows[0]!.getValue('computed')).toBe('comp:r0-col0')
    expect(Object.hasOwn(coreRows[0]!, '_valuesCache')).toBe(true)

    // Monotonic narrowing across allMatched/partial, tail cols >16, backspace reset, and Unicode qLen
    for (const q of [
      'a',
      'al',
      'alp',
      'alpha',
      'alpha ',
      'alpha t',
      'alpha tail19',
      'alpha', // non-narrowing backspace MUST reset startCols cleanly
      'alpha gamma', // matches col 19 after col 5 failed on r1-col5
      'i', // Turkish İ (len 1) matches ASCII 'i' (len 1)
      'i\u0307', // Non-ASCII len 2 MUST still match Turkish İ (len 1, qLen = 0)
      'in', // ASCII len 2 MUST NOT match Turkish İ (len 1)
      'k', // Kelvin K matches ASCII 'k'
      '',
    ]) {
      fast.setGlobalFilter(q)
      oracle.setGlobalFilter(q)
      expect(
        fast.getFilteredRowModel().rows.map((r) => r.id),
        `CI query=${JSON.stringify(q)}`,
      ).toEqual(oracle.getFilteredRowModel().rows.map((r) => r.id))
    }

    for (let i = 1; i < coreRows.length; i++) {
      expect(Object.hasOwn(coreRows[i]!, '_valuesCache')).toBe(false)
    }

    // Mutating row._valuesCache on col 0 AFTER narrowing sets startCols[i] > 0 MUST reset sc = 0 and match
    fast.setGlobalFilter('a')
    expect(fast.getFilteredRowModel().rows.map((r) => r.id)).toContain(
      'r2-col17',
    )
    // r2-col17 matched at col 17 ('alpha tail17'); now override c0 in _valuesCache to match 'override0'
    coreRows[2]!._valuesCache.c0 = 'alpha override0'
    fast.setGlobalFilter('alpha override0')
    expect(fast.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
      'r2-col17',
    ])

    // Case-sensitive narrowing parity
    const csFast = makeTable(false, 'includesStringSensitive')
    const csOracle = makeTable(true, 'includesStringSensitive')
    for (const q of ['A', 'Al', 'Alpha', 'Alpha B', 'a', 'alpha']) {
      csFast.setGlobalFilter(q)
      csOracle.setGlobalFilter(q)
      expect(
        csFast.getFilteredRowModel().rows.map((r) => r.id),
        `CS query=${JSON.stringify(q)}`,
      ).toEqual(csOracle.getFilteredRowModel().rows.map((r) => r.id))
    }

    // Non-plain accessorFn column disables startCols cleanly
    let dynTag = 'miss'
    const dynTable = constructTable({
      features: fullFeatures,
      data: [{ id: 'd0', a: 'zzz', b: 'alpha' }],
      columns: [
        { id: 'dyn', accessorFn: () => dynTag, enableGlobalFilter: true },
        { id: 'b', accessorKey: 'b', enableGlobalFilter: true },
      ],
      getRowId: (r) => r.id,
      globalFilterFn: 'includesString',
    })
    dynTable.setGlobalFilter('a')
    expect(dynTable.getFilteredRowModel().rows.map((r) => r.id)).toEqual(['d0'])
    dynTag = 'alpha-dyn'
    // Clear own _valuesCache so col 0 re-runs accessorFn while orig stays hoisted,
    // proving allGlobalPlain === false disables startCols skipping.
    Reflect.deleteProperty(dynTable.getCoreRowModel().rows[0]!, '_valuesCache')
    dynTable.setGlobalFilter('alpha-dyn')
    expect(dynTable.getFilteredRowModel().rows.map((r) => r.id)).toEqual(['d0'])
  })

  it('41. median 256-bucket histogram, 3-level uniqueCount 31-bit bitmask, and hoisted topPlain parity', () => {
    const medianOracle = (vals: Array<unknown>): number | undefined => {
      const nums = vals.filter(
        (v): v is number => typeof v === 'number' && !Number.isNaN(v),
      )
      if (!nums.length) return undefined
      nums.sort((a, b) => a - b)
      const mid = nums.length >> 1
      return nums.length & 1
        ? nums[mid]
        : (nums[mid - 1]! + nums[mid]!) / 2
    }

    const medianCases: Array<{ name: string; vals: Array<unknown> }> = [
      {
        name: 'even 0..255',
        vals: Array.from({ length: 256 }, (_, i) => 255 - i),
      },
      {
        name: 'even bimodal 0 and 255',
        vals: Array.from({ length: 260 }, (_, i) => (i < 130 ? 0 : 255)),
      },
      {
        name: 'odd with NaN/null/string skips',
        vals: [
          ...Array.from({ length: 257 }, (_, i) => i % 20),
          Number.NaN,
          null,
          undefined,
          '99',
        ],
      },
      {
        name: 'single numeric + 260 null/NaN',
        vals: [
          ...Array.from({ length: 130 }, () => null),
          42,
          ...Array.from({ length: 130 }, () => Number.NaN),
        ],
      },
      {
        name: 'all null/NaN',
        vals: Array.from({ length: 260 }, (_, i) =>
          i & 1 ? null : Number.NaN,
        ),
      },
      {
        name: 'all -0 preserves Object.is(-0)',
        vals: Array.from({ length: 260 }, () => -0),
      },
      {
        name: 'negative integer bailout',
        vals: [...Array.from({ length: 256 }, (_, i) => i), -1],
      },
      {
        name: '256 upper bound bailout',
        vals: [...Array.from({ length: 256 }, (_, i) => i), 256],
      },
      {
        name: 'float bailout',
        vals: [...Array.from({ length: 256 }, (_, i) => i % 10), 1.5],
      },
      {
        name: 'Infinity bailout',
        vals: [
          ...Array.from({ length: 256 }, (_, i) => i % 10),
          Number.POSITIVE_INFINITY,
        ],
      },
    ]

    for (const tc of medianCases) {
      const rows = tc.vals.map((v, i) => ({ id: `m${i}`, g: 'A', v }))
      const tbl = constructTable({
        features: fullFeatures,
        data: rows,
        columns: [
          { accessorKey: 'g', id: 'g' },
          { accessorKey: 'v', id: 'v', aggregationFn: 'median' },
        ],
        initialState: { grouping: ['g'] },
      })
      const expected = medianOracle(tc.vals)
      const colVal = tbl.getColumn('v')!.getAggregationValue()
      const grpVal = tbl.getGroupedRowModel().rows[0]!.getValue('v')
      expect(Object.is(colVal, expected), `${tc.name} col`).toBe(true)
      expect(Object.is(grpVal, expected), `${tc.name} grp`).toBe(true)
    }

    // 3-level grouping uniqueCount 31-bit bitmask: exact 31 uniques (incl. proto keys)
    const protoAnd31 = [
      '__proto__',
      'constructor',
      'toString',
      'valueOf',
      '',
      ...Array.from({ length: 26 }, (_, i) => `k${i}`),
    ]
    expect(protoAnd31).toHaveLength(31)

    const make3LevelRows = (tags: Array<unknown>) =>
      tags.map((tag, i) => ({
        id: `r${i}`,
        g0: 'R0',
        g1: i < 16 ? 'D0' : 'D1',
        g2: `T${i % 4}`,
        tag,
        salary: (i + 1) * 10,
        other: `o${i}`,
      }))

    const buildGrouped = (
      data: Array<{
        id: string
        g0: string
        g1: string
        g2: string
        tag: unknown
        salary: number
        other: string
      }>,
      grouping: Array<string> = ['g0', 'g1', 'g2'],
    ) =>
      constructTable({
        features: fullFeatures,
        data,
        columns: [
          { accessorKey: 'g0', id: 'g0' },
          { accessorKey: 'g1', id: 'g1' },
          { accessorKey: 'g2', id: 'g2' },
          { accessorKey: 'tag', id: 'tag', aggregationFn: 'uniqueCount' },
          { accessorKey: 'salary', id: 'salary', aggregationFn: 'mean' },
          { accessorKey: 'other', id: 'other' },
        ],
        initialState: { grouping },
      })

    const assertGroupParity = (
      tbl: ReturnType<typeof buildGrouped>,
      colId: 'tag' | 'salary',
    ) => {
      const model = tbl.getGroupedRowModel()
      // Evaluate L0 first (before touching leafRows/subRows on deepest groups)
      // so the unmaterialized raw-rows fast path is genuinely exercised.
      const l0Vals = model.rows.map((r) => r.getValue(colId))
      const walk = (row: (typeof model.rows)[number], preVal?: unknown) => {
        const actual = preVal !== undefined ? preVal : row.getValue(colId)
        const leaves = row.getLeafRows().filter((l) => !l.getIsGrouped())
        const expected =
          colId === 'tag'
            ? new Set(leaves.map((l) => l.getValue('tag'))).size
            : leaves.reduce((s, l) => s + Number(l.getValue('salary')), 0) /
              leaves.length
        expect(actual, `${row.id}:${colId}`).toBe(expected)
        for (const child of row.subRows) {
          if (child.getIsGrouped()) walk(child)
        }
      }
      model.rows.forEach((r, idx) => walk(r, l0Vals[idx]))
    }

    // 1) Exact 31 unique strings (top-down L0 -> L1 -> L2) + root mean (storePartial=false)
    const t31 = buildGrouped(make3LevelRows(protoAnd31))
    assertGroupParity(t31, 'tag')
    assertGroupParity(t31, 'salary')

    // 2) 32nd unique string in L1 #1 triggers mid-tree bitmask bailout cleanly
    const t32 = buildGrouped(make3LevelRows([...protoAnd31, 'k31-overflow']))
    assertGroupParity(t32, 'tag')
    assertGroupParity(t32, 'salary')

    // 3) Non-string value (null, 42) in L1 #1 triggers mid-tree bitmask bailout cleanly
    const tNonStr = buildGrouped(
      make3LevelRows([...protoAnd31.slice(0, 20), null, 42, 'extra']),
    )
    assertGroupParity(tNonStr, 'tag')

    // 4) Bottom-up read preserves 0 redundant leaf reads on L0 uniqueCount
    let tagReads = 0
    const trackedRows = make3LevelRows(protoAnd31.slice(0, 24)).map((row) => {
      const val = row.tag
      const clone = { ...row }
      Object.defineProperty(clone, 'tag', {
        enumerable: true,
        get() {
          tagReads++
          return val
        },
      })
      return clone
    })
    const tBottomUp = buildGrouped(trackedRows)
    const rootBU = tBottomUp.getGroupedRowModel().rows[0]!
    for (const l1 of rootBU.subRows) {
      for (const l2 of l1.subRows) {
        l2.getValue('tag')
      }
    }
    const readsAfterL2 = tagReads
    expect(readsAfterL2).toBe(trackedRows.length)
    expect(rootBU.getValue('tag')).toBe(24)
    expect(tagReads).toBe(readsAfterL2)

    // 5) Hoisted topPlain invalidation when one deep row overrides _valuesCache[colId]
    const tOverride = buildGrouped(make3LevelRows(protoAnd31.slice(0, 20)))
    const coreRows = tOverride.getCoreRowModel().rows
    // Warm unrelated column on row 0, override target columns on row 19
    coreRows[0]!.getValue('other')
    coreRows[19]!.getValue('other')
    coreRows[19]!._valuesCache.tag = 'injected-tag'
    coreRows[19]!._valuesCache.salary = 1_000_000
    assertGroupParity(tOverride, 'tag')
    assertGroupParity(tOverride, 'salary')

    // 6) Mutated L2.subRows on L1 #1 with custom _valuesCache proves atomic bitmask rollback
    const tMutated = buildGrouped(make3LevelRows(protoAnd31.slice(0, 20)))
    const rootMut = tMutated.getGroupedRowModel().rows[0]!
    const l2InSecondL1 = rootMut.subRows[1]!.subRows[0]!
    const slicedLeaves = l2InSecondL1.subRows.slice(0, 1)
    slicedLeaves[0]!.getValue('other')
    slicedLeaves[0]!._valuesCache.tag = 'mutated-non-plain-tag'
    l2InSecondL1.subRows = slicedLeaves
    const expectedMutCount = new Set(
      rootMut.subRows.flatMap((l1) =>
        l1.subRows.flatMap((l2) =>
          l2.subRows.map((leaf) => leaf.getValue('tag')),
        ),
      ),
    ).size
    expect(rootMut.getValue('tag')).toBe(expectedMutCount)
    expect(rootMut.subRows[1]!.getValue('tag')).toBe(
      new Set(
        rootMut.subRows[1]!.subRows.flatMap((l2) =>
          l2.subRows.map((leaf) => leaf.getValue('tag')),
        ),
      ).size,
    )

    // 7) Deeper grouping column aggregation (['g0', 'g1', 'tag'] aggregating 'tag' on L0)
    const tDeepGroup = buildGrouped(make3LevelRows(protoAnd31.slice(0, 20)), [
      'g0',
      'g1',
      'tag',
    ])
    const rootDG = tDeepGroup.getGroupedRowModel().rows[0]!
    expect(rootDG.getValue('tag')).toBe(20)
    expect(rootDG.subRows[0]!.subRows[0]!.getValue('tag')).toBe(
      rootDG.subRows[0]!.subRows[0]!.groupingValue,
    )
  })

  it('42. splitMode fused backward digit scan and 5-sample hashSlots preserve exact alphanumeric parity', () => {
    const sortOracle = (
      rows: Array<{ id: string; v: unknown }>,
      desc: boolean,
      caseSensitive = false,
    ) => {
      const tbl = constructTable({
        features: fullFeatures,
        data: rows,
        columns: [
          {
            accessorKey: 'v',
            id: 'v',
            sortFn: (a, b, colId) =>
              (caseSensitive
                ? sortFns.alphanumericCaseSensitive
                : sortFns.alphanumeric)(a, b, colId),
          },
        ],
        initialState: { sorting: [{ id: 'v', desc }] },
      })
      return tbl.getSortedRowModel().rows.map((r) => r.original.id)
    }

    const sortFast = (
      rows: Array<{ id: string; v: unknown }>,
      desc: boolean,
      caseSensitive = false,
    ) => {
      const tbl = constructTable({
        features: fullFeatures,
        data: rows,
        columns: [
          {
            accessorKey: 'v',
            id: 'v',
            sortFn: caseSensitive ? 'alphanumericCaseSensitive' : 'alphanumeric',
          },
        ],
        initialState: { sorting: [{ id: 'v', desc }] },
      })
      return tbl.getSortedRowModel().rows.map((r) => r.original.id)
    }

    // > 2,048 unique strings forces splitMode; include leading zeros, max 0x1fffff,
    // pure digits (p=0), empty string, 1-2 char prefixes, and deliberate 5-sample
    // hash collisions (identical chars at 0, p>>1, 3p>>2, p-2, p-1; differing at index 1).
    const baseRows: Array<{ id: string; v: unknown }> = []
    for (let i = 0; i < 2100; i++) {
      baseRows.push({
        id: `b${i}`,
        v: `Prefix${String.fromCharCode(65 + (i % 10))} ${2100 - i}`,
      })
    }
    const edgeVals: Array<string> = [
      '',
      '0',
      '000000000000000000000000000000000000',
      '000000000000000000000000000000000001',
      '1',
      '12345',
      '2097151',
      'A',
      'A0',
      'A1',
      'AB',
      'AB2',
      'PrefixA 0000000000000000000000000000000001',
      'PrefixA 1',
      'PrefixA 0000000000000000000000000000000000',
      `PrefixA ${'0'.repeat(320)}`,
      'PrefixA 0',
      'PrefixA 2097151',
      'PrefixA',
      // Deliberate 5-sample hash collision pair (len p=12, same at 0, 6, 9, 10, 11; differ at index 1):
      'AaXXXXmXXyZ 9',
      'AbXXXXmXXyZ 9',
      'AaXXXXmXXyZ 2',
      'AbXXXXmXXyZ 2',
      'aaXXXXmXXyZ 5',
    ]
    edgeVals.forEach((v, idx) => baseRows.push({ id: `e${idx}`, v }))

    for (const desc of [false, true]) {
      expect(sortFast(baseRows, desc, false), `ci desc=${desc}`).toEqual(
        sortOracle(baseRows, desc, false),
      )
      expect(sortFast(baseRows, desc, true), `cs desc=${desc}`).toEqual(
        sortOracle(baseRows, desc, true),
      )
    }

    // Bailout cases in splitMode: > 0x1fffff, huge leading-1 + 32 zeros, mid-string digit, non-string
    const bailoutVals: Array<{ label: string; extra: unknown }> = [
      { label: '0x200000 overflow', extra: 'PrefixA 2097152' },
      { label: '1e32 overflow', extra: 'PrefixA 100000000000000000000000000000000' },
      { label: '1e320 mult=Infinity overflow', extra: `PrefixA 1${'0'.repeat(320)}` },
      { label: 'mid-digit in pref', extra: 'Pre9fixA 5' },
      { label: 'non-string after 2048', extra: null },
    ]
    for (const b of bailoutVals) {
      const rows = [...baseRows, { id: 'bail', v: b.extra }]
      expect(sortFast(rows, false, false), b.label).toEqual(
        sortOracle(rows, false, false),
      )
      expect(sortFast(rows, true, false), `${b.label} desc`).toEqual(
        sortOracle(rows, true, false),
      )
    }
  })

  it('43. single-plain-column faceted unique/minMax fast paths preserve lazy core.flatRows, Map insertion order, and bailouts', () => {
    const facetFeatures = testFeatures({
      ...fullFeatures,
      columnFacetingFeature,
      facetedRowModel: createFacetedRowModel(),
      facetedUniqueValues: createFacetedUniqueValues(),
      facetedMinMaxValues: createFacetedMinMaxValues(),
    })

    // 1) Lazy core.flatRows + exact Map insertion order for numeric-looking & proto keys
    const ordData = [
      { id: '0', tag: '10', num: 20, other: 'x' },
      { id: '1', tag: '__proto__', num: 5, other: 'y' },
      { id: '2', tag: '2', num: 100, other: 'z' },
      { id: '3', tag: 'constructor', num: -10, other: 'w' },
      { id: '4', tag: '', num: 42, other: 'v' },
      { id: '5', tag: '10', num: 0, other: 'u' },
      { id: '6', tag: 'toString', num: 50, other: 't' },
      { id: '7', tag: '2', num: 15, other: 's' },
    ]
    const tOrd = constructTable({
      features: facetFeatures,
      data: ordData,
      columns: [
        { accessorKey: 'tag', id: 'tag' },
        { accessorKey: 'num', id: 'num' },
        { accessorKey: 'other', id: 'other' },
      ],
    })
    const uniq = tOrd.getColumn('tag')!.getFacetedUniqueValues()
    const mm = tOrd.getColumn('num')!.getFacetedMinMaxValues()
    expect(Array.from(uniq.entries())).toEqual([
      ['10', 2],
      ['__proto__', 1],
      ['2', 2],
      ['constructor', 1],
      ['', 1],
      ['toString', 1],
    ])
    expect(mm).toEqual([-10, 100])
    // Lazy core.flatRows must NOT have been materialized by faceting
    expect(
      typeof Object.getOwnPropertyDescriptor(
        tOrd.getCoreRowModel(),
        'flatRows',
      )?.get,
    ).toBe('function')

    // 2) Mid-scan non-string bailout preserves counts (incl. repeated earlier strings) and Map order
    const mixedData: Array<{ id: string; tag: unknown; num: unknown }> = [
      { id: 'm0', tag: 'beta', num: undefined },
      { id: 'm1', tag: 'alpha', num: Number.NaN },
      { id: 'm2', tag: 'beta', num: '42' },
      { id: 'm3', tag: null, num: null }, // Number(null) === 0
      { id: 'm4', tag: 7, num: Symbol('skip') },
      { id: 'm5', tag: 'alpha', num: 12 }, // seen before bailout: must sum to 2, not overwrite
      { id: 'm6', tag: undefined, num: new Date(1000) },
      { id: 'm7', tag: 'gamma', num: 3 },
    ]
    const tMix = constructTable({
      features: facetFeatures,
      data: mixedData,
      columns: [
        { accessorKey: 'tag', id: 'tag' },
        { accessorKey: 'num', id: 'num' },
      ],
    })
    expect(
      Array.from(tMix.getColumn('tag')!.getFacetedUniqueValues().entries()),
    ).toEqual([
      ['beta', 2],
      ['alpha', 2],
      [null, 1],
      [7, 1],
      [undefined, 1],
      ['gamma', 1],
    ])
    expect(tMix.getColumn('num')!.getFacetedMinMaxValues()).toEqual([0, 1000])

    // 3) > 2,048 unique strings saturation bailout preserves exact Map order & repeated counts
    const hiCardData: Array<{ id: string; tag: string }> = []
    for (let i = 0; i < 2100; i++) {
      hiCardData.push({ id: `h${i}`, tag: `val-${2100 - i}` })
    }
    hiCardData.push({ id: 'h-dup-pre', tag: 'val-2100' }) // repeat key from before cap
    hiCardData.push({ id: 'h-dup-post', tag: 'val-1' }) // repeat key from after cap
    const tHi = constructTable({
      features: facetFeatures,
      data: hiCardData,
      columns: [{ accessorKey: 'tag', id: 'tag' }],
    })
    const hiMap = tHi.getColumn('tag')!.getFacetedUniqueValues()
    expect(hiMap.size).toBe(2100)
    expect(hiMap.get('val-2100')).toBe(2)
    expect(hiMap.get('val-1')).toBe(2)
    expect(Array.from(hiMap.keys()).slice(0, 3)).toEqual([
      'val-2100',
      'val-2099',
      'val-2098',
    ])
    expect(Array.from(hiMap.keys()).slice(-2)).toEqual(['val-2', 'val-1'])

    // 4) _valuesCache override on target column invalidates checkPlainRows cleanly;
    //    custom getUniqueValues bypasses fast path cleanly
    const tCache = constructTable({
      features: facetFeatures,
      data: [
        { id: 'c0', tag: 'a', num: 10, multi: ['x', 'y'], other: 'o0' },
        { id: 'c1', tag: 'b', num: 20, multi: ['y', 'z'], other: 'o1' },
      ],
      columns: [
        { accessorKey: 'tag', id: 'tag' },
        { accessorKey: 'num', id: 'num' },
        {
          accessorKey: 'multi',
          id: 'multi',
          getUniqueValues: (row) => row.multi,
        },
        { accessorKey: 'other', id: 'other' },
      ],
    })
    const cRows = tCache.getCoreRowModel().rows
    cRows[0]!.getValue('other')
    cRows[0]!._valuesCache.tag = 'overridden'
    cRows[0]!._valuesCache.num = 999
    expect(
      Array.from(tCache.getColumn('tag')!.getFacetedUniqueValues().entries()),
    ).toEqual([
      ['overridden', 1],
      ['b', 1],
    ])
    expect(tCache.getColumn('num')!.getFacetedMinMaxValues()).toEqual([20, 999])
    expect(
      Array.from(tCache.getColumn('multi')!.getFacetedUniqueValues().entries()),
    ).toEqual([
      ['x', 1],
      ['y', 2],
      ['z', 1],
    ])

    // 5) Getter on bailout row (non-string) is evaluated strictly once,
    //    and active-filter facetedRowModel keeps filtered flatRows lazy
    let bailGetterCalls = 0
    const bailRow = {
      id: 'g1',
      num: 50,
      get tag(): unknown {
        bailGetterCalls++
        return 42
      },
    }
    const tFilt = constructTable({
      features: facetFeatures,
      data: [
        { id: 'g0', tag: 'ok', num: 10 },
        bailRow,
        { id: 'g2', tag: 'ok', num: 80 },
      ],
      initialState: {
        columnFilters: [{ id: 'num', value: [20, 100] }],
      },
      columns: [
        { accessorKey: 'tag', id: 'tag' },
        { accessorKey: 'num', id: 'num' },
      ],
    })
    const filtTagMap = tFilt.getColumn('tag')!.getFacetedUniqueValues()
    expect(bailGetterCalls).toBe(1)
    expect(Array.from(filtTagMap.entries())).toEqual([
      [42, 1],
      ['ok', 1],
    ])
    expect(tFilt.getColumn('num')!.getFacetedMinMaxValues()).toEqual([10, 80])
    expect(
      typeof Object.getOwnPropertyDescriptor(
        tFilt.getFilteredRowModel(),
        'flatRows',
      )?.get,
    ).toBe('function')
  })

  it('44. packed origs aggregation fast path preserves nullish originals, _valuesCache overrides, and multi-column 3-level parity', () => {
    const d0 = new Date('2022-01-01T00:00:00Z')
    const d1 = new Date('2023-06-15T00:00:00Z')
    const d2 = new Date('2024-12-31T00:00:00Z')
    const data: Array<{
      id: string
      g0: string
      g1: string
      g2: string
      sumV: unknown
      meanV: unknown
      minV: unknown
      maxV: unknown
      extV: unknown
      dateV: unknown
      medV: unknown
      tagV: unknown
    }> = [
      {
        id: 'r0',
        g0: 'A',
        g1: 'X',
        g2: '1',
        sumV: 10,
        meanV: '20',
        minV: 5,
        maxV: 100,
        extV: 2,
        dateV: d1,
        medV: 10,
        tagV: 'NYC',
      },
      {
        id: 'r1',
        g0: 'A',
        g1: 'X',
        g2: '1',
        sumV: 30,
        meanV: 40,
        minV: -3,
        maxV: 200,
        extV: 8,
        dateV: d0,
        medV: 30,
        tagV: 'SF',
      },
      {
        id: 'r2',
        g0: 'A',
        g1: 'Y',
        g2: '2',
        sumV: null,
        meanV: null,
        minV: undefined,
        maxV: 50,
        extV: 4,
        dateV: d2,
        medV: 20,
        tagV: 'NYC',
      },
    ]
    const table = constructTable({
      features: fullFeatures,
      data,
      initialState: { grouping: ['g0', 'g1', 'g2'] },
      columns: [
        { accessorKey: 'g0', id: 'g0' },
        { accessorKey: 'g1', id: 'g1' },
        { accessorKey: 'g2', id: 'g2' },
        { accessorKey: 'sumV', id: 'sumV', aggregationFn: 'sum' },
        { accessorKey: 'meanV', id: 'meanV', aggregationFn: 'mean' },
        { accessorKey: 'minV', id: 'minV', aggregationFn: 'min' },
        { accessorKey: 'maxV', id: 'maxV', aggregationFn: 'max' },
        { accessorKey: 'extV', id: 'extV', aggregationFn: 'extent' },
        { accessorKey: 'dateV', id: 'dateV', aggregationFn: 'extent' },
        { accessorKey: 'medV', id: 'medV', aggregationFn: 'median' },
        { accessorKey: 'tagV', id: 'tagV', aggregationFn: 'uniqueCount' },
      ],
    })
    const l0 = table.getGroupedRowModel().rows[0]!
    // First column populates rawOrigsCache on L2 private raw arrays
    expect(l0.getValue('sumV')).toBe(40)
    expect(l0.getValue('meanV')).toBe(30)
    expect(l0.getValue('minV')).toBe(-3)
    expect(l0.getValue('maxV')).toBe(200)
    expect(l0.getValue('extV')).toEqual([2, 8])
    expect(l0.getValue('dateV')).toEqual([d0, d2])
    expect(l0.getValue('medV')).toBe(20)
    expect(l0.getValue('tagV')).toBe(2)

    // Override _valuesCache on a leaf row AFTER rawOrigsCache was populated:
    // a freshly evaluated column must observe the override via checkPlainRows bailout
    const table2 = constructTable({
      features: fullFeatures,
      data,
      initialState: { grouping: ['g0', 'g1', 'g2'] },
      columns: [
        { accessorKey: 'g0', id: 'g0' },
        { accessorKey: 'g1', id: 'g1' },
        { accessorKey: 'g2', id: 'g2' },
        { accessorKey: 'sumV', id: 'sumV', aggregationFn: 'sum' },
        { accessorKey: 'maxV', id: 'maxV', aggregationFn: 'max' },
      ],
    })
    const l0b = table2.getGroupedRowModel().rows[0]!
    expect(l0b.getValue('sumV')).toBe(40)
    table2.getCoreRowModel().rows[0]!._valuesCache.maxV = 9999
    expect(l0b.getValue('maxV')).toBe(9999)

    // Nullish/primitive row.original handled identically without throwing
    const tableNull = constructTable({
      features: fullFeatures,
      data: [
        null as unknown as { g0: string; v: number },
        { g0: 'A', v: 7 },
      ],
      initialState: { grouping: ['g0'] },
      columns: [
        { accessorKey: 'g0', id: 'g0' },
        { accessorKey: 'v', id: 'v', aggregationFn: 'sum' },
      ],
    })
    expect(
      tableNull.getGroupedRowModel().rows.map((r) => r.getValue('v')),
    ).toEqual([0, 7])
  })

  it('45. direct-scatter final radix pass and 2-pass uncached bijection dict sort preserve exact asc/desc and tie stability', () => {
    // Force allPlain = false -> canCacheRadix = false (still flatState === 0 in tryFastFlatSort)
    // by populating _valuesCache on a non-overridden value on row 0
    const rows = [
      { id: 'r0', dept: 'Sales 2', tag: 'item01', score: 300, salary: 120000 },
      { id: 'r1', dept: 'Engineering 10', tag: 'Item1', score: 100, salary: 45000 },
      { id: 'r2', dept: 'Engineering 2', tag: 'item1', score: 200, salary: 250000 },
      { id: 'r3', dept: 'Sales 2', tag: 'item01', score: 100, salary: 45000 },
      { id: 'r4', dept: 'Engineering 2', tag: 'Item01', score: 300, salary: 120000 },
      { id: 'r5', dept: 'Finance', tag: 'item2', score: 200, salary: 80000 },
    ]
    const tUncached = constructTable({
      features: fullFeatures,
      data: rows,
      columns: [
        { accessorKey: 'dept', id: 'dept', sortFn: 'alphanumeric' },
        { accessorKey: 'tag', id: 'tag', sortFn: 'alphanumeric' },
        { accessorKey: 'score', id: 'score', sortFn: 'basic' },
        { accessorKey: 'salary', id: 'salary', sortFn: 'basic' },
      ],
    })
    // Trigger _valuesCache on row 0 so allPlain = false -> canCacheRadix = false
    tUncached.getCoreRowModel().rows[0]!.getValue('dept')
    tUncached.getCoreRowModel().rows[0]!.getValue('tag')

    // 1) 2-pass bijection dict sort (single-col asc & desc, exact tie stability)
    tUncached.setSorting([{ id: 'dept', desc: false }])
    expect(tUncached.getSortedRowModel().rows.map((r) => r.original.id)).toEqual(
      ['r2', 'r4', 'r1', 'r5', 'r0', 'r3'],
    )
    tUncached.setSorting([{ id: 'dept', desc: true }])
    expect(tUncached.getSortedRowModel().rows.map((r) => r.original.id)).toEqual(
      ['r0', 'r3', 'r5', 'r1', 'r2', 'r4'],
    )

    // 2) 2-pass bijection dict sort WITH secondary sort (src != undefined)
    tUncached.setSorting([
      { id: 'dept', desc: false },
      { id: 'score', desc: false },
    ])
    expect(tUncached.getSortedRowModel().rows.map((r) => r.original.id)).toEqual(
      ['r2', 'r4', 'r1', 'r5', 'r3', 'r0'],
    )
    tUncached.setSorting([
      { id: 'dept', desc: true },
      { id: 'score', desc: true },
    ])
    expect(tUncached.getSortedRowModel().rows.map((r) => r.original.id)).toEqual(
      ['r0', 'r3', 'r5', 'r1', 'r4', 'r2'],
    )

    // 3) Equivalent-rank distinct raw strings ('item01', 'Item1', 'item1', 'Item01')
    //    must bail out of bijection shortcut (r < k - 1) and stay strictly stable
    tUncached.setSorting([{ id: 'tag', desc: false }])
    expect(tUncached.getSortedRowModel().rows.map((r) => r.original.id)).toEqual(
      ['r0', 'r1', 'r2', 'r3', 'r4', 'r5'],
    )
    tUncached.setSorting([{ id: 'tag', desc: true }])
    expect(tUncached.getSortedRowModel().rows.map((r) => r.original.id)).toEqual(
      ['r5', 'r0', 'r1', 'r2', 'r3', 'r4'],
    )

    // 4) Direct-scatter 1-pass (score) and 2-pass (salary) asc/desc stability
    tUncached.setSorting([{ id: 'salary', desc: false }])
    expect(tUncached.getSortedRowModel().rows.map((r) => r.original.id)).toEqual(
      ['r1', 'r3', 'r5', 'r0', 'r4', 'r2'],
    )
    tUncached.setSorting([{ id: 'salary', desc: true }])
    expect(tUncached.getSortedRowModel().rows.map((r) => r.original.id)).toEqual(
      ['r2', 'r0', 'r4', 'r5', 'r1', 'r3'],
    )
  })

  it('46. adaptive LRU tableRowCellCaches stops >4k re-render thrashing, preserves sticky pinned rows, and stays O(1) bounded on linear scroll', () => {
    const columns: Array<ColumnDef<typeof fullFeatures, AuditRow, unknown>> = [
      { id: 'id', accessorKey: 'id' },
      { id: 'groupA', accessorKey: 'groupA' },
      { id: 'score', accessorKey: 'score' },
    ]

    // 46a: 5,000-row unpaginated repeated pass adapts (4000 -> 8000) and hits 100% by pass 3
    const table5k = constructTable({
      features: fullFeatures,
      data: makeAuditRows(5000),
      columns,
    })
    const rows5k = table5k.getCoreRowModel().rows
    // Pass 1 (warms + evicts 0..999, arms ghost at row 0) & Pass 2 (hits ghost -> cap=8000)
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < rows5k.length; i++) rows5k[i]!.getVisibleCells()
    }
    const snap5k = rows5k.map((r) => r.getVisibleCells())
    for (let i = 0; i < rows5k.length; i++) {
      expect(rows5k[i]!.getVisibleCells()).toBe(snap5k[i])
    }
    // Columns swap still invalidates immediately
    table5k.setOptions((prev) => ({ ...prev, columns: [...columns] }))
    expect(rows5k[0]!.getVisibleCells()).not.toBe(snap5k[0])

    // 46b: 10,000-row unpaginated repeated pass adapts (4000 -> 8000 -> 16000) and hits 100%
    const table10k = constructTable({
      features: fullFeatures,
      data: makeAuditRows(10000),
      columns,
    })
    const rows10k = table10k.getCoreRowModel().rows
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < rows10k.length; i++) rows10k[i]!.getVisibleCells()
    }
    const snap10k = rows10k.map((r) => r.getVisibleCells())
    for (let i = 0; i < rows10k.length; i++) {
      expect(rows10k[i]!.getVisibleCells()).toBe(snap10k[i])
    }

    // 46c: 25,000-row forward scroll keeps 5 sticky/pinned rows 100% cached while evicting cold rows,
    // and later back-and-forth oscillation across 20,000..24,999 converges to 100% hit rate
    const tableScroll = constructTable({
      features: fullFeatures,
      data: makeAuditRows(25000),
      columns,
    })
    const rowsS = tableScroll.getCoreRowModel().rows
    const pinnedRefs = [0, 1, 2, 3, 4].map((i) => rowsS[i]!.getVisibleCells())
    let row100Before: unknown
    for (let start = 5; start < 20000; start += 40) {
      for (let p = 0; p < 5; p++) {
        expect(rowsS[p]!.getVisibleCells()).toBe(pinnedRefs[p])
      }
      for (let i = start; i < start + 40; i++) {
        const vis = rowsS[i]!.getVisibleCells()
        if (i === 100) row100Before = vis
      }
    }
    // Cold row 100 MUST have been evicted (cap stayed at 4000 during linear forward scroll!)
    expect(rowsS[100]!.getVisibleCells()).not.toBe(row100Before)

    // Oscillating 20,000..24,999 (5,000-row window) after 20k forward scroll must refresh ghost and stop thrashing
    for (let pass = 0; pass < 4; pass++) {
      for (let i = 20000; i < 25000; i++) rowsS[i]!.getVisibleCells()
    }
    const oscSnap = new Array<unknown>(5000)
    for (let i = 20000; i < 25000; i++) oscSnap[i - 20000] = rowsS[i]!.getVisibleCells()
    for (let i = 20000; i < 25000; i++) {
      expect(rowsS[i]!.getVisibleCells()).toBe(oscSnap[i - 20000])
    }
  })

  it('47. clears stale row.columnFilters on custom coreRowModel, avoids shadowing own columnFilters, and keeps high-card/small global search exact', () => {
    // 47a: custom coreRowModel without prototype setter must clear row.columnFilters when filters reset
    const customCore =
      () =>
      (table: { options: { data: ReadonlyArray<{ name: string }> } }) => {
        let cached:
          | {
              rows: Array<Record<string, unknown>>
              flatRows: Array<Record<string, unknown>>
              rowsById: Record<string, Record<string, unknown>>
            }
          | undefined
        return () => {
          if (cached) return cached
          const rows = table.options.data.map((original, i) => ({
            id: String(i),
            index: i,
            depth: 0,
            original,
            subRows: [],
            table,
            getValue: (id: string) =>
              (original as Record<string, unknown>)[id],
          }))
          return (cached = {
            rows,
            flatRows: rows,
            rowsById: Object.fromEntries(rows.map((r) => [r.id, r])),
          })
        }
      }

    const customFeatures = testFeatures({
      columnFilteringFeature,
      globalFilteringFeature,
      filterFns,
      coreRowModel: customCore() as never,
      filteredRowModel: createFilteredRowModel(),
    })

    const customTable = constructTable({
      features: customFeatures,
      data: [{ name: 'Alice' }, { name: 'Bob' }],
      columns: [{ accessorKey: 'name' }],
    })
    customTable.setColumnFilters([{ id: 'name', value: 'Alice' }])
    expect(customTable.getFilteredRowModel().rows.map((r) => r.original.name)).toEqual([
      'Alice',
    ])
    expect(
      customTable.getCoreRowModel().rows.map((r) => ({ ...r.columnFilters })),
    ).toEqual([{ name: true }, { name: false }])

    customTable.setColumnFilters([])
    expect(customTable.getFilteredRowModel().rows.length).toBe(2)
    expect(
      customTable.getCoreRowModel().rows.map((r) => ({ ...r.columnFilters })),
    ).toEqual([{}, {}])

    // 47b: stock coreRowModel + plugin initRowInstanceData defining own columnFilters via defineProperty
    const ownPropFeature = {
      initRowInstanceData: (row: object) => {
        Object.defineProperty(row, 'columnFilters', {
          value: {},
          writable: true,
          enumerable: true,
          configurable: true,
        })
      },
    }
    const ownPropTable = constructTable({
      features: {
        ...testFeatures({
          columnFilteringFeature,
          globalFilteringFeature,
          filterFns,
          filteredRowModel: createFilteredRowModel(),
        }),
        ownPropFeature,
      },
      data: [{ name: 'Alice' }, { name: 'Bob' }],
      columns: [{ accessorKey: 'name' }],
    })
    ownPropTable.setColumnFilters([{ id: 'name', value: 'Alice' }])
    expect(ownPropTable.getFilteredRowModel().rows.length).toBe(1)
    expect(
      ownPropTable.getCoreRowModel().rows.map((r) => ({ ...r.columnFilters })),
    ).toEqual([{ name: true }, { name: false }])
    ownPropTable.setColumnFilters([])
    expect(ownPropTable.getFilteredRowModel().rows.length).toBe(2)
    expect(
      ownPropTable.getCoreRowModel().rows.map((r) => ({ ...r.columnFilters })),
    ).toEqual([{}, {}])

    // 47c: repeating medium-cardinality column (>2048 distinct with hits) still matches past 2048 cap,
    // and small table (<256 rows) matches identically without dicts
    const medData = Array.from({ length: 2600 }, (_, i) => ({
      id: `m${i}`,
      // First 40 rows repeat 'rep-0'..'rep-19' twice (20 hits before s=64), then unique up to 2600
      tag: i < 40 ? `rep-${i % 20}` : i === 2550 ? 'Needle-Match' : `u-${i}`,
    }))
    const medTable = constructTable({
      features: fullFeatures,
      data: medData,
      columns: [{ id: 'tag', accessorKey: 'tag', enableGlobalFilter: true }],
      globalFilterFn: 'includesString',
    })
    medTable.setGlobalFilter('needle')
    expect(medTable.getFilteredRowModel().rows.map((r) => r.original.id)).toEqual([
      'm2550',
    ])

    const smallData = Array.from({ length: 80 }, (_, i) => ({
      id: `s${i}`,
      tag: i === 42 ? 'Target-Row' : `other-${i}`,
    }))
    const smallTable = constructTable({
      features: fullFeatures,
      data: smallData,
      columns: [{ id: 'tag', accessorKey: 'tag', enableGlobalFilter: true }],
      globalFilterFn: 'includesString',
    })
    smallTable.setGlobalFilter('target')
    expect(smallTable.getFilteredRowModel().rows.map((r) => r.original.id)).toEqual([
      's42',
    ])
  })

  it('48. invalidates columnSizing offsets and columnOrdering indexes when options.defaultColumn changes with stable columns ref', () => {
    const layoutFeatures = testFeatures({
      columnSizingFeature,
      columnOrderingFeature,
    })

    // 48a: columnSizing getStart() / getAfter() invalidate on defaultColumn.size change
    const sizingCols: Array<
      ColumnDef<typeof layoutFeatures, { a: number; b: number; c: number }, unknown>
    > = [{ accessorKey: 'a' }, { accessorKey: 'b' }, { accessorKey: 'c' }]
    const sizingTable = constructTable({
      features: layoutFeatures,
      data: [{ a: 1, b: 2, c: 3 }],
      columns: sizingCols,
      defaultColumn: { size: 100 },
    })
    expect(sizingTable.getColumn('b')!.getStart()).toBe(100)
    expect(sizingTable.getColumn('b')!.getAfter()).toBe(100)

    sizingTable.setOptions((prev) => ({
      ...prev,
      defaultColumn: { size: 250 },
    }))
    expect(sizingTable.options.columns).toBe(sizingCols)
    expect(sizingTable.getColumn('b')!.getSize()).toBe(250)
    expect(sizingTable.getTotalSize()).toBe(750)
    expect(sizingTable.getColumn('b')!.getStart()).toBe(250)
    expect(sizingTable.getColumn('b')!.getAfter()).toBe(250)

    // 48b: columnOrdering getIndex() invalidates on defaultColumn.header (derived id) change
    const orderCols: Array<
      ColumnDef<typeof layoutFeatures, { a: number }, unknown>
    > = [
      { accessorKey: 'a' },
      {} as ColumnDef<typeof layoutFeatures, { a: number }, unknown>,
    ]
    const orderTable = constructTable({
      features: layoutFeatures,
      data: [{ a: 1 }],
      columns: orderCols,
      defaultColumn: { header: 'colX' },
    })
    expect(orderTable.getColumn('colX')!.getIndex()).toBe(1)

    orderTable.setOptions((prev) => ({
      ...prev,
      defaultColumn: { header: 'colY' },
    }))
    expect(orderTable.options.columns).toBe(orderCols)
    expect(orderTable.getColumn('colY')!.getIndex()).toBe(1)
  })

  it('49. shared groupedRowProto keeps high-cardinality grouping lazy, non-circular, and collision-free across sorted clones and subRows reassignment', () => {
    const groupSortFeatures = testFeatures({
      columnGroupingFeature,
      rowAggregationFeature,
      rowSortingFeature,
      groupedRowModel: createGroupedRowModel(),
      sortedRowModel: createSortedRowModel(),
      aggregationFns,
      sortFns,
    })

    // 49a: High-cardinality 1-level grouping shares a single prototype, keeps
    // subRows/leafRows lazy, has no circular own references, and supports pre/post
    // materialization subRows reassignment cleanly.
    const hiData = Array.from({ length: 2000 }, (_, i) => ({
      id: `r${i}`,
      k: `grp_${i}`,
      val: i + 1,
    }))
    const hiTable = constructTable({
      features: groupSortFeatures,
      data: hiData,
      columns: [
        { accessorKey: 'k' },
        { accessorKey: 'val', aggregationFn: 'sum' },
      ],
      initialState: { grouping: ['k'] },
    })

    const hiGrouped = hiTable.getGroupedRowModel()
    expect(hiGrouped.rows).toHaveLength(2000)
    const g0 = hiGrouped.rows[0]!
    const g1 = hiGrouped.rows[1]!
    const gLast = hiGrouped.rows[1999]!

    // All deepest groups share one prototype & one getValue function
    expect(Object.getPrototypeOf(g0)).toBe(Object.getPrototypeOf(gLast))
    expect(Object.hasOwn(g0, 'getValue')).toBe(false)
    expect(g0.getValue).toBe(gLast.getValue)
    expect(isLazyProtoProp(g0, 'subRows')).toBe(true)
    expect(isLazyProtoProp(g0, 'leafRows')).toBe(true)

    // Own enumerable properties are JSON-serializable (no circular self-ref)
    expect(() => JSON.stringify(g0)).not.toThrow()

    // Aggregation works without materializing subRows
    expect(g0.getValue('k')).toBe('grp_0')
    expect(g0.getValue('val')).toBe(1)
    expect(gLast.getValue('val')).toBe(2000)
    expect(isLazyProtoProp(g0, 'subRows')).toBe(true)
    expect(isLazyProtoProp(gLast, 'subRows')).toBe(true)

    // Reassigning subRows BEFORE materialization clears rawRows and updates aggregation
    g1.subRows = []
    expect(isLazyProtoProp(g1, 'subRows')).toBe(false)
    expect(g1.subRows).toEqual([])
    expect(g1.getValue('val')).toBe(0)
    // Sibling g0 remains untouched and lazy
    expect(isLazyProtoProp(g0, 'subRows')).toBe(true)

    // 49b: Adversarial colliding composite IDs (depth=2 with identical id/parentId/groupingValue)
    // across grouped -> sorted cloning must resolve each group to its own exact bucket!
    interface CollideGroupRow {
      id: string
      a: string
      b: string
      c: string
      v: number
    }
    const collideData: Array<CollideGroupRow> = [
      { id: 'c1', a: 'x', b: 'y>b:z', c: 'w', v: 10 },
      { id: 'c2', a: 'x', b: 'y>b:z', c: 'w', v: 20 },
      { id: 'c3', a: 'x>b:y', b: 'z', c: 'w', v: 100 },
      { id: 'c4', a: 'x>b:y', b: 'z', c: 'w', v: 200 },
    ]
    const collideTable = constructTable({
      features: groupSortFeatures,
      data: collideData,
      columns: [
        { accessorKey: 'a' },
        { accessorKey: 'b' },
        { accessorKey: 'c' },
        { accessorKey: 'v', aggregationFn: 'sum' },
      ],
      initialState: {
        grouping: ['a', 'b', 'c'],
        sorting: [{ id: 'v', desc: true }],
      },
    })

    const sorted = collideTable.getSortedRowModel()
    expect(sorted.rows).toHaveLength(2)
    // Sorted desc by sum(v): 'a:x>b:y' (300) comes first, 'a:x' (30) second
    const firstTop = sorted.rows[0]!
    const secondTop = sorted.rows[1]!
    const firstDeep = firstTop.subRows[0]!.subRows[0]!
    const secondDeep = secondTop.subRows[0]!.subRows[0]!

    // Both deepest groups have identical composite id, parentId, depth, and groupingValue!
    expect(firstDeep.id).toBe('a:x>b:y>b:z>c:w')
    expect(secondDeep.id).toBe('a:x>b:y>b:z>c:w')
    expect(firstDeep.parentId).toBe(secondDeep.parentId)
    expect(firstDeep.depth).toBe(secondDeep.depth)
    expect(firstDeep.groupingValue).toBe(secondDeep.groupingValue)

    // Despite identical id/parentId/depth/groupingValue, each resolves its exact own values & leafRows!
    expect(firstDeep.getValue('v')).toBe(300)
    expect(secondDeep.getValue('v')).toBe(30)
    expect(
      (firstDeep as typeof firstDeep & { leafRows: Array<typeof firstDeep> })
        .leafRows.map((r) => r.original.id),
    ).toEqual(['c3', 'c4'])
    expect(
      (secondDeep as typeof secondDeep & { leafRows: Array<typeof secondDeep> })
        .leafRows.map((r) => r.original.id),
    ).toEqual(['c1', 'c2'])
  })

  it('50. row-expanding preserves lazy flatRows/rowsById/grouped subRows and exact detail-panel/paginated/grouped semantics', () => {
    const hasLazyOwnGetter = (obj: object, prop: string) =>
      typeof Object.getOwnPropertyDescriptor(obj, prop)?.get === 'function'

    // 50a: Stock flat table (default no getRowCanExpand) never materializes flatRows/rowsById
    const flatData = Array.from({ length: 1000 }, (_, i) => ({
      id: `r${i}`,
      name: `Row ${i}`,
    }))
    const flatTable = constructTable({
      features: fullFeatures,
      data: flatData,
      columns: [{ accessorKey: 'name' }],
      getRowId: (r) => r.id,
    })
    const flatCore = flatTable.getCoreRowModel()
    expect(hasLazyOwnGetter(flatCore, 'flatRows')).toBe(true)
    expect(hasLazyOwnGetter(flatCore, 'rowsById')).toBe(true)

    expect(flatTable.getCanSomeRowsExpand()).toBe(false)
    expect(flatTable.getIsAllRowsExpanded()).toBe(false)
    expect(flatTable.getIsSomeRowsExpanded()).toBe(false)
    expect(flatTable.getExpandedDepth()).toBe(0)
    expect(flatTable.getExpandedRowModel()).toBe(flatCore)
    flatTable.setExpanded(true)
    expect(flatTable.getExpandedDepth()).toBe(0)
    expect(flatTable.getExpandedRowModel()).toBe(flatCore)
    flatTable.setExpanded({ r0: true })
    expect(flatTable.getExpandedDepth()).toBe(1)
    expect(flatTable.getIsAllRowsExpanded()).toBe(false)
    expect(hasLazyOwnGetter(flatCore, 'flatRows')).toBe(true)
    expect(hasLazyOwnGetter(flatCore, 'rowsById')).toBe(true)

    // Dotted flat row ID falls back to rowsById (depth 0 + 1 = 1), stale dotted ID uses segment count
    const dottedTable = constructTable({
      features: fullFeatures,
      data: [{ id: 'a.b', name: 'Dotted' }],
      columns: [{ accessorKey: 'name' }],
      getRowId: (r) => r.id,
      initialState: { expanded: { 'a.b': true } },
    })
    expect(dottedTable.getExpandedDepth()).toBe(1)
    dottedTable.setExpanded({ 'stale.x.y': true })
    expect(dottedTable.getExpandedDepth()).toBe(3)

    // 50b: Detail-panel flat table (getRowCanExpand) with pagination — expandAll -> collapse 1
    // keeps all other pages expanded without materializing core flatRows/rowsById
    const detailData = Array.from({ length: 50 }, (_, i) => ({
      id: `d${i}`,
      canExpand: i % 2 === 0,
    }))
    const detailTable = constructTable({
      features: fullFeatures,
      data: detailData,
      columns: [{ accessorKey: 'id' }],
      getRowId: (r) => r.id,
      getRowCanExpand: (row) => row.original.canExpand,
      initialState: { pagination: { pageIndex: 0, pageSize: 10 } },
    })
    const detailCore = detailTable.getCoreRowModel()
    expect(detailTable.getCanSomeRowsExpand()).toBe(true)
    detailTable.toggleAllRowsExpanded(true)
    expect(detailTable.getExpandedDepth()).toBe(1)
    expect(detailTable.getIsAllRowsExpanded()).toBe(true)
    expect(hasLazyOwnGetter(detailCore, 'flatRows')).toBe(true)
    expect(hasLazyOwnGetter(detailCore, 'rowsById')).toBe(true)

    // Collapse row d0 from expanded=true -> materializes all 24 other expandable rows across all pages
    detailCore.rows[0]!.toggleExpanded(false)
    const expAfterCollapse = detailTable.store.state.expanded as Record<
      string,
      boolean
    >
    expect(Object.keys(expAfterCollapse)).toHaveLength(24)
    expect(expAfterCollapse['d0']).toBeUndefined()
    expect(expAfterCollapse['d2']).toBe(true)
    expect(expAfterCollapse['d48']).toBe(true)
    expect(hasLazyOwnGetter(detailCore, 'flatRows')).toBe(true)
    expect(hasLazyOwnGetter(detailCore, 'rowsById')).toBe(true)

    // Collapsing from a map strips both the toggled id and stale falsy entries
    detailTable.setExpanded({ d2: true, d4: true, stale: false })
    detailCore.rows[2]!.toggleExpanded(false)
    expect(detailTable.store.state.expanded).toEqual({ d4: true })

    // 50c: 3-level grouped table — partial expansion never materializes grouped.flatRows or deepest subRows
    const grpData = Array.from({ length: 200 }, (_, i) => ({
      id: `g${i}`,
      region: i % 2 === 0 ? 'NA' : 'EU',
      dept: i % 4 < 2 ? 'Eng' : 'Sales',
      team: `T${i % 3}`,
    }))
    const grpTable = constructTable({
      features: fullFeatures,
      data: grpData,
      columns: [
        { accessorKey: 'region' },
        { accessorKey: 'dept' },
        { accessorKey: 'team' },
      ],
      initialState: {
        grouping: ['region', 'dept', 'team'],
        expanded: { 'region:NA': true },
      },
    })
    const grpModel = grpTable.getGroupedRowModel()
    const deepestNA = grpModel.rows[0]!.subRows[0]!.subRows[0]!
    expect(grpTable.getCanSomeRowsExpand()).toBe(true)
    expect(grpTable.getIsAllRowsExpanded()).toBe(false)
    expect(hasLazyOwnGetter(grpModel, 'flatRows')).toBe(true)
    expect(hasLazyOwnGetter(grpModel, 'rowsById')).toBe(true)
    expect(isLazyProtoProp(deepestNA, 'subRows')).toBe(true)
  })

  it('51. grouped getExpandedDepth never materializes lazy grouped.rowsById or deepest subRows across group, leaf, tree-leaf, stale, and prototype-key IDs', () => {
    const hasLazyOwnGetter = (obj: object, prop: string) =>
      typeof Object.getOwnPropertyDescriptor(obj, prop)?.get === 'function'

    // 51a-c: 3-level grouped table
    const grpData = Array.from({ length: 300 }, (_, i) => ({
      id: `g${i}`,
      region: i % 2 === 0 ? 'NA' : 'EU',
      dept: i % 4 < 2 ? 'Eng' : 'Sales',
      team: `T${i % 3}`,
    }))
    const grpTable = constructTable({
      features: fullFeatures,
      data: grpData,
      columns: [
        { accessorKey: 'region' },
        { accessorKey: 'dept' },
        { accessorKey: 'team' },
      ],
      getRowId: (r) => r.id,
      initialState: {
        grouping: ['region', 'dept', 'team'],
        expanded: { 'region:NA': true },
      },
    })
    const grpModel = grpTable.getGroupedRowModel()
    const deepestNA = grpModel.rows[0]!.subRows[0]!.subRows[0]!
    const deepestEU = grpModel.rows[1]!.subRows[0]!.subRows[0]!

    // Top-level group expanded
    expect(grpTable.getExpandedDepth()).toBe(1)
    expect(hasLazyOwnGetter(grpModel, 'flatRows')).toBe(true)
    expect(hasLazyOwnGetter(grpModel, 'rowsById')).toBe(true)
    expect(isLazyProtoProp(deepestNA, 'subRows')).toBe(true)
    expect(isLazyProtoProp(deepestEU, 'subRows')).toBe(true)

    // Collapsed deepest group ID resolves exact depth (2 + 1 = 3) without cloning leaves
    grpTable.setExpanded({ 'region:EU>dept:Sales>team:T2': true })
    expect(grpTable.getExpandedDepth()).toBe(3)
    expect(hasLazyOwnGetter(grpModel, 'rowsById')).toBe(true)
    expect(isLazyProtoProp(deepestNA, 'subRows')).toBe(true)
    expect(isLazyProtoProp(deepestEU, 'subRows')).toBe(true)

    // Real leaf row ID inside a collapsed deepest group resolves exact grouped depth (3 + 1 = 4) without cloning leaves
    grpTable.setExpanded({ g0: true })
    expect(grpTable.getExpandedDepth()).toBe(4)
    expect(hasLazyOwnGetter(grpModel, 'rowsById')).toBe(true)
    expect(isLazyProtoProp(deepestNA, 'subRows')).toBe(true)

    // Stale dotted ID & prototype-key ID never false-match Object.prototype or clone leaves
    grpTable.setExpanded({ 'stale.a.b.c.d': true })
    expect(grpTable.getExpandedDepth()).toBe(5)
    grpTable.setExpanded({ toString: true })
    expect(grpTable.getExpandedDepth()).toBe(1)
    expect(hasLazyOwnGetter(grpModel, 'rowsById')).toBe(true)
    expect(isLazyProtoProp(deepestNA, 'subRows')).toBe(true)

    // 51d: Tree-input grouped table — nested child inside collapsed deepest group resolves exact shifted depth without cloning leaves
    interface TreeGrpRow {
      id: string
      cat: string
      subRows?: Array<TreeGrpRow>
    }
    const treeGrpTable = constructTable({
      features: fullFeatures,
      data: [
        {
          id: 'rootLeaf',
          cat: 'A',
          subRows: [{ id: 'nestedChild', cat: 'A' }],
        },
      ] as Array<TreeGrpRow>,
      columns: [{ accessorKey: 'cat' }],
      getRowId: (r) => r.id,
      getSubRows: (r) => r.subRows,
      initialState: {
        grouping: ['cat'],
        expanded: { nestedChild: true },
      },
    })
    const treeGrpModel = treeGrpTable.getGroupedRowModel()
    const deepestA = treeGrpModel.rows[0]!
    // cat:A is depth 0, rootLeaf is depth 1, nestedChild is depth 2 -> expanded depth = 3
    expect(treeGrpTable.getExpandedDepth()).toBe(3)
    expect(isLazyProtoProp(deepestA, 'subRows')).toBe(true)
    expect(hasLazyOwnGetter(treeGrpModel, 'rowsById')).toBe(true)
  })

  it('52. 100-column resize drag preserves unchanged pinned regions, clamps cleanly, caches stable handlers, and skips vertical-jitter flushes', () => {
    const resizeFeatures = testFeatures({
      columnPinningFeature,
      columnResizingFeature,
      columnSizingFeature,
      columnVisibilityFeature,
    })
    type WideRow = Record<string, number>
    const wideCols: Array<ColumnDef<typeof resizeFeatures, WideRow, any>> = []
    for (let g = 0; g < 10; g++) {
      const sub: Array<ColumnDef<typeof resizeFeatures, WideRow, any>> = []
      for (let c = 0; c < 10; c++) {
        const idx = g * 10 + c
        sub.push({
          id: `col_${idx}`,
          accessorKey: `c${idx}`,
          size: 100,
          maxSize: 300,
        })
      }
      wideCols.push({ id: `grp_${g}`, header: `G${g}`, columns: sub })
    }
    const wideRow: WideRow = {}
    for (let i = 0; i < 100; i++) wideRow[`c${i}`] = i

    const table = constructTable({
      features: resizeFeatures,
      data: [wideRow],
      columns: wideCols,
      defaultColumn: { minSize: 50 },
      columnResizeMode: 'onChange',
      initialState: {
        columnPinning: {
          start: ['col_0', 'col_1'],
          end: ['col_98', 'col_99'],
        },
      },
    })

    // 52a: Pinned regions stay referentially stable when a center column resizes; prior snapshot stays immutable
    const beforeOff = table.getColumnOffsets()
    expect(table.getTotalSize()).toBe(10_000)
    expect(table.getStartTotalSize()).toBe(200)
    expect(table.getCenterTotalSize()).toBe(9_600)
    expect(table.getEndTotalSize()).toBe(200)
    expect(table.getColumn('col_51')!.getStart()).toBe(5_100)
    expect(table.getColumn('col_50')!.getAfter('center')).toBe(4_700)

    table.setColumnSizing({ col_50: 140 })
    const afterOff = table.getColumnOffsets()
    expect(afterOff.start).toBe(beforeOff.start)
    expect(afterOff.end).toBe(beforeOff.end)
    expect(afterOff.all).not.toBe(beforeOff.all)
    expect(afterOff.center).not.toBe(beforeOff.center)
    // Retained prior snapshot was NOT mutated
    expect(beforeOff.all.starts['col_51']).toBe(5_100)
    expect(afterOff.all.starts['col_51']).toBe(5_140)
    expect(table.getTotalSize()).toBe(10_040)
    expect(table.getCenterTotalSize()).toBe(9_640)
    expect(table.getStartTotalSize()).toBe(200)
    expect(table.getEndTotalSize()).toBe(200)

    // 52b: Clamped size changes (below minSize 50) keep offsets referentially stable
    table.setColumnSizing({ col_50: 40 })
    const clamped1 = table.getColumnOffsets()
    expect(table.getColumn('col_50')!.getSize()).toBe(50)
    expect(table.getTotalSize()).toBe(9_950)
    table.setColumnSizing({ col_50: 25 })
    const clamped2 = table.getColumnOffsets()
    expect(clamped2).toBe(clamped1)
    expect(table.getColumn('col_50')!.getSize()).toBe(50)

    // 52c: header.getStart() across multi-level grouped + pinned headers stays exact after resize and defaultColumn update
    const hgs = table.getHeaderGroups()
    expect(hgs[0]!.headers[5]!.getSize()).toBe(950) // grp_5 contains col_50 (50) + 9*100
    expect(hgs[0]!.headers[6]!.getStart()).toBe(5_950)
    expect(hgs[1]!.headers[51]!.getStart()).toBe(5_050)
    table.setOptions((prev) => ({ ...prev, defaultColumn: { minSize: 80 } }))
    const hgsAfter = table.getHeaderGroups()
    expect(table.getColumn('col_50')!.getSize()).toBe(80)
    expect(hgsAfter[0]!.headers[5]!.getSize()).toBe(980)
    expect(hgsAfter[0]!.headers[6]!.getStart()).toBe(5_980)
    expect(hgsAfter[1]!.headers[51]!.getStart()).toBe(5_080)
    expect(table.getTotalSize()).toBe(9_980)

    // 52d: Cached stable header.getResizeHandler() honors dynamic enableColumnResizing toggle
    const leafHdr = hgsAfter[1]!.headers[50]!
    const h1 = leafHdr.getResizeHandler()
    const h2 = leafHdr.getResizeHandler()
    expect(h1).toBe(h2)
    table.setOptions((prev) => ({ ...prev, enableColumnResizing: false }))
    h1({ type: 'mousedown', clientX: 100 })
    expect(table.atoms.columnResizing.get().isResizingColumn).toBe(false)
    table.setOptions((prev) => ({ ...prev, enableColumnResizing: true }))

    // 52e: Vertical mouse jitter (unchanged clientX) produces 0 extra store flushes; mouseup still commits
    const listeners = new Map<string, EventListener>()
    const fakeDoc = {
      addEventListener: (type: string, fn: EventListener) =>
        listeners.set(type, fn),
      removeEventListener: (type: string) => listeners.delete(type),
    } as unknown as Document
    const origRaf = globalThis.requestAnimationFrame
    globalThis.requestAnimationFrame = undefined as unknown as typeof requestAnimationFrame
    try {
      let flushes = 0
      const sub = table.store.subscribe(() => {
        flushes++
      })
      const startDrag = leafHdr.getResizeHandler(fakeDoc)
      startDrag({ type: 'mousedown', clientX: 500 })
      expect(flushes).toBe(1)

      // 10 vertical-jitter moves at clientX=500 -> 0 extra flushes
      for (let i = 0; i < 10; i++) {
        listeners.get('mousemove')!({ clientX: 500, clientY: 10 + i } as unknown as Event)
      }
      expect(flushes).toBe(1)

      // 1 horizontal move to 520 -> 1 flush, then 10 vertical-jitter moves at 520 -> 0 extra flushes
      listeners.get('mousemove')!({ clientX: 520, clientY: 20 } as unknown as Event)
      expect(flushes).toBe(2)
      for (let i = 0; i < 10; i++) {
        listeners.get('mousemove')!({ clientX: 520, clientY: 30 + i } as unknown as Event)
      }
      expect(flushes).toBe(2)

      // Drag far left so raw size hits 0 twice -> second move reuses columnSizing map reference
      listeners.get('mousemove')!({ clientX: 100 } as unknown as Event)
      const zeroMap1 = table.atoms.columnSizing.get()
      expect(zeroMap1['col_50']).toBe(0)
      listeners.get('mousemove')!({ clientX: 80 } as unknown as Event)
      const zeroMap2 = table.atoms.columnSizing.get()
      expect(zeroMap2).toBe(zeroMap1)

      listeners.get('mouseup')!({ clientX: 530 } as unknown as Event)
      expect(table.atoms.columnResizing.get().isResizingColumn).toBe(false)
      expect(table.atoms.columnSizing.get()['col_50']).toBe(110)
      sub.unsubscribe()
    } finally {
      globalThis.requestAnimationFrame = origRaf
    }

    // 52f: Controlled state.columnSizing & external atoms.columnSizing parity
    const ctrlTable = constructTable({
      features: resizeFeatures,
      data: [{ a: 1, b: 2 }],
      columns: [
        { id: 'a', accessorKey: 'a', size: 100 },
        { id: 'b', accessorKey: 'b', size: 100 },
      ],
      state: { columnSizing: { a: 180 } },
    })
    expect(ctrlTable.getColumn('b')!.getStart()).toBe(180)
    expect(ctrlTable.getTotalSize()).toBe(280)
    ctrlTable.setOptions((prev) => ({
      ...prev,
      state: { columnSizing: { a: 260 } },
    }))
    expect(ctrlTable.getColumn('b')!.getStart()).toBe(260)
    expect(ctrlTable.getTotalSize()).toBe(360)

    const extSizing = createAtom<Record<string, number>>({ a: 140 })
    const extTable = constructTable({
      features: resizeFeatures,
      data: [{ a: 1, b: 2 }],
      columns: [
        { id: 'a', accessorKey: 'a', size: 100 },
        { id: 'b', accessorKey: 'b', size: 100 },
      ],
      atoms: { columnSizing: extSizing },
    })
    expect(extTable.getColumn('b')!.getStart()).toBe(140)
    expect(extTable.getTotalSize()).toBe(240)
    extSizing.set({ a: 220 })
    expect(extTable.getColumn('b')!.getStart()).toBe(220)
    expect(extTable.getTotalSize()).toBe(320)
  })

  it('53. row-selection keeps rowsById lazy across Shift+Click/grouped/custom-ID, maintains subset/mode-1 parity, and stabilizes handlers & no-ops', () => {
    const columns: Array<ColumnDef<typeof fullFeatures, AuditRow, unknown>> = [
      { id: 'groupA', accessorKey: 'groupA' },
      { id: 'groupB', accessorKey: 'groupB' },
      { id: 'score', accessorKey: 'score' },
    ]
    const isLazy = (obj: object, prop: string) =>
      typeof Object.getOwnPropertyDescriptor(obj, prop)?.get === 'function'

    // 53a: Default-ID flat table — single select, Shift+Click range, full-range promotion,
    // Select All -> Shift-deselect -> contiguous & scattered getSelectedRowModel -> clear all lazy
    const flatTable = constructTable({
      features: fullFeatures,
      data: makeAuditRows(20),
      columns,
    })
    const core = flatTable.getCoreRowModel()
    expect(isLazy(core, 'rowsById')).toBe(true)
    expect(isLazy(core, 'flatRows')).toBe(true)

    // Single row select -> O(1) getSelectedRowModel
    core.rows[5]!.getToggleSelectedHandler()({ target: { checked: true } })
    expect(flatTable.getSelectedRowModel().rows.map((r) => r.id)).toEqual(['5'])
    expect(flatTable.getIsAllRowsSelected()).toBe(false)
    expect(flatTable.getIsSomeRowsSelected()).toBe(true)

    // Shift+Click range 5..12
    core.rows[12]!.getToggleSelectedHandler()({
      target: { checked: true },
      shiftKey: true,
    })
    expect(flatTable.getSelectedRowModel().rows.map((r) => r.id)).toEqual([
      '5',
      '6',
      '7',
      '8',
      '9',
      '10',
      '11',
      '12',
    ])
    expect(flatTable.getIsAllRowsSelected()).toBe(false)
    expect(isLazy(core, 'rowsById')).toBe(true)
    expect(isLazy(core, 'flatRows')).toBe(true)

    // Shift+Click clear subset via toggleAllRowsSelected(false)
    flatTable.toggleAllRowsSelected(false)
    expect(flatTable.getIsSomeRowsSelected()).toBe(false)
    expect(flatTable.getSelectedRowModel().rows).toHaveLength(0)

    // Shift+Click full range 0..19 promotes to Mode 1
    core.rows[0]!.getToggleSelectedHandler()({ target: { checked: true } })
    core.rows[19]!.getToggleSelectedHandler()({
      target: { checked: true },
      shiftKey: true,
    })
    expect(flatTable.getIsAllRowsSelected()).toBe(true)
    expect(flatTable.getSelectedRowModel().rows).toHaveLength(20)

    // Shift-deselect contiguous 4..8 -> Mode 1 contiguous splice -> 15 rows
    core.rows[4]!.getToggleSelectedHandler()({ target: { checked: false } })
    core.rows[8]!.getToggleSelectedHandler()({
      target: { checked: false },
      shiftKey: true,
    })
    expect(flatTable.getIsAllRowsSelected()).toBe(false)
    expect(flatTable.getSelectedRowModel().rows.map((r) => r.id)).toEqual([
      '0',
      '1',
      '2',
      '3',
      '9',
      '10',
      '11',
      '12',
      '13',
      '14',
      '15',
      '16',
      '17',
      '18',
      '19',
    ])

    // Uncheck non-adjacent row 15 -> 2 disjoint excluded runs -> Set filter fallback -> 14 rows
    core.rows[15]!.toggleSelected(false)
    expect(flatTable.getSelectedRowModel().rows).toHaveLength(14)
    expect(flatTable.getSelectedRowModel().rows.some((r) => r.id === '15')).toBe(
      false,
    )

    // Shift-reselect 4..15 -> back to all 20 selected
    core.rows[4]!.getToggleSelectedHandler()({ target: { checked: true } })
    core.rows[15]!.getToggleSelectedHandler()({
      target: { checked: true },
      shiftKey: true,
    })
    expect(flatTable.getIsAllRowsSelected()).toBe(true)
    expect(flatTable.getSelectedRowModel().rows).toHaveLength(20)
    expect(isLazy(core, 'rowsById')).toBe(true)
    expect(isLazy(core, 'flatRows')).toBe(true)

    // 53b: Custom getRowId (including duplicates) — lazy rowsById + exact duplicate inclusion
    const dupData = [
      { uid: 'u-0', name: 'A' },
      { uid: 'dup', name: 'B1' },
      { uid: 'u-2', name: 'C' },
      { uid: 'dup', name: 'B2' },
      { uid: 'u-4', name: 'D' },
    ]
    const dupTable = constructTable({
      features: fullFeatures,
      data: dupData,
      columns: [{ id: 'name', accessorKey: 'name' }],
      getRowId: (r) => r.uid,
    })
    const dupCore = dupTable.getCoreRowModel()
    dupCore.rows[0]!.getToggleSelectedHandler()({ target: { checked: true } })
    dupCore.rows[1]!.getToggleSelectedHandler()({
      target: { checked: true },
      shiftKey: true,
    })
    expect(isLazy(dupCore, 'rowsById')).toBe(true)
    // Selecting 'u-0' and 'dup' MUST include BOTH 'B1' and 'B2'
    expect(
      dupTable.getSelectedRowModel().rows.map((r) => r.original.name),
    ).toEqual(['A', 'B1', 'B2'])
    expect(dupTable.getIsAllRowsSelected()).toBe(false)
    // Deselecting 0..1 empties selection cleanly
    dupCore.rows[0]!.getToggleSelectedHandler()({ target: { checked: false } })
    dupCore.rows[1]!.getToggleSelectedHandler()({
      target: { checked: false },
      shiftKey: true,
    })
    expect(dupTable.getIsSomeRowsSelected()).toBe(false)
    expect(dupTable.getSelectedRowModel().rows).toHaveLength(0)
    expect(isLazy(dupCore, 'rowsById')).toBe(true)

    // 53c: Grouped table — Shift+Click groups with selectChildren:false keeps rowsById & leaf subRows lazy
    const grpTable = constructTable({
      features: fullFeatures,
      data: makeAuditRows(200),
      columns,
      initialState: { grouping: ['groupA', 'groupB'] },
    })
    const grpModel = grpTable.getGroupedRowModel()
    expect(isLazy(grpModel, 'rowsById')).toBe(true)
    const leafGroup = grpModel.rows[0]!.subRows[0]!
    expect(Object.prototype.hasOwnProperty.call(leafGroup, 'subRows')).toBe(
      false,
    )
    grpModel.rows[0]!.getToggleSelectedHandler({ selectChildren: false })({
      target: { checked: true },
    })
    grpModel.rows[1]!.getToggleSelectedHandler({ selectChildren: false })({
      target: { checked: true },
      shiftKey: true,
    })
    expect(grpModel.rows[0]!.getIsSelected()).toBe(true)
    expect(grpModel.rows[1]!.getIsSelected()).toBe(true)
    expect(isLazy(grpModel, 'rowsById')).toBe(true)
    expect(Object.prototype.hasOwnProperty.call(leafGroup, 'subRows')).toBe(
      false,
    )

    // 53d: Filtered hidden-row preservation & foreign-key preservation
    const scopeTable = constructTable({
      features: fullFeatures,
      data: makeAuditRows(6),
      columns,
    })
    const sRows = scopeTable.getCoreRowModel().rows
    // Select rows 0..3 (includes both 'X' and 'Y')
    sRows[0]!.getToggleSelectedHandler()({ target: { checked: true } })
    sRows[3]!.getToggleSelectedHandler()({
      target: { checked: true },
      shiftKey: true,
    })
    // Filter to groupA === 'X' (even rows 0, 2, 4); odd rows 1, 3 are hidden
    scopeTable.setColumnFilters([{ id: 'groupA', value: 'X' }])
    scopeTable.toggleAllRowsSelected(false)
    // Rows 1 and 3 were hidden by the filter and MUST stay selected
    expect(Object.keys(scopeTable.atoms.rowSelection.get()).sort()).toEqual([
      '1',
      '3',
    ])

    const ghostTable = constructTable({
      features: fullFeatures,
      data: makeAuditRows(5),
      columns,
      initialState: { rowSelection: { ghost: true } },
    })
    const gRows = ghostTable.getCoreRowModel().rows
    gRows[0]!.getToggleSelectedHandler()({ target: { checked: true } })
    gRows[2]!.getToggleSelectedHandler()({
      target: { checked: true },
      shiftKey: true,
    })
    ghostTable.toggleAllRowsSelected(false)
    expect(ghostTable.atoms.rowSelection.get()).toEqual({ ghost: true })

    // 53e: Handler referential stability, dynamic enableRowSelection, and no-op zero-notification bailouts
    let allowSelect = true
    const stabTable = constructTable({
      features: fullFeatures,
      data: makeAuditRows(5),
      columns,
      enableRowSelection: () => allowSelect,
    })
    const stRow0 = stabTable.getCoreRowModel().rows[0]!
    const h1 = stRow0.getToggleSelectedHandler()
    const h2 = stRow0.getToggleSelectedHandler()
    expect(h1).toBe(h2)
    expect(stabTable.getToggleAllRowsSelectedHandler()).toBe(
      stabTable.getToggleAllRowsSelectedHandler(),
    )
    expect(stabTable.getToggleAllPageRowsSelectedHandler()).toBe(
      stabTable.getToggleAllPageRowsSelectedHandler(),
    )

    // Dynamic enableRowSelection flip respected by cached handler
    allowSelect = false
    h1({ target: { checked: true } })
    expect(stRow0.getIsSelected()).toBe(false)
    allowSelect = true
    h1({ target: { checked: true } })
    expect(stRow0.getIsSelected()).toBe(true)

    // No-op operations emit 0 store notifications and preserve state reference
    const noopTable = constructTable({
      features: fullFeatures,
      data: makeAuditRows(5),
      columns,
    })
    let notifications = 0
    const unsub = noopTable.store.subscribe(() => {
      notifications++
    })
    const emptyRef = noopTable.atoms.rowSelection.get()
    noopTable.toggleAllRowsSelected(false)
    expect(noopTable.atoms.rowSelection.get()).toBe(emptyRef)
    expect(notifications).toBe(0)

    noopTable.getCoreRowModel().rows[0]!.toggleSelected(false)
    expect(notifications).toBe(0)

    noopTable.toggleAllRowsSelected(true)
    expect(notifications).toBe(1)
    const allRef = noopTable.atoms.rowSelection.get()
    noopTable.toggleAllRowsSelected(true)
    expect(noopTable.atoms.rowSelection.get()).toBe(allRef)
    expect(notifications).toBe(1)

    noopTable.getCoreRowModel().rows[2]!.toggleSelected(true)
    expect(noopTable.atoms.rowSelection.get()).toBe(allRef)
    expect(notifications).toBe(1)
    unsub.unsubscribe()

    // 53f: Large Mode-1 Shift-deselect (> 4096 rows) on default-ID and duplicate custom-ID
    const bigN = 5000
    const bigData = Array.from({ length: bigN }, (_, i) => ({
      id: i === 4999 ? 'custom-10' : `custom-${i}`,
      v: i,
    }))
    const bigDefault = constructTable({
      features: fullFeatures,
      data: bigData,
      columns: [{ id: 'v', accessorKey: 'v' }],
    })
    bigDefault.toggleAllRowsSelected(true)
    const bdRows = bigDefault.getCoreRowModel().rows
    bdRows[10]!.getToggleSelectedHandler()({ target: { checked: false } })
    bdRows[4500]!.getToggleSelectedHandler()({
      target: { checked: false },
      shiftKey: true,
    })
    expect(bigDefault.getIsAllRowsSelected()).toBe(false)
    expect(bigDefault.getIsSomeRowsSelected()).toBe(true)
    expect(bigDefault.getSelectedRowModel().rows).toHaveLength(bigN - 4491)
    bigDefault.toggleAllRowsSelected(false)
    expect(bigDefault.getIsSomeRowsSelected()).toBe(false)

    // Duplicate custom ID at index 4999 shares 'custom-10' with index 10 -> MUST also be deselected
    const bigCustom = constructTable({
      features: fullFeatures,
      data: bigData,
      columns: [{ id: 'v', accessorKey: 'v' }],
      getRowId: (r) => r.id,
    })
    bigCustom.toggleAllRowsSelected(true)
    const bcRows = bigCustom.getCoreRowModel().rows
    bcRows[10]!.getToggleSelectedHandler()({ target: { checked: false } })
    bcRows[4500]!.getToggleSelectedHandler()({
      target: { checked: false },
      shiftKey: true,
    })
    expect(bcRows[4999]!.getIsSelected()).toBe(false)
    expect(bigCustom.getSelectedRowModel().rows).toHaveLength(bigN - 4492)
    bigCustom.toggleAllRowsSelected(false)
    expect(bigCustom.getIsSomeRowsSelected()).toBe(false)
  })

  it('54. column-faceting preserves inline-columns stability, fused multi-column parity, special-value/high-card safety, and _valuesCache/custom overrides', () => {
    const facetFeatures = testFeatures({
      columnFacetingFeature,
      columnFilteringFeature,
      globalFilteringFeature,
      filterFns,
      filteredRowModel: createFilteredRowModel(),
      facetedRowModel: createFacetedRowModel(),
      facetedUniqueValues: createFacetedUniqueValues(),
      facetedMinMaxValues: createFacetedMinMaxValues(),
    })

    // 54a & 54b: >= 1024-row table — inline columns stability, invalidation on behavioral change,
    // fused multi-column pass on filter & live data swap, and Clear Filters core cache hit
    const makeFacetCols = (
      opts: {
        headerSuffix?: string
        scoreKey?: 'score' | 'altScore'
        filterFn?: 'equalsString' | 'includesString'
        enableGlobalOnTag?: boolean
      } = {},
    ): Array<
      ColumnDef<
        typeof facetFeatures,
        AuditRow & { altScore: number },
        unknown
      >
    > => [
      {
        id: 'groupA',
        accessorKey: 'groupA',
        header: `GA${opts.headerSuffix ?? ''}`,
        filterFn: opts.filterFn ?? 'equalsString',
      },
      {
        id: 'groupB',
        accessorKey: 'groupB',
        header: `GB${opts.headerSuffix ?? ''}`,
        filterFn: 'equalsString',
      },
      {
        id: 'tag',
        accessorKey: 'tag',
        header: `Tag${opts.headerSuffix ?? ''}`,
        filterFn: opts.filterFn ?? 'equalsString',
        enableGlobalFilter: opts.enableGlobalOnTag ?? true,
      },
      {
        id: 'score',
        accessorKey: opts.scoreKey ?? 'score',
        header: `Score${opts.headerSuffix ?? ''}`,
        filterFn: 'inNumberRange',
      },
      {
        id: 'altScore',
        accessorKey: 'altScore',
        header: `Alt${opts.headerSuffix ?? ''}`,
        filterFn: 'inNumberRange',
      },
    ]

    const rows2k = makeAuditRows(2048).map((r, i) => ({
      ...r,
      altScore: (i % 100) + 1,
    }))
    const table = constructTable({
      features: facetFeatures,
      data: rows2k,
      columns: makeFacetCols(),
    })
    const core = table.getCoreRowModel()
    const isLazy = (obj: object, prop: string) =>
      typeof Object.getOwnPropertyDescriptor(obj, prop)?.get === 'function'

    const uGA0 = table.getColumn('groupA')!.getFacetedUniqueValues()
    const uGB0 = table.getColumn('groupB')!.getFacetedUniqueValues()
    const uTag0 = table.getColumn('tag')!.getFacetedUniqueValues()
    const mmScore0 = table.getColumn('score')!.getFacetedMinMaxValues()
    const mmAlt0 = table.getColumn('altScore')!.getFacetedMinMaxValues()
    const globU0 = table.getGlobalFacetedUniqueValues()
    const globMM0 = table.getGlobalFacetedMinMaxValues()

    expect(uGA0).toEqual(
      new Map([
        ['X', 1024],
        ['Y', 1024],
      ]),
    )
    expect(uGB0.get('P')).toBe(683)
    expect(uGB0.get('Q')).toBe(1365)
    expect(uTag0.size).toBe(4)
    expect(mmScore0).toEqual([10, 20480])
    expect(mmAlt0).toEqual([1, 100])
    expect(globMM0).toEqual([1, 20480])
    expect(globU0.has(20480)).toBe(true)
    expect(isLazy(core, 'flatRows')).toBe(true)

    // Inline columns re-render (non-behavioral header change only) MUST reuse exact refs
    table.setOptions((prev) => ({
      ...prev,
      columns: makeFacetCols({ headerSuffix: '-v2' }),
    }))
    expect(table.getColumn('groupA')!.getFacetedUniqueValues()).toBe(uGA0)
    expect(table.getColumn('groupB')!.getFacetedUniqueValues()).toBe(uGB0)
    expect(table.getColumn('score')!.getFacetedMinMaxValues()).toBe(mmScore0)
    expect(table.getGlobalFacetedUniqueValues()).toBe(globU0)
    expect(table.getGlobalFacetedMinMaxValues()).toBe(globMM0)
    expect(isLazy(core, 'flatRows')).toBe(true)

    // Behavioral change: score accessorKey swapped -> invalidates score & global, keeps groupA
    table.setOptions((prev) => ({
      ...prev,
      columns: makeFacetCols({ scoreKey: 'altScore' }),
    }))
    expect(table.getColumn('score')!.getFacetedMinMaxValues()).toEqual([1, 100])
    expect(table.getGlobalFacetedMinMaxValues()).toEqual([1, 100])
    expect(table.getGlobalFacetedUniqueValues().has(20480)).toBe(false)
    expect(table.getColumn('groupA')!.getFacetedUniqueValues()).toBe(uGA0)
    table.setOptions((prev) => ({
      ...prev,
      columns: makeFacetCols({ scoreKey: 'score' }),
    }))
    expect(table.getColumn('score')!.getFacetedMinMaxValues()).toEqual([
      10, 20480,
    ])
    expect(table.getGlobalFacetedMinMaxValues()).toEqual([1, 20480])
    expect(table.getGlobalFacetedUniqueValues().has(20480)).toBe(true)

    // Filter 1 col -> fused 1-pass populates all unfiltered active cols accurately
    table.setColumnFilters([{ id: 'groupA', value: 'X' }])
    const uGB1 = table.getColumn('groupB')!.getFacetedUniqueValues()
    const uTag1 = table.getColumn('tag')!.getFacetedUniqueValues()
    const mmScore1 = table.getColumn('score')!.getFacetedMinMaxValues()
    const mmAlt1 = table.getColumn('altScore')!.getFacetedMinMaxValues()
    expect(table.getColumn('groupA')!.getFacetedUniqueValues()).toBe(uGA0)
    expect(uGB1.get('P')! + uGB1.get('Q')!).toBe(1024)
    expect(uTag1).toEqual(
      new Map([
        ['tag-0', 512],
        ['tag-2', 512],
      ]),
    )
    expect(mmScore1).toEqual([10, 20470])
    expect(mmAlt1).toEqual([1, 99])

    // Inline columns re-render WHILE FILTERED preserves exact refs
    table.setOptions((prev) => ({
      ...prev,
      columns: makeFacetCols({ headerSuffix: '-v3' }),
    }))
    expect(table.getColumn('groupB')!.getFacetedUniqueValues()).toBe(uGB1)
    expect(table.getColumn('score')!.getFacetedMinMaxValues()).toBe(mmScore1)

    // Changing enableGlobalFilter on tag invalidates global unique values
    const globWhileFiltered = table.getGlobalFacetedUniqueValues()
    expect(globWhileFiltered.has('tag-0')).toBe(true)
    table.setOptions((prev) => ({
      ...prev,
      columns: makeFacetCols({ enableGlobalOnTag: false }),
    }))
    expect(table.getGlobalFacetedUniqueValues().has('tag-0')).toBe(false)

    // Behavioral change while filtered: swapping filterFn ('equalsString' -> 'includesString')
    // invalidates both hasOwnFilter (groupA) and !hasOwnFilter (groupB, score) faceted models & facets
    table.setOptions((prev) => ({
      ...prev,
      columns: makeFacetCols({ filterFn: 'equalsString' }),
    }))
    table.setColumnFilters([
      { id: 'tag', value: 'tag' },
      { id: 'groupA', value: 'X' },
    ])
    expect(table.getColumn('groupA')!.getFacetedRowModel().rows.length).toBe(0)
    expect(table.getColumn('groupA')!.getFacetedUniqueValues().size).toBe(0)
    expect(table.getColumn('groupB')!.getFacetedRowModel().rows.length).toBe(0)
    expect(table.getColumn('groupB')!.getFacetedUniqueValues().size).toBe(0)
    expect(table.getColumn('score')!.getFacetedMinMaxValues()).toBeUndefined()

    table.setOptions((prev) => ({
      ...prev,
      columns: makeFacetCols({ filterFn: 'includesString' }),
    }))
    expect(table.getColumn('groupA')!.getFacetedRowModel().rows.length).toBe(
      2048,
    )
    expect(table.getColumn('groupA')!.getFacetedUniqueValues()).toEqual(
      new Map([
        ['X', 1024],
        ['Y', 1024],
      ]),
    )
    expect(table.getColumn('groupB')!.getFacetedRowModel().rows.length).toBe(
      1024,
    )
    const uGBAfterFilterFn = table
      .getColumn('groupB')!
      .getFacetedUniqueValues()
    expect(
      (uGBAfterFilterFn.get('P') ?? 0) + (uGBAfterFilterFn.get('Q') ?? 0),
    ).toBe(1024)
    expect(table.getColumn('score')!.getFacetedMinMaxValues()).toEqual([
      10, 20470,
    ])

    // Clear filters -> restores core facets with exact parity
    table.setColumnFilters([])
    expect(table.getColumn('groupB')!.getFacetedUniqueValues()).toEqual(uGB0)
    expect(table.getColumn('tag')!.getFacetedUniqueValues()).toEqual(uTag0)
    expect(table.getColumn('altScore')!.getFacetedMinMaxValues()).toEqual(
      mmAlt0,
    )

    // Live data swap -> fused 1-pass computes fresh values (never stale)
    const rows2kNext = rows2k.map((r) => ({ ...r, score: r.score + 1000 }))
    table.setOptions((prev) => ({ ...prev, data: rows2kNext }))
    expect(table.getColumn('score')!.getFacetedMinMaxValues()).toEqual([
      1010, 21480,
    ])
    expect(table.getColumn('groupA')!.getFacetedUniqueValues().get('X')).toBe(
      1024,
    )

    // 54c: Special values, prototype keys, NaN, -0/+0, null/undefined, Infinity/-Infinity, Symbol, insertion order
    const sym = Symbol('s')
    const specialRows = [
      { k: '__proto__', v: Number.NaN },
      { k: 'constructor', v: '42' as unknown as number },
      { k: 'toString', v: null as unknown as number },
      { k: 'hasOwnProperty', v: undefined as unknown as number },
      { k: 30 as unknown as string, v: sym as unknown as number },
      { k: '30', v: -0 },
      { k: Number.NaN as unknown as string, v: 0 },
      { k: Number.NaN as unknown as string, v: 15 },
      { k: '__proto__', v: 5 },
    ]
    const specTable = constructTable({
      features: facetFeatures,
      data: specialRows,
      columns: [
        { id: 'k', accessorKey: 'k' },
        { id: 'v', accessorKey: 'v' },
      ],
    })
    const specU = specTable.getColumn('k')!.getFacetedUniqueValues()
    expect([...specU.entries()]).toEqual([
      ['__proto__', 2],
      ['constructor', 1],
      ['toString', 1],
      ['hasOwnProperty', 1],
      [30, 1],
      ['30', 1],
      [Number.NaN, 2],
    ])
    expect(specTable.getColumn('v')!.getFacetedMinMaxValues()).toEqual([0, 42])

    const infTable = constructTable({
      features: facetFeatures,
      data: [{ v: Infinity }],
      columns: [{ id: 'v', accessorKey: 'v' }],
    })
    expect(infTable.getColumn('v')!.getFacetedMinMaxValues()).toEqual([
      Infinity,
      Infinity,
    ])
    const negInfTable = constructTable({
      features: facetFeatures,
      data: [{ v: -Infinity }],
      columns: [{ id: 'v', accessorKey: 'v' }],
    })
    expect(negInfTable.getColumn('v')!.getFacetedMinMaxValues()).toEqual([
      -Infinity,
      -Infinity,
    ])

    // 54d: High-cardinality spill (> 4096 unique keys) — exact counts & active-set eviction
    const hiData = Array.from({ length: 6000 }, (_, i) => ({
      hi: `U-${i % 5500}`,
      lo: i % 3 === 0 ? 'A' : 'B',
      num: i,
    }))
    const hiTable = constructTable({
      features: facetFeatures,
      data: hiData,
      columns: [
        { id: 'hi', accessorKey: 'hi' },
        { id: 'lo', accessorKey: 'lo', filterFn: 'equalsString' },
        { id: 'num', accessorKey: 'num' },
      ],
    })
    const hiU = hiTable.getColumn('hi')!.getFacetedUniqueValues()
    expect(hiU.size).toBe(5500)
    expect(hiU.get('U-0')).toBe(2)
    expect(hiU.get('U-499')).toBe(2)
    expect(hiU.get('U-500')).toBe(1)
    expect(hiTable.getColumn('lo')!.getFacetedUniqueValues()).toEqual(
      new Map([
        ['A', 2000],
        ['B', 4000],
      ]),
    )
    expect(hiTable.getColumn('num')!.getFacetedMinMaxValues()).toEqual([
      0, 5999,
    ])

    // 54d (fused > 4096 spill): single getter evaluation (ZERO double scan) + eviction from activeU
    interface SpillRow {
      lo: string
      grp: string
      grp2: string
      hi: string
    }
    let hiGetterCalls = 0
    const makeSpillRows = (prefix: string): Array<SpillRow> => {
      const rows = new Array<SpillRow>(5500)
      for (let i = 0; i < 5500; i++) {
        const obj = {
          lo: i < 500 ? 'A' : 'B',
          grp: i % 2 === 0 ? 'G0' : 'G1',
          grp2: i % 5 === 0 ? 'K0' : 'K1',
        } as SpillRow
        const hiVal = `${prefix}-${i}`
        Object.defineProperty(obj, 'hi', {
          enumerable: true,
          get() {
            hiGetterCalls++
            return hiVal
          },
        })
        rows[i] = obj
      }
      return rows
    }
    const spillTable = constructTable({
      features: facetFeatures,
      data: makeSpillRows('H'),
      columns: [
        { id: 'lo', accessorKey: 'lo', filterFn: 'equalsString' },
        { id: 'grp', accessorKey: 'grp' },
        { id: 'grp2', accessorKey: 'grp2' },
        { id: 'hi', accessorKey: 'hi' },
      ],
    })
    // First filter lo='A' (500 rows <= 4096) so hi enters activeU cleanly alongside grp & grp2
    spillTable.setColumnFilters([{ id: 'lo', value: 'A' }])
    expect(spillTable.getColumn('grp')!.getFacetedUniqueValues().size).toBe(2)
    expect(spillTable.getColumn('grp2')!.getFacetedUniqueValues().size).toBe(2)
    expect(spillTable.getColumn('hi')!.getFacetedUniqueValues().size).toBe(500)

    // Clear filters -> 5,500 rows with 5,500 unique hi values -> fused pass spills hi > 4096
    spillTable.setColumnFilters([])
    hiGetterCalls = 0
    expect(spillTable.getColumn('grp')!.getFacetedUniqueValues()).toEqual(
      new Map([
        ['G0', 2750],
        ['G1', 2750],
      ]),
    )
    const spillHiU = spillTable.getColumn('hi')!.getFacetedUniqueValues()
    expect(spillHiU.size).toBe(5500)
    expect(spillHiU.get('H-0')).toBe(1)
    expect(spillHiU.get('H-512')).toBe(1)
    expect(spillHiU.get('H-4096')).toBe(1)
    expect(spillHiU.get('H-5499')).toBe(1)
    expect(hiGetterCalls).toBe(5500)
    // Consume grp2 so grp & grp2 stay active together on the next swap
    expect(spillTable.getColumn('grp2')!.getFacetedUniqueValues()).toEqual(
      new Map([
        ['K0', 1100],
        ['K1', 4400],
      ]),
    )

    // Next data swap: calling ONLY grp invokes hi's getter 0 times (evicted from activeU)
    spillTable.setOptions((prev) => ({ ...prev, data: makeSpillRows('H2') }))
    hiGetterCalls = 0
    expect(spillTable.getColumn('grp')!.getFacetedUniqueValues()).toEqual(
      new Map([
        ['G0', 2750],
        ['G1', 2750],
      ]),
    )
    expect(hiGetterCalls).toBe(0)

    // 54e: _valuesCache & row.getValue overrides respected inside fused pass, on Clear Filters, & custom facetedRowModel bypass
    const ovData = makeAuditRows(1500)
    const ovTable = constructTable({
      features: facetFeatures,
      data: ovData,
      columns: [
        { id: 'groupA', accessorKey: 'groupA', filterFn: 'equalsString' },
        { id: 'groupB', accessorKey: 'groupB', filterFn: 'equalsString' },
        { id: 'score', accessorKey: 'score' },
      ],
    })
    // Register active facets first
    ovTable.getColumn('groupB')!.getFacetedUniqueValues()
    ovTable.getColumn('score')!.getFacetedMinMaxValues()
    // Override _valuesCache on row 0 and getValue on row 2, then filter groupA='X' to trigger fused pass
    const ovCore = ovTable.getCoreRowModel()
    ovCore.rows[0]!._valuesCache.groupB = 'CACHED_B'
    ovCore.rows[2]!.getValue = (<TValue>(colId: string) =>
      (colId === 'score'
        ? 999_999
        : ovCore.rows[2]!.original[colId as keyof AuditRow]) as TValue)
    ovTable.setColumnFilters([{ id: 'groupA', value: 'X' }])
    expect(
      ovTable.getColumn('groupB')!.getFacetedUniqueValues().get('CACHED_B'),
    ).toBe(1)
    expect(ovTable.getColumn('score')!.getFacetedMinMaxValues()?.[1]).toBe(
      999_999,
    )
    // Clear Filters back to ovCore.rows MUST still observe row overrides (never stale core cache)
    ovTable.setColumnFilters([])
    expect(
      ovTable.getColumn('groupB')!.getFacetedUniqueValues().get('CACHED_B'),
    ).toBe(1)
    expect(ovTable.getColumn('score')!.getFacetedMinMaxValues()?.[1]).toBe(
      999_999,
    )

    // Overridden row filtered OUT while groupA='X' is active MUST still be seen on Clear Filters
    const ovTableHidden = constructTable({
      features: facetFeatures,
      data: makeAuditRows(2500),
      columns: [
        { id: 'groupA', accessorKey: 'groupA', filterFn: 'equalsString' },
        { id: 'groupB', accessorKey: 'groupB', filterFn: 'equalsString' },
        { id: 'score', accessorKey: 'score' },
      ],
    })
    // Cache clean core facets on ovHiddenCore.rows first
    ovTableHidden.getColumn('groupB')!.getFacetedUniqueValues()
    ovTableHidden.getColumn('score')!.getFacetedMinMaxValues()
    const ovHiddenCore = ovTableHidden.getCoreRowModel()
    // Filter groupA='X' (1,250 rows >= 1024); rows[1] and rows[3] have groupA==='Y' (filtered OUT)
    ovTableHidden.setColumnFilters([{ id: 'groupA', value: 'X' }])
    ovHiddenCore.rows[1]!._valuesCache.groupB = 'CACHED_B_HIDDEN'
    ovHiddenCore.rows[3]!.getValue = (<TValue>(colId: string) =>
      (colId === 'score'
        ? 1_234_567
        : ovHiddenCore.rows[3]!.original[colId as keyof AuditRow]) as TValue)
    expect(
      ovTableHidden
        .getColumn('groupB')!
        .getFacetedUniqueValues()
        .has('CACHED_B_HIDDEN'),
    ).toBe(false)
    expect(
      ovTableHidden.getColumn('score')!.getFacetedMinMaxValues()?.[1],
    ).toBe(24990)
    // Clear Filters returns to ovHiddenCore.rows -> MUST see row 1 & row 3 overrides
    ovTableHidden.setColumnFilters([])
    expect(
      ovTableHidden
        .getColumn('groupB')!
        .getFacetedUniqueValues()
        .get('CACHED_B_HIDDEN'),
    ).toBe(1)
    expect(
      ovTableHidden.getColumn('score')!.getFacetedMinMaxValues()?.[1],
    ).toBe(1_234_567)

    // Custom facetedRowModel factory must not cross-fuse columns with different custom row sets
    const customFacetFeatures = testFeatures({
      columnFacetingFeature,
      columnFilteringFeature,
      filterFns,
      filteredRowModel: createFilteredRowModel(),
      facetedRowModel: (t, colId) => () => {
        const base = t.getCoreRowModel()
        const slice =
          colId === 'groupA' ? base.rows.slice(0, 1100) : base.rows.slice(0, 1200)
        return { rows: slice, flatRows: slice, rowsById: base.rowsById }
      },
      facetedUniqueValues: createFacetedUniqueValues(),
      facetedMinMaxValues: createFacetedMinMaxValues(),
    })
    const customFTable = constructTable({
      features: customFacetFeatures,
      data: makeAuditRows(1500),
      columns: [
        { id: 'groupA', accessorKey: 'groupA' },
        { id: 'groupB', accessorKey: 'groupB' },
      ],
    })
    const cfA = customFTable.getColumn('groupA')!.getFacetedUniqueValues()
    const cfB = customFTable.getColumn('groupB')!.getFacetedUniqueValues()
    expect((cfA.get('X') ?? 0) + (cfA.get('Y') ?? 0)).toBe(1100)
    expect((cfB.get('P') ?? 0) + (cfB.get('Q') ?? 0)).toBe(1200)
  })

  it('55. column-faceting red-team regressions: cache scoping/versioning, custom/row-level getUniqueValues & duplicate IDs, fused-pass safety/eviction/special values, and facetedRowModel invalidation', () => {
    const facetFeatures = testFeatures({
      columnFacetingFeature,
      columnFilteringFeature,
      globalFilteringFeature,
      filterFns,
      filteredRowModel: createFilteredRowModel(),
      facetedRowModel: createFacetedRowModel(),
      facetedUniqueValues: createFacetedUniqueValues(),
      facetedMinMaxValues: createFacetedMinMaxValues(),
    })

    // 55a (Blocking Issue #1):
    // 1) Stable accessorFn + columnsVersion bump + filter + Clear Filters MUST NOT return stale cache
    let mult = 1
    const getScaled = (r: { v: number; g: string }) => r.v * mult
    const scaledTable = constructTable({
      features: facetFeatures,
      data: [
        { v: 10, g: 'A' },
        { v: 20, g: 'B' },
      ],
      columns: [
        { id: 'scaled', accessorFn: getScaled },
        { id: 'g', accessorKey: 'g', filterFn: 'equalsString' },
      ],
    })
    expect(scaledTable.getColumn('scaled')!.getFacetedMinMaxValues()).toEqual([
      10, 20,
    ])
    expect(scaledTable.getColumn('scaled')!.getFacetedUniqueValues()).toEqual(
      new Map([
        [10, 1],
        [20, 1],
      ]),
    )
    mult = 10
    scaledTable.setOptions((prev) => ({ ...prev, columns: [...prev.columns] }))
    scaledTable.setColumnFilters([{ id: 'g', value: 'A' }])
    expect(scaledTable.getColumn('scaled')!.getFacetedMinMaxValues()).toEqual([
      100, 100,
    ])
    expect(scaledTable.getColumn('scaled')!.getFacetedUniqueValues()).toEqual(
      new Map([[100, 1]]),
    )
    scaledTable.setColumnFilters([])
    expect(scaledTable.getColumn('scaled')!.getFacetedMinMaxValues()).toEqual([
      100, 200,
    ])
    expect(scaledTable.getColumn('scaled')!.getFacetedUniqueValues()).toEqual(
      new Map([
        [100, 1],
        [200, 1],
      ]),
    )

    // 2) Stable getUniqueValues + columnsVersion bump + filter + Clear Filters MUST NOT return stale cache
    let tagVer = 1
    const getTags = () => ['t' + tagVer]
    const tagsVerTable = constructTable({
      features: facetFeatures,
      data: [
        { a: 1, g: 'A' },
        { a: 2, g: 'B' },
      ],
      columns: [
        { id: 'tags', accessorKey: 'a', getUniqueValues: getTags },
        { id: 'g', accessorKey: 'g', filterFn: 'equalsString' },
      ],
    })
    expect(tagsVerTable.getColumn('tags')!.getFacetedUniqueValues()).toEqual(
      new Map([['t1', 2]]),
    )
    tagVer = 2
    tagsVerTable.setOptions((prev) => ({ ...prev, columns: [...prev.columns] }))
    tagsVerTable.setColumnFilters([{ id: 'g', value: 'A' }])
    expect(tagsVerTable.getColumn('tags')!.getFacetedUniqueValues()).toEqual(
      new Map([['t2', 1]]),
    )
    tagsVerTable.setColumnFilters([])
    expect(tagsVerTable.getColumn('tags')!.getFacetedUniqueValues()).toEqual(
      new Map([['t2', 2]]),
    )

    // 3) Cross-table shared flatRows collision: Table 1's cached facet MUST NOT leak into Table 2
    const sharedCoreTable1 = constructTable({
      features: facetFeatures,
      data: [
        { a: 10, b: 99 },
        { a: 20, b: 88 },
      ],
      columns: [{ id: 'x', accessorKey: 'a' }],
    })
    const sharedModel = sharedCoreTable1.getCoreRowModel()
    expect(sharedCoreTable1.getColumn('x')!.getFacetedMinMaxValues()).toEqual([
      10, 20,
    ])
    expect(sharedCoreTable1.getColumn('x')!.getFacetedUniqueValues()).toEqual(
      new Map([
        [10, 1],
        [20, 1],
      ]),
    )
    // Switch Table 1's column 'x' to accessorKey 'b' so sharedModel rows resolve row.getValue('x') -> 99, 88
    sharedCoreTable1.setOptions((prev) => ({
      ...prev,
      columns: [{ id: 'x', accessorKey: 'b' }],
    }))
    const sharedModel2 = {
      rows: sharedModel.rows,
      flatRows: sharedModel.rows,
      rowsById: sharedModel.rowsById,
    }
    const sharedCoreFeatures2 = testFeatures({
      columnFacetingFeature,
      columnFilteringFeature,
      filterFns,
      coreRowModel: (() => () => sharedModel2) as never,
      filteredRowModel: createFilteredRowModel(),
      facetedRowModel: createFacetedRowModel(),
      facetedUniqueValues: createFacetedUniqueValues(),
      facetedMinMaxValues: createFacetedMinMaxValues(),
    })
    const sharedCoreTable2 = constructTable({
      features: sharedCoreFeatures2,
      data: [
        { a: 10, b: 99 },
        { a: 20, b: 88 },
      ],
      columns: [{ id: 'x', accessorKey: 'a' }],
    })
    expect(sharedCoreTable2.getCoreRowModel().flatRows).toBe(sharedModel.rows)
    expect(sharedCoreTable2.getColumn('x')!.getFacetedMinMaxValues()).toEqual([
      88, 99,
    ])
    expect(sharedCoreTable2.getColumn('x')!.getFacetedUniqueValues()).toEqual(
      new Map([
        [99, 1],
        [88, 1],
      ]),
    )

    // 55b (Blocking Issue #2):
    // 1) Custom coreRowModel (protoGetValue === undefined) with row.getUniqueValues on display & accessor cols
    const synthCore =
      () => (t: { options: { data: ReadonlyArray<unknown> } }) => {
        let cached:
          | {
              rows: Array<Record<string, unknown>>
              flatRows: Array<Record<string, unknown>>
              rowsById: Record<string, Record<string, unknown>>
            }
          | undefined
        return () => {
          if (cached) return cached
          const rows = t.options.data.map((original, i) => ({
            id: String(i),
            index: i,
            depth: 0,
            original,
            subRows: [],
            table: t,
            getValue: () => ['a', 'b'],
            getUniqueValues: () => ['a', 'b'],
          }))
          return (cached = {
            rows,
            flatRows: rows,
            rowsById: Object.fromEntries(rows.map((r) => [r.id, r])),
          })
        }
      }
    const synthFeatures = testFeatures({
      columnFacetingFeature,
      columnFilteringFeature,
      filterFns,
      coreRowModel: synthCore() as never,
      filteredRowModel: createFilteredRowModel(),
      facetedRowModel: createFacetedRowModel(),
      facetedUniqueValues: createFacetedUniqueValues(),
      facetedMinMaxValues: createFacetedMinMaxValues(),
    })
    const synthTable = constructTable({
      features: synthFeatures,
      data: [
        { tags: ['a', 'b'] },
        { tags: ['a', 'b'] },
        { tags: ['a', 'b'] },
      ],
      columns: [{ id: 'tags' }, { id: 'tags2', accessorKey: 'tags' }],
    })
    expect(synthTable.getColumn('tags')!.getFacetedUniqueValues()).toEqual(
      new Map([
        ['a', 3],
        ['b', 3],
      ]),
    )
    expect(synthTable.getColumn('tags2')!.getFacetedUniqueValues()).toEqual(
      new Map([
        ['a', 3],
        ['b', 3],
      ]),
    )

    // 2) Stock row with own _uniqueValuesCache & overridden row.getUniqueValues:
    //    single-col (computeSinglePlainUnique), fused pass (>= 1024 rows), and Clear Filters
    const uvSingleTable = constructTable({
      features: facetFeatures,
      data: makeAuditRows(4),
      columns: [{ id: 'groupB', accessorKey: 'groupB' }],
    })
    const uvSingleCore = uvSingleTable.getCoreRowModel()
    uvSingleCore.rows[0]!._uniqueValuesCache.groupB = ['U_CACHE_1', 'U_CACHE_2']
    const origSingleGetUnique = uvSingleCore.rows[1]!.getUniqueValues
    uvSingleCore.rows[1]!.getUniqueValues = (<TValue>(colId: string) =>
      (colId === 'groupB'
        ? ['U_FN_1', 'U_FN_2']
        : origSingleGetUnique.call(
            uvSingleCore.rows[1]!,
            colId,
          )) as Array<TValue>)
    expect(uvSingleTable.getColumn('groupB')!.getFacetedUniqueValues()).toEqual(
      new Map([
        ['U_CACHE_1', 1],
        ['U_CACHE_2', 1],
        ['U_FN_1', 1],
        ['U_FN_2', 1],
        ['Q', 1],
        ['P', 1],
      ]),
    )

    const uvFusedTable = constructTable({
      features: facetFeatures,
      data: makeAuditRows(2500),
      columns: [
        { id: 'groupA', accessorKey: 'groupA', filterFn: 'equalsString' },
        { id: 'groupB', accessorKey: 'groupB' },
        { id: 'tag', accessorKey: 'tag' },
        { id: 'score', accessorKey: 'score' },
      ],
    })
    // Register active facets & warm core cache first
    uvFusedTable.getColumn('groupB')!.getFacetedUniqueValues()
    uvFusedTable.getColumn('tag')!.getFacetedUniqueValues()
    uvFusedTable.getColumn('score')!.getFacetedMinMaxValues()
    const uvFusedCore = uvFusedTable.getCoreRowModel()
    uvFusedCore.rows[0]!._uniqueValuesCache.groupB = [
      'FUSED_UC_0A',
      'FUSED_UC_0B',
    ]
    const origFusedGetUnique2 = uvFusedCore.rows[2]!.getUniqueValues
    uvFusedCore.rows[2]!.getUniqueValues = (<TValue>(colId: string) =>
      (colId === 'groupB'
        ? ['FUSED_UF_2A', 'FUSED_UF_2B']
        : origFusedGetUnique2.call(
            uvFusedCore.rows[2]!,
            colId,
          )) as Array<TValue>)
    // Filtered-out rows (groupA === 'Y') also get _uniqueValuesCache & getUniqueValues overrides
    uvFusedCore.rows[1]!._uniqueValuesCache.groupB = ['HIDDEN_UC_1']
    const origFusedGetUnique3 = uvFusedCore.rows[3]!.getUniqueValues
    uvFusedCore.rows[3]!.getUniqueValues = (<TValue>(colId: string) =>
      (colId === 'groupB'
        ? ['HIDDEN_UF_3']
        : origFusedGetUnique3.call(
            uvFusedCore.rows[3]!,
            colId,
          )) as Array<TValue>)

    // Filter groupA='X' -> 1,250 rows (>= 1024) triggers tryFusedFacetPass across groupB, tag, score
    uvFusedTable.setColumnFilters([{ id: 'groupA', value: 'X' }])
    expect(uvFusedTable.getColumn('tag')!.getFacetedUniqueValues().size).toBe(2)
    const uvFusedFilteredB = uvFusedTable
      .getColumn('groupB')!
      .getFacetedUniqueValues()
    expect(uvFusedFilteredB.get('FUSED_UC_0A')).toBe(1)
    expect(uvFusedFilteredB.get('FUSED_UC_0B')).toBe(1)
    expect(uvFusedFilteredB.get('FUSED_UF_2A')).toBe(1)
    expect(uvFusedFilteredB.get('FUSED_UF_2B')).toBe(1)
    expect(uvFusedFilteredB.has('HIDDEN_UC_1')).toBe(false)
    expect(uvFusedFilteredB.has('HIDDEN_UF_3')).toBe(false)

    // Clear Filters -> 2,500 rows (>= 1024) MUST observe BOTH visible & previously filtered-out overrides
    uvFusedTable.setColumnFilters([])
    expect(uvFusedTable.getColumn('tag')!.getFacetedUniqueValues().size).toBe(4)
    const uvFusedClearedB = uvFusedTable
      .getColumn('groupB')!
      .getFacetedUniqueValues()
    expect(uvFusedClearedB.get('FUSED_UC_0A')).toBe(1)
    expect(uvFusedClearedB.get('FUSED_UC_0B')).toBe(1)
    expect(uvFusedClearedB.get('FUSED_UF_2A')).toBe(1)
    expect(uvFusedClearedB.get('FUSED_UF_2B')).toBe(1)
    expect(uvFusedClearedB.get('HIDDEN_UC_1')).toBe(1)
    expect(uvFusedClearedB.get('HIDDEN_UF_3')).toBe(1)

    // 3) Duplicate column IDs in getGlobalFacetedUniqueValues MUST match row.getUniqueValues('dup')
    const dupTable = constructTable({
      features: facetFeatures,
      data: [
        { a: 'A1', b: 'B_RAW_1' },
        { a: 'A2', b: 'B_RAW_2' },
      ],
      columns: [
        { id: 'dup', accessorKey: 'a' },
        { id: 'dup', accessorKey: 'b', getUniqueValues: () => ['B1', 'B2'] },
      ],
    })
    const globDup = dupTable.getGlobalFacetedUniqueValues()
    expect(globDup.has('A1')).toBe(false)
    expect(globDup.has('A2')).toBe(false)
    expect(globDup.has('B_RAW_1')).toBe(false)
    expect(globDup.has('B_RAW_2')).toBe(false)
    expect(globDup).toEqual(
      new Map([
        ['B1', 4],
        ['B2', 4],
      ]),
    )

    // 55c (Blocking Issue #3):
    // 1) Removed column produces ZERO console.warn spam in development mode during fused pass
    const warnTable = constructTable({
      features: facetFeatures,
      data: makeAuditRows(4400),
      columns: [
        { id: 'groupA', accessorKey: 'groupA', filterFn: 'equalsString' },
        { id: 'groupB', accessorKey: 'groupB' },
        { id: 'tag', accessorKey: 'tag', filterFn: 'equalsString' },
      ],
    })
    warnTable.getColumn('groupA')!.getFacetedUniqueValues()
    warnTable.getColumn('groupB')!.getFacetedUniqueValues()
    warnTable.getColumn('tag')!.getFacetedUniqueValues()
    warnTable.setOptions((prev) => ({
      ...prev,
      columns: [
        { id: 'groupA', accessorKey: 'groupA', filterFn: 'equalsString' },
        { id: 'tag', accessorKey: 'tag', filterFn: 'equalsString' },
      ],
    }))
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      vi.stubEnv('NODE_ENV', 'development')
      warnTable.setOptions((prev) => ({ ...prev, data: makeAuditRows(4400) }))
      expect(warnTable.getColumn('groupA')!.getFacetedUniqueValues()).toEqual(
        new Map([
          ['X', 2200],
          ['Y', 2200],
        ]),
      )
      warnTable.setColumnFilters([{ id: 'tag', value: 'tag-0' }])
      expect(warnTable.getColumn('groupA')!.getFacetedUniqueValues()).toEqual(
        new Map([['X', 1100]]),
      )
      expect(warnSpy).toHaveBeenCalledTimes(0)
    } finally {
      vi.unstubAllEnvs()
      warnSpy.mockRestore()
    }

    // 2) Per-column column.getFacetedRowModel override MUST NOT be cross-fused across forbidden rows
    let tailBGetterCalls = 0
    interface OverrideFacetModelRow {
      a: string
      b: string
    }
    const makeOverrideFacetModelRows = (
      count: number,
    ): Array<OverrideFacetModelRow> => {
      const rows = new Array<OverrideFacetModelRow>(count)
      for (let i = 0; i < count; i++) {
        const obj = { a: i % 2 === 0 ? 'X' : 'Y' } as OverrideFacetModelRow
        const bVal = i % 3 === 0 ? 'P' : 'Q'
        const idx = i
        Object.defineProperty(obj, 'b', {
          enumerable: true,
          get() {
            if (idx >= 100) tailBGetterCalls++
            return bVal
          },
        })
        rows[i] = obj
      }
      return rows
    }
    const perColCols: Array<
      ColumnDef<typeof facetFeatures, OverrideFacetModelRow, unknown>
    > = [
      { id: 'a', accessorKey: 'a' },
      { id: 'b', accessorKey: 'b' },
    ]
    const perColTable = constructTable({
      features: facetFeatures,
      data: makeOverrideFacetModelRows(1500),
      columns: perColCols,
    })
    const colBOverride = perColTable.getColumn('b')!
    colBOverride.getFacetedRowModel = () => {
      const base = perColTable.getCoreRowModel()
      const slice = base.rows.slice(0, 100)
      return { rows: slice, flatRows: slice, rowsById: base.rowsById }
    }
    const perColB0 = colBOverride.getFacetedUniqueValues()
    expect((perColB0.get('P') ?? 0) + (perColB0.get('Q') ?? 0)).toBe(100)
    const perColA0 = perColTable.getColumn('a')!.getFacetedUniqueValues()
    expect((perColA0.get('X') ?? 0) + (perColA0.get('Y') ?? 0)).toBe(1500)
    expect(tailBGetterCalls).toBe(0)

    // Data swap keeps perColCols ref & colBOverride.getFacetedRowModel; reading colA first MUST NOT touch rows >= 100 of b
    perColTable.setOptions((prev) => ({
      ...prev,
      data: makeOverrideFacetModelRows(1500),
    }))
    const perColA1 = perColTable.getColumn('a')!.getFacetedUniqueValues()
    expect((perColA1.get('X') ?? 0) + (perColA1.get('Y') ?? 0)).toBe(1500)
    const perColB1 = colBOverride.getFacetedUniqueValues()
    expect((perColB1.get('P') ?? 0) + (perColB1.get('Q') ?? 0)).toBe(100)
    expect(tailBGetterCalls).toBe(0)

    // 3) Unmounted column eviction: unconsumed prefetched column is evicted before next filter/data swap
    let colBGetterCalls = 0
    interface EvictRow {
      f1: string
      f2: string
      colA: string
      colB: string
    }
    const makeEvictRows = (count: number): Array<EvictRow> => {
      const rows = new Array<EvictRow>(count)
      for (let i = 0; i < count; i++) {
        const obj = {
          f1: i < count / 2 ? 'F1_A' : 'F1_B',
          f2: i % 2 === 0 ? 'F2_A' : 'F2_B',
          colA: i % 4 < 2 ? 'A0' : 'A1',
        } as EvictRow
        const bVal = i % 3 === 0 ? 'B0' : 'B1'
        Object.defineProperty(obj, 'colB', {
          enumerable: true,
          get() {
            colBGetterCalls++
            return bVal
          },
        })
        rows[i] = obj
      }
      return rows
    }
    const evictTable = constructTable({
      features: facetFeatures,
      data: makeEvictRows(3000),
      columns: [
        { id: 'f1', accessorKey: 'f1', filterFn: 'equalsString' },
        { id: 'f2', accessorKey: 'f2', filterFn: 'equalsString' },
        { id: 'colA', accessorKey: 'colA' },
        { id: 'colB', accessorKey: 'colB' },
      ],
    })
    // Register both colA and colB on mount
    expect(evictTable.getColumn('colA')!.getFacetedUniqueValues().size).toBe(2)
    expect(evictTable.getColumn('colB')!.getFacetedUniqueValues().size).toBe(2)
    // Filter #1 (1,500 rows >= 1024): read ONLY colA (speculatively prefetches colB once, colB left unconsumed)
    evictTable.setColumnFilters([{ id: 'f1', value: 'F1_A' }])
    colBGetterCalls = 0
    expect(evictTable.getColumn('colA')!.getFacetedUniqueValues()).toEqual(
      new Map([
        ['A0', 750],
        ['A1', 750],
      ]),
    )
    // Filter #2 (1,500 rows >= 1024): read ONLY colA -> colB was evicted, getter called 0 times
    evictTable.setColumnFilters([{ id: 'f2', value: 'F2_A' }])
    colBGetterCalls = 0
    expect(evictTable.getColumn('colA')!.getFacetedUniqueValues()).toEqual(
      new Map([
        ['A0', 750],
        ['A1', 750],
      ]),
    )
    expect(colBGetterCalls).toBe(0)
    // Data swap: read ONLY colA -> colB getter STILL called 0 times
    evictTable.setOptions((prev) => ({ ...prev, data: makeEvictRows(3000) }))
    colBGetterCalls = 0
    expect(evictTable.getColumn('colA')!.getFacetedUniqueValues()).toEqual(
      new Map([
        ['A0', 750],
        ['A1', 750],
      ]),
    )
    expect(colBGetterCalls).toBe(0)
    // Re-reading colB explicitly still produces exact counts under active filter f2='F2_A'
    expect(evictTable.getColumn('colB')!.getFacetedUniqueValues()).toEqual(
      new Map([
        ['B0', 500],
        ['B1', 1000],
      ]),
    )

    // 4) Special values INSIDE tryFusedFacetPass (>= 1024 rows) triggered via data swap
    const symFused = Symbol('s')
    interface FusedSpecialRow {
      uCol: unknown
      mCol: unknown
      mColFin: unknown
      nanCol: unknown
    }
    const makeFusedSpecialRows = (): Array<FusedSpecialRow> => {
      const prefix: Array<FusedSpecialRow> = [
        {
          uCol: '__proto__',
          mCol: Number.NaN,
          mColFin: Number.NaN,
          nanCol: Number.NaN,
        },
        {
          uCol: 'constructor',
          mCol: undefined,
          mColFin: undefined,
          nanCol: undefined,
        },
        { uCol: 'toString', mCol: null, mColFin: null, nanCol: Number.NaN },
        {
          uCol: 'hasOwnProperty',
          mCol: '42',
          mColFin: '42',
          nanCol: undefined,
        },
        { uCol: 30, mCol: symFused, mColFin: symFused, nanCol: Number.NaN },
        { uCol: '30', mCol: -0, mColFin: -0, nanCol: undefined },
        { uCol: Number.NaN, mCol: Infinity, mColFin: 5, nanCol: Number.NaN },
        { uCol: Number.NaN, mCol: -Infinity, mColFin: 15, nanCol: undefined },
        { uCol: -0, mCol: 10, mColFin: 10, nanCol: Number.NaN },
        { uCol: +0, mCol: 10, mColFin: 10, nanCol: undefined },
        { uCol: symFused, mCol: 10, mColFin: 10, nanCol: Number.NaN },
        { uCol: null, mCol: 10, mColFin: 10, nanCol: undefined },
        { uCol: undefined, mCol: 10, mColFin: 10, nanCol: Number.NaN },
        { uCol: '__proto__', mCol: 10, mColFin: 10, nanCol: undefined },
        { uCol: symFused, mCol: 10, mColFin: 10, nanCol: Number.NaN },
        { uCol: null, mCol: 10, mColFin: 10, nanCol: undefined },
      ]
      const rows = new Array<FusedSpecialRow>(1100)
      for (let i = 0; i < prefix.length; i++) rows[i] = prefix[i]!
      for (let i = prefix.length; i < 1100; i++) {
        rows[i] = {
          uCol: 'tail',
          mCol: 10,
          mColFin: 10,
          nanCol: i % 2 === 0 ? Number.NaN : undefined,
        }
      }
      return rows
    }
    const fusedSpecTable = constructTable({
      features: facetFeatures,
      data: makeFusedSpecialRows(),
      columns: [
        { id: 'uCol', accessorKey: 'uCol' },
        { id: 'mCol', accessorKey: 'mCol' },
        { id: 'mColFin', accessorKey: 'mColFin' },
        { id: 'nanCol', accessorKey: 'nanCol' },
      ],
    })
    // Register all 4 active facets
    fusedSpecTable.getColumn('uCol')!.getFacetedUniqueValues()
    fusedSpecTable.getColumn('mCol')!.getFacetedMinMaxValues()
    fusedSpecTable.getColumn('mColFin')!.getFacetedMinMaxValues()
    fusedSpecTable.getColumn('nanCol')!.getFacetedMinMaxValues()
    // Swap data to trigger tryFusedFacetPass over all 4 columns in one pass
    fusedSpecTable.setOptions((prev) => ({
      ...prev,
      data: makeFusedSpecialRows(),
    }))
    const fusedSpecU = fusedSpecTable
      .getColumn('uCol')!
      .getFacetedUniqueValues()
    expect([...fusedSpecU.entries()]).toEqual([
      ['__proto__', 2],
      ['constructor', 1],
      ['toString', 1],
      ['hasOwnProperty', 1],
      [30, 1],
      ['30', 1],
      [Number.NaN, 2],
      [0, 2],
      [symFused, 2],
      [null, 2],
      [undefined, 1],
      ['tail', 1084],
    ])
    expect(Object.is([...fusedSpecU.keys()][7], 0)).toBe(true)
    expect(fusedSpecTable.getColumn('mCol')!.getFacetedMinMaxValues()).toEqual([
      -Infinity,
      Infinity,
    ])
    expect(
      fusedSpecTable.getColumn('mColFin')!.getFacetedMinMaxValues(),
    ).toEqual([0, 42])
    expect(
      fusedSpecTable.getColumn('nanCol')!.getFacetedMinMaxValues(),
    ).toBeUndefined()

    // 55d (Blocking Issue #4):
    // 1) Custom filteredRowModel whose returned RowModel changes via external state while columnFilters stay identical
    let keepEven = true
    const customFilteredFeatures = testFeatures({
      columnFacetingFeature,
      columnFilteringFeature,
      filterFns,
      filteredRowModel: (t: {
        getCoreRowModel: () => RowModel<typeof facetFeatures, AuditRow>
      }) => {
        let cachedBase: RowModel<typeof facetFeatures, AuditRow> | undefined
        let evenModel: RowModel<typeof facetFeatures, AuditRow> | undefined
        let oddModel: RowModel<typeof facetFeatures, AuditRow> | undefined
        return () => {
          const base = t.getCoreRowModel()
          if (base !== cachedBase) {
            cachedBase = base
            const evenRows = base.rows.filter((_, idx) => idx % 2 === 0)
            const oddRows = base.rows.filter((_, idx) => idx % 2 === 1)
            evenModel = {
              rows: evenRows,
              flatRows: evenRows,
              rowsById: base.rowsById,
            }
            oddModel = {
              rows: oddRows,
              flatRows: oddRows,
              rowsById: base.rowsById,
            }
          }
          return keepEven ? evenModel! : oddModel!
        }
      },
      facetedRowModel: createFacetedRowModel(),
      facetedUniqueValues: createFacetedUniqueValues(),
      facetedMinMaxValues: createFacetedMinMaxValues(),
    })
    const extFilterTable = constructTable({
      features: customFilteredFeatures,
      data: makeAuditRows(6),
      columns: [
        { id: 'groupA', accessorKey: 'groupA', filterFn: 'equalsString' },
        { id: 'groupB', accessorKey: 'groupB' },
      ],
    })
    extFilterTable.setColumnFilters([{ id: 'groupA', value: 'X' }])
    const extFM1 = extFilterTable.getColumn('groupB')!.getFacetedRowModel()
    expect(extFM1.rows.map((r) => r.index)).toEqual([0, 2, 4])
    expect(extFilterTable.getColumn('groupB')!.getFacetedUniqueValues()).toEqual(
      new Map([
        ['P', 1],
        ['Q', 2],
      ]),
    )
    keepEven = false
    const extFM2 = extFilterTable.getColumn('groupB')!.getFacetedRowModel()
    expect(extFM2).not.toBe(extFM1)
    expect(extFM2.rows.map((r) => r.index)).toEqual([1, 3, 5])
    expect(extFilterTable.getColumn('groupB')!.getFacetedUniqueValues()).toEqual(
      new Map([
        ['Q', 2],
        ['P', 1],
      ]),
    )

    // Repro 2 (extFilterTable): false -> true -> false own-filter toggle while keepEven flips
    extFilterTable.setColumnFilters([
      { id: 'groupA', value: 'X' },
      { id: 'groupB', value: 'P' },
    ])
    extFilterTable.getColumn('groupB')!.getFacetedRowModel()
    keepEven = true
    extFilterTable.setColumnFilters([{ id: 'groupA', value: 'X' }])
    expect(
      extFilterTable
        .getColumn('groupB')!
        .getFacetedRowModel()
        .rows.map((r) => r.index),
    ).toEqual([0, 2, 4])
    expect(
      extFilterTable
        .getColumn('groupB')!
        .getFacetedRowModel()
        .rows.map((r) => r.index),
    ).toEqual([0, 2, 4])

    // Repro 1: custom filteredRowModel starting with own filter via initialState
    keepEven = true
    const initOwnExtTable = constructTable({
      features: customFilteredFeatures,
      data: makeAuditRows(6),
      initialState: {
        columnFilters: [
          { id: 'groupA', value: 'X' },
          { id: 'groupB', value: 'P' },
        ],
      },
      columns: [
        { id: 'groupA', accessorKey: 'groupA', filterFn: 'equalsString' },
        { id: 'groupB', accessorKey: 'groupB' },
      ],
    })
    const initOwnColB = initOwnExtTable.getColumn('groupB')!
    expect(initOwnColB.getFacetedRowModel().rows.map((r) => r.index)).toEqual([
      0, 1, 2, 3, 4, 5,
    ])
    initOwnExtTable.setColumnFilters([{ id: 'groupA', value: 'X' }])
    expect(initOwnColB.getFacetedRowModel().rows.map((r) => r.index)).toEqual([
      0, 2, 4,
    ])
    expect(initOwnColB.getFacetedRowModel().rows.map((r) => r.index)).toEqual([
      0, 2, 4,
    ])

    // 2) Stateful filterFn re-triggered via new controlled columnFilters array reference (same values)
    let threshold = 30
    const statefulFilterTable = constructTable({
      features: facetFeatures,
      data: makeAuditRows(6),
      state: {
        columnFilters: [{ id: 'score', value: true }],
      },
      columns: [
        { id: 'groupA', accessorKey: 'groupA' },
        {
          id: 'score',
          accessorKey: 'score',
          filterFn: (row, columnId) => Number(row.getValue(columnId)) >= threshold,
        },
      ],
    })
    expect(
      statefulFilterTable
        .getFilteredRowModel()
        .rows.map((r) => r.original.score),
    ).toEqual([30, 40, 50, 60])
    expect(
      statefulFilterTable
        .getColumn('groupA')!
        .getFacetedRowModel()
        .rows.map((r) => r.original.score),
    ).toEqual([30, 40, 50, 60])
    expect(
      statefulFilterTable.getColumn('groupA')!.getFacetedUniqueValues(),
    ).toEqual(
      new Map([
        ['X', 2],
        ['Y', 2],
      ]),
    )
    threshold = 50
    statefulFilterTable.setOptions((prev) => ({
      ...prev,
      state: { ...prev.state, columnFilters: [{ id: 'score', value: true }] },
    }))
    expect(
      statefulFilterTable
        .getFilteredRowModel()
        .rows.map((r) => r.original.score),
    ).toEqual([50, 60])
    expect(
      statefulFilterTable
        .getColumn('groupA')!
        .getFacetedRowModel()
        .rows.map((r) => r.original.score),
    ).toEqual([50, 60])
    expect(
      statefulFilterTable.getColumn('groupA')!.getFacetedUniqueValues(),
    ).toEqual(
      new Map([
        ['X', 1],
        ['Y', 1],
      ]),
    )

    // Repro 2 (statefulFilterTable): false -> true -> false own-filter toggle while threshold flips
    statefulFilterTable.setOptions((prev) => ({
      ...prev,
      state: {
        ...prev.state,
        columnFilters: [
          { id: 'score', value: true },
          { id: 'groupA', value: 'X' },
        ],
      },
    }))
    expect(
      statefulFilterTable
        .getColumn('groupA')!
        .getFacetedRowModel()
        .rows.map((r) => r.original.score),
    ).toEqual([50, 60])
    threshold = 60
    statefulFilterTable.setOptions((prev) => ({
      ...prev,
      state: { ...prev.state, columnFilters: [{ id: 'score', value: true }] },
    }))
    expect(
      statefulFilterTable
        .getColumn('groupA')!
        .getFacetedRowModel()
        .rows.map((r) => r.original.score),
    ).toEqual([60])
    expect(
      statefulFilterTable
        .getColumn('groupA')!
        .getFacetedRowModel()
        .rows.map((r) => r.original.score),
    ).toEqual([60])

    // 3) Missing-column deps collision:
    //    [{ id: 'x', value: 'v' }, { id: 'y', value: 'equalsString' }] (missing cols)
    //    vs column { id: 'x', accessorKey: 'y', filterFn: 'equalsString' } + [{ id: 'x', value: 'v' }]
    const missingColTable = constructTable({
      features: facetFeatures,
      data: [
        { selfCol: 'S1', y: 'v' },
        { selfCol: 'S1', y: 'other' },
        { selfCol: 'S2', y: 'v' },
        { selfCol: 'S2', y: 'other' },
      ],
      columns: [
        { id: 'selfCol', accessorKey: 'selfCol', filterFn: 'equalsString' },
      ],
    })
    missingColTable.setColumnFilters([
      { id: 'selfCol', value: 'S1' },
      { id: 'x', value: 'v' },
      { id: 'y', value: 'equalsString' },
    ])
    expect(
      missingColTable.getColumn('selfCol')!.getFacetedRowModel().rows.length,
    ).toBe(4)
    expect(
      missingColTable.getColumn('selfCol')!.getFacetedUniqueValues(),
    ).toEqual(
      new Map([
        ['S1', 2],
        ['S2', 2],
      ]),
    )
    missingColTable.setOptions((prev) => ({
      ...prev,
      columns: [
        { id: 'selfCol', accessorKey: 'selfCol', filterFn: 'equalsString' },
        { id: 'x', accessorKey: 'y', filterFn: 'equalsString' },
      ],
    }))
    missingColTable.setColumnFilters([
      { id: 'selfCol', value: 'S1' },
      { id: 'x', value: 'v' },
    ])
    expect(
      missingColTable.getColumn('selfCol')!.getFacetedRowModel().rows.length,
    ).toBe(2)
    expect(
      missingColTable.getColumn('selfCol')!.getFacetedUniqueValues(),
    ).toEqual(
      new Map([
        ['S1', 1],
        ['S2', 1],
      ]),
    )

    // 4) Large filter array (> 32 items): replacing 40-item array with same-length array differing only at index 39
    const largeArrTable = constructTable({
      features: facetFeatures,
      data: makeAuditRows(50),
      columns: [
        { id: 'groupA', accessorKey: 'groupA', filterFn: 'equalsString' },
        {
          id: 'score',
          accessorKey: 'score',
          filterFn: (row, columnId, filterValue) =>
            Array.isArray(filterValue) &&
            filterValue.includes(row.getValue(columnId)),
        },
      ],
    })
    const arr40 = Array.from({ length: 40 }, (_, i) => (i + 1) * 10)
    const arr40b = arr40.slice()
    arr40b[39] = 490
    const arr40c = arr40.slice()
    arr40c[39] = 9999

    largeArrTable.setColumnFilters([
      { id: 'score', value: arr40 },
      { id: 'groupA', value: 'X' },
    ])
    const laFM1 = largeArrTable.getColumn('groupA')!.getFacetedRowModel()
    expect(laFM1.rows.length).toBe(40)
    expect(laFM1.rows[39]!.original.score).toBe(400)
    expect(largeArrTable.getColumn('groupA')!.getFacetedUniqueValues()).toEqual(
      new Map([
        ['X', 20],
        ['Y', 20],
      ]),
    )

    largeArrTable.setColumnFilters([
      { id: 'score', value: arr40b },
      { id: 'groupA', value: 'X' },
    ])
    const laFM2 = largeArrTable.getColumn('groupA')!.getFacetedRowModel()
    expect(laFM2.rows.length).toBe(40)
    expect(laFM2.rows[39]!.original.score).toBe(490)
    expect(largeArrTable.getColumn('groupA')!.getFacetedUniqueValues()).toEqual(
      new Map([
        ['X', 21],
        ['Y', 19],
      ]),
    )

    largeArrTable.setColumnFilters([
      { id: 'score', value: arr40c },
      { id: 'groupA', value: 'X' },
    ])
    const laFM3 = largeArrTable.getColumn('groupA')!.getFacetedRowModel()
    expect(laFM3.rows.length).toBe(39)
    expect(largeArrTable.getColumn('groupA')!.getFacetedUniqueValues()).toEqual(
      new Map([
        ['X', 20],
        ['Y', 19],
      ]),
    )
  })

  it('56. Independent read-only audit regressions: [C1-1] getRowsInDisplayOrder with getIsRowExpanded, [C1-2] prototype getUniqueValues override, [C4-1] lazy _groupingValuesCache, [C4-4] row-model memo invalidation', () => {
    // [C1-1]: Tree table with paginateExpandedRows: false & dynamic getIsRowExpanded option
    interface DisplayTreeRow {
      id: string
      subRows?: Array<DisplayTreeRow>
    }
    const expandDisplayFeatures = testFeatures({
      rowExpandingFeature,
      expandedRowModel: createExpandedRowModel(),
      rowPaginationFeature,
      paginatedRowModel: createPaginatedRowModel(),
    })
    const displayTreeData: Array<DisplayTreeRow> = [
      { id: 'r0', subRows: [{ id: 'r0-c0' }, { id: 'r0-c1' }] },
      { id: 'r1', subRows: [{ id: 'r1-c0' }] },
    ]
    const displayTable = constructTable({
      features: expandDisplayFeatures,
      data: displayTreeData,
      getRowId: (row) => row.id,
      getSubRows: (row) => row.subRows,
      columns: [{ id: 'id', accessorKey: 'id' }],
      paginateExpandedRows: false,
      getIsRowExpanded: () => false,
    })
    const child0 = displayTable.getCoreRowModel().rows[0]!.subRows[0]!
    const child1 = displayTable.getCoreRowModel().rows[1]!.subRows[0]!
    expect(displayTable.getRowsInDisplayOrder().map((r) => r.id)).toEqual([
      'r0',
      'r1',
    ])
    expect(child0.getDisplayIndex()).toBe(-1)
    expect(child1.getDisplayIndex()).toBe(-1)

    displayTable.setOptions((old) => ({
      ...old,
      getIsRowExpanded: () => true,
    }))
    expect(displayTable.getRowsInDisplayOrder().map((r) => r.id)).toEqual([
      'r0',
      'r0-c0',
      'r0-c1',
      'r1',
      'r1-c0',
    ])
    expect(child0.getDisplayIndex()).toBe(1)
    expect(child1.getDisplayIndex()).toBe(4)

    // [C1-2]: Custom feature overriding prototype.getUniqueValues (without overriding getValue)
    const customUniqueValuesFeature: TableFeature = {
      assignRowPrototype: (p) => {
        p.getUniqueValues = function (
          this: { getValue: (colId: string) => unknown },
          id: string,
        ) {
          return String(this.getValue(id)).split(',')
        }
      },
    }
    const baseUniqueFacetFeatures = testFeatures({
      columnFacetingFeature,
      facetedUniqueValues: createFacetedUniqueValues(),
    })
    const customUniqueFacetFeatures = {
      ...baseUniqueFacetFeatures,
      customUniqueValuesFeature,
    } as typeof baseUniqueFacetFeatures
    const customUniqueTable = constructTable({
      features: customUniqueFacetFeatures,
      data: [{ tags: 'a,b' }, { tags: 'b,c' }],
      columns: [{ accessorKey: 'tags' }],
    })
    expect(
      customUniqueTable.getColumn('tags')!.getFacetedUniqueValues(),
    ).toEqual(
      new Map([
        ['a', 1],
        ['b', 2],
        ['c', 1],
      ]),
    )

    // [C4-1]: Core row does NOT eagerly own _groupingValuesCache; getGroupingValue works, caches, and invalidates
    interface LabelRow {
      id: string
      label: string
    }
    const c41Features = testFeatures({
      columnGroupingFeature,
      groupedRowModel: createGroupedRowModel(),
    })
    let grpCalls = 0
    const makeC41Cols = (
      fn: (row: LabelRow) => string,
    ): Array<ColumnDef<typeof c41Features, LabelRow, unknown>> => [
      { id: 'label', accessorKey: 'label', getGroupingValue: fn },
    ]
    const c41Table = constructTable({
      features: c41Features,
      data: [
        { id: '0', label: 'alpha' },
        { id: '1', label: 'apricot' },
        { id: '2', label: 'beta' },
      ],
      columns: makeC41Cols((row) => {
        grpCalls++
        return row.label[0]!
      }),
    })
    const c41CoreRow0 = c41Table.getCoreRowModel().rows[0]!
    expect(Object.hasOwn(c41CoreRow0, '_groupingValuesCache')).toBe(false)

    c41Table.setGrouping(['label'])
    expect(
      c41Table.getGroupedRowModel().rows.map((r) => r.id),
    ).toEqual(['label:a', 'label:b'])
    expect(c41CoreRow0.getGroupingValue('label')).toBe('a')
    const callsAfterFirstRead = grpCalls
    expect(c41CoreRow0.getGroupingValue('label')).toBe('a')
    expect(grpCalls).toBe(callsAfterFirstRead)

    c41Table.setOptions((prev) => ({
      ...prev,
      columns: makeC41Cols((row) => {
        grpCalls++
        return row.label.toUpperCase()
      }),
    }))
    expect(
      c41Table.getGroupedRowModel().rows.map((r) => r.id),
    ).toEqual(['label:ALPHA', 'label:APRICOT', 'label:BETA'])
    expect(c41CoreRow0.getGroupingValue('label')).toBe('ALPHA')
    const callsAfterSecondRead = grpCalls
    expect(c41CoreRow0.getGroupingValue('label')).toBe('ALPHA')
    expect(grpCalls).toBe(callsAfterSecondRead)

    // [C4-4]: Active grouping + globalFilter + columnFilters + facetedRowModel memo reuse & behavioral invalidation
    interface C44Row {
      id: string
      groupA: string
      groupB: string
      cat: string
      altCat: string
      note: string
    }
    const c44Features = testFeatures({
      columnFacetingFeature,
      columnFilteringFeature,
      columnGroupingFeature,
      columnSizingFeature,
      facetedRowModel: createFacetedRowModel(),
      filterFns,
      filteredRowModel: createFilteredRowModel(),
      globalFilteringFeature,
      groupedRowModel: createGroupedRowModel(),
    })
    const c44Data: Array<C44Row> = [
      {
        id: '0',
        groupA: 'X',
        groupB: 'P',
        cat: 'alpha',
        altCat: 'beta',
        note: 'hello',
      },
      {
        id: '1',
        groupA: 'X',
        groupB: 'Q',
        cat: 'beta',
        altCat: 'alpha',
        note: 'world',
      },
      {
        id: '2',
        groupA: 'Y',
        groupB: 'P',
        cat: 'alpha',
        altCat: 'alpha',
        note: 'hello',
      },
      {
        id: '3',
        groupA: 'Y',
        groupB: 'Q',
        cat: 'gamma',
        altCat: 'beta',
        note: 'hello',
      },
    ]
    const makeC44Cols = (opts?: {
      header?: string
      catKey?: 'cat' | 'altCat'
      getGroupingValue?: (row: C44Row) => string
      catFilterFn?: 'equalsString' | 'includesString'
      noteEnableGlobalFilter?: boolean
    }): Array<ColumnDef<typeof c44Features, C44Row, unknown>> => [
      {
        id: 'groupA',
        header: opts?.header ?? 'Group A',
        accessorKey: 'groupA',
        ...(opts?.getGroupingValue
          ? { getGroupingValue: opts.getGroupingValue }
          : {}),
      },
      {
        id: 'cat',
        header: opts?.header ?? 'Cat',
        accessorKey: opts?.catKey ?? 'cat',
        filterFn: opts?.catFilterFn ?? 'equalsString',
      },
      {
        id: 'note',
        accessorKey: 'note',
        enableGlobalFilter: opts?.noteEnableGlobalFilter ?? true,
      },
    ]
    const c44Table = constructTable({
      features: c44Features,
      data: c44Data,
      getRowId: (row) => row.id,
      columns: makeC44Cols(),
      globalFilterFn: 'includesString',
      initialState: {
        grouping: ['groupA'],
        columnFilters: [{ id: 'cat', value: 'alpha' }],
        globalFilter: 'hello',
      },
    })

    const filt0 = c44Table.getFilteredRowModel()
    const grp0 = c44Table.getGroupedRowModel()
    const facCat0 = c44Table.getColumn('cat')!.getFacetedRowModel()
    const facGrp0 = c44Table.getColumn('groupA')!.getFacetedRowModel()
    expect(filt0.rows.map((r) => r.id)).toEqual(['0', '2'])
    expect(grp0.rows.map((r) => r.id)).toEqual(['groupA:X', 'groupA:Y'])
    expect(facCat0.rows.map((r) => r.id)).toEqual(['0', '2', '3'])
    expect(facGrp0.rows.map((r) => r.id)).toEqual(['0', '2'])

    // (a) Unrelated state update (setColumnSizing) reuses exact row-model refs
    c44Table.setColumnSizing({ groupA: 220 })
    expect(c44Table.getFilteredRowModel()).toBe(filt0)
    expect(c44Table.getGroupedRowModel()).toBe(grp0)
    expect(c44Table.getColumn('cat')!.getFacetedRowModel()).toBe(facCat0)
    expect(c44Table.getColumn('groupA')!.getFacetedRowModel()).toBe(facGrp0)

    // (b) Inline columns header-only change reuses exact row-model refs
    c44Table.setOptions((prev) => ({
      ...prev,
      columns: makeC44Cols({ header: 'Renamed Header' }),
    }))
    expect(c44Table.getFilteredRowModel()).toBe(filt0)
    expect(c44Table.getGroupedRowModel()).toBe(grp0)
    expect(c44Table.getColumn('cat')!.getFacetedRowModel()).toBe(facCat0)
    expect(c44Table.getColumn('groupA')!.getFacetedRowModel()).toBe(facGrp0)

    // (c1) Behavioral change: swap accessorKey (cat -> altCat)
    c44Table.setOptions((prev) => ({
      ...prev,
      columns: makeC44Cols({ catKey: 'altCat' }),
    }))
    const filtSwapKey = c44Table.getFilteredRowModel()
    const grpSwapKey = c44Table.getGroupedRowModel()
    const facGrpSwapKey = c44Table.getColumn('groupA')!.getFacetedRowModel()
    expect(filtSwapKey).not.toBe(filt0)
    expect(grpSwapKey).not.toBe(grp0)
    expect(facGrpSwapKey).not.toBe(facGrp0)
    expect(filtSwapKey.rows.map((r) => r.id)).toEqual(['2'])
    expect(grpSwapKey.rows.map((r) => r.id)).toEqual(['groupA:Y'])
    expect(facGrpSwapKey.rows.map((r) => r.id)).toEqual(['2'])

    // (c2) Behavioral change: swap ONLY getGroupingValue (group by groupB while filtered stays identical)
    c44Table.setOptions((prev) => ({
      ...prev,
      columns: makeC44Cols(),
    }))
    const filtBeforeGrpFn = c44Table.getFilteredRowModel()
    const grpBeforeGrpFn = c44Table.getGroupedRowModel()
    expect(grpBeforeGrpFn.rows.map((r) => r.id)).toEqual([
      'groupA:X',
      'groupA:Y',
    ])
    c44Table.setOptions((prev) => ({
      ...prev,
      columns: makeC44Cols({ getGroupingValue: (r) => r.groupB }),
    }))
    expect(c44Table.getFilteredRowModel()).toBe(filtBeforeGrpFn)
    const grpByFn = c44Table.getGroupedRowModel()
    expect(grpByFn).not.toBe(grpBeforeGrpFn)
    expect(grpByFn.rows.map((r) => r.id)).toEqual(['groupA:P'])
    expect(grpByFn.rows[0]!.subRows.map((r) => r.id)).toEqual(['0', '2'])

    // (c3) Behavioral change: swap filterFn (equalsString -> includesString)
    c44Table.setOptions((prev) => ({
      ...prev,
      columns: makeC44Cols({ catFilterFn: 'equalsString' }),
    }))
    c44Table.setColumnFilters([{ id: 'cat', value: 'a' }])
    expect(c44Table.getFilteredRowModel().rows).toEqual([])
    expect(c44Table.getColumn('groupA')!.getFacetedRowModel().rows).toEqual([])

    c44Table.setOptions((prev) => ({
      ...prev,
      columns: makeC44Cols({ catFilterFn: 'includesString' }),
    }))
    expect(c44Table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
      '0',
      '2',
      '3',
    ])
    expect(
      c44Table.getColumn('groupA')!.getFacetedRowModel().rows.map((r) => r.id),
    ).toEqual(['0', '2', '3'])
    expect(c44Table.getGroupedRowModel().rows.map((r) => r.id)).toEqual([
      'groupA:X',
      'groupA:Y',
    ])

    // (c4) Behavioral change: swap enableGlobalFilter (note: true -> false)
    c44Table.setOptions((prev) => ({
      ...prev,
      columns: makeC44Cols({
        catFilterFn: 'includesString',
        noteEnableGlobalFilter: false,
      }),
    }))
    expect(c44Table.getFilteredRowModel().rows).toEqual([])
    expect(c44Table.getColumn('cat')!.getFacetedRowModel().rows).toEqual([])
    expect(c44Table.getGroupedRowModel().rows).toEqual([])
  })

  it('57. createSortedRowModel lazy deepest-group leaf sorting: lazy flatRows/rowsById/subRows, expand/getExpandedDepth, setter cleanup, single-leaf zero-clone, tree data parity, and red-team regressions', async () => {
    const groupSortFeatures = testFeatures({
      aggregationFns,
      columnGroupingFeature,
      expandedRowModel: createExpandedRowModel(),
      groupedRowModel: createGroupedRowModel(),
      rowAggregationFeature,
      rowExpandingFeature,
      rowSortingFeature,
      sortFns,
      sortedRowModel: createSortedRowModel(),
    })

    const isLazyOwnGetter = (obj: object, prop: string): boolean =>
      typeof Object.getOwnPropertyDescriptor(obj, prop)?.get === 'function'

    const collectL2Groups = (
      rootRows: ReadonlyArray<Row<typeof groupSortFeatures, AuditRow>>,
    ): Array<Row<typeof groupSortFeatures, AuditRow>> => {
      const out: Array<Row<typeof groupSortFeatures, AuditRow>> = []
      for (const l0 of rootRows) {
        for (const l1 of l0.subRows) {
          for (const l2 of l1.subRows) {
            out.push(l2)
          }
        }
      }
      return out
    }

    const makeGroupedSortRows = (count: number): Array<AuditRow> => {
      const rows = new Array<AuditRow>(count)
      for (let i = 0; i < count; i++) {
        rows[i] = {
          id: `item-${String(i).padStart(4, '0')}`,
          groupA: i % 2 === 0 ? 'X' : 'Y',
          groupB: i % 6 < 2 ? 'P' : i % 6 < 4 ? 'Q' : 'R',
          score:
            ((i * 13 + Math.floor(i / 24) * 7) % 17) * 10 +
            (i % 2) * 5 +
            (Math.floor(i / 6) % 4),
          tag: `tag-${Math.floor(i / 6) % 4}`,
        }
      }
      return rows
    }

    const scoreOracleSort = (
      rowA: Row<typeof groupSortFeatures, AuditRow>,
      rowB: Row<typeof groupSortFeatures, AuditRow>,
      colId: string,
    ) => {
      const a = Number(rowA.getValue(colId))
      const b = Number(rowB.getValue(colId))
      return a === b ? 0 : a > b ? 1 : -1
    }

    const idOracleSort = (
      rowA: Row<typeof groupSortFeatures, AuditRow>,
      rowB: Row<typeof groupSortFeatures, AuditRow>,
      colId: string,
    ) => {
      const a = String(rowA.getValue(colId))
      const b = String(rowB.getValue(colId))
      return a === b ? 0 : a > b ? 1 : -1
    }

    const customModSort = (
      rowA: Row<typeof groupSortFeatures, AuditRow>,
      rowB: Row<typeof groupSortFeatures, AuditRow>,
      colId: string,
    ) => {
      const a = Number(rowA.getValue(colId)) % 73
      const b = Number(rowB.getValue(colId)) % 73
      return a === b ? 0 : a > b ? 1 : -1
    }

    // 1) 3-level grouped table (1,500 rows) sorted by score desc, score asc, multi-col score asc + id desc, and custom sortFn
    const rows1500 = makeGroupedSortRows(1500)
    const lazyTable = constructTable({
      features: groupSortFeatures,
      data: rows1500,
      getRowId: (row) => row.id,
      columns: [
        { id: 'groupA', accessorKey: 'groupA' },
        { id: 'groupB', accessorKey: 'groupB' },
        { id: 'tag', accessorKey: 'tag' },
        {
          id: 'score',
          accessorKey: 'score',
          aggregationFn: 'sum',
          sortFn: 'basic',
        },
        { id: 'id', accessorKey: 'id', sortFn: 'basic' },
      ],
    })
    const oracleTable = constructTable({
      features: groupSortFeatures,
      data: rows1500,
      getRowId: (row) => row.id,
      columns: [
        { id: 'groupA', accessorKey: 'groupA' },
        { id: 'groupB', accessorKey: 'groupB' },
        { id: 'tag', accessorKey: 'tag' },
        {
          id: 'score',
          accessorKey: 'score',
          aggregationFn: 'sum',
          sortFn: scoreOracleSort,
        },
        { id: 'id', accessorKey: 'id', sortFn: idOracleSort },
      ],
    })

    lazyTable.setGrouping(['groupA', 'groupB', 'tag'])
    oracleTable.setGrouping(['groupA', 'groupB', 'tag'])
    const groupedModel = lazyTable.getGroupedRowModel()
    // Pre-materialize oracle's grouped model so oracle takes the eager non-lazy sort path
    void oracleTable.getGroupedRowModel().flatRows

    lazyTable.setSorting([{ id: 'score', desc: true }])
    oracleTable.setSorting([{ id: 'score', desc: true }])
    const sortedDesc = lazyTable.getSortedRowModel()
    const oracleDesc = oracleTable.getSortedRowModel()

    expect(isLazyOwnGetter(sortedDesc, 'flatRows')).toBe(true)
    expect(isLazyOwnGetter(sortedDesc, 'rowsById')).toBe(true)

    const descL2s = collectL2Groups(sortedDesc.rows)
    expect(descL2s.length).toBe(24)
    for (const l2 of descL2s) {
      expect(Object.hasOwn(l2, 'subRows')).toBe(false)
      expect(l2.getCanExpand()).toBe(true)
    }

    // Expanding the LAST L0 + LAST L1 makes getExpandedDepth() traverse all earlier L2s
    // without materializing any deepest group's lazy subRows
    const lastL0 = sortedDesc.rows[sortedDesc.rows.length - 1]!
    const lastL1 = lastL0.subRows[lastL0.subRows.length - 1]!
    lazyTable.setExpanded({ [lastL0.id]: true, [lastL1.id]: true })
    expect(lazyTable.getExpandedDepth()).toBe(2)
    for (const l2 of descL2s) {
      expect(Object.hasOwn(l2, 'subRows')).toBe(false)
    }

    // Expand ONLY ONE deepest group (l2_0)
    const firstL0 = sortedDesc.rows[0]!
    const firstL1 = firstL0.subRows[0]!
    const l2_0 = firstL1.subRows[0]!
    lazyTable.setExpanded({
      [firstL0.id]: true,
      [firstL1.id]: true,
      [l2_0.id]: true,
    })
    expect(lazyTable.getExpandedDepth()).toBe(3)
    const expandedDesc = lazyTable.getRowModel()
    expect(Object.hasOwn(l2_0, 'subRows')).toBe(true)
    for (const l2 of descL2s) {
      if (l2 !== l2_0) {
        expect(Object.hasOwn(l2, 'subRows')).toBe(false)
      }
    }
    expect(isLazyOwnGetter(sortedDesc, 'flatRows')).toBe(true)
    expect(isLazyOwnGetter(sortedDesc, 'rowsById')).toBe(true)

    const oracleL2_0 = collectL2Groups(oracleDesc.rows).find(
      (g) => g.id === l2_0.id,
    )!
    const l2_0SubRowsFirst = l2_0.subRows
    const l2_0SubRowsRepeat = l2_0.subRows
    expect(l2_0SubRowsRepeat).toBe(l2_0SubRowsFirst)
    expect(l2_0SubRowsFirst.map((r) => r.id)).toEqual(
      oracleL2_0.subRows.map((r) => r.id),
    )
    const l2_0ExpandedIdx = expandedDesc.rows.indexOf(l2_0)
    expect(l2_0ExpandedIdx).toBeGreaterThanOrEqual(0)
    expect(
      expandedDesc.rows
        .slice(l2_0ExpandedIdx + 1, l2_0ExpandedIdx + 1 + l2_0SubRowsFirst.length)
        .map((r) => r.id),
    ).toEqual(oracleL2_0.subRows.map((r) => r.id))

    // Upstream groupedRowModel untouched groups stay lazy
    const groupedL2s = collectL2Groups(groupedModel.rows)
    for (const gL2 of groupedL2s) {
      if (gL2.id !== l2_0.id) {
        expect(Object.hasOwn(gL2, 'subRows')).toBe(false)
      }
    }
    const groupedL2_0 = groupedL2s.find((g) => g.id === l2_0.id)!

    // Flip sort direction (score asc) and verify full flatRows & rowsById parity
    lazyTable.setExpanded({})
    lazyTable.setSorting([{ id: 'score', desc: false }])
    oracleTable.setSorting([{ id: 'score', desc: false }])
    const sortedAsc = lazyTable.getSortedRowModel()
    const oracleAsc = oracleTable.getSortedRowModel()
    expect(isLazyOwnGetter(sortedAsc, 'flatRows')).toBe(true)
    expect(isLazyOwnGetter(sortedAsc, 'rowsById')).toBe(true)
    const ascL2s = collectL2Groups(sortedAsc.rows)
    for (const l2 of ascL2s) {
      if (l2.id !== l2_0.id) {
        expect(Object.hasOwn(l2, 'subRows')).toBe(false)
      }
    }

    const ascFlat = sortedAsc.flatRows
    const ascById = sortedAsc.rowsById
    expect(ascFlat.map((r) => r.id)).toEqual(
      oracleAsc.flatRows.map((r) => r.id),
    )
    expect(Object.keys(ascById).length).toBe(oracleAsc.flatRows.length)
    for (const l2 of ascL2s) {
      expect(ascById[l2.id]).toBe(l2)
      for (const leaf of l2.subRows) {
        expect(ascById[leaf.id]).toBe(leaf)
      }
    }

    // Upstream groupedL2_0 was never mutated into sorted order
    const expectedUnsortedL2_0Ids = rows1500
      .filter(
        (r) =>
          `groupA:${r.groupA}>groupB:${r.groupB}>tag:${r.tag}` === l2_0.id,
      )
      .map((r) => r.id)
    expect(groupedL2_0.subRows.map((r) => r.id)).toEqual(expectedUnsortedL2_0Ids)
    expect(groupedL2_0.subRows.map((r) => r.id)).not.toEqual(
      l2_0SubRowsFirst.map((r) => r.id),
    )

    // Multi-col sort (score asc + id desc) on a fresh grouped table: read rowsById BEFORE flatRows
    const multiLazyTable = constructTable({
      features: groupSortFeatures,
      data: rows1500,
      getRowId: (row) => row.id,
      columns: [
        { id: 'groupA', accessorKey: 'groupA' },
        { id: 'groupB', accessorKey: 'groupB' },
        { id: 'tag', accessorKey: 'tag' },
        {
          id: 'score',
          accessorKey: 'score',
          aggregationFn: 'sum',
          sortFn: 'basic',
        },
        { id: 'id', accessorKey: 'id', sortFn: 'basic' },
      ],
    })
    multiLazyTable.setGrouping(['groupA', 'groupB', 'tag'])
    multiLazyTable.setSorting([
      { id: 'score', desc: false },
      { id: 'id', desc: true },
    ])
    oracleTable.setSorting([
      { id: 'score', desc: false },
      { id: 'id', desc: true },
    ])
    const sortedMulti = multiLazyTable.getSortedRowModel()
    const oracleMulti = oracleTable.getSortedRowModel()
    expect(isLazyOwnGetter(sortedMulti, 'flatRows')).toBe(true)
    expect(isLazyOwnGetter(sortedMulti, 'rowsById')).toBe(true)
    for (const l2 of collectL2Groups(sortedMulti.rows)) {
      expect(Object.hasOwn(l2, 'subRows')).toBe(false)
    }
    const multiById = sortedMulti.rowsById
    const multiFlat = sortedMulti.flatRows
    expect(multiFlat.map((r) => r.id)).toEqual(
      oracleMulti.flatRows.map((r) => r.id),
    )
    expect(multiFlat.map((r) => r.id)).not.toEqual(
      oracleAsc.flatRows.map((r) => r.id),
    )
    for (const r of multiFlat) {
      expect(multiById[r.id]).toBe(r)
    }

    // Custom sortFn on a fresh 3-level grouped table
    const customLazyTable = constructTable({
      features: groupSortFeatures,
      data: rows1500,
      getRowId: (row) => row.id,
      columns: [
        { id: 'groupA', accessorKey: 'groupA' },
        { id: 'groupB', accessorKey: 'groupB' },
        { id: 'tag', accessorKey: 'tag' },
        {
          id: 'customScore',
          accessorKey: 'score',
          aggregationFn: 'sum',
          sortFn: customModSort,
        },
      ],
    })
    const customOracleTable = constructTable({
      features: groupSortFeatures,
      data: rows1500,
      getRowId: (row) => row.id,
      columns: [
        { id: 'groupA', accessorKey: 'groupA' },
        { id: 'groupB', accessorKey: 'groupB' },
        { id: 'tag', accessorKey: 'tag' },
        {
          id: 'customScore',
          accessorKey: 'score',
          aggregationFn: 'sum',
          sortFn: customModSort,
        },
      ],
    })
    customLazyTable.setGrouping(['groupA', 'groupB', 'tag'])
    customOracleTable.setGrouping(['groupA', 'groupB', 'tag'])
    void customOracleTable.getGroupedRowModel().flatRows
    customLazyTable.setSorting([{ id: 'customScore', desc: true }])
    customOracleTable.setSorting([{ id: 'customScore', desc: true }])
    const customSorted = customLazyTable.getSortedRowModel()
    const customOracle = customOracleTable.getSortedRowModel()
    expect(isLazyOwnGetter(customSorted, 'flatRows')).toBe(true)
    expect(isLazyOwnGetter(customSorted, 'rowsById')).toBe(true)
    const customL2s = collectL2Groups(customSorted.rows)
    for (const l2 of customL2s) {
      expect(Object.hasOwn(l2, 'subRows')).toBe(false)
    }
    const cL0 = customSorted.rows[0]!
    const cL1 = cL0.subRows[0]!
    const cL2_0 = cL1.subRows[0]!
    customLazyTable.setExpanded({
      [cL0.id]: true,
      [cL1.id]: true,
      [cL2_0.id]: true,
    })
    void customLazyTable.getRowModel()
    expect(Object.hasOwn(cL2_0, 'subRows')).toBe(true)
    for (const l2 of customL2s) {
      if (l2 !== cL2_0) {
        expect(Object.hasOwn(l2, 'subRows')).toBe(false)
      }
    }
    expect(customSorted.flatRows.map((r) => r.id)).toEqual(
      customOracle.flatRows.map((r) => r.id),
    )
    const customById = customSorted.rowsById
    for (const r of customSorted.flatRows) {
      expect(customById[r.id]).toBe(r)
    }

    // 2) Direct clonedL2.subRows = [] setter clears getGroupedRowRawRows cleanly
    const setterTable = constructTable({
      features: groupSortFeatures,
      data: makeGroupedSortRows(120),
      getRowId: (row) => row.id,
      columns: [
        { id: 'groupA', accessorKey: 'groupA' },
        { id: 'groupB', accessorKey: 'groupB' },
        { id: 'tag', accessorKey: 'tag' },
        {
          id: 'score',
          accessorKey: 'score',
          aggregationFn: 'sum',
          sortFn: 'basic',
        },
      ],
    })
    setterTable.setGrouping(['groupA', 'groupB', 'tag'])
    const setterGrouped = setterTable.getGroupedRowModel()
    setterTable.setSorting([{ id: 'score', desc: true }])
    const setterSorted = setterTable.getSortedRowModel()
    const clonedL2 = setterSorted.rows[0]!.subRows[0]!.subRows[0]!
    const upstreamL2 = collectL2Groups(setterGrouped.rows).find(
      (g) => g.id === clonedL2.id,
    )!
    expect(clonedL2).not.toBe(upstreamL2)
    expect(Object.hasOwn(clonedL2, 'subRows')).toBe(false)
    expect(clonedL2.getCanExpand()).toBe(true)
    clonedL2.subRows = []
    expect(Object.hasOwn(clonedL2, 'subRows')).toBe(true)
    expect(clonedL2.subRows).toEqual([])
    expect(clonedL2.getCanExpand()).toBe(false)
    expect(Object.hasOwn(upstreamL2, 'subRows')).toBe(false)
    expect(upstreamL2.getCanExpand()).toBe(true)

    // 3) Single-leaf deepest groups (1 row per group, no nested subRows): zero extra clone
    const singleLeafRows: Array<AuditRow> = [
      { id: 's-0', groupA: 'X', groupB: 'P', tag: 'tag-0', score: 10 },
      { id: 's-1', groupA: 'X', groupB: 'P', tag: 'tag-1', score: 20 },
      { id: 's-2', groupA: 'X', groupB: 'Q', tag: 'tag-0', score: 30 },
      { id: 's-3', groupA: 'X', groupB: 'Q', tag: 'tag-1', score: 40 },
      { id: 's-4', groupA: 'Y', groupB: 'P', tag: 'tag-0', score: 50 },
      { id: 's-5', groupA: 'Y', groupB: 'P', tag: 'tag-1', score: 60 },
      { id: 's-6', groupA: 'Y', groupB: 'Q', tag: 'tag-0', score: 70 },
      { id: 's-7', groupA: 'Y', groupB: 'Q', tag: 'tag-1', score: 80 },
    ]
    const singleLeafTable = constructTable({
      features: groupSortFeatures,
      data: singleLeafRows,
      getRowId: (row) => row.id,
      columns: [
        { id: 'id', accessorKey: 'id' },
        { id: 'groupA', accessorKey: 'groupA' },
        { id: 'groupB', accessorKey: 'groupB' },
        { id: 'tag', accessorKey: 'tag' },
        {
          id: 'score',
          accessorKey: 'score',
          aggregationFn: 'sum',
          sortFn: 'basic',
        },
      ],
    })
    singleLeafTable.setGrouping(['groupA', 'groupB', 'tag'])
    const slGrouped = singleLeafTable.getGroupedRowModel()
    const slGroupedL2ById = new Map(
      collectL2Groups(slGrouped.rows).map((g) => [g.id, g] as const),
    )

    // Order unchanged -> preserves exact references at every level and stays lazy
    singleLeafTable.setSorting([{ id: 'score', desc: false }])
    const slSortedAsc = singleLeafTable.getSortedRowModel()
    expect(slSortedAsc.rows.length).toBe(slGrouped.rows.length)
    for (let i = 0; i < slSortedAsc.rows.length; i++) {
      expect(slSortedAsc.rows[i]).toBe(slGrouped.rows[i])
    }
    for (const l2 of collectL2Groups(slSortedAsc.rows)) {
      expect(l2).toBe(slGroupedL2ById.get(l2.id))
      expect(Object.hasOwn(l2, 'subRows')).toBe(false)
    }

    // Order reversed -> parent groups reorder, but single-leaf deepest groups are NOT cloned
    singleLeafTable.setSorting([{ id: 'score', desc: true }])
    const slSortedDesc = singleLeafTable.getSortedRowModel()
    for (const l2 of collectL2Groups(slSortedDesc.rows)) {
      expect(l2).toBe(slGroupedL2ById.get(l2.id))
      expect(Object.hasOwn(l2, 'subRows')).toBe(false)
    }

    // 1-level single-leaf grouping by id
    singleLeafTable.setGrouping(['id'])
    const sl1Grouped = singleLeafTable.getGroupedRowModel()
    singleLeafTable.setSorting([{ id: 'score', desc: false }])
    const sl1Asc = singleLeafTable.getSortedRowModel()
    for (let i = 0; i < sl1Grouped.rows.length; i++) {
      expect(sl1Asc.rows[i]).toBe(sl1Grouped.rows[i])
      expect(Object.hasOwn(sl1Asc.rows[i]!, 'subRows')).toBe(false)
    }
    singleLeafTable.setSorting([{ id: 'score', desc: true }])
    const sl1Desc = singleLeafTable.getSortedRowModel()
    for (let i = 0; i < sl1Grouped.rows.length; i++) {
      expect(sl1Desc.rows[i]).toBe(
        sl1Grouped.rows[sl1Grouped.rows.length - 1 - i],
      )
      expect(Object.hasOwn(sl1Desc.rows[i]!, 'subRows')).toBe(false)
    }

    // 4) Tree data (rows with nested subRows) grouped and sorted: subRows, flatRows, rowsById match oracle
    const treeData: Array<AuditRow> = [
      {
        id: 't-x-p-1',
        groupA: 'X',
        groupB: 'P',
        score: 20,
        tag: 't1',
        subRows: [
          {
            id: 't-x-p-1-c1',
            groupA: 'X',
            groupB: 'P',
            score: 50,
            tag: 't1',
            subRows: [
              {
                id: 't-x-p-1-c1-g1',
                groupA: 'X',
                groupB: 'P',
                score: 15,
                tag: 't1',
              },
              {
                id: 't-x-p-1-c1-g2',
                groupA: 'X',
                groupB: 'P',
                score: 95,
                tag: 't1',
              },
              {
                id: 't-x-p-1-c1-g3',
                groupA: 'X',
                groupB: 'P',
                score: 45,
                tag: 't1',
              },
            ],
          },
          { id: 't-x-p-1-c2', groupA: 'X', groupB: 'P', score: 10, tag: 't1' },
          { id: 't-x-p-1-c3', groupA: 'X', groupB: 'P', score: 80, tag: 't1' },
        ],
      },
      {
        id: 't-x-p-2',
        groupA: 'X',
        groupB: 'P',
        score: 70,
        tag: 't2',
        subRows: [
          { id: 't-x-p-2-c1', groupA: 'X', groupB: 'P', score: 25, tag: 't2' },
          { id: 't-x-p-2-c2', groupA: 'X', groupB: 'P', score: 65, tag: 't2' },
        ],
      },
      // Single-row deepest group whose single row has unsorted nested subRows
      {
        id: 't-y-q-1',
        groupA: 'Y',
        groupB: 'Q',
        score: 40,
        tag: 't3',
        subRows: [
          { id: 't-y-q-1-c1', groupA: 'Y', groupB: 'Q', score: 30, tag: 't3' },
          { id: 't-y-q-1-c2', groupA: 'Y', groupB: 'Q', score: 90, tag: 't3' },
          { id: 't-y-q-1-c3', groupA: 'Y', groupB: 'Q', score: 12, tag: 't3' },
        ],
      },
    ]

    interface RowTreeSnapshot {
      id: string
      depth: number
      parentId: string | undefined
      score: unknown
      subRows: Array<RowTreeSnapshot>
    }
    const dumpTree = (
      rows: ReadonlyArray<Row<typeof groupSortFeatures, AuditRow>>,
    ): Array<RowTreeSnapshot> =>
      rows.map((r) => ({
        id: r.id,
        depth: r.depth,
        parentId: r.parentId,
        score: r.getValue('score'),
        subRows: dumpTree(r.subRows),
      }))

    const treeTable = constructTable({
      features: groupSortFeatures,
      data: treeData,
      getRowId: (row) => row.id,
      getSubRows: (row) => row.subRows,
      columns: [
        { id: 'groupA', accessorKey: 'groupA' },
        { id: 'groupB', accessorKey: 'groupB' },
        {
          id: 'score',
          accessorKey: 'score',
          aggregationFn: 'sum',
          sortFn: 'basic',
        },
      ],
    })
    const treeOracleTable = constructTable({
      features: groupSortFeatures,
      data: treeData,
      getRowId: (row) => row.id,
      getSubRows: (row) => row.subRows,
      columns: [
        { id: 'groupA', accessorKey: 'groupA' },
        { id: 'groupB', accessorKey: 'groupB' },
        {
          id: 'score',
          accessorKey: 'score',
          aggregationFn: 'sum',
          sortFn: scoreOracleSort,
        },
      ],
    })
    treeTable.setGrouping(['groupA', 'groupB'])
    treeOracleTable.setGrouping(['groupA', 'groupB'])
    void treeOracleTable.getGroupedRowModel().flatRows

    // Tree score desc: read rowsById BEFORE flatRows
    treeTable.setSorting([{ id: 'score', desc: true }])
    treeOracleTable.setSorting([{ id: 'score', desc: true }])
    const treeSortedDesc = treeTable.getSortedRowModel()
    const treeOracleDesc = treeOracleTable.getSortedRowModel()
    const treeDescById = treeSortedDesc.rowsById
    const treeDescFlat = treeSortedDesc.flatRows
    expect(treeDescFlat.map((r) => [r.id, r.depth, r.parentId])).toEqual(
      treeOracleDesc.flatRows.map((r) => [r.id, r.depth, r.parentId]),
    )
    expect(Object.keys(treeDescById).sort()).toEqual(
      Object.keys(treeOracleDesc.rowsById).sort(),
    )
    for (const r of treeDescFlat) {
      expect(treeDescById[r.id]).toBe(r)
    }
    expect(dumpTree(treeSortedDesc.rows)).toEqual(
      dumpTree(treeOracleDesc.rows),
    )
    // Verify nested children under single-row group and grandchildren are genuinely sorted desc
    expect(
      treeDescById['t-y-q-1']!.subRows.map((r) => r.original.score),
    ).toEqual([90, 30, 12])
    expect(
      treeDescById['t-x-p-1-c1']!.subRows.map((r) => r.original.score),
    ).toEqual([95, 45, 15])

    // Tree score asc: read flatRows BEFORE rowsById
    treeTable.setSorting([{ id: 'score', desc: false }])
    treeOracleTable.setSorting([{ id: 'score', desc: false }])
    const treeSortedAsc = treeTable.getSortedRowModel()
    const treeOracleAsc = treeOracleTable.getSortedRowModel()
    const treeAscFlat = treeSortedAsc.flatRows
    const treeAscById = treeSortedAsc.rowsById
    expect(treeAscFlat.map((r) => [r.id, r.depth, r.parentId])).toEqual(
      treeOracleAsc.flatRows.map((r) => [r.id, r.depth, r.parentId]),
    )
    expect(Object.keys(treeAscById).sort()).toEqual(
      Object.keys(treeOracleAsc.rowsById).sort(),
    )
    for (const r of treeAscFlat) {
      expect(treeAscById[r.id]).toBe(r)
    }
    expect(dumpTree(treeSortedAsc.rows)).toEqual(dumpTree(treeOracleAsc.rows))
    expect(
      treeAscById['t-y-q-1']!.subRows.map((r) => r.original.score),
    ).toEqual([12, 30, 90])
    expect(
      treeAscById['t-x-p-1-c1']!.subRows.map((r) => r.original.score),
    ).toEqual([15, 45, 95])

    // 5) Blocking #1: >= 256-group 1-level grouped table sorted (enters tryFastFlatSort check)
    interface HighCardGroupRow {
      id: string
      grp: string
      score: number
    }
    const hcData: Array<HighCardGroupRow> = Array.from(
      { length: 600 },
      (_, i) => ({
        id: `hc-${i}`,
        grp: `G${i % 300}`,
        score: ((i * 37) % 1000) + 1,
      }),
    )
    const hcTable = constructTable({
      features: groupSortFeatures,
      data: hcData,
      getRowId: (row) => row.id,
      columns: [
        { id: 'grp', accessorKey: 'grp' },
        {
          id: 'score',
          accessorKey: 'score',
          aggregationFn: 'sum',
          sortFn: 'basic',
        },
      ],
    })
    hcTable.setGrouping(['grp'])
    const hcGrouped = hcTable.getGroupedRowModel()
    expect(hcGrouped.rows.length).toBe(300)
    hcTable.setSorting([{ id: 'score', desc: true }])
    const hcSorted = hcTable.getSortedRowModel()
    expect(hcSorted.rows.length).toBe(300)
    expect(isLazyOwnGetter(hcSorted, 'flatRows')).toBe(true)
    expect(isLazyOwnGetter(hcSorted, 'rowsById')).toBe(true)
    expect(Object.hasOwn(hcGrouped.rows[0]!, 'subRows')).toBe(false)
    expect(Object.hasOwn(hcSorted.rows[0]!, 'subRows')).toBe(false)
    for (let i = 0; i < 300; i++) {
      expect(Object.hasOwn(hcGrouped.rows[i]!, 'subRows')).toBe(false)
      expect(Object.hasOwn(hcSorted.rows[i]!, 'subRows')).toBe(false)
    }
    for (let i = 1; i < 300; i++) {
      expect(Number(hcSorted.rows[i - 1]!.getValue('score'))).toBeGreaterThanOrEqual(
        Number(hcSorted.rows[i]!.getValue('score')),
      )
    }

    // Edge case: grouped.rows[0].subRows = [] while grouped.rows[1..299] are lazy
    // Sorting MUST NOT materialize grouped.rows[1] (or any other lazy group row)
    const hcEdgeTable = constructTable({
      features: groupSortFeatures,
      data: hcData,
      getRowId: (row) => row.id,
      columns: [
        { id: 'grp', accessorKey: 'grp' },
        {
          id: 'score',
          accessorKey: 'score',
          aggregationFn: 'sum',
          sortFn: 'basic',
        },
      ],
    })
    hcEdgeTable.setGrouping(['grp'])
    const hcEdgeGrouped = hcEdgeTable.getGroupedRowModel()
    const clearedGroupId = hcEdgeGrouped.rows[0]!.id
    hcEdgeGrouped.rows[0]!.subRows = []
    expect(Object.hasOwn(hcEdgeGrouped.rows[0]!, 'subRows')).toBe(true)
    expect(Object.hasOwn(hcEdgeGrouped.rows[1]!, 'subRows')).toBe(false)
    hcEdgeTable.setSorting([{ id: 'score', desc: true }])
    const hcEdgeSorted = hcEdgeTable.getSortedRowModel()
    expect(hcEdgeSorted.rows.length).toBe(300)
    expect(Object.hasOwn(hcEdgeGrouped.rows[1]!, 'subRows')).toBe(false)
    for (let i = 1; i < 300; i++) {
      expect(Object.hasOwn(hcEdgeGrouped.rows[i]!, 'subRows')).toBe(false)
    }
    for (const r of hcEdgeSorted.rows) {
      if (r.id === clearedGroupId) {
        expect(r.subRows).toEqual([])
        expect(r.getCanExpand()).toBe(false)
      } else {
        expect(Object.hasOwn(r, 'subRows')).toBe(false)
      }
    }

    // 6) Blocking #2: inline columns re-render + row._valuesCache version bump before expanding deferred deepest group
    const verData: Array<AuditRow> = [
      // Small group 'A' (3 rows -> comparator sort path)
      { id: 'va-0', groupA: 'A', groupB: 'P', tag: 't', score: 10 },
      { id: 'va-1', groupA: 'A', groupB: 'P', tag: 't', score: 20 },
      { id: 'va-2', groupA: 'A', groupB: 'P', tag: 't', score: 30 },
      // Large group 'B' (300 rows >= 256 -> tryFastFlatSort path)
      ...Array.from({ length: 300 }, (_, i) => ({
        id: `vb-${i}`,
        groupA: 'B',
        groupB: 'P',
        tag: 't',
        score: (i + 1) * 10,
      })),
    ]
    const makeVerCols = (): Array<
      ColumnDef<typeof groupSortFeatures, AuditRow, unknown>
    > => [
      { id: 'groupA', accessorKey: 'groupA' },
      {
        id: 'score',
        accessorKey: 'score',
        aggregationFn: 'sum',
        sortFn: 'basic',
      },
    ]
    const verTable = constructTable({
      features: groupSortFeatures,
      data: verData,
      getRowId: (row) => row.id,
      columns: makeVerCols(),
    })
    verTable.setGrouping(['groupA'])
    verTable.setSorting([{ id: 'score', desc: false }])
    const verSorted1 = verTable.getSortedRowModel()
    const deferredVerA = verSorted1.rows.find((r) => r.id === 'groupA:A')!
    const deferredVerB = verSorted1.rows.find((r) => r.id === 'groupA:B')!
    expect(Object.hasOwn(deferredVerA, 'subRows')).toBe(false)
    expect(Object.hasOwn(deferredVerB, 'subRows')).toBe(false)

    // Equivalent inline columns update bumps columnsVersion 1 -> 2 while createSortedRowModel memo hits
    verTable.setOptions((prev) => ({ ...prev, columns: makeVerCols() }))
    const verSorted2 = verTable.getSortedRowModel()
    expect(verSorted2).toBe(verSorted1)
    expect(Object.hasOwn(deferredVerA, 'subRows')).toBe(false)
    expect(Object.hasOwn(deferredVerB, 'subRows')).toBe(false)

    // Write version-2 _valuesCache override on the smallest-score leaf inside each still-deferred group
    const coreVerRows = verTable.getCoreRowModel().rows
    const coreVerA0 = coreVerRows[0]!
    const coreVerB0 = coreVerRows[3]!
    coreVerA0._valuesCache.score = 999999
    coreVerA0._valuesCacheVersion = 2
    coreVerB0._valuesCache.score = 999999
    coreVerB0._valuesCacheVersion = 2

    // Materializing deferred subRows MUST read fresh columnsVersion = 2 so 999999 sorts last
    const verASub = deferredVerA.subRows
    expect(verASub.map((r) => r.id)).toEqual(['va-1', 'va-2', 'va-0'])
    expect(verASub[verASub.length - 1]!.getValue('score')).toBe(999999)

    const verBSub = deferredVerB.subRows
    expect(verBSub.length).toBe(300)
    expect(verBSub[verBSub.length - 1]!.id).toBe('vb-0')
    expect(verBSub[verBSub.length - 1]!.getValue('score')).toBe(999999)

    // 7) Blocking #3: invertSorting flip on grouped table bumps outputRevision and triggers autoResetPageIndex
    const groupSortPagFeatures = testFeatures({
      aggregationFns,
      columnGroupingFeature,
      expandedRowModel: createExpandedRowModel(),
      groupedRowModel: createGroupedRowModel(),
      paginatedRowModel: createPaginatedRowModel(),
      rowAggregationFeature,
      rowExpandingFeature,
      rowPaginationFeature,
      rowSortingFeature,
      sortFns,
      sortedRowModel: createSortedRowModel(),
    })
    const invData: Array<AuditRow> = [10, 20, 30, 40, 50, 60].map(
      (score, i) => ({
        id: `inv-${i}`,
        groupA: 'A',
        groupB: 'P',
        tag: 't',
        score,
      }),
    )
    const makeInvCols = (
      invertSorting: boolean,
    ): Array<ColumnDef<typeof groupSortPagFeatures, AuditRow, unknown>> => [
      { id: 'groupA', accessorKey: 'groupA' },
      {
        id: 'score',
        accessorKey: 'score',
        aggregationFn: 'sum',
        sortFn: 'basic',
        invertSorting,
      },
    ]
    const invTable = constructTable({
      features: groupSortPagFeatures,
      data: invData,
      columns: makeInvCols(false),
      autoResetPageIndex: true,
      initialState: {
        grouping: ['groupA'],
        sorting: [{ id: 'score', desc: false }],
        pagination: { pageIndex: 1, pageSize: 1 },
      },
    })

    const invSorted1 = invTable.getSortedRowModel()
    const invRev1 = getRowModelRevision(invSorted1)
    expect(invRev1).toBeDefined()
    expect(Object.hasOwn(invSorted1.rows[0]!, 'subRows')).toBe(false)
    expect(invTable.store.state.pagination.pageIndex).toBe(1)

    // Flip invertSorting: true -> revision bumps & autoResetPageIndex resets pageIndex to 0
    invTable.setOptions((prev) => ({ ...prev, columns: makeInvCols(true) }))
    const invSorted2 = invTable.getSortedRowModel()
    const invRev2 = getRowModelRevision(invSorted2)
    expect(invRev2).toBeDefined()
    expect(invRev2).not.toBe(invRev1)
    await flushMicrotasks()
    expect(invTable.store.state.pagination.pageIndex).toBe(0)

    // Re-passing equivalent inline columns keeps revision identical and does NOT reset pageIndex
    invTable.setPageIndex(1)
    expect(invTable.store.state.pagination.pageIndex).toBe(1)
    invTable.setOptions((prev) => ({ ...prev, columns: makeInvCols(true) }))
    const invSorted3 = invTable.getSortedRowModel()
    expect(getRowModelRevision(invSorted3)).toBe(invRev2)
    await flushMicrotasks()
    expect(invTable.store.state.pagination.pageIndex).toBe(1)

    // Deferred group leaves reflect inverted sort order [60, 50, 40, 30, 20, 10]
    expect(invSorted2.rows[0]!.subRows.map((r) => r.original.score)).toEqual([
      60, 50, 40, 30, 20, 10,
    ])

    // 8) [C1-3]: Throwing custom sortFn during deferred deepest subRows sort MUST NOT wipe metadata
    interface ThrowSortRow {
      id: string
      dept: string
      val: number
    }
    let shouldThrowSort = true
    const throwSortTable = constructTable({
      features: groupSortFeatures,
      data: [
        { id: 't0', dept: 'Eng', val: 30 },
        { id: 't1', dept: 'Eng', val: 10 },
        { id: 't2', dept: 'Eng', val: 20 },
      ] satisfies Array<ThrowSortRow>,
      getRowId: (row) => row.id,
      columns: [
        { id: 'dept', accessorKey: 'dept' },
        {
          id: 'val',
          accessorKey: 'val',
          aggregationFn: 'sum',
          sortFn: (rowA, rowB, colId) => {
            if (shouldThrowSort) {
              throw new Error('deferred sort boom')
            }
            return Number(rowA.getValue(colId)) - Number(rowB.getValue(colId))
          },
        },
      ],
      initialState: {
        grouping: ['dept'],
        sorting: [{ id: 'val', desc: false }],
      },
    })
    const throwSorted = throwSortTable.getSortedRowModel()
    const sortedGroupRow = throwSorted.rows[0]!
    expect(Object.hasOwn(sortedGroupRow, 'subRows')).toBe(false)
    expect(sortedGroupRow.getCanExpand()).toBe(true)
    expect(() => sortedGroupRow.subRows).toThrow('deferred sort boom')
    expect(Object.hasOwn(sortedGroupRow, 'subRows')).toBe(false)
    // Raw-row metadata stays intact after throw so getCanExpand() does not re-trigger/fail
    expect(sortedGroupRow.getCanExpand()).toBe(true)
    shouldThrowSort = false
    const recoveredLeaves = sortedGroupRow.subRows
    expect(recoveredLeaves.map((r) => r.original.val)).toEqual([10, 20, 30])
    expect(recoveredLeaves.map((r) => r.id)).toEqual(['t1', 't2', 't0'])
    expect(Object.hasOwn(sortedGroupRow, 'subRows')).toBe(true)
    expect(sortedGroupRow.subRows).toBe(recoveredLeaves)

    // 9) [C1-4]: Grouped + sorted table with enableMultiRowSelection: false selects last row in SORTED order
    const groupSortSelectFeatures = testFeatures({
      aggregationFns,
      columnGroupingFeature,
      expandedRowModel: createExpandedRowModel(),
      groupedRowModel: createGroupedRowModel(),
      rowAggregationFeature,
      rowExpandingFeature,
      rowSelectionFeature,
      rowSortingFeature,
      sortFns,
      sortedRowModel: createSortedRowModel(),
    })
    const selSortTable = constructTable({
      features: groupSortSelectFeatures,
      data: [
        { dept: 'Eng', score: 10 },
        { dept: 'Eng', score: 30 },
        { dept: 'Eng', score: 20 },
      ],
      columns: [
        { id: 'dept', accessorKey: 'dept' },
        {
          id: 'score',
          accessorKey: 'score',
          aggregationFn: 'sum',
          sortFn: 'basic',
        },
      ],
      enableMultiRowSelection: false,
      initialState: {
        grouping: ['dept'],
        sorting: [{ id: 'score', desc: false }],
        expanded: {},
      },
    })
    selSortTable.toggleAllPageRowsSelected(true)
    expect(selSortTable.store.state.rowSelection).toEqual({ '1': true })
    expect(selSortTable.store.state.rowSelection['2']).toBeUndefined()
    expect(
      selSortTable
        .getSelectedRowModel()
        .rows.map((r) => [r.id, r.original.score]),
    ).toEqual([['1', 30]])
  })

  it('58. Commit 6 aggregation cache preservation across harmless inline-columns re-renders and strict invalidation on behavioral/non-plain changes', () => {
    interface AggCacheRow {
      id: string
      region: string
      dept: string
      status: string
      team: string
      salary: number
      altSalary: number
      age: number
      score: number
      subRows?: Array<AggCacheRow>
    }

    const aggCacheFeatures = testFeatures({
      aggregationFns,
      columnFilteringFeature,
      columnGroupingFeature,
      expandedRowModel: createExpandedRowModel(),
      filterFns,
      filteredRowModel: createFilteredRowModel(),
      groupedRowModel: createGroupedRowModel(),
      rowAggregationFeature,
      rowExpandingFeature,
      rowSortingFeature,
      sortFns,
      sortedRowModel: createSortedRowModel(),
    })

    // 1) Harmless inline columns reuse = 0 leaf reads (Proxy counter)
    let leafReads = 0
    const wrapTracked = (row: AggCacheRow): AggCacheRow =>
      new Proxy(row, {
        get(target, prop) {
          if (typeof prop === 'string') {
            leafReads++
            return (target as unknown as Record<string, unknown>)[prop]
          }
          return Reflect.get(target, prop)
        },
      })

    const rawAggRows: Array<AggCacheRow> = Array.from(
      { length: 16 },
      (_, i) => ({
        id: `r-${i}`,
        region: i < 8 ? 'NA' : 'EU',
        dept: i % 8 < 4 ? 'Eng' : 'Ops',
        status: i % 4 < 2 ? 'Active' : 'Leave',
        team: `T${i % 3}`,
        salary: (i + 1) * 100,
        altSalary: (16 - i) * 50,
        age: 20 + (i % 4) * 5,
        score: (i + 1) * 10,
      }),
    )
    const trackedRows = rawAggRows.map(wrapTracked)

    const makeAggCols = (opts?: {
      headerSuffix?: string
      salaryKey?: 'salary' | 'altSalary'
      salaryAccessorFn?: (row: AggCacheRow) => number
      salaryAgg?: 'sum' | 'max'
      teamMultiAgg?: ReadonlyArray<'unique' | 'uniqueCount' | 'count'>
      salaryDescS?: 'sum' | 'max'
      omitSalary?: boolean
    }): Array<ColumnDef<typeof aggCacheFeatures, AggCacheRow, unknown>> => {
      const sfx = opts?.headerSuffix ?? ''
      const cols: Array<
        ColumnDef<typeof aggCacheFeatures, AggCacheRow, unknown>
      > = [
        {
          id: 'region',
          header: `Region${sfx}`,
          accessorKey: 'region',
          filterFn: 'equalsString',
        },
        { id: 'dept', header: `Dept${sfx}`, accessorKey: 'dept' },
        { id: 'status', header: `Status${sfx}`, accessorKey: 'status' },
        {
          id: 'age',
          header: `Age${sfx}`,
          accessorKey: 'age',
          aggregationFn: 'mean',
        },
        {
          id: 'score',
          header: `Score${sfx}`,
          accessorKey: 'score',
          aggregationFn: 'max',
        },
        {
          id: 'teamCount',
          header: `TeamCount${sfx}`,
          accessorKey: 'team',
          aggregationFn: 'uniqueCount',
        },
        {
          id: 'teamList',
          header: `TeamList${sfx}`,
          accessorKey: 'team',
          aggregationFn: 'unique',
        },
        {
          id: 'teamMulti',
          header: `TeamMulti${sfx}`,
          accessorKey: 'team',
          aggregationFn: opts?.teamMultiAgg
            ? [...opts.teamMultiAgg]
            : ['unique', 'uniqueCount'],
        },
        {
          id: 'salaryDescMulti',
          header: `SalaryDescMulti${sfx}`,
          accessorKey: 'salary',
          aggregationFn: [
            { id: 's', aggregationFn: opts?.salaryDescS ?? 'sum' },
            { id: 'm', aggregationFn: 'mean' },
          ],
        },
      ]
      if (!opts?.omitSalary) {
        if (opts?.salaryAccessorFn) {
          cols.push({
            id: 'salary',
            header: `Salary${sfx}`,
            accessorFn: opts.salaryAccessorFn,
            aggregationFn: opts.salaryAgg ?? 'sum',
            sortFn: 'basic',
          })
        } else {
          cols.push({
            id: 'salary',
            header: `Salary${sfx}`,
            accessorKey: opts?.salaryKey ?? 'salary',
            aggregationFn: opts?.salaryAgg ?? 'sum',
            sortFn: 'basic',
          })
        }
      }
      return cols
    }

    const aggTable = constructTable({
      features: aggCacheFeatures,
      data: trackedRows,
      getRowId: (row) => row.id,
      columns: makeAggCols(),
      initialState: {
        grouping: ['region', 'dept', 'status'],
        sorting: [{ id: 'salary', desc: true }],
        expanded: { 'region:EU': true },
      },
    })

    const aggColIds = [
      'salary',
      'age',
      'score',
      'teamCount',
      'teamList',
      'teamMulti',
      'salaryDescMulti',
    ] as const

    const readAllAggs = (
      row: Row<typeof aggCacheFeatures, AggCacheRow>,
    ): Array<unknown> => aggColIds.map((id) => row.getValue(id))

    const grouped1 = aggTable.getGroupedRowModel()
    const sorted1 = aggTable.getSortedRowModel()
    const groupedNA = grouped1.rows[0]!
    const groupedEU = grouped1.rows[1]!
    const groupedEUOps = groupedEU.subRows[1]!
    const sortedEU = sorted1.rows[0]!
    const sortedEUOps = sortedEU.subRows[0]!
    expect(groupedEU.id).toBe('region:EU')
    expect(sortedEU.id).toBe('region:EU')
    expect(sortedEU).not.toBe(groupedEU)
    expect(sortedEUOps.id).toBe('region:EU>dept:Ops')
    expect(sortedEUOps).not.toBe(groupedEUOps)

    const euVals1 = readAllAggs(groupedEU)
    const euOpsVals1 = readAllAggs(groupedEUOps)
    const sortedEuVals1 = readAllAggs(sortedEU)
    const sortedEuOpsVals1 = readAllAggs(sortedEUOps)
    // Populate NA hierarchical aggPartialCache without touching NA>Eng's _aggregationValuesCache directly
    expect(groupedNA.getValue('age')).toBe(27.5)
    expect(groupedNA.getValue('teamCount')).toBe(3)

    const footerSalary1 = aggTable.getColumn('salary')!.getAggregationValue()
    const footerAge1 = aggTable.getColumn('age')!.getAggregationValue()
    const footerTeamMulti1 = aggTable
      .getColumn('teamMulti')!
      .getAggregationValue()
    const footerSalaryMulti1 = aggTable
      .getColumn('salaryDescMulti')!
      .getAggregationValue()

    expect(euVals1).toEqual([
      10000,
      27.5,
      160,
      3,
      ['T2', 'T0', 'T1'],
      { unique: ['T2', 'T0', 'T1'], uniqueCount: 3 },
      { s: 10000, m: 1250 },
    ])
    expect(euOpsVals1).toEqual([
      5800,
      27.5,
      160,
      3,
      ['T0', 'T1', 'T2'],
      { unique: ['T0', 'T1', 'T2'], uniqueCount: 3 },
      { s: 5800, m: 1450 },
    ])
    expect(sortedEuVals1).toEqual(euVals1)
    expect(sortedEuOpsVals1).toEqual(euOpsVals1)
    expect(footerSalary1).toBe(13600)
    expect(footerAge1).toBe(27.5)
    expect(footerTeamMulti1).toEqual({
      unique: ['T0', 'T1', 'T2'],
      uniqueCount: 3,
    })
    expect(footerSalaryMulti1).toEqual({ s: 13600, m: 850 })
    expect(leafReads).toBeGreaterThan(0)

    // Reset read counter & pass fresh inline columns (changed headers + fresh inline multi-agg arrays/descriptors)
    leafReads = 0
    aggTable.setOptions((prev) => ({
      ...prev,
      columns: makeAggCols({ headerSuffix: ' v2' }),
    }))
    expect(aggTable.getGroupedRowModel()).toBe(grouped1)
    expect(aggTable.getSortedRowModel()).toBe(sorted1)
    expect(readAllAggs(groupedEU)).toEqual(euVals1)
    expect(readAllAggs(groupedEUOps)).toEqual(euOpsVals1)
    expect(readAllAggs(sortedEU)).toEqual(sortedEuVals1)
    expect(readAllAggs(sortedEUOps)).toEqual(sortedEuOpsVals1)
    // Unvisited child hits preserved aggPartialCache directly with 0 leaf reads
    expect(groupedNA.subRows[0]!.getValue('age')).toBe(27.5)
    expect(groupedNA.subRows[0]!.getValue('teamCount')).toBe(3)
    expect(aggTable.getColumn('salary')!.getAggregationValue()).toBe(13600)
    expect(aggTable.getColumn('age')!.getAggregationValue()).toBe(27.5)
    expect(aggTable.getColumn('teamMulti')!.getAggregationValue()).toEqual({
      unique: ['T0', 'T1', 'T2'],
      uniqueCount: 3,
    })
    expect(aggTable.getColumn('salaryDescMulti')!.getAggregationValue()).toEqual(
      { s: 13600, m: 850 },
    )
    expect(leafReads).toBe(0)

    // Explicit { rows: subset } returns subset value without polluting cached full-table footer value
    const subsetRows = aggTable.getCoreRowModel().rows.slice(0, 2)
    expect(
      aggTable.getColumn('salary')!.getAggregationValue({ rows: subsetRows }),
    ).toBe(300)
    leafReads = 0
    expect(aggTable.getColumn('salary')!.getAggregationValue()).toBe(13600)
    expect(leafReads).toBe(0)

    // 2) All behavioral invalidations recompute cleanly
    // 2a) Stale held Column ref vs fresh table.getColumn(id) (no cache collision)
    const staleSalaryCol = aggTable.getColumn('salary')!
    expect(staleSalaryCol.getAggregationValue()).toBe(13600)
    aggTable.setOptions((prev) => ({
      ...prev,
      columns: makeAggCols({ salaryAgg: 'max' }),
    }))
    const freshMaxSalaryCol = aggTable.getColumn('salary')!
    expect(freshMaxSalaryCol).not.toBe(staleSalaryCol)
    expect(freshMaxSalaryCol.getAggregationValue()).toBe(1600)
    // Stale held Column ref computes with its own 'sum' def under its own cache owner without colliding with table cache
    expect(staleSalaryCol.getAggregationValue()).toBe(13600)
    expect(freshMaxSalaryCol.getAggregationValue()).toBe(1600)

    // 2b) Swap accessorKey (salary -> altSalary)
    aggTable.setOptions((prev) => ({
      ...prev,
      columns: makeAggCols({ salaryKey: 'altSalary' }),
    }))
    expect(aggTable.getColumn('salary')!.getAggregationValue()).toBe(6800)
    expect(
      aggTable
        .getGroupedRowModel()
        .rows.find((r) => r.id === 'region:EU')!
        .getValue('salary'),
    ).toBe(1800)

    // 2c) Switch to accessorFn and then to a different accessorFn
    aggTable.setOptions((prev) => ({
      ...prev,
      columns: makeAggCols({ salaryAccessorFn: (r) => r.salary * 2 }),
    }))
    expect(aggTable.getColumn('salary')!.getAggregationValue()).toBe(27200)
    expect(
      aggTable
        .getGroupedRowModel()
        .rows.find((r) => r.id === 'region:EU')!
        .getValue('salary'),
    ).toBe(20000)

    aggTable.setOptions((prev) => ({
      ...prev,
      columns: makeAggCols({ salaryAccessorFn: (r) => r.salary * 3 }),
    }))
    expect(aggTable.getColumn('salary')!.getAggregationValue()).toBe(40800)
    expect(
      aggTable
        .getGroupedRowModel()
        .rows.find((r) => r.id === 'region:EU')!
        .getValue('salary'),
    ).toBe(30000)

    // 2c) Swap aggregationFn ('sum' -> 'max', multi-agg array & descriptor mutations)
    aggTable.setOptions((prev) => ({
      ...prev,
      columns: makeAggCols({
        salaryAgg: 'max',
        teamMultiAgg: ['unique', 'count'],
        salaryDescS: 'max',
      }),
    }))
    const euAfterAggSwap = aggTable
      .getGroupedRowModel()
      .rows.find((r) => r.id === 'region:EU')!
    expect(euAfterAggSwap.getValue('salary')).toBe(1600)
    expect(aggTable.getColumn('salary')!.getAggregationValue()).toBe(1600)
    expect(euAfterAggSwap.getValue('teamMulti')).toEqual({
      unique: ['T2', 'T0', 'T1'],
      count: 8,
    })
    expect(aggTable.getColumn('teamMulti')!.getAggregationValue()).toEqual({
      unique: ['T0', 'T1', 'T2'],
      count: 16,
    })
    expect(euAfterAggSwap.getValue('salaryDescMulti')).toEqual({
      s: 1600,
      m: 1250,
    })
    expect(aggTable.getColumn('salaryDescMulti')!.getAggregationValue()).toEqual(
      { s: 1600, m: 850 },
    )

    // 2d) Remove column and re-add same id with different accessorKey & aggregationFn
    aggTable.setOptions((prev) => ({
      ...prev,
      columns: makeAggCols({ omitSalary: true }),
    }))
    expect(aggTable.getGroupedRowModel().rows[0]!.getValue('salary')).toBeUndefined()
    aggTable.setOptions((prev) => ({
      ...prev,
      columns: makeAggCols({ salaryKey: 'altSalary', salaryAgg: 'max' }),
    }))
    expect(aggTable.getColumn('salary')!.getAggregationValue()).toBe(800)
    expect(
      aggTable
        .getGroupedRowModel()
        .rows.find((r) => r.id === 'region:EU')!
        .getValue('salary'),
    ).toBe(400)

    // 2e) Swap data and change columnFilters (updates preGroupedRowModel & footer cache)
    aggTable.setOptions((prev) => ({
      ...prev,
      columns: makeAggCols(),
    }))
    expect(aggTable.getColumn('salary')!.getAggregationValue()).toBe(13600)
    aggTable.setColumnFilters([{ id: 'region', value: 'NA' }])
    expect(aggTable.getColumn('salary')!.getAggregationValue()).toBe(3600)
    expect(aggTable.getGroupedRowModel().rows.length).toBe(1)
    expect(aggTable.getGroupedRowModel().rows[0]!.getValue('salary')).toBe(3600)
    aggTable.setColumnFilters([])
    expect(aggTable.getColumn('salary')!.getAggregationValue()).toBe(13600)

    const bumpedRows = rawAggRows.map((r, i) =>
      i === 0 ? { ...r, salary: r.salary + 1000 } : r,
    )
    aggTable.setOptions((prev) => ({ ...prev, data: bumpedRows }))
    expect(aggTable.getColumn('salary')!.getAggregationValue()).toBe(14600)
    expect(
      aggTable
        .getGroupedRowModel()
        .rows.find((r) => r.id === 'region:NA')!
        .getValue('salary'),
    ).toBe(4600)

    // 2f) Swap maxAggregationDepth (0 -> 1) on tree dataset with nested subRows
    const depthTreeData: Array<AggCacheRow> = [
      {
        id: 'p0',
        region: 'NA',
        dept: 'Eng',
        status: 'Active',
        team: 'T0',
        salary: 100,
        altSalary: 0,
        age: 30,
        score: 10,
        subRows: [
          {
            id: 'p0-c0',
            region: 'NA',
            dept: 'Eng',
            status: 'Active',
            team: 'T0',
            salary: 10,
            altSalary: 0,
            age: 20,
            score: 1,
          },
          {
            id: 'p0-c1',
            region: 'NA',
            dept: 'Eng',
            status: 'Active',
            team: 'T0',
            salary: 20,
            altSalary: 0,
            age: 22,
            score: 2,
          },
        ],
      },
      {
        id: 'p1',
        region: 'NA',
        dept: 'Eng',
        status: 'Active',
        team: 'T1',
        salary: 200,
        altSalary: 0,
        age: 40,
        score: 20,
        subRows: [
          {
            id: 'p1-c0',
            region: 'NA',
            dept: 'Eng',
            status: 'Active',
            team: 'T1',
            salary: 30,
            altSalary: 0,
            age: 24,
            score: 3,
          },
          {
            id: 'p1-c1',
            region: 'NA',
            dept: 'Eng',
            status: 'Active',
            team: 'T1',
            salary: 40,
            altSalary: 0,
            age: 26,
            score: 4,
          },
        ],
      },
    ]
    const makeDepthCols = (
      maxAggregationDepth: number,
    ): Array<ColumnDef<typeof aggCacheFeatures, AggCacheRow, unknown>> => [
      { id: 'region', accessorKey: 'region' },
      {
        id: 'salary',
        accessorKey: 'salary',
        aggregationFn: 'sum',
        maxAggregationDepth,
      },
    ]
    const depthTable = constructTable({
      features: aggCacheFeatures,
      data: depthTreeData,
      getRowId: (row) => row.id,
      getSubRows: (row) => row.subRows,
      columns: makeDepthCols(0),
      initialState: { grouping: ['region'] },
    })
    expect(depthTable.getGroupedRowModel().rows[0]!.getValue('salary')).toBe(
      300,
    )
    expect(depthTable.getColumn('salary')!.getAggregationValue()).toBe(300)
    depthTable.setOptions((prev) => ({
      ...prev,
      columns: makeDepthCols(1),
    }))
    expect(depthTable.getGroupedRowModel().rows[0]!.getValue('salary')).toBe(
      100,
    )
    expect(depthTable.getColumn('salary')!.getAggregationValue()).toBe(100)

    // 2g) Swap defaultColumn (aggregationFn) & swap custom aggregationFns registry
    const defColTable = constructTable({
      features: aggCacheFeatures,
      data: rawAggRows.slice(0, 4),
      columns: [
        { id: 'region', accessorKey: 'region' },
        { id: 'salary', accessorKey: 'salary' },
      ],
      defaultColumn: { aggregationFn: 'sum' },
      initialState: { grouping: ['region'] },
    })
    expect(defColTable.getGroupedRowModel().rows[0]!.getValue('salary')).toBe(
      1000,
    )
    expect(defColTable.getColumn('salary')!.getAggregationValue()).toBe(1000)
    defColTable.setOptions((prev) => ({
      ...prev,
      defaultColumn: { aggregationFn: 'max' },
    }))
    expect(defColTable.getGroupedRowModel().rows[0]!.getValue('salary')).toBe(
      400,
    )
    expect(defColTable.getColumn('salary')!.getAggregationValue()).toBe(400)

    const customRegFeatures = testFeatures({
      aggregationFns: {
        customAgg: {
          aggregate: ({ rows, getValue }) =>
            rows.reduce((acc, r) => acc + Number(getValue(r)), 0),
        },
      },
      columnGroupingFeature,
      groupedRowModel: createGroupedRowModel(),
      rowAggregationFeature,
    })
    const regTable = constructTable({
      features: customRegFeatures,
      data: rawAggRows.slice(0, 4),
      columns: [
        { id: 'region', accessorKey: 'region' },
        { id: 'salary', accessorKey: 'salary', aggregationFn: 'customAgg' },
      ],
      initialState: { grouping: ['region'] },
    })
    expect(regTable.getGroupedRowModel().rows[0]!.getValue('salary')).toBe(1000)
    expect(regTable.getColumn('salary')!.getAggregationValue()).toBe(1000)
    regTable._rowModelFns.aggregationFns = {
      customAgg: {
        aggregate: ({ rows, getValue }) =>
          rows.reduce((acc, r) => Math.max(acc, Number(getValue(r))), 0),
      },
    }
    expect(regTable.getGroupedRowModel().rows[0]!.getValue('salary')).toBe(400)
    expect(regTable.getColumn('salary')!.getAggregationValue()).toBe(400)

    // 3) Strict non-plain / _valuesCache, custom row.getValue, and custom table.getColumn invalidation
    // 3a) Seeded coreRow0._valuesCache invalidates cleanly on harmless inline columns update
    const vcRows: Array<AggCacheRow> = [
      {
        id: 'vc-0',
        region: 'NA',
        dept: 'Eng',
        status: 'Active',
        team: 'T0',
        salary: 100,
        altSalary: 500,
        age: 20,
        score: 10,
      },
      {
        id: 'vc-1',
        region: 'NA',
        dept: 'Eng',
        status: 'Active',
        team: 'T1',
        salary: 200,
        altSalary: 600,
        age: 30,
        score: 20,
      },
      {
        id: 'vc-2',
        region: 'NA',
        dept: 'Ops',
        status: 'Active',
        team: 'T2',
        salary: 300,
        altSalary: 700,
        age: 40,
        score: 30,
      },
      {
        id: 'vc-3',
        region: 'EU',
        dept: 'Eng',
        status: 'Active',
        team: 'T0',
        salary: 400,
        altSalary: 800,
        age: 50,
        score: 40,
      },
    ]
    const makeVcCols = (
      header: string,
    ): Array<ColumnDef<typeof aggCacheFeatures, AggCacheRow, unknown>> => [
      { id: 'region', header, accessorKey: 'region' },
      { id: 'dept', header, accessorKey: 'dept' },
      {
        id: 'salary',
        header,
        accessorKey: 'salary',
        aggregationFn: 'sum',
      },
      {
        id: 'age',
        header,
        accessorKey: 'age',
        aggregationFn: 'mean',
      },
    ]
    const vcTable = constructTable({
      features: aggCacheFeatures,
      data: vcRows,
      getRowId: (row) => row.id,
      columns: makeVcCols('v1'),
      initialState: { grouping: ['region', 'dept'] },
    })
    const vcCoreRow0 = vcTable.getCoreRowModel().rows[0]!
    // Establish columnsVersion = 1 on coreRow0 before seeding _valuesCache
    void vcCoreRow0.getValue('salary')
    vcCoreRow0._valuesCache.salary = 999999
    vcCoreRow0._valuesCache.age = 900

    const vcGrouped1 = vcTable.getGroupedRowModel()
    const vcNA = vcGrouped1.rows[0]!
    const vcNAEng = vcNA.subRows[0]!
    expect(vcNA.getValue('salary')).toBe(1000499)
    expect(vcNAEng.getValue('salary')).toBe(1000199)
    expect(vcTable.getColumn('salary')!.getAggregationValue()).toBe(1000899)
    expect(vcNA.getValue('age')).toBe((900 + 30 + 40) / 3)
    expect(vcTable.getColumn('age')!.getAggregationValue()).toBe(255)

    // Header-only inline columns update bumps columnsVersion -> invalidates _valuesCache & strict agg caches
    vcTable.setOptions((prev) => ({ ...prev, columns: makeVcCols('v2') }))
    expect(vcNA.getValue('salary')).toBe(600)
    expect(vcNAEng.getValue('salary')).toBe(300)
    expect(vcTable.getColumn('salary')!.getAggregationValue()).toBe(1000)
    expect(vcNA.getValue('age')).toBe(30)
    expect(vcTable.getColumn('age')!.getAggregationValue()).toBe(35)

    // 3b) Custom row.getValue override invalidates cleanly on inline columns update
    const customRowValTable = constructTable({
      features: aggCacheFeatures,
      data: vcRows.slice(0, 3),
      getRowId: (row) => row.id,
      columns: makeVcCols('v1'),
      initialState: { grouping: ['region'] },
    })
    let rowMult = 10
    const customValRow0 = customRowValTable.getCoreRowModel().rows[0]!
    const origRowGetVal = customValRow0.getValue
    customValRow0.getValue = (<TValue>(colId: string) =>
      (colId === 'salary'
        ? customValRow0.original.salary * rowMult
        : origRowGetVal.call(customValRow0, colId)) as TValue)
    const crvGroup = customRowValTable.getGroupedRowModel().rows[0]!
    expect(crvGroup.getValue('salary')).toBe(1500)
    expect(customRowValTable.getColumn('salary')!.getAggregationValue()).toBe(
      1500,
    )
    rowMult = 100
    customRowValTable.setOptions((prev) => ({
      ...prev,
      columns: makeVcCols('v2'),
    }))
    expect(crvGroup.getValue('salary')).toBe(10500)
    expect(customRowValTable.getColumn('salary')!.getAggregationValue()).toBe(
      10500,
    )

    // 3c) Custom table.getColumn override does not leak stale grouped or footer cache
    const makeCustomColCols = (
      header: string,
    ): Array<ColumnDef<typeof aggCacheFeatures, AggCacheRow, unknown>> => [
      { id: 'region', header, accessorKey: 'region' },
      { id: 'salary', header, accessorKey: 'salary', aggregationFn: 'sum' },
      {
        id: 'altSalary',
        header,
        accessorKey: 'altSalary',
        aggregationFn: 'sum',
      },
    ]
    const customColTable = constructTable({
      features: aggCacheFeatures,
      data: vcRows.slice(0, 2),
      getRowId: (row) => row.id,
      columns: makeCustomColCols('v1'),
      initialState: { grouping: ['region'] },
    })
    let redirectSalaryToAlt = false
    const origGetCol = customColTable.getColumn
    customColTable.getColumn = (colId) =>
      origGetCol.call(
        customColTable,
        colId === 'salary' && redirectSalaryToAlt ? 'altSalary' : colId,
      )
    const customColGroup = customColTable.getGroupedRowModel().rows[0]!
    expect(customColGroup.getValue('salary')).toBe(300)
    expect(customColTable.getColumn('salary')!.getAggregationValue()).toBe(300)

    redirectSalaryToAlt = true
    expect(customColGroup.getValue('salary')).toBe(1100)
    expect(customColTable.getColumn('salary')!.getAggregationValue()).toBe(1100)

    redirectSalaryToAlt = false
    customColTable.setOptions((prev) => ({
      ...prev,
      columns: makeCustomColCols('v2'),
    }))
    expect(customColGroup.getValue('salary')).toBe(300)
    expect(customColTable.getColumn('salary')!.getAggregationValue()).toBe(300)

    // 4) [BLOCKER-B1]: Grouping column non-plain invalidation across inline columns updates & custom table.getColumn
    interface B1Row {
      id: string
      region: string
      dept: string
    }
    const b1Data: Array<B1Row> = [
      { id: '0', region: 'NA', dept: 'Eng' },
      { id: '1', region: 'NA', dept: 'Ops' },
    ]
    const makeB1Cols = (
      header: string,
    ): Array<ColumnDef<typeof aggCacheFeatures, B1Row, unknown>> => [
      { id: 'region', header, accessorKey: 'region' },
      { id: 'dept', header, accessorKey: 'dept' },
    ]

    // 4a) Grouping column _valuesCache override on coreRow0 invalidates on v1 -> v2 header-only inline columns update
    const b1aTable = constructTable({
      features: aggCacheFeatures,
      data: b1Data,
      getRowId: (row) => row.id,
      columns: makeB1Cols('v1'),
      initialState: { grouping: ['region'] },
    })
    const b1aCore0 = b1aTable.getCoreRowModel().rows[0]!
    void b1aCore0.getValue('region')
    b1aCore0._valuesCache.region = 'MARS'
    const b1aGrouped1 = b1aTable.getGroupedRowModel()
    expect(b1aGrouped1.rows.map((r) => r.id)).toEqual([
      'region:MARS',
      'region:NA',
    ])
    b1aTable.setOptions((prev) => ({ ...prev, columns: makeB1Cols('v2') }))
    const b1aGrouped2 = b1aTable.getGroupedRowModel()
    expect(b1aGrouped2).not.toBe(b1aGrouped1)
    expect(b1aGrouped2.rows.map((r) => r.id)).toEqual(['region:NA'])
    expect(b1aGrouped2.rows[0]!.subRows.length).toBe(2)

    // 4b) Grouping column with getGroupingValue + pre-written coreRow0._groupingValuesCache.region = 'MARS'
    const stableRegionGrouping = (row: B1Row) => row.region
    const makeB1bCols = (
      header: string,
    ): Array<ColumnDef<typeof aggCacheFeatures, B1Row, unknown>> => [
      {
        id: 'region',
        header,
        accessorKey: 'region',
        getGroupingValue: stableRegionGrouping,
      },
      { id: 'dept', header, accessorKey: 'dept' },
    ]
    const b1bTable = constructTable({
      features: aggCacheFeatures,
      data: b1Data,
      getRowId: (row) => row.id,
      columns: makeB1bCols('v1'),
      initialState: { grouping: ['region'] },
    })
    const b1bCore0 = b1bTable.getCoreRowModel().rows[0]!
    void b1bCore0.getGroupingValue('region')
    b1bCore0._groupingValuesCache.region = 'MARS'
    const b1bGrouped1 = b1bTable.getGroupedRowModel()
    expect(b1bGrouped1.rows.map((r) => r.id)).toEqual([
      'region:MARS',
      'region:NA',
    ])
    b1bTable.setOptions((prev) => ({ ...prev, columns: makeB1bCols('v2') }))
    const b1bGrouped2 = b1bTable.getGroupedRowModel()
    expect(b1bGrouped2).not.toBe(b1bGrouped1)
    expect(b1bGrouped2.rows.map((r) => r.id)).toEqual(['region:NA'])
    expect(b1bGrouped2.rows[0]!.subRows.length).toBe(2)

    // 4c) Grouping column custom coreRow0.getValue (v1 -> 'MARS', v2 -> 'NA')
    const b1cTable = constructTable({
      features: aggCacheFeatures,
      data: b1Data,
      getRowId: (row) => row.id,
      columns: makeB1Cols('v1'),
      initialState: { grouping: ['region'] },
    })
    let b1cRegionVal = 'MARS'
    const b1cCore0 = b1cTable.getCoreRowModel().rows[0]!
    const origB1cGetVal = b1cCore0.getValue
    b1cCore0.getValue = (<TValue>(colId: string) =>
      (colId === 'region'
        ? b1cRegionVal
        : origB1cGetVal.call(b1cCore0, colId)) as TValue)
    const b1cGrouped1 = b1cTable.getGroupedRowModel()
    expect(b1cGrouped1.rows.map((r) => r.id)).toEqual([
      'region:MARS',
      'region:NA',
    ])
    b1cRegionVal = 'NA'
    b1cTable.setOptions((prev) => ({ ...prev, columns: makeB1Cols('v2') }))
    const b1cGrouped2 = b1cTable.getGroupedRowModel()
    expect(b1cGrouped2).not.toBe(b1cGrouped1)
    expect(b1cGrouped2.rows.map((r) => r.id)).toEqual(['region:NA'])
    expect(b1cGrouped2.rows[0]!.subRows.length).toBe(2)

    // 4d) Custom table.getColumn dynamically redirecting grouping column 'region' -> 'dept'
    const b1dTable = constructTable({
      features: aggCacheFeatures,
      data: b1Data,
      getRowId: (row) => row.id,
      columns: makeB1Cols('v1'),
      initialState: { grouping: ['region'] },
    })
    let redirectRegionToDept = false
    const origB1dGetCol = b1dTable.getColumn
    b1dTable.getColumn = (colId) =>
      origB1dGetCol.call(
        b1dTable,
        colId === 'region' && redirectRegionToDept ? 'dept' : colId,
      )
    const b1dGrouped1 = b1dTable.getGroupedRowModel()
    expect(b1dGrouped1.rows.map((r) => r.id)).toEqual(['region:NA'])
    // Stable ref when redirect target has not changed
    expect(b1dTable.getGroupedRowModel()).toBe(b1dGrouped1)

    // Flipping redirect WITHOUT updating columns must invalidate immediately & group by 'dept'
    redirectRegionToDept = true
    const b1dGrouped2 = b1dTable.getGroupedRowModel()
    expect(b1dGrouped2).not.toBe(b1dGrouped1)
    expect(b1dGrouped2.rows.map((r) => r.id)).toEqual([
      'region:Eng',
      'region:Ops',
    ])
    expect(b1dTable.getGroupedRowModel()).toBe(b1dGrouped2)

    // Flipping back with inline columns update must also invalidate cleanly
    redirectRegionToDept = false
    b1dTable.setOptions((prev) => ({ ...prev, columns: makeB1Cols('v2') }))
    const b1dGrouped3 = b1dTable.getGroupedRowModel()
    expect(b1dGrouped3).not.toBe(b1dGrouped2)
    expect(b1dGrouped3.rows.map((r) => r.id)).toEqual(['region:NA'])

    // 5) [BLOCKER-B2]: Default/explicit 'auto' aggregationFn + coreRow0 non-plain invalidation
    interface AutoAggRow {
      id: string
      region: string
      val: number
    }
    // 5a) Unfiltered single row, default aggregationFn (undefined -> 'auto')
    const makeB2aCols = (
      header: string,
    ): Array<ColumnDef<typeof aggCacheFeatures, AutoAggRow, unknown>> => [
      { id: 'region', header, accessorKey: 'region' },
      { id: 'val', header, accessorKey: 'val' },
    ]
    const b2aTable = constructTable({
      features: aggCacheFeatures,
      data: [{ id: '0', region: 'NA', val: 100 }],
      getRowId: (row) => row.id,
      columns: makeB2aCols('v1'),
      initialState: { grouping: ['region'] },
    })
    const b2aCore0 = b2aTable.getCoreRowModel().rows[0]!
    void b2aCore0.getValue('val')
    b2aCore0._valuesCache.val = 'oops'
    const b2aGroupNA = b2aTable.getGroupedRowModel().rows[0]!
    expect(b2aGroupNA.getValue('val')).toBeUndefined()
    expect(b2aTable.getColumn('val')!.getAggregationValue()).toBeUndefined()

    b2aTable.setOptions((prev) => ({ ...prev, columns: makeB2aCols('v2') }))
    expect(b2aGroupNA.getValue('val')).toBe(100)
    expect(b2aTable.getColumn('val')!.getAggregationValue()).toBe(100)

    // 5b) coreRow0 filtered out by columnFilters + explicit 'auto' & descriptor [{ id: 'a', aggregationFn: 'auto' }]
    const makeB2bCols = (
      header: string,
    ): Array<ColumnDef<typeof aggCacheFeatures, AutoAggRow, unknown>> => [
      {
        id: 'region',
        header,
        accessorKey: 'region',
        filterFn: 'equalsString',
      },
      { id: 'val', header, accessorKey: 'val', aggregationFn: 'auto' },
      {
        id: 'valDesc',
        header,
        accessorKey: 'val',
        aggregationFn: [{ id: 'a', aggregationFn: 'auto' }],
      },
    ]
    const b2bTable = constructTable({
      features: aggCacheFeatures,
      data: [
        { id: '0', region: 'EU', val: 100 },
        { id: '1', region: 'NA', val: 200 },
      ],
      getRowId: (row) => row.id,
      columns: makeB2bCols('v1'),
      initialState: {
        grouping: ['region'],
        columnFilters: [{ id: 'region', value: 'NA' }],
      },
    })
    const b2bCore0 = b2bTable.getCoreRowModel().rows[0]!
    void b2bCore0.getValue('val')
    b2bCore0._valuesCache.val = new Date('2025-01-01')
    b2bCore0._valuesCache.valDesc = new Date('2025-01-01')
    const b2bGroupNA = b2bTable.getGroupedRowModel().rows[0]!
    expect(b2bGroupNA.id).toBe('region:NA')
    expect(b2bGroupNA.getValue('val')).toEqual([200, 200])
    expect(b2bTable.getColumn('val')!.getAggregationValue()).toEqual([200, 200])
    expect(b2bGroupNA.getValue('valDesc')).toEqual({ a: [200, 200] })
    expect(b2bTable.getColumn('valDesc')!.getAggregationValue()).toEqual({
      a: [200, 200],
    })

    b2bTable.setOptions((prev) => ({ ...prev, columns: makeB2bCols('v2') }))
    expect(b2bGroupNA.getValue('val')).toBe(200)
    expect(b2bTable.getColumn('val')!.getAggregationValue()).toBe(200)
    expect(b2bGroupNA.getValue('valDesc')).toEqual({ a: 200 })
    expect(b2bTable.getColumn('valDesc')!.getAggregationValue()).toEqual({
      a: 200,
    })

    // 6) [BLOCKER-B3]: Custom table.getColumn dynamic switching in 2-level grouping with mean / unique / uniqueCount
    interface B3Row {
      id: string
      region: string
      dept: string
      salary: number
      altSalary: number
      team: string
      altTeam: string
    }
    const b3Data: Array<B3Row> = [
      {
        id: '0',
        region: 'NA',
        dept: 'Eng',
        salary: 100,
        altSalary: 1000,
        team: 'A',
        altTeam: 'X',
      },
      {
        id: '1',
        region: 'NA',
        dept: 'Eng',
        salary: 300,
        altSalary: 3000,
        team: 'A',
        altTeam: 'Y',
      },
      {
        id: '2',
        region: 'NA',
        dept: 'Ops',
        salary: 500,
        altSalary: 5000,
        team: 'B',
        altTeam: 'Y',
      },
      {
        id: '3',
        region: 'NA',
        dept: 'Ops',
        salary: 700,
        altSalary: 7000,
        team: 'B',
        altTeam: 'Z',
      },
    ]
    const makeB3Cols = (
      header: string,
    ): Array<ColumnDef<typeof aggCacheFeatures, B3Row, unknown>> => [
      { id: 'region', header, accessorKey: 'region' },
      { id: 'dept', header, accessorKey: 'dept' },
      {
        id: 'salaryMean',
        header,
        accessorKey: 'salary',
        aggregationFn: 'mean',
      },
      {
        id: 'altSalaryMean',
        header,
        accessorKey: 'altSalary',
        aggregationFn: 'mean',
      },
      {
        id: 'teamUnique',
        header,
        accessorKey: 'team',
        aggregationFn: 'unique',
      },
      {
        id: 'altTeamUnique',
        header,
        accessorKey: 'altTeam',
        aggregationFn: 'unique',
      },
      {
        id: 'teamCount',
        header,
        accessorKey: 'team',
        aggregationFn: 'uniqueCount',
      },
      {
        id: 'altTeamCount',
        header,
        accessorKey: 'altTeam',
        aggregationFn: 'uniqueCount',
      },
    ]
    const b3Table = constructTable({
      features: aggCacheFeatures,
      data: b3Data,
      getRowId: (row) => row.id,
      columns: makeB3Cols('v1'),
      initialState: { grouping: ['region', 'dept'] },
    })
    let b3UseAlt = false
    const origB3GetCol = b3Table.getColumn
    b3Table.getColumn = (colId) => {
      const target =
        b3UseAlt && colId === 'salaryMean'
          ? 'altSalaryMean'
          : b3UseAlt && colId === 'teamUnique'
            ? 'altTeamUnique'
            : b3UseAlt && colId === 'teamCount'
              ? 'altTeamCount'
              : colId
      return origB3GetCol.call(b3Table, target)
    }
    const assertB3State = (alt: boolean) => {
      const gNA = b3Table.getGroupedRowModel().rows[0]!
      const gEng = gNA.subRows[0]!
      const gOps = gNA.subRows[1]!
      expect(gEng.getValue('salaryMean')).toBe(alt ? 2000 : 200)
      expect(gOps.getValue('salaryMean')).toBe(alt ? 6000 : 600)
      expect(gNA.getValue('salaryMean')).toBe(alt ? 4000 : 400)
      expect(b3Table.getColumn('salaryMean')!.getAggregationValue()).toBe(
        alt ? 4000 : 400,
      )
      expect(gEng.getValue('teamUnique')).toEqual(alt ? ['X', 'Y'] : ['A'])
      expect(gOps.getValue('teamUnique')).toEqual(alt ? ['Y', 'Z'] : ['B'])
      expect(gNA.getValue('teamUnique')).toEqual(
        alt ? ['X', 'Y', 'Z'] : ['A', 'B'],
      )
      expect(b3Table.getColumn('teamUnique')!.getAggregationValue()).toEqual(
        alt ? ['X', 'Y', 'Z'] : ['A', 'B'],
      )
      expect(gEng.getValue('teamCount')).toBe(alt ? 2 : 1)
      expect(gOps.getValue('teamCount')).toBe(alt ? 2 : 1)
      expect(gNA.getValue('teamCount')).toBe(alt ? 3 : 2)
      expect(b3Table.getColumn('teamCount')!.getAggregationValue()).toBe(
        alt ? 3 : 2,
      )
    }

    assertB3State(false)
    b3UseAlt = true
    assertB3State(true)
    b3Table.setOptions((prev) => ({ ...prev, columns: makeB3Cols('v2') }))
    assertB3State(true)
    b3UseAlt = false
    assertB3State(false)
    b3UseAlt = true
    b3Table.setOptions((prev) => ({ ...prev, columns: makeB3Cols('v3') }))
    assertB3State(true)

    // 7) [MAJOR-B4] child subGroup.getValue override + [MAJOR-A1] display column getCanGlobalFilter short-circuit
    interface B4Row {
      id: string
      region: string
      dept: string
      age: number
      team: string
    }
    const b4Data: Array<B4Row> = [
      { id: '0', region: 'NA', dept: 'Eng', age: 10, team: 'A' },
      { id: '1', region: 'NA', dept: 'Eng', age: 30, team: 'A' },
      { id: '2', region: 'NA', dept: 'Ops', age: 50, team: 'B' },
      { id: '3', region: 'NA', dept: 'Ops', age: 70, team: 'B' },
    ]
    const makeB4Cols = (
      header: string,
    ): Array<ColumnDef<typeof aggCacheFeatures, B4Row, unknown>> => [
      { id: 'region', header, accessorKey: 'region' },
      { id: 'dept', header, accessorKey: 'dept' },
      { id: 'age', header, accessorKey: 'age', aggregationFn: 'mean' },
      { id: 'team', header, accessorKey: 'team', aggregationFn: 'uniqueCount' },
    ]
    const b4Table = constructTable({
      features: aggCacheFeatures,
      data: b4Data,
      getRowId: (row) => row.id,
      columns: makeB4Cols('v1'),
      initialState: { grouping: ['region', 'dept'] },
    })
    const b4NA = b4Table.getGroupedRowModel().rows[0]!
    const b4Eng = b4NA.subRows[0]!
    let subOverrideCalls = 0
    const origB4SubGetVal = b4Eng.getValue
    b4Eng.getValue = (<TValue>(colId: string) => {
      if (colId === 'age' || colId === 'team') subOverrideCalls++
      return origB4SubGetVal.call(b4Eng, colId) as TValue
    })
    expect(b4NA.getValue('age')).toBe(40)
    expect(b4NA.getValue('team')).toBe(2)
    expect(subOverrideCalls).toBe(2)

    // Parent MUST NOT have been marked plain; header-only inline columns update must recompute fresh values
    b4Data[0]!.age = 170
    b4Data[0]!.team = 'C'
    b4Table.setOptions((prev) => ({ ...prev, columns: makeB4Cols('v2') }))
    expect(b4NA.getValue('age')).toBe(80)
    expect(b4NA.getValue('team')).toBe(3)
    expect(subOverrideCalls).toBe(4)

    // [MAJOR-A1]: Display column (no accessorKey/accessorFn) MUST short-circuit before options.getColumnCanGlobalFilter
    const a1Features = testFeatures({
      columnFilteringFeature,
      filterFns,
      filteredRowModel: createFilteredRowModel(),
      globalFilteringFeature,
    })
    let canGlobalFilterCalls = 0
    const a1Table = constructTable({
      features: a1Features,
      data: [{ name: 'Alice' }],
      columns: [
        { id: 'actions', header: 'Actions' },
        { id: 'name', accessorKey: 'name' },
      ],
      getColumnCanGlobalFilter: (col) => {
        canGlobalFilterCalls++
        return col.id === 'name'
      },
    })
    expect(a1Table.getColumn('actions')!.getCanGlobalFilter()).toBe(false)
    expect(canGlobalFilterCalls).toBe(0)
    expect(a1Table.getColumn('name')!.getCanGlobalFilter()).toBe(true)
    expect(canGlobalFilterCalls).toBe(1)
  })

  it('59. Step 2 linear grouped aggregation sweep (sum/mean/uniqueCount/unique) & Float64 median parity, per-group eligibility, bailouts, and invalidation', () => {
    interface SweepRow {
      id: string
      region: string
      dept: string
      status: string
      keep: string
      sumVal: unknown
      altSum: number
      meanVal: unknown
      altMean: number
      uniqVal: unknown
      altUniq: string
      subRows?: Array<SweepRow>
    }

    const sweepFeatures = testFeatures({
      aggregationFns,
      columnFilteringFeature,
      columnGroupingFeature,
      expandedRowModel: createExpandedRowModel(),
      filterFns,
      filteredRowModel: createFilteredRowModel(),
      groupedRowModel: createGroupedRowModel(),
      rowAggregationFeature,
      rowExpandingFeature,
    })

    const assertValueEqual = (actual: unknown, expected: unknown) => {
      if (typeof expected === 'number' && Number.isNaN(expected)) {
        expect(Number.isNaN(actual)).toBe(true)
      } else {
        expect(actual).toEqual(expected)
      }
    }

    // 1) Exact parity across all 4 swept aggregations on N = 1200 (>= 1024) 3-level flat rows vs accessorFn oracle
    const meanSym = Symbol('mean-sym')
    const objA = { tag: 'A' }
    const objB = { tag: 'B' }
    const regions = ['R0', 'R1', 'R2'] as const
    const depts = ['D0', 'D1'] as const
    const statuses = ['S0', 'S1'] as const

    const buildSweepRows = (count: number, includeNulls: boolean): Array<SweepRow> => {
      const out = new Array<SweepRow>(count)
      for (let i = 0; i < count; i++) {
        if (includeNulls && i >= count - 2) {
          out[i] = null as unknown as SweepRow
          continue
        }
        const rIdx = i % 3
        const dIdx = Math.floor(i / 3) % 2
        const sIdx = Math.floor(i / 6) % 2
        const grpIdx = rIdx * 4 + dIdx * 2 + sIdx
        const seq = Math.floor(i / 12)

        let sumVal: unknown
        if (grpIdx === 0) {
          // R0>D0>S0: single NaN propagates without tainting sibling groups
          sumVal = seq === 5 ? Number.NaN : seq + 1
        } else if (grpIdx === 1) {
          // R0>D0>S1: all non-numeric -> sum === 0
          sumVal = seq % 4 === 0 ? '10' : seq % 4 === 1 ? 'abc' : seq % 4 === 2 ? null : undefined
        } else if (grpIdx === 2) {
          // R0>D1>S0: Infinity without tainting siblings
          sumVal = seq === 3 ? Infinity : seq + 2
        } else if (grpIdx === 3) {
          // R0>D1>S1: all -0
          sumVal = -0
        } else {
          // R1/R2 groups: mixed signed numbers + non-numeric values ignored
          sumVal =
            seq % 10 === 0
              ? '999'
              : seq % 10 === 1
                ? null
                : seq % 10 === 2
                  ? undefined
                  : (seq % 2 === 0 ? 1 : -1) * (seq + grpIdx)
        }

        let meanVal: unknown
        if (grpIdx === 0) {
          // R0>D0>S0: zero valid mean values -> undefined
          meanVal =
            seq % 5 === 0
              ? null
              : seq % 5 === 1
                ? undefined
                : seq % 5 === 2
                  ? Number.NaN
                  : seq % 5 === 3
                    ? 'abc'
                    : meanSym
        } else if (grpIdx === 1) {
          // R0>D0>S1: numeric strings, booleans, plus ignored invalid values
          meanVal =
            seq % 7 === 0
              ? '10'
              : seq % 7 === 1
                ? '20'
                : seq % 7 === 2
                  ? true
                  : seq % 7 === 3
                    ? false
                    : seq % 7 === 4
                      ? null
                      : seq % 7 === 5
                        ? Number.NaN
                        : meanSym
        } else {
          meanVal =
            seq % 9 === 0
              ? undefined
              : seq % 9 === 1
                ? 'not-a-num'
                : seq % 9 === 2
                  ? meanSym
                  : (seq + 1) * (grpIdx + 1)
        }

        const uniqPool: ReadonlyArray<unknown> = [
          null,
          undefined,
          Number.NaN,
          -0,
          0,
          '30',
          30,
          objA,
          objB,
          '__proto__',
          'constructor',
          `v-${grpIdx}-${seq % 5}`,
        ]
        const uniqVal = uniqPool[(seq + grpIdx) % uniqPool.length]

        out[i] = {
          id: `sw-${i}`,
          region: regions[rIdx]!,
          dept: depts[dIdx]!,
          status: statuses[sIdx]!,
          keep: i % 4 === 0 ? 'no' : 'yes',
          sumVal,
          altSum: (seq + 1) * 10,
          meanVal,
          altMean: (seq + 1) * 2,
          uniqVal,
          altUniq: `alt-${grpIdx}-${seq % 3}`,
        }
      }
      return out
    }

    const sweepRows1200 = buildSweepRows(1200, true)
    const sweepTable = constructTable({
      features: sweepFeatures,
      data: sweepRows1200,
      columns: [
        { id: 'region', accessorKey: 'region' },
        { id: 'dept', accessorKey: 'dept' },
        { id: 'status', accessorKey: 'status' },
        { id: 'sumCol', accessorKey: 'sumVal', aggregationFn: 'sum' },
        { id: 'meanCol', accessorKey: 'meanVal', aggregationFn: 'mean' },
        {
          id: 'uCountCol',
          accessorKey: 'uniqVal',
          aggregationFn: 'uniqueCount',
        },
        { id: 'uListCol', accessorKey: 'uniqVal', aggregationFn: 'unique' },
      ],
      initialState: { grouping: ['region', 'dept', 'status'] },
    })
    const oracleTable = constructTable({
      features: sweepFeatures,
      data: sweepRows1200,
      columns: [
        { id: 'region', accessorFn: (r) => (r as SweepRow | null)?.region },
        { id: 'dept', accessorFn: (r) => (r as SweepRow | null)?.dept },
        { id: 'status', accessorFn: (r) => (r as SweepRow | null)?.status },
        {
          id: 'sumCol',
          accessorFn: (r) => (r as SweepRow | null)?.sumVal,
          aggregationFn: 'sum',
        },
        {
          id: 'meanCol',
          accessorFn: (r) => (r as SweepRow | null)?.meanVal,
          aggregationFn: 'mean',
        },
        {
          id: 'uCountCol',
          accessorFn: (r) => (r as SweepRow | null)?.uniqVal,
          aggregationFn: 'uniqueCount',
        },
        {
          id: 'uListCol',
          accessorFn: (r) => (r as SweepRow | null)?.uniqVal,
          aggregationFn: 'unique',
        },
      ],
      initialState: { grouping: ['region', 'dept', 'status'] },
    })

    const swGrouped = sweepTable.getGroupedRowModel()
    const orGrouped = oracleTable.getGroupedRowModel()
    expect(swGrouped.rows.length).toBe(orGrouped.rows.length)

    // Reading uListCol on R1 triggers the sweep across all deepest groups without eagerly
    // materializing _aggregationValuesCache arrays on unvisited deepest groups in R2
    const swR1 = swGrouped.rows.find((r) => r.id === 'region:R1')!
    const swR2 = swGrouped.rows.find((r) => r.id === 'region:R2')!
    const swR2Deep0 = swR2.subRows[0]!.subRows[0]!
    expect(Array.isArray(swR1.getValue('uListCol'))).toBe(true)
    const swR2Deep0Host = swR2Deep0 as unknown as {
      _aggregationValuesCache?: Record<string, unknown>
    }
    expect(
      !swR2Deep0Host._aggregationValuesCache ||
        !Object.hasOwn(swR2Deep0Host._aggregationValuesCache, 'uListCol'),
    ).toBe(true)

    // Compare ALL 3 levels (L0, L1, L2) for all 4 swept aggregations against oracle
    const aggIds = ['sumCol', 'meanCol', 'uCountCol', 'uListCol'] as const
    const compareGroupTree = (
      aRows: ReadonlyArray<Row<typeof sweepFeatures, SweepRow>>,
      bRows: ReadonlyArray<Row<typeof sweepFeatures, SweepRow>>,
      depth: number,
    ) => {
      expect(aRows.length).toBe(bRows.length)
      for (let i = 0; i < aRows.length; i++) {
        const a = aRows[i]!
        const b = bRows[i]!
        expect(a.id).toBe(b.id)
        for (const colId of aggIds) {
          assertValueEqual(a.getValue(colId), b.getValue(colId))
        }
        if (depth < 2) {
          compareGroupTree(a.subRows, b.subRows, depth + 1)
        }
      }
    }
    compareGroupTree(swGrouped.rows, orGrouped.rows, 0)

    // Explicit edge spot-checks on special groups
    const swR0 = swGrouped.rows.find((r) => r.id === 'region:R0')!
    const swR0D0S0 = swR0.subRows[0]!.subRows[0]!
    const swR0D0S1 = swR0.subRows[0]!.subRows[1]!
    const swR0D1S0 = swR0.subRows[1]!.subRows[0]!
    const swR0D1S1 = swR0.subRows[1]!.subRows[1]!
    const swNullGrp = swGrouped.rows.find((r) => r.id === 'region:undefined')!
    expect(Number.isNaN(swR0D0S0.getValue('sumCol'))).toBe(true)
    expect(Number.isNaN(swR0.getValue('sumCol'))).toBe(true)
    expect(swR0D0S1.getValue('sumCol')).toBe(0)
    expect(swR0D1S0.getValue('sumCol')).toBe(Infinity)
    expect(Object.is(swR0D1S1.getValue('sumCol'), 0)).toBe(true)
    expect(Number.isFinite(swR1.getValue('sumCol'))).toBe(true)
    expect(Number.isFinite(swR2.getValue('sumCol'))).toBe(true)
    expect(swR0D0S0.getValue('meanCol')).toBeUndefined()
    expect(swNullGrp.getValue('sumCol')).toBe(0)
    expect(swNullGrp.getValue('meanCol')).toBeUndefined()
    expect(swNullGrp.getValue('uCountCol')).toBe(1)
    expect(swNullGrp.getValue('uListCol')).toEqual([undefined])

    // 2) Per-group eligibility & materialization soundness (N = 1200 flat rows, 2-level ['region', 'dept'])
    const makeCleanFlatRows = (count: number): Array<SweepRow> =>
      Array.from({ length: count }, (_, i) => {
        const gSeq = Math.floor(i / 6)
        return {
          id: `cf-${i}`,
          region: regions[i % 3]!,
          dept: depts[Math.floor(i / 3) % 2]!,
          status: statuses[gSeq % 2]!,
          keep: i % 4 === 0 ? 'no' : 'yes',
          sumVal: (gSeq % 10) + 1,
          altSum: (gSeq % 10) + 100,
          meanVal: ((gSeq % 5) + 1) * 10,
          altMean: ((gSeq % 5) + 1) * 100,
          uniqVal: `u-${gSeq % 4}`,
          altUniq: `au-${gSeq % 6}`,
        }
      })

    const make2LvlCols = (
      header = 'v1',
      opts?: {
        sumKey?: 'sumVal' | 'altSum'
        meanKey?: 'meanVal' | 'altMean'
        uCountAgg?: 'uniqueCount' | 'count'
        uListAgg?: 'unique' | 'uniqueCount'
      },
    ): Array<ColumnDef<typeof sweepFeatures, SweepRow, unknown>> => [
      {
        id: 'region',
        header,
        accessorKey: 'region',
        filterFn: 'equalsString',
      },
      { id: 'dept', header, accessorKey: 'dept' },
      { id: 'keep', header, accessorKey: 'keep', filterFn: 'equalsString' },
      {
        id: 'sumCol',
        header,
        accessorKey: opts?.sumKey ?? 'sumVal',
        aggregationFn: 'sum',
      },
      {
        id: 'meanCol',
        header,
        accessorKey: opts?.meanKey ?? 'meanVal',
        aggregationFn: 'mean',
      },
      {
        id: 'uCountCol',
        header,
        accessorKey: 'uniqVal',
        aggregationFn: opts?.uCountAgg ?? 'uniqueCount',
      },
      {
        id: 'uListCol',
        header,
        accessorKey: 'uniqVal',
        aggregationFn: opts?.uListAgg ?? 'unique',
      },
    ]

    // Baseline oracle values for clean 1200-row 2-level table
    const baseCleanRows = makeCleanFlatRows(1200)
    const baseRefTable = constructTable({
      features: sweepFeatures,
      data: baseCleanRows,
      columns: [
        { id: 'region', accessorFn: (r) => r.region },
        { id: 'dept', accessorFn: (r) => r.dept },
        { id: 'sumCol', accessorFn: (r) => r.sumVal, aggregationFn: 'sum' },
        { id: 'meanCol', accessorFn: (r) => r.meanVal, aggregationFn: 'mean' },
        {
          id: 'uCountCol',
          accessorFn: (r) => r.uniqVal,
          aggregationFn: 'uniqueCount',
        },
        { id: 'uListCol', accessorFn: (r) => r.uniqVal, aggregationFn: 'unique' },
      ],
      initialState: { grouping: ['region', 'dept'] },
    })
    const refR0 = baseRefTable.getGroupedRowModel().rows[0]!
    const refR1 = baseRefTable.getGroupedRowModel().rows[1]!
    const refR2 = baseRefTable.getGroupedRowModel().rows[2]!
    const refR0D0Sum = Number(refR0.subRows[0]!.getValue('sumCol'))
    const refR0D1Sum = Number(refR0.subRows[1]!.getValue('sumCol'))
    const refR0D0Mean = Number(refR0.subRows[0]!.getValue('meanCol'))
    const refR0D1Mean = Number(refR0.subRows[1]!.getValue('meanCol'))
    const refR1D0Sum = Number(refR1.subRows[0]!.getValue('sumCol'))
    const refR1D1Sum = Number(refR1.subRows[1]!.getValue('sumCol'))
    const refR1D0Mean = Number(refR1.subRows[0]!.getValue('meanCol'))
    const refR1D1Mean = Number(refR1.subRows[1]!.getValue('meanCol'))
    const refR2Sum = Number(refR2.getValue('sumCol'))
    const refR2Mean = Number(refR2.getValue('meanCol'))
    const refR2UCount = Number(refR2.getValue('uCountCol'))
    const refR2UList = refR2.getValue<Array<unknown>>('uListCol')

    // 2a) Pre-sweep expansion: materialize 1 deepest group and mutate its cloned child BEFORE first agg read
    const preExpTable = constructTable({
      features: sweepFeatures,
      data: makeCleanFlatRows(1200),
      columns: make2LvlCols(),
      initialState: { grouping: ['region', 'dept'] },
    })
    const preExpGrouped = preExpTable.getGroupedRowModel()
    const preR0 = preExpGrouped.rows[0]!
    const preR0D0 = preR0.subRows[0]!
    const preR0D1 = preR0.subRows[1]!
    const preR1 = preExpGrouped.rows[1]!
    const preR2 = preExpGrouped.rows[2]!
    const preCloned0 = preR0D0.subRows[0]!
    const origPreSum0 = Number(preCloned0.original.sumVal)
    const origPreMean0 = Number(preCloned0.original.meanVal)
    preCloned0.original = {
      ...preCloned0.original,
      sumVal: origPreSum0 + 100000,
      meanVal: origPreMean0 + 20000,
      uniqVal: 'MUTATED_PRE',
    }
    expect(preR0D0.getValue('sumCol')).toBe(refR0D0Sum + 100000)
    expect(preR0.getValue('sumCol')).toBe(refR0D0Sum + refR0D1Sum + 100000)
    expect(preR0D0.getValue('meanCol')).toBeCloseTo(refR0D0Mean + 20000 / 200, 10)
    expect(preR0.getValue('meanCol')).toBeCloseTo(
      (refR0D0Mean + refR0D1Mean) / 2 + 20000 / 400,
      10,
    )
    expect(preR0D0.getValue('uCountCol')).toBe(5)
    expect(preR0D0.getValue('uListCol')).toContain('MUTATED_PRE')
    expect(preR0.getValue('uListCol')).toContain('MUTATED_PRE')
    // Untouched siblings & other top groups return exact swept results
    expect(preR0D1.getValue('sumCol')).toBe(refR0D1Sum)
    expect(preR0D1.getValue('meanCol')).toBe(refR0D1Mean)
    expect(preR0D1.getValue('uCountCol')).toBe(4)
    expect(preR1.getValue('sumCol')).toBe(refR1D0Sum + refR1D1Sum)
    expect(preR2.getValue('sumCol')).toBe(refR2Sum)
    expect(preR2.getValue('meanCol')).toBe(refR2Mean)
    expect(preR2.getValue('uCountCol')).toBe(refR2UCount)
    expect(preR2.getValue('uListCol')).toEqual(refR2UList)

    // 2b) Post-sweep expansion: sweep on group A, then expand & mutate an unvisited group in B before reading B
    const postExpTable = constructTable({
      features: sweepFeatures,
      data: makeCleanFlatRows(1200),
      columns: make2LvlCols(),
      initialState: { grouping: ['region', 'dept'] },
    })
    const postGrouped = postExpTable.getGroupedRowModel()
    const postR0 = postGrouped.rows[0]!
    const postR1 = postGrouped.rows[1]!
    const postR1D0 = postR1.subRows[0]!
    const postR1D1 = postR1.subRows[1]!
    const postR2 = postGrouped.rows[2]!
    // Trigger sweep for all 4 aggs via R0 first
    expect(postR0.getValue('sumCol')).toBe(refR0D0Sum + refR0D1Sum)
    expect(postR0.getValue('meanCol')).toBe((refR0D0Mean + refR0D1Mean) / 2)
    expect(postR0.getValue('uCountCol')).toBe(4)
    expect(postR0.getValue('uListCol')).toEqual(refR0.getValue('uListCol'))

    // Now expand unvisited R1>D0 and mutate its cloned child before reading R1
    const postCloned0 = postR1D0.subRows[0]!
    const origPostSum0 = Number(postCloned0.original.sumVal)
    const origPostMean0 = Number(postCloned0.original.meanVal)
    postCloned0.original = {
      ...postCloned0.original,
      sumVal: origPostSum0 + 200000,
      meanVal: origPostMean0 + 40000,
      uniqVal: 'MUTATED_POST',
    }
    expect(postR1.getValue('sumCol')).toBe(refR1D0Sum + refR1D1Sum + 200000)
    expect(postR1D0.getValue('sumCol')).toBe(refR1D0Sum + 200000)
    expect(postR1.getValue('meanCol')).toBeCloseTo(
      (refR1D0Mean + refR1D1Mean) / 2 + 40000 / 400,
      10,
    )
    expect(postR1D0.getValue('meanCol')).toBeCloseTo(
      refR1D0Mean + 40000 / 200,
      10,
    )
    expect(postR1.getValue('uCountCol')).toBe(5)
    expect(postR1.getValue('uListCol')).toContain('MUTATED_POST')
    expect(postR1D0.getValue('uListCol')).toContain('MUTATED_POST')
    // Untouched R1>D1 & R2 keep exact swept results
    expect(postR1D1.getValue('sumCol')).toBe(refR1D1Sum)
    expect(postR1D1.getValue('meanCol')).toBe(refR1D1Mean)
    expect(postR2.getValue('sumCol')).toBe(refR2Sum)
    expect(postR2.getValue('uListCol')).toEqual(refR2UList)

    // 2c) Pre-populated _aggregationValuesCache on 1 deepest group + custom node.getValue on 1 deepest group
    const customGrpTable = constructTable({
      features: sweepFeatures,
      data: makeCleanFlatRows(1200),
      columns: make2LvlCols(),
      initialState: { grouping: ['region', 'dept'] },
    })
    const cgGrouped = customGrpTable.getGroupedRowModel()
    const cgR0 = cgGrouped.rows[0]!
    const cgR0D0 = cgR0.subRows[0]!
    const cgR0D1 = cgR0.subRows[1]!
    const cgR1 = cgGrouped.rows[1]!
    const cgR1D0 = cgR1.subRows[0]!
    const cgR1D1 = cgR1.subRows[1]!
    const cgR2 = cgGrouped.rows[2]!
    ;(
      cgR0D0 as unknown as {
        _aggregationValuesCache?: Record<string, unknown>
      }
    )._aggregationValuesCache = {
      sumCol: 77777,
      meanCol: 777,
      uCountCol: 77,
      uListCol: ['PRE_CACHE'],
    }
    const origCgR1D0GetVal = cgR1D0.getValue
    cgR1D0.getValue = (<TValue>(colId: string) =>
      (colId === 'sumCol'
        ? 88888
        : colId === 'meanCol'
          ? 888
          : colId === 'uCountCol'
            ? 88
            : colId === 'uListCol'
              ? ['CUSTOM_GV']
              : origCgR1D0GetVal.call(cgR1D0, colId)) as TValue)

    expect(cgR0.getValue('sumCol')).toBe(77777 + refR0D1Sum)
    expect(cgR0D0.getValue('sumCol')).toBe(77777)
    expect(cgR0D0.getValue('meanCol')).toBe(777)
    expect(cgR0D0.getValue('uCountCol')).toBe(77)
    expect(cgR0D0.getValue('uListCol')).toEqual(['PRE_CACHE'])
    expect(cgR0D1.getValue('sumCol')).toBe(refR0D1Sum)
    expect(cgR0D1.getValue('meanCol')).toBe(refR0D1Mean)

    expect(cgR1.getValue('sumCol')).toBe(88888 + refR1D1Sum)
    expect(cgR1D0.getValue('sumCol')).toBe(88888)
    expect(cgR1D0.getValue('meanCol')).toBe(888)
    expect(cgR1D0.getValue('uCountCol')).toBe(88)
    expect(cgR1D0.getValue('uListCol')).toEqual(['CUSTOM_GV'])
    expect(cgR1D1.getValue('sumCol')).toBe(refR1D1Sum)
    expect(cgR1D1.getValue('meanCol')).toBe(refR1D1Mean)

    expect(cgR2.getValue('sumCol')).toBe(refR2Sum)
    expect(cgR2.getValue('meanCol')).toBe(refR2Mean)
    expect(cgR2.getValue('uCountCol')).toBe(refR2UCount)
    expect(cgR2.getValue('uListCol')).toEqual(refR2UList)

    // 3) Bailout, invalidation & edge-case soundness
    // 3a) Mid-table row._valuesCache + custom row.getValue -> fallback & recovery after inline columns update
    const midVcTable = constructTable({
      features: sweepFeatures,
      data: makeCleanFlatRows(1200),
      columns: make2LvlCols('v1'),
      initialState: { grouping: ['region', 'dept'] },
    })
    const midVcCore600 = midVcTable.getCoreRowModel().rows[600]!
    // index 600: 600 % 3 === 0 (R0), floor(600 / 3) % 2 === 0 (D0)
    const origMidSum = Number(midVcCore600.original.sumVal)
    const origMidMean = Number(midVcCore600.original.meanVal)
    void midVcCore600.getValue('sumCol')
    midVcCore600._valuesCache.sumCol = origMidSum + 500000
    midVcCore600._valuesCache.meanCol = origMidMean + 20000
    midVcCore600._valuesCache.uCountCol = 'MID_VC'
    midVcCore600._valuesCache.uListCol = 'MID_VC'
    const midVcGrouped = midVcTable.getGroupedRowModel()
    const midVcR0 = midVcGrouped.rows[0]!
    const midVcR0D0 = midVcR0.subRows[0]!
    expect(midVcR0.getValue('sumCol')).toBe(refR0D0Sum + refR0D1Sum + 500000)
    expect(midVcR0D0.getValue('sumCol')).toBe(refR0D0Sum + 500000)
    expect(midVcR0D0.getValue('meanCol')).toBeCloseTo(
      refR0D0Mean + 20000 / 200,
      10,
    )
    expect(midVcR0D0.getValue('uCountCol')).toBe(5)
    expect(midVcR0D0.getValue('uListCol')).toContain('MID_VC')
    expect(midVcGrouped.rows[2]!.getValue('sumCol')).toBe(refR2Sum)

    midVcTable.setOptions((prev) => ({ ...prev, columns: make2LvlCols('v2') }))
    expect(midVcR0.getValue('sumCol')).toBe(refR0D0Sum + refR0D1Sum)
    expect(midVcR0D0.getValue('sumCol')).toBe(refR0D0Sum)
    expect(midVcR0D0.getValue('meanCol')).toBe(refR0D0Mean)
    expect(midVcR0D0.getValue('uCountCol')).toBe(4)
    expect(midVcR0D0.getValue('uListCol')).not.toContain('MID_VC')

    const midGvTable = constructTable({
      features: sweepFeatures,
      data: makeCleanFlatRows(1200),
      columns: make2LvlCols('v1'),
      initialState: { grouping: ['region', 'dept'] },
    })
    let midGvDelta = 300000
    let midGvTag = 'MID_GV_1'
    const midGvCore600 = midGvTable.getCoreRowModel().rows[600]!
    const origMidGvGet = midGvCore600.getValue
    midGvCore600.getValue = (<TValue>(colId: string) =>
      (colId === 'sumCol'
        ? Number(midGvCore600.original.sumVal) + midGvDelta
        : colId === 'uCountCol' || colId === 'uListCol'
          ? midGvTag
          : origMidGvGet.call(midGvCore600, colId)) as TValue)
    const midGvR0 = midGvTable.getGroupedRowModel().rows[0]!
    expect(midGvR0.getValue('sumCol')).toBe(refR0D0Sum + refR0D1Sum + 300000)
    expect(midGvR0.getValue('uCountCol')).toBe(5)
    expect(midGvR0.getValue('uListCol')).toContain('MID_GV_1')
    midGvDelta = 600000
    midGvTag = 'MID_GV_2'
    midGvTable.setOptions((prev) => ({ ...prev, columns: make2LvlCols('v2') }))
    expect(midGvR0.getValue('sumCol')).toBe(refR0D0Sum + refR0D1Sum + 600000)
    expect(midGvR0.getValue('uListCol')).toContain('MID_GV_2')
    expect(midGvR0.getValue('uListCol')).not.toContain('MID_GV_1')

    // 3b) Inline columns re-render (same aggGen) preserves swept values on unvisited groups;
    // changing accessorKey/aggregationFn (aggGen bump) recomputes cleanly
    const rerenderTable = constructTable({
      features: sweepFeatures,
      data: makeCleanFlatRows(1200),
      columns: make2LvlCols('v1'),
      initialState: { grouping: ['region', 'dept'] },
    })
    const rrGrouped = rerenderTable.getGroupedRowModel()
    expect(rrGrouped.rows[0]!.getValue('sumCol')).toBe(refR0D0Sum + refR0D1Sum)
    expect(rrGrouped.rows[0]!.getValue('meanCol')).toBe(
      (refR0D0Mean + refR0D1Mean) / 2,
    )
    expect(rrGrouped.rows[0]!.getValue('uCountCol')).toBe(4)
    expect(rrGrouped.rows[0]!.getValue('uListCol')).toEqual(
      refR0.getValue('uListCol'),
    )

    rerenderTable.setOptions((prev) => ({
      ...prev,
      columns: make2LvlCols('v2'),
    }))
    expect(rerenderTable.getGroupedRowModel()).toBe(rrGrouped)
    expect(rrGrouped.rows[2]!.getValue('sumCol')).toBe(refR2Sum)
    expect(rrGrouped.rows[2]!.getValue('meanCol')).toBe(refR2Mean)
    expect(rrGrouped.rows[2]!.getValue('uCountCol')).toBe(refR2UCount)
    expect(rrGrouped.rows[2]!.getValue('uListCol')).toEqual(refR2UList)

    rerenderTable.setOptions((prev) => ({
      ...prev,
      columns: make2LvlCols('v3', {
        sumKey: 'altSum',
        meanKey: 'altMean',
        uCountAgg: 'count',
        uListAgg: 'uniqueCount',
      }),
    }))
    const rrGroupedAfter = rerenderTable.getGroupedRowModel()
    expect(rrGroupedAfter.rows[2]!.getValue('sumCol')).toBe(
      refR2Sum + 400 * 99,
    )
    expect(rrGroupedAfter.rows[2]!.getValue('meanCol')).toBe(refR2Mean * 10)
    expect(rrGroupedAfter.rows[2]!.getValue('uCountCol')).toBe(400)
    expect(rrGroupedAfter.rows[2]!.getValue('uListCol')).toBe(refR2UCount)

    // 3c) Custom table.getColumn override bypasses sweep & switches cleanly
    const cgcTable = constructTable({
      features: sweepFeatures,
      data: makeCleanFlatRows(1200),
      columns: [
        { id: 'region', accessorKey: 'region' },
        { id: 'dept', accessorKey: 'dept' },
        { id: 'sumCol', accessorKey: 'sumVal', aggregationFn: 'sum' },
        { id: 'altSumCol', accessorKey: 'altSum', aggregationFn: 'sum' },
        { id: 'meanCol', accessorKey: 'meanVal', aggregationFn: 'mean' },
        { id: 'altMeanCol', accessorKey: 'altMean', aggregationFn: 'mean' },
        {
          id: 'uCountCol',
          accessorKey: 'uniqVal',
          aggregationFn: 'uniqueCount',
        },
        {
          id: 'altUCountCol',
          accessorKey: 'altUniq',
          aggregationFn: 'uniqueCount',
        },
        { id: 'uListCol', accessorKey: 'uniqVal', aggregationFn: 'unique' },
        { id: 'altUListCol', accessorKey: 'altUniq', aggregationFn: 'unique' },
      ],
      initialState: { grouping: ['region', 'dept'] },
    })
    let cgcUseAlt = false
    const origCgcGetCol = cgcTable.getColumn
    cgcTable.getColumn = (colId) => {
      const mapped =
        cgcUseAlt && colId === 'sumCol'
          ? 'altSumCol'
          : cgcUseAlt && colId === 'meanCol'
            ? 'altMeanCol'
            : cgcUseAlt && colId === 'uCountCol'
              ? 'altUCountCol'
              : cgcUseAlt && colId === 'uListCol'
                ? 'altUListCol'
                : colId
      return origCgcGetCol.call(cgcTable, mapped)
    }
    const cgcR2 = cgcTable.getGroupedRowModel().rows[2]!
    expect(cgcR2.getValue('sumCol')).toBe(refR2Sum)
    expect(cgcR2.getValue('meanCol')).toBe(refR2Mean)
    expect(cgcR2.getValue('uCountCol')).toBe(4)
    cgcUseAlt = true
    expect(cgcR2.getValue('sumCol')).toBe(refR2Sum + 400 * 99)
    expect(cgcR2.getValue('meanCol')).toBe(refR2Mean * 10)
    expect(cgcR2.getValue('uCountCol')).toBe(6)
    expect(cgcR2.getValue<Array<unknown>>('uListCol').length).toBe(6)
    cgcUseAlt = false
    expect(cgcR2.getValue('sumCol')).toBe(refR2Sum)
    expect(cgcR2.getValue('uCountCol')).toBe(4)

    // 3d) maxAggregationDepth: 1 on 1200-row tree + non-flat mid-table subRows bailout
    const tree1200 = makeCleanFlatRows(1200)
    tree1200[600] = {
      ...tree1200[600]!,
      sumVal: 500,
      meanVal: 500,
      uniqVal: 'PARENT_ONLY',
      subRows: [
        {
          ...tree1200[600]!,
          id: 'cf-600-c0',
          sumVal: 11,
          meanVal: 20,
          uniqVal: 'CHILD_A',
        },
        {
          ...tree1200[600]!,
          id: 'cf-600-c1',
          sumVal: 29,
          meanVal: 40,
          uniqVal: 'CHILD_B',
        },
      ],
    }
    const maxDepthTable = constructTable({
      features: sweepFeatures,
      data: tree1200,
      getRowId: (row) => row.id,
      getSubRows: (row) => row.subRows,
      columns: [
        { id: 'region', accessorKey: 'region' },
        { id: 'dept', accessorKey: 'dept' },
        {
          id: 'sumCol',
          accessorKey: 'sumVal',
          aggregationFn: 'sum',
          maxAggregationDepth: 1,
        },
        {
          id: 'meanCol',
          accessorKey: 'meanVal',
          aggregationFn: 'mean',
          maxAggregationDepth: 1,
        },
        {
          id: 'uCountCol',
          accessorKey: 'uniqVal',
          aggregationFn: 'uniqueCount',
          maxAggregationDepth: 1,
        },
        {
          id: 'uListCol',
          accessorKey: 'uniqVal',
          aggregationFn: 'unique',
          maxAggregationDepth: 1,
        },
        // Depth-0 agg on non-flat mid-table input (row 600 has subRows -> linearPlan bailout)
        {
          id: 'sumDepth0',
          accessorKey: 'sumVal',
          aggregationFn: 'sum',
          maxAggregationDepth: 0,
        },
      ],
      initialState: { grouping: ['region', 'dept'] },
    })
    const maxDepthOracle = constructTable({
      features: sweepFeatures,
      data: tree1200,
      getRowId: (row) => row.id,
      getSubRows: (row) => row.subRows,
      columns: [
        { id: 'region', accessorFn: (r) => r.region },
        { id: 'dept', accessorFn: (r) => r.dept },
        {
          id: 'sumCol',
          accessorFn: (r) => r.sumVal,
          aggregationFn: 'sum',
          maxAggregationDepth: 1,
        },
        {
          id: 'meanCol',
          accessorFn: (r) => r.meanVal,
          aggregationFn: 'mean',
          maxAggregationDepth: 1,
        },
        {
          id: 'uCountCol',
          accessorFn: (r) => r.uniqVal,
          aggregationFn: 'uniqueCount',
          maxAggregationDepth: 1,
        },
        {
          id: 'uListCol',
          accessorFn: (r) => r.uniqVal,
          aggregationFn: 'unique',
          maxAggregationDepth: 1,
        },
        {
          id: 'sumDepth0',
          accessorFn: (r) => r.sumVal,
          aggregationFn: 'sum',
          maxAggregationDepth: 0,
        },
      ],
      initialState: { grouping: ['region', 'dept'] },
    })
    const mdR0 = maxDepthTable.getGroupedRowModel().rows[0]!
    const mdOrR0 = maxDepthOracle.getGroupedRowModel().rows[0]!
    for (const cid of [
      'sumCol',
      'meanCol',
      'uCountCol',
      'uListCol',
      'sumDepth0',
    ]) {
      expect(mdR0.getValue(cid)).toEqual(mdOrR0.getValue(cid))
      expect(mdR0.subRows[0]!.getValue(cid)).toEqual(
        mdOrR0.subRows[0]!.getValue(cid),
      )
    }
    expect(mdR0.subRows[0]!.getValue('uListCol')).toContain('CHILD_A')
    expect(mdR0.subRows[0]!.getValue('uListCol')).toContain('CHILD_B')
    expect(mdR0.subRows[0]!.getValue('uListCol')).not.toContain('PARENT_ONLY')

    // 3e) isMultiple (array aggregationFn) + aggregating deeper grouping column (groupingIndex >= 0)
    const multiAndDeepGrpTable = constructTable({
      features: sweepFeatures,
      data: makeCleanFlatRows(1200),
      columns: [
        { id: 'region', accessorKey: 'region' },
        { id: 'dept', accessorKey: 'dept', aggregationFn: 'uniqueCount' },
        {
          id: 'multiNum',
          accessorKey: 'sumVal',
          aggregationFn: ['sum', 'mean'],
        },
        {
          id: 'multiUniq',
          accessorKey: 'uniqVal',
          aggregationFn: ['unique', 'uniqueCount'],
        },
      ],
      initialState: { grouping: ['region', 'dept'] },
    })
    const mdgR0 = multiAndDeepGrpTable.getGroupedRowModel().rows[0]!
    expect(mdgR0.getValue('dept')).toBe(2)
    expect(mdgR0.subRows[0]!.getValue('dept')).toBe('D0')
    expect(mdgR0.getValue('multiNum')).toEqual({
      sum: refR0D0Sum + refR0D1Sum,
      mean: (refR0D0Sum + refR0D1Sum) / 400,
    })
    expect(mdgR0.getValue('multiUniq')).toEqual({
      unique: refR0.getValue('uListCol'),
      uniqueCount: 4,
    })

    // Also verify deeper grouping column with aggregationFn: 'unique'
    const deepGrpUniqTable = constructTable({
      features: sweepFeatures,
      data: makeCleanFlatRows(1200),
      columns: [
        { id: 'region', accessorKey: 'region' },
        { id: 'dept', accessorKey: 'dept', aggregationFn: 'unique' },
      ],
      initialState: { grouping: ['region', 'dept'] },
    })
    expect(deepGrpUniqTable.getGroupedRowModel().rows[0]!.getValue('dept')).toEqual(
      ['D0', 'D1'],
    )

    // 3f) Filtered flat row model (preGroupedRowModel !== coreRowModel, 1200 surviving rows >= 1024)
    const filtRows1600 = makeCleanFlatRows(1600)
    const filtSweepTable = constructTable({
      features: sweepFeatures,
      data: filtRows1600,
      columns: make2LvlCols(),
      initialState: {
        grouping: ['region', 'dept'],
        columnFilters: [{ id: 'keep', value: 'yes' }],
      },
    })
    const filtOracleTable = constructTable({
      features: sweepFeatures,
      data: filtRows1600.filter((r) => r.keep === 'yes'),
      columns: [
        { id: 'region', accessorFn: (r) => r.region },
        { id: 'dept', accessorFn: (r) => r.dept },
        { id: 'sumCol', accessorFn: (r) => r.sumVal, aggregationFn: 'sum' },
        { id: 'meanCol', accessorFn: (r) => r.meanVal, aggregationFn: 'mean' },
        {
          id: 'uCountCol',
          accessorFn: (r) => r.uniqVal,
          aggregationFn: 'uniqueCount',
        },
        { id: 'uListCol', accessorFn: (r) => r.uniqVal, aggregationFn: 'unique' },
      ],
      initialState: { grouping: ['region', 'dept'] },
    })
    expect(filtSweepTable.getFilteredRowModel().rows.length).toBe(1200)
    const fsRows = filtSweepTable.getGroupedRowModel().rows
    const foRows = filtOracleTable.getGroupedRowModel().rows
    for (let i = 0; i < fsRows.length; i++) {
      for (const cid of aggIds) {
        expect(fsRows[i]!.getValue(cid)).toEqual(foRows[i]!.getValue(cid))
      }
    }

    // 3g) G > 4096 high-cardinality bailout (4100 unique groups on 4200 rows)
    interface HiCardSweepRow {
      grp: string
      v: number
      t: string
    }
    const hiCard4200: Array<HiCardSweepRow> = Array.from(
      { length: 4200 },
      (_, i) => ({
        grp: `G-${i % 4100}`,
        v: i + 1,
        t: `T-${Math.floor(i / 4100)}`,
      }),
    )
    const hiCardTable = constructTable({
      features: sweepFeatures,
      data: hiCard4200,
      columns: [
        { id: 'grp', accessorKey: 'grp' },
        { id: 'sumCol', accessorKey: 'v', aggregationFn: 'sum' },
        { id: 'meanCol', accessorKey: 'v', aggregationFn: 'mean' },
        { id: 'uCountCol', accessorKey: 't', aggregationFn: 'uniqueCount' },
        { id: 'uListCol', accessorKey: 't', aggregationFn: 'unique' },
      ],
      initialState: { grouping: ['grp'] },
    })
    const hcGrouped = hiCardTable.getGroupedRowModel()
    expect(hcGrouped.rows.length).toBe(4100)
    // Group G-0 has rows i=0 (v=1, T-0) and i=4100 (v=4101, T-1)
    expect(hcGrouped.rows[0]!.getValue('sumCol')).toBe(4102)
    expect(hcGrouped.rows[0]!.getValue('meanCol')).toBe(2051)
    expect(hcGrouped.rows[0]!.getValue('uCountCol')).toBe(2)
    expect(hcGrouped.rows[0]!.getValue('uListCol')).toEqual(['T-0', 'T-1'])
    // Group G-99 has rows i=99 (v=100) and i=4199 (v=4200)
    expect(hcGrouped.rows[99]!.getValue('sumCol')).toBe(4300)
    expect(hcGrouped.rows[99]!.getValue('meanCol')).toBe(2150)
    // Group G-100 has 1 row i=100 (v=101, T-0)
    expect(hcGrouped.rows[100]!.getValue('sumCol')).toBe(101)
    expect(hcGrouped.rows[100]!.getValue('uCountCol')).toBe(1)
    expect(hcGrouped.rows[4099]!.getValue('sumCol')).toBe(4100)
    expect(hcGrouped.rows[4099]!.getValue('uListCol')).toEqual(['T-0'])

    // 3h) topCount > 64 partial-viewport non-sweep parity (80 top groups on 1200 rows)
    interface WideTopRow {
      topGrp: string
      dept: string
      v: number
      t: string
    }
    const wideTop1200: Array<WideTopRow> = Array.from(
      { length: 1200 },
      (_, i) => ({
        topGrp: `T-${i % 80}`,
        dept: depts[Math.floor(i / 80) % 2]!,
        v: (i % 13) + 1,
        t: `k-${i % 5}`,
      }),
    )
    const wideTopTable = constructTable({
      features: sweepFeatures,
      data: wideTop1200,
      columns: [
        { id: 'topGrp', accessorKey: 'topGrp' },
        { id: 'dept', accessorKey: 'dept' },
        { id: 'sumCol', accessorKey: 'v', aggregationFn: 'sum' },
        { id: 'meanCol', accessorKey: 'v', aggregationFn: 'mean' },
        { id: 'uCountCol', accessorKey: 't', aggregationFn: 'uniqueCount' },
        { id: 'uListCol', accessorKey: 't', aggregationFn: 'unique' },
      ],
      initialState: { grouping: ['topGrp', 'dept'] },
    })
    const wideTopOracle = constructTable({
      features: sweepFeatures,
      data: wideTop1200,
      columns: [
        { id: 'topGrp', accessorFn: (r) => r.topGrp },
        { id: 'dept', accessorFn: (r) => r.dept },
        { id: 'sumCol', accessorFn: (r) => r.v, aggregationFn: 'sum' },
        { id: 'meanCol', accessorFn: (r) => r.v, aggregationFn: 'mean' },
        { id: 'uCountCol', accessorFn: (r) => r.t, aggregationFn: 'uniqueCount' },
        { id: 'uListCol', accessorFn: (r) => r.t, aggregationFn: 'unique' },
      ],
      initialState: { grouping: ['topGrp', 'dept'] },
    })
    const wtRows = wideTopTable.getGroupedRowModel().rows
    const wtoRows = wideTopOracle.getGroupedRowModel().rows
    expect(wtRows.length).toBe(80)
    for (const idx of [0, 1, 2, 3, 4, 79]) {
      for (const cid of aggIds) {
        expect(wtRows[idx]!.getValue(cid)).toEqual(wtoRows[idx]!.getValue(cid))
      }
    }

    // 3i) aggregationFn_median parity (Float64Array.prototype.sort())
    interface MedianRow {
      grp: string
      v: unknown
    }
    const medianRows: Array<MedianRow> = [
      // odd: [30, -10, 5, 100, 0] -> 5
      ...[30, -10, 5, 100, 0].map((v) => ({ grp: 'odd', v })),
      // even: [40, -20, 10, 2] -> 6
      ...[40, -20, 10, 2].map((v) => ({ grp: 'even', v })),
      // negatives: [-100, -5, -50, -1] -> -27.5
      ...[-100, -5, -50, -1].map((v) => ({ grp: 'neg', v })),
      // negZero odd: [-0, -0, -0] -> -0
      ...[-0, -0, -0].map((v) => ({ grp: 'negZero', v })),
      // zeroPair even: [-0, 0] -> +0
      ...[-0, 0].map((v) => ({ grp: 'zeroPair', v })),
      // nanIgnored: [NaN, 10, NaN, 30, 20] -> 20
      ...[Number.NaN, 10, Number.NaN, 30, 20].map((v) => ({ grp: 'nan', v })),
      // infMixed: [-Infinity, 1, 10, Infinity] -> 5.5
      ...[-Infinity, 1, 10, Infinity].map((v) => ({ grp: 'infMid', v })),
      // infHi: [Infinity, Infinity, 10] -> Infinity
      ...[Infinity, Infinity, 10].map((v) => ({ grp: 'infHi', v })),
      // infLo: [-Infinity, -Infinity, 10] -> -Infinity
      ...[-Infinity, -Infinity, 10].map((v) => ({ grp: 'infLo', v })),
      // infPair: [-Infinity, Infinity] -> NaN
      ...[-Infinity, Infinity].map((v) => ({ grp: 'infPair', v })),
      // nonNumericIgnored: ['10', null, undefined, true, 4, 8] -> 6
      ...['10', null, undefined, true, 4, 8].map((v) => ({ grp: 'mixed', v })),
      // allNonNumeric: ['abc', null, undefined, NaN] -> undefined
      ...['abc', null, undefined, Number.NaN].map((v) => ({ grp: 'none', v })),
    ]
    const medianTable = constructTable({
      features: sweepFeatures,
      data: medianRows,
      columns: [
        { id: 'grp', accessorKey: 'grp' },
        { id: 'v', accessorKey: 'v', aggregationFn: 'median' },
      ],
      initialState: { grouping: ['grp'] },
    })
    const medById = new Map(
      medianTable.getGroupedRowModel().rows.map((r) => [r.id, r] as const),
    )
    expect(medById.get('grp:odd')!.getValue('v')).toBe(5)
    expect(medById.get('grp:even')!.getValue('v')).toBe(6)
    expect(medById.get('grp:neg')!.getValue('v')).toBe(-27.5)
    expect(Object.is(medById.get('grp:negZero')!.getValue('v'), -0)).toBe(true)
    expect(Object.is(medById.get('grp:zeroPair')!.getValue('v'), 0)).toBe(true)
    expect(medById.get('grp:nan')!.getValue('v')).toBe(20)
    expect(medById.get('grp:infMid')!.getValue('v')).toBe(5.5)
    expect(medById.get('grp:infHi')!.getValue('v')).toBe(Infinity)
    expect(medById.get('grp:infLo')!.getValue('v')).toBe(-Infinity)
    expect(Number.isNaN(medById.get('grp:infPair')!.getValue('v'))).toBe(true)
    expect(medById.get('grp:mixed')!.getValue('v')).toBe(6)
    expect(medById.get('grp:none')!.getValue('v')).toBeUndefined()
    // Empty rows -> undefined
    expect(
      medianTable.getColumn('v')!.getAggregationValue({ rows: [] }),
    ).toBeUndefined()
  })

  it('60. Cross-feature lazy invariants: keepPinnedRows grouped/filtered/edge-ID pinning and auto-sort sampling on flat filtered models', () => {
    interface PinSortRow {
      region: string
      dept: string
      status: string
      name: string
      salary: number
      createdAt: Date
    }

    const pinSortFeatures = testFeatures({
      aggregationFns,
      columnFilteringFeature,
      columnGroupingFeature,
      expandedRowModel: createExpandedRowModel(),
      filterFns,
      filteredRowModel: createFilteredRowModel(),
      globalFilteringFeature,
      groupedRowModel: createGroupedRowModel(),
      rowAggregationFeature,
      rowExpandingFeature,
      rowPinningFeature,
      rowSortingFeature,
      sortFns,
      sortedRowModel: createSortedRowModel(),
    })

    const isLazyOwnGetter = (obj: object, prop: string): boolean =>
      typeof Object.getOwnPropertyDescriptor(obj, prop)?.get === 'function'

    const pinRegions = ['NA', 'EU', 'APAC'] as const
    const pinStatuses = ['Active', 'Leave'] as const
    const makePinSortRows = (count: number): Array<PinSortRow> =>
      Array.from({ length: count }, (_, i) => ({
        region: pinRegions[i % 3]!,
        dept: i % 2 === 0 ? 'Eng' : 'Ops',
        status: pinStatuses[Math.floor(i / 3) % 2]!,
        name: `User-${String((count - i) % 100).padStart(2, '0')}`,
        // Give APAC > EU > NA sums so salary desc reorders top-level groups
        salary: (i % 3) * 1000 + ((i * 37) % 500) + 100,
        createdAt: new Date(Date.UTC(2024, 0, 1 + ((i * 7) % 30))),
      }))

    // Section A: Grouped + sorted + expanded table with keepPinnedRows: true pinning top-level group row
    const tableA = constructTable({
      features: pinSortFeatures,
      data: makePinSortRows(24),
      columns: [
        { id: 'region', accessorKey: 'region', filterFn: 'equalsString' },
        { id: 'dept', accessorKey: 'dept', filterFn: 'equalsString' },
        { id: 'status', accessorKey: 'status', filterFn: 'equalsString' },
        {
          id: 'salary',
          accessorKey: 'salary',
          aggregationFn: 'sum',
          sortFn: 'basic',
        },
      ],
      keepPinnedRows: true,
      initialState: {
        grouping: ['region', 'status'],
        sorting: [{ id: 'salary', desc: true }],
      },
    })
    const coreA = tableA.getCoreRowModel()
    const groupedA = tableA.getGroupedRowModel()
    const sortedA = tableA.getSortedRowModel()
    const topGroupA = sortedA.rows[0]!
    expect(topGroupA.id).toBe('region:APAC')

    // Expand only the top-level group (deepest status groups stay collapsed) and pin it to top
    tableA.setExpanded({ [topGroupA.id]: true })
    tableA.setRowPinning({ top: [topGroupA.id], bottom: [] })

    const topRowsA = tableA.getTopRows()
    const centerRowsA = tableA.getCenterRows()
    expect(topRowsA.length).toBe(1)
    expect(topRowsA[0]).toBe(topGroupA)
    expect(topRowsA[0]!.getIsPinned()).toBe('top')
    expect(
      (topRowsA[0] as unknown as { position?: string }).position,
    ).toBe('top')
    expect(centerRowsA.some((r) => r.id === topGroupA.id)).toBe(false)
    // Expanded depth-1 children of the pinned top group remain in centerRows
    expect(centerRowsA.some((r) => r.parentId === topGroupA.id)).toBe(true)

    // ALL lazy invariants stay intact
    expect(isLazyOwnGetter(coreA, 'rowsById')).toBe(true)
    expect(isLazyOwnGetter(coreA, 'flatRows')).toBe(true)
    expect(isLazyOwnGetter(groupedA, 'flatRows')).toBe(true)
    expect(isLazyOwnGetter(sortedA, 'flatRows')).toBe(true)
    expect(isLazyOwnGetter(sortedA, 'rowsById')).toBe(true)
    for (const l0 of sortedA.rows) {
      for (const l1 of l0.subRows) {
        expect(Object.hasOwn(l1, 'subRows')).toBe(false)
      }
    }

    // Section B: Stale/filtered-out group ID pinned under keepPinnedRows: true keeps core lazy
    const tableB = constructTable({
      features: pinSortFeatures,
      data: makePinSortRows(24),
      columns: [
        { id: 'region', accessorKey: 'region', filterFn: 'equalsString' },
        { id: 'status', accessorKey: 'status', filterFn: 'equalsString' },
        {
          id: 'salary',
          accessorKey: 'salary',
          aggregationFn: 'sum',
          sortFn: 'basic',
        },
      ],
      keepPinnedRows: true,
      initialState: {
        grouping: ['region', 'status'],
        rowPinning: { top: ['region:EU'], bottom: [] },
      },
    })
    const coreB = tableB.getCoreRowModel()
    expect(tableB.getTopRows().map((r) => r.id)).toEqual(['region:EU'])
    // Apply global filter 'APAC' -> 'region:EU' is now filtered out / stale
    tableB.setGlobalFilter('APAC')
    expect(tableB.getTopRows()).toEqual([])
    expect(isLazyOwnGetter(coreB, 'rowsById')).toBe(true)
    expect(isLazyOwnGetter(coreB, 'flatRows')).toBe(true)

    // Also verify a completely non-existent group ID ('region:MEA') stays lazy
    tableB.setRowPinning({ top: ['region:MEA'], bottom: [] })
    expect(tableB.getTopRows()).toEqual([])
    expect(isLazyOwnGetter(coreB, 'rowsById')).toBe(true)
    expect(isLazyOwnGetter(coreB, 'flatRows')).toBe(true)

    // Section C: Filtered-out core row ID ('0') pinned under keepPinnedRows: true is kept & core stays lazy
    const tableC = constructTable({
      features: pinSortFeatures,
      data: makePinSortRows(12),
      columns: [
        { id: 'region', accessorKey: 'region', filterFn: 'equalsString' },
        { id: 'salary', accessorKey: 'salary' },
      ],
      keepPinnedRows: true,
      initialState: {
        columnFilters: [{ id: 'region', value: 'APAC' }],
        rowPinning: { top: ['0'], bottom: [] },
      },
    })
    const coreC = tableC.getCoreRowModel()
    expect(coreC.rows[0]!.original.region).toBe('NA')
    const topRowsC = tableC.getTopRows()
    expect(topRowsC.length).toBe(1)
    expect(topRowsC[0]).toBe(coreC.rows[0])
    expect(
      (topRowsC[0] as unknown as { position?: string }).position,
    ).toBe('top')
    expect(isLazyOwnGetter(coreC, 'rowsById')).toBe(true)
    expect(isLazyOwnGetter(coreC, 'flatRows')).toBe(true)

    // Section D: Leaf row ID ('2') inside a collapsed deepest group excluded until parents expand
    const tableD = constructTable({
      features: pinSortFeatures,
      data: makePinSortRows(12),
      columns: [
        { id: 'region', accessorKey: 'region' },
        { id: 'status', accessorKey: 'status' },
        { id: 'salary', accessorKey: 'salary', aggregationFn: 'sum' },
      ],
      keepPinnedRows: true,
      initialState: {
        grouping: ['region', 'status'],
        expanded: {},
        rowPinning: { top: ['2'], bottom: [] },
      },
    })
    // Row '2' belongs to region:APAC > status:Active (both collapsed)
    expect(tableD.getTopRows()).toEqual([])
    // Expanding only L0 (leaving L1 deepest group collapsed) still excludes leaf '2'
    tableD.setExpanded({ 'region:APAC': true })
    expect(tableD.getTopRows()).toEqual([])
    // Expanding both ancestor groups surfaces leaf '2' in getTopRows() and excludes it from centerRows
    tableD.setExpanded({
      'region:APAC': true,
      'region:APAC>status:Active': true,
    })
    const topRowsD = tableD.getTopRows()
    expect(topRowsD.length).toBe(1)
    expect(topRowsD[0]!.id).toBe('2')
    expect(topRowsD[0]!.parentId).toBe('region:APAC>status:Active')
    expect(tableD.getCenterRows().some((r) => r.id === '2')).toBe(false)

    // Section E: Edge IDs ('-1', '00', ' 0 ', '1e0', 'toString', 'constructor') never mis-match or materialize core.rowsById
    const edgeIds = ['-1', '00', ' 0 ', '1e0', 'toString', 'constructor']
    const tableEFlat = constructTable({
      features: pinSortFeatures,
      data: makePinSortRows(6),
      columns: [
        { id: 'region', accessorKey: 'region' },
        { id: 'salary', accessorKey: 'salary' },
      ],
      keepPinnedRows: true,
      initialState: {
        rowPinning: { top: edgeIds, bottom: [] },
      },
    })
    const coreEFlat = tableEFlat.getCoreRowModel()
    expect(tableEFlat.getTopRows()).toEqual([])
    expect(isLazyOwnGetter(coreEFlat, 'rowsById')).toBe(true)
    expect(isLazyOwnGetter(coreEFlat, 'flatRows')).toBe(true)

    const tableEGrouped = constructTable({
      features: pinSortFeatures,
      data: makePinSortRows(12),
      columns: [
        { id: 'region', accessorKey: 'region', filterFn: 'equalsString' },
        { id: 'status', accessorKey: 'status' },
        { id: 'salary', accessorKey: 'salary', aggregationFn: 'sum' },
      ],
      keepPinnedRows: true,
      initialState: {
        columnFilters: [{ id: 'region', value: 'APAC' }],
        grouping: ['region', 'status'],
        rowPinning: { top: edgeIds, bottom: [] },
      },
    })
    const coreEGrouped = tableEGrouped.getCoreRowModel()
    expect(tableEGrouped.getTopRows()).toEqual([])
    expect(isLazyOwnGetter(coreEGrouped, 'rowsById')).toBe(true)
    expect(isLazyOwnGetter(coreEGrouped, 'flatRows')).toBe(true)

    // Section F: Auto-sorting on a filtered flat table keeps filtered.flatRows lazy & produces exact sorted order
    const rowsF = makePinSortRows(20)
    const tableF = constructTable({
      features: pinSortFeatures,
      data: rowsF,
      columns: [
        { id: 'dept', accessorKey: 'dept', filterFn: 'equalsString' },
        // Deliberately omit explicit sortFn so column_getAutoSortFn / column_getAutoSortDir run
        { id: 'salary', accessorKey: 'salary' },
        { id: 'name', accessorKey: 'name' },
        { id: 'createdAt', accessorKey: 'createdAt' },
      ],
      initialState: {
        columnFilters: [{ id: 'dept', value: 'Eng' }],
      },
    })
    const coreF = tableF.getCoreRowModel()
    const filteredF = tableF.getFilteredRowModel()
    expect(filteredF !== coreF).toBe(true)
    expect(filteredF.rows.length).toBe(10)
    expect(isLazyOwnGetter(coreF, 'flatRows')).toBe(true)
    expect(isLazyOwnGetter(filteredF, 'flatRows')).toBe(true)

    // Direct auto-sort resolution helpers must keep filtered.flatRows lazy
    const salaryColF = tableF.getColumn('salary')!
    const nameColF = tableF.getColumn('name')!
    const createdAtColF = tableF.getColumn('createdAt')!
    expect(salaryColF.getAutoSortDir()).toBe('desc')
    expect(typeof salaryColF.getAutoSortFn()).toBe('function')
    expect(nameColF.getAutoSortDir()).toBe('asc')
    expect(typeof nameColF.getAutoSortFn()).toBe('function')
    expect(typeof createdAtColF.getAutoSortFn()).toBe('function')
    expect(isLazyOwnGetter(filteredF, 'flatRows')).toBe(true)

    // Sorting by salary desc without explicit sortFn
    tableF.setSorting([{ id: 'salary', desc: true }])
    const sortedFSalary = tableF.getSortedRowModel()
    const expectedEngSalariesDesc = rowsF
      .filter((r) => r.dept === 'Eng')
      .map((r) => r.salary)
      .sort((a, b) => b - a)
    expect(sortedFSalary.rows.map((r) => r.original.salary)).toEqual(
      expectedEngSalariesDesc,
    )
    expect(isLazyOwnGetter(filteredF, 'flatRows')).toBe(true)
    expect(isLazyOwnGetter(coreF, 'flatRows')).toBe(true)

    // Sorting by Date (createdAt asc) and string (name asc) without explicit sortFn also stays lazy
    tableF.setSorting([{ id: 'createdAt', desc: false }])
    const sortedFDate = tableF.getSortedRowModel()
    const expectedEngDatesAsc = rowsF
      .filter((r) => r.dept === 'Eng')
      .map((r) => r.createdAt.getTime())
      .sort((a, b) => a - b)
    expect(
      sortedFDate.rows.map((r) => r.original.createdAt.getTime()),
    ).toEqual(expectedEngDatesAsc)
    expect(isLazyOwnGetter(filteredF, 'flatRows')).toBe(true)

    tableF.setSorting([{ id: 'name', desc: false }])
    const sortedFName = tableF.getSortedRowModel()
    const expectedEngNamesAsc = rowsF
      .filter((r) => r.dept === 'Eng')
      .map((r) => r.name)
      .sort()
    expect(sortedFName.rows.map((r) => r.original.name)).toEqual(
      expectedEngNamesAsc,
    )
    expect(isLazyOwnGetter(filteredF, 'flatRows')).toBe(true)
    expect(isLazyOwnGetter(coreF, 'flatRows')).toBe(true)
  })

  it('61. Independent audit regressions: [1.1] columnDef.meta invalidates grouped/ungrouped sort & aggregation, [1.3] linearPlan partial cache guards per-row getValue/_valuesCache overrides', () => {
    // Section A [HIGH 1.1]: Grouped sort + aggregation + footer must invalidate when columnDef.meta changes
    interface MetaRow {
      dept: string
      amount: number
    }
    const metaData: Array<MetaRow> = [
      { dept: 'A', amount: 10 },
      { dept: 'A', amount: 20 },
      { dept: 'B', amount: 100 },
    ]
    const scaledSum = constructAggregationFn<typeof fullFeatures, MetaRow>({
      aggregate: ({ rows, getValue, column }) => {
        const meta: unknown = column.columnDef.meta
        const factor = (meta as { factor?: number } | undefined)?.factor ?? 1
        let sum = 0
        for (const r of rows) sum += Number(getValue(r))
        return sum * factor
      },
    })
    const makeMetaCols = (factor: number) => [
      { id: 'dept', accessorKey: 'dept' as const },
      {
        id: 'amount',
        accessorKey: 'amount' as const,
        aggregationFn: scaledSum,
        meta: { factor },
      },
    ]
    const metaTable = constructTable({
      features: fullFeatures,
      data: metaData,
      columns: makeMetaCols(1),
      initialState: {
        grouping: ['dept'],
        sorting: [{ id: 'amount', desc: true }],
      },
    })

    expect(
      metaTable
        .getSortedRowModel()
        .rows.map((r) => [r.id, r.getValue('amount')]),
    ).toEqual([
      ['dept:B', 100],
      ['dept:A', 30],
    ])
    expect(metaTable.getColumn('amount')!.getAggregationValue()).toBe(130)

    // Updating ONLY columnDef.meta.factor from 1 to -1 must re-aggregate and re-sort descending (-30 before -100)
    metaTable.setOptions((prev) => ({ ...prev, columns: makeMetaCols(-1) }))
    expect(
      metaTable
        .getSortedRowModel()
        .rows.map((r) => [r.id, r.getValue('amount')]),
    ).toEqual([
      ['dept:A', -30],
      ['dept:B', -100],
    ])
    expect(metaTable.getColumn('amount')!.getAggregationValue()).toBe(-130)

    // Ungrouped custom sortFn reading columnDef.meta must also re-sort when ONLY meta changes
    const metaSortFn = (
      a: Row<typeof fullFeatures, { id: string; n: number }>,
      b: Row<typeof fullFeatures, { id: string; n: number }>,
      colId: string,
    ) => {
      const meta: unknown = currentSortTable.getColumn(colId)?.columnDef.meta
      const sign = (meta as { sign?: number } | undefined)?.sign ?? 1
      return (a.original.n - b.original.n) * sign
    }
    const makeUngroupedCols = (sign: number) => [
      {
        id: 'n',
        accessorKey: 'n' as const,
        sortFn: metaSortFn,
        meta: { sign },
      },
    ]
    const currentSortTable = constructTable({
      features: fullFeatures,
      data: [
        { id: 'r1', n: 1 },
        { id: 'r2', n: 2 },
        { id: 'r3', n: 3 },
      ],
      columns: makeUngroupedCols(1),
      initialState: { sorting: [{ id: 'n', desc: false }] },
    })
    expect(
      currentSortTable.getSortedRowModel().rows.map((r) => r.original.id),
    ).toEqual(['r1', 'r2', 'r3'])
    currentSortTable.setOptions((prev) => ({
      ...prev,
      columns: makeUngroupedCols(-1),
    }))
    expect(
      currentSortTable.getSortedRowModel().rows.map((r) => r.original.id),
    ).toEqual(['r3', 'r2', 'r1'])

    // Section B [MEDIUM 1.3]: linearPlan pre-computed partial cache must NOT serve stale values
    // when a leaf row in an unread deepest group has row.getValue or _valuesCache overridden after group0 sweep
    interface LinearRow {
      region: string
      dept: string
      amount: number
    }
    const linearData: Array<LinearRow> = []
    for (let i = 0; i < 1200; i++) {
      linearData.push({
        region: `R${Math.floor((i % 4) / 2)}`,
        dept: `G${i % 4}`,
        amount: 10,
      })
    }
    const linearTable = constructTable({
      features: fullFeatures,
      data: linearData,
      columns: [
        { id: 'dept', accessorKey: 'dept' },
        { id: 'sumCol', accessorKey: 'amount', aggregationFn: 'sum' },
        { id: 'meanCol', accessorKey: 'amount', aggregationFn: 'mean' },
        { id: 'ucCol', accessorKey: 'amount', aggregationFn: 'uniqueCount' },
        { id: 'uCol', accessorKey: 'amount', aggregationFn: 'unique' },
      ],
      initialState: { grouping: ['dept'] },
    })

    const gRows = linearTable.getGroupedRowModel().rows
    expect(gRows).toHaveLength(4)
    // Reading group 0 triggers linearPlan sweep across all 4 groups (pre-populating ':' + key on gRows[1..3])
    expect(gRows[0]!.getValue('sumCol')).toBe(3000)
    expect(gRows[0]!.getValue('meanCol')).toBe(10)
    expect(gRows[0]!.getValue('ucCol')).toBe(1)
    expect(gRows[0]!.getValue('uCol')).toEqual([10])

    // Override coreRow1.getValue (belongs to unread G1: index 1 -> 1 % 4 === 1)
    const coreRows = linearTable.getCoreRowModel().rows
    coreRows[1]!.getValue = () => 99999 as never
    expect(gRows[1]!.getValue('sumCol')).toBe(3000 - 10 + 99999)
    expect(gRows[1]!.getValue('meanCol')).toBeCloseTo((2990 + 99999) / 300, 10)
    expect(gRows[1]!.getValue('ucCol')).toBe(2)
    expect(gRows[1]!.getValue('uCol')).toEqual([99999, 10])

    // Untouched G2 still returns exact fast-path values
    expect(gRows[2]!.getValue('sumCol')).toBe(3000)
    expect(gRows[2]!.getValue('meanCol')).toBe(10)
    expect(gRows[2]!.getValue('ucCol')).toBe(1)

    // Mutating _valuesCache on a leaf row in unread G3 (index 3 -> 3 % 4 === 3) also bypasses stale partial
    coreRows[3]!._valuesCache.sumCol = 50000
    expect(gRows[3]!.getValue('sumCol')).toBe(3000 - 10 + 50000)

    // 2-level grouping: parent aggregation merging unread deepest child after leaf override
    const multiLevelTable = constructTable({
      features: fullFeatures,
      data: linearData,
      columns: [
        { id: 'region', accessorKey: 'region' },
        { id: 'dept', accessorKey: 'dept' },
        { id: 'sumCol', accessorKey: 'amount', aggregationFn: 'sum' },
        { id: 'meanCol', accessorKey: 'amount', aggregationFn: 'mean' },
        { id: 'ucCol', accessorKey: 'amount', aggregationFn: 'uniqueCount' },
        { id: 'uCol', accessorKey: 'amount', aggregationFn: 'unique' },
      ],
      initialState: { grouping: ['region', 'dept'] },
    })
    const rRows = multiLevelTable.getGroupedRowModel().rows
    expect(rRows).toHaveLength(2)
    // Reading R0 triggers linearPlan sweep across all 4 deepest groups (G0, G1 under R0; G2, G3 under R1)
    expect(rRows[0]!.getValue('sumCol')).toBe(6000)
    expect(rRows[0]!.getValue('meanCol')).toBe(10)
    expect(rRows[0]!.getValue('ucCol')).toBe(1)
    expect(rRows[0]!.getValue('uCol')).toEqual([10])

    // Override a leaf row inside unread R1 > G2 (index 2 -> region R1, dept G2)
    multiLevelTable.getCoreRowModel().rows[2]!.getValue = () => 88888 as never
    expect(rRows[1]!.getValue('sumCol')).toBe(6000 - 10 + 88888)
    expect(rRows[1]!.getValue('meanCol')).toBeCloseTo((5990 + 88888) / 600, 10)
    expect(rRows[1]!.getValue('ucCol')).toBe(2)
    expect(rRows[1]!.getValue('uCol')).toEqual([88888, 10])
  })

  it('62. tryFastFlatSort preserves row.index tie-breaking on >= 256 flat rows with non-monotonic row.index', () => {
    interface TieRow {
      id: number
      group: number
      label: string
    }
    const count = 300
    const data: Array<TieRow> = Array.from({ length: count }, (_, i) => ({
      id: i,
      group: i % 5,
      label: `cat-${i % 3}`,
    }))

    // Custom coreRowModel returning rows with descending row.index (299..0)
    // so input array order differs from row.index order on equal keys.
    const makeNonMonotonicCore =
      (): ((table: any) => () => RowModel<any, any>) => (table: any) => {
        const base = createCoreRowModel()(table)
        return () => {
          const model = base()
          const reordered = model.rows.map((r: any, i: number) => {
            const copy = Object.assign(
              Object.create(Object.getPrototypeOf(r)),
              r,
            )
            copy.index = count - 1 - i
            return copy
          })
          return {
            rows: reordered,
            flatRows: reordered,
            rowsById: model.rowsById as Record<string, Row<any, any>>,
          }
        }
      }

    const fastTable = constructTable({
      features: {
        ...fullFeatures,
        coreRowModel: makeNonMonotonicCore(),
      },
      data,
      columns: [
        { id: 'group', accessorKey: 'group', sortFn: 'basic' },
        { id: 'label', accessorKey: 'label', sortFn: 'alphanumeric' },
      ],
    })

    const oracleTable = constructTable({
      features: {
        ...fullFeatures,
        coreRowModel: makeNonMonotonicCore(),
      },
      data,
      columns: [
        {
          id: 'group',
          accessorKey: 'group',
          sortFn: (a, b, colId) => sortFns.basic(a, b, colId),
        },
        {
          id: 'label',
          accessorKey: 'label',
          sortFn: (a, b, colId) => sortFns.alphanumeric(a, b, colId),
        },
      ],
    })

    for (const sorting of [
      [{ id: 'group', desc: false }],
      [{ id: 'group', desc: true }],
      [{ id: 'label', desc: false }],
      [
        { id: 'group', desc: false },
        { id: 'label', desc: true },
      ],
    ]) {
      fastTable.setSorting(sorting)
      oracleTable.setSorting(sorting)
      const fastIds = fastTable.getSortedRowModel().rows.map((r) => r.original.id)
      const oracleIds = oracleTable
        .getSortedRowModel()
        .rows.map((r) => r.original.id)
      expect(fastIds).toEqual(oracleIds)
      // Verify within group 0 that rows are actually ordered by ascending row.index
      // (i.e. descending original.id, opposite of input array order)
      if (sorting.length === 1 && sorting[0]!.id === 'group' && !sorting[0]!.desc) {
        const group0Ids = fastIds.slice(0, count / 5)
        expect(group0Ids[0]).toBe(295)
        expect(group0Ids[group0Ids.length - 1]).toBe(0)
      }
    }
  })
})
