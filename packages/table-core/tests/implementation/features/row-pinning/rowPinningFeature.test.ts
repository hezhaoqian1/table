import { describe, expect, it, vi } from 'vitest'
import {
  columnGroupingFeature,
  constructTable,
  createExpandedRowModel,
  createGroupedRowModel,
  createPaginatedRowModel,
  rowExpandingFeature,
  rowPaginationFeature,
  rowPinningFeature,
} from '../../../../src'
import { testFeatures } from '../../../fixtures/features'
import { generateTestColumnDefs } from '../../../fixtures/data/generateTestColumnDefs'
import { generateTestData } from '../../../fixtures/data/generateTestData'
import type { RowPinningState, Table, TableOptions } from '../../../../src'
import type { Person } from '../../../fixtures/data/types'

const features = testFeatures({
  rowPinningFeature,
})

const featuresWithPagination = testFeatures({
  rowPaginationFeature,
  rowPinningFeature,
  paginatedRowModel: createPaginatedRowModel(),
})

const featuresWithGrouping = testFeatures({
  columnGroupingFeature,
  rowPinningFeature,
  groupedRowModel: createGroupedRowModel(),
})

function makeTable(
  options?: Partial<
    Omit<TableOptions<typeof features, Person>, 'data' | 'columns' | 'features'>
  >,
  lengths: Array<number> | number = 10,
): Table<typeof features, Person> {
  const lengthsArray = Array.isArray(lengths) ? lengths : [lengths]
  const data = generateTestData(...lengthsArray)
  return constructTable({
    features,
    data,
    columns: generateTestColumnDefs<typeof features>(data),
    getSubRows: (row) => row.subRows,
    enableRowPinning: true,
    ...options,
  })
}

function makeTableWithMockOnPinningChange(rowCount = 10) {
  const onRowPinningChangeMock = vi.fn()
  const table = makeTable(
    { onRowPinningChange: onRowPinningChangeMock },
    rowCount,
  )
  return { table, onRowPinningChangeMock }
}

const ROW = {
  0: '0',
  1: '1',
  2: '2',
} as const

const EMPTY_PINNING_STATE = {
  top: [],
  bottom: [],
}

