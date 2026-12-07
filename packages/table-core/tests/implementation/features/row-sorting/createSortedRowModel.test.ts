import { describe, expect, it } from 'vitest'
import {
  constructTable,
  createSortedRowModel,
  rowSortingFeature,
  sortFns,
} from '../../../../src'
import { testFeatures } from '../../../fixtures/features'
import type { ColumnDef, Row } from '../../../../src'

type Person = {
  firstName: string
  age: number
  subRows?: Array<Person>
}

const features = testFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
})

const columns: Array<ColumnDef<typeof features, Person, any>> = [
  { accessorKey: 'firstName', id: 'firstName' },
  { accessorKey: 'age', id: 'age' },
]

const data: Array<Person> = [
  { firstName: 'amy', age: 20 },
  { firstName: 'bob', age: 40 },
  { firstName: 'alice', age: 30 },
]

function makeTable(
  sorting: Array<{ id: string; desc: boolean }>,
  tableData: Array<Person> = data,
) {
  return constructTable<typeof features, Person>({
    data: tableData,
    columns,
    features,
    initialState: { sorting },
    getSubRows: (row) => row.subRows,
  })
}

function flattenRows(rows: Array<Row<typeof features, Person>>) {
  const flatRows: Array<Row<typeof features, Person>> = []

  const visit = (nestedRows: Array<Row<typeof features, Person>>) => {
    for (const row of nestedRows) {
      flatRows.push(row)
      if (row.subRows.length) {
        visit(row.subRows)
      }
    }
  }

  visit(rows)
  return flatRows
}

