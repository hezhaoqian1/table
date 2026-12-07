import { describe, expect, it, vi } from 'vitest'
import {
  columnOrderingFeature,
  columnPinningFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  constructTable,
} from '../../../../src'
import {
  column_getCanPin,
  column_getIsPinned,
  column_getPinnedIndex,
  column_pin,
  getDefaultColumnPinningState,
  row_getCenterVisibleCells,
  row_getStartVisibleCells,
  row_getEndVisibleCells,
  table_getCenterFlatHeaders,
  table_getCenterFooterGroups,
  table_getCenterHeaderGroups,
  table_getCenterLeafColumns,
  table_getCenterLeafHeaders,
  table_getCenterVisibleLeafColumns,
  table_getIsSomeColumnsPinned,
  table_getStartFlatHeaders,
  table_getStartFooterGroups,
  table_getStartHeaderGroups,
  table_getStartLeafColumns,
  table_getStartLeafHeaders,
  table_getStartVisibleLeafColumns,
  table_getPinnedLeafColumns,
  table_getPinnedVisibleLeafColumns,
  table_getEndFlatHeaders,
  table_getEndFooterGroups,
  table_getEndHeaderGroups,
  table_getEndLeafColumns,
  table_getEndLeafHeaders,
  table_getEndVisibleLeafColumns,
  table_getVisibleLeafColumns,
  table_resetColumnPinning,
  table_setColumnPinning,
} from '../../../../src/static-functions'
import { testFeatures } from '../../../fixtures/features'
import { generateTestColumnDefs } from '../../../fixtures/data/generateTestColumnDefs'
import { generateTestData } from '../../../fixtures/data/generateTestData'
import { getUpdaterResult } from '../../../helpers/testUtils'
import type {
  ColumnDef,
  ColumnPinningState,
  Table,
  TableOptions,
} from '../../../../src'
import type { Person } from '../../../fixtures/data/types'

const features = testFeatures({
  columnOrderingFeature,
  columnPinningFeature,
  columnSizingFeature,
  columnVisibilityFeature,
})

function makeTable(
  rowCount: number,
  options?: Partial<
    Omit<TableOptions<typeof features, Person>, 'data' | 'columns' | 'features'>
  >,
): Table<typeof features, Person> {
  const data = generateTestData(rowCount)
  return constructTable({
    features,
    data,
    columns: generateTestColumnDefs<typeof features>(data),
    ...options,
  })
}

describe('getDefaultColumnPinningState', () => {
  it('should return default column pinning state', () => {
    const result = getDefaultColumnPinningState()
    expect(result).toEqual({
      start: [],
      end: [],
    })
  })
})

describe('column_pin', () => {
  it('should pin column to the start', () => {
    const onColumnPinningChange = vi.fn()
    const table = makeTable(1, {
      onColumnPinningChange,
      initialState: {
        columnPinning: {
          start: [],
          end: [],
        },
      },
    })
    const column = table.getAllColumns()[0]!

    column_pin(column, 'start')

    const result = getUpdaterResult(onColumnPinningChange, {
      start: [],
      end: [],
    })

    expect(result).toEqual({
      start: [column.id],
      end: [],
    })
  })

  it('should pin column to the end', () => {
    const onColumnPinningChange = vi.fn()
    const table = makeTable(1, {
      onColumnPinningChange,
      initialState: {
        columnPinning: {
          start: [],
          end: [],
        },
      },
    })
    const column = table.getAllColumns()[0]!

    column_pin(column, 'end')

    const result = getUpdaterResult(onColumnPinningChange, {
      start: [],
      end: [],
    })

    expect(result).toEqual({
      start: [],
      end: [column.id],
    })
  })

  it('should unpin column when false is passed', () => {
    const onColumnPinningChange = vi.fn()
    const table = makeTable(1, {
      onColumnPinningChange,
      initialState: {
        columnPinning: {
          start: ['id'],
          end: [],
        },
      },
    })
    const column = table.getColumn('id')!

    column_pin(column, false)

    const result = getUpdaterResult(onColumnPinningChange, {
      start: ['id'],
      end: [],
    })

    expect(result).toEqual({
      start: [],
      end: [],
    })
  })
})

describe('column_getCanPin', () => {
  it('should return true when column pinning is enabled', () => {
    const table = makeTable(1)
    const column = table.getAllColumns()[0]!

    const result = column_getCanPin(column)

    expect(result).toBe(true)
  })

  it('should return false when column pinning is disabled globally', () => {
    const table = makeTable(1, {
      enableColumnPinning: false,
    })
    const column = table.getAllColumns()[0]!

    const result = column_getCanPin(column)

    expect(result).toBe(false)
  })

  it('should return false when column pinning is disabled for specific column', () => {
    const columns: Array<ColumnDef<typeof features, Person, any>> = [
      { accessorKey: 'firstName', id: 'firstName', enablePinning: false },
    ]
    const table = constructTable({
      features,
      data: generateTestData(1),
      columns,
    })
    const column = table.getAllColumns()[0]!

    const result = column_getCanPin(column)

    expect(result).toBe(false)
  })
})