describe('table methods', () => {
  describe('setRowPinning', () => {
    it('should call onRowPinningChange when invoked', () => {
      const { table, onRowPinningChangeMock } =
        makeTableWithMockOnPinningChange()

      const newState = {
        top: [ROW[0]],
        bottom: [ROW[1]],
      }

      table.setRowPinning(newState)

      expect(onRowPinningChangeMock).toHaveBeenCalledTimes(1)
      const updater = onRowPinningChangeMock.mock.calls[0]![0]
      expect(updater({ top: [], bottom: [] })).toEqual(newState)
    })
  })

  describe('resetRowPinning', () => {
    it('should reset to default state when defaultState is true', () => {
      const table = makeTable()

      table.setRowPinning({
        top: [ROW[0]],
        bottom: [ROW[1]],
      })

      table.resetRowPinning(true)

      expect(table.atoms.rowPinning.get()).toEqual(EMPTY_PINNING_STATE)
    })

    it('should reset to initial state when defaultState is false', () => {
      const initialState = {
        top: [ROW[0]],
        bottom: [ROW[1]],
      }
      const table = makeTable({
        initialState: {
          rowPinning: initialState,
        },
      })

      table.setRowPinning({
        top: [ROW[2]],
        bottom: [],
      })

      table.resetRowPinning(false)

      expect(table.atoms.rowPinning.get()).toEqual(initialState)
    })
  })

  describe('getIsSomeRowsPinned', () => {
    it('should return false when no rows are pinned', () => {
      const table = makeTable()
      expect(table.getIsSomeRowsPinned()).toBe(false)
      expect(table.getIsSomeRowsPinned('top')).toBe(false)
      expect(table.getIsSomeRowsPinned('bottom')).toBe(false)
    })

    it('should return true when rows are pinned', () => {
      const table = makeTable({
        initialState: {
          rowPinning: {
            top: [ROW[0]],
            bottom: [ROW[1]],
          },
        },
      })

      expect(table.getIsSomeRowsPinned()).toBe(true)
      expect(table.getIsSomeRowsPinned('top')).toBe(true)
      expect(table.getIsSomeRowsPinned('bottom')).toBe(true)
    })
  })

  describe('getTopRows/getBottomRows/getCenterRows', () => {
    it('does not throw when a pinned grouped row disappears after ungrouping', () => {
      const data = generateTestData(3)
      const table = constructTable({
        features: featuresWithGrouping,
        data,
        columns: generateTestColumnDefs<typeof featuresWithGrouping>(data),
        initialState: {
          grouping: ['status'],
        },
      })
      const groupedRow = table.getRowModel().rows[0]!

      groupedRow.pin('top')
      expect(table.getTopRows()).toEqual([groupedRow])

      table.setGrouping([])

      expect(table.getTopRows()).toEqual([])
      expect(table.atoms.rowPinning.get().top).toEqual([groupedRow.id])

      table.setGrouping(['status'])

      expect(table.getTopRows().map((row) => row.id)).toEqual([groupedRow.id])
    })

    it('should return correct rows for each section', () => {
      const table = makeTable({
        initialState: {
          rowPinning: {
            top: [ROW[0]],
            bottom: [ROW[2]],
          },
        },
      })

      const topRows = table.getTopRows()
      const bottomRows = table.getBottomRows()
      const centerRows = table.getCenterRows()

      expect(topRows).toHaveLength(1)
      expect(topRows[0]?.id).toBe(ROW[0])

      expect(bottomRows).toHaveLength(1)
      expect(bottomRows[0]?.id).toBe(ROW[2])

      expect(centerRows).toHaveLength(8)
      expect(
        centerRows.every((row) => row.id !== ROW[0] && row.id !== ROW[2]),
      ).toBe(true)
    })

    it('should handle keepPinnedRows - false', () => {
      const data = generateTestData(10)
      const columns =
        generateTestColumnDefs<typeof featuresWithPagination>(data)

      const table = constructTable({
        features: featuresWithPagination,
        data,
        columns,
        getSubRows: (row) => row.subRows,
        enableRowPinning: true,
        initialState: {
          // Make first 2 rows visible
          pagination: {
            pageSize: 2,
            pageIndex: 0,
          },
          rowPinning: {
            top: [ROW[0]],
            bottom: [ROW[2]],
          },
        },
        keepPinnedRows: false,
      })

      expect(table.getTopRows()).toHaveLength(1)
      expect(table.getBottomRows()).toHaveLength(0) // Row 2 is not in visible rows
    })
  })

  it('should handle keepPinnedRows - true', () => {
    const data = generateTestData(10)
    const columns = generateTestColumnDefs<typeof featuresWithPagination>(data)

    const table = constructTable({
      features: featuresWithPagination,
      data,
      columns,
      getSubRows: (row) => row.subRows,
      enableRowPinning: true,
      initialState: {
        // Make first 2 rows visible
        pagination: {
          pageSize: 2,
          pageIndex: 0,
        },
        rowPinning: {
          top: [ROW[0]],
          bottom: [ROW[2]],
        },
      },
      keepPinnedRows: true,
    })

    expect(table.getTopRows()).toHaveLength(1)
    expect(table.getBottomRows()).toHaveLength(1)
  })
})

