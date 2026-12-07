import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  columnFacetingFeature,
  columnFilteringFeature,
  constructTable,
  createFacetedRowModel,
  createFilteredRowModel,
  filterFns,
  globalFilteringFeature,
} from '../../../../src'
import { testFeatures } from '../../../fixtures/features'
import { filterRows } from '../../../../src/features/column-filtering/filterRowsUtils'
import type { ColumnDef, FilterFn } from '../../../../src'

interface TestRow {
  name: string
}

interface TaggedRow {
  name: string
  tag: string
}

interface NestedRow {
  name: string
  subRows?: Array<NestedRow>
}

const features = testFeatures({
  columnFilteringFeature,
  globalFilteringFeature,
  filteredRowModel: createFilteredRowModel(),
  filterFns,
})

const columns: Array<ColumnDef<typeof features, TestRow, any>> = [
  { accessorKey: 'name', id: 'name' },
]

const taggedColumns: Array<ColumnDef<typeof features, TaggedRow, any>> = [
  { accessorKey: 'name', id: 'name' },
  { accessorKey: 'tag', id: 'tag' },
]

const nestedColumns: Array<ColumnDef<typeof features, NestedRow, any>> = [
  { accessorKey: 'name', id: 'name' },
]

// 3-level nested dataset shared by the hierarchical filtering tests.
// 'keep' names match the { id: 'name', value: 'keep' } filter, 'drop' names do not.
const nestedData: Array<NestedRow> = [
  {
    name: 'keep-a',
    subRows: [
      { name: 'keep-a1', subRows: [{ name: 'drop-a1a' }] },
      { name: 'drop-a2' },
    ],
  },
  { name: 'drop-b', subRows: [{ name: 'keep-b1' }] },
  { name: 'keep-c' },
  { name: 'keep-d', subRows: [{ name: 'drop-d1' }] },
]

function makeNestedTable(options?: {
  filterFromLeafRows?: boolean
  maxLeafRowFilterDepth?: number
  data?: Array<NestedRow>
}) {
  return constructTable<typeof features, NestedRow>({
    features,
    columns: nestedColumns,
    data: options?.data ?? nestedData,
    getSubRows: (row) => row.subRows,
    filterFromLeafRows: options?.filterFromLeafRows,
    maxLeafRowFilterDepth: options?.maxLeafRowFilterDepth,
    initialState: {
      columnFilters: [{ id: 'name', value: 'keep' }],
    },
  })
}

const rowNames = (rows: Array<{ original: { name: string } }>) =>
  rows.map((row) => row.original.name)