describe('column_getIsPinned', () => {
  it('should return start when column is pinned start', () => {
    const table = makeTable(1, {
      initialState: {
        columnPinning: {
          start: ['firstName'],
          end: [],
        },
      },
    })
    const column = table.getColumn('firstName')!

    const result = column_getIsPinned(column)

    expect(result).toBe('start')
  })

  it('should return end when column is pinned end', () => {
    const table = makeTable(1, {
      initialState: {
        columnPinning: {
          start: [],
          end: ['firstName'],
        },
      },
    })
    const column = table.getColumn('firstName')!

    const result = column_getIsPinned(column)

    expect(result).toBe('end')
  })

  it('should return false when column is not pinned', () => {
    const table = makeTable(1)
    const column = table.getColumn('firstName')!

    const result = column_getIsPinned(column)

    expect(result).toBe(false)
  })

  it('should prefer start when column is pinned in both regions', () => {
    const table = makeTable(1, {
      initialState: {
        columnPinning: {
          start: ['firstName'],
          end: ['firstName'],
        },
      },
    })
    const column = table.getColumn('firstName')!

    expect(column_getIsPinned(column)).toBe('start')
  })

  it('should report the pinned region of a group column from its leaf columns', () => {
    const columns: Array<ColumnDef<typeof features, Person, any>> = [
      {
        id: 'name',
        header: 'Name',
        columns: [
          { accessorKey: 'firstName', id: 'firstName' },
          { accessorKey: 'lastName', id: 'lastName' },
        ],
      },
    ]
    const table = constructTable({
      features,
      columns,
      data: [],
      initialState: {
        columnPinning: {
          start: [],
          end: ['lastName'],
        },
      },
    })
    const groupColumn = table.getAllColumns()[0]!

    expect(column_getIsPinned(groupColumn)).toBe('end')
  })
})

describe('table_setColumnPinning', () => {
  it('should call onColumnPinningChange with updater', () => {
    const onColumnPinningChange = vi.fn()
    const table = makeTable(1, {
      onColumnPinningChange,
    })

    table_setColumnPinning(table, {
      start: ['firstName'],
      end: [],
    })

    expect(
      getUpdaterResult(onColumnPinningChange, { start: [], end: [] }),
    ).toEqual({
      start: ['firstName'],
      end: [],
    })
  })
})

describe('table_resetColumnPinning', () => {
  it('should reset to default state when defaultState is true', () => {
    const onColumnPinningChange = vi.fn()
    const table = makeTable(1, {
      onColumnPinningChange,
      state: { columnPinning: { start: ['firstName'], end: [] } },
    })

    table_resetColumnPinning(table, true)

    expect(
      getUpdaterResult(onColumnPinningChange, {
        start: ['firstName'],
        end: [],
      }),
    ).toEqual({ start: [], end: [] })
  })

  it('should reset to initial state when defaultState is false', () => {
    const onColumnPinningChange = vi.fn()
    const initialState = {
      columnPinning: {
        start: ['firstName'],
        end: [],
      },
    }
    const table = makeTable(1, {
      onColumnPinningChange,
      initialState,
      state: { columnPinning: { start: [], end: [] } },
    })

    table_resetColumnPinning(table, false)

    expect(
      getUpdaterResult(onColumnPinningChange, { start: [], end: [] }),
    ).toEqual({ start: ['firstName'], end: [] })
  })
})

describe('table_getIsSomeColumnsPinned', () => {
  it('should return true when columns are pinned start', () => {
    const table = makeTable(1, {
      initialState: {
        columnPinning: {
          start: ['firstName'],
          end: [],
        },
      },
    })

    const result = table_getIsSomeColumnsPinned(table)

    expect(result).toBe(true)
  })

  it('should return true when columns are pinned end', () => {
    const table = makeTable(1, {
      initialState: {
        columnPinning: {
          start: [],
          end: ['firstName'],
        },
      },
    })

    const result = table_getIsSomeColumnsPinned(table)

    expect(result).toBe(true)
  })

  it('should return false when no columns are pinned', () => {
    const table = makeTable(1)

    const result = table_getIsSomeColumnsPinned(table)

    expect(result).toBe(false)
  })

  it('should check specific position when position parameter is provided', () => {
    const table = makeTable(1, {
      initialState: {
        columnPinning: {
          start: ['firstName'],
          end: [],
        },
      },
    })

    expect(table_getIsSomeColumnsPinned(table, 'start')).toBe(true)
    expect(table_getIsSomeColumnsPinned(table, 'end')).toBe(false)
  })
})

describe('column_getPinnedIndex', () => {
  it('should return index of pinned column', () => {
    const table = makeTable(2, {
      initialState: {
        columnPinning: {
          start: ['firstName', 'lastName'],
          end: [],
        },
      },
    })
    const column = table.getColumn('lastName')!

    const result = column_getPinnedIndex(column)

    expect(result).toBe(1)
  })

  it('should return 0 when column is not pinned', () => {
    const table = makeTable(1)
    const column = table.getColumn('firstName')!

    const result = column_getPinnedIndex(column)

    expect(result).toBe(0)
  })
})

