import { describe, expect, it, vi } from 'vitest'
import {
  aggregationFns,
  columnFilteringFeature,
  columnGroupingFeature,
  columnOrderingFeature,
  columnPinningFeature,
  columnVisibilityFeature,
  constructTable,
  createFilteredRowModel,
  createGroupedRowModel,
  filterFns,
  rowAggregationFeature,
  rowPinningFeature,
  rowSelectionFeature,
} from '../../src'
import { row_getAllCells, row_getVisibleCells } from '../../src/static-functions'
import { testFeatures } from '../fixtures/features'
import type { ColumnDef, ColumnPinningState } from '../../src'

interface Item {
  id: string
  name: string
  category: string
  amount: number
  note: string | null
  subRows?: Array<Item>
}

const features = testFeatures({
  aggregationFns,
  columnFilteringFeature,
  columnGroupingFeature,
  columnOrderingFeature,
  columnPinningFeature,
  columnVisibilityFeature,
  filterFns,
  filteredRowModel: createFilteredRowModel(),
  groupedRowModel: createGroupedRowModel(),
  rowAggregationFeature,
  rowPinningFeature,
  rowSelectionFeature,
})

const hasOwn = (obj: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(obj, key)

function makeItems(count: number): Array<Item> {
  const out = new Array<Item>(count)
  for (let i = 0; i < count; i++) {
    out[i] = {
      id: `row-${i}`,
      name: `Item ${i}`,
      category: `Cat ${i % 5}`,
      amount: i * 10,
      note: i % 3 === 0 ? null : `note-${i}`,
    }
  }
  return out
}

const baseColumns: Array<ColumnDef<typeof features, Item, unknown>> = [
  { id: 'id', accessorKey: 'id' },
  { id: 'name', accessorKey: 'name' },
  { id: 'category', accessorKey: 'category' },
  { id: 'amount', accessorKey: 'amount' },
  { id: 'note', accessorKey: 'note' },
]

describe('1M-row virtualized scrolling memory & correctness invariants', () => {
  describe('lazy CoreRowModel (rowsById & flatRows)', () => {
    it('keeps flatRows and rowsById lazy on flat tables and materializes accurately on demand', () => {
      const data = makeItems(20)
      const table = constructTable({
        features,
        columns: baseColumns,
        data,
        getRowId: (row) => row.id,
      })

      const coreModel = table.getCoreRowModel()
      expect(coreModel.rows).toHaveLength(20)
      expect(coreModel.rows[0]!.id).toBe('row-0')

      // Check descriptors BEFORE touching flatRows / rowsById
      expect(
        typeof Object.getOwnPropertyDescriptor(coreModel, 'flatRows')?.get,
      ).toBe('function')
      expect(
        typeof Object.getOwnPropertyDescriptor(coreModel, 'rowsById')?.get,
      ).toBe('function')

      // Reading flatRows materializes flatRows (distinct shallow copy) while leaving rowsById lazy
      const flat = coreModel.flatRows
      expect(flat !== coreModel.rows).toBe(true)
      expect(flat).toHaveLength(20)
      for (let i = 0; i < 20; i++) {
        expect(flat[i]).toBe(coreModel.rows[i])
      }
      expect(
        Object.getOwnPropertyDescriptor(coreModel, 'flatRows')?.get,
      ).toBeUndefined()
      expect(
        typeof Object.getOwnPropertyDescriptor(coreModel, 'rowsById')?.get,
      ).toBe('function')

      // Reading rowsById materializes a null-prototype map with every row
      const byId = coreModel.rowsById
      expect(Object.getPrototypeOf(byId)).toBeNull()
      expect(
        Object.getOwnPropertyDescriptor(coreModel, 'rowsById')?.get,
      ).toBeUndefined()
      expect(byId['row-0']).toBe(coreModel.rows[0])
      expect(byId['row-19']).toBe(coreModel.rows[19])
      expect(coreModel.rowsById).toBe(byId)
    })

    it('handles duplicate IDs (last-write-wins) and prototype-polluting IDs in lazy rowsById', () => {
      const data: Array<Item> = [
        { id: '__proto__', name: 'first', category: 'a', amount: 1, note: null },
        { id: '__proto__', name: 'second', category: 'a', amount: 2, note: null },
        { id: 'constructor', name: 'ctor', category: 'b', amount: 3, note: null },
        { id: 'toString', name: 'str', category: 'b', amount: 4, note: null },
      ]
      const table = constructTable({
        features,
        columns: baseColumns,
        data,
        getRowId: (row) => row.id,
      })

      const coreModel = table.getCoreRowModel()
      expect(
        typeof Object.getOwnPropertyDescriptor(coreModel, 'rowsById')?.get,
      ).toBe('function')

      const byId = coreModel.rowsById
      expect(Object.getPrototypeOf(byId)).toBeNull()
      expect(byId['__proto__']).toBe(coreModel.rows[1])
      expect(byId['constructor']).toBe(coreModel.rows[2])
      expect(byId['toString']).toBe(coreModel.rows[3])
    })

    it('keeps rowsById lazy on tree tables (getSubRows) while eagerly populating flatRows', () => {
      const data: Array<Item> = [
        {
          id: 'p0',
          name: 'Parent 0',
          category: 'a',
          amount: 10,
          note: null,
          subRows: [
            { id: 'c0', name: 'Child 0', category: 'a', amount: 1, note: null },
            { id: 'c1', name: 'Child 1', category: 'a', amount: 2, note: null },
          ],
        },
        { id: 'p1', name: 'Parent 1', category: 'b', amount: 20, note: null },
      ]
      const table = constructTable({
        features,
        columns: baseColumns,
        data,
        getRowId: (row) => row.id,
        getSubRows: (row) => row.subRows,
      })

      const coreModel = table.getCoreRowModel()
      expect(
        typeof Object.getOwnPropertyDescriptor(coreModel, 'rowsById')?.get,
      ).toBe('function')
      expect(coreModel.rows).toHaveLength(2)
      expect(coreModel.flatRows.map((r) => r.id)).toEqual([
        'p0',
        'c0',
        'c1',
        'p1',
      ])
      expect(coreModel.rowsById['c1']).toBe(coreModel.rows[0]!.subRows[1])
    })

    it('handles empty data cleanly', () => {
      const table = constructTable({
        features,
        columns: baseColumns,
        data: [] as Array<Item>,
      })
      const coreModel = table.getCoreRowModel()
      expect(coreModel.rows).toEqual([])
      expect(coreModel.flatRows).toEqual([])
      expect(Object.keys(coreModel.rowsById)).toEqual([])
    })
  })

  describe('lazy prototype _valuesCache / _uniqueValuesCache & plain accessor fast path', () => {
    it('does not materialize own _valuesCache or _uniqueValuesCache on plain accessorKey reads', () => {
      const table = constructTable({
        features,
        columns: baseColumns,
        data: makeItems(10),
        renderFallbackValue: 'EMPTY',
      })

      const row = table.getCoreRowModel().rows[0]!
      const sibling = table.getCoreRowModel().rows[1]!
      const probeRow = table.getCoreRowModel().rows[2]!

      // Own properties remain unmaterialized before and after plain reads
      expect(hasOwn(row, '_valuesCache')).toBe(false)
      expect(hasOwn(row, '_uniqueValuesCache')).toBe(false)

      // Pinned contract: prototype getters satisfy toHaveProperty (on a separate probe row)
      expect(probeRow).toHaveProperty('_valuesCache')
      expect(probeRow).toHaveProperty('_uniqueValuesCache')
      expect(hasOwn(row, '_valuesCache')).toBe(false)

      expect(row.getValue('name')).toBe('Item 0')
      expect(row.renderValue('note')).toBe('EMPTY')

      const cells = row.getAllCells()
      for (const cell of cells) {
        const ctx = cell.getContext()
        expect(ctx.getValue()).toBe(cell.getValue())
        expect(ctx.renderValue()).toBe(cell.renderValue())
      }
      expect(cells[1]!.getValue()).toBe('Item 0')
      expect(cells[4]!.renderValue()).toBe('EMPTY')

      expect(hasOwn(row, '_valuesCache')).toBe(false)
      expect(hasOwn(row, '_uniqueValuesCache')).toBe(false)

      // Writing directly to row._valuesCache materializes ONLY on that row
      row._valuesCache['name'] = 'Overridden'
      expect(hasOwn(row, '_valuesCache')).toBe(true)
      expect(hasOwn(sibling, '_valuesCache')).toBe(false)
      expect(row.getValue('name')).toBe('Overridden')
      expect(cells[1]!.getValue()).toBe('Overridden')
      expect(sibling.getValue('name')).toBe('Item 1')

      // Replacing columns invalidates the own override without materializing sibling caches
      const nextColumns: Array<ColumnDef<typeof features, Item, unknown>> = [
        ...baseColumns,
      ]
      table.setOptions((prev) => ({ ...prev, columns: nextColumns }))

      expect(row.getValue('name')).toBe('Item 0')
      expect(row.getAllCells()[1]!.getValue()).toBe('Item 0')
      expect(sibling.getValue('name')).toBe('Item 1')
      expect(hasOwn(sibling, '_valuesCache')).toBe(false)
    })

    it('caches custom accessorFn and getUniqueValues per row and invalidates on columns change', () => {
      const accessorSpy = vi.fn((r: Item) => `${r.name}!`)
      const uniqueSpy = vi.fn((r: Item) => [r.category, 'extra'])
      const cols: Array<ColumnDef<typeof features, Item, unknown>> = [
        { id: 'computed', accessorFn: accessorSpy, getUniqueValues: uniqueSpy },
        { id: 'name', accessorKey: 'name' },
      ]

      const table = constructTable({
        features,
        columns: cols,
        data: makeItems(3),
      })

      const row = table.getCoreRowModel().rows[0]!
      const cell = row.getAllCells()[0]!

      expect(cell.getValue()).toBe('Item 0!')
      expect(row.getValue('computed')).toBe('Item 0!')
      expect(accessorSpy).toHaveBeenCalledTimes(1)
      expect(hasOwn(row, '_valuesCache')).toBe(true)

      expect(row.getUniqueValues('computed')).toEqual(['Cat 0', 'extra'])
      expect(row.getUniqueValues('computed')).toEqual(['Cat 0', 'extra'])
      expect(uniqueSpy).toHaveBeenCalledTimes(1)
      expect(hasOwn(row, '_uniqueValuesCache')).toBe(true)

      // Columns replacement invalidates both caches
      const accessorSpy2 = vi.fn((r: Item) => `${r.name}!!`)
      table.setOptions((prev) => ({
        ...prev,
        columns: [
          {
            id: 'computed',
            accessorFn: accessorSpy2,
            getUniqueValues: uniqueSpy,
          },
          { id: 'name', accessorKey: 'name' },
        ],
      }))

      expect(row.getValue('computed')).toBe('Item 0!!')
      expect(row.getAllCells()[0]!.getValue()).toBe('Item 0!!')
      expect(accessorSpy2).toHaveBeenCalledTimes(1)
      expect(row.getUniqueValues('computed')).toEqual(['Cat 0', 'extra'])
      expect(uniqueSpy).toHaveBeenCalledTimes(2)
    })

    it('keeps source rows unmaterialized across filtering, grouping, and aggregation on plain columns', () => {
      const table = constructTable({
        features,
        columns: baseColumns,
        data: makeItems(50),
        initialState: {
          columnFilters: [{ id: 'category', value: 'Cat 1' }],
          grouping: ['category'],
        },
      })

      const groupedRows = table.getGroupedRowModel().rows
      expect(groupedRows).toHaveLength(1)
      expect(groupedRows[0]!.getValue('category')).toBe('Cat 1')
      expect(groupedRows[0]!.getValue('amount')).toBeTypeOf('number')

      const coreRows = table.getCoreRowModel().rows
      for (let i = 0; i < coreRows.length; i++) {
        expect(hasOwn(coreRows[i]!, '_valuesCache')).toBe(false)
        expect(hasOwn(coreRows[i]!, '_uniqueValuesCache')).toBe(false)
      }
    })
  })

  describe('bounded 2-generation row cell cache & per-cell _context', () => {
    it('preserves hot-row cell/context identity, column-order Cell reuse, column-replacement invalidation, and pinned/visibility contracts', () => {
      const table = constructTable({
        features,
        columns: baseColumns,
        data: makeItems(5),
        initialState: {
          columnVisibility: { note: false },
          columnPinning: { start: [], end: [] },
        },
      })

      const row = table.getCoreRowModel().rows[0]!

      // Unpinned start/end must NOT call getAllCells() and return stable []
      const spy = vi.spyOn(row, 'getAllCells')
      const emptyStart1 = row.getStartVisibleCells()
      const emptyStart2 = row.getStartVisibleCells()
      const emptyEnd1 = row.getEndVisibleCells()
      const emptyEnd2 = row.getEndVisibleCells()
      expect(emptyStart1).toEqual([])
      expect(emptyStart2).toBe(emptyStart1)
      expect(emptyEnd1).toEqual([])
      expect(emptyEnd2).toBe(emptyEnd1)
      expect(spy).not.toHaveBeenCalled()
      spy.mockRestore()

      // Hot-row referential identity
      const all1 = row.getAllCells()
      const all2 = row.getAllCells()
      expect(all2).toBe(all1)

      // Static row_getAllCells returns fresh array reusing same Cell instances
      const staticAll = row_getAllCells(row)
      expect(staticAll).not.toBe(all1)
      expect(staticAll[0]).toBe(all1[0])

      const allById1 = row.getAllCellsByColumnId()
      expect(row.getAllCellsByColumnId()).toBe(allById1)

      const vis1 = row.getVisibleCells()
      expect(row.getVisibleCells()).toBe(vis1)
      expect(vis1.map((c) => c.column.id)).toEqual([
        'id',
        'name',
        'category',
        'amount',
      ])
      // Unpinned center === visible
      expect(row.getCenterVisibleCells()).toBe(vis1)

      const visById1 = row.getVisibleCellsByColumnId()
      expect(row.getVisibleCellsByColumnId()).toBe(visById1)
      expect(Object.keys(visById1)).toEqual(['id', 'name', 'category', 'amount'])

      // Per-cell getContext() is stable with zero _memo_* on cell or row
      const ctx1 = all1[0]!.getContext()
      expect(all1[0]!.getContext()).toBe(ctx1)
      expect(Object.keys(row).filter((k) => k.startsWith('_memo_'))).toEqual([])
      expect(hasOwn(row, '_cellsCache')).toBe(false)
      expect(
        Object.keys(all1[0]!).filter((k) => k.startsWith('_memo_')),
      ).toEqual([])

      // Pinning updates visible/start/center/end immediately
      table.setColumnPinning({ start: ['amount'], end: ['id'] })
      const visPinned = row.getVisibleCells()
      expect(visPinned.map((c) => c.column.id)).toEqual([
        'amount',
        'name',
        'category',
        'id',
      ])
      expect(row.getStartVisibleCells().map((c) => c.column.id)).toEqual([
        'amount',
      ])
      expect(row.getCenterVisibleCells().map((c) => c.column.id)).toEqual([
        'name',
        'category',
      ])
      expect(row.getEndVisibleCells().map((c) => c.column.id)).toEqual(['id'])
      // Same Cell instances reused
      expect(visPinned[0]).toBe(all1[3])
      expect(visPinned[3]).toBe(all1[0])

      // Column order change produces new array but preserves Cell & Context identity
      table.setColumnOrder(['note', 'amount', 'category', 'name', 'id'])
      const reordered = row.getAllCells()
      expect(reordered).not.toBe(all1)
      expect(reordered.map((c) => c.column.id)).toEqual([
        'note',
        'amount',
        'category',
        'name',
        'id',
      ])
      expect(reordered[4]).toBe(all1[0])
      expect(reordered[4]!.getContext()).toBe(ctx1)

      // Column replacement invalidates Cell identity
      table.setOptions((prev) => ({ ...prev, columns: [...baseColumns] }))
      const replaced = row.getAllCells()
      expect(replaced).not.toBe(reordered)
      expect(replaced[4]).not.toBe(all1[0])
    })

    it('never shares cached cells between source rows and cloned tree rows', () => {
      const data: Array<Item> = [
        {
          id: 'p0',
          name: 'Parent',
          category: 'Cat 0',
          amount: 100,
          note: null,
          subRows: [
            {
              id: 'c0',
              name: 'Keep',
              category: 'Cat 1',
              amount: 10,
              note: null,
            },
            {
              id: 'c1',
              name: 'Drop',
              category: 'Cat 2',
              amount: 20,
              note: null,
            },
          ],
        },
      ]

      const table = constructTable({
        features,
        columns: baseColumns,
        data,
        getRowId: (r) => r.id,
        getSubRows: (r) => r.subRows,
        filterFromLeafRows: true,
        initialState: {
          columnFilters: [{ id: 'category', value: 'Cat 1' }],
        },
      })

      const sourceParent = table.getCoreRowModel().rows[0]!
      const filteredParent = table.getFilteredRowModel().rows[0]!
      expect(filteredParent).not.toBe(sourceParent)

      const sourceCells = sourceParent.getAllCells()
      const filteredCells = filteredParent.getAllCells()
      expect(filteredCells[0]).not.toBe(sourceCells[0])
      expect(sourceCells[0]!.row).toBe(sourceParent)
      expect(filteredCells[0]!.row).toBe(filteredParent)
    })

    it('bounds retained row cell caches during a 5,000-row virtualized scroll and reconstructs evicted rows cleanly', () => {
      const rowCount = 5000
      const table = constructTable({
        features,
        columns: baseColumns,
        data: makeItems(rowCount),
        getRowId: (r) => r.id,
        renderFallbackValue: '-',
        initialState: {
          columnVisibility: { category: false },
          columnPinning: { start: ['id'], end: ['note'] },
        },
      })

      const rows = table.getCoreRowModel().rows
      const initialRow0All = rows[0]!.getAllCells()
      const initialRow0Vis = rows[0]!.getVisibleCells()
      const initialRow0Ctx = initialRow0Vis[0]!.getContext()
      expect(initialRow0Vis.map((c) => c.column.id)).toEqual([
        'id',
        'name',
        'amount',
        'note',
      ])

      // Simulate scrolling through all 5,000 rows
      let checksum = 0
      for (let i = 0; i < rowCount; i++) {
        const row = rows[i]!
        const vis = row.getVisibleCells()
        const start = row.getStartVisibleCells()
        const center = row.getCenterVisibleCells()
        const end = row.getEndVisibleCells()
        expect(start.length + center.length + end.length).toBe(vis.length)
        for (let c = 0; c < vis.length; c++) {
          const cell = vis[c]!
          const ctx = cell.getContext()
          const val = ctx.renderValue()
          if (typeof val === 'number') checksum += val
        }
      }
      expect(checksum).toBe((rowCount * (rowCount - 1) * 10) / 2)

      // Zero per-row permanent cache/memo own properties across all 5,000 rows
      for (let i = 0; i < rowCount; i++) {
        const row = rows[i]!
        expect(hasOwn(row, '_valuesCache')).toBe(false)
        expect(hasOwn(row, '_uniqueValuesCache')).toBe(false)
        expect(hasOwn(row, '_cellsCache')).toBe(false)
        const keys = Object.keys(row)
        for (let k = 0; k < keys.length; k++) {
          expect(keys[k]!.startsWith('_memo_')).toBe(false)
        }
      }

      // Recent hot rows (within current 512-row generation) stay cached
      const tailRow = rows[rowCount - 1]!
      const tailVisBefore = tailRow.getVisibleCells()
      expect(tailRow.getVisibleCells()).toBe(tailVisBefore)
      expect(tailVisBefore[0]!.getContext()).toBe(tailVisBefore[0]!.getContext())

      // Early row 0 WAS evicted by 2-generation rotation (proving bounded O(1) retention)
      const row0AllAfter = rows[0]!.getAllCells()
      const row0VisAfter = rows[0]!.getVisibleCells()
      expect(row0AllAfter).not.toBe(initialRow0All)
      expect(row0VisAfter).not.toBe(initialRow0Vis)
      expect(row0VisAfter[0]!.getContext()).not.toBe(initialRow0Ctx)

      // Re-visiting evicted row 0 reconstructs identical data & behavior
      expect(row0VisAfter.map((c) => c.column.id)).toEqual([
        'id',
        'name',
        'amount',
        'note',
      ])
      expect(row0VisAfter.map((c) => c.renderValue())).toEqual([
        'row-0',
        'Item 0',
        0,
        '-',
      ])
      // And row 0 is now hot again in the current generation
      expect(rows[0]!.getVisibleCells()).toBe(row0VisAfter)
    })
  })

  describe('reviewer edge-case contracts', () => {
    it('respects overridden table.getRowId on both flat and tree CoreRowModel', () => {
      const flatData = makeItems(3)
      const flatTable = constructTable({
        features,
        columns: baseColumns,
        data: flatData,
      })
      flatTable.getRowId = (row, idx) => `custom-flat-${row.id}-${idx}`
      const flatModel = flatTable.getCoreRowModel()
      expect(flatModel.rows.map((r) => r.id)).toEqual([
        'custom-flat-row-0-0',
        'custom-flat-row-1-1',
        'custom-flat-row-2-2',
      ])
      expect(flatModel.rowsById['custom-flat-row-1-1']).toBe(flatModel.rows[1])

      const treeData: Array<Item> = [
        {
          id: 'p',
          name: 'Parent',
          category: 'a',
          amount: 1,
          note: null,
          subRows: [
            { id: 'c', name: 'Child', category: 'a', amount: 2, note: null },
          ],
        },
      ]
      const treeTable = constructTable({
        features,
        columns: baseColumns,
        data: treeData,
        getSubRows: (r) => r.subRows,
      })
      treeTable.getRowId = (row, idx, parent) =>
        parent ? `${parent.id}/${row.id}#${idx}` : `root:${row.id}`
      const treeModel = treeTable.getCoreRowModel()
      expect(treeModel.flatRows.map((r) => r.id)).toEqual([
        'root:p',
        'root:p/c#0',
      ])
      expect(treeModel.rowsById['root:p/c#0']).toBe(
        treeModel.rows[0]!.subRows[0],
      )
    })

    it('invalidates stale held cell.getValue() after columns swap, accessorFn switch, or column removal', () => {
      const table = constructTable({
        features,
        columns: baseColumns,
        data: makeItems(2),
      })

      const row = table.getCoreRowModel().rows[0]!
      const heldNameCell = row.getAllCellsByColumnId()['name']!
      const heldNoteCell = row.getAllCellsByColumnId()['note']!
      expect(heldNameCell.getValue()).toBe('Item 0')

      // Swap 'name' to a different accessorKey and remove 'note'
      table.setOptions((prev) => ({
        ...prev,
        columns: [
          { id: 'id', accessorKey: 'id' },
          { id: 'name', accessorKey: 'category' },
        ],
      }))
      expect(heldNameCell.getValue()).toBe('Cat 0')
      expect(heldNoteCell.getValue()).toBeUndefined()

      // Switch 'name' to a custom accessorFn
      table.setOptions((prev) => ({
        ...prev,
        columns: [
          { id: 'id', accessorKey: 'id' },
          { id: 'name', accessorFn: (r) => `FN:${r.name}` },
        ],
      }))
      expect(heldNameCell.getValue()).toBe('FN:Item 0')
    })

    it('isolates cold-row static row_getAllCells(row) mutations from row.getAllCells()', () => {
      const table = constructTable({
        features,
        columns: baseColumns,
        data: makeItems(2),
      })

      const coldRow = table.getCoreRowModel().rows[0]!
      const staticCells = row_getAllCells(coldRow)
      const originalOrder = staticCells.map((c) => c.column.id)

      // Mutate the statically returned array in place
      staticCells.reverse()

      const protoCells = coldRow.getAllCells()
      expect(protoCells).not.toBe(staticCells)
      expect(protoCells.map((c) => c.column.id)).toEqual(originalOrder)
      // Same Cell instances reused
      expect(protoCells[0]).toBe(staticCells[staticCells.length - 1])
    })

    it('honors own Object.defineProperty _valuesCache getter spy cleanly', () => {
      const table = constructTable({
        features,
        columns: baseColumns,
        data: makeItems(2),
      })

      const row = table.getCoreRowModel().rows[0]!
      let reads = 0
      const backing: Record<string, unknown> = { name: 'SpyOverride' }
      Object.defineProperty(row, '_valuesCache', {
        configurable: true,
        enumerable: true,
        get() {
          reads++
          return backing
        },
      })

      expect(row.getValue('name')).toBe('SpyOverride')
      expect(row.getAllCells()[1]!.getValue()).toBe('SpyOverride')
      expect(reads).toBeGreaterThanOrEqual(2)
    })

    it('falls back safely on mocked diverged row.getAllCells() and partial controlled columnPinning (end: undefined)', () => {
      const table = constructTable({
        features,
        columns: baseColumns,
        data: makeItems(2),
        state: {
          columnVisibility: { category: false },
          columnPinning: { start: ['amount'] } as unknown as ColumnPinningState,
        },
      })

      const row = table.getCoreRowModel().rows[0]!
      expect(row.getStartVisibleCells().map((c) => c.column.id)).toEqual([
        'amount',
      ])
      expect(row.getEndVisibleCells()).toEqual([])
      expect(row.getVisibleCells().map((c) => c.column.id)).toEqual([
        'amount',
        'id',
        'name',
        'note',
      ])

      // Mock row.getAllCells() with same length in reversed order (diverged from leafColumns)
      const reversed = row.getAllCells().slice().reverse()
      vi.spyOn(row, 'getAllCells').mockReturnValue(reversed)
      expect(row_getVisibleCells(row).map((c) => c.column.id)).toEqual([
        'amount',
        'note',
        'name',
        'id',
      ])
    })

    it('supports explicit setter overwrite on lazy CoreRowModel flatRows and rowsById', () => {
      const table = constructTable({
        features,
        columns: baseColumns,
        data: makeItems(3),
      })

      const coreModel = table.getCoreRowModel()
      expect(
        typeof Object.getOwnPropertyDescriptor(coreModel, 'flatRows')?.get,
      ).toBe('function')
      expect(
        typeof Object.getOwnPropertyDescriptor(coreModel, 'rowsById')?.get,
      ).toBe('function')

      const customFlat = [coreModel.rows[2]!]
      const customById = { custom: coreModel.rows[1]! }
      coreModel.flatRows = customFlat
      coreModel.rowsById = customById

      expect(coreModel.flatRows).toBe(customFlat)
      expect(coreModel.rowsById).toBe(customById)
      expect(
        Object.getOwnPropertyDescriptor(coreModel, 'flatRows')?.get,
      ).toBeUndefined()
      expect(
        Object.getOwnPropertyDescriptor(coreModel, 'rowsById')?.get,
      ).toBeUndefined()
    })

    it('preserves getStartVisibleCells and getEndVisibleCells memo stability on cold rows and after column replacement', () => {
      const table = constructTable({
        features,
        columns: baseColumns,
        data: makeItems(3),
        initialState: {
          columnPinning: { start: ['id'], end: ['note'] },
        },
      })

      // Cold row: getStartVisibleCells / getEndVisibleCells called BEFORE getAllCells()
      const row = table.getRowModel().rows[0]!
      const start1 = row.getStartVisibleCells()
      const start2 = row.getStartVisibleCells()
      expect(start2).toBe(start1)
      expect(start1.map((c) => c.column.id)).toEqual(['id'])

      const end1 = row.getEndVisibleCells()
      const end2 = row.getEndVisibleCells()
      expect(end2).toBe(end1)
      expect(end1.map((c) => c.column.id)).toEqual(['note'])

      // Replace columns (bumps columnsVersion -> resets entry) and immediately call start/end again
      const nextCols = baseColumns.map((col) => ({ ...col }))
      table.setOptions((prev) => ({ ...prev, columns: nextCols }))

      const start3 = row.getStartVisibleCells()
      const start4 = row.getStartVisibleCells()
      expect(start3).not.toBe(start1)
      expect(start4).toBe(start3)

      const end3 = row.getEndVisibleCells()
      const end4 = row.getEndVisibleCells()
      expect(end3).not.toBe(end1)
      expect(end4).toBe(end3)
    })
  })
})