describe('createSortedRowModel', () => {
  it('does not crash when the sorting state references a column that no longer exists', () => {
    const table = makeTable([{ id: 'thisColumnDoesNotExist', desc: false }])

    expect(() => table.getSortedRowModel()).not.toThrow()
  })

  it('falls back to the pre-sorted row order when only unknown columns are sorted', () => {
    const table = makeTable([{ id: 'thisColumnDoesNotExist', desc: false }])

    expect(
      table.getSortedRowModel().rows.map((row) => row.original.firstName),
    ).toEqual(['amy', 'bob', 'alice'])
  })

  it('returns the pre-sorted row model when only unknown columns are sorted', () => {
    const table = makeTable([{ id: 'thisColumnDoesNotExist', desc: false }])

    expect(table.getSortedRowModel()).toBe(table.getPreSortedRowModel())
  })

  it('still sorts by the remaining known columns when one sort entry is unknown', () => {
    const table = makeTable([
      { id: 'thisColumnDoesNotExist', desc: false },
      { id: 'age', desc: false },
    ])

    expect(
      table.getSortedRowModel().rows.map((row) => row.original.firstName),
    ).toEqual(['amy', 'alice', 'bob'])
  })

  it('assigns display indexes in the final sorted order', () => {
    const table = makeTable([{ id: 'age', desc: false }])

    let rows = table.getRowModel().rows

    expect(rows.map((row) => row.original.firstName)).toEqual([
      'amy',
      'alice',
      'bob',
    ])
    expect(rows.map((row) => row.getDisplayIndex())).toEqual([0, 1, 2])

    table.setSorting([{ id: 'age', desc: true }])
    rows = table.getRowModel().rows

    expect(rows.map((row) => row.original.firstName)).toEqual([
      'bob',
      'alice',
      'amy',
    ])
    expect(rows.map((row) => row.getDisplayIndex())).toEqual([0, 1, 2])

    table.setSorting([])
    rows = table.getRowModel().rows

    expect(rows.map((row) => row.original.firstName)).toEqual([
      'amy',
      'bob',
      'alice',
    ])
    expect(rows.map((row) => row.getDisplayIndex())).toEqual([0, 1, 2])
  })

  it('keeps branch row identity when sorted subRows are unchanged', () => {
    const table = makeTable(
      [{ id: 'age', desc: false }],
      [
        {
          firstName: 'parent',
          age: 20,
          subRows: [
            { firstName: 'child-a', age: 10 },
            { firstName: 'child-b', age: 15 },
          ],
        },
      ],
    )

    const preSortedRow = table.getPreSortedRowModel().rows[0]!
    const sortedRow = table.getSortedRowModel().rows[0]!

    expect(sortedRow).toBe(preSortedRow)
    expect(sortedRow.subRows[0]).toBe(preSortedRow.subRows[0])
    expect(sortedRow.subRows[1]).toBe(preSortedRow.subRows[1])
  })

  it('clones branch rows when sorted subRows change', () => {
    const table = makeTable(
      [{ id: 'age', desc: false }],
      [
        {
          firstName: 'parent',
          age: 20,
          subRows: [
            { firstName: 'child-b', age: 15 },
            { firstName: 'child-a', age: 10 },
          ],
        },
      ],
    )

    const preSortedRow = table.getPreSortedRowModel().rows[0]!
    const sortedRow = table.getSortedRowModel().rows[0]!

    expect(sortedRow).not.toBe(preSortedRow)
    expect(sortedRow.subRows.map((row) => row.original.firstName)).toEqual([
      'child-a',
      'child-b',
    ])
  })

  it('does not copy memoized row APIs from the original row to sorted branch clones', () => {
    const table = makeTable(
      [{ id: 'age', desc: false }],
      [
        {
          firstName: 'parent',
          age: 20,
          subRows: [
            { firstName: 'child-b', age: 15 },
            { firstName: 'child-a', age: 10 },
          ],
        },
      ],
    )
    const preSortedRow = table.getPreSortedRowModel().rows[0]!

    // Warm a per-row memo on the original. The sorted clone must build its own
    // memo so returned cells point back to the clone, not the source row.
    preSortedRow.getAllCells()

    const sortedRow = table.getSortedRowModel().rows[0]!

    expect(sortedRow).not.toBe(preSortedRow)
    expect(sortedRow.getAllCells()[0]!.row).toBe(sortedRow)
  })

  it('builds leaf-row memos for sorted branch clones from the clone subRows', () => {
    const table = makeTable(
      [{ id: 'age', desc: false }],
      [
        {
          firstName: 'parent',
          age: 20,
          subRows: [
            { firstName: 'child-b', age: 15 },
            { firstName: 'child-a', age: 10 },
          ],
        },
      ],
    )
    const preSortedRow = table.getPreSortedRowModel().rows[0]!

    expect(
      preSortedRow.getLeafRows().map((row) => row.original.firstName),
    ).toEqual(['child-b', 'child-a'])

    const sortedRow = table.getSortedRowModel().rows[0]!

    expect(sortedRow).not.toBe(preSortedRow)
    expect(sortedRow.getLeafRows()).toBe(sortedRow.getLeafRows())
    expect(
      sortedRow.getLeafRows().map((row) => row.original.firstName),
    ).toEqual(['child-a', 'child-b'])
  })

  it('flattens each parent ahead of its own sub-rows', () => {
    const table = makeTable(
      [{ id: 'age', desc: false }],
      [
        {
          firstName: 'older-parent',
          age: 20,
          subRows: [
            {
              firstName: 'child-b',
              age: 15,
              subRows: [
                { firstName: 'grandchild-b', age: 4 },
                { firstName: 'grandchild-a', age: 2 },
              ],
            },
            { firstName: 'child-a', age: 10 },
          ],
        },
        {
          firstName: 'younger-parent',
          age: 5,
          subRows: [{ firstName: 'child-c', age: 1 }],
        },
      ],
    )

    expect(
      table.getSortedRowModel().flatRows.map((row) => row.original.firstName),
    ).toEqual([
      'younger-parent',
      'child-c',
      'older-parent',
      'child-a',
      'child-b',
      'grandchild-a',
      'grandchild-b',
    ])
  })

  it('flattens nested branch clones rather than the rows they replaced', () => {
    const table = makeTable(
      [{ id: 'age', desc: false }],
      [
        {
          firstName: 'parent',
          age: 20,
          subRows: [
            {
              firstName: 'child-b',
              age: 15,
              subRows: [
                { firstName: 'grandchild-b', age: 4 },
                { firstName: 'grandchild-a', age: 2 },
              ],
            },
            { firstName: 'child-a', age: 10 },
          ],
        },
      ],
    )

    const preSortedRowModel = table.getPreSortedRowModel()
    const sortedRowModel = table.getSortedRowModel()
    const recursivelyFlattenedRows = flattenRows(sortedRowModel.rows)

    expect(sortedRowModel.flatRows).toHaveLength(
      recursivelyFlattenedRows.length,
    )
    for (let i = 0; i < recursivelyFlattenedRows.length; i++) {
      expect(sortedRowModel.flatRows[i]).toBe(recursivelyFlattenedRows[i])
    }
    expect(sortedRowModel.rows[0]).not.toBe(preSortedRowModel.rows[0])
    expect(sortedRowModel.rows[0]!.subRows[1]).not.toBe(
      preSortedRowModel.rows[0]!.subRows[0],
    )
  })

  describe('sortUndefined', () => {
    type MaybePerson = {
      firstName: string
      age?: number
    }

    // amy and carl have undefined ages; dan (1) and bob (2) are defined
    const undefinedData: Array<MaybePerson> = [
      { firstName: 'amy' },
      { firstName: 'bob', age: 2 },
      { firstName: 'carl' },
      { firstName: 'dan', age: 1 },
    ]

    // Treats undefined as -Infinity so undefined values participate in the
    // sortFn deterministically for the sortUndefined: false case.
    const undefinedAwareSortFn = (rowA: any, rowB: any, columnId: string) => {
      const a = rowA.getValue(columnId) ?? -Infinity
      const b = rowB.getValue(columnId) ?? -Infinity
      return a === b ? 0 : a > b ? 1 : -1
    }

    function makeUndefinedTable(
      sortUndefined: false | -1 | 1 | 'first' | 'last',
      desc: boolean,
    ) {
      const localColumns: Array<ColumnDef<typeof features, MaybePerson, any>> =
        [
          { accessorKey: 'firstName', id: 'firstName' },
          {
            accessorKey: 'age',
            id: 'age',
            sortUndefined,
            sortFn: undefinedAwareSortFn,
          },
        ]

      return constructTable<typeof features, MaybePerson>({
        data: undefinedData,
        columns: localColumns,
        features,
        initialState: { sorting: [{ id: 'age', desc }] },
      })
    }

    function sortedNames(
      sortUndefined: false | -1 | 1 | 'first' | 'last',
      desc: boolean,
    ) {
      return makeUndefinedTable(sortUndefined, desc)
        .getSortedRowModel()
        .rows.map((row) => row.original.firstName)
    }

    it('should sort undefined values last for sortUndefined: 1 ascending, first descending', () => {
      // sortInt = aUndefined ? 1 : -1, then desc inverts it; so 1 does NOT
      // mean "undefined always last": direction flips the placement.
      expect(sortedNames(1, false)).toEqual(['dan', 'bob', 'amy', 'carl'])
      expect(sortedNames(1, true)).toEqual(['amy', 'carl', 'bob', 'dan'])
    })

    it('should sort undefined values first for sortUndefined: -1 ascending, last descending', () => {
      expect(sortedNames(-1, false)).toEqual(['amy', 'carl', 'dan', 'bob'])
      expect(sortedNames(-1, true)).toEqual(['bob', 'dan', 'amy', 'carl'])
    })

    it('should sort undefined values first for sortUndefined: "first" regardless of direction', () => {
      expect(sortedNames('first', false)).toEqual(['amy', 'carl', 'dan', 'bob'])
      expect(sortedNames('first', true)).toEqual(['amy', 'carl', 'bob', 'dan'])
    })

    it('should sort undefined values last for sortUndefined: "last" regardless of direction', () => {
      expect(sortedNames('last', false)).toEqual(['dan', 'bob', 'amy', 'carl'])
      expect(sortedNames('last', true)).toEqual(['bob', 'dan', 'amy', 'carl'])
    })

    it('should let undefined values participate via the sortFn for sortUndefined: false', () => {
      // The sortFn maps undefined to -Infinity, so undefined sorts as the
      // smallest value in both directions.
      expect(sortedNames(false, false)).toEqual(['amy', 'carl', 'dan', 'bob'])
      expect(sortedNames(false, true)).toEqual(['bob', 'dan', 'amy', 'carl'])
    })

    it('should keep the relative order of rows that are both undefined', () => {
      // Both-undefined comparisons hit the continue branch and fall through
      // to the rowA.index - rowB.index tiebreak: amy stays before carl.
      expect(sortedNames(1, false)).toEqual(['dan', 'bob', 'amy', 'carl'])
      expect(sortedNames(1, true)).toEqual(['amy', 'carl', 'bob', 'dan'])
    })
  })

  describe('invertSorting', () => {
    function makeInvertedTable(desc: boolean) {
      const localColumns: Array<ColumnDef<typeof features, Person, any>> = [
        { accessorKey: 'firstName', id: 'firstName' },
        { accessorKey: 'age', id: 'age', invertSorting: true },
      ]

      return constructTable<typeof features, Person>({
        data,
        columns: localColumns,
        features,
        initialState: { sorting: [{ id: 'age', desc }] },
      })
    }

    it('should invert an ascending sort when invertSorting is true', () => {
      const table = makeInvertedTable(false)

      expect(
        table.getSortedRowModel().rows.map((row) => row.original.firstName),
      ).toEqual(['bob', 'alice', 'amy'])
    })

    it('should double-negate back to ascending when invertSorting is combined with desc', () => {
      const table = makeInvertedTable(true)

      expect(
        table.getSortedRowModel().rows.map((row) => row.original.firstName),
      ).toEqual(['amy', 'alice', 'bob'])
    })
  })

  describe('stable sort', () => {
    const tiedData: Array<Person> = [
      { firstName: 'amy', age: 30 },
      { firstName: 'bob', age: 30 },
      { firstName: 'carl', age: 10 },
      { firstName: 'dan', age: 30 },
    ]

    it('should preserve original index order for equal sort keys ascending', () => {
      const table = makeTable([{ id: 'age', desc: false }], tiedData)

      expect(
        table.getSortedRowModel().rows.map((row) => row.original.firstName),
      ).toEqual(['carl', 'amy', 'bob', 'dan'])
    })

    it('should preserve original index order for equal sort keys descending', () => {
      const table = makeTable([{ id: 'age', desc: true }], tiedData)

      // The index tiebreak is always ascending, even for a descending sort.
      expect(
        table.getSortedRowModel().rows.map((row) => row.original.firstName),
      ).toEqual(['amy', 'bob', 'dan', 'carl'])
    })
  })

  describe('maxMultiSortColCount', () => {
    type Triple = { a: number; b: number; c: number; name: string }

    it('should not trim the sorting state applied by the model', () => {
      // maxMultiSortColCount only limits how many sort entries user toggle
      // interactions can add (column_toggleSorting); the sorted row model
      // applies every entry already present in the sorting state. Pinning
      // that all 3 entries affect row order despite maxMultiSortColCount: 2.
      const localColumns: Array<ColumnDef<typeof features, Triple, any>> = [
        { accessorKey: 'a', id: 'a' },
        { accessorKey: 'b', id: 'b' },
        { accessorKey: 'c', id: 'c' },
      ]

      // a and b are constant, so only the 3rd sort entry (c) can change order
      const localData: Array<Triple> = [
        { name: 'x', a: 1, b: 1, c: 1 },
        { name: 'y', a: 1, b: 1, c: 3 },
        { name: 'z', a: 1, b: 1, c: 2 },
      ]

      const table = constructTable<typeof features, Triple>({
        data: localData,
        columns: localColumns,
        features,
        maxMultiSortColCount: 2,
        initialState: {
          sorting: [
            { id: 'a', desc: false },
            { id: 'b', desc: false },
            { id: 'c', desc: true },
          ],
        },
      })

      expect(
        table.getSortedRowModel().rows.map((row) => row.original.name),
      ).toEqual(['y', 'z', 'x'])
    })
  })

  describe('enableSorting: false columns', () => {
    it('should skip disabled columns in the sorting state while other sorted columns still apply', () => {
      const localColumns: Array<ColumnDef<typeof features, Person, any>> = [
        { accessorKey: 'firstName', id: 'firstName', enableSorting: false },
        { accessorKey: 'age', id: 'age' },
      ]

      const table = constructTable<typeof features, Person>({
        data,
        columns: localColumns,
        features,
        initialState: {
          sorting: [
            // firstName desc would put bob first if it were applied
            { id: 'firstName', desc: true },
            { id: 'age', desc: false },
          ],
        },
      })

      expect(
        table.getSortedRowModel().rows.map((row) => row.original.firstName),
      ).toEqual(['amy', 'alice', 'bob'])
    })
  })

  describe('multi-sort', () => {
    it('should sort by 3 columns with mixed asc/desc directions', () => {
      type Triple = { a: number; b: number; c: number; name: string }

      const localColumns: Array<ColumnDef<typeof features, Triple, any>> = [
        { accessorKey: 'a', id: 'a' },
        { accessorKey: 'b', id: 'b' },
        { accessorKey: 'c', id: 'c' },
      ]

      const localData: Array<Triple> = [
        { name: 'p', a: 2, b: 1, c: 1 },
        { name: 'q', a: 1, b: 2, c: 1 },
        { name: 'r', a: 1, b: 2, c: 2 },
        { name: 's', a: 1, b: 1, c: 5 },
        { name: 't', a: 2, b: 3, c: 9 },
      ]

      const table = constructTable<typeof features, Triple>({
        data: localData,
        columns: localColumns,
        features,
        initialState: {
          sorting: [
            { id: 'a', desc: false },
            { id: 'b', desc: true },
            { id: 'c', desc: false },
          ],
        },
      })

      // a asc: [q, r, s] then [p, t]
      // within a=1, b desc: q/r (b=2) before s (b=1)
      // within a=1, b=2, c asc: q (c=1) before r (c=2)
      // within a=2, b desc: t (b=3) before p (b=1)
      expect(
        table.getSortedRowModel().rows.map((row) => row.original.name),
      ).toEqual(['q', 'r', 's', 't', 'p'])
    })
  })

  describe('manualSorting', () => {
    it('should toggle between identity and sorted output when manualSorting changes at runtime', () => {
      const table = constructTable<typeof features, Person>({
        data,
        columns,
        features,
        manualSorting: true,
        initialState: { sorting: [{ id: 'age', desc: false }] },
      })

      // Manual sorting: the sorted row model is the pre-sorted row model
      expect(table.getSortedRowModel()).toBe(table.getPreSortedRowModel())

      table.setOptions((prev) => ({ ...prev, manualSorting: false }))

      expect(table.getSortedRowModel()).not.toBe(table.getPreSortedRowModel())
      expect(
        table.getSortedRowModel().rows.map((row) => row.original.firstName),
      ).toEqual(['amy', 'alice', 'bob'])

      table.setOptions((prev) => ({ ...prev, manualSorting: true }))

      expect(table.getSortedRowModel()).toBe(table.getPreSortedRowModel())
    })
  })

  describe('float64 DataView radix fast path and bailouts (>=256 rows)', () => {
    const sortFeatures = testFeatures({
      rowSortingFeature,
      sortedRowModel: createSortedRowModel(),
      sortFns,
    })

    function assertParity<TRow extends Record<string, unknown>>(
      rows: Array<TRow>,
      sortFnName: keyof typeof sortFns,
      sortUndefined?: false | -1 | 1 | 'first' | 'last',
    ) {
      const refFn = sortFns[sortFnName]
      for (const desc of [false, true]) {
        const fastTable = constructTable<typeof sortFeatures, TRow>({
          features: sortFeatures,
          data: rows,
          columns: [
            {
              accessorKey: 'v',
              id: 'v',
              sortFn: sortFnName,
              sortUndefined,
            },
          ],
          initialState: { sorting: [{ id: 'v', desc }] },
        })
        const slowTable = constructTable<typeof sortFeatures, TRow>({
          features: sortFeatures,
          data: rows,
          columns: [
            {
              accessorKey: 'v',
              id: 'v',
              // Wrapped fn bypasses tryFastFlatSort to act as exact reference oracle
              sortFn: (a, b, id) => refFn(a, b, id),
              sortUndefined,
            },
          ],
          initialState: { sorting: [{ id: 'v', desc }] },
        })
        expect(fastTable.getSortedRowModel().rows.map((r) => r.index)).toEqual(
          slowTable.getSortedRowModel().rows.map((r) => r.index),
        )
      }
    }

    it('matches compareBasic across IEEE-754 specials, -0/+0 ties, subnormals, null/undefined, and all sortUndefined modes', () => {
      const specials: Array<number | null | undefined> = [
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        Number.MAX_VALUE,
        -Number.MAX_VALUE,
        Number.MAX_SAFE_INTEGER,
        -Number.MAX_SAFE_INTEGER,
        2 ** 32,
        -(2 ** 32),
        Number.MIN_VALUE,
        -Number.MIN_VALUE,
        -0,
        +0,
        0.001,
        -0.001,
        42,
        -42,
        null,
        undefined,
      ]
      const rows = Array.from({ length: 320 }, (_, i) => ({
        v: specials[(i * 7) % specials.length],
      }))
      for (const su of [false, -1, 1, 'first', 'last'] as const) {
        assertParity(rows, 'basic', su)
      }
    })

    it('restarts cleanly when leading int32 or null/undefined rows are followed by float64 values', () => {
      const intLead = Array.from({ length: 300 }, (_, i) => ({
        v: i < 20 ? 100 - i : ((i * 37) % 200) / 3.5 - 25.25,
      }))
      assertParity(intLead, 'basic')

      const nullLead = Array.from({ length: 300 }, (_, i) => ({
        v:
          i === 0
            ? null
            : i === 1
              ? undefined
              : (i % 2 ? 1 : -1) * (i + 0.125),
      }))
      for (const su of [false, -1, 1, 'first', 'last'] as const) {
        assertParity(nullLead, 'basic', su)
      }
    })

    it('bails out safely on NaN, bigint, boolean, Date-under-basic, invalid Date, and stateful getter during int->float restart', () => {
      const nanMid = Array.from({ length: 280 }, (_, i) => ({
        v: i === 200 ? Number.NaN : (280 - i) * 0.5,
      }))
      assertParity(nanMid, 'basic')

      const bigints = Array.from({ length: 280 }, (_, i) => ({
        v: BigInt(280 - i) * 1000000000000n,
      }))
      assertParity(bigints, 'basic')

      const bools = Array.from({ length: 280 }, (_, i) => ({
        v: i % 3 === 0,
      }))
      assertParity(bools, 'basic')

      const datesAsBasic = Array.from({ length: 280 }, (_, i) => ({
        v: new Date(1_700_000_000_000 + ((i * 97) % 280) * 1000),
      }))
      assertParity(datesAsBasic, 'basic')

      const invalidDates = Array.from({ length: 280 }, (_, i) => ({
        v:
          i === 150
            ? new Date(Number.NaN)
            : new Date(1_700_000_000_000 - i * 1000),
      }))
      assertParity(invalidDates, 'datetime')

      // Stateful getter: int->float64 upgrade must re-encode keys[0..i-1] in place
      // without re-reading rows, matching len < 256 single-read semantics.
      let r0Reads = 0
      let r1Reads = 0
      const rows: Array<{ v: unknown }> = Array.from({ length: 260 }, (_, i) =>
        i === 0
          ? {
              get v() {
                r0Reads++
                return r0Reads === 1 ? 9999 : 0
              },
            }
          : i === 1
            ? {
                get v() {
                  r1Reads++
                  return r1Reads === 1 ? 8888 : 1
                },
              }
            : { v: i === 2 ? null : i === 5 ? 1.5 : i },
      )
      const t = constructTable<typeof sortFeatures, { v: unknown }>({
        features: sortFeatures,
        data: rows,
        columns: [{ accessorKey: 'v', id: 'v', sortFn: 'basic' }],
        initialState: { sorting: [{ id: 'v', desc: false }] },
      })
      const sorted = t.getSortedRowModel().rows
      expect(sorted).toHaveLength(260)
      expect(r0Reads).toBe(1)
      expect(r1Reads).toBe(1)
      expect(sorted[sorted.length - 1]!.index).toBe(0)
      expect(sorted[sorted.length - 2]!.index).toBe(1)

      // Custom row0.getValue overriding a throwing getter on row0.original must not crash at len >= 256
      const guardedData: Array<{ v: number }> = Array.from(
        { length: 256 },
        (_, i) =>
          i === 0
            ? {
                get v(): number {
                  throw new Error('orig0 getter should not be read')
                },
              }
            : { v: i },
      )
      const tGuarded = constructTable<typeof sortFeatures, { v: number }>({
        features: sortFeatures,
        data: guardedData,
        columns: [{ accessorKey: 'v', id: 'v', sortFn: 'basic' }],
        initialState: { sorting: [{ id: 'v', desc: false }] },
      })
      tGuarded.getCoreRowModel().rows[0]!.getValue = () => 50.5 as never
      expect(
        tGuarded
          .getSortedRowModel()
          .rows.findIndex((r) => r.index === 0),
      ).toBe(50)
    })

    it('preserves dict fast path parity for CJK text, ISO dates, alphanumeric ties, and basic strings', () => {
      const cjk = ['活跃', '待审', '归档', '积压', '复核', '阻塞']
      assertParity(
        Array.from({ length: 300 }, (_, i) => ({
          v: cjk[(i * 5) % cjk.length],
        })),
        'text',
      )
      assertParity(
        Array.from({ length: 300 }, (_, i) => ({
          v: `2024-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`,
        })),
        'alphanumeric',
      )
      const ties = ['a01', 'a1', 'a001', 'a2', 'a10', 'A1']
      assertParity(
        Array.from({ length: 300 }, (_, i) => ({ v: ties[i % ties.length] })),
        'alphanumeric',
      )
      assertParity(
        Array.from({ length: 300 }, (_, i) => ({ v: ties[i % ties.length] })),
        'basic',
      )
    })
  })
})