describe('row_getCenterVisibleCells', () => {
  it('should return only unpinned visible cells', () => {
    const table = makeTable(1, {
      initialState: {
        columnPinning: {
          start: ['firstName'],
          end: ['lastName'],
        },
      },
    })
    const row = table.getRowModel().rows[0]!

    const centerCells = row_getCenterVisibleCells(row)

    expect(centerCells.map((cell) => cell.column.id)).not.toContain('firstName')
    expect(centerCells.map((cell) => cell.column.id)).not.toContain('lastName')
    expect(centerCells.length).toBeGreaterThan(0)
  })

  it('should return the shared visible cells array when nothing is pinned', () => {
    const table = makeTable(1)
    const row = table.getRowModel().rows[0]!

    expect(row.getCenterVisibleCells()).toBe(row.getVisibleCells())
  })
})

describe('row_getStartVisibleCells', () => {
  it('should return only start pinned cells', () => {
    const table = makeTable(1, {
      initialState: {
        columnPinning: {
          start: ['firstName'],
          end: ['lastName'],
        },
      },
    })
    const row = table.getRowModel().rows[0]!

    const leftCells = row_getStartVisibleCells(row)

    expect(leftCells).toHaveLength(1)
    expect(leftCells[0]?.column.id).toBe('firstName')
  })

  it('should return empty array when no columns are pinned start', () => {
    const table = makeTable(1)
    const row = table.getRowModel().rows[0]!

    const leftCells = row_getStartVisibleCells(row)

    expect(leftCells).toHaveLength(0)
  })
})

describe('row_getEndVisibleCells', () => {
  it('should return only end pinned cells', () => {
    const table = makeTable(1, {
      initialState: {
        columnPinning: {
          start: ['firstName'],
          end: ['lastName'],
        },
      },
    })
    const row = table.getRowModel().rows[0]!

    const rightCells = row_getEndVisibleCells(row)

    expect(rightCells).toHaveLength(1)
    expect(rightCells[0]?.column.id).toBe('lastName')
  })

  it('should return empty array when no columns are pinned end', () => {
    const table = makeTable(1)
    const row = table.getRowModel().rows[0]!

    const rightCells = row_getEndVisibleCells(row)

    expect(rightCells).toHaveLength(0)
  })
})

describe('table_getStartHeaderGroups', () => {
  it('should return header groups for start pinned columns', () => {
    const table = makeTable(1, {
      initialState: {
        columnPinning: {
          start: ['firstName'],
          end: [],
        },
      },
    })

    const headerGroups = table_getStartHeaderGroups(table)

    expect(headerGroups[0]?.headers[0]?.column.id).toBe('firstName')
  })
})

describe('table_getEndHeaderGroups', () => {
  it('should return header groups for end pinned columns', () => {
    const table = makeTable(1, {
      initialState: {
        columnPinning: {
          start: [],
          end: ['lastName'],
        },
      },
    })

    const headerGroups = table_getEndHeaderGroups(table)

    expect(headerGroups[0]?.headers[0]?.column.id).toBe('lastName')
  })
})

describe('table_getCenterHeaderGroups', () => {
  it('should return header groups for unpinned columns', () => {
    const table = makeTable(1, {
      initialState: {
        columnPinning: {
          start: ['firstName'],
          end: ['lastName'],
        },
      },
    })

    const headerGroups = table_getCenterHeaderGroups(table)
    const centerColumnIds = headerGroups[0]?.headers.map(
      (header) => header.column.id,
    )

    expect(centerColumnIds).not.toContain('firstName')
    expect(centerColumnIds).not.toContain('lastName')
    expect(headerGroups[0]?.headers.length).toBeGreaterThan(0)
  })

  it('should include all visible columns when nothing is pinned', () => {
    const table = makeTable(1)

    const headerGroups = table_getCenterHeaderGroups(table)

    expect(headerGroups[0]?.headers.map((header) => header.column.id)).toEqual(
      table_getVisibleLeafColumns(table).map((col) => col.id),
    )
  })
})

describe('header group ids', () => {
  it('should preserve depth and family prefixes for grouped columns', () => {
    const data = generateTestData(1)
    const groupedColumns: Array<ColumnDef<typeof features, Person, any>> = [
      {
        id: 'identity',
        columns: [
          { accessorKey: 'firstName', id: 'firstName' },
          { accessorKey: 'age', id: 'age' },
          { accessorKey: 'lastName', id: 'lastName' },
        ],
      },
    ]
    const table = constructTable<typeof features, Person>({
      features,
      data,
      columns: groupedColumns,
      initialState: {
        columnPinning: {
          start: ['firstName'],
          end: ['lastName'],
        },
      },
    })

    const start = table_getStartHeaderGroups(table)
    const center = table_getCenterHeaderGroups(table)
    const end = table_getEndHeaderGroups(table)

    expect(start.map((group) => group.id)).toEqual(['start_0', 'start_1'])
    expect(center.map((group) => group.id)).toEqual(['center_0', 'center_1'])
    expect(end.map((group) => group.id)).toEqual(['end_0', 'end_1'])
    expect(start[0]!.headers[0]!.id).toBe('start_1_identity_firstName')
    expect(center[0]!.headers[0]!.id).toBe('center_1_identity_age')
    expect(end[0]!.headers[0]!.id).toBe('end_1_identity_lastName')
    expect(start[1]!.headers[0]!.id).toBe('firstName')
    expect(center[1]!.headers[0]!.id).toBe('age')
    expect(end[1]!.headers[0]!.id).toBe('lastName')
  })
})