describe('row methods', () => {
  describe('getCanPin', () => {
    it('should return true by default', () => {
      const table = makeTable()
      const row = table.getRow(ROW[0])

      expect(row.getCanPin()).toBe(true)
    })

    it('should return false when enableRowPinning is false', () => {
      const table = makeTable({
        enableRowPinning: false,
      })
      const row = table.getRow(ROW[0])

      expect(row.getCanPin()).toBe(false)
    })

    it('should use enableRowPinning function when provided', () => {
      const table = makeTable({
        enableRowPinning: (row) => row.id === ROW[1],
      })

      expect(table.getRow(ROW[0]).getCanPin()).toBe(false)
      expect(table.getRow(ROW[1]).getCanPin()).toBe(true)
    })
  })

  describe('getIsPinned', () => {
    it('should return false when row is not pinned', () => {
      const table = makeTable()
      const row = table.getRow(ROW[0])

      expect(row.getIsPinned()).toBe(false)
    })

    it('should return correct position when row is pinned', () => {
      const table = makeTable({
        initialState: {
          rowPinning: {
            top: [ROW[0]],
            bottom: [ROW[1]],
          },
        },
      })

      expect(table.getRow(ROW[0]).getIsPinned()).toBe('top')
      expect(table.getRow(ROW[1]).getIsPinned()).toBe('bottom')
    })
  })

  describe('getPinnedIndex', () => {
    it('should return -1 when row is not pinned', () => {
      const table = makeTable()
      const row = table.getRow(ROW[0])

      expect(row.getPinnedIndex()).toBe(-1)
    })

    it('should return correct index for pinned rows', () => {
      const table = makeTable({
        initialState: {
          rowPinning: {
            top: [ROW[0], ROW[1]],
            bottom: [ROW[2]],
          },
        },
      })

      expect(table.getRow(ROW[0]).getPinnedIndex()).toBe(0)
      expect(table.getRow(ROW[1]).getPinnedIndex()).toBe(1)
      expect(table.getRow(ROW[2]).getPinnedIndex()).toBe(0)
    })
  })

  describe('pin', () => {
    it('should call onRowPinningChange when pinning row', () => {
      const { table, onRowPinningChangeMock } =
        makeTableWithMockOnPinningChange()
      const row = table.getRow(ROW[0])

      row.pin('top')

      expect(onRowPinningChangeMock).toHaveBeenCalled()
      // The exact call pattern would depend on row.pin implementation
      // This test verifies the callback mechanism works
    })

    it('should call onRowPinningChange when unpinning row', () => {
      const { table, onRowPinningChangeMock } =
        makeTableWithMockOnPinningChange()
      // Set up initial state with a pinned row
      table.baseAtoms.rowPinning.set({
        top: [ROW[0]],
        bottom: [],
      })
      const row = table.getRow(ROW[0])

      row.pin(false)

      expect(onRowPinningChangeMock).toHaveBeenCalled()
    })

    it('should call onRowPinningChange when including leaf rows', () => {
      const { table, onRowPinningChangeMock } =
        makeTableWithMockOnPinningChange(10)
      const row = table.getRow(ROW[0])

      row.pin('top', true)

      expect(onRowPinningChangeMock).toHaveBeenCalled()
      // The callback should be invoked when pinning with leaf rows
    })

    it('should call onRowPinningChange when including parent rows', () => {
      const { table, onRowPinningChangeMock } =
        makeTableWithMockOnPinningChange(10)
      const row = table.getRow(ROW[0])

      row.pin('top', false, true)

      expect(onRowPinningChangeMock).toHaveBeenCalled()
      // The callback should be invoked when pinning with parent rows
    })
  })
})

