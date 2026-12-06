import { describe, expect, it, vi } from 'vitest'
import {
  aggregationFns,
  rowAggregationFeature,
  columnFilteringFeature,
  columnGroupingFeature,
  constructTable,
  createFilteredRowModel,
  createGroupedRowModel,
  createSortedRowModel,
  filterFns,
  rowSelectionFeature,
  rowSortingFeature,
  sortFns,
} from '../../../../src'
import * as RowSelectionUtils from '../../../../src/features/row-selection/rowSelectionFeature.utils'
import { testFeatures } from '../../../fixtures/features'
import { generateTestColumnDefs } from '../../../fixtures/data/generateTestColumnDefs'
import {
  generateTestData,
  getStaticTestData,
} from '../../../fixtures/data/generateTestData'
import type { Person } from '../../../fixtures/data/types'
import type { ColumnDef, Row } from '../../../../src'

const features = testFeatures({
  rowSelectionFeature,
})

function generateColumnDefs(people: Array<Person>) {
  return generateTestColumnDefs<typeof features>(people)
}

describe('rowSelectionFeature', () => {
  describe('selectRowsFn', () => {
    it('should only return rows that are selected', () => {
      const data = generateTestData(5)
      const columns = generateColumnDefs(data)

      const table = constructTable<typeof features, Person>({
        features,
        enableRowSelection: true,
        renderFallbackValue: '',
        data,
        getSubRows: (originalRow: Person, _idx: number) => originalRow.subRows,
        initialState: {
          rowSelection: {
            '0': true,
            '2': true,
          },
        },
        columns,
      })
      const rowModel = table.getCoreRowModel()

      const result = RowSelectionUtils.selectRowsFn(rowModel, table)

      expect(result.rows.length).toBe(2)
      expect(result.flatRows.length).toBe(2)
      expect(result.rowsById).toHaveProperty('0')
      expect(result.rowsById).toHaveProperty('2')
    })

    it('should recurse into subRows and only return selected subRows', () => {
      const data = generateTestData(3, 2) // assuming 3 parent rows with 2 sub-rows each
      const columns = generateColumnDefs(data)

      const table = constructTable<typeof features, Person>({
        features,
        enableRowSelection: true,
        renderFallbackValue: '',
        data,
        getSubRows: (originalRow: Person, _idx: number) => originalRow.subRows,
        initialState: {
          rowSelection: {
            '0': true,
            '0.0': true,
          },
        },
        columns,
      })
      const rowModel = table.getCoreRowModel()

      const result = RowSelectionUtils.selectRowsFn(rowModel, table)

      expect(result.rows[0]?.subRows?.length).toBe(1)
      expect(result.flatRows.length).toBe(2)
      expect(result.rowsById).toHaveProperty('0')
      expect(result.rowsById).toHaveProperty('0.0')
    })

    it('should collect selected descendants of unselected parents', () => {
      const data = generateTestData(3, 2)
      const columns = generateColumnDefs(data)

      const table = constructTable({
        features,
        enableRowSelection: true,
        renderFallbackValue: '',
        data,
        getSubRows: (originalRow: Person, _idx: number) => originalRow.subRows,
        initialState: {
          rowSelection: {
            '0.0': true, // child selected, parent '0' is not
          },
        },
        columns,
      })
      const rowModel = table.getCoreRowModel()

      const result = RowSelectionUtils.selectRowsFn(rowModel, table)

      expect(result.rows.length).toBe(0)
      expect(result.flatRows.length).toBe(1)
      expect(result.flatRows[0]?.id).toBe('0.0')
      expect(result.rowsById).toHaveProperty('0.0')
    })

    it('should preserve three levels of selected row structure and prototypes', () => {
      const data = generateTestData(1, 1, 1)
      const columns = generateColumnDefs(data)
      const table = constructTable<typeof features, Person>({
        features,
        enableRowSelection: true,
        renderFallbackValue: '',
        data,
        getSubRows: (originalRow: Person) => originalRow.subRows,
        initialState: {
          rowSelection: {
            '0': true,
            '0.0': true,
            '0.0.0': true,
          },
        },
        columns,
      })
      const rowModel = table.getCoreRowModel()

      const result = RowSelectionUtils.selectRowsFn(rowModel, table)
      const selectedRoot = result.rows[0]!
      const selectedChild = selectedRoot.subRows[0]!
      const selectedGrandchild = selectedChild.subRows[0]!

      expect(result.flatRows.map((row) => row.id)).toEqual([
        '0',
        '0.0',
        '0.0.0',
      ])
      expect(Object.keys(result.rowsById)).toEqual(['0', '0.0', '0.0.0'])
      expect(selectedRoot).not.toBe(rowModel.rows[0])
      expect(selectedChild).not.toBe(rowModel.rows[0]!.subRows[0])
      expect(selectedGrandchild).toBe(rowModel.rows[0]!.subRows[0]!.subRows[0])
      expect(typeof selectedRoot.getValue).toBe('function')
      expect(typeof selectedChild.getValue).toBe('function')
      expect(typeof selectedGrandchild.getValue).toBe('function')
    })

    it('should collect a selected grandchild beneath two unselected ancestors', () => {
      const data = generateTestData(1, 1, 1)
      const columns = generateColumnDefs(data)
      const table = constructTable<typeof features, Person>({
        features,
        enableRowSelection: true,
        renderFallbackValue: '',
        data,
        getSubRows: (originalRow: Person) => originalRow.subRows,
        initialState: {
          rowSelection: {
            '0.0.0': true,
          },
        },
        columns,
      })
      const rowModel = table.getCoreRowModel()

      const result = RowSelectionUtils.selectRowsFn(rowModel, table)

      expect(result.rows).toEqual([])
      expect(result.flatRows.map((row) => row.id)).toEqual(['0.0.0'])
      expect(result.rowsById['0.0.0']).toBe(
        rowModel.rows[0]!.subRows[0]!.subRows[0],
      )
    })

    it('should preserve row prototype methods on cloned parent rows', () => {
      const data = generateTestData(3, 2)
      const columns = generateColumnDefs(data)

      const table = constructTable<typeof features, Person>({
        features,
        enableRowSelection: true,
        renderFallbackValue: '',
        data,
        getSubRows: (originalRow: Person, _idx: number) => originalRow.subRows,
        initialState: {
          rowSelection: {
            '0': true,
            '0.0': true,
          },
        },
        columns,
      })
      const rowModel = table.getCoreRowModel()

      const result = RowSelectionUtils.selectRowsFn(rowModel, table)

      // Selected parents with subRows are cloned; the clone must keep the
      // shared row prototype so APIs like getValue() still work
      const clonedParent = result.rows[0]!
      expect(clonedParent).not.toBe(rowModel.rows[0])
      expect(typeof clonedParent.getValue).toBe('function')
      expect(clonedParent.getValue('id')).toBe(rowModel.rows[0]!.getValue('id'))
    })

    it('should not copy memoized row APIs from the original row to cloned parent rows', () => {
      const data = generateTestData(3, 2)
      const columns = generateColumnDefs(data)

      const table = constructTable<typeof features, Person>({
        features,
        enableRowSelection: true,
        renderFallbackValue: '',
        data,
        getSubRows: (originalRow: Person, _idx: number) => originalRow.subRows,
        initialState: {
          rowSelection: {
            '0': true,
            '0.0': true,
          },
        },
        columns,
      })
      const rowModel = table.getCoreRowModel()
      const originalParent = rowModel.rows[0]!

      // Warm a per-row memo on the original. Clones must not copy this closure,
      // because it is bound to originalParent.
      originalParent.getAllCells()

      const result = RowSelectionUtils.selectRowsFn(rowModel, table)

      const clonedParent = result.rows[0]!
      expect(clonedParent).not.toBe(originalParent)
      expect(clonedParent.getAllCells()[0]!.row).toBe(clonedParent)
    })

    it('should return an empty list if no rows are selected', () => {
      const data = generateTestData(5)
      const columns = generateColumnDefs(data)

      const table = constructTable<typeof features, Person>({
        features,
        enableRowSelection: true,
        renderFallbackValue: '',
        data,
        getSubRows: (originalRow: Person, _idx: number) => originalRow.subRows,
        initialState: {
          rowSelection: {},
        },
        columns,
      })
      const rowModel = table.getCoreRowModel()

      const result = RowSelectionUtils.selectRowsFn(rowModel, table)

      expect(result.rows.length).toBe(0)
      expect(result.flatRows.length).toBe(0)
      expect(result.rowsById).toEqual({})
    })
  })
  describe('isRowSelected', () => {
    it('should return true if the row id exists in selection and is set to true', () => {
      const data = generateTestData(3)
      const columns = generateColumnDefs(data)

      const table = constructTable<typeof features, Person>({
        features,
        enableRowSelection: true,
        renderFallbackValue: '',
        data,
        initialState: {
          rowSelection: {
            '123': true,
            // '456': false,
          },
        },
        columns,
      })

      const row = { id: '123', data: {}, table } as any

      const result = RowSelectionUtils.isRowSelected(
        row,
        table.atoms.rowSelection?.get() ?? {},
      )
      expect(result).toEqual(true)
    })

    it('should return false if the row id exists in selection and is set to false', () => {
      const data = generateTestData(3)
      const columns = generateColumnDefs(data)

      const table = constructTable<typeof features, Person>({
        features,
        enableRowSelection: true,
        renderFallbackValue: '',
        data,
        initialState: {
          rowSelection: {
            '123': true,
            // '456': false,
          },
        },
        columns,
      })

      const row = { id: '456', data: {}, table } as any

      const result = RowSelectionUtils.isRowSelected(
        row,
        table.atoms.rowSelection?.get() ?? {},
      )
      expect(result).toEqual(false)
    })

    it('should return false if the row id does not exist in selection', () => {
      const data = generateTestData(3)
      const columns = generateColumnDefs(data)

      const table = constructTable<typeof features, Person>({
        features,
        enableRowSelection: true,
        renderFallbackValue: '',
        data,
        initialState: {
          rowSelection: {
            '123': true,
            // '456': false,
          },
        },
        columns,
      })

      const row = { id: '789', data: {}, table } as any

      const result = RowSelectionUtils.isRowSelected(
        row,
        table.atoms.rowSelection?.get() ?? {},
      )
      expect(result).toEqual(false)
    })

    it('should return false if selection is an empty object', () => {
      const data = generateTestData(3)
      const columns = generateColumnDefs(data)

      const table = constructTable<typeof features, Person>({
        features,
        enableRowSelection: true,
        renderFallbackValue: '',
        data,
        initialState: {},
        columns,
      })

      const row = { id: '789', data: {}, table } as any

      const result = RowSelectionUtils.isRowSelected(
        row,
        table.atoms.rowSelection?.get() ?? {},
      )
      expect(result).toEqual(false)
    })
  })
  describe('isSubRowSelected', () => {
    it('should return false if there are no sub-rows', () => {
      const data = generateTestData(3)
      const columns = generateColumnDefs(data)

      const table = constructTable<typeof features, Person>({
        features,
        enableRowSelection: true,
        renderFallbackValue: '',
        data,
        initialState: {},
        columns,
      })

      const firstRow = table.getCoreRowModel().rows[0]!

      const result = RowSelectionUtils.isSubRowSelected(firstRow)

      expect(result).toEqual(false)
    })

    it('should return false if no sub-rows are selected', () => {
      const data = generateTestData(3, 2)
      const columns = generateColumnDefs(data)

      const table = constructTable<typeof features, Person>({
        features,
        enableRowSelection: true,
        renderFallbackValue: '',
        data,
        getSubRows: (originalRow: Person, _idx: number) => originalRow.subRows,
        initialState: {
          rowSelection: {},
        },
        columns,
      })

      const firstRow = table.getCoreRowModel().rows[0]!

      const result = RowSelectionUtils.isSubRowSelected(firstRow)

      expect(result).toEqual(false)
    })

    it('should return false if no sub-rows are selectable', () => {
      const data = generateTestData(3, 2)
      const columns = generateColumnDefs(data)

      const table = constructTable<typeof features, Person>({
        features,
        enableRowSelection: false,
        renderFallbackValue: '',
        data,
        getSubRows: (originalRow: Person, _idx: number) => originalRow.subRows,
        initialState: {
          rowSelection: {},
        },
        columns,
      })

      const firstRow = table.getCoreRowModel().rows[0]!

      const result = RowSelectionUtils.isSubRowSelected(firstRow)

      expect(result).toEqual(false)
    })

    it('should return some if no children are selectable, but a grand-child is and is selected', () => {
      const data = generateTestData(3, 2, 2)
      const columns = generateColumnDefs(data)

      const table = constructTable<typeof features, Person>({
        features,
        enableRowSelection: (row) => row.id === '0.0.1',
        renderFallbackValue: '',
        data,
        getSubRows: (originalRow: Person, _idx: number) => originalRow.subRows,
        initialState: {
          rowSelection: { '0.0.1': true },
        },
        columns,
      })

      const firstRow = table.getCoreRowModel().rows[0]!

      const result = RowSelectionUtils.isSubRowSelected(firstRow)

      expect(result).toEqual('some')
    })

    it('should return some if some sub-rows are selected', () => {
      const data = generateTestData(3, 2)
      const columns = generateColumnDefs(data)

      const table = constructTable<typeof features, Person>({
        features,
        enableRowSelection: true,
        renderFallbackValue: '',
        data,
        getSubRows: (originalRow: Person, _idx: number) => originalRow.subRows,
        initialState: {
          rowSelection: {
            '0.0': true,
          },
        },
        columns,
      })

      const firstRow = table.getCoreRowModel().rows[0]!

      const result = RowSelectionUtils.isSubRowSelected(firstRow)

      expect(result).toEqual('some')
    })

    it('should return all if all sub-rows are selected', () => {
      const data = generateTestData(3, 2)
      const columns = generateColumnDefs(data)

      const table = constructTable<typeof features, Person>({
        features,
        enableRowSelection: true,
        renderFallbackValue: '',
        data,
        getSubRows: (originalRow: Person, _idx: number) => originalRow.subRows,
        initialState: {
          rowSelection: {
            '0.0': true,
            '0.1': true,
          },
        },
        columns,
      })

      const firstRow = table.getCoreRowModel().rows[0]!

      const result = RowSelectionUtils.isSubRowSelected(firstRow)

      expect(result).toEqual('all')
    })
    it('should return all if all selectable sub-rows are selected', () => {
      const data = generateTestData(3, 2)
      const columns = generateColumnDefs(data)

      const table = constructTable<typeof features, Person>({
        features,
        enableRowSelection: (row: Row<typeof features, Person>) =>
          row.index === 0, // only first row is selectable (of 2 sub-rows)
        renderFallbackValue: '',
        data,
        getSubRows: (originalRow: Person, _idx: number) => originalRow.subRows,
        initialState: {
          rowSelection: {
            '0.0': true, // first sub-row
          },
        },
        columns,
      })

      const firstRow = table.getCoreRowModel().rows[0]!

      const result = RowSelectionUtils.isSubRowSelected(firstRow)

      expect(result).toEqual('all')
    })
    it('should return some when some nested sub-rows are selected', () => {
      const data = generateTestData(3, 2, 2)
      const columns = generateColumnDefs(data)

      const table = constructTable<typeof features, Person>({
        features,
        enableRowSelection: true,
        renderFallbackValue: '',
        data,
        getSubRows: (originalRow: Person, _idx: number) => originalRow.subRows,
        initialState: {
          rowSelection: {
            '0.0.0': true, // first nested sub-row
          },
        },
        columns,
      })

      const firstRow = table.getCoreRowModel().rows[0]!

      const result = RowSelectionUtils.isSubRowSelected(firstRow)

      expect(result).toEqual('some')
    })
  })
  describe('toggleAllRowsSelected', () => {
    // `99` is selected but absent from the row model, standing in for a row that
    // is filtered out or otherwise not present in the current pre-grouped model.
    const makeTable = () => {
      const data = generateTestData(5)
      const columns = generateColumnDefs(data)
      return constructTable<typeof features, Person>({
        features,
        enableRowSelection: true,
        renderFallbackValue: '',
        data,
        initialState: {
          rowSelection: { '0': true, '2': true, '99': true },
        },
        columns,
      })
    }

    it('deselects only in-model ids by default, preserving out-of-model ids', () => {
      const table = makeTable()
      table.toggleAllRowsSelected(false)
      expect(Object.keys(table.atoms.rowSelection.get())).toEqual(['99'])
    })

    it('clears the entire selection when opts.deselectAll is true', () => {
      const table = makeTable()
      table.toggleAllRowsSelected(false, { deselectAll: true })
      expect(Object.keys(table.atoms.rowSelection.get())).toEqual([])
    })

    it('does not clear selection when deselectAll is paired with a select', () => {
      const table = makeTable()
      // deselectAll only applies when the resolved value is a deselect
      table.toggleAllRowsSelected(true, { deselectAll: true })
      expect(table.atoms.rowSelection.get()['99']).toBe(true)
    })

    it('toggles top-level rows only when enableSubRowSelection is false', () => {
      const data = generateTestData(3, 2)
      const columns = generateColumnDefs(data)
      const table = constructTable<typeof features, Person>({
        features,
        enableSubRowSelection: false,
        renderFallbackValue: '',
        data,
        getSubRows: (row) => row.subRows,
        columns,
      })

      table.toggleAllRowsSelected()
      expect(Object.keys(table.atoms.rowSelection.get()).sort()).toEqual([
        '0',
        '1',
        '2',
      ])
      expect(table.getIsAllRowsSelected()).toBe(true)

      // The second no-value call must resolve to a deselect, proving the
      // header toggle no longer sticks when sub-rows are skipped
      table.toggleAllRowsSelected()
      expect(Object.keys(table.atoms.rowSelection.get())).toEqual([])
    })

    it('keeps rows that cannot be selected when deselecting all', () => {
      const data = generateTestData(5)
      const columns = generateColumnDefs(data)
      const table = constructTable<typeof features, Person>({
        features,
        enableRowSelection: (row) => row.id !== '0',
        renderFallbackValue: '',
        data,
        initialState: { rowSelection: { '0': true, '1': true } },
        columns,
      })

      table.toggleAllRowsSelected(false)
      expect(Object.keys(table.atoms.rowSelection.get())).toEqual(['0'])

      table.toggleAllRowsSelected(false, { deselectAll: true })
      expect(Object.keys(table.atoms.rowSelection.get())).toEqual([])
    })
  })

  describe('deselectParents', () => {
    it('prunes stale parent ids through a select-parent-then-deselect-children sequence', () => {
      const data = generateTestData(3, 2)
      const columns = generateColumnDefs(data)
      const table = constructTable<typeof features, Person>({
        features,
        renderFallbackValue: '',
        data,
        getSubRows: (row) => row.subRows,
        columns,
      })
      const parent = table.getRow('0')

      parent.toggleSelected(true)
      expect(Object.keys(table.atoms.rowSelection.get()).sort()).toEqual([
        '0',
        '0.0',
        '0.1',
      ])

      table.getRow('0.0').toggleSelected(false, { deselectParents: true })
      expect(Object.keys(table.atoms.rowSelection.get())).toEqual(['0.1'])
      expect(parent.getIsSelected()).toBe(false)
      expect(parent.getIsSomeSelected()).toBe(true)

      table.getRow('0.1').toggleSelected(false, { deselectParents: true })
      expect(Object.keys(table.atoms.rowSelection.get())).toEqual([])
      expect(parent.getIsSomeSelected()).toBe(false)
    })
  })
  describe('memoization', () => {
    // The `enableRowSelection` predicate is invoked by `row_getCanSelect` for
    // rows the scan actually has to evaluate, so its call count is a proxy for
    // how many times the selection getters walk the row model. Selected rows
    // skip the predicate entirely via the `isRowSelected` short-circuit, so
    // the probe uses a partial selection that forces the scan to reach an
    // unselected row.
    it('memoizes getIsAllRowsSelected until selection or row model changes', () => {
      const data = generateTestData(10)
      const columns = generateColumnDefs(data)
      const enableRowSelection = vi.fn(() => true)

      const table = constructTable<typeof features, Person>({
        features,
        enableRowSelection,
        renderFallbackValue: '',
        data,
        initialState: {
          rowSelection: Object.fromEntries(
            data.slice(0, 9).map((_, index) => [String(index), true]),
          ),
        },
        columns,
      })

      expect(table.getIsAllRowsSelected()).toBe(false)
      const callsAfterFirst = enableRowSelection.mock.calls.length
      expect(callsAfterFirst).toBeGreaterThan(0)

      // Repeated calls with unchanged deps must not re-walk the row model
      table.getIsAllRowsSelected()
      table.getIsAllRowsSelected()
      expect(enableRowSelection.mock.calls.length).toBe(callsAfterFirst)

      // Changing the selection invalidates the memo and recomputes
      table.setRowSelection({ '0': true })
      expect(table.getIsAllRowsSelected()).toBe(false)
      expect(enableRowSelection.mock.calls.length).toBeGreaterThan(
        callsAfterFirst,
      )
    })

    it('skips the enableRowSelection predicate for already-selected rows', () => {
      const data = generateTestData(10)
      const columns = generateColumnDefs(data)
      const enableRowSelection = vi.fn(() => true)

      const table = constructTable<typeof features, Person>({
        features,
        enableRowSelection,
        renderFallbackValue: '',
        data,
        initialState: {
          rowSelection: Object.fromEntries(
            data.map((_, index) => [String(index), true]),
          ),
        },
        columns,
      })

      // Every row is selected, so the all-selected scan never needs to ask
      // whether a row is selectable
      expect(table.getIsAllRowsSelected()).toBe(true)
      expect(enableRowSelection).not.toHaveBeenCalled()
    })

    it('recomputes getIsAllRowsSelected when enableSubRowSelection changes', () => {
      const data = generateTestData(3, 2)
      const columns = generateColumnDefs(data)

      const table = constructTable<typeof features, Person>({
        features,
        renderFallbackValue: '',
        data,
        getSubRows: (row) => row.subRows,
        initialState: {
          rowSelection: { '0': true, '1': true, '2': true },
        },
        columns,
      })

      // Sub-rows are unselected, so all-selected is false by default
      expect(table.getIsAllRowsSelected()).toBe(false)

      table.setOptions((prev) => ({ ...prev, enableSubRowSelection: false }))

      // The option is a memo dep, so the getter must recompute
      expect(table.getIsAllRowsSelected()).toBe(true)
    })

    it('memoizes getIsSomePageRowsSelected until selection changes', () => {
      const data = generateTestData(10)
      const columns = generateColumnDefs(data)
      const enableRowSelection = vi.fn(() => true)

      const table = constructTable<typeof features, Person>({
        features,
        enableRowSelection,
        renderFallbackValue: '',
        data,
        initialState: {
          rowSelection: { '0': true },
        },
        columns,
      })

      expect(table.getIsSomePageRowsSelected()).toBe(true)
      const callsAfterFirst = enableRowSelection.mock.calls.length

      table.getIsSomePageRowsSelected()
      table.getIsSomePageRowsSelected()
      expect(enableRowSelection.mock.calls.length).toBe(callsAfterFirst)

      table.setRowSelection({})
      expect(table.getIsSomePageRowsSelected()).toBe(false)
      expect(enableRowSelection.mock.calls.length).toBeGreaterThan(
        callsAfterFirst,
      )
    })
  })

  describe('selected row models source the correct pipeline models', () => {
    // Full pipeline: filtered -> grouped -> sorted, matching v8's sourcing of
    // getFilteredSelectedRowModel (filtered) and getGroupedSelectedRowModel (sorted).
    const pipelineFeatures = testFeatures({
      rowAggregationFeature,
      aggregationFns,
      columnFilteringFeature,
      columnGroupingFeature,
      filterFns,
      filteredRowModel: createFilteredRowModel(),
      groupedRowModel: createGroupedRowModel(),
      rowSelectionFeature,
      rowSortingFeature,
      sortFns,
      sortedRowModel: createSortedRowModel(),
    })

    // Static data: row ids default to index — '0' relationship, '1' complicated, '2' single
    const pipelineColumns: Array<
      ColumnDef<typeof pipelineFeatures, Person, any>
    > = [
      { accessorKey: 'firstName', id: 'firstName' },
      { accessorKey: 'status', filterFn: 'equalsString', id: 'status' },
    ]

    function makePipelineTable(
      initialState: Record<string, unknown>,
      features = pipelineFeatures,
    ) {
      return constructTable<typeof pipelineFeatures, Person>({
        features,
        enableRowSelection: true,
        renderFallbackValue: '',
        data: getStaticTestData(),
        columns: pipelineColumns,
        initialState,
      })
    }

    it('getFilteredSelectedRowModel excludes selected rows that are filtered out', () => {
      const table = makePipelineTable({
        columnFilters: [{ id: 'status', value: 'single' }],
        rowSelection: { '0': true, '2': true },
      })

      // Row '0' (relationship) fails the filter; row '2' (single) passes
      const filteredSelected = table.getFilteredSelectedRowModel()
      expect(filteredSelected.rows.map((row) => row.id)).toEqual(['2'])
      expect(filteredSelected.flatRows.length).toBe(1)
      expect(filteredSelected.rowsById).toHaveProperty('2')
      expect(filteredSelected.rowsById).not.toHaveProperty('0')

      // Sanity: the plain selected model stays core-sourced and keeps both rows
      expect(table.getSelectedRowModel().flatRows.length).toBe(2)
    })

    it('getGroupedSelectedRowModel returns a selected group row', () => {
      const table = makePipelineTable({
        grouping: ['status'],
        rowSelection: { 'status:single': true },
      })

      const groupedSelected = table.getGroupedSelectedRowModel()
      expect(groupedSelected.rows.length).toBe(1)
      expect(groupedSelected.rows[0]!.id).toBe('status:single')
      // The group's only leaf ('2') is unselected, so it is not collected
      expect(groupedSelected.flatRows.map((row) => row.id)).toEqual([
        'status:single',
      ])
    })

    it('getGroupedSelectedRowModel collects a selected leaf under an unselected group', () => {
      const table = makePipelineTable({
        grouping: ['status'],
        rowSelection: { '2': true },
      })

      const groupedSelected = table.getGroupedSelectedRowModel()
      // No top-level group row is selected...
      expect(groupedSelected.rows).toEqual([])
      // ...but the selected leaf is still collected from the grouped tree
      expect(groupedSelected.flatRows.map((row) => row.id)).toEqual(['2'])
    })

    it('getGroupedSelectedRowModel falls back through the row-model chain when sorting is not registered', () => {
      const {
        rowSortingFeature: _sorting,
        sortFns: _sortFns,
        sortedRowModel: _sorted,
        ...rest
      } = pipelineFeatures
      const table = makePipelineTable(
        {
          grouping: ['status'],
          rowSelection: { 'status:single': true },
        },
        rest as typeof pipelineFeatures,
      )

      const groupedSelected = table.getGroupedSelectedRowModel()
      expect(groupedSelected.rows.length).toBe(1)
      expect(groupedSelected.rows[0]!.id).toBe('status:single')
    })
  })

  describe('bulk selection correctness, cache coherence, and lazy row models', () => {
    const filteredFeatures = testFeatures({
      columnFilteringFeature,
      filterFns,
      filteredRowModel: createFilteredRowModel(),
      rowSelectionFeature,
    })

    it('keeps selectRowsFn rows, flatRows, and rowsById synchronized on cloned parents and preserves lazy descriptors', () => {
      // 1. Nested tree: partially selected children & grandchildren
      const treeData = generateTestData(2, 2, 2)
      const treeTable = constructTable<typeof features, Person>({
        features,
        data: treeData,
        columns: generateColumnDefs(treeData),
        getSubRows: (row) => row.subRows,
        initialState: {
          rowSelection: {
            '0': true,
            '0.0': true,
            '0.0.1': true,
          },
        },
      })

      const coreModel = treeTable.getCoreRowModel()
      const selectedTree = treeTable.getSelectedRowModel()

      // rowsById must stay lazy until first accessed
      expect(
        typeof Object.getOwnPropertyDescriptor(selectedTree, 'rowsById')?.get,
      ).toBe('function')
      expect(Object.keys(selectedTree)).toEqual([
        'rows',
        'flatRows',
        'rowsById',
      ])

      const clonedRoot = selectedTree.rows[0]!
      const clonedChild = clonedRoot.subRows[0]!
      const selectedLeaf = clonedChild.subRows[0]!

      // Pre-order DFS flatRows and rowsById must reference the cloned parents
      expect(selectedTree.flatRows.map((row) => row.id)).toEqual([
        '0',
        '0.0',
        '0.0.1',
      ])
      expect(selectedTree.flatRows[0] === clonedRoot).toBe(true)
      expect(selectedTree.flatRows[1] === clonedChild).toBe(true)
      expect(selectedTree.flatRows[2] === selectedLeaf).toBe(true)

      expect(selectedTree.rowsById['0'] === clonedRoot).toBe(true)
      expect(selectedTree.rowsById['0.0'] === clonedChild).toBe(true)
      expect(selectedTree.rowsById['0.0.1'] === selectedLeaf).toBe(true)
      expect(Object.getPrototypeOf(selectedTree.rowsById)).toBeNull()

      // Cloned parents only contain selected children; core rows remain unmutated
      expect(clonedRoot.subRows.map((row) => row.id)).toEqual(['0.0'])
      expect(clonedChild.subRows.map((row) => row.id)).toEqual(['0.0.1'])
      expect(clonedRoot !== coreModel.rows[0]).toBe(true)
      expect(coreModel.rows[0]!.subRows.map((row) => row.id)).toEqual([
        '0.0',
        '0.1',
      ])
      expect(
        coreModel.rows[0]!.subRows[0]!.subRows.map((row) => row.id),
      ).toEqual(['0.0.0', '0.0.1'])

      // 2. Flat table: both flatRows and rowsById start lazy and unaliased
      const flatData = generateTestData(5)
      const flatTable = constructTable<typeof features, Person>({
        features,
        data: flatData,
        columns: generateColumnDefs(flatData),
        initialState: {
          rowSelection: { '1': true, '3': true },
        },
      })
      const selectedFlat = flatTable.getSelectedRowModel()
      expect(
        typeof Object.getOwnPropertyDescriptor(selectedFlat, 'flatRows')?.get,
      ).toBe('function')
      expect(
        typeof Object.getOwnPropertyDescriptor(selectedFlat, 'rowsById')?.get,
      ).toBe('function')
      expect(selectedFlat.rows.map((row) => row.id)).toEqual(['1', '3'])
      expect(selectedFlat.flatRows !== selectedFlat.rows).toBe(true)
      expect(selectedFlat.flatRows.map((row) => row.id)).toEqual(['1', '3'])
      expect(Object.getPrototypeOf(selectedFlat.rowsById)).toBeNull()
      expect(selectedFlat.rowsById['1'] === selectedFlat.rows[0]).toBe(true)
      expect(selectedFlat.rowsById['3'] === selectedFlat.rows[1]).toBe(true)

      // 3. Mixed root (first row flat, second row has subRows)
      const mixedData: Array<Person> = [
        generateTestData(1)[0]!,
        generateTestData(1, 2)[0]!,
      ]
      const mixedTable = constructTable<typeof features, Person>({
        features,
        data: mixedData,
        columns: generateColumnDefs(mixedData),
        getSubRows: (row) => row.subRows,
        initialState: {
          rowSelection: { '0': true, '1': true, '1.0': true },
        },
      })
      const selectedMixed = mixedTable.getSelectedRowModel()
      expect(
        typeof Object.getOwnPropertyDescriptor(selectedMixed, 'rowsById')?.get,
      ).toBe('function')
      expect(selectedMixed.rows.map((row) => row.id)).toEqual(['0', '1'])
      expect(selectedMixed.flatRows.map((row) => row.id)).toEqual([
        '0',
        '1',
        '1.0',
      ])
      expect(selectedMixed.rowsById['1'] === selectedMixed.rows[1]).toBe(true)
      expect(selectedMixed.rowsById['1']!.subRows.map((r) => r.id)).toEqual([
        '1.0',
      ])
    })

    it('rejects stale ids and explicit false entries in getIsAllRowsSelected / getIsSomeRowsSelected while keeping 0 predicate calls when all rows selected', () => {
      // Stale selected id when remaining filtered rows are non-selectable
      const filteredTable = constructTable<typeof filteredFeatures, Person>({
        features: filteredFeatures,
        data: getStaticTestData(),
        columns: [
          { accessorKey: 'firstName', id: 'firstName' },
          { accessorKey: 'status', filterFn: 'equalsString', id: 'status' },
        ],
        enableRowSelection: (row) => row.id === '0',
        initialState: {
          columnFilters: [{ id: 'status', value: 'single' }],
          rowSelection: { '0': true },
        },
      })

      expect(filteredTable.getFilteredRowModel().flatRows.map((r) => r.id)).toEqual([
        '2',
      ])
      expect(filteredTable.getIsAllRowsSelected()).toBe(false)
      expect(filteredTable.getIsSomeRowsSelected()).toBe(true)

      // Explicit false values in controlled rowSelection must not report selected
      const falseSelection = { '0': false } as unknown as Record<string, true>
      const treeData = generateTestData(2, 2)
      const falseTable = constructTable<typeof features, Person>({
        features,
        data: treeData,
        columns: generateColumnDefs(treeData),
        getSubRows: (row) => row.subRows,
        state: {
          rowSelection: falseSelection,
        },
      })

      expect(falseTable.getIsSomeRowsSelected()).toBe(false)
      expect(falseTable.getIsAllRowsSelected()).toBe(false)
      expect(falseTable.getIsAllPageRowsSelected()).toBe(false)
      expect(falseTable.getIsSomePageRowsSelected()).toBe(false)
      expect(falseTable.getSelectedRowModel().rows).toEqual([])
      expect(
        RowSelectionUtils.isSubRowSelected(
          falseTable.getCoreRowModel().rows[0]!,
        ),
      ).toBe(false)

      // enableRowSelection: false must return false even with existing selection
      const disabledTable = constructTable<typeof features, Person>({
        features,
        data: generateTestData(3),
        columns: generateColumnDefs(generateTestData(3)),
        enableRowSelection: false,
        initialState: { rowSelection: { '0': true, '1': true, '2': true } },
      })
      expect(disabledTable.getIsAllRowsSelected()).toBe(false)
      expect(disabledTable.getIsAllPageRowsSelected()).toBe(false)
      expect(disabledTable.getIsSomePageRowsSelected()).toBe(false)

      // Predicate must still have 0 calls when all filtered rows are selected
      const enableRowSelection = vi.fn(() => true)
      const allSelectedFiltered = constructTable<
        typeof filteredFeatures,
        Person
      >({
        features: filteredFeatures,
        data: getStaticTestData(),
        columns: [
          { accessorKey: 'firstName', id: 'firstName' },
          { accessorKey: 'status', filterFn: 'equalsString', id: 'status' },
        ],
        enableRowSelection,
        initialState: {
          columnFilters: [{ id: 'status', value: 'single' }],
          rowSelection: { '2': true },
        },
      })

      expect(allSelectedFiltered.getIsAllRowsSelected()).toBe(true)
      expect(enableRowSelection).not.toHaveBeenCalled()
    })

    it('preserves toggleAllRowsSelected(false) parity across unfiltered, filtered (lazy rowsById), non-selectable, and prototype-named ids', () => {
      // 1. Unfiltered full deselect clears cleanly (exercises allSelectedRowModelMap fast path)
      const data = generateTestData(5)
      const unfiltered = constructTable<typeof features, Person>({
        features,
        data,
        columns: generateColumnDefs(data),
      })
      unfiltered.toggleAllRowsSelected(true)
      expect(Object.keys(unfiltered.atoms.rowSelection.get())).toHaveLength(5)
      expect(unfiltered.getIsAllRowsSelected()).toBe(true)
      expect(unfiltered.getIsAllPageRowsSelected()).toBe(true)
      const allSelectedModel = unfiltered.getSelectedRowModel()
      expect(
        typeof Object.getOwnPropertyDescriptor(allSelectedModel, 'flatRows')
          ?.get,
      ).toBe('function')
      expect(
        typeof Object.getOwnPropertyDescriptor(allSelectedModel, 'rowsById')
          ?.get,
      ).toBe('function')
      expect(allSelectedModel.rows.length).toBe(5)
      expect(allSelectedModel.rows !== unfiltered.getCoreRowModel().rows).toBe(
        true,
      )
      expect(allSelectedModel.rowsById['0'] === allSelectedModel.rows[0]).toBe(
        true,
      )
      unfiltered.toggleAllRowsSelected(false)
      expect(Object.keys(unfiltered.atoms.rowSelection.get())).toEqual([])

      // 1b. toggleAllRowsSelected(true) -> changing enableRowSelection -> toggleAllRowsSelected(false)
      // must NOT shortcut past the new predicate and must preserve non-selectable row '0'
      unfiltered.toggleAllRowsSelected(true)
      unfiltered.setOptions((prev) => ({
        ...prev,
        enableRowSelection: (row) => row.id !== '0',
      }))
      unfiltered.toggleAllRowsSelected(false)
      expect(Object.keys(unfiltered.atoms.rowSelection.get())).toEqual(['0'])

      // 1c. toggleAllRowsSelected(true) when old already has an out-of-filter id ->
      // toggleAllRowsSelected(false) must preserve the out-of-filter id
      const filteredWithPrior = constructTable<typeof filteredFeatures, Person>(
        {
          features: filteredFeatures,
          data: getStaticTestData(),
          columns: [
            { accessorKey: 'firstName', id: 'firstName' },
            { accessorKey: 'status', filterFn: 'equalsString', id: 'status' },
          ],
          initialState: {
            columnFilters: [{ id: 'status', value: 'single' }],
            rowSelection: { '0': true },
          },
        },
      )
      filteredWithPrior.toggleAllRowsSelected(true)
      expect(
        Object.keys(filteredWithPrior.atoms.rowSelection.get()).sort(),
      ).toEqual(['0', '2'])
      filteredWithPrior.toggleAllRowsSelected(false)
      expect(Object.keys(filteredWithPrior.atoms.rowSelection.get())).toEqual([
        '0',
      ])

      // 2. Filtered deselect preserves out-of-filter rows and keeps filtered rowsById lazy
      const filtered = constructTable<typeof filteredFeatures, Person>({
        features: filteredFeatures,
        data: getStaticTestData(),
        columns: [
          { accessorKey: 'firstName', id: 'firstName' },
          { accessorKey: 'status', filterFn: 'equalsString', id: 'status' },
        ],
        initialState: {
          columnFilters: [{ id: 'status', value: 'single' }],
          rowSelection: { '0': true, '1': true, '2': true },
        },
      })
      const filteredModel = filtered.getFilteredRowModel()
      expect(
        typeof Object.getOwnPropertyDescriptor(filteredModel, 'rowsById')?.get,
      ).toBe('function')

      filtered.toggleAllRowsSelected(false)
      expect(Object.keys(filtered.atoms.rowSelection.get()).sort()).toEqual([
        '0',
        '1',
      ])
      expect(
        typeof Object.getOwnPropertyDescriptor(filteredModel, 'rowsById')?.get,
      ).toBe('function')

      // 3. Prototype-polluting ids remain safe across select, query, and deselect
      const protoIds = ['__proto__', 'constructor', 'toString', 'hasOwnProperty']
      const protoRows = protoIds.map((id) => ({ id, label: id }))
      const protoTable = constructTable<
        typeof features,
        { id: string; label: string }
      >({
        features,
        data: protoRows,
        columns: [{ accessorKey: 'label', id: 'label' }],
        getRowId: (row) => row.id,
        enableRowSelection: (row) => row.id !== '__proto__',
      })

      // Seed __proto__ (non-selectable) and select all selectable rows
      const protoSeed = Object.create(null) as Record<string, true>
      protoSeed['__proto__'] = true
      protoTable.setRowSelection(protoSeed)
      protoTable.toggleAllRowsSelected(true)
      const afterSelect = protoTable.atoms.rowSelection.get()
      expect(Object.getPrototypeOf(afterSelect)).toBeNull()
      for (const id of protoIds) {
        expect(Object.prototype.hasOwnProperty.call(afterSelect, id)).toBe(true)
      }
      expect(protoTable.getIsAllRowsSelected()).toBe(true)

      // Deselect keeps non-selectable '__proto__', clears the other 3
      protoTable.toggleAllRowsSelected(false)
      const afterDeselect = protoTable.atoms.rowSelection.get()
      expect(Object.getPrototypeOf(afterDeselect)).toBeNull()
      expect(Object.keys(afterDeselect)).toEqual(['__proto__'])

      // deselectAll clears everything including '__proto__'
      protoTable.toggleAllRowsSelected(false, { deselectAll: true })
      expect(Object.keys(protoTable.atoms.rowSelection.get())).toEqual([])
    })

    it('keeps isSubRowSelected WeakMap cache coherent across selection toggles, option changes, data replacement, and shared rowSelection objects', () => {
      // Independent brute-force reference oracle matching exact pinned semantics
      const refIsSubRowSelected = (
        row: Row<typeof features, Person>,
      ): boolean | 'some' | 'all' => {
        if (!row.subRows.length) return false
        const sel = row.table.atoms.rowSelection.get()
        let someSelected = false
        let allChildrenSelected = true
        let someSelectable = false
        for (const subRow of row.subRows) {
          if (someSelected && !allChildrenSelected) break
          if (row.table.options.enableRowSelection === false) {
            // not selectable
          } else if (
            typeof row.table.options.enableRowSelection !== 'function' ||
            row.table.options.enableRowSelection(subRow)
          ) {
            someSelectable = true
            if (Object.prototype.hasOwnProperty.call(sel, subRow.id) && sel[subRow.id]) {
              someSelected = true
            } else {
              allChildrenSelected = false
            }
          }
          if (subRow.subRows.length) {
            const sub = refIsSubRowSelected(subRow)
            if (sub === 'all') {
              someSelected = true
              someSelectable = true
            } else if (sub === 'some') {
              someSelected = true
              allChildrenSelected = false
              someSelectable = true
            } else {
              allChildrenSelected = false
            }
          }
        }
        if (!someSelectable) return false
        return allChildrenSelected ? 'all' : someSelected ? 'some' : false
      }

      const verifyAllRows = (table: ReturnType<typeof constructTable<typeof features, Person>>) => {
        for (const row of table.getCoreRowModel().flatRows) {
          const expected = refIsSubRowSelected(row)
          expect(RowSelectionUtils.isSubRowSelected(row)).toBe(expected)
          expect(row.getIsSomeSelected()).toBe(expected === 'some')
          expect(row.getIsAllSubRowsSelected()).toBe(expected === 'all')
        }
      }

      const data = generateTestData(2, 2, 2)
      const columns = generateColumnDefs(data)
      const table = constructTable<typeof features, Person>({
        features,
        data,
        columns,
        getSubRows: (row) => row.subRows,
      })

      // 1. Initial empty selection
      verifyAllRows(table)

      // 2. Partial grandchild toggle -> full subtree toggle -> deselect
      table.getRow('0.0.1').toggleSelected(true)
      verifyAllRows(table)
      expect(table.getRow('0').getIsSomeSelected()).toBe(true)
      expect(table.getRow('0.0').getIsSomeSelected()).toBe(true)

      table.getRow('0').toggleSelected(true)
      verifyAllRows(table)
      expect(table.getRow('0').getIsAllSubRowsSelected()).toBe(true)

      table.getRow('0.1.0').toggleSelected(false)
      verifyAllRows(table)
      expect(table.getRow('0').getIsSomeSelected()).toBe(true)
      expect(table.getRow('0.0').getIsAllSubRowsSelected()).toBe(true)

      // 3. Switch enableRowSelection via setOptions (including unselectable-sibling contract)
      table.setRowSelection({ '0.0.1': true })
      table.setOptions((prev) => ({
        ...prev,
        enableRowSelection: (row) => row.id === '0.0.1',
      }))
      verifyAllRows(table)
      expect(RowSelectionUtils.isSubRowSelected(table.getRow('0'))).toBe('some')
      expect(RowSelectionUtils.isSubRowSelected(table.getRow('0.0'))).toBe('all')

      table.setOptions((prev) => ({ ...prev, enableRowSelection: false }))
      verifyAllRows(table)

      table.setOptions((prev) => ({ ...prev, enableRowSelection: true }))
      verifyAllRows(table)

      // 4. Replace data via setOptions
      const replacementData = generateTestData(2, 3, 2)
      table.setOptions((prev) => ({ ...prev, data: replacementData }))
      verifyAllRows(table)

      // 5. Two tables sharing the exact same rowSelection reference with different enableRowSelection
      const sharedSelection: Record<string, true> = { '0.0': true }
      const sharedData = generateTestData(2, 2)
      const sharedCols = generateColumnDefs(sharedData)
      const tableAllSelectable = constructTable<typeof features, Person>({
        features,
        data: sharedData,
        columns: sharedCols,
        getSubRows: (row) => row.subRows,
        enableRowSelection: true,
        state: { rowSelection: sharedSelection },
      })
      const tableOnlyFirstSelectable = constructTable<typeof features, Person>({
        features,
        data: sharedData,
        columns: sharedCols,
        getSubRows: (row) => row.subRows,
        enableRowSelection: (row) => row.id === '0.0',
        state: { rowSelection: sharedSelection },
      })

      expect(tableAllSelectable.getRow('0').getIsSomeSelected()).toBe(true)
      expect(tableAllSelectable.getRow('0').getIsAllSubRowsSelected()).toBe(
        false,
      )
      expect(tableOnlyFirstSelectable.getRow('0').getIsSomeSelected()).toBe(
        false,
      )
      expect(
        tableOnlyFirstSelectable.getRow('0').getIsAllSubRowsSelected(),
      ).toBe(true)
      // Re-query first table to prove second table did not overwrite its cache
      expect(tableAllSelectable.getRow('0').getIsSomeSelected()).toBe(true)
      expect(tableAllSelectable.getRow('0').getIsAllSubRowsSelected()).toBe(
        false,
      )
    })

    it('keeps filteredRowModel.rowsById lazy when toggling rows via mutateRowIsSelected', () => {
      const table = constructTable<typeof filteredFeatures, Person>({
        features: filteredFeatures,
        data: getStaticTestData(),
        columns: [
          { accessorKey: 'firstName', id: 'firstName' },
          { accessorKey: 'status', filterFn: 'equalsString', id: 'status' },
        ],
        initialState: {
          columnFilters: [{ id: 'status', value: 'single' }],
        },
      })

      const filteredModel = table.getFilteredRowModel()
      expect(
        typeof Object.getOwnPropertyDescriptor(filteredModel, 'rowsById')?.get,
      ).toBe('function')

      // Toggling a filtered row directly must not call table.getRow() and materialize rowsById
      filteredModel.rows[0]!.toggleSelected(true)
      expect(table.atoms.rowSelection.get()).toEqual({ '2': true })
      expect(
        typeof Object.getOwnPropertyDescriptor(filteredModel, 'rowsById')?.get,
      ).toBe('function')

      // toggleAllPageRowsSelected must also keep filteredModel.rowsById lazy
      table.toggleAllPageRowsSelected(false)
      expect(table.atoms.rowSelection.get()).toEqual({})
      expect(
        typeof Object.getOwnPropertyDescriptor(filteredModel, 'rowsById')?.get,
      ).toBe('function')
    })

    it('preserves exact order and row models when unchecking 1..17 rows after select-all on stock default-ID tables', () => {
      const data = generateTestData(40)
      const table = constructTable<typeof features, Person>({
        features,
        data,
        columns: generateColumnDefs(data),
        renderFallbackValue: '',
      })

      table.toggleAllRowsSelected(true)
      expect(table.getSelectedRowModel().rows).toHaveLength(40)

      // Uncheck in unsorted order spanning boundaries (0, 39, middle) across <=16 and >16 threshold
      const uncheckOrder = [
        19, 0, 39, 5, 12, 2, 30, 1, 25, 18, 7, 33, 9, 14, 28, 3, 21,
      ]
      const removed = new Set<number>()
      for (const idx of uncheckOrder) {
        table.getCoreRowModel().rows[idx]!.toggleSelected(false)
        removed.add(idx)
        const expected = Array.from({ length: 40 }, (_, i) => i).filter(
          (i) => !removed.has(i),
        )
        const model = table.getSelectedRowModel()
        expect(model.rows.map((r) => r.index)).toEqual(expected)
        expect(model.flatRows.map((r) => r.index)).toEqual(expected)
        expect(Object.keys(model.rowsById).length).toBe(expected.length)
      }

      // Re-check two rows back down into <=16 excluded splice fast path
      table.getCoreRowModel().rows[0]!.toggleSelected(true)
      table.getCoreRowModel().rows[39]!.toggleSelected(true)
      removed.delete(0)
      removed.delete(39)
      const expectedAfterRecheck = Array.from(
        { length: 40 },
        (_, i) => i,
      ).filter((i) => !removed.has(i))
      expect(table.getSelectedRowModel().rows.map((r) => r.index)).toEqual(
        expectedAfterRecheck,
      )
    })
  })
})