describe('table_getStartLeafColumns', () => {
  it('should return start pinned leaf columns', () => {
    const table = makeTable(1, {
      initialState: {
        columnPinning: {
          start: ['firstName'],
          end: [],
        },
      },
    })

    const leafColumns = table_getStartLeafColumns(table)

    expect(leafColumns).toHaveLength(1)
    expect(leafColumns[0]?.id).toBe('firstName')
  })
})

describe('table_getEndLeafColumns', () => {
  it('should return end pinned leaf columns', () => {
    const table = makeTable(1, {
      initialState: {
        columnPinning: {
          start: [],
          end: ['lastName'],
        },
      },
    })

    const leafColumns = table_getEndLeafColumns(table)

    expect(leafColumns).toHaveLength(1)
    expect(leafColumns[0]?.id).toBe('lastName')
  })
})

describe('table_getCenterLeafColumns', () => {
  it('should return unpinned leaf columns', () => {
    const table = makeTable(1, {
      initialState: {
        columnPinning: {
          start: ['firstName'],
          end: ['lastName'],
        },
      },
    })

    const leafColumns = table_getCenterLeafColumns(table)
    const centerColumnIds = leafColumns.map((col) => col.id)

    expect(centerColumnIds).not.toContain('firstName')
    expect(centerColumnIds).not.toContain('lastName')
    expect(leafColumns.length).toBeGreaterThan(0)
  })

  it('should return the shared leaf columns array when nothing is pinned', () => {
    const table = makeTable(1)

    expect(table_getCenterLeafColumns(table)).toBe(table.getAllLeafColumns())
  })
})

describe('table_getPinnedLeafColumns', () => {
  it('should return start pinned leaf columns when position is start', () => {
    const table = makeTable(1, {
      initialState: {
        columnPinning: {
          start: ['firstName'],
          end: [],
        },
      },
    })

    const leafColumns = table_getPinnedLeafColumns(table, 'start')

    expect(leafColumns).toHaveLength(1)
    expect(leafColumns[0]?.id).toBe('firstName')
  })

  it('should return end pinned leaf columns when position is end', () => {
    const table = makeTable(1, {
      initialState: {
        columnPinning: {
          start: [],
          end: ['lastName'],
        },
      },
    })

    const leafColumns = table_getPinnedLeafColumns(table, 'end')

    expect(leafColumns).toHaveLength(1)
    expect(leafColumns[0]?.id).toBe('lastName')
  })

  it('should return center leaf columns when position is center', () => {
    const table = makeTable(1, {
      initialState: {
        columnPinning: {
          start: ['firstName'],
          end: ['lastName'],
        },
      },
    })

    const leafColumns = table_getPinnedLeafColumns(table, 'center')

    expect(leafColumns.length).toBeGreaterThan(0)
    expect(leafColumns.map((col) => col.id)).not.toContain('firstName')
    expect(leafColumns.map((col) => col.id)).not.toContain('lastName')
  })
})

describe('table_getPinnedVisibleLeafColumns', () => {
  it('should return visible leaf columns for specified position', () => {
    const table = makeTable(1, {
      initialState: {
        columnPinning: {
          start: ['firstName'],
          end: ['lastName'],
        },
        columnVisibility: {
          age: false,
        },
      },
    })

    const leftColumns = table_getPinnedVisibleLeafColumns(table, 'start')
    const rightColumns = table_getPinnedVisibleLeafColumns(table, 'end')
    const centerColumns = table_getPinnedVisibleLeafColumns(table, 'center')

    expect(leftColumns[0]?.id).toBe('firstName')
    expect(rightColumns[0]?.id).toBe('lastName')
    expect(centerColumns.map((col) => col.id)).not.toContain('age')
  })

  it('should return all visible leaf columns when no position specified', () => {
    const table = makeTable(1, {
      initialState: {
        columnVisibility: {
          age: false,
        },
      },
    })

    const leafColumns = table_getPinnedVisibleLeafColumns(table)

    expect(leafColumns.map((col) => col.id)).not.toContain('age')
    expect(leafColumns.length).toBe(table_getVisibleLeafColumns(table).length)
  })
})