describe('PR-3a hardening: memo coherence, O(1)/O(N+P) fast paths, and edge cases', () => {
  const featuresWithExpandingAndPagination = testFeatures({
    rowExpandingFeature,
    rowPaginationFeature,
    rowPinningFeature,
    expandedRowModel: createExpandedRowModel(),
    paginatedRowModel: createPaginatedRowModel(),
  })

  it('updates row.getPinnedIndex() and getTopRows()/getBottomRows() when toggling keepPinnedRows, expanded, and options.getIsRowExpanded', () => {
    interface TreeItem {
      id: string
      name: string
      subRows?: Array<TreeItem>
    }

    const data: Array<TreeItem> = [
      {
        id: 'p0',
        name: 'Parent 0',
        subRows: [{ id: 'c0', name: 'Child 0' }],
      },
      { id: 'p1', name: 'Parent 1' },
      { id: 'p2', name: 'Parent 2' },
    ]

    const table = constructTable({
      features: featuresWithExpandingAndPagination,
      data,
      columns: [{ id: 'name', accessorKey: 'name' }],
      getRowId: (r) => r.id,
      getSubRows: (r) => r.subRows,
      keepPinnedRows: true,
      initialState: {
        pagination: { pageIndex: 0, pageSize: 1 },
        rowPinning: { top: ['c0', 'p2'], bottom: ['p1'] },
        expanded: {},
      },
    })

    const childRow = table.getRow('c0', true)
    const p2Row = table.getRow('p2', true)
    const p1Row = table.getRow('p1', true)

    // Initially parent p0 is collapsed: c0 is hidden, so p2 is top index 0
    expect(table.getTopRows().map((r) => r.id)).toEqual(['p2'])
    expect(childRow.getPinnedIndex()).toBe(-1)
    expect(p2Row.getPinnedIndex()).toBe(0)
    expect(p1Row.getPinnedIndex()).toBe(0)

    // Expanding p0 via state makes c0 visible at top index 0 and shifts p2 to 1
    table.setExpanded({ p0: true })
    expect(table.getTopRows().map((r) => r.id)).toEqual(['c0', 'p2'])
    expect(childRow.getPinnedIndex()).toBe(0)
    expect(p2Row.getPinnedIndex()).toBe(1)

    // Overriding expansion via options.getIsRowExpanded invalidates getTopRows() & getPinnedIndex()
    table.setOptions((prev) => ({
      ...prev,
      getIsRowExpanded: () => false,
    }))
    expect(table.getTopRows().map((r) => r.id)).toEqual(['p2'])
    expect(childRow.getPinnedIndex()).toBe(-1)
    expect(p2Row.getPinnedIndex()).toBe(0)

    table.setOptions((prev) => ({
      ...prev,
      getIsRowExpanded: () => true,
    }))
    expect(table.getTopRows().map((r) => r.id)).toEqual(['c0', 'p2'])
    expect(childRow.getPinnedIndex()).toBe(0)
    expect(p2Row.getPinnedIndex()).toBe(1)

    // Toggling keepPinnedRows: false hides paginated-out rows (only p0 is on page 0)
    table.setOptions((prev) => ({
      ...prev,
      keepPinnedRows: false,
    }))
    expect(table.getTopRows().map((r) => r.id)).toEqual([])
    expect(table.getBottomRows().map((r) => r.id)).toEqual([])
    expect(childRow.getPinnedIndex()).toBe(-1)
    expect(p2Row.getPinnedIndex()).toBe(-1)
    expect(p1Row.getPinnedIndex()).toBe(-1)
  })

  it('preserves referential identity of getTopRows()/getBottomRows() across pagination turns (keepPinnedRows: true & unpinned) and returns getRowModel().rows by ref from getCenterRows() when unpinned', () => {
    const data = generateTestData(10)
    const columns = generateTestColumnDefs<typeof featuresWithPagination>(data)

    // 1. Unpinned table: getTopRows/getBottomRows stay stable across page turns; getCenterRows === getRowModel().rows
    const unpinnedTable = constructTable({
      features: featuresWithPagination,
      data,
      columns,
      initialState: { pagination: { pageIndex: 0, pageSize: 2 } },
    })

    const top0 = unpinnedTable.getTopRows()
    const bottom0 = unpinnedTable.getBottomRows()
    expect(unpinnedTable.getCenterRows()).toBe(
      unpinnedTable.getRowModel().rows,
    )

    unpinnedTable.setPageIndex(2)
    expect(unpinnedTable.getTopRows()).toBe(top0)
    expect(unpinnedTable.getBottomRows()).toBe(bottom0)
    expect(unpinnedTable.getCenterRows()).toBe(
      unpinnedTable.getRowModel().rows,
    )

    // 2. Pinned table with keepPinnedRows: true keeps getTopRows()/getBottomRows() stable across page turns
    const pinnedTable = constructTable({
      features: featuresWithPagination,
      data,
      columns,
      keepPinnedRows: true,
      initialState: {
        pagination: { pageIndex: 0, pageSize: 2 },
        rowPinning: { top: ['0', '8'], bottom: ['9'] },
      },
    })

    const pinnedTop0 = pinnedTable.getTopRows()
    const pinnedBottom0 = pinnedTable.getBottomRows()
    pinnedTable.setPageIndex(3)
    expect(pinnedTable.getTopRows()).toBe(pinnedTop0)
    expect(pinnedTable.getBottomRows()).toBe(pinnedBottom0)
  })

  it('handles duplicate IDs, same ID in both top & bottom, non-existent IDs, and prototype-polluting IDs safely', () => {
    interface SpecialIdRow {
      id: string
      label: string
    }

    const specialData: Array<SpecialIdRow> = [
      { id: '__proto__', label: 'proto' },
      { id: 'constructor', label: 'ctor' },
      { id: 'toString', label: 'tostr' },
      { id: 'normal', label: 'norm' },
    ]

    for (const keepPinnedRows of [true, false] as const) {
      const table = constructTable({
        features,
        data: specialData,
        columns: [{ id: 'label', accessorKey: 'label' }],
        getRowId: (r) => r.id,
        keepPinnedRows,
        initialState: {
          rowPinning: {
            top: ['__proto__', '__proto__', 'missing-id', 'constructor'],
            bottom: ['constructor', 'toString', 'toString', 'ghost'],
          },
        },
      })

      // Duplicate IDs preserved in order; non-existent IDs skipped
      expect(table.getTopRows().map((r) => r.id)).toEqual([
        '__proto__',
        '__proto__',
        'constructor',
      ])
      expect(table.getBottomRows().map((r) => r.id)).toEqual([
        'constructor',
        'toString',
        'toString',
      ])

      // Same ID in both top & bottom: 'top' wins for getIsPinned & getPinnedIndex, excluded from center
      expect(table.getRow('constructor').getIsPinned()).toBe('top')
      expect(table.getRow('constructor').getPinnedIndex()).toBe(2)
      expect(table.getRow('__proto__').getIsPinned()).toBe('top')
      expect(table.getRow('__proto__').getPinnedIndex()).toBe(0)
      expect(table.getRow('toString').getIsPinned()).toBe('bottom')
      expect(table.getRow('toString').getPinnedIndex()).toBe(1)
      expect(table.getRow('normal').getIsPinned()).toBe(false)
      expect(table.getRow('normal').getPinnedIndex()).toBe(-1)
      expect(table.getCenterRows().map((r) => r.id)).toEqual(['normal'])
    }

    // Prototype keys must not match Object.prototype methods on plain-object mocked rowsById: {}
    const plainMockTable = constructTable({
      features,
      data: [{ id: 'safe', label: 'ok' }],
      columns: [{ id: 'label', accessorKey: 'label' }],
      getRowId: (r) => r.id,
      keepPinnedRows: true,
      initialState: {
        rowPinning: {
          top: ['toString', 'constructor', 'hasOwnProperty'],
          bottom: ['valueOf'],
        },
      },
    })
    vi.spyOn(plainMockTable, 'getPrePaginatedRowModel').mockReturnValue({
      rows: [],
      flatRows: [],
      rowsById: {},
    })
    vi.spyOn(plainMockTable, 'getCoreRowModel').mockReturnValue({
      rows: [],
      flatRows: [],
      rowsById: {},
    })
    expect(plainMockTable.getTopRows()).toEqual([])
    expect(plainMockTable.getBottomRows()).toEqual([])
  })

  it('handles partial initialState.rowPinning and partial controlled state.rowPinning without crashing', () => {
    // 1. Omitted bottom in initialState
    const partialInit1 = makeTable({
      initialState: {
        rowPinning: { top: [ROW[0]] } as RowPinningState,
      },
    })
    expect(partialInit1.atoms.rowPinning.get()).toEqual({
      top: [ROW[0]],
      bottom: [],
    })
    expect(partialInit1.getTopRows().map((r) => r.id)).toEqual([ROW[0]])
    expect(partialInit1.getBottomRows()).toEqual([])

    // 2. Explicit undefined bottom in initialState
    const partialInit2 = makeTable({
      initialState: {
        rowPinning: {
          top: [ROW[1]],
          bottom: undefined,
        } as unknown as RowPinningState,
      },
    })
    expect(partialInit2.atoms.rowPinning.get()).toEqual({
      top: [ROW[1]],
      bottom: [],
    })

    // 3. Partial controlled state.rowPinning (missing bottom)
    let controlled = { top: [ROW[0]] } as RowPinningState
    const controlledTable = makeTable({
      state: {
        get rowPinning() {
          return controlled
        },
      },
      onRowPinningChange: (updater) => {
        controlled =
          typeof updater === 'function' ? updater(controlled) : updater
      },
    })

    expect(controlledTable.getIsSomeRowsPinned()).toBe(true)
    expect(controlledTable.getIsSomeRowsPinned('top')).toBe(true)
    expect(controlledTable.getIsSomeRowsPinned('bottom')).toBe(false)
    expect(controlledTable.getRow(ROW[0]).getIsPinned()).toBe('top')
    expect(controlledTable.getRow(ROW[1]).getIsPinned()).toBe(false)
    expect(controlledTable.getTopRows().map((r) => r.id)).toEqual([ROW[0]])
    expect(controlledTable.getBottomRows()).toEqual([])
    expect(controlledTable.getCenterRows()).toHaveLength(9)

    // Pinning against partial controlled state updates cleanly
    controlledTable.getRow(ROW[2]).pin('bottom')
    expect(controlled).toEqual({ top: [ROW[0]], bottom: [ROW[2]] })
  })

  it('keeps grouped rowsById lazy and excludes collapsed group children when keepPinnedRows: false', () => {
    interface GroupPinRow {
      id: string
      dept: string
      name: string
    }

    const data: Array<GroupPinRow> = [
      { id: 'u0', dept: 'Eng', name: 'Alice' },
      { id: 'u1', dept: 'Eng', name: 'Bob' },
      { id: 'u2', dept: 'Ops', name: 'Carol' },
    ]

    const groupedPinFeatures = testFeatures({
      columnGroupingFeature,
      rowExpandingFeature,
      rowPinningFeature,
      groupedRowModel: createGroupedRowModel(),
      expandedRowModel: createExpandedRowModel(),
    })

    const table = constructTable({
      features: groupedPinFeatures,
      data,
      columns: [
        { id: 'dept', accessorKey: 'dept' },
        { id: 'name', accessorKey: 'name' },
      ],
      getRowId: (r) => r.id,
      keepPinnedRows: false,
      initialState: {
        grouping: ['dept'],
        // Pin a visible group row ('dept:Ops') and a collapsed child ('u0')
        rowPinning: { top: ['dept:Ops', 'u0'], bottom: ['u2'] },
      },
    })

    const groupedModel = table.getGroupedRowModel()
    expect(table.getTopRows().map((r) => r.id)).toEqual(['dept:Ops'])
    expect(table.getBottomRows()).toEqual([])
    expect(table.getCenterRows().map((r) => r.id)).toEqual(['dept:Eng'])

    // keepPinnedRows: false must NEVER touch lazy grouped rowsById!
    expect(
      typeof Object.getOwnPropertyDescriptor(groupedModel, 'rowsById')?.get,
    ).toBe('function')
  })

  it('row.pin is stack-safe on huge subtrees (>130k leaf rows)', () => {
    const { table, onRowPinningChangeMock } = makeTableWithMockOnPinningChange(2)
    const row = table.getRow('0')
    const hugeLeafCount = 135_000
    const hugeLeaves = new Array<{ id: string }>(hugeLeafCount)
    for (let i = 0; i < hugeLeafCount; i++) {
      hugeLeaves[i] = { id: `leaf-${i}` }
    }
    vi.spyOn(row, 'getLeafRows').mockReturnValue(
      hugeLeaves as unknown as ReturnType<typeof row.getLeafRows>,
    )

    expect(() => row.pin('top', true)).not.toThrow()
    expect(onRowPinningChangeMock).toHaveBeenCalledTimes(1)
    const updater = onRowPinningChangeMock.mock.calls[0]![0] as (
      old: RowPinningState,
    ) => RowPinningState
    const next = updater({ top: [], bottom: [] })
    expect(next.top).toHaveLength(hugeLeafCount + 1)
    expect(next.top[0]).toBe('0')
    expect(next.top[hugeLeafCount]).toBe(`leaf-${hugeLeafCount - 1}`)
  })
})
