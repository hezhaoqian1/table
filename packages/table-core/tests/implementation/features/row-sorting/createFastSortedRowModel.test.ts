import { describe, expect, it } from 'vitest'
import {
  constructTable,
  createSortedRowModel,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_alphanumericCaseSensitive,
  sortFn_basic,
  sortFn_text,
  sortFn_textCaseSensitive,
  sortFns,
} from '../../../../src'
import { createFastSortedRowModel } from '../../../../src/fast-sort'
import { testFeatures } from '../../../fixtures/features'
import type { ColumnDef } from '../../../../src'

type FastRow = {
  id: number
  s: string
  g: string
  n: number
  subRows?: Array<FastRow>
}

const fastFeatures = testFeatures({
  rowSortingFeature,
  sortedRowModel: createFastSortedRowModel(),
  sortFns,
})

const stdFeatures = testFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns,
})

const builtInStringSortFns = [
  ['alphanumeric', sortFn_alphanumeric],
  ['alphanumericCaseSensitive', sortFn_alphanumericCaseSensitive],
  ['text', sortFn_text],
  ['textCaseSensitive', sortFn_textCaseSensitive],
  ['basic', sortFn_basic],
] as const

function expectSameOrder(
  rows: Array<FastRow>,
  columns: Array<ColumnDef<typeof fastFeatures, FastRow, any>>,
  sorting: Array<{ id: string; desc: boolean }>,
) {
  const fastTable = constructTable({
    data: rows,
    columns,
    features: fastFeatures,
    initialState: { sorting },
    getSubRows: (r) => r.subRows,
  })
  const stdTable = constructTable({
    data: rows,
    columns,
    features: stdFeatures,
    initialState: { sorting },
    getSubRows: (r) => r.subRows,
  })
  const fastIds = fastTable.getSortedRowModel().rows.map((r) => r.id)
  const stdIds = stdTable.getSortedRowModel().rows.map((r) => r.id)
  expect(fastIds).toEqual(stdIds)
}