describe('column pinning table instance APIs', () => {
  it('should expose pinned leaf column APIs on the table instance', () => {
    const table = makeTable(1, {
      initialState: {
        columnPinning: {
          start: ['firstName'],
          end: ['lastName'],
        },
        columnVisibility: {
          age: false,
        },
      },
    })

    expect(table.getPinnedLeafColumns('start').map((col) => col.id)).toEqual([
      'firstName',
    ])
    expect(
      table.getPinnedVisibleLeafColumns('center').map((col) => col.id),
    ).not.toContain('age')
  })

  it('should pass method arguments into memoized prototype API dependencies', () => {
    const table = makeTable(1, {
      initialState: {
        columnPinning: {
          start: ['firstName'],
          end: [],
        },
      },
    })

    expect(table.getColumn('firstName')!.getStart('start')).toBe(0)
  })

  it('should update center visible columns when column order changes', () => {
    const table = makeTable(1)

    expect(table.getCenterVisibleLeafColumns().map((col) => col.id)).toEqual([
      'id',
      'firstName',
      'lastName',
      'age',
      'visits',
      'progress',
      'status',
      'subRows',
    ])
    expect(table.getColumn('lastName')!.getStart('center')).toBe(300)

    table.setColumnOrder([
      'lastName',
      'firstName',
      'id',
      'age',
      'visits',
      'progress',
      'status',
      'subRows',
    ])

    expect(table.getCenterVisibleLeafColumns().map((col) => col.id)).toEqual([
      'lastName',
      'firstName',
      'id',
      'age',
      'visits',
      'progress',
      'status',
      'subRows',
    ])
    expect(table.getColumn('lastName')!.getStart('center')).toBe(0)
  })
})

describe('table_getFooterGroups', () => {
  it('should return footer groups for start pinned columns', () => {
    const table = makeTable(1, {
      initialState: {
        columnPinning: {
          start: ['firstName'],
          end: [],
        },
      },
    })

    const footerGroups = table_getStartFooterGroups(table)

    expect(footerGroups[0]?.headers[0]?.column.id).toBe('firstName')
  })

  it('should return footer groups for end pinned columns', () => {
    const table = makeTable(1, {
      initialState: {
        columnPinning: {
          start: [],
          end: ['lastName'],
        },
      },
    })

    const footerGroups = table_getEndFooterGroups(table)

    expect(footerGroups[0]?.headers[0]?.column.id).toBe('lastName')
  })

  it('should return footer groups for center columns', () => {
    const table = makeTable(1, {
      initialState: {
        columnPinning: {
          start: ['firstName'],
          end: ['lastName'],
        },
      },
    })

    const footerGroups = table_getCenterFooterGroups(table)
    const centerColumnIds = footerGroups[0]?.headers.map(
      (header) => header.column.id,
    )

    expect(centerColumnIds).not.toContain('firstName')
    expect(centerColumnIds).not.toContain('lastName')
    expect(footerGroups[0]?.headers.length).toBeGreaterThan(0)
  })
})

describe('table_getFlatHeaders', () => {
  it('should return flat headers for start pinned columns', () => {
    const table = makeTable(1, {
      initialState: {
        columnPinning: {
          start: ['firstName'],
          end: [],
        },
      },
    })

    const flatHeaders = table_getStartFlatHeaders(table)

    expect(flatHeaders).toHaveLength(1)
    expect(flatHeaders[0]?.column.id).toBe('firstName')
  })

  it('should return flat headers for end pinned columns', () => {
    const table = makeTable(1, {
      initialState: {
        columnPinning: {
          start: [],
          end: ['lastName'],
        },
      },
    })

    const flatHeaders = table_getEndFlatHeaders(table)

    expect(flatHeaders).toHaveLength(1)
    expect(flatHeaders[0]?.column.id).toBe('lastName')
  })

  it('should return flat headers for center columns', () => {
    const table = makeTable(1, {
      initialState: {
        columnPinning: {
          start: ['firstName'],
          end: ['lastName'],
        },
      },
    })

    const flatHeaders = table_getCenterFlatHeaders(table)
    const centerColumnIds = flatHeaders.map((header) => header.column.id)

    expect(centerColumnIds).not.toContain('firstName')
    expect(centerColumnIds).not.toContain('lastName')
    expect(flatHeaders.length).toBeGreaterThan(0)
  })
})

describe('pinned leaf headers and visible leaf columns', () => {
  function makePinnedTable() {
    return makeTable(1, {
      initialState: {
        columnPinning: {
          start: ['firstName'],
          end: ['lastName'],
        },
        columnVisibility: {
          age: false,
        },
      },
    })
  }

  it('table_getStartLeafHeaders should return headers for start pinned columns', () => {
    const table = makePinnedTable()

    expect(
      table_getStartLeafHeaders(table).map((header) => header.column.id),
    ).toEqual(['firstName'])
  })

  it('table_getEndLeafHeaders should return headers for end pinned columns', () => {
    const table = makePinnedTable()

    expect(
      table_getEndLeafHeaders(table).map((header) => header.column.id),
    ).toEqual(['lastName'])
  })

  it('table_getCenterLeafHeaders should return headers for unpinned columns', () => {
    const table = makePinnedTable()
    const centerIds = table_getCenterLeafHeaders(table).map(
      (header) => header.column.id,
    )

    expect(centerIds).not.toContain('firstName')
    expect(centerIds).not.toContain('lastName')
    expect(centerIds.length).toBeGreaterThan(0)
  })

  it('table_getStartVisibleLeafColumns should return visible start pinned columns', () => {
    const table = makePinnedTable()

    expect(
      table_getStartVisibleLeafColumns(table).map((col) => col.id),
    ).toEqual(['firstName'])
  })

  it('table_getEndVisibleLeafColumns should return visible end pinned columns', () => {
    const table = makePinnedTable()

    expect(table_getEndVisibleLeafColumns(table).map((col) => col.id)).toEqual([
      'lastName',
    ])
  })

  it('table_getCenterVisibleLeafColumns should exclude pinned and hidden columns', () => {
    const table = makePinnedTable()
    const centerIds = table_getCenterVisibleLeafColumns(table).map(
      (col) => col.id,
    )

    expect(centerIds).not.toContain('firstName')
    expect(centerIds).not.toContain('lastName')
    expect(centerIds).not.toContain('age')
    expect(centerIds.length).toBeGreaterThan(0)
  })
})