describe('createFilteredRowModel', () => {
  it('allows a filter function to inspect structural parent rows', () => {
    const parentAwareFilter: FilterFn<typeof features, NestedRow> = (
      row,
      columnId,
      filterValue,
    ) => {
      const parent = row.getParentRow()
      return [row, parent]
        .filter((candidate) => candidate !== undefined)
        .some((candidate) =>
          String(candidate.getValue(columnId))
            .toLowerCase()
            .includes(String(filterValue).toLowerCase()),
        )
    }
    const table = constructTable<typeof features, NestedRow>({
      features,
      columns: [
        {
          accessorKey: 'name',
          id: 'name',
          filterFn: parentAwareFilter,
        },
      ],
      data: [
        { name: 'parent', subRows: [{ name: 'child' }] },
        { name: 'other', subRows: [{ name: 'nested' }] },
      ],
      getSubRows: (row) => row.subRows,
      initialState: {
        columnFilters: [{ id: 'name', value: 'parent' }],
      },
    })

    expect(() => table.getFilteredRowModel()).not.toThrow()
    expect(rowNames(table.getFilteredRowModel().flatRows).sort()).toEqual([
      'child',
      'parent',
    ])

    table.setColumnFilters([{ id: 'name', value: 'other' }])

    expect(() => table.getFilteredRowModel()).not.toThrow()
    expect(rowNames(table.getFilteredRowModel().flatRows).sort()).toEqual([
      'nested',
      'other',
    ])
  })

  it('should assign display indexes in filtered row order', () => {
    const table = constructTable<typeof features, TestRow>({
      features,
      columns,
      data: [{ name: 'keep' }, { name: 'drop' }, { name: 'keep' }],
      initialState: {
        columnFilters: [{ id: 'name', value: 'keep' }],
      },
    })

    const rows = table.getRowModel().rows
    const filteredOutRow = table.getCoreRowModel().rows[1]!

    expect(rows.map((row) => row.index)).toEqual([0, 2])
    expect(rows.map((row) => row.getDisplayIndex())).toEqual([0, 1])
    expect(filteredOutRow.getDisplayIndex()).toBe(-1)

    table.setColumnFilters([])

    expect(
      table.getRowModel().rows.map((row) => row.getDisplayIndex()),
    ).toEqual([0, 1, 2])
    expect(filteredOutRow.getDisplayIndex()).toBe(1)
  })

  describe('hierarchical filtering from root (default)', () => {
    it('should keep a matching parent with recursively filtered subRows', () => {
      const table = makeNestedTable()
      const { rows } = table.getFilteredRowModel()

      expect(rowNames(rows)).toEqual(['keep-a', 'keep-c', 'keep-d'])

      const keepA = rows[0]!
      expect(rowNames(keepA.subRows)).toEqual(['keep-a1'])
      // keep-a1's own non-matching child is filtered out too
      expect(keepA.subRows[0]!.subRows).toEqual([])
      // keep-d matches but has no matching children
      expect(rows[2]!.subRows).toEqual([])
    })

    it('should clone matching parents that have subRows', () => {
      const table = makeNestedTable()
      const preRow = table.getPreFilteredRowModel().rows[0]!
      const filteredRow = table.getFilteredRowModel().rows[0]!

      expect(filteredRow).not.toBe(preRow)
      expect(filteredRow.id).toBe(preRow.id)
      expect(filteredRow.original).toBe(preRow.original)
    })

    it('should drop the entire subtree of a non-matching parent even if children match', () => {
      const table = makeNestedTable()
      const model = table.getFilteredRowModel()

      expect(rowNames(model.rows)).not.toContain('drop-b')
      // keep-b1 matches, but its parent drop-b was pruned first
      expect(rowNames(model.flatRows)).not.toContain('keep-b1')
    })

    it('should include cloned rows and exclude dropped rows in flatRows and rowsById in pre-order', () => {
      const table = makeNestedTable()
      const model = table.getFilteredRowModel()

      expect(rowNames(model.flatRows)).toEqual([
        'keep-a',
        'keep-a1',
        'keep-c',
        'keep-d',
      ])

      const byIdNames = Object.values(model.rowsById)
        .map((row) => row.original.name)
        .sort()
      expect(byIdNames).toEqual(['keep-a', 'keep-a1', 'keep-c', 'keep-d'])

      // rowsById points at the cloned rows present in the filtered tree
      const keepA = model.rows[0]!
      expect(model.rowsById[keepA.id]).toBe(keepA)
      expect(model.rowsById[keepA.subRows[0]!.id]).toBe(keepA.subRows[0])
    })
  })

  describe('filterFromLeafRows', () => {
    it('should retain a non-matching parent when any descendant matches', () => {
      const table = makeNestedTable({ filterFromLeafRows: true })
      const { rows } = table.getFilteredRowModel()

      expect(rowNames(rows)).toEqual(['keep-a', 'drop-b', 'keep-c', 'keep-d'])

      const dropB = rows[1]!
      expect(rowNames(dropB.subRows)).toEqual(['keep-b1'])
    })

    it('should flatten rows in pre-order with each parent ahead of its sub-rows', () => {
      const table = makeNestedTable({ filterFromLeafRows: true })
      const { flatRows } = table.getFilteredRowModel()

      expect(rowNames(flatRows)).toEqual([
        'keep-a',
        'keep-a1',
        'drop-b',
        'keep-b1',
        'keep-c',
        'keep-d',
      ])
    })

    it('should keep a matching parent that has no matching children', () => {
      const table = makeNestedTable({ filterFromLeafRows: true })
      const { rows } = table.getFilteredRowModel()

      const keepD = rows.find((row) => row.original.name === 'keep-d')!
      expect(keepD.subRows).toEqual([])
    })

    it('should drop a non-matching parent whose descendants all fail', () => {
      const table = makeNestedTable({
        filterFromLeafRows: true,
        data: [{ name: 'drop-z', subRows: [{ name: 'drop-z1' }] }],
      })

      expect(table.getFilteredRowModel().rows).toEqual([])
    })

    it('should retain a 3-level chain of non-matching ancestors above a matching leaf', () => {
      const table = makeNestedTable({
        filterFromLeafRows: true,
        data: [
          {
            name: 'drop-x',
            subRows: [{ name: 'drop-x1', subRows: [{ name: 'keep-x1a' }] }],
          },
        ],
      })
      const { rows, flatRows } = table.getFilteredRowModel()

      expect(rowNames(rows)).toEqual(['drop-x'])
      expect(rowNames(rows[0]!.subRows)).toEqual(['drop-x1'])
      expect(rowNames(rows[0]!.subRows[0]!.subRows)).toEqual(['keep-x1a'])
      expect(rowNames(flatRows)).toEqual(['drop-x', 'drop-x1', 'keep-x1a'])
    })

    it('should prune matching subRows from a matching parent while filtering', () => {
      // Covers the branch pair in filterRowsUtils where a parent both passes
      // and has surviving children.
      const table = makeNestedTable({ filterFromLeafRows: true })
      const keepA = table.getFilteredRowModel().rows[0]!

      expect(rowNames(keepA.subRows)).toEqual(['keep-a1'])
      expect(keepA.subRows[0]!.subRows).toEqual([])
    })

    it('should skip the parent predicate when matching descendants retain it', () => {
      const table = makeNestedTable({
        filterFromLeafRows: true,
        data: [
          { name: 'drop-parent', subRows: [{ name: 'keep-child' }] },
          { name: 'keep-parent', subRows: [{ name: 'drop-child' }] },
        ],
      })
      const predicate = vi.fn((row: { original: NestedRow }) =>
        row.original.name.includes('keep'),
      )

      const model = filterRows(
        table.getCoreRowModel().rows,
        predicate as any,
        table as any,
      )

      expect(rowNames(model.rows)).toEqual(['drop-parent', 'keep-parent'])
      expect(predicate.mock.calls.map(([row]) => row.original.name)).toEqual([
        'keep-child',
        'drop-child',
        'keep-parent',
      ])
    })
  })

  describe('maxLeafRowFilterDepth', () => {
    it('should keep subRows unfiltered when maxLeafRowFilterDepth is 0 (from root)', () => {
      const table = makeNestedTable({ maxLeafRowFilterDepth: 0 })
      const { rows } = table.getFilteredRowModel()

      expect(rowNames(rows)).toEqual(['keep-a', 'keep-c', 'keep-d'])

      // Non-matching children survive because sub-row filtering stopped at depth 0
      const keepA = rows[0]!
      expect(rowNames(keepA.subRows)).toEqual(['keep-a1', 'drop-a2'])
      expect(rowNames(keepA.subRows[0]!.subRows)).toEqual(['drop-a1a'])
      expect(rowNames(rows[2]!.subRows)).toEqual(['drop-d1'])
    })

    it('should treat rows as leaves when maxLeafRowFilterDepth is 0 (from leaf)', () => {
      const table = makeNestedTable({
        filterFromLeafRows: true,
        maxLeafRowFilterDepth: 0,
      })
      const model = table.getFilteredRowModel()

      // drop-b is dropped even though keep-b1 matches, because descendants
      // are never consulted at depth 0. Descendants of matching roots remain
      // visible without being filtered.
      expect(rowNames(model.rows)).toEqual(['keep-a', 'keep-c', 'keep-d'])
      expect(rowNames(model.rows[0]!.subRows)).toEqual(['keep-a1', 'drop-a2'])
      expect(rowNames(model.rows[0]!.subRows[0]!.subRows)).toEqual(['drop-a1a'])
      expect(rowNames(model.flatRows)).toEqual([
        'keep-a',
        'keep-a1',
        'drop-a1a',
        'drop-a2',
        'keep-c',
        'keep-d',
        'drop-d1',
      ])
      const descendant = model.rows[0]!.subRows[0]!
      expect(model.rowsById[descendant.id]).toBe(descendant)
    })

    it('should include unfiltered descendants of kept rows in flatRows and rowsById (from root, depth 0)', () => {
      const table = makeNestedTable({ maxLeafRowFilterDepth: 0 })
      const model = table.getFilteredRowModel()

      // keep-a, keep-c and keep-d pass at depth 0 and their subtrees stay
      // visible unfiltered, so flatRows must contain every visible row, not
      // just the depth-0 rows (facet counts derive from flatRows)
      expect(rowNames(model.flatRows)).toEqual([
        'keep-a',
        'keep-a1',
        'drop-a1a',
        'drop-a2',
        'keep-c',
        'keep-d',
        'drop-d1',
      ])

      const keepA1 = model.rows[0]!.subRows[0]!
      expect(model.rowsById[keepA1.id]).toBe(keepA1)
    })

    it('should include kept-as-is grandchildren in flatRows when maxLeafRowFilterDepth is 1 (from root)', () => {
      const table = makeNestedTable({ maxLeafRowFilterDepth: 1 })
      const model = table.getFilteredRowModel()

      // Depth-1 children are still filtered (drop-a2 removed), while the
      // depth-2 subtree of keep-a1 is kept as-is and joins flatRows in
      // pre-order traversal (parent before children).
      expect(rowNames(model.flatRows)).toEqual([
        'keep-a',
        'keep-a1',
        'drop-a1a',
        'keep-c',
        'keep-d',
      ])
    })

    it('should stop filtering below depth 1 when maxLeafRowFilterDepth is 1 (from root)', () => {
      const table = makeNestedTable({ maxLeafRowFilterDepth: 1 })
      const keepA = table.getFilteredRowModel().rows[0]!

      // Depth 1 children are filtered, depth 2 grandchildren are kept as-is
      expect(rowNames(keepA.subRows)).toEqual(['keep-a1'])
      expect(rowNames(keepA.subRows[0]!.subRows)).toEqual(['drop-a1a'])
    })

    it('should stop consulting descendants below depth 1 when maxLeafRowFilterDepth is 1 (from leaf)', () => {
      const table = makeNestedTable({
        filterFromLeafRows: true,
        maxLeafRowFilterDepth: 1,
        data: [
          {
            name: 'drop-x',
            subRows: [{ name: 'drop-x1', subRows: [{ name: 'keep-x1a' }] }],
          },
          { name: 'drop-b', subRows: [{ name: 'keep-b1' }] },
        ],
      })
      const { rows } = table.getFilteredRowModel()

      // drop-b survives via its depth-1 matching child, but drop-x does not:
      // its only match lives at depth 2, past the max filter depth
      expect(rowNames(rows)).toEqual(['drop-b'])
    })

    it('should filter deep trees fully with the default depth of 100', () => {
      const fromRoot = makeNestedTable()
      const fromLeaf = makeNestedTable({ filterFromLeafRows: true })

      // Depth 2 rows are still filtered in both modes
      expect(
        fromRoot.getFilteredRowModel().rows[0]!.subRows[0]!.subRows,
      ).toEqual([])
      expect(
        fromLeaf.getFilteredRowModel().rows[0]!.subRows[0]!.subRows,
      ).toEqual([])
    })
  })

  describe('column filter and global filter together', () => {
    it('should require rows to pass both filters (AND semantics) in one pass', () => {
      const table = constructTable<typeof features, TaggedRow>({
        features,
        columns: taggedColumns,
        data: [
          { name: 'keep', tag: 'x1' },
          { name: 'keep', tag: 'y' },
          { name: 'drop', tag: 'x2' },
          { name: 'drop', tag: 'y' },
        ],
        initialState: {
          columnFilters: [{ id: 'name', value: 'keep' }],
          globalFilter: 'x',
        },
      })

      const { rows, flatRows } = table.getFilteredRowModel()
      expect(rows.map((row) => row.original.tag)).toEqual(['x1'])
      expect(flatRows).toHaveLength(1)

      // Per-row survival flags on the pre-filtered flat rows
      const preRows = table.getPreFilteredRowModel().flatRows
      expect(preRows.map((row) => row.columnFilters.name)).toEqual([
        true,
        true,
        false,
        false,
      ])
      expect(preRows.map((row) => row.columnFilters.__global__)).toEqual([
        true,
        false,
        true,
        false,
      ])
    })
  })

  describe('columnFilters state edge cases', () => {
    it('should skip an unknown column id in columnFilters state', () => {
      const table = constructTable<typeof features, TestRow>({
        features,
        columns,
        data: [{ name: 'keep' }, { name: 'drop' }],
        initialState: {
          columnFilters: [{ id: 'doesNotExist', value: 'z' }],
        },
      })

      expect(rowNames(table.getFilteredRowModel().rows)).toEqual([
        'keep',
        'drop',
      ])
    })

    it('should still filter a column with enableColumnFilter false when state contains an entry', () => {
      // Documents existing behavior: the filtered row model does not consult
      // column.getCanFilter(), so a state entry for a non-filterable column
      // is applied anyway.
      const table = constructTable<typeof features, TestRow>({
        features,
        columns: [
          { accessorKey: 'name', id: 'name', enableColumnFilter: false },
        ],
        data: [{ name: 'keep' }, { name: 'drop' }],
        initialState: {
          columnFilters: [{ id: 'name', value: 'keep' }],
        },
      })

      expect(table.getColumn('name')!.getCanFilter()).toBe(false)
      expect(rowNames(table.getFilteredRowModel().rows)).toEqual(['keep'])
    })
  })

  describe('columnFiltersMeta', () => {
    it('should populate row.columnFiltersMeta via the addMeta callback of a column filterFn', () => {
      const metaFilterFn: FilterFn<typeof features, any> = (
        row,
        columnId,
        filterValue,
        addMeta,
      ) => {
        const value = row.getValue<string>(columnId)
        addMeta?.({ inspected: value })
        return value.includes(filterValue as string)
      }

      const table = constructTable<typeof features, TestRow>({
        features,
        columns: [{ accessorKey: 'name', id: 'name', filterFn: metaFilterFn }],
        data: [{ name: 'keep' }, { name: 'drop' }],
        initialState: {
          columnFilters: [{ id: 'name', value: 'keep' }],
        },
      })

      table.getFilteredRowModel()
      const preRows = table.getPreFilteredRowModel().flatRows

      // Meta is recorded on every tested row, surviving or not
      expect(preRows[0]!.columnFiltersMeta.name).toEqual({ inspected: 'keep' })
      expect(preRows[1]!.columnFiltersMeta.name).toEqual({ inspected: 'drop' })
    })

    it('should populate row.columnFiltersMeta via the addMeta callback of a custom global filter', () => {
      const globalMetaFn: FilterFn<typeof features, any> = (
        row,
        columnId,
        filterValue,
        addMeta,
      ) => {
        const value = row.getValue<string>(columnId)
        addMeta?.({ globalHit: value })
        return value.includes(filterValue as string)
      }

      const table = constructTable<typeof features, TestRow>({
        features,
        columns,
        data: [{ name: 'keep' }, { name: 'drop' }],
        globalFilterFn: globalMetaFn,
        initialState: {
          globalFilter: 'keep',
        },
      })

      table.getFilteredRowModel()
      const preRows = table.getPreFilteredRowModel().flatRows

      // Global filter meta is keyed by the column id it evaluated
      expect(preRows[0]!.columnFiltersMeta.name).toEqual({ globalHit: 'keep' })
      expect(preRows[1]!.columnFiltersMeta.name).toEqual({ globalHit: 'drop' })
    })

    for (const filterFromLeafRows of [false, true]) {
      it(`should preserve filter flags and metadata on nested ${
        filterFromLeafRows ? 'leaf-first' : 'root-first'
      } clones`, () => {
        const metaFilterFn: FilterFn<typeof features, NestedRow> = (
          row,
          columnId,
          filterValue,
          addMeta,
        ) => {
          const value = row.getValue<string>(columnId)
          addMeta?.({ inspected: value })
          return value.includes(filterValue as string)
        }
        const table = constructTable<typeof features, NestedRow>({
          features,
          columns: [
            { accessorKey: 'name', id: 'name', filterFn: metaFilterFn },
          ],
          data: [
            {
              name: 'keep-parent',
              subRows: [{ name: 'keep-child' }],
            },
          ],
          getSubRows: (row) => row.subRows,
          filterFromLeafRows,
          initialState: {
            columnFilters: [{ id: 'name', value: 'keep' }],
          },
        })

        const model = table.getFilteredRowModel()
        const preRowsById = table.getPreFilteredRowModel().rowsById

        for (const row of model.flatRows) {
          const preRow = preRowsById[row.id]!
          expect(row.columnFilters).toBe(preRow.columnFilters)
          expect(row.columnFiltersMeta).toBe(preRow.columnFiltersMeta)
          expect(row.columnFilters.name).toBe(true)
          expect(row.columnFiltersMeta.name).toEqual({
            inspected: row.original.name,
          })
          expect(model.rowsById[row.id]).toBe(row)
        }
      })
    }
  })

  describe('row.columnFilters flags', () => {
    it('should tag flat rows with per-column pass/fail and the __global__ flag', () => {
      const table = constructTable<typeof features, TestRow>({
        features,
        columns,
        data: [{ name: 'keep' }, { name: 'drop' }],
        initialState: {
          columnFilters: [{ id: 'name', value: 'keep' }],
          globalFilter: 'drop',
        },
      })

      table.getFilteredRowModel()
      const preRows = table.getPreFilteredRowModel().flatRows

      expect(preRows[0]!.columnFilters).toEqual({
        name: true,
        __global__: false,
      })
      expect(preRows[1]!.columnFilters).toEqual({
        name: false,
        __global__: true,
      })
    })

    it('should reset columnFilters and columnFiltersMeta on rows after all filters are removed', () => {
      const table = constructTable<typeof features, TestRow>({
        features,
        columns,
        data: [{ name: 'keep' }, { name: 'drop' }],
        initialState: {
          columnFilters: [{ id: 'name', value: 'keep' }],
          globalFilter: 'keep',
        },
      })

      table.getFilteredRowModel()
      const preRows = table.getPreFilteredRowModel().flatRows
      expect(preRows[0]!.columnFilters).not.toEqual({})

      table.setColumnFilters([])
      table.setGlobalFilter(undefined)
      table.getFilteredRowModel()

      expect(preRows[0]!.columnFilters).toEqual({})
      expect(preRows[0]!.columnFiltersMeta).toEqual({})
      expect(preRows[1]!.columnFilters).toEqual({})
      expect(preRows[1]!.columnFiltersMeta).toEqual({})
    })
  })

  describe('global filtering edge cases', () => {
    it('should filter a column when its first row value is undefined', () => {
      type NullableNameRow = { name?: string }
      const nullableColumns: Array<
        ColumnDef<typeof features, NullableNameRow, any>
      > = [{ accessorKey: 'name', id: 'name' }]

      const table = constructTable<typeof features, NullableNameRow>({
        features,
        columns: nullableColumns,
        data: [{ name: undefined }, { name: 'hello' }, { name: 'world' }],
        initialState: {
          globalFilter: 'hello',
        },
      })

      expect(
        table.getFilteredRowModel().rows.map((row) => row.original.name),
      ).toEqual(['hello'])
    })

    it('should globally filter an object-valued column that explicitly opts in', () => {
      interface ObjectValueRow {
        value: { label: string }
      }

      const table = constructTable<typeof features, ObjectValueRow>({
        features,
        columns: [
          {
            accessorKey: 'value',
            id: 'value',
            enableGlobalFilter: true,
          },
        ],
        data: [{ value: { label: 'keep' } }, { value: { label: 'drop' } }],
        globalFilterFn: (row, _columnId, filterValue) =>
          row.original.value.label.includes(String(filterValue)),
        initialState: {
          globalFilter: 'keep',
        },
      })

      expect(table.getFilteredRowModel().rows).toHaveLength(1)
      expect(table.getFilteredRowModel().rows[0]!.original.value.label).toBe(
        'keep',
      )
    })

    it('should pass rows through when no columns are globally filterable', () => {
      const table = constructTable<typeof features, TestRow>({
        features,
        columns: [
          { accessorKey: 'name', id: 'name', enableGlobalFilter: false },
        ],
        data: [{ name: 'keep' }, { name: 'drop' }],
        initialState: {
          globalFilter: 'keep',
        },
      })

      const { rows, flatRows } = table.getFilteredRowModel()
      expect(rowNames(rows)).toEqual(['keep', 'drop'])
      // No __global__ tagging happened either
      expect(flatRows[0]!.columnFilters).toEqual({})
    })

    it('should match mixed-case global filter values via includesString value resolution', () => {
      const table = constructTable<typeof features, TestRow>({
        features,
        columns,
        data: [{ name: 'Keep Me' }, { name: 'drop' }],
        initialState: {
          globalFilter: 'kEeP',
        },
      })

      expect(rowNames(table.getFilteredRowModel().rows)).toEqual(['Keep Me'])
    })

    it('should apply a numeric zero global filter value', () => {
      const table = constructTable<typeof features, TestRow>({
        features,
        columns,
        data: [{ name: 'status 0' }, { name: 'status 1' }],
        initialState: {
          globalFilter: 0,
        },
      })

      expect(rowNames(table.getFilteredRowModel().rows)).toEqual(['status 0'])
    })
  })

  it('should auto-filter a nullable string column when the first value is null', () => {
    type NullableTestRow = { name: string | null }
    const table = constructTable<typeof features, NullableTestRow>({
      features,
      columns: [{ accessorKey: 'name', id: 'name' }],
      data: [{ name: null }, { name: 'hello' }, { name: 'welcome' }],
      initialState: {
        columnFilters: [{ id: 'name', value: 'ell' }],
      },
    })

    expect(
      table.getFilteredRowModel().rows.map((row) => row.original.name),
    ).toEqual(['hello'])
  })

  describe('unresolvable global filter fn', () => {
    afterEach(() => {
      vi.unstubAllEnvs()
      vi.restoreAllMocks()
    })

    it('should apply no global filtering and warn in dev when the globalFilterFn name is not registered', () => {
      vi.stubEnv('NODE_ENV', 'development')
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

      const table = constructTable<typeof features, TestRow>({
        features,
        columns,
        data: [{ name: 'keep' }, { name: 'drop' }],
        globalFilterFn: 'doesNotExist' as any,
        initialState: {
          globalFilter: 'keep',
        },
      })

      expect(rowNames(table.getFilteredRowModel().rows)).toEqual([
        'keep',
        'drop',
      ])
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining(`'doesNotExist'`),
      )
    })
  })

  describe('no active filters', () => {
    it('should return the pre-filtered row model identity when no filters are active', () => {
      const table = constructTable<typeof features, TestRow>({
        features,
        columns,
        data: [{ name: 'keep' }, { name: 'drop' }],
      })

      expect(table.getFilteredRowModel()).toBe(table.getPreFilteredRowModel())
    })
  })

  describe('pre-order flatRows traversal', () => {
    const complexNestedData: Array<NestedRow> = [
      {
        name: 'parent-1',
        subRows: [
          {
            name: 'child-1.1',
            subRows: [
              { name: 'grandchild-1.1.1' },
              { name: 'grandchild-1.1.2' },
            ],
          },
          { name: 'child-1.2' },
        ],
      },
      {
        name: 'parent-2',
        subRows: [{ name: 'child-2.1' }],
      },
    ]

    it('flattens rows depth-first with each parent preceding its sub-rows (root filtering)', () => {
      const table = constructTable<typeof features, NestedRow>({
        features,
        columns: nestedColumns,
        data: complexNestedData,
        getSubRows: (row) => row.subRows,
        initialState: {
          columnFilters: [{ id: 'name', value: '1' }],
        },
      })

      expect(rowNames(table.getFilteredRowModel().flatRows)).toEqual([
        'parent-1',
        'child-1.1',
        'grandchild-1.1.1',
        'grandchild-1.1.2',
        'child-1.2',
      ])
    })

    it('flattens rows depth-first with each parent preceding its sub-rows (leaf filtering)', () => {
      const table = constructTable<typeof features, NestedRow>({
        features,
        columns: nestedColumns,
        data: complexNestedData,
        getSubRows: (row) => row.subRows,
        filterFromLeafRows: true,
        initialState: {
          columnFilters: [{ id: 'name', value: '.2' }],
        },
      })

      expect(rowNames(table.getFilteredRowModel().flatRows)).toEqual([
        'parent-1',
        'child-1.1',
        'grandchild-1.1.2',
        'child-1.2',
      ])
    })
  })

  describe('prefix/backspace stack, column dictionary, and auto-filter caching', () => {
    const facetedFeatures = testFeatures({
      columnFacetingFeature,
      columnFilteringFeature,
      globalFilteringFeature,
      facetedRowModel: createFacetedRowModel(),
      filteredRowModel: createFilteredRowModel(),
      filterFns,
    })

    it('preserves exact rows, non-aliased output, and lazy columnFilters across global typing, backspace, diverge, and >8 stack eviction', () => {
      const data: Array<TaggedRow> = [
        { name: 'alpha', tag: 'active' },
        { name: 'alpo', tag: 'archived' },
        { name: 'alphabetical', tag: 'active' },
        { name: 'beta', tag: 'pending' },
      ]
      const table = constructTable<typeof facetedFeatures, TaggedRow>({
        features: facetedFeatures,
        columns: taggedColumns as any,
        data,
      })

      const sequence = [
        'a',
        'al',
        'alp',
        'alph',
        'alpha',
        'alphab',
        'alphabe',
        'alphabet',
        'alphabeti',
        'alphabet',
        'alphabe',
        'alph',
        'alp',
        'alpo',
        'alp',
        'al',
        'a',
        '',
      ]

      const firstAlphRows = (() => {
        table.setGlobalFilter('a')
        table.getFilteredRowModel()
        table.setGlobalFilter('alph')
        return table.getFilteredRowModel().rows
      })()
      table.setGlobalFilter('')
      table.getFilteredRowModel()

      for (const q of sequence) {
        table.setGlobalFilter(q)
        const model = table.getFilteredRowModel()
        const expected = q
          ? data.filter(
              (r) =>
                r.name.toLowerCase().includes(q) ||
                r.tag.toLowerCase().includes(q),
            )
          : data
        expect(model.rows.map((r) => r.original)).toEqual(expected)
        expect(model.flatRows.map((r) => r.original)).toEqual(expected)
        expect(Object.keys(model.rowsById).length).toBe(expected.length)

        // Exact hit must never alias a previously returned rows array
        if (q === 'alph') {
          expect(model.rows).not.toBe(firstAlphRows)
        }

        const preRows = table.getPreFilteredRowModel().rows
        for (const r of preRows) {
          const shouldMatch = expected.includes(r.original)
          if (q) {
            expect(r.columnFilters.__global__).toBe(shouldMatch)
          } else {
            expect(r.columnFilters).toEqual({})
          }
        }
      }
    })

    it('preserves single-column prefix/backspace parity, case sensitivity, and faceted row models', () => {
      const data: Array<TaggedRow> = [
        { name: 'Active', tag: 'x' },
        { name: 'Archived', tag: 'y' },
        { name: 'active', tag: 'z' },
        { name: 'Blocked', tag: 'x' },
      ]
      const table = constructTable<typeof facetedFeatures, TaggedRow>({
        features: facetedFeatures,
        columns: [
          { accessorKey: 'name', id: 'name', filterFn: 'includesStringSensitive' },
          { accessorKey: 'tag', id: 'tag' },
        ],
        data,
      })

      for (const q of ['A', 'Ac', 'Act', 'Ac', 'Ar', 'A', '']) {
        table.setColumnFilters(q ? [{ id: 'name', value: q }] : [])
        const model = table.getFilteredRowModel()
        const expected = q ? data.filter((r) => r.name.includes(q)) : data
        expect(model.rows.map((r) => r.original)).toEqual(expected)
        // Own column's faceted row model excludes own filter -> always full data
        expect(table.getColumn('name')!.getFacetedRowModel().rows).toHaveLength(
          data.length,
        )
        // Sibling column's faceted row model reflects the name filter
        expect(
          table
            .getColumn('tag')!
            .getFacetedRowModel()
            .rows.map((r) => r.original),
        ).toEqual(expected)
      }
    })

    it('does not narrow across multi-filter states or non-monotonic equalsString filters', () => {
      const data: Array<TaggedRow> = [
        { name: 'ab', tag: 'x' },
        { name: 'abc', tag: 'x' },
        { name: 'ab', tag: 'y' },
        { name: 'bcd', tag: 'y' },
      ]
      const table = constructTable<typeof facetedFeatures, TaggedRow>({
        features: facetedFeatures,
        columns: [
          { accessorKey: 'name', id: 'name', filterFn: 'equalsString' },
          { accessorKey: 'tag', id: 'tag' },
        ],
        data,
      })

      // Non-monotonic equalsString: 'ab' matches rows 0 & 2, 'abc' matches row 1 (not a subset!)
      table.setColumnFilters([{ id: 'name', value: 'ab' }])
      expect(table.getFilteredRowModel().rows.map((r) => r.index)).toEqual([
        0, 2,
      ])
      table.setColumnFilters([{ id: 'name', value: 'abc' }])
      expect(table.getFilteredRowModel().rows.map((r) => r.index)).toEqual([1])
      table.setColumnFilters([{ id: 'name', value: 'ab' }])
      expect(table.getFilteredRowModel().rows.map((r) => r.index)).toEqual([
        0, 2,
      ])

      // Multi-filter: sibling facets must reflect full filterBits
      table.setColumnFilters([
        { id: 'name', value: 'ab' },
        { id: 'tag', value: 'x' },
      ])
      expect(table.getFilteredRowModel().rows.map((r) => r.index)).toEqual([0])
      expect(
        table
          .getColumn('name')!
          .getFacetedRowModel()
          .rows.map((r) => r.index),
      ).toEqual([0, 1])
      expect(
        table
          .getColumn('tag')!
          .getFacetedRowModel()
          .rows.map((r) => r.index),
      ).toEqual([0, 2])
    })

    it('matches adaptive column string dictionary (>=256 rows) across Unicode foldings and numeric empty queries', () => {
      type MixedRow = { status: string | number | null }
      const baseVals: Array<string | number | null> = [
        'Active',
        'İstanbul',
        'Kelvin',
        'Archived',
        42,
        NaN,
        Infinity,
        null,
      ]
      const data: Array<MixedRow> = Array.from({ length: 320 }, (_, i) => ({
        status: baseVals[i % baseVals.length]!,
      }))

      const table = constructTable<typeof features, MixedRow>({
        features,
        columns: [{ accessorKey: 'status', id: 'status', filterFn: 'includesString' }],
        data,
      })

      for (const q of ['i', 'k', '42', 'nan', 'inf', 'act', 'ac', 'a']) {
        table.setColumnFilters([{ id: 'status', value: q }])
        const got = table.getFilteredRowModel().rows.map((r) => r.index)
        const expected = data
          .map((d, i) => ({ d, i }))
          .filter(
            ({ d }) => d.status != null && String(d.status).toLowerCase().includes(q),
          )
          .map(({ i }) => i)
        expect(got).toEqual(expected)
      }

      // Empty query with trusted includesString (controlled state bypasses autoRemove)
      const emptyTable = constructTable<typeof features, MixedRow>({
        features,
        columns: [
          { accessorKey: 'status', id: 'status', filterFn: 'includesString' },
        ],
        data,
        state: { columnFilters: [{ id: 'status', value: '' }] },
      })
      const emptyGot = emptyTable.getFilteredRowModel().rows.map((r) => r.index)
      const emptyExpected = data
        .map((d, i) => ({ d, i }))
        .filter(({ d }) => d.status != null)
        .map(({ i }) => i)
      expect(emptyGot).toEqual(emptyExpected)
    })

    it('invalidates cached auto-filter and global-filter column inference when data or columns change', () => {
      type FlexRow = { val: unknown }
      const cols1: Array<ColumnDef<typeof features, FlexRow, any>> = [
        { accessorKey: 'val', id: 'val' },
      ]
      const table = constructTable<typeof features, FlexRow>({
        features,
        columns: cols1,
        data: [{ val: null }, { val: 'hello' }],
      })

      expect(table.getColumn('val')!.getAutoFilterFn()).toBe(
        filterFns.includesString,
      )
      expect(table.getColumn('val')!.getCanGlobalFilter()).toBe(true)

      // Swap data to numeric column -> must invalidate cached first value
      table.setOptions((prev) => ({
        ...prev,
        data: [{ val: null }, { val: 42 }],
      }))
      expect(table.getColumn('val')!.getAutoFilterFn()).toBe(
        filterFns.inNumberRange,
      )
      expect(table.getColumn('val')!.getCanGlobalFilter()).toBe(true)

      // Swap columns with accessorFn returning an array -> must invalidate
      table.setOptions((prev) => ({
        ...prev,
        columns: [{ id: 'val', accessorFn: () => ['tag'] }],
      }))
      expect(table.getColumn('val')!.getAutoFilterFn()).toBe(
        filterFns.arrIncludes,
      )
      expect(table.getColumn('val')!.getCanGlobalFilter()).toBe(false)
    })

    it('keeps own row.columnFilters accurate across typing and backspace when lazy bitset is disabled', () => {
      const data: Array<TestRow> = [
        { name: 'alpha' },
        { name: 'alpo' },
        { name: 'beta' },
      ]
      const table = constructTable<typeof features, TestRow>({
        features,
        columns,
        data,
      })
      // Force own columnFilters property on row 0 so canUseLazyBitset is false
      table.getPreFilteredRowModel().rows[0]!.columnFilters = {}

      for (const q of ['a', 'al', 'alp', 'alph', 'alp', 'al', 'a']) {
        table.setColumnFilters([{ id: 'name', value: q }])
        const model = table.getFilteredRowModel()
        const expected = data.filter((r) => r.name.includes(q))
        expect(model.rows.map((r) => r.original)).toEqual(expected)
        for (const r of table.getPreFilteredRowModel().rows) {
          expect(r.columnFilters.name).toBe(r.original.name.includes(q))
        }
      }
    })

    it('does not collide global narrowing cache with a column literally named __global__', () => {
      const data: Array<TestRow> = [{ name: 'alpha' }, { name: 'zzz' }]
      const table = constructTable<typeof features, TestRow>({
        features,
        columns: [
          { accessorKey: 'name', id: '__global__', filterFn: 'includesString' },
        ],
        data,
      })

      table.setGlobalFilter('a')
      expect(table.getFilteredRowModel().rows.map((r) => r.original.name)).toEqual([
        'alpha',
      ])

      table.setGlobalFilter('')
      table.setColumnFilters([{ id: '__global__', value: 'al' }])
      expect(table.getFilteredRowModel().rows.map((r) => r.original.name)).toEqual([
        'alpha',
      ])
    })

    it('P0-3: invalidates narrowing and exact-hit cache on in-place accessorFn / accessorKey / row.getValue mutations', () => {
      interface NameRow {
        first: string
        last: string
      }
      const data: Array<NameRow> = [
        { first: 'alpha', last: 'zzz' },
        { first: 'zzz', last: 'alphabet' },
      ]
      const table = constructTable<typeof features, NameRow>({
        features,
        columns: [
          { accessorKey: 'first', id: 'name', filterFn: 'includesString' },
        ],
        data,
      })

      table.setColumnFilters([{ id: 'name', value: 'a' }])
      expect(table.getFilteredRowModel().rows.map((r) => r.index)).toEqual([0])

      // Mutate column.accessorFn in place and clear cached row values
      const col = table.getColumn('name')! as unknown as {
        accessorFn: (row: NameRow) => unknown
        columnDef: { accessorKey?: string }
      }
      col.accessorFn = (r) => r.last
      for (const r of table.getCoreRowModel().rows) {
        delete (r as { _valuesCache?: unknown })._valuesCache
      }

      // Same query must NOT return stale exact-hit [0]
      table.setColumnFilters([{ id: 'name', value: 'a' }])
      expect(table.getFilteredRowModel().rows.map((r) => r.index)).toEqual([1])

      // Narrowing query 'al' must NOT narrow stale [0] to []
      table.setColumnFilters([{ id: 'name', value: 'al' }])
      expect(table.getFilteredRowModel().rows.map((r) => r.index)).toEqual([1])

      // Now test global filter with in-place columnDef.accessorKey + proto getValue override
      const table2 = constructTable<typeof features, NameRow>({
        features,
        columns: [{ accessorKey: 'first', id: 'name' }],
        data,
      })
      table2.setGlobalFilter('a')
      expect(table2.getFilteredRowModel().rows.map((r) => r.index)).toEqual([0])

      const proto = Object.getPrototypeOf(
        table2.getCoreRowModel().rows[0]!,
      ) as { getValue: (id: string) => unknown }
      proto.getValue = function (this: { original: NameRow }) {
        return this.original.last
      }
      ;(
        table2.getColumn('name')!.columnDef as { accessorKey?: string }
      ).accessorKey = 'last'
      table2.setGlobalFilter('al')
      expect(table2.getFilteredRowModel().rows.map((r) => r.index)).toEqual([1])
    })

    it('P0-4: keeps getAutoFilterFn and getCanGlobalFilter fresh on dynamic getters, row.getValue overrides, _valuesCache writes, accessorKey mutation, and getColumn override', () => {
      // 1. Dynamic getter on row 0 original
      let flip = false
      const getterData = [
        {
          get val(): unknown {
            return flip ? 42 : 'hello'
          },
        },
      ]
      const t1 = constructTable<typeof features, { val: unknown }>({
        features,
        columns: [{ accessorKey: 'val', id: 'val' }],
        data: getterData,
      })
      expect(t1.getColumn('val')!.getAutoFilterFn()).toBe(
        filterFns.includesString,
      )
      flip = true
      expect(t1.getColumn('val')!.getAutoFilterFn()).toBe(
        filterFns.inNumberRange,
      )

      // 2. Instance row.getValue override & _valuesCache write
      const t2 = constructTable<typeof features, { val: unknown }>({
        features,
        columns: [{ accessorKey: 'val', id: 'val' }],
        data: [{ val: 'hello' }],
      })
      expect(t2.getColumn('val')!.getAutoFilterFn()).toBe(
        filterFns.includesString,
      )
      ;(
        t2.getCoreRowModel().rows[0]! as unknown as {
          _valuesCache: Record<string, unknown>
        }
      )._valuesCache = { val: 99 }
      expect(t2.getColumn('val')!.getAutoFilterFn()).toBe(
        filterFns.inNumberRange,
      )
      ;(
        t2.getCoreRowModel().rows[0]! as unknown as {
          getValue: () => unknown
        }
      ).getValue = () => ['tag']
      expect(t2.getColumn('val')!.getAutoFilterFn()).toBe(filterFns.arrIncludes)
      expect(t2.getColumn('val')!.getCanGlobalFilter()).toBe(false)

      // 3. Leading-null large table (>64 nulls): caches firstIdx but stays live when row 0 or row[firstIdx] changes
      const leadNulls: Array<{ val: unknown }> = Array.from(
        { length: 80 },
        (_, i) => ({ val: i === 70 ? 'hello' : null }),
      )
      const t3 = constructTable<typeof features, { val: unknown }>({
        features,
        columns: [{ accessorKey: 'val', id: 'val' }],
        data: leadNulls,
      })
      expect(t3.getColumn('val')!.getAutoFilterFn()).toBe(
        filterFns.includesString,
      )
      leadNulls[70]!.val = 123
      expect(t3.getColumn('val')!.getAutoFilterFn()).toBe(
        filterFns.inNumberRange,
      )
      leadNulls[70]!.val = null
      leadNulls[75]!.val = 'world'
      expect(t3.getColumn('val')!.getAutoFilterFn()).toBe(
        filterFns.includesString,
      )
      leadNulls[75]!.val = 456
      expect(t3.getColumn('val')!.getAutoFilterFn()).toBe(
        filterFns.inNumberRange,
      )
      leadNulls[0]!.val = ['arr']
      expect(t3.getColumn('val')!.getAutoFilterFn()).toBe(filterFns.arrIncludes)

      // 3b. In-place accessorKey mutation on leading-null column bypasses cache
      const leadMut: Array<{ a: unknown; b: unknown }> = Array.from(
        { length: 80 },
        (_, i) => ({ a: i === 70 ? 'str' : null, b: i === 70 ? 10 : null }),
      )
      const t3b = constructTable<typeof features, { a: unknown; b: unknown }>({
        features,
        columns: [{ accessorKey: 'a', id: 'a' }],
        data: leadMut,
      })
      const colMut = t3b.getColumn('a')!
      expect(colMut.getAutoFilterFn()).toBe(filterFns.includesString)
      ;(colMut.columnDef as { accessorKey?: string }).accessorKey = 'b'
      ;(colMut as unknown as { accessorFn: (r: { b: unknown }) => unknown }).accessorFn =
        (r) => r.b
      expect(colMut.getAutoFilterFn()).toBe(filterFns.inNumberRange)

      // 4. Overridden table.getColumn returning a different column
      const t4 = constructTable<typeof features, { a: string; b: number }>({
        features,
        columns: [
          { accessorKey: 'a', id: 'a' },
          { accessorKey: 'b', id: 'b' },
        ],
        data: [{ a: 'hi', b: 7 }],
      })
      const colA = t4.getColumn('a')!
      const colB = t4.getColumn('b')!
      expect(colA.getAutoFilterFn()).toBe(filterFns.includesString)
      t4.getColumn = () => colB
      expect(colA.getAutoFilterFn()).toBe(filterFns.inNumberRange)
    })

    it('P0-1: createFacetedRowModel works when table.getColumn is overridden', () => {
      const table = constructTable<typeof facetedFeatures, TaggedRow>({
        features: facetedFeatures,
        columns: taggedColumns as any,
        data: [
          { name: 'alpha', tag: 'x' },
          { name: 'beta', tag: 'y' },
        ],
      })
      const origGetColumn = table.getColumn.bind(table)
      table.getColumn = (id: string) => origGetColumn(id)
      table.setColumnFilters([{ id: 'tag', value: 'x' }])
      expect(
        table
          .getColumn('name')!
          .getFacetedRowModel()
          .rows.map((r) => r.original.name),
      ).toEqual(['alpha'])
    })

    it('P2-1: does not materialize custom lazy flatRows on no-filter early return', () => {
      let flatReads = 0
      const baseTable = constructTable<typeof features, TestRow>({
        features,
        columns,
        data: [{ name: 'alpha' }],
      })
      const stockRows = baseTable.getCoreRowModel().rows
      const customModel = {
        rows: stockRows,
        get flatRows() {
          flatReads++
          return stockRows
        },
        rowsById: { '0': stockRows[0]! },
      }
      baseTable.getPreFilteredRowModel = () => customModel
      expect(baseTable.getFilteredRowModel()).toBe(customModel)
      expect(flatReads).toBe(0)
    })

    it('P0-recheck: does not crash or leak undefined narrowKey when table.getColumn or proto.getValue is overridden then restored', () => {
      const table = constructTable<typeof features, TestRow>({
        features,
        columns,
        data: [{ name: 'alpha' }, { name: 'alpo' }, { name: 'beta' }],
      })
      const origGetColumn = table.getColumn
      table.getColumn = (id) => origGetColumn(id)
      table.setColumnFilters([{ id: 'name', value: 'a' }])
      expect(table.getFilteredRowModel().rows.map((r) => r.index)).toEqual([
        0, 1, 2,
      ])

      // Restore stock getColumn -> must not crash inside sameArray(prevCache[0], narrowKey)
      table.getColumn = origGetColumn
      table.setColumnFilters([{ id: 'name', value: 'al' }])
      expect(table.getFilteredRowModel().rows.map((r) => r.index)).toEqual([
        0, 1,
      ])

      // Same sequence for row prototype getValue override-then-restore
      const proto = Object.getPrototypeOf(table.getCoreRowModel().rows[0]!) as {
        getValue: (id: string) => unknown
      }
      const origGetValue = proto.getValue
      proto.getValue = function (id: string) {
        return origGetValue.call(this, id)
      }
      table.setColumnFilters([{ id: 'name', value: 'a' }])
      expect(table.getFilteredRowModel().rows.map((r) => r.index)).toEqual([
        0, 1, 2,
      ])
      proto.getValue = origGetValue
      table.setColumnFilters([{ id: 'name', value: 'alp' }])
      expect(table.getFilteredRowModel().rows.map((r) => r.index)).toEqual([
        0, 1,
      ])
    })

    it('P0-audit: re-entrant custom row.getValue must not pollute lastPlainRead and cache stale autoFilterFn', () => {
      type ReentrantRow = { a: string | number | null; b: string }
      const data: Array<ReentrantRow> = Array.from({ length: 80 }, (_, i) => ({
        a: i === 70 ? 'hello' : null,
        b: 'plain',
      }))
      const table = constructTable<typeof features, ReentrantRow>({
        features,
        columns: [
          { accessorKey: 'a', id: 'a' },
          { accessorKey: 'b', id: 'b' },
        ],
        data,
      })
      const colA = table.getColumn('a')!
      const colB = table.getColumn('b')!
      const rows = table.getCoreRowModel().rows
      let row5Val: string | number | null = null
      const origGetValue = rows[5]!.getValue.bind(rows[5]!)
      rows[5]!.getValue = <TValue,>(id: string): TValue => {
        if (id === 'a') {
          colB.getAutoFilterFn()
          return row5Val as TValue
        }
        return origGetValue<TValue>(id)
      }

      expect(colA.getAutoFilterFn()).toBe(filterFns.includesString)
      row5Val = 42
      expect(colA.getAutoFilterFn()).toBe(filterFns.inNumberRange)
    })

    it('P1-audit: equalsStringSensitive skips non-numeric queries on numeric columns while matching numeric strings', () => {
      type NumRow = { n: number }
      const data: Array<NumRow> = Array.from({ length: 300 }, (_, i) => ({
        n: i,
      }))
      const table = constructTable<typeof features, NumRow>({
        features,
        columns: [
          { accessorKey: 'n', id: 'n', filterFn: 'equalsStringSensitive' },
        ],
        data,
        initialState: { columnFilters: [{ id: 'n', value: 'abc' }] },
      })
      expect(table.getFilteredRowModel().rows).toHaveLength(0)

      table.setColumnFilters([{ id: 'n', value: '42' }])
      expect(table.getFilteredRowModel().rows.map((r) => r.original.n)).toEqual(
        [42],
      )
    })

    it('P1-audit: caches sparse/empty accessorFn and dotted accessorKey first-value scans across keystrokes', () => {
      type SparseRow = { name: string; meta: { note: string | null } }
      let fnCalls = 0
      const data: Array<SparseRow> = Array.from({ length: 120 }, (_, i) => ({
        name: `user_${i}`,
        meta: { note: null },
      }))
      const table = constructTable<typeof features, SparseRow>({
        features,
        columns: [
          { accessorKey: 'name', id: 'name' },
          {
            id: 'fnNote',
            accessorFn: (row) => {
              fnCalls++
              return row.meta.note
            },
          },
          { accessorKey: 'meta.note', id: 'dotNote' },
        ],
        data,
      })

      for (const q of ['u', 'us', 'use', 'us', 'u']) {
        table.setGlobalFilter(q)
        expect(table.getFilteredRowModel().rows).toHaveLength(120)
      }
      // Every row's accessorFn is called once and memoized in _valuesCache;
      // firstColumnValueCache avoids O(N) re-scans on subsequent keystrokes.
      expect(fnCalls).toBe(120)
      expect(table.getColumn('fnNote')!.getCanGlobalFilter()).toBe(false)
      expect(table.getColumn('dotNote')!.getCanGlobalFilter()).toBe(false)
    })

    it('P1-audit: narrowCache does not skip per-row custom row.getValue overrides', () => {
      const table = constructTable<typeof features, TestRow>({
        features,
        columns: [
          { accessorKey: 'name', id: 'name', filterFn: 'includesString' },
        ],
        data: [{ name: 'alpha' }, { name: 'beta' }, { name: 'apricot' }],
      })
      let dyn = 'xyz'
      table.getCoreRowModel().rows[1]!.getValue = () => dyn as never

      table.setColumnFilters([{ id: 'name', value: 'a' }])
      expect(table.getFilteredRowModel().rows.map((r) => r.index)).toEqual([
        0, 2,
      ])

      dyn = 'apple'
      table.setColumnFilters([{ id: 'name', value: 'ap' }])
      expect(table.getFilteredRowModel().rows.map((r) => r.index)).toEqual([
        1, 2,
      ])
    })

    it('P2-audit: skips finite numbers on common English letters while preserving NaN, Infinity, and scientific notation parity', () => {
      type EdgeNumRow = { s: string; n: number }
      const data: Array<EdgeNumRow> = [
        { s: 'zzz', n: 42 },
        { s: 'zzz', n: Number.NaN },
        { s: 'zzz', n: Number.POSITIVE_INFINITY },
        { s: 'zzz', n: Number.NEGATIVE_INFINITY },
        { s: 'zzz', n: 1e25 },
        { s: 'zzz', n: 1e-8 },
      ]
      const table = constructTable<typeof features, EdgeNumRow>({
        features,
        columns: [
          { accessorKey: 's', id: 's' },
          { accessorKey: 'n', id: 'n' },
        ],
        data,
      })

      const matchIds = (q: string) => {
        table.setGlobalFilter(q)
        return table.getFilteredRowModel().rows.map((r) => r.index)
      }
      expect(matchIds('a')).toEqual([1])
      expect(matchIds('nan')).toEqual([1])
      expect(matchIds('inf')).toEqual([2, 3])
      expect(matchIds('-inf')).toEqual([3])
      expect(matchIds('e+')).toEqual([4])
      expect(matchIds('e-')).toEqual([5])
      expect(matchIds('42')).toEqual([0])
      expect(matchIds('et')).toEqual([])
    })
  })
})