describe('createFastSortedRowModel (@tanstack/table-core/fast-sort)', () => {
  it('matches createSortedRowModel across all 5 string sortFns on >2048 unique ASCII strings with numeric edges', () => {
    const edgeVals = [
      '',
      '\x00',
      '\x00a',
      'a\x00',
      'a',
      'aa',
      'a0',
      'a00',
      'a01',
      'a1',
      'a2',
      'a10',
      '1',
      '1\x00',
      '1a',
      '000000000000000000005a',
      '5b',
      'a254',
      'a255',
      'a256',
      'a65535',
      'a65536',
      'a16777214z',
      'a16777215a',
      'a16777215b',
      'a16777216a',
      'a' + '1'.repeat(310),
      'a' + '2'.repeat(310),
      'abcdefg',
      'abcdefg1',
      'abcdefg99',
      'abcdefga',
    ]
    const rows: Array<FastRow> = Array.from({ length: 2400 }, (_, i) => ({
      id: i,
      s:
        i < edgeVals.length
          ? edgeVals[i]!
          : `${i & 1 ? 'User_' : 'user_'}${(i * 73) % 2350}_${i % 19}`,
      g: ['Alpha', 'alpha', 'Beta', '01', '1'][i % 5]!,
      n: ((i * 97) % 500) / 10,
    }))

    for (const [, sortFn] of builtInStringSortFns) {
      for (const desc of [false, true]) {
        expectSameOrder(
          rows,
          [{ id: 's', accessorKey: 's', sortFn }],
          [{ id: 's', desc }],
        )
      }
      expectSameOrder(
        rows,
        [{ id: 's', accessorKey: 's', sortFn, invertSorting: true }],
        [{ id: 's', desc: false }],
      )
    }
  })

  it('preserves exact Unicode, accent, Greek sigma, CJK, and surrogate order in both prefix bailout and tail tie-break', () => {
    const unicodeTails = [
      'Åsa',
      'åsa',
      'Élodie',
      'élodie',
      'Öl',
      'öl',
      'ß',
      'ss',
      'İ',
      'i\u0307',
      'i',
      'I',
      'Kelvin',
      'kelvin',
      'ſ',
      's',
      'Σ',
      'σ',
      'ς',
      'ΑΣ',
      'ΑΣa',
      'ΑΣ ',
      'ΟΔΟΣ',
      'οδος',
      '张伟',
      '张伟2',
      '张伟10',
      '李明',
      '王五',
      '\uD801\uDC00',
      '\uD801\uDC28',
      '\uD83D\uDE00',
      '\uD83D\uDE01',
      '０',
      '１',
      '２',
    ]

    // Case A: non-ASCII tail past byte 8 after shared ASCII prefix (stays inside radix + tie-breaks)
    const tailRows: Array<FastRow> = Array.from({ length: 2400 }, (_, i) => ({
      id: i,
      s: `User_${String((i * 29) % 650).padStart(4, '0')}_abcdefgh_${unicodeTails[i % unicodeTails.length]}_${i}`,
      g: ['A', 'a', '张'][i % 3]!,
      n: i % 100,
    }))

    // Case B: non-ASCII inside prefix bytes 0..7 after dict overflow (triggers clean bailout)
    const bailoutRows: Array<FastRow> = Array.from(
      { length: 2400 },
      (_, i) => ({
        id: i,
        s:
          i >= 2200 && i < 2200 + unicodeTails.length
            ? `User_${unicodeTails[i - 2200]}_${i}`
            : `User_${(i * 41) % 2390}_${i}`,
        g: 'A',
        n: i,
      }),
    )

    for (const rows of [tailRows, bailoutRows]) {
      for (const [, sortFn] of builtInStringSortFns) {
        for (const desc of [false, true]) {
          expectSameOrder(
            rows,
            [{ id: 's', accessorKey: 's', sortFn }],
            [{ id: 's', desc }],
          )
        }
      }
    }
  })

  it('preserves multi-column stability across 2-element and large prefix tie buckets', () => {
    const rows: Array<FastRow> = Array.from({ length: 2500 }, (_, i) => ({
      id: i,
      // Mix of 2-element tie buckets and shared clamped large numeric buckets
      s:
        i < 1200
          ? `P_${String(i >> 1).padStart(4, '0')}_abcdefgh_${i & 1 ? 'b' : 'a'}`
          : `P_99999999_${['Å', 'a', 'A', '张伟', '10', '2'][i % 6]}_${i % 100}`,
      g: ['Active', 'Pending', 'Closed', 'Archived'][i % 4]!,
      n: ((i * 53) % 200) / 4,
    }))

    const cols: Array<ColumnDef<typeof fastFeatures, FastRow, any>> = [
      { id: 'g', accessorKey: 'g', sortFn: sortFn_alphanumeric },
      { id: 's', accessorKey: 's', sortFn: sortFn_alphanumeric },
      { id: 'n', accessorKey: 'n', sortFn: sortFn_basic },
    ]

    expectSameOrder(rows, cols, [
      { id: 'g', desc: false },
      { id: 's', desc: true },
    ])
    expectSameOrder(rows, cols, [
      { id: 's', desc: false },
      { id: 'n', desc: true },
    ])
  })

  it('reads each row property at most once when overflowing from dict into ASCII prefix radix', () => {
    const readCounts = new Int32Array(2300)
    const rows: Array<FastRow> = Array.from({ length: 2300 }, (_, i) => {
      const row: FastRow = { id: i, s: '', g: 'g', n: i }
      Object.defineProperty(row, 's', {
        enumerable: true,
        get() {
          readCounts[i] = readCounts[i]! + 1
          return `Item_${(i * 17) % 2300}_r${readCounts[i]}`
        },
      })
      return row
    })

    const table = constructTable({
      data: rows,
      columns: [{ id: 's', accessorKey: 's', sortFn: sortFn_alphanumeric }],
      features: fastFeatures,
      initialState: { sorting: [{ id: 's', desc: false }] },
    })
    const sorted = table.getSortedRowModel().rows
    expect(sorted).toHaveLength(2300)
    expect(Math.max(...readCounts)).toBe(1)
  })

  it('falls back cleanly on sub-rows and custom sortFns', () => {
    const rows: Array<FastRow> = Array.from({ length: 300 }, (_, i) => ({
      id: i,
      s: `Parent_${300 - i}`,
      g: 'g',
      n: i,
      subRows:
        i === 10
          ? [
              { id: 1001, s: 'Child_10', g: 'g', n: 2 },
              { id: 1002, s: 'Child_2', g: 'g', n: 1 },
            ]
          : undefined,
    }))

    expectSameOrder(
      rows,
      [{ id: 's', accessorKey: 's', sortFn: sortFn_alphanumeric }],
      [{ id: 's', desc: false }],
    )
    expectSameOrder(
      rows,
      [
        {
          id: 's',
          accessorKey: 's',
          sortFn: (a, b, id) =>
            String(a.getValue(id)).length - String(b.getValue(id)).length,
        },
      ],
      [{ id: 's', desc: true }],
    )
  })

  it('handles shared digit-spanning prefixes (ISO timestamps), partial digit snap-back, repeated tie runs, and null-leading dates', () => {
    // 1) Single-day ISO timestamps (>2048 unique): lcp skips "2024-01-15T" cleanly
    const isoRows: Array<FastRow> = Array.from({ length: 2400 }, (_, i) => {
      const sec = (i * 37) % 86400
      const hh = String(Math.floor(sec / 3600)).padStart(2, '0')
      const mm = String(Math.floor((sec % 3600) / 60)).padStart(2, '0')
      const ss = String(sec % 60).padStart(2, '0')
      const ms = String((i * 19) % 1000).padStart(3, '0')
      return {
        id: i,
        s: `2024-01-15T${hh}:${mm}:${ss}.${ms}Z`,
        g: 'g',
        n: i,
      }
    })
    for (const desc of [false, true]) {
      expectSameOrder(
        isoRows,
        [{ id: 's', accessorKey: 's', sortFn: sortFn_alphanumeric }],
        [{ id: 's', desc }],
      )
    }

    // 2) Partial leading digit snap-back: "2024-01-1" vs "2024-01-15", "0001a" vs "0001b"
    const snapRows: Array<FastRow> = Array.from({ length: 2400 }, (_, i) => ({
      id: i,
      s:
        i === 0
          ? '2024-01-1'
          : i === 1
            ? '2024-01-15'
            : i === 2
              ? '2024-01-100'
              : `2024-01-1${(i * 13) % 2390}`,
      g: 'g',
      n: i,
    }))
    expectSameOrder(
      snapRows,
      [{ id: 's', accessorKey: 's', sortFn: sortFn_alphanumeric }],
      [{ id: 's', desc: false }],
    )

    // 3) High-cardinality repeated equal-run buckets (exercises refineStringTieRuns !diff short-circuit)
    const repeatRows: Array<FastRow> = Array.from({ length: 4800 }, (_, i) => ({
      id: i,
      s: `user_${String(i % 2400).padStart(4, '0')}_abcdefgh_same@acme.dev`,
      g: 'g',
      n: i % 10,
    }))
    expectSameOrder(
      repeatRows,
      [
        { id: 's', accessorKey: 's', sortFn: sortFn_alphanumeric },
        { id: 'n', accessorKey: 'n', sortFn: sortFn_basic },
      ],
      [
        { id: 's', desc: false },
        { id: 'n', desc: true },
      ],
    )

    // 4) Null-leading datetime column O(1) bailout parity
    type DateRow = { id: number; dt: Date | null | undefined }
    const dateRows: Array<DateRow> = Array.from({ length: 300 }, (_, i) => ({
      id: i,
      dt:
        i === 0
          ? null
          : i === 5
            ? undefined
            : new Date(1_700_000_000_000 + ((i * 997) % 100_000)),
    }))
    const fastDateTable = constructTable({
      data: dateRows,
      columns: [
        {
          id: 'dt',
          accessorKey: 'dt',
          sortFn: 'datetime',
          sortUndefined: 'last',
        },
      ],
      features: fastFeatures,
      initialState: { sorting: [{ id: 'dt', desc: false }] },
    })
    const stdDateTable = constructTable({
      data: dateRows,
      columns: [
        {
          id: 'dt',
          accessorKey: 'dt',
          sortFn: 'datetime',
          sortUndefined: 'last',
        },
      ],
      features: stdFeatures,
      initialState: { sorting: [{ id: 'dt', desc: false }] },
    })
    expect(fastDateTable.getSortedRowModel().rows.map((r) => r.id)).toEqual(
      stdDateTable.getSortedRowModel().rows.map((r) => r.id),
    )
  })

  it('guards row0.getValue overrides and avoids double reads during int32-to-float64 upgrade', () => {
    const guardedData: Array<{ n: number }> = Array.from(
      { length: 256 },
      (_, i) =>
        i === 0
          ? {
              get n(): number {
                throw new Error('orig0 getter should not be read')
              },
            }
          : { n: i },
    )
    const guardedTable = constructTable({
      data: guardedData,
      columns: [{ id: 'n', accessorKey: 'n', sortFn: 'basic' }],
      features: fastFeatures,
      initialState: { sorting: [{ id: 'n', desc: false }] },
    })
    guardedTable.getCoreRowModel().rows[0]!.getValue = () => 50.5 as never
    expect(
      guardedTable.getSortedRowModel().rows.findIndex((r) => r.index === 0),
    ).toBe(50)

    let r0Reads = 0
    let r1Reads = 0
    const floatData: Array<{ n: number | null }> = Array.from(
      { length: 256 },
      (_, i) =>
        i === 0
          ? {
              get n() {
                r0Reads++
                return r0Reads === 1 ? 9999 : 0
              },
            }
          : i === 1
            ? {
                get n() {
                  r1Reads++
                  return r1Reads === 1 ? 8888 : 1
                },
              }
            : { n: i === 2 ? null : i === 255 ? 50.5 : i },
    )
    const floatTable = constructTable({
      data: floatData,
      columns: [{ id: 'n', accessorKey: 'n', sortFn: 'basic' }],
      features: fastFeatures,
      initialState: { sorting: [{ id: 'n', desc: false }] },
    })
    const ids = floatTable.getSortedRowModel().rows.map((r) => r.index)
    expect(r0Reads).toBe(1)
    expect(r1Reads).toBe(1)
    expect(ids.indexOf(0)).toBe(255)
    expect(ids.indexOf(1)).toBe(254)
  })
})