describe('PR-3b hardening: partial pinning state, group priority, unregistered visibility, defaultColumn, header groups & prototype keys', () => {
  it('handles partial initialState.columnPinning and partial controlled state.columnPinning across all APIs without crashing', () => {
    // 1. Partial initialState variants: omitted end, omitted start, explicit undefined end
    const initStartOnly = makeTable(2, {
      initialState: {
        columnPinning: { start: ['firstName'] } as ColumnPinningState,
      },
    })
    expect(initStartOnly.atoms.columnPinning.get()).toEqual({
      start: ['firstName'],
      end: [],
    })
    expect(initStartOnly.getStartLeafColumns().map((c) => c.id)).toEqual([
      'firstName',
    ])
    expect(initStartOnly.getEndLeafColumns()).toEqual([])
    initStartOnly.setColumnPinning({ start: [], end: ['lastName'] })
    initStartOnly.resetColumnPinning(false)
    expect(initStartOnly.atoms.columnPinning.get()).toEqual({
      start: ['firstName'],
      end: [],
    })

    const initEndOnly = makeTable(2, {
      initialState: {
        columnPinning: { end: ['lastName'] } as ColumnPinningState,
      },
    })
    expect(initEndOnly.atoms.columnPinning.get()).toEqual({
      start: [],
      end: ['lastName'],
    })

    const initExplicitUndef = makeTable(2, {
      initialState: {
        columnPinning: {
          start: ['firstName'],
          end: undefined,
        } as unknown as ColumnPinningState,
      },
    })
    expect(initExplicitUndef.atoms.columnPinning.get()).toEqual({
      start: ['firstName'],
      end: [],
    })

    // 2. Partial controlled state.columnPinning (missing end)
    let controlled = { start: ['firstName'] } as ColumnPinningState
    const controlledTable = makeTable(2, {
      state: {
        get columnPinning() {
          return controlled
        },
      },
      onColumnPinningChange: (updater) => {
        controlled =
          typeof updater === 'function' ? updater(controlled) : updater
      },
    })

    const row = controlledTable.getRowModel().rows[0]!
    expect(controlledTable.getIsSomeColumnsPinned()).toBe(true)
    expect(controlledTable.getIsSomeColumnsPinned('start')).toBe(true)
    expect(controlledTable.getIsSomeColumnsPinned('end')).toBe(false)
    expect(controlledTable.getColumn('firstName')!.getIsPinned()).toBe('start')
    expect(controlledTable.getColumn('firstName')!.getPinnedIndex()).toBe(0)
    expect(controlledTable.getColumn('lastName')!.getIsPinned()).toBe(false)
    expect(controlledTable.getColumn('lastName')!.getPinnedIndex()).toBe(0)
    expect(controlledTable.getStartLeafColumns().map((c) => c.id)).toEqual([
      'firstName',
    ])
    expect(controlledTable.getEndLeafColumns()).toEqual([])
    expect(
      controlledTable.getCenterLeafColumns().map((c) => c.id),
    ).not.toContain('firstName')
    expect(row.getVisibleCells()[0]!.column.id).toBe('firstName')
    expect(row.getStartVisibleCells().map((c) => c.column.id)).toEqual([
      'firstName',
    ])
    expect(row.getEndVisibleCells()).toEqual([])
    expect(
      row.getCenterVisibleCells().map((c) => c.column.id),
    ).not.toContain('firstName')
    expect(controlledTable.getHeaderGroups()[0]!.headers[0]!.column.id).toBe(
      'firstName',
    )
    expect(
      controlledTable.getStartHeaderGroups()[0]!.headers.map((h) => h.column.id),
    ).toEqual(['firstName'])
    expect(controlledTable.getEndHeaderGroups()[0]!.headers).toEqual([])
    expect(
      controlledTable
        .getCenterHeaderGroups()[0]!
        .headers.map((h) => h.column.id),
    ).not.toContain('firstName')

    // column.pin against partial controlled state succeeds cleanly
    controlledTable.getColumn('lastName')!.pin('end')
    expect(controlled).toEqual({ start: ['firstName'], end: ['lastName'] })
  })

  it('gives start priority over end on group columns with mixed leaf pinning (leaf 0 end, leaf 1 start)', () => {
    const data = generateTestData(1)
    const groupedColumns: Array<ColumnDef<typeof features, Person, unknown>> = [
      {
        id: 'nameGroup',
        header: 'Name',
        columns: [
          { accessorKey: 'firstName', id: 'firstName' },
          { accessorKey: 'lastName', id: 'lastName' },
        ],
      },
      {
        id: 'metricsGroup',
        header: 'Metrics',
        columns: [
          { accessorKey: 'age', id: 'age' },
          { accessorKey: 'visits', id: 'visits' },
        ],
      },
    ]

    const table = constructTable({
      features,
      data,
      columns: groupedColumns,
      initialState: {
        columnPinning: {
          start: ['lastName'], // leaf 1 of nameGroup
          end: ['firstName', 'visits'], // leaf 0 of nameGroup, leaf 1 of metricsGroup
        },
      },
    })

    const nameGroup = table.getColumn('nameGroup')!
    const metricsGroup = table.getColumn('metricsGroup')!
    expect(nameGroup.getIsPinned()).toBe('start')
    expect(metricsGroup.getIsPinned()).toBe('end')
  })

  it('ignores initialState.columnVisibility when columnVisibilityFeature is NOT registered', () => {
    const pinningOnlyFeatures = testFeatures({
      columnPinningFeature,
    })
    const data = generateTestData(2)
    const columns = generateTestColumnDefs<typeof pinningOnlyFeatures>(data)

    const table = constructTable({
      features: pinningOnlyFeatures,
      data,
      columns,
      initialState: {
        columnPinning: { start: ['firstName'], end: ['lastName'] },
        // Unregistered feature state must NOT hide cells in row.getStart/EndVisibleCells
        ...({
          columnVisibility: { firstName: false, lastName: false },
        } as Record<string, unknown>),
      },
    })

    const row = table.getRowModel().rows[0]!
    expect(row.getStartVisibleCells().map((c) => c.column.id)).toEqual([
      'firstName',
    ])
    expect(row.getEndVisibleCells().map((c) => c.column.id)).toEqual([
      'lastName',
    ])
  })

  it('recomputes leaf & visible column memos on setOptions({ defaultColumn }) and avoids cross-side invalidation & empty-side getAllCells()', () => {
    const data = generateTestData(2)
    const columns = generateTestColumnDefs<typeof features>(data)
    const table = constructTable({
      features,
      data,
      columns,
      defaultColumn: { size: 100 },
      initialState: {
        columnPinning: { start: ['firstName'], end: ['lastName'] },
        columnVisibility: { age: false },
      },
    })

    const startBefore = table.getStartLeafColumns()
    const endBefore = table.getEndLeafColumns()
    const centerBefore = table.getCenterLeafColumns()
    const startVisBefore = table.getStartVisibleLeafColumns()
    const endVisBefore = table.getEndVisibleLeafColumns()
    const centerVisBefore = table.getCenterVisibleLeafColumns()
    const visLeafBefore = table.getVisibleLeafColumns()
    const visFlatBefore = table.getVisibleFlatColumns()

    expect(startBefore[0]!.columnDef.size).toBe(100)
    expect(visFlatBefore[0]!.columnDef.size).toBe(100)

    // Pinning only end must NOT invalidate getStartLeafColumns()
    table.setColumnPinning((prev) => ({
      start: prev.start,
      end: ['lastName', 'visits'],
    }))
    expect(table.getStartLeafColumns()).toBe(startBefore)
    expect(table.getEndLeafColumns().map((c) => c.id)).toEqual([
      'lastName',
      'visits',
    ])

    // Updating options.defaultColumn must refresh ALL 8 column memos
    table.setOptions((prev) => ({ ...prev, defaultColumn: { size: 222 } }))

    expect(table.getStartLeafColumns()).not.toBe(startBefore)
    expect(table.getEndLeafColumns()).not.toBe(endBefore)
    expect(table.getCenterLeafColumns()).not.toBe(centerBefore)
    expect(table.getStartVisibleLeafColumns()).not.toBe(startVisBefore)
    expect(table.getEndVisibleLeafColumns()).not.toBe(endVisBefore)
    expect(table.getCenterVisibleLeafColumns()).not.toBe(centerVisBefore)
    expect(table.getVisibleLeafColumns()).not.toBe(visLeafBefore)
    expect(table.getVisibleFlatColumns()).not.toBe(visFlatBefore)

    expect(table.getStartLeafColumns()[0]!.columnDef.size).toBe(222)
    expect(table.getEndLeafColumns()[0]!.columnDef.size).toBe(222)
    expect(table.getCenterLeafColumns()[0]!.columnDef.size).toBe(222)
    expect(table.getStartVisibleLeafColumns()[0]!.columnDef.size).toBe(222)
    expect(table.getEndVisibleLeafColumns()[0]!.columnDef.size).toBe(222)
    expect(table.getCenterVisibleLeafColumns()[0]!.columnDef.size).toBe(222)
    expect(table.getVisibleLeafColumns()[0]!.columnDef.size).toBe(222)
    expect(table.getVisibleFlatColumns()[0]!.columnDef.size).toBe(222)

    // Empty start/end side must NOT call row.getAllCells()
    const emptyPinTable = makeTable(1)
    const unpinnedRow = emptyPinTable.getRowModel().rows[0]!
    const getAllCellsSpy = vi.spyOn(unpinnedRow, 'getAllCells')
    expect(unpinnedRow.getStartVisibleCells()).toEqual([])
    expect(unpinnedRow.getEndVisibleCells()).toEqual([])
    expect(getAllCellsSpy).not.toHaveBeenCalled()
  })

  it('preserves buildHeaderGroups maxDepth empty HeaderGroup contract when start or end is empty', () => {
    const data = generateTestData(1)
    const twoLevelCols: Array<ColumnDef<typeof features, Person, unknown>> = [
      {
        id: 'outer',
        header: 'Outer',
        columns: [
          { accessorKey: 'firstName', id: 'firstName' },
          { accessorKey: 'lastName', id: 'lastName' },
        ],
      },
    ]

    const table = constructTable({
      features,
      data,
      columns: twoLevelCols,
      initialState: { columnPinning: { start: [], end: [] } },
    })

    const startGroups = table.getStartHeaderGroups()
    const endGroups = table.getEndHeaderGroups()
    expect(startGroups).toHaveLength(2)
    expect(endGroups).toHaveLength(2)
    expect(startGroups.every((g) => g.headers.length === 0)).toBe(true)
    expect(endGroups.every((g) => g.headers.length === 0)).toBe(true)
  })

  it('handles prototype-polluting column IDs, duplicate pinned IDs, same ID in start & end, and mocked getAllCells() order/length divergence', () => {
    interface ProtoRow {
      a: string
      b: string
      c: string
      d: string
    }

    const data: Array<ProtoRow> = [{ a: '1', b: '2', c: '3', d: '4' }]
    const columns: Array<ColumnDef<typeof features, ProtoRow, unknown>> = [
      { id: '__proto__', accessorFn: (r) => r.a },
      { id: 'constructor', accessorFn: (r) => r.b },
      { id: 'toString', accessorFn: (r) => r.c },
      { id: 'normal', accessorFn: (r) => r.d },
    ]

    const table = constructTable({
      features,
      data,
      columns,
      initialState: {
        columnPinning: {
          start: ['__proto__', '__proto__', 'missing', 'constructor'],
          end: ['constructor', 'toString', 'toString', 'ghost'],
        },
      },
    })

    const row = table.getRowModel().rows[0]!

    // Start wins over end for getIsPinned on same column in both sides
    expect(table.getColumn('constructor')!.getIsPinned()).toBe('start')
    expect(table.getColumn('__proto__')!.getIsPinned()).toBe('start')
    expect(table.getColumn('toString')!.getIsPinned()).toBe('end')
    expect(table.getColumn('normal')!.getIsPinned()).toBe(false)

    // Duplicates & both-side presence preserved in orderByColumnPinning & visible cell regions
    expect(row.getStartVisibleCells().map((c) => c.column.id)).toEqual([
      '__proto__',
      '__proto__',
      'constructor',
    ])
    expect(row.getEndVisibleCells().map((c) => c.column.id)).toEqual([
      'constructor',
      'toString',
      'toString',
    ])
    expect(row.getCenterVisibleCells().map((c) => c.column.id)).toEqual([
      'normal',
    ])
    expect(row.getVisibleCells().map((c) => c.column.id)).toEqual([
      '__proto__',
      '__proto__',
      'constructor',
      'normal',
      'constructor',
      'toString',
      'toString',
    ])
    expect(
      table.getHeaderGroups()[0]!.headers.map((h) => h.column.id),
    ).toEqual([
      '__proto__',
      '__proto__',
      'constructor',
      'normal',
      'constructor',
      'toString',
      'toString',
    ])

    // Mocked row.getAllCells() with same length in reversed order falls back safely
    const origCells = row.getAllCells()
    const reversedCells = origCells.slice().reverse()
    vi.spyOn(row, 'getAllCells').mockReturnValue(reversedCells)
    expect(row_getStartVisibleCells(row).map((c) => c.column.id)).toEqual([
      '__proto__',
      '__proto__',
      'constructor',
    ])
    expect(row_getEndVisibleCells(row).map((c) => c.column.id)).toEqual([
      'constructor',
      'toString',
      'toString',
    ])
  })

  it('P1-audit: keeps cell.position synced across cached getStartVisibleCells and getEndVisibleCells hits', () => {
    const startArr = ['firstName']
    const table = makeTable(1, {
      initialState: {
        columnPinning: { start: startArr, end: [] },
      },
    })
    const row = table.getRowModel().rows[0]!
    const posOf = (cell: unknown) =>
      (cell as { position?: string }).position

    expect(posOf(row.getStartVisibleCells()[0])).toBe('start')
    table.setColumnPinning({ start: [], end: ['firstName'] })
    expect(posOf(row.getEndVisibleCells()[0])).toBe('end')
    // Restoring the exact previous start array hits slot 's' in getCachedRowCells
    table.setColumnPinning({ start: startArr, end: [] })
    expect(posOf(row.getStartVisibleCells()[0])).toBe('start')

    // Overlapping start & end on the same column must also re-sync position
    table.setColumnPinning({ start: ['firstName'], end: ['firstName'] })
    expect(posOf(row.getStartVisibleCells()[0])).toBe('start')
    expect(posOf(row.getEndVisibleCells()[0])).toBe('end')
    expect(posOf(row.getStartVisibleCells()[0])).toBe('start')
  })
})
