import { describe, expect, it } from 'vitest'
import {
  aggregationFns,
  columnFilteringFeature,
  columnGroupingFeature,
  constructAggregationFn,
  constructSortFn,
  constructTable,
  createCoreRowModel,
  createFilteredRowModel,
  createGroupedRowModel,
  createSortedRowModel,
  filterFns,
  reSplitAlphaNumeric,
  rowAggregationFeature,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_alphanumericCaseSensitive,
  sortFn_basic,
  sortFn_datetime,
  sortFn_text,
  sortFn_textCaseSensitive,
  sortFns,
} from '../../src'
import { testFeatures } from '../fixtures/features'
import type {
  BuiltInSortFn,
  ColumnDef,
  Row,
  RowData,
  RowModel,
  SortFn,
  SortingState,
  Table,
  TableFeatures,
} from '../../src'

// ---------------------------------------------------------------------------
// Deterministic Mulberry32 PRNG
// ---------------------------------------------------------------------------

type Rng = () => number

function createRng(seed: number): Rng {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function pick<T>(rng: Rng, items: ReadonlyArray<T>): T {
  return items[Math.floor(rng() * items.length)]!
}

function randInt(rng: Rng, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1))
}

// ---------------------------------------------------------------------------
// Independent Brute-Force Reference Comparators (Pre-PR-4 Verbatim Semantics)
// ---------------------------------------------------------------------------

function refToString(value: unknown): string {
  if (typeof value === 'number') {
    if (Number.isNaN(value) || value === Infinity || value === -Infinity) {
      return ''
    }
    return String(value)
  }
  if (typeof value === 'string') {
    return value
  }
  return ''
}

function makeValueRow(value: unknown): Row<SortFeatures, { v: unknown }> {
  return {
    getValue: () => value,
  } as unknown as Row<SortFeatures, { v: unknown }>
}

function refCompareText(a: string, b: string): number {
  return a === b ? 0 : a > b ? 1 : -1
}

function refCompareBasic(a: unknown, b: unknown): number {
  if (a === b) return 0
  const aNaN = Number.isNaN(a)
  const bNaN = Number.isNaN(b)
  if (aNaN || bNaN) {
    return aNaN && bNaN ? 0 : aNaN ? 1 : -1
  }
  if (a == null || b == null) {
    return a == null && b == null ? 0 : a == null ? -1 : 1
  }
  if (typeof a === 'number' && typeof b === 'number') {
    return a > b ? 1 : -1
  }
  if (typeof a === 'string' && typeof b === 'string') {
    return a > b ? 1 : -1
  }
  return sortFn_basic(makeValueRow(a), makeValueRow(b), 'col')
}

function refCompareDatetime(a: unknown, b: unknown): number {
  if (typeof a === 'symbol' || typeof b === 'symbol') {
    return sortFn_datetime(makeValueRow(a), makeValueRow(b), 'col')
  }
  const va = a instanceof Date ? a.getTime() : (a as number)
  const vb = b instanceof Date ? b.getTime() : (b as number)
  return va > vb ? 1 : va < vb ? -1 : 0
}

/**
 * Verbatim naive regex-split alphanumeric reference comparator.
 * Preserves exact integer return values (sign AND remaining chunk-count diff).
 */
function refCompareAlphanumericStrings(aStr: string, bStr: string): number {
  const a = aStr.split(reSplitAlphaNumeric).filter(Boolean)
  const b = bStr.split(reSplitAlphaNumeric).filter(Boolean)
  let ai = 0
  let bi = 0
  const aLen = a.length
  const bLen = b.length

  while (ai < aLen && bi < bLen) {
    const aa = a[ai++]!
    const bb = b[bi++]!
    const an = parseInt(aa, 10)
    const bn = parseInt(bb, 10)
    const aIsNaN = Number.isNaN(an)
    const bIsNaN = Number.isNaN(bn)

    if (aIsNaN && bIsNaN) {
      if (aa > bb) return 1
      if (bb > aa) return -1
      continue
    }

    if (aIsNaN !== bIsNaN) {
      return aIsNaN ? -1 : 1
    }

    if (an > bn) return 1
    if (bn > an) return -1
  }

  return aLen - ai - (bLen - bi)
}

function refBuiltInCompare(
  strategy: BuiltInSortFn,
  rawA: unknown,
  rawB: unknown,
): number {
  switch (strategy) {
    case 'alphanumeric':
      return refCompareAlphanumericStrings(
        refToString(rawA).toLowerCase(),
        refToString(rawB).toLowerCase(),
      )
    case 'alphanumericCaseSensitive':
      return refCompareAlphanumericStrings(refToString(rawA), refToString(rawB))
    case 'text':
      return refCompareText(
        refToString(rawA).toLowerCase(),
        refToString(rawB).toLowerCase(),
      )
    case 'textCaseSensitive':
      return refCompareText(refToString(rawA), refToString(rawB))
    case 'datetime':
      return refCompareDatetime(rawA, rawB)
    case 'basic':
      return refCompareBasic(rawA, rawB)
  }
}

interface RefSortColumnSpec<TRow> {
  id: string
  strategy: BuiltInSortFn
  getValue: (row: TRow) => unknown
  sortUndefined: false | -1 | 1 | 'first' | 'last'
  invertSorting: boolean
}

function refSortRowRecords<TRow extends { id: string }>(
  items: ReadonlyArray<{ row: TRow; index: number }>,
  sorting: SortingState,
  specsById: Record<string, RefSortColumnSpec<TRow>>,
): Array<string> {
  const copy = items.slice()
  copy.sort((entryA, entryB) => {
    for (const sortEntry of sorting) {
      const spec = specsById[sortEntry.id]
      if (!spec) continue

      const sortUndefined = spec.sortUndefined
      let sortInt = 0

      if (sortUndefined) {
        const aVal = spec.getValue(entryA.row)
        const bVal = spec.getValue(entryB.row)
        const aUndef = aVal === undefined
        const bUndef = bVal === undefined

        if (aUndef && bUndef) {
          continue
        }
        if (aUndef || bUndef) {
          if (sortUndefined === 'first') return aUndef ? -1 : 1
          if (sortUndefined === 'last') return aUndef ? 1 : -1
          sortInt = aUndef ? sortUndefined : -sortUndefined
        }
      }

      if (sortInt === 0) {
        sortInt = refBuiltInCompare(
          spec.strategy,
          spec.getValue(entryA.row),
          spec.getValue(entryB.row),
        )
      }

      if (sortInt !== 0) {
        if (sortEntry.desc) sortInt *= -1
        if (spec.invertSorting) sortInt *= -1
        return sortInt
      }
    }

    return entryA.index - entryB.index
  })

  return copy.map((entry) => entry.row.id)
}

// ---------------------------------------------------------------------------
// Feature Bundles & Shared Row Shapes
// ---------------------------------------------------------------------------

const sortFeatures = testFeatures({
  rowSortingFeature,
  coreRowModel: createCoreRowModel(),
  sortedRowModel: createSortedRowModel(),
  sortFns,
})

type SortFeatures = typeof sortFeatures

const groupedSortFeatures = testFeatures({
  columnGroupingFeature,
  rowAggregationFeature,
  rowSortingFeature,
  coreRowModel: createCoreRowModel(),
  groupedRowModel: createGroupedRowModel(),
  sortedRowModel: createSortedRowModel(),
  sortFns,
  aggregationFns,
})

interface CorpusRow {
  id: string
  alpha: unknown
  text: unknown
  num: unknown
  date: unknown
  bucket: string
  tieBreaker: number
  subRows?: Array<CorpusRow>
}

// ---------------------------------------------------------------------------
// 1. All 6 Built-in sortFns Equivalence Across Edge Cases & Multi-Column Sorts
// ---------------------------------------------------------------------------

describe('PR-4 sorting equivalence: all 6 built-in sortFns vs brute-force reference', () => {
  const alphaValues: ReadonlyArray<unknown> = [
    '',
    'a',
    'A',
    'a1',
    'a01',
    'a1a',
    'a2',
    'a10',
    'A2',
    'A10',
    'item007',
    'item7',
    'item2',
    'item10',
    '1',
    '2',
    '10',
    '1a',
    '90071992547409920',
    '90071992547409921',
    '99999999999999999999',
    '100000000000000000000',
    0,
    -0,
    2,
    10,
    NaN,
    Infinity,
    -Infinity,
    null,
    undefined,
  ]

  const numericValues: ReadonlyArray<unknown> = [
    -Infinity,
    -100,
    -5.5,
    0,
    2,
    10,
    42.5,
    1000,
    Infinity,
    undefined,
  ]

  const dateValues: ReadonlyArray<unknown> = [
    new Date(Date.UTC(2019, 0, 1)),
    new Date(Date.UTC(2020, 5, 15)),
    new Date(0),
    new Date(Date.UTC(2024, 11, 31)),
    new Date(Date.UTC(2020, 5, 15)),
    undefined,
  ]

  function buildCorpus(seed: number): Array<CorpusRow> {
    const rng = createRng(seed)
    const buckets = ['B1', 'B2', 'B10', 'b2'] as const
    return alphaValues.map((alphaVal, idx) => ({
      id: `row-${idx}`,
      alpha: alphaVal,
      text: alphaVal,
      num: numericValues[idx % numericValues.length],
      date: dateValues[idx % dateValues.length],
      bucket: pick(rng, buckets),
      tieBreaker: (idx * 13) % 7,
    }))
  }

  const strategies: ReadonlyArray<{
    strategy: BuiltInSortFn
    field: keyof Pick<CorpusRow, 'alpha' | 'text' | 'num' | 'date'>
  }> = [
    { strategy: 'alphanumeric', field: 'alpha' },
    { strategy: 'alphanumericCaseSensitive', field: 'alpha' },
    { strategy: 'text', field: 'text' },
    { strategy: 'textCaseSensitive', field: 'text' },
    { strategy: 'basic', field: 'num' },
    { strategy: 'datetime', field: 'date' },
  ]

  it.each(strategies)(
    'matches brute-force reference for built-in $strategy (asc & desc)',
    ({ strategy, field }) => {
      const data = buildCorpus(101)
      const columns: Array<ColumnDef<SortFeatures, CorpusRow, unknown>> = [
        {
          id: 'target',
          accessorFn: (row) => row[field],
          sortFn: strategy,
          sortUndefined: 1,
        },
      ]

      const specsById: Record<string, RefSortColumnSpec<CorpusRow>> = {
        target: {
          id: 'target',
          strategy,
          getValue: (row) => row[field],
          sortUndefined: 1,
          invertSorting: false,
        },
      }

      const indexedData = data.map((row, index) => ({ row, index }))

      for (const desc of [false, true]) {
        const sorting: SortingState = [{ id: 'target', desc }]
        const table = constructTable({
          features: sortFeatures,
          data,
          columns,
          getRowId: (r) => r.id,
          initialState: { sorting },
        })

        const actualIds = table.getSortedRowModel().rows.map((r) => r.id)
        const expectedIds = refSortRowRecords(indexedData, sorting, specsById)
        expect(actualIds).toEqual(expectedIds)
      }
    },
  )

  it('matches brute-force reference for 3-column mixed-strategy sorting (alphanumeric + basic + datetime)', () => {
    const data = buildCorpus(202)
    const columns: Array<ColumnDef<SortFeatures, CorpusRow, unknown>> = [
      { id: 'bucket', accessorKey: 'bucket', sortFn: 'alphanumeric' },
      { id: 'num', accessorKey: 'num', sortFn: 'basic', sortUndefined: 'last' },
      {
        id: 'date',
        accessorKey: 'date',
        sortFn: 'datetime',
        sortUndefined: 'first',
      },
      {
        id: 'alpha',
        accessorKey: 'alpha',
        sortFn: 'alphanumericCaseSensitive',
        sortUndefined: 1,
      },
    ]

    const specsById: Record<string, RefSortColumnSpec<CorpusRow>> = {
      bucket: {
        id: 'bucket',
        strategy: 'alphanumeric',
        getValue: (r) => r.bucket,
        sortUndefined: 1,
        invertSorting: false,
      },
      num: {
        id: 'num',
        strategy: 'basic',
        getValue: (r) => r.num,
        sortUndefined: 'last',
        invertSorting: false,
      },
      date: {
        id: 'date',
        strategy: 'datetime',
        getValue: (r) => r.date,
        sortUndefined: 'first',
        invertSorting: false,
      },
      alpha: {
        id: 'alpha',
        strategy: 'alphanumericCaseSensitive',
        getValue: (r) => r.alpha,
        sortUndefined: 1,
        invertSorting: false,
      },
    }

    const sorting: SortingState = [
      { id: 'bucket', desc: false },
      { id: 'num', desc: true },
      { id: 'date', desc: false },
    ]

    const table = constructTable({
      features: sortFeatures,
      data,
      columns,
      getRowId: (r) => r.id,
      initialState: { sorting },
    })

    const indexedData = data.map((row, index) => ({ row, index }))
    expect(table.getSortedRowModel().rows.map((r) => r.id)).toEqual(
      refSortRowRecords(indexedData, sorting, specsById),
    )

    // Re-sort toggling directions on warmed table
    const nextSorting: SortingState = [
      { id: 'bucket', desc: true },
      { id: 'alpha', desc: false },
      { id: 'num', desc: false },
    ]
    table.setSorting(nextSorting)
    expect(table.getSortedRowModel().rows.map((r) => r.id)).toEqual(
      refSortRowRecords(indexedData, nextSorting, specsById),
    )
  })

  it('sorts NaN, null, and undefined in exact deterministic order for sortFn_basic and sortFn_datetime', () => {
    const data: Array<CorpusRow> = [
      {
        id: 'valid',
        alpha: 'a10',
        text: 'a10',
        num: 10,
        date: new Date(Date.UTC(2024, 0, 1)),
        bucket: 'B1',
        tieBreaker: 0,
      },
      {
        id: 'nan',
        alpha: NaN,
        text: NaN,
        num: NaN,
        date: new Date(NaN),
        bucket: 'B1',
        tieBreaker: 1,
      },
      {
        id: 'low',
        alpha: 'a5',
        text: 'a5',
        num: 5,
        date: new Date(Date.UTC(2020, 0, 1)),
        bucket: 'B1',
        tieBreaker: 2,
      },
      {
        id: 'null',
        alpha: null,
        text: null,
        num: null,
        date: null,
        bucket: 'B1',
        tieBreaker: 3,
      },
      {
        id: 'undef',
        alpha: undefined,
        text: undefined,
        num: undefined,
        date: undefined,
        bucket: 'B1',
        tieBreaker: 4,
      },
    ]

    const columns: Array<ColumnDef<SortFeatures, CorpusRow, unknown>> = [
      { id: 'num', accessorKey: 'num', sortFn: 'basic' },
      { id: 'date', accessorKey: 'date', sortFn: 'datetime' },
    ]

    const specsById: Record<string, RefSortColumnSpec<CorpusRow>> = {
      num: {
        id: 'num',
        strategy: 'basic',
        getValue: (r) => r.num,
        sortUndefined: 1,
        invertSorting: false,
      },
      date: {
        id: 'date',
        strategy: 'datetime',
        getValue: (r) => r.date,
        sortUndefined: 1,
        invertSorting: false,
      },
    }
    const indexedData = data.map((row, index) => ({ row, index }))

    const table = constructTable({
      features: sortFeatures,
      data,
      columns,
      getRowId: (r) => r.id,
      initialState: { sorting: [{ id: 'num', desc: false }] },
    })

    // basic asc (default sortUndefined: 1)
    const numAsc = table.getSortedRowModel().rows.map((r) => r.id)
    expect(numAsc).toEqual(
      refSortRowRecords(indexedData, [{ id: 'num', desc: false }], specsById),
    )
    expect(numAsc[numAsc.length - 1]).toBe('undef')
    expect(numAsc.indexOf('low')).toBeLessThan(numAsc.indexOf('valid'))
    expect(numAsc.indexOf('valid')).toBeLessThan(numAsc.indexOf('nan'))

    // basic desc (default sortUndefined: 1)
    table.setSorting([{ id: 'num', desc: true }])
    const numDesc = table.getSortedRowModel().rows.map((r) => r.id)
    expect(numDesc).toEqual(
      refSortRowRecords(indexedData, [{ id: 'num', desc: true }], specsById),
    )
    expect(numDesc[0]).toBe('undef')
    expect(numDesc.indexOf('nan')).toBeLessThan(numDesc.indexOf('valid'))
    expect(numDesc.indexOf('valid')).toBeLessThan(numDesc.indexOf('low'))

    // datetime asc & desc (default sortUndefined: 1)
    table.setSorting([{ id: 'date', desc: false }])
    const dateAsc = table.getSortedRowModel().rows.map((r) => r.id)
    expect(dateAsc).toEqual(
      refSortRowRecords(indexedData, [{ id: 'date', desc: false }], specsById),
    )
    expect(dateAsc[dateAsc.length - 1]).toBe('undef')

    table.setSorting([{ id: 'date', desc: true }])
    const dateDesc = table.getSortedRowModel().rows.map((r) => r.id)
    expect(dateDesc).toEqual(
      refSortRowRecords(indexedData, [{ id: 'date', desc: true }], specsById),
    )
    expect(dateDesc[0]).toBe('undef')

    // Exact 3-element sanity: [10, NaN, 5] MUST sort to [5, 10, NaN] (never leaving 10 before 5)
    const triad = [
      { id: 'n10', num: 10 },
      { id: 'nNaN', num: NaN },
      { id: 'n5', num: 5 },
    ]
    const triadTable = constructTable({
      features: sortFeatures,
      data: triad,
      columns: [{ id: 'num', accessorKey: 'num', sortFn: 'basic' }],
      getRowId: (r) => r.id,
      initialState: { sorting: [{ id: 'num', desc: false }] },
    })
    expect(triadTable.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'n5',
      'n10',
      'nNaN',
    ])
    triadTable.setSorting([{ id: 'num', desc: true }])
    expect(triadTable.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'nNaN',
      'n10',
      'n5',
    ])
  })
})

// ---------------------------------------------------------------------------
// 2. Exact Integer Parity for sortFn_alphanumeric & CaseSensitive (600+ pairs)
// ---------------------------------------------------------------------------

describe('PR-4 exact integer parity: alphanumeric comparators vs naive regex-split reference', () => {
  function makeDummyRow(value: unknown): Row<SortFeatures, { v: unknown }> {
    return {
      getValue: () => value,
    } as unknown as Row<SortFeatures, { v: unknown }>
  }

  function generateRandomAlphaString(rng: Rng): unknown {
    const roll = rng()
    if (roll < 0.04) return ''
    if (roll < 0.07) return null
    if (roll < 0.1) return undefined
    if (roll < 0.13) return NaN
    if (roll < 0.16) return Infinity
    if (roll < 0.19) return -Infinity
    if (roll < 0.25) return randInt(rng, -50, 5000)

    const alphaTokens = [
      'a',
      'A',
      'ab',
      'AB',
      'item',
      'Item',
      'ITEM',
      '-',
      '_',
      ' ',
      'z',
    ]
    const numTokens = [
      '0',
      '00',
      '007',
      '1',
      '2',
      '7',
      '10',
      '42',
      '000100',
      '9007199254740991',
      '90071992547409920',
      '90071992547409921',
      '12345678901234567890',
      '12345678901234567899',
    ]

    const chunkCount = randInt(rng, 1, 6)
    let out = ''
    for (let i = 0; i < chunkCount; i++) {
      out += rng() < 0.5 ? pick(rng, alphaTokens) : pick(rng, numTokens)
    }
    return out
  }

  it('matches exact integer return value (sign & chunk-count magnitude) across 600 seeded random pairs', () => {
    const rng = createRng(424242)

    for (let i = 0; i < 600; i++) {
      const a = generateRandomAlphaString(rng)
      const b = generateRandomAlphaString(rng)
      const rowA = makeDummyRow(a)
      const rowB = makeDummyRow(b)

      const actualCI = sortFn_alphanumeric(rowA, rowB, 'v')
      const expectedCI = refCompareAlphanumericStrings(
        refToString(a).toLowerCase(),
        refToString(b).toLowerCase(),
      )
      expect(
        actualCI,
        `CI mismatch at pair ${i}: a=${JSON.stringify(a)} b=${JSON.stringify(b)}`,
      ).toBe(expectedCI)

      const actualCS = sortFn_alphanumericCaseSensitive(rowA, rowB, 'v')
      const expectedCS = refCompareAlphanumericStrings(
        refToString(a),
        refToString(b),
      )
      expect(
        actualCS,
        `CS mismatch at pair ${i}: a=${JSON.stringify(a)} b=${JSON.stringify(b)}`,
      ).toBe(expectedCS)
    }
  })

  it('matches exact integer return value across exhaustive Cartesian product of tricky multi-chunk & >15-digit tokens', () => {
    const trickyVocab = [
      '',
      '0',
      '00',
      '007',
      '7',
      '1',
      '2',
      '10',
      'a',
      'A',
      'a1',
      'a01',
      'a1a',
      'a1a2a3',
      'a2',
      'a10',
      '1a',
      '1a2b',
      'item007',
      'item7',
      '90071992547409920',
      '90071992547409921',
      '99999999999999999999',
      '100000000000000000000',
    ]

    for (const a of trickyVocab) {
      const rowA = makeDummyRow(a)
      for (const b of trickyVocab) {
        const rowB = makeDummyRow(b)

        expect(sortFn_alphanumeric(rowA, rowB, 'v')).toBe(
          refCompareAlphanumericStrings(a.toLowerCase(), b.toLowerCase()),
        )
        expect(sortFn_alphanumericCaseSensitive(rowA, rowB, 'v')).toBe(
          refCompareAlphanumericStrings(a, b),
        )
      }
    }
  })
})

// ---------------------------------------------------------------------------
// 3. Exhaustive sortUndefined x desc x invertSorting Matrix
// ---------------------------------------------------------------------------

describe('PR-4 exhaustive sortUndefined x desc x invertSorting matrix', () => {
  interface UndefRow {
    id: string
    str: string | undefined
    num: number | undefined
    dt: Date | undefined
  }

  const undefData: Array<UndefRow> = [
    { id: 'u0', str: undefined, num: undefined, dt: undefined },
    { id: 'empty', str: '', num: 0, dt: new Date(0) },
    { id: 'mid2', str: 'item2', num: 2, dt: new Date(Date.UTC(2021, 0, 1)) },
    { id: 'u1', str: undefined, num: undefined, dt: undefined },
    {
      id: 'mid10',
      str: 'item10',
      num: 10,
      dt: new Date(Date.UTC(2023, 0, 1)),
    },
    { id: 'low', str: 'a', num: -5, dt: new Date(Date.UTC(2018, 0, 1)) },
    { id: 'high', str: 'zzz', num: 100, dt: new Date(Date.UTC(2025, 0, 1)) },
    { id: 'u2', str: undefined, num: undefined, dt: undefined },
  ]

  const sortUndefinedValues: ReadonlyArray<false | -1 | 1 | 'first' | 'last'> =
    [false, -1, 1, 'first', 'last']
  const descValues = [false, true] as const
  const invertValues = [false, true] as const

  const targetStrategies: ReadonlyArray<{
    strategy: BuiltInSortFn
    field: 'str' | 'num' | 'dt'
  }> = [
    { strategy: 'alphanumeric', field: 'str' },
    { strategy: 'text', field: 'str' },
    { strategy: 'basic', field: 'num' },
    { strategy: 'datetime', field: 'dt' },
  ]

  it.each(targetStrategies)(
    'matches brute-force reference across all 20 (sortUndefined x desc x invertSorting) combinations for $strategy',
    ({ strategy, field }) => {
      const indexedData = undefData.map((row, index) => ({ row, index }))

      for (const sortUndefined of sortUndefinedValues) {
        for (const invertSorting of invertValues) {
          for (const desc of descValues) {
            const columns: Array<ColumnDef<SortFeatures, UndefRow, unknown>> = [
              {
                id: 'col',
                accessorFn: (row) => row[field],
                sortFn: strategy,
                sortUndefined,
                invertSorting,
              },
            ]

            const sorting: SortingState = [{ id: 'col', desc }]
            const table = constructTable({
              features: sortFeatures,
              data: undefData,
              columns,
              getRowId: (r) => r.id,
              initialState: { sorting },
            })

            const actualIds = table.getSortedRowModel().rows.map((r) => r.id)
            const expectedIds = refSortRowRecords(indexedData, sorting, {
              col: {
                id: 'col',
                strategy,
                getValue: (r) => r[field],
                sortUndefined,
                invertSorting,
              },
            })

            expect(
              actualIds,
              `Mismatch for strategy=${strategy} sortUndefined=${String(sortUndefined)} desc=${desc} invertSorting=${invertSorting}`,
            ).toEqual(expectedIds)

            // Explicit fixed-position invariants for 'first' and 'last'
            if (sortUndefined === 'first') {
              expect(actualIds.slice(0, 3)).toEqual(['u0', 'u1', 'u2'])
            } else if (sortUndefined === 'last') {
              expect(actualIds.slice(-3)).toEqual(['u0', 'u1', 'u2'])
            }
          }
        }
      }
    },
  )

  it('sortFn_text and sortFn_alphanumeric honor sortUndefined on raw undefined rather than resolved empty string', () => {
    for (const strategy of ['text', 'alphanumeric'] as const) {
      const table = constructTable({
        features: sortFeatures,
        data: undefData,
        columns: [
          {
            id: 'str',
            accessorKey: 'str',
            sortFn: strategy,
            sortUndefined: 'last',
          },
        ],
        getRowId: (r) => r.id,
        initialState: { sorting: [{ id: 'str', desc: false }] },
      })

      const ascIds = table.getSortedRowModel().rows.map((r) => r.id)
      // Empty string '' sorts first among defined strings, while raw undefined stays strictly last
      expect(ascIds[0]).toBe('empty')
      expect(ascIds.slice(-3)).toEqual(['u0', 'u1', 'u2'])

      // Flipping to desc keeps undefined strictly last (not merged with '')
      table.setSorting([{ id: 'str', desc: true }])
      const descIds = table.getSortedRowModel().rows.map((r) => r.id)
      expect(descIds[0]).toBe('high')
      expect(descIds[4]).toBe('empty')
      expect(descIds.slice(-3)).toEqual(['u0', 'u1', 'u2'])
    }
  })
})

// ---------------------------------------------------------------------------
// 4. Post-Creation Mutation & Custom SortFn Compatibility
// ---------------------------------------------------------------------------

describe('PR-4 post-creation mutation & custom SortFn compatibility', () => {
  interface CustomRow {
    id: string
    label: string
    tieBreaker: number
  }

  const customData: Array<CustomRow> = [
    { id: 'c1', label: 'ab', tieBreaker: 30 },
    { id: 'c2', label: 'ba', tieBreaker: 10 },
    { id: 'c3', label: 'ab', tieBreaker: 5 },
    { id: 'c4', label: 'za', tieBreaker: 20 },
  ]

  it('honors post-creation mutation of .resolveDataValue and .sort on a constructSortFn instance', () => {
    const mutableSort = constructSortFn<SortFeatures, CustomRow>({
      resolveDataValue: (v) => String(v),
      sort: (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0),
    })

    const table = constructTable({
      features: sortFeatures,
      data: customData,
      columns: [
        {
          id: 'label',
          accessorKey: 'label',
          sortFn: mutableSort,
        },
      ],
      getRowId: (r) => r.id,
      initialState: { sorting: [{ id: 'label', desc: false }] },
    })

    // Original order: 'ab' (c1, c3), 'ba' (c2), 'za' (c4)
    expect(table.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'c1',
      'c3',
      'c2',
      'c4',
    ])

    // Mutate .resolveDataValue after creation to reverse strings ('ba', 'ab', 'az')
    mutableSort.resolveDataValue = (v) =>
      String(v).split('').reverse().join('')
    table.setSorting([{ id: 'label', desc: true }])
    table.setSorting([{ id: 'label', desc: false }])

    // Reversed strings: 'ab' (c2), 'az' (c4), 'ba' (c1, c3)
    expect(table.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'c2',
      'c4',
      'c1',
      'c3',
    ])

    // Mutate .sort after creation to invert comparison
    mutableSort.sort = (a: string, b: string) => (a > b ? -1 : a < b ? 1 : 0)
    table.setSorting([{ id: 'label', desc: true }])
    table.setSorting([{ id: 'label', desc: false }])

    // Reversed + inverted: 'ba' (c1, c3), 'az' (c4), 'ab' (c2)
    expect(table.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'c1',
      'c3',
      'c4',
      'c2',
    ])
  })

  it('passes all 5 arguments (valA, valB, rowA, rowB, colId) to SortFnDef.sort', () => {
    const seenColIds = new Set<string>()
    let resolveCalls = 0

    const fiveArgSort = constructSortFn<SortFeatures, CustomRow>({
      resolveDataValue: (v) => {
        resolveCalls++
        return String(v).toUpperCase()
      },
      sort: (valA: string, valB: string, rowA, rowB, colId) => {
        seenColIds.add(colId)
        if (valA !== valB) {
          return valA < valB ? -1 : 1
        }
        return rowA.original.tieBreaker - rowB.original.tieBreaker
      },
    })

    const table = constructTable({
      features: sortFeatures,
      data: customData,
      columns: [
        {
          id: 'label',
          accessorKey: 'label',
          sortFn: fiveArgSort,
        },
      ],
      getRowId: (r) => r.id,
      initialState: { sorting: [{ id: 'label', desc: false }] },
    })

    // Tie between c1 ('ab', tieBreaker 30) and c3 ('ab', tieBreaker 5) broken by row.original.tieBreaker -> c3 before c1
    expect(table.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'c3',
      'c1',
      'c2',
      'c4',
    ])
    expect(Array.from(seenColIds)).toEqual(['label'])
    expect(resolveCalls).toBeGreaterThanOrEqual(customData.length)
  })

  it('supports plain custom SortFn functions (not created with constructSortFn) directly and via registry', () => {
    const seenColIds = new Set<string>()
    const plainSortFn: SortFn<SortFeatures, CustomRow> = (
      rowA,
      rowB,
      colId,
    ) => {
      seenColIds.add(colId)
      return rowA.original.tieBreaker - rowB.original.tieBreaker
    }

    function byTieBreaker<
      TFeatures extends TableFeatures,
      TData extends RowData,
    >(
      rowA: Row<TFeatures, TData>,
      rowB: Row<TFeatures, TData>,
      colId: string,
    ): number {
      seenColIds.add(colId)
      const a = (rowA.original as unknown as CustomRow).tieBreaker
      const b = (rowB.original as unknown as CustomRow).tieBreaker
      return a - b
    }

    const customRegistryFeatures = testFeatures({
      rowSortingFeature,
      coreRowModel: createCoreRowModel(),
      sortedRowModel: createSortedRowModel(),
      sortFns: {
        ...sortFns,
        byTieBreaker,
      },
    })

    // Direct function on columnDef + mixed multi-column with built-in alphanumeric
    const directTable = constructTable({
      features: sortFeatures,
      data: customData,
      columns: [
        { id: 'label', accessorKey: 'label', sortFn: 'alphanumeric' },
        { id: 'tieBreaker', accessorKey: 'tieBreaker', sortFn: plainSortFn },
      ],
      getRowId: (r) => r.id,
      initialState: {
        sorting: [
          { id: 'label', desc: false },
          { id: 'tieBreaker', desc: false },
        ],
      },
    })

    expect(directTable.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'c3',
      'c1',
      'c2',
      'c4',
    ])
    expect(seenColIds.has('tieBreaker')).toBe(true)

    // Registered custom plain function via features.sortFns
    const regTable = constructTable({
      features: customRegistryFeatures,
      data: customData,
      columns: [
        { id: 'tieBreaker', accessorKey: 'tieBreaker', sortFn: 'byTieBreaker' },
      ],
      getRowId: (r) => r.id,
      initialState: { sorting: [{ id: 'tieBreaker', desc: true }] },
    })

    expect(regTable.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'c1',
      'c4',
      'c2',
      'c3',
    ])
  })
})

// ---------------------------------------------------------------------------
// 5. Multi-Column Ties, Non-Monotonic row.index Stability, Trees & Grouping
// ---------------------------------------------------------------------------

describe('PR-4 stability: non-monotonic row.index tie-breaking, subRows trees, and grouped sorting', () => {
  interface TieRow {
    id: string
    k1: string
    k2: number
    k3: string
  }

  it('breaks ties strictly by rowA.index - rowB.index even when incoming rows have non-monotonic row.index', () => {
    const data: Array<TieRow> = [
      { id: 'idx-0', k1: 'a', k2: 1, k3: 'x' },
      { id: 'idx-1', k1: 'a', k2: 1, k3: 'x' },
      { id: 'idx-2', k1: 'a', k2: 1, k3: 'y' },
      { id: 'idx-3', k1: 'a', k2: 2, k3: 'x' },
      { id: 'idx-4', k1: 'a', k2: 1, k3: 'x' },
      { id: 'idx-5', k1: 'b', k2: 1, k3: 'x' },
      { id: 'idx-6', k1: 'a', k2: 1, k3: 'y' },
      { id: 'idx-7', k1: 'b', k2: 1, k3: 'x' },
      { id: 'idx-8', k1: 'a', k2: 2, k3: 'x' },
      { id: 'idx-9', k1: 'a', k2: 1, k3: 'x' },
    ]

    // Custom filteredRowModel reorders core rows into non-monotonic row.index order:
    // [5, 2, 9, 1, 7, 0, 4, 8, 3, 6] without mutating row.index!
    const nonMonotonicOrder = [5, 2, 9, 1, 7, 0, 4, 8, 3, 6] as const
    const createNonMonotonicFilteredRowModel =
      <TFeatures extends TableFeatures, TData extends RowData>() =>
      (table: Table<TFeatures, TData>) =>
      (): RowModel<TFeatures, TData> => {
        const core = table.getCoreRowModel()
        const reordered = nonMonotonicOrder.map((idx) => core.rows[idx]!)
        return {
          rows: reordered,
          flatRows: reordered.slice(),
          rowsById: core.rowsById,
        }
      }

    const nonMonotonicFeatures = testFeatures({
      columnFilteringFeature,
      rowSortingFeature,
      coreRowModel: createCoreRowModel(),
      filteredRowModel: createNonMonotonicFilteredRowModel(),
      sortedRowModel: createSortedRowModel(),
      filterFns,
      sortFns,
    })

    const columns: Array<
      ColumnDef<typeof nonMonotonicFeatures, TieRow, unknown>
    > = [
      { id: 'k1', accessorKey: 'k1', sortFn: 'alphanumeric' },
      { id: 'k2', accessorKey: 'k2', sortFn: 'basic' },
      { id: 'k3', accessorKey: 'k3', sortFn: 'text' },
    ]

    const specsById: Record<string, RefSortColumnSpec<TieRow>> = {
      k1: {
        id: 'k1',
        strategy: 'alphanumeric',
        getValue: (r) => r.k1,
        sortUndefined: 1,
        invertSorting: false,
      },
      k2: {
        id: 'k2',
        strategy: 'basic',
        getValue: (r) => r.k2,
        sortUndefined: 1,
        invertSorting: false,
      },
      k3: {
        id: 'k3',
        strategy: 'text',
        getValue: (r) => r.k3,
        sortUndefined: 1,
        invertSorting: false,
      },
    }

    const incomingIndexed = nonMonotonicOrder.map((origIdx) => ({
      row: data[origIdx]!,
      index: origIdx,
    }))

    const table = constructTable({
      features: nonMonotonicFeatures,
      data,
      columns,
      getRowId: (r) => r.id,
    })

    // Verify ties break by row.index across 1, 2, and 3 sort columns
    const sortConfigs: ReadonlyArray<SortingState> = [
      [{ id: 'k1', desc: false }],
      [
        { id: 'k1', desc: false },
        { id: 'k2', desc: false },
      ],
      [
        { id: 'k1', desc: false },
        { id: 'k2', desc: false },
        { id: 'k3', desc: false },
      ],
      [
        { id: 'k1', desc: true },
        { id: 'k2', desc: true },
        { id: 'k3', desc: true },
      ],
    ]

    for (const sorting of sortConfigs) {
      table.setSorting(sorting)
      const actualIds = table.getSortedRowModel().rows.map((r) => r.id)
      const expectedIds = refSortRowRecords(incomingIndexed, sorting, specsById)
      expect(actualIds).toEqual(expectedIds)
    }
  })

  it('sorts nested subRows trees recursively while preserving rowsById consistency, unaliased flatRows, and immutability of preSortedRowModel', () => {
    const treeData: Array<CorpusRow> = [
      {
        id: 'p-2',
        alpha: 'item10',
        text: 'item10',
        num: 20,
        date: null,
        bucket: 'B2',
        tieBreaker: 0,
        subRows: [
          {
            id: 'c-2-1',
            alpha: 'item20',
            text: 'item20',
            num: 5,
            date: null,
            bucket: 'B1',
            tieBreaker: 1,
          },
          {
            id: 'c-2-2',
            alpha: 'item3',
            text: 'item3',
            num: 50,
            date: null,
            bucket: 'B1',
            tieBreaker: 2,
            subRows: [
              {
                id: 'gc-2',
                alpha: 'z',
                text: 'z',
                num: 1,
                date: null,
                bucket: 'B1',
                tieBreaker: 3,
              },
              {
                id: 'gc-1',
                alpha: 'a',
                text: 'a',
                num: 100,
                date: null,
                bucket: 'B1',
                tieBreaker: 4,
              },
            ],
          },
        ],
      },
      {
        id: 'p-1',
        alpha: 'item2',
        text: 'item2',
        num: 20,
        date: null,
        bucket: 'B1',
        tieBreaker: 5,
        subRows: [
          {
            id: 'c-1-1',
            alpha: 'item10',
            text: 'item10',
            num: 10,
            date: null,
            bucket: 'B1',
            tieBreaker: 6,
          },
          {
            id: 'c-1-2',
            alpha: 'item2',
            text: 'item2',
            num: 10,
            date: null,
            bucket: 'B1',
            tieBreaker: 7,
          },
        ],
      },
    ]

    const table = constructTable({
      features: sortFeatures,
      data: treeData,
      columns: [
        { id: 'alpha', accessorKey: 'alpha', sortFn: 'alphanumeric' },
        { id: 'num', accessorKey: 'num', sortFn: 'basic' },
      ],
      getRowId: (r) => r.id,
      getSubRows: (r) => r.subRows,
      initialState: {
        sorting: [
          { id: 'alpha', desc: false },
          { id: 'num', desc: true },
        ],
      },
    })

    const preSorted = table.getPreSortedRowModel()
    const preRootOrder = preSorted.rows.map((r) => r.id)
    const preP2ChildOrder = preSorted.rows[0]!.subRows.map((r) => r.id)

    const sorted = table.getSortedRowModel()

    // Top-level & nested subRows sorted accurately by alphanumeric asc
    expect(sorted.rows.map((r) => r.id)).toEqual(['p-1', 'p-2'])
    expect(sorted.rows[0]!.subRows.map((r) => r.id)).toEqual([
      'c-1-2',
      'c-1-1',
    ])
    expect(sorted.rows[1]!.subRows.map((r) => r.id)).toEqual([
      'c-2-2',
      'c-2-1',
    ])
    expect(sorted.rows[1]!.subRows[0]!.subRows.map((r) => r.id)).toEqual([
      'gc-1',
      'gc-2',
    ])

    // flatRows is DFS pre-order and distinct array reference from rows
    expect(sorted.flatRows).not.toBe(sorted.rows)
    expect(sorted.flatRows.map((r) => r.id)).toEqual([
      'p-1',
      'c-1-2',
      'c-1-1',
      'p-2',
      'c-2-2',
      'gc-1',
      'gc-2',
      'c-2-1',
    ])

    // Strict rowsById consistency for every row (including cloned parents)
    for (const row of sorted.flatRows) {
      expect(sorted.rowsById[row.id]).toBe(row)
    }

    // preSortedRowModel remains completely unmutated
    expect(preSorted.rows.map((r) => r.id)).toEqual(preRootOrder)
    expect(preSorted.rows[0]!.subRows.map((r) => r.id)).toEqual(preP2ChildOrder)
  })

  it('sorts 2-level grouped rows accurately with consistent rowsById and unaliased flatRows', () => {
    interface SalesRow {
      id: string
      region: string
      team: string
      revenue: number
    }

    const salesData: Array<SalesRow> = [
      { id: 's1', region: 'EU', team: 'Team 10', revenue: 100 },
      { id: 's2', region: 'EU', team: 'Team 2', revenue: 300 },
      { id: 's3', region: 'NA', team: 'Team 10', revenue: 50 },
      { id: 's4', region: 'NA', team: 'Team 2', revenue: 500 },
      { id: 's5', region: 'NA', team: 'Team 2', revenue: 250 },
    ]

    const table = constructTable({
      features: groupedSortFeatures,
      data: salesData,
      columns: [
        { id: 'region', accessorKey: 'region', sortFn: 'text' },
        { id: 'team', accessorKey: 'team', sortFn: 'alphanumeric' },
        {
          id: 'revenue',
          accessorKey: 'revenue',
          sortFn: 'basic',
          aggregationFn: 'sum',
        },
      ],
      getRowId: (r) => r.id,
      initialState: {
        grouping: ['region', 'team'],
        sorting: [
          { id: 'revenue', desc: true },
          { id: 'team', desc: false },
        ],
      },
    })

    const sorted = table.getSortedRowModel()
    // NA sum = 800 > EU sum = 400
    expect(sorted.rows.map((r) => r.id)).toEqual(['region:NA', 'region:EU'])
    // Under NA: Team 2 (750) before Team 10 (50); under Team 2: s4 (500) before s5 (250)
    expect(sorted.rows[0]!.subRows.map((r) => r.id)).toEqual([
      'region:NA>team:Team 2',
      'region:NA>team:Team 10',
    ])
    expect(sorted.rows[0]!.subRows[0]!.subRows.map((r) => r.id)).toEqual([
      's4',
      's5',
    ])
    // Under EU: Team 2 (300) before Team 10 (100)
    expect(sorted.rows[1]!.subRows.map((r) => r.id)).toEqual([
      'region:EU>team:Team 2',
      'region:EU>team:Team 10',
    ])

    expect(sorted.flatRows).not.toBe(sorted.rows)
    for (const row of sorted.flatRows) {
      expect(sorted.rowsById[row.id]).toBe(row)
    }
  })
})

// ---------------------------------------------------------------------------
// 6. PR-4 Design B: WeakMap Sort-Key Cache Invalidation & Edge Contracts
// ---------------------------------------------------------------------------

describe('PR-4 Design B: WeakMap sort-key cache invalidation & stability contracts', () => {
  it('preserves rowA.index - rowB.index tie stability across warm asc -> desc -> asc toggles with non-monotonic row.index', () => {
    interface WarmTieRow {
      id: string
      label: string
      rank: number
    }

    const data: Array<WarmTieRow> = [
      { id: 'r0', label: 'item2', rank: 10 },
      { id: 'r1', label: 'item10', rank: 20 },
      { id: 'r2', label: 'item2', rank: 10 },
      { id: 'r3', label: 'item10', rank: 20 },
      { id: 'r4', label: 'item2', rank: 10 },
      { id: 'r5', label: 'item10', rank: 20 },
      { id: 'r6', label: 'item2', rank: 10 },
      { id: 'r7', label: 'item10', rank: 20 },
      { id: 'r8', label: 'item2', rank: 10 },
      { id: 'r9', label: 'item10', rank: 20 },
    ]

    const nonMonotonicOrder = [7, 1, 9, 0, 5, 3, 8, 2, 6, 4] as const
    const createReorderedFilteredModel =
      <TFeatures extends TableFeatures, TData extends RowData>() =>
      (table: Table<TFeatures, TData>) =>
      (): RowModel<TFeatures, TData> => {
        const core = table.getCoreRowModel()
        const reordered = nonMonotonicOrder.map((idx) => core.rows[idx]!)
        return {
          rows: reordered,
          flatRows: reordered.slice(),
          rowsById: core.rowsById,
        }
      }

    const reorderedFeatures = testFeatures({
      columnFilteringFeature,
      rowSortingFeature,
      coreRowModel: createCoreRowModel(),
      filteredRowModel: createReorderedFilteredModel(),
      sortedRowModel: createSortedRowModel(),
      filterFns,
      sortFns,
    })

    const table = constructTable({
      features: reorderedFeatures,
      data,
      columns: [
        { id: 'label', accessorKey: 'label', sortFn: 'alphanumeric' },
        { id: 'labelText', accessorKey: 'label', sortFn: 'text' },
        { id: 'rank', accessorKey: 'rank', sortFn: 'basic' },
      ],
      getRowId: (r) => r.id,
    })

    // Natural asc: 'item2' (r0,r2,r4,r6,r8) before 'item10' (r1,r3,r5,r7,r9)
    table.setSorting([{ id: 'label', desc: false }])
    expect(table.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'r0',
      'r2',
      'r4',
      'r6',
      'r8',
      'r1',
      'r3',
      'r5',
      'r7',
      'r9',
    ])

    // Warm flip to desc: groups swap ('item10' before 'item2'), ties MUST stay ascending by row.index!
    table.setSorting([{ id: 'label', desc: true }])
    expect(table.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'r1',
      'r3',
      'r5',
      'r7',
      'r9',
      'r0',
      'r2',
      'r4',
      'r6',
      'r8',
    ])

    // Flip back to asc
    table.setSorting([{ id: 'label', desc: false }])
    expect(table.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'r0',
      'r2',
      'r4',
      'r6',
      'r8',
      'r1',
      'r3',
      'r5',
      'r7',
      'r9',
    ])

    // Same tie-stability check for text warm toggle ('item10' < 'item2' lexicographically)
    table.setSorting([{ id: 'labelText', desc: false }])
    expect(table.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'r1',
      'r3',
      'r5',
      'r7',
      'r9',
      'r0',
      'r2',
      'r4',
      'r6',
      'r8',
    ])
    table.setSorting([{ id: 'labelText', desc: true }])
    expect(table.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'r0',
      'r2',
      'r4',
      'r6',
      'r8',
      'r1',
      'r3',
      'r5',
      'r7',
      'r9',
    ])

    // Same tie-stability check for basic numeric warm toggle
    table.setSorting([{ id: 'rank', desc: false }])
    expect(table.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'r0',
      'r2',
      'r4',
      'r6',
      'r8',
      'r1',
      'r3',
      'r5',
      'r7',
      'r9',
    ])
    table.setSorting([{ id: 'rank', desc: true }])
    expect(table.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'r1',
      'r3',
      'r5',
      'r7',
      'r9',
      'r0',
      'r2',
      'r4',
      'r6',
      'r8',
    ])
  })

  it('invalidates cached sort keys when options.columns or options.defaultColumn updates while data keeps reference', () => {
    interface DynamicKeyRow {
      id: string
      v1: string
      v2: string
      d1: string
      d2: string
    }

    const stableData: Array<DynamicKeyRow> = [
      { id: 'k1', v1: 'item1', v2: 'item30', d1: 'a1', d2: 'z9' },
      { id: 'k2', v1: 'item2', v2: 'item20', d1: 'b2', d2: 'm5' },
      { id: 'k3', v1: 'item10', v2: 'item5', d1: 'c3', d2: 'a1' },
    ]

    const stableCols: Array<ColumnDef<SortFeatures, DynamicKeyRow, unknown>> = [
      { id: 'val', accessorFn: (r) => r.v1, sortFn: 'alphanumeric' },
      { id: 'derived', header: 'Derived', sortFn: 'alphanumeric' },
    ]

    const table = constructTable({
      features: sortFeatures,
      data: stableData,
      columns: stableCols,
      getRowId: (r) => r.id,
      defaultColumn: {
        accessorFn: (r: DynamicKeyRow) => r.d1,
      },
      initialState: {
        sorting: [{ id: 'val', desc: false }],
      },
    })

    // Warm key cache on 'val' (v1: item1 < item2 < item10)
    expect(table.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'k1',
      'k2',
      'k3',
    ])

    // 1. Update ONLY options.columns accessorFn (v2: item5 < item20 < item30) keeping same data ref
    const swappedCols: Array<ColumnDef<SortFeatures, DynamicKeyRow, unknown>> =
      [
        { id: 'val', accessorFn: (r) => r.v2, sortFn: 'alphanumeric' },
        { id: 'derived', header: 'Derived', sortFn: 'alphanumeric' },
      ]
    table.setOptions((prev) => ({ ...prev, columns: swappedCols }))
    expect(table.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'k3',
      'k2',
      'k1',
    ])

    // 2. Warm key cache on 'derived' (d1: a1 < b2 < c3), then update ONLY options.defaultColumn
    // while keeping BOTH data and columns references identical
    table.setSorting([{ id: 'derived', desc: false }])
    expect(table.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'k1',
      'k2',
      'k3',
    ])

    table.setOptions((prev) => ({
      ...prev,
      defaultColumn: {
        accessorFn: (r: DynamicKeyRow) => r.d2,
      },
    }))
    // d2: a1 (k3) < m5 (k2) < z9 (k1)
    expect(table.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'k3',
      'k2',
      'k1',
    ])
  })

  it('invalidates cached keys when switching sortUndefined across false, first, last, 1, -1 on same data & column', () => {
    interface UndefCacheRow {
      id: string
      val: string | undefined
    }

    const stableData: Array<UndefCacheRow> = [
      { id: 'u1', val: undefined },
      { id: 'empty', val: '' },
      { id: 'a', val: 'a' },
      { id: 'u2', val: undefined },
      { id: 'z', val: 'z' },
    ]
    const indexedData = stableData.map((row, index) => ({ row, index }))

    const table = constructTable({
      features: sortFeatures,
      data: stableData,
      columns: [
        {
          id: 'val',
          accessorKey: 'val',
          sortFn: 'alphanumeric',
          sortUndefined: false,
        },
      ],
      getRowId: (r) => r.id,
      initialState: {
        sorting: [{ id: 'val', desc: false }],
      },
    })

    const modes: ReadonlyArray<false | -1 | 1 | 'first' | 'last'> = [
      false,
      'last',
      'first',
      1,
      -1,
      false,
    ]

    for (const sortUndefined of modes) {
      table.setOptions((prev) => ({
        ...prev,
        columns: [
          {
            id: 'val',
            accessorKey: 'val',
            sortFn: 'alphanumeric',
            sortUndefined,
          },
        ],
      }))

      for (const desc of [false, true]) {
        const sorting: SortingState = [{ id: 'val', desc }]
        table.setSorting(sorting)
        const actualIds = table.getSortedRowModel().rows.map((r) => r.id)
        const expectedIds = refSortRowRecords(indexedData, sorting, {
          val: {
            id: 'val',
            strategy: 'alphanumeric',
            getValue: (r) => r.val,
            sortUndefined,
            invertSorting: false,
          },
        })
        expect(
          actualIds,
          `sortUndefined=${String(sortUndefined)} desc=${desc}`,
        ).toEqual(expectedIds)
      }
    }

    // Also verify switching sortUndefined via options.defaultColumn while keeping BOTH data and columns refs identical
    const fixedColumns: Array<ColumnDef<SortFeatures, UndefCacheRow, unknown>> =
      [{ id: 'val', accessorKey: 'val', sortFn: 'alphanumeric' }]
    const defaultColTable = constructTable({
      features: sortFeatures,
      data: stableData,
      columns: fixedColumns,
      defaultColumn: { sortUndefined: false },
      getRowId: (r) => r.id,
      initialState: {
        sorting: [{ id: 'val', desc: false }],
      },
    })

    for (const sortUndefined of modes) {
      defaultColTable.setOptions((prev) => ({
        ...prev,
        defaultColumn: { sortUndefined },
      }))

      for (const desc of [false, true]) {
        const sorting: SortingState = [{ id: 'val', desc }]
        defaultColTable.setSorting(sorting)
        const actualIds = defaultColTable
          .getSortedRowModel()
          .rows.map((r) => r.id)
        const expectedIds = refSortRowRecords(indexedData, sorting, {
          val: {
            id: 'val',
            strategy: 'alphanumeric',
            getValue: (r) => r.val,
            sortUndefined,
            invertSorting: false,
          },
        })
        expect(
          actualIds,
          `defaultColumn sortUndefined=${String(sortUndefined)} desc=${desc}`,
        ).toEqual(expectedIds)
      }
    }
  })

  it('invalidates cached keys immediately on the very next sort after mutating constructSortFn .resolveDataValue or .sort', () => {
    interface MutRow {
      id: string
      code: string
    }

    const stableData: Array<MutRow> = [
      { id: 'm0', code: 'b1' },
      { id: 'm1', code: 'a9' },
      { id: 'm2', code: 'c2' },
    ]

    let resolveCalls = 0
    const mutableSort = constructSortFn<SortFeatures, MutRow>({
      resolveDataValue: (v) => {
        resolveCalls++
        return String(v)
      },
      sort: (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0),
    })

    const table = constructTable({
      features: sortFeatures,
      data: stableData,
      columns: [{ id: 'code', accessorKey: 'code', sortFn: mutableSort }],
      getRowId: (r) => r.id,
      initialState: { sorting: [{ id: 'code', desc: false }] },
    })

    // Warm sort #1 (asc by full string): 'a9' (m1) < 'b1' (m0) < 'c2' (m2)
    expect(table.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'm1',
      'm0',
      'm2',
    ])
    const callsAfterWarm = resolveCalls
    expect(callsAfterWarm).toBeGreaterThanOrEqual(stableData.length)

    // Mutate .resolveDataValue to extract trailing digit ('1', '9', '2') and do a single warm flip to desc
    mutableSort.resolveDataValue = (v) => {
      resolveCalls++
      return String(v).slice(1)
    }
    table.setSorting([{ id: 'code', desc: true }])
    // Immediate next sort MUST reflect new resolver: '9' (m1) > '2' (m2) > '1' (m0)
    expect(table.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'm1',
      'm2',
      'm0',
    ])
    expect(resolveCalls).toBeGreaterThan(callsAfterWarm)

    // Mutate .sort to invert comparison and do a single warm flip to asc
    mutableSort.sort = (a: string, b: string) => (a > b ? -1 : a < b ? 1 : 0)
    table.setSorting([{ id: 'code', desc: false }])
    // Inverted asc on trailing digits ('1', '2', '9') => '9' (m1), '2' (m2), '1' (m0)
    expect(table.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'm1',
      'm2',
      'm0',
    ])
  })

  it('preserves _valuesCache call-once contract for columnDef.accessorFn across repeated asc/desc/multi-column sorts', () => {
    interface SpyRow {
      id: string
      name: string
      score: number
    }

    const data: Array<SpyRow> = [
      { id: 's0', name: 'item10', score: 30 },
      { id: 's1', name: 'item2', score: 10 },
      { id: 's2', name: 'item2', score: 50 },
      { id: 's3', name: 'item1', score: 20 },
      { id: 's4', name: 'item20', score: 40 },
    ]

    const nameCalls = new Map<string, number>()
    const scoreCalls = new Map<string, number>()

    const table = constructTable({
      features: sortFeatures,
      data,
      columns: [
        {
          id: 'name',
          accessorFn: (row) => {
            nameCalls.set(row.id, (nameCalls.get(row.id) ?? 0) + 1)
            return row.name
          },
          sortFn: 'alphanumeric',
        },
        {
          id: 'score',
          accessorFn: (row) => {
            scoreCalls.set(row.id, (scoreCalls.get(row.id) ?? 0) + 1)
            return row.score
          },
          sortFn: 'basic',
        },
      ],
      getRowId: (r) => r.id,
    })

    const sequence: ReadonlyArray<SortingState> = [
      [{ id: 'name', desc: false }],
      [{ id: 'name', desc: true }],
      [{ id: 'name', desc: false }],
      [{ id: 'score', desc: true }],
      [
        { id: 'name', desc: false },
        { id: 'score', desc: true },
      ],
      [
        { id: 'name', desc: true },
        { id: 'score', desc: false },
      ],
    ]

    for (const sorting of sequence) {
      table.setSorting(sorting)
      table.getSortedRowModel()
    }

    for (const row of data) {
      expect(nameCalls.get(row.id)).toBe(1)
      expect(scoreCalls.get(row.id)).toBe(1)
    }
  })

  it('does NOT short-circuit custom 5-arg constructSortFn when resolved valA === valB', () => {
    interface PriorityRow {
      id: string
      group: string
      priority: number
    }

    const data: Array<PriorityRow> = [
      { id: 'p-mid', group: 'SAME', priority: 20 },
      { id: 'p-high', group: 'same', priority: 100 },
      { id: 'p-low', group: 'Same', priority: 5 },
    ]

    let sortInvocations = 0
    const seenColIds = new Set<string>()

    const customEqualKeySort = constructSortFn<SortFeatures, PriorityRow>({
      resolveDataValue: (v) => String(v).toLowerCase(),
      sort: (valA: string, valB: string, rowA, rowB, colId) => {
        sortInvocations++
        seenColIds.add(colId)
        if (valA !== valB) {
          return valA < valB ? -1 : 1
        }
        // Even though valA === valB === 'same', custom sort breaks ties via row.original.priority
        return rowA.original.priority - rowB.original.priority
      },
    })

    const table = constructTable({
      features: sortFeatures,
      data,
      columns: [
        {
          id: 'group',
          accessorKey: 'group',
          sortFn: customEqualKeySort,
        },
      ],
      getRowId: (r) => r.id,
      initialState: {
        sorting: [{ id: 'group', desc: false }],
      },
    })

    // Ascending priority: p-low (5), p-mid (20), p-high (100)
    expect(table.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'p-low',
      'p-mid',
      'p-high',
    ])
    expect(sortInvocations).toBeGreaterThan(0)
    expect(Array.from(seenColIds)).toEqual(['group'])

    // Descending flips custom sort's non-zero tie-break: p-high (100), p-mid (20), p-low (5)
    table.setSorting([{ id: 'group', desc: true }])
    expect(table.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'p-high',
      'p-mid',
      'p-low',
    ])
  })
})

// ---------------------------------------------------------------------------
// 7. PR-4 Red-Team Audit #2: Throw Recovery, Strict Weak Ordering, Symbol Safety,
//    text Kind & Pre-Populated _valuesCache (_valuesCacheVersion === undefined)
// ---------------------------------------------------------------------------

describe('PR-4 Red-Team Audit #2: cache throw recovery, strict weak ordering, Symbol safety & _valuesCache', () => {
  it('recovers cleanly without sortKeysCache poisoning when secondary-to-primary promotion throws after writing UNDEFINED_KEY (basic, alphanumeric, datetime)', () => {
    interface PromoRow {
      id: string
      group: string
      score: unknown
    }

    const cases: ReadonlyArray<{
      kind: 'basic' | 'alphanumeric' | 'datetime'
      values: readonly [unknown, unknown, unknown, unknown, undefined, unknown]
    }> = [
      { kind: 'basic', values: [30, 10, 50, 20, undefined, 40] },
      {
        kind: 'alphanumeric',
        values: ['item10', 'item2', 'item100', 'item3', undefined, 'item20'],
      },
      {
        kind: 'datetime',
        values: [
          new Date(3000),
          new Date(1000),
          new Date(5000),
          new Date(2000),
          undefined,
          new Date(4000),
        ],
      },
    ]

    for (const { kind, values } of cases) {
      const data: Array<PromoRow> = [
        { id: 'r0', group: 'A', score: values[0] },
        { id: 'r1', group: 'A', score: values[1] },
        { id: 'r2', group: 'B', score: values[2] },
        { id: 'r3', group: 'C', score: values[3] },
        { id: 'r4', group: 'D', score: values[4] },
        { id: 'r5', group: 'E', score: values[5] },
      ]

      let shouldThrow = false
      const columns: Array<ColumnDef<SortFeatures, PromoRow, unknown>> = [
        { id: 'group', accessorKey: 'group', sortFn: 'text' },
        {
          id: 'score',
          accessorFn: (row) => {
            if (shouldThrow && row.id === 'r5') {
              throw new Error('injected-score-boom')
            }
            return row.score
          },
          sortFn: kind,
          sortUndefined: 1,
        },
      ]

      const indexedData = data.map((row, index) => ({ row, index }))
      const specsById: Record<string, RefSortColumnSpec<PromoRow>> = {
        group: {
          id: 'group',
          strategy: 'text',
          getValue: (r) => r.group,
          sortUndefined: 1,
          invertSorting: false,
        },
        score: {
          id: 'score',
          strategy: kind,
          getValue: (r) => r.score,
          sortUndefined: 1,
          invertSorting: false,
        },
      }

      const table = constructTable({
        features: sortFeatures,
        data,
        columns,
        getRowId: (r) => r.id,
        initialState: {
          sorting: [
            { id: 'group', desc: false },
            { id: 'score', desc: false },
          ],
        },
      })

      // Step 1: Only r0 & r1 tie on 'group' -> leaves partial cache (complete: false, hasUndefined: false) for 'score'
      const step1Ids = table.getSortedRowModel().rows.map((r) => r.id)
      expect(step1Ids, `${kind} step 1`).toEqual([
        'r1',
        'r0',
        'r2',
        'r3',
        'r4',
        'r5',
      ])

      // Step 2: Promote 'score' to primary while r4 is undefined and r5 throws
      shouldThrow = true
      table.setSorting([{ id: 'score', desc: false }])
      expect(() => table.getSortedRowModel(), `${kind} step 2 throw`).toThrow(
        'injected-score-boom',
      )

      // Step 3: Clear throw flag & re-run on SAME table / unchanged data & columns
      shouldThrow = false
      const ascIds = table.getSortedRowModel().rows.map((r) => r.id)
      const expectedAsc = refSortRowRecords(
        indexedData,
        [{ id: 'score', desc: false }],
        specsById,
      )
      expect(ascIds, `${kind} step 3 recovery asc`).toEqual([
        'r1',
        'r3',
        'r0',
        'r5',
        'r2',
        'r4',
      ])
      expect(ascIds, `${kind} step 3 oracle asc`).toEqual(expectedAsc)

      // Step 4: Warm flip to desc must also stay unpoisoned (r4 undefined strictly first under sortUndefined: 1)
      table.setSorting([{ id: 'score', desc: true }])
      const descIds = table.getSortedRowModel().rows.map((r) => r.id)
      const expectedDesc = refSortRowRecords(
        indexedData,
        [{ id: 'score', desc: true }],
        specsById,
      )
      expect(descIds, `${kind} step 4 warm desc`).toEqual([
        'r4',
        'r2',
        'r5',
        'r0',
        'r3',
        'r1',
      ])
      expect(descIds, `${kind} step 4 oracle desc`).toEqual(expectedDesc)
    }
  })

  it('enforces strict weak ordering on NaN/null/undefined, multi-col NaN tie-breaking, and Symbol safety in sortFn_basic', () => {
    const normalizeSign = (n: number): -1 | 0 | 1 => (n < 0 ? -1 : n > 0 ? 1 : 0)
    const cmpBasic = (a: unknown, b: unknown): -1 | 0 | 1 =>
      normalizeSign(sortFn_basic(makeValueRow(a), makeValueRow(b), 'col'))

    // 1. Direct strict weak ordering axioms across finite numbers, infinities, NaN, null, undefined
    const swoDomain: ReadonlyArray<unknown> = [
      -Infinity,
      -5,
      0,
      5,
      10,
      Infinity,
      NaN,
      null,
      undefined,
    ]

    // Explicit irreflexivity, antisymmetry & null-ordering checks
    expect(cmpBasic(NaN, NaN)).toBe(0)
    expect(cmpBasic(NaN, 10)).toBe(-cmpBasic(10, NaN))
    expect(cmpBasic(10, NaN)).toBe(-1)
    expect(cmpBasic(NaN, 10)).toBe(1)
    expect(cmpBasic(null, 250000)).toBe(-1)
    expect(cmpBasic(250000, null)).toBe(1)
    expect(cmpBasic(null, undefined)).toBe(0)
    expect(cmpBasic(null, undefined) + cmpBasic(undefined, null)).toBe(0)

    for (let i = 0; i < swoDomain.length; i++) {
      const x = swoDomain[i]
      expect(cmpBasic(x, x), `irreflexivity(${String(x)})`).toBe(0)
      for (let j = 0; j < swoDomain.length; j++) {
        const y = swoDomain[j]
        const xy = cmpBasic(x, y)
        const yx = cmpBasic(y, x)
        expect(
          xy + yx,
          `antisymmetry(${String(x)}, ${String(y)}): ${xy} vs ${yx}`,
        ).toBe(0)
        for (let k = 0; k < swoDomain.length; k++) {
          const z = swoDomain[k]
          const yz = cmpBasic(y, z)
          const xz = cmpBasic(x, z)
          if (xy < 0 && yz < 0) {
            expect(
              xz,
              `transitivity(<): ${String(x)} < ${String(y)} < ${String(z)}`,
            ).toBe(-1)
          }
          if (xy === 0 && yz === 0) {
            expect(
              xz,
              `transitivity(==): ${String(x)} == ${String(y)} == ${String(z)}`,
            ).toBe(0)
          }
          if (xy === 0 && yz < 0) {
            expect(
              xz,
              `transitivity(==,<): ${String(x)} == ${String(y)} < ${String(z)}`,
            ).toBe(-1)
          }
          if (xy < 0 && yz === 0) {
            expect(
              xz,
              `transitivity(<,==): ${String(x)} < ${String(y)} == ${String(z)}`,
            ).toBe(-1)
          }
        }
      }
    }

    // 2. [10, NaN, 5, NaN, null, undefined] across asc & desc and sortUndefined in {false, 1}
    interface BasicEdgeRow {
      id: string
      num: unknown
    }
    const edgeData: Array<BasicEdgeRow> = [
      { id: 'n10', num: 10 },
      { id: 'nan0', num: NaN },
      { id: 'n5', num: 5 },
      { id: 'nan1', num: NaN },
      { id: 'nullRow', num: null },
      { id: 'undefRow', num: undefined },
    ]
    const indexedEdge = edgeData.map((row, index) => ({ row, index }))

    for (const sortUndefined of [false, 1] as const) {
      const table = constructTable({
        features: sortFeatures,
        data: edgeData,
        columns: [
          { id: 'num', accessorKey: 'num', sortFn: 'basic', sortUndefined },
        ],
        getRowId: (r) => r.id,
      })

      for (const desc of [false, true]) {
        const sorting: SortingState = [{ id: 'num', desc }]
        table.setSorting(sorting)
        const actualIds = table.getSortedRowModel().rows.map((r) => r.id)
        const expectedIds = refSortRowRecords(indexedEdge, sorting, {
          num: {
            id: 'num',
            strategy: 'basic',
            getValue: (r) => r.num,
            sortUndefined,
            invertSorting: false,
          },
        })
        expect(
          actualIds,
          `edge basic sortUndefined=${String(sortUndefined)} desc=${desc}`,
        ).toEqual(expectedIds)

        // Duplicate NaNs must stay adjacent and preserve row.index tie stability (nan0 before nan1)
        expect(actualIds.indexOf('nan1')).toBe(actualIds.indexOf('nan0') + 1)

        if (!desc) {
          expect(actualIds.indexOf('n5')).toBeLessThan(actualIds.indexOf('n10'))
          expect(actualIds.indexOf('n10')).toBeLessThan(
            actualIds.indexOf('nan0'),
          )
          if (sortUndefined === 1) {
            expect(actualIds[actualIds.length - 1]).toBe('undefRow')
          }
        } else {
          expect(actualIds.indexOf('nan1')).toBeLessThan(
            actualIds.indexOf('n10'),
          )
          expect(actualIds.indexOf('n10')).toBeLessThan(actualIds.indexOf('n5'))
          if (sortUndefined === 1) {
            expect(actualIds[0]).toBe('undefRow')
          }
        }
      }
    }

    // 2b. Backward-compatible null placement in desc & asc: [10, null, 5, 250000, null]
    //     desc MUST place highest salary (250000) first and nulls last (preserving tie order)
    const salaryNullData: Array<{ id: string; salary: number | null }> = [
      { id: 's10', salary: 10 },
      { id: 'n0', salary: null },
      { id: 's5', salary: 5 },
      { id: 's250k', salary: 250000 },
      { id: 'n1', salary: null },
    ]
    const salaryNullTable = constructTable({
      features: sortFeatures,
      data: salaryNullData,
      columns: [{ id: 'salary', accessorKey: 'salary', sortFn: 'basic' }],
      getRowId: (r) => r.id,
      initialState: { sorting: [{ id: 'salary', desc: true }] },
    })
    expect(salaryNullTable.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      's250k',
      's10',
      's5',
      'n0',
      'n1',
    ])
    salaryNullTable.setSorting([{ id: 'salary', desc: false }])
    expect(salaryNullTable.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'n0',
      'n1',
      's5',
      's10',
      's250k',
    ])

    // 3. Multi-column tie-breaking across duplicate NaN rows
    interface MultiNaNRow {
      id: string
      num: number
      tie: number
    }
    const multiNaNData: Array<MultiNaNRow> = [
      { id: 'a', num: NaN, tie: 2 },
      { id: 'b', num: NaN, tie: 1 },
      { id: 'c', num: 10, tie: 0 },
      { id: 'd', num: 5, tie: 0 },
    ]
    const multiNaNTable = constructTable({
      features: sortFeatures,
      data: multiNaNData,
      columns: [
        { id: 'num', accessorKey: 'num', sortFn: 'basic' },
        { id: 'tie', accessorKey: 'tie', sortFn: 'basic' },
      ],
      getRowId: (r) => r.id,
      initialState: {
        sorting: [
          { id: 'num', desc: false },
          { id: 'tie', desc: false },
        ],
      },
    })
    expect(multiNaNTable.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'd',
      'c',
      'b',
      'a',
    ])

    multiNaNTable.setSorting([
      { id: 'num', desc: true },
      { id: 'tie', desc: false },
    ])
    expect(multiNaNTable.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'b',
      'a',
      'c',
      'd',
    ])

    multiNaNTable.setSorting([
      { id: 'num', desc: false },
      { id: 'tie', desc: true },
    ])
    expect(multiNaNTable.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'd',
      'c',
      'a',
      'b',
    ])

    // 4. Symbol safety + strict antisymmetry in direct, single-col, and multi-col 'basic' sorts
    const symA = Symbol('s')
    const symB = Symbol('s-other')
    const symDomain: ReadonlyArray<unknown> = [
      symA,
      symB,
      10,
      5,
      'abc',
      NaN,
      null,
      undefined,
    ]
    for (const x of symDomain) {
      expect(() => cmpBasic(x, x)).not.toThrow()
      expect(cmpBasic(x, x)).toBe(0)
      for (const y of symDomain) {
        let xy = 0
        let yx = 0
        expect(() => {
          xy = cmpBasic(x, y)
          yx = cmpBasic(y, x)
        }).not.toThrow()
        expect(xy + yx, `symbol antisymmetry(${String(x)}, ${String(y)})`).toBe(
          0,
        )
      }
    }

    interface SymBasicRow {
      id: string
      val: unknown
      tie: number
    }
    const symData: Array<SymBasicRow> = [
      { id: 'sym-hi', val: symA, tie: 2 },
      { id: 'n10', val: 10, tie: 0 },
      { id: 'sym-lo', val: symA, tie: 1 },
      { id: 'n5', val: 5, tie: 0 },
      { id: 'sym-other', val: symB, tie: 0 },
      { id: 'nan', val: NaN, tie: 0 },
    ]
    const indexedSym = symData.map((row, index) => ({ row, index }))
    const symSpecs: Record<string, RefSortColumnSpec<SymBasicRow>> = {
      val: {
        id: 'val',
        strategy: 'basic',
        getValue: (r) => r.val,
        sortUndefined: 1,
        invertSorting: false,
      },
      tie: {
        id: 'tie',
        strategy: 'basic',
        getValue: (r) => r.tie,
        sortUndefined: 1,
        invertSorting: false,
      },
    }

    const symTable = constructTable({
      features: sortFeatures,
      data: symData,
      columns: [
        { id: 'val', accessorKey: 'val', sortFn: 'basic' },
        { id: 'tie', accessorKey: 'tie', sortFn: 'basic' },
      ],
      getRowId: (r) => r.id,
    })

    const symSortings: ReadonlyArray<SortingState> = [
      [{ id: 'val', desc: false }],
      [{ id: 'val', desc: true }],
      [
        { id: 'val', desc: false },
        { id: 'tie', desc: false },
      ],
      [
        { id: 'val', desc: true },
        { id: 'tie', desc: false },
      ],
    ]
    for (const sorting of symSortings) {
      symTable.setSorting(sorting)
      let ids: Array<string> = []
      expect(() => {
        ids = symTable.getSortedRowModel().rows.map((r) => r.id)
      }).not.toThrow()
      expect(ids).toEqual(refSortRowRecords(indexedSym, sorting, symSpecs))
      if (sorting.length === 2) {
        expect(ids.indexOf('sym-lo')).toBeLessThan(ids.indexOf('sym-hi'))
      }
    }
  })

  it('matches brute-force oracle for sortFn_text and sortFn_textCaseSensitive across strings, numbers, NaN, null, undefined, and Symbol', () => {
    const values: ReadonlyArray<unknown> = [
      '',
      'a',
      'A',
      'ab',
      'AB',
      'item2',
      'item10',
      'Item2',
      'Item10',
      'z',
      'Z',
      0,
      -0,
      2,
      10,
      -5,
      NaN,
      Infinity,
      -Infinity,
      null,
      undefined,
      Symbol('t'),
    ]

    // 1. Direct comparator parity across full Cartesian product
    for (const a of values) {
      for (const b of values) {
        const actualCi = sortFn_text(makeValueRow(a), makeValueRow(b), 'col')
        const expectedCi = refCompareText(
          refToString(a).toLowerCase(),
          refToString(b).toLowerCase(),
        )
        expect(actualCi, `text(${String(a)}, ${String(b)})`).toBe(expectedCi)

        const actualCs = sortFn_textCaseSensitive(
          makeValueRow(a),
          makeValueRow(b),
          'col',
        )
        const expectedCs = refCompareText(refToString(a), refToString(b))
        expect(actualCs, `textCS(${String(a)}, ${String(b)})`).toBe(expectedCs)
      }
    }

    // 2. Full table pipeline parity across sortUndefined modes, directions, and multi-column text+textCaseSensitive
    interface TextRow {
      id: string
      ci: unknown
      cs: unknown
    }
    const textData: Array<TextRow> = values.map((v, idx) => ({
      id: `t-${idx}`,
      ci: v,
      cs: v,
    }))
    const indexedText = textData.map((row, index) => ({ row, index }))

    for (const sortUndefined of [false, 1, 'last'] as const) {
      const table = constructTable({
        features: sortFeatures,
        data: textData,
        columns: [
          { id: 'ci', accessorKey: 'ci', sortFn: 'text', sortUndefined },
          {
            id: 'cs',
            accessorKey: 'cs',
            sortFn: 'textCaseSensitive',
            sortUndefined,
          },
        ],
        getRowId: (r) => r.id,
      })

      const specsById: Record<string, RefSortColumnSpec<TextRow>> = {
        ci: {
          id: 'ci',
          strategy: 'text',
          getValue: (r) => r.ci,
          sortUndefined,
          invertSorting: false,
        },
        cs: {
          id: 'cs',
          strategy: 'textCaseSensitive',
          getValue: (r) => r.cs,
          sortUndefined,
          invertSorting: false,
        },
      }

      const configs: ReadonlyArray<SortingState> = [
        [{ id: 'ci', desc: false }],
        [{ id: 'ci', desc: true }],
        [{ id: 'cs', desc: false }],
        [{ id: 'cs', desc: true }],
        [
          { id: 'ci', desc: false },
          { id: 'cs', desc: false },
        ],
        [
          { id: 'ci', desc: true },
          { id: 'cs', desc: false },
        ],
      ]

      for (const sorting of configs) {
        table.setSorting(sorting)
        const actualIds = table.getSortedRowModel().rows.map((r) => r.id)
        const expectedIds = refSortRowRecords(indexedText, sorting, specsById)
        expect(
          actualIds,
          `text pipeline sortUndefined=${String(sortUndefined)} sorting=${JSON.stringify(sorting)}`,
        ).toEqual(expectedIds)
      }
    }
  })

  it('reads pre-populated row._valuesCache when row._valuesCacheVersion is undefined on plain accessorKey columns', () => {
    interface CachedRow {
      id: string
      score: number
      label: string
    }

    const data: Array<CachedRow> = [
      { id: 'r0', score: 100, label: 'item1' },
      { id: 'r1', score: 200, label: 'item2' },
      { id: 'r2', score: 300, label: 'item3' },
      { id: 'r3', score: 400, label: 'item4' },
    ]

    const scoreOverrides: Record<string, number> = {
      r0: 40,
      r1: 10,
      r2: 30,
      r3: 20,
    }
    const labelOverrides: Record<string, string> = {
      r0: 'item20',
      r1: 'item3',
      r2: 'item10',
      r3: 'item1',
    }

    const createPrePopulatedCoreRowModel = <
      TFeatures extends TableFeatures,
      TData extends RowData,
    >() => {
      const baseFactory = createCoreRowModel<TFeatures, TData>()
      return (table: Table<TFeatures, TData>) => {
        const getBase = baseFactory(table)
        const patched = new WeakSet<object>()
        return (): RowModel<TFeatures, TData> => {
          const model = getBase()
          if (!patched.has(model)) {
            patched.add(model)
            for (const row of model.flatRows) {
              row._valuesCacheVersion = undefined
              if (row.id in scoreOverrides) {
                row._valuesCache['score'] = scoreOverrides[row.id]
              }
              if (row.id in labelOverrides) {
                row._valuesCache['label'] = labelOverrides[row.id]
              }
            }
          }
          return model
        }
      }
    }

    const prePopFeatures = testFeatures({
      rowSortingFeature,
      coreRowModel: createPrePopulatedCoreRowModel(),
      sortedRowModel: createSortedRowModel(),
      sortFns,
    })

    const table = constructTable({
      features: prePopFeatures,
      data,
      columns: [
        { id: 'score', accessorKey: 'score', sortFn: 'basic' },
        { id: 'label', accessorKey: 'label', sortFn: 'alphanumeric' },
      ],
      getRowId: (r) => r.id,
      initialState: { sorting: [{ id: 'score', desc: false }] },
    })

    // Must sort by pre-populated _valuesCache (r1=10, r3=20, r2=30, r0=40), NOT row.original.score!
    expect(table.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'r1',
      'r3',
      'r2',
      'r0',
    ])

    table.setSorting([{ id: 'score', desc: true }])
    expect(table.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'r0',
      'r2',
      'r3',
      'r1',
    ])

    // Fresh table for alphanumeric column so _valuesCacheVersion starts undefined there too
    const labelTable = constructTable({
      features: prePopFeatures,
      data,
      columns: [
        { id: 'score', accessorKey: 'score', sortFn: 'basic' },
        { id: 'label', accessorKey: 'label', sortFn: 'alphanumeric' },
      ],
      getRowId: (r) => r.id,
      initialState: { sorting: [{ id: 'label', desc: false }] },
    })

    // Must sort by pre-populated _valuesCache (r3=item1, r1=item3, r2=item10, r0=item20)
    expect(labelTable.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'r3',
      'r1',
      'r2',
      'r0',
    ])

    labelTable.setSorting([{ id: 'label', desc: true }])
    expect(labelTable.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'r0',
      'r2',
      'r1',
      'r3',
    ])

    // Verify consistency with row.getValue()
    for (const row of table.getSortedRowModel().rows) {
      expect(row.getValue('score')).toBe(scoreOverrides[row.id])
    }
    for (const row of labelTable.getSortedRowModel().rows) {
      expect(row.getValue('label')).toBe(labelOverrides[row.id])
    }
  })

  it('handles Symbol values safely in sortFn_datetime (direct & getSortedRowModel) while preserving invalid-Date === 0', () => {
    const symDt1 = Symbol('dt')
    const symDt2 = Symbol('dt-other')
    const normalizeSign = (n: number): -1 | 0 | 1 => (n < 0 ? -1 : n > 0 ? 1 : 0)
    const cmpDt = (a: unknown, b: unknown): -1 | 0 | 1 =>
      normalizeSign(sortFn_datetime(makeValueRow(a), makeValueRow(b), 'col'))

    // 1. Existing invalid-Date semantics MUST stay intact
    expect(
      sortFn_datetime(makeValueRow(new Date(NaN)), makeValueRow(1000), 'col'),
    ).toBe(0)
    expect(
      sortFn_datetime(makeValueRow(1000), makeValueRow(new Date(NaN)), 'col'),
    ).toBe(0)

    // 2. Direct comparator: no TypeError, irreflexive, strictly antisymmetric across Dates, numbers, nullish, Symbols
    const dtDomain: ReadonlyArray<unknown> = [
      new Date(0),
      new Date(1000),
      new Date(2000),
      1500,
      new Date(NaN),
      null,
      undefined,
      symDt1,
      symDt2,
    ]

    for (const x of dtDomain) {
      expect(() => cmpDt(x, x)).not.toThrow()
      expect(cmpDt(x, x), `datetime irreflexivity(${String(x)})`).toBe(0)
      for (const y of dtDomain) {
        let xy = 0
        let yx = 0
        expect(() => {
          xy = cmpDt(x, y)
          yx = cmpDt(y, x)
        }).not.toThrow()
        expect(
          xy + yx,
          `datetime antisymmetry(${String(x)}, ${String(y)}): ${xy} vs ${yx}`,
        ).toBe(0)
      }
    }

    // 3. Full getSortedRowModel() with mixed Symbol + Date + numeric timestamp + undefined (single-col & multi-col)
    interface DtSymRow {
      id: string
      dt: unknown
      tie: number
    }
    const dtData: Array<DtSymRow> = [
      { id: 'd2000', dt: new Date(2000), tie: 0 },
      { id: 'sym-hi', dt: symDt1, tie: 2 },
      { id: 't1000', dt: 1000, tie: 0 },
      { id: 'sym-lo', dt: symDt1, tie: 1 },
      { id: 'd500', dt: new Date(500), tie: 0 },
      { id: 'sym-other', dt: symDt2, tie: 0 },
      { id: 'undef', dt: undefined, tie: 0 },
    ]
    const indexedDt = dtData.map((row, index) => ({ row, index }))

    for (const sortUndefined of [1, false] as const) {
      const table = constructTable({
        features: sortFeatures,
        data: dtData,
        columns: [
          { id: 'dt', accessorKey: 'dt', sortFn: 'datetime', sortUndefined },
          { id: 'tie', accessorKey: 'tie', sortFn: 'basic' },
        ],
        getRowId: (r) => r.id,
      })

      const dtSpecs: Record<string, RefSortColumnSpec<DtSymRow>> = {
        dt: {
          id: 'dt',
          strategy: 'datetime',
          getValue: (r) => r.dt,
          sortUndefined,
          invertSorting: false,
        },
        tie: {
          id: 'tie',
          strategy: 'basic',
          getValue: (r) => r.tie,
          sortUndefined: 1,
          invertSorting: false,
        },
      }

      const sortings: ReadonlyArray<SortingState> = [
        [{ id: 'dt', desc: false }],
        [{ id: 'dt', desc: true }],
        [
          { id: 'dt', desc: false },
          { id: 'tie', desc: false },
        ],
        [
          { id: 'dt', desc: true },
          { id: 'tie', desc: false },
        ],
      ]

      for (const sorting of sortings) {
        table.setSorting(sorting)
        let ids: Array<string> = []
        expect(() => {
          ids = table.getSortedRowModel().rows.map((r) => r.id)
        }).not.toThrow()
        expect(
          ids,
          `datetime symbol sortUndefined=${String(sortUndefined)} sorting=${JSON.stringify(sorting)}`,
        ).toEqual(refSortRowRecords(indexedDt, sorting, dtSpecs))

        if (sortUndefined === 1) {
          if (sorting[0]!.desc) {
            expect(ids[0]).toBe('undef')
          } else {
            expect(ids[ids.length - 1]).toBe('undef')
          }
        }
        if (sorting.length === 2) {
          expect(ids.indexOf('sym-lo')).toBeLessThan(ids.indexOf('sym-hi'))
        }
      }
    }
  })

  it('handles Object.create(null) and throwing [Symbol.toPrimitive] safely in sortFn_datetime without throwing and preserves tie stability', () => {
    const nullProtoObj: unknown = Object.create(null)
    const throwingPrim: unknown = {
      [Symbol.toPrimitive]() {
        throw new TypeError('boom')
      },
    }
    const sym = Symbol('s')
    const dEarly = new Date(Date.UTC(2022, 0, 1))
    const dLate = new Date(Date.UTC(2024, 0, 1))
    const invalidDate = new Date(NaN)

    const normalizeSign = (n: number): -1 | 0 | 1 => (n < 0 ? -1 : n > 0 ? 1 : 0)
    const cmpDt = (a: unknown, b: unknown): -1 | 0 | 1 =>
      normalizeSign(sortFn_datetime(makeValueRow(a), makeValueRow(b), 'col'))

    // 1. Direct comparator: zero throws, irreflexivity, and strict antisymmetry across all adversarial values
    const adversarialDomain: ReadonlyArray<unknown> = [
      dEarly,
      dLate,
      nullProtoObj,
      throwingPrim,
      sym,
      null,
      undefined,
      invalidDate,
    ]

    for (const x of adversarialDomain) {
      expect(() => cmpDt(x, x)).not.toThrow()
      expect(cmpDt(x, x), `irreflexive(${typeof x})`).toBe(0)
      for (const y of adversarialDomain) {
        let xy = 0
        let yx = 0
        expect(() => {
          xy = cmpDt(x, y)
          yx = cmpDt(y, x)
        }).not.toThrow()
        expect(xy + yx, `antisymmetric(${typeof x}, ${typeof y})`).toBe(0)
      }
    }

    // Invalid Date === 0 contract remains intact
    expect(sortFn_datetime(makeValueRow(invalidDate), makeValueRow(1000), 'col')).toBe(0)

    // 2. Table sorting via getSortedRowModel(): no throw, deterministic across runs, exact tie stability
    interface AdversarialDtRow {
      id: string
      dt: unknown
    }
    const data: Array<AdversarialDtRow> = [
      { id: 'late', dt: dLate },
      { id: 'null-proto-0', dt: nullProtoObj },
      { id: 'throw-prim-0', dt: throwingPrim },
      { id: 'sym', dt: sym },
      { id: 'null-val', dt: null },
      { id: 'undef-val', dt: undefined },
      { id: 'invalid-date', dt: invalidDate },
      { id: 'null-proto-1', dt: nullProtoObj },
      { id: 'throw-prim-1', dt: throwingPrim },
      { id: 'early', dt: dEarly },
    ]

    for (const sortUndefined of [1, false] as const) {
      for (const desc of [false, true] as const) {
        const buildAndSort = () => {
          const table = constructTable({
            features: sortFeatures,
            data,
            columns: [
              { id: 'dt', accessorKey: 'dt', sortFn: 'datetime', sortUndefined },
            ],
            getRowId: (r) => r.id,
            initialState: { sorting: [{ id: 'dt', desc }] },
          })
          return table.getSortedRowModel().rows.map((r) => r.id)
        }

        let firstRun: Array<string> = []
        let secondRun: Array<string> = []
        expect(() => {
          firstRun = buildAndSort()
          secondRun = buildAndSort()
        }).not.toThrow()

        // Deterministic across runs & preserves all rows
        expect(firstRun.length).toBe(data.length)
        expect(firstRun).toEqual(secondRun)

        // Exact tie stability (rowA.index - rowB.index) for identical adversarial values in BOTH asc and desc
        expect(firstRun.indexOf('null-proto-0')).toBeLessThan(
          firstRun.indexOf('null-proto-1'),
        )
        expect(firstRun.indexOf('throw-prim-0')).toBeLessThan(
          firstRun.indexOf('throw-prim-1'),
        )

        if (sortUndefined === 1) {
          if (desc) {
            expect(firstRun[0]).toBe('undef-val')
          } else {
            expect(firstRun[firstRun.length - 1]).toBe('undef-val')
          }
        }
      }
    }
  })
})

// ---------------------------------------------------------------------------
// 8. Audit P1 Commit B1: grouped->sorted Canonical Aggregation, Lazy rowsById
//    & leafRows Preservation, and Single-Col Raw Custom sortFn Fast Path
// ---------------------------------------------------------------------------

describe('Audit P1 Commit B1: grouped->sorted canonical aggregation, lazy rowsById/leafRows, and raw custom sortFn fast path', () => {
  it('P1-1.3 (1-level): cloned grouped rows preserve canonical pre-sort aggregation and sort order for cached and unread order-sensitive columns', () => {
    interface FirstRow {
      id: string
      dept: string
      name: string
      score: number
    }

    const data: Array<FirstRow> = [
      { id: 'r1', dept: 'A', name: 'Carol', score: 10 },
      { id: 'r2', dept: 'A', name: 'Dan', score: 50 },
      { id: 'r3', dept: 'B', name: 'Alice', score: 20 },
      { id: 'r4', dept: 'B', name: 'Zara', score: 80 },
    ]

    const customOrderAgg = constructAggregationFn<
      typeof groupedSortFeatures,
      FirstRow,
      unknown,
      string
    >({
      aggregate: ({ rows, getValue }) =>
        rows.map((r) => String(getValue(r))).join('>'),
    })

    const table = constructTable({
      features: groupedSortFeatures,
      data,
      columns: [
        { id: 'dept', accessorKey: 'dept' },
        {
          id: 'name',
          accessorKey: 'name',
          aggregationFn: 'first',
          sortFn: 'text',
        },
        {
          id: 'lastCol',
          accessorKey: 'name',
          aggregationFn: 'last',
        },
        {
          id: 'uniqueCol',
          accessorKey: 'name',
          aggregationFn: 'unique',
        },
        {
          id: 'customOrderCol',
          accessorKey: 'name',
          aggregationFn: customOrderAgg,
        },
        {
          id: 'score',
          accessorKey: 'score',
          aggregationFn: 'sum',
          sortFn: 'basic',
        },
      ],
      getRowId: (r) => r.id,
      initialState: {
        grouping: ['dept'],
        sorting: [{ id: 'name', desc: true }],
      },
    })

    const grouped = table.getGroupedRowModel()
    const sorted = table.getSortedRowModel()

    // Sub-rows reordered inside both groups ('Dan' before 'Carol', 'Zara' before 'Alice'),
    // forcing createSortedRowModel to clone both parent group rows.
    expect(sorted.rows.map((r) => r.id)).toEqual(['dept:A', 'dept:B'])
    expect(sorted.rows[0]).not.toBe(grouped.rows[0])
    expect(sorted.rows[1]).not.toBe(grouped.rows[1])
    expect(sorted.rows[0]!.subRows.map((r) => r.original.name)).toEqual([
      'Dan',
      'Carol',
    ])
    expect(sorted.rows[1]!.subRows.map((r) => r.original.name)).toEqual([
      'Zara',
      'Alice',
    ])

    // Cached during sort: displayed values stay in valid DESC sort order ('Carol' > 'Alice'),
    // NOT post-sort ('Dan' before 'Zara')!
    expect(sorted.rows.map((r) => r.getValue('name'))).toEqual([
      'Carol',
      'Alice',
    ])

    // Unread during sort: cache misses on cloned group rows still evaluate against canonical pre-sort rows!
    expect(sorted.rows.map((r) => r.getValue('lastCol'))).toEqual([
      'Dan',
      'Zara',
    ])
    expect(sorted.rows.map((r) => r.getValue('uniqueCol'))).toEqual([
      ['Carol', 'Dan'],
      ['Alice', 'Zara'],
    ])
    expect(sorted.rows.map((r) => r.getValue('customOrderCol'))).toEqual([
      'Carol>Dan',
      'Alice>Zara',
    ])

    // Reading unread aggregations and grouping values on cloned rows does NOT mutate original group caches
    const origA = grouped.rows[0]! as Row<
      typeof groupedSortFeatures,
      FirstRow
    > & {
      _aggregationValuesCache?: Record<string, unknown>
    }
    expect(origA._aggregationValuesCache?.lastCol).toBeUndefined()
    expect(origA._aggregationValuesCache?.customOrderCol).toBeUndefined()
    expect('dept' in origA._valuesCache).toBe(false)
    expect(sorted.rows[0]!.getValue('dept')).toBe('A')
    expect('dept' in origA._valuesCache).toBe(false)
    expect(origA.getValue('dept')).toBe('A')

    // Consistent with canonical pre-sort leafRows
    const sortedALeaves = (
      sorted.rows[0] as Row<typeof groupedSortFeatures, FirstRow> & {
        leafRows?: ReadonlyArray<Row<typeof groupedSortFeatures, FirstRow>>
      }
    ).leafRows!
    expect(sortedALeaves.map((r) => r.original.name)).toEqual(['Carol', 'Dan'])
  })

  it('P1-1.3 (2-level): parent vs sole-child unique order and multi-child order-sensitive aggregations stay consistent across read orders', () => {
    interface MultiLevelRow {
      id: string
      dept: string
      team: string
      name: string
      score: number
    }

    const customMergeOrder = constructAggregationFn<
      typeof groupedSortFeatures,
      MultiLevelRow,
      unknown,
      string
    >({
      aggregate: ({ rows, getValue }) =>
        rows.map((r) => String(getValue(r))).join('|'),
      merge: ({ subRowResults }) => subRowResults.join('::'),
    })

    const customNoMergeOrder = constructAggregationFn<
      typeof groupedSortFeatures,
      MultiLevelRow,
      unknown,
      string
    >({
      aggregate: ({ rows, getValue }) =>
        rows.map((r) => String(getValue(r))).join(','),
    })

    // Part A: Sole-child 2-level group where deepest leaves reorder -> both parent & child clone
    const soleChildData: Array<MultiLevelRow> = [
      { id: 's1', dept: 'A', team: 'T1', name: 'Alice', score: 10 },
      { id: 's2', dept: 'A', team: 'T1', name: 'Zara', score: 50 },
    ]

    for (const readOrder of ['parent-first', 'child-first'] as const) {
      const table = constructTable({
        features: groupedSortFeatures,
        data: soleChildData,
        columns: [
          { id: 'dept', accessorKey: 'dept' },
          { id: 'team', accessorKey: 'team' },
          { id: 'name', accessorKey: 'name', aggregationFn: 'first' },
          { id: 'lastName', accessorKey: 'name', aggregationFn: 'last' },
          { id: 'uniqueName', accessorKey: 'name', aggregationFn: 'unique' },
          {
            id: 'score',
            accessorKey: 'score',
            aggregationFn: 'sum',
            sortFn: 'basic',
          },
        ],
        getRowId: (r) => r.id,
        initialState: {
          grouping: ['dept', 'team'],
          sorting: [{ id: 'score', desc: true }],
        },
      })

      const grouped = table.getGroupedRowModel()
      const sorted = table.getSortedRowModel()
      const sortedParent = sorted.rows[0]!
      const sortedChild = sortedParent.subRows[0]!

      expect(sortedParent).not.toBe(grouped.rows[0])
      expect(sortedChild).not.toBe(grouped.rows[0]!.subRows[0])
      expect(sortedChild.subRows.map((r) => r.original.name)).toEqual([
        'Zara',
        'Alice',
      ])

      let parentUnique: unknown
      let childUnique: unknown
      if (readOrder === 'parent-first') {
        parentUnique = sortedParent.getValue('uniqueName')
        childUnique = sortedChild.getValue('uniqueName')
      } else {
        childUnique = sortedChild.getValue('uniqueName')
        parentUnique = sortedParent.getValue('uniqueName')
      }

      expect(parentUnique, `${readOrder} parent unique`).toEqual([
        'Alice',
        'Zara',
      ])
      expect(childUnique, `${readOrder} child unique`).toEqual([
        'Alice',
        'Zara',
      ])
      expect(sortedParent.getValue('name')).toBe('Alice')
      expect(sortedChild.getValue('name')).toBe('Alice')
      expect(sortedParent.getValue('lastName')).toBe('Zara')
      expect(sortedChild.getValue('lastName')).toBe('Zara')
    }

    // Part B: Multi-child 2-level groups where both sub-groups and leaves reorder
    const multiChildData: Array<MultiLevelRow> = [
      { id: 'm1', dept: 'A', team: 'T1', name: 'Carol', score: 10 },
      { id: 'm2', dept: 'A', team: 'T1', name: 'Dan', score: 50 },
      { id: 'm3', dept: 'A', team: 'T2', name: 'Bob', score: 100 },
      { id: 'm4', dept: 'A', team: 'T2', name: 'Erin', score: 200 },
      { id: 'm5', dept: 'B', team: 'T3', name: 'Alice', score: 1 },
      { id: 'm6', dept: 'B', team: 'T3', name: 'Zara', score: 5 },
    ]

    const makeMultiTable = (sorting: SortingState) =>
      constructTable({
        features: groupedSortFeatures,
        data: multiChildData,
        columns: [
          { id: 'dept', accessorKey: 'dept' },
          { id: 'team', accessorKey: 'team' },
          {
            id: 'firstName',
            accessorKey: 'name',
            aggregationFn: 'first',
            sortFn: 'text',
          },
          { id: 'lastName', accessorKey: 'name', aggregationFn: 'last' },
          { id: 'uniqueName', accessorKey: 'name', aggregationFn: 'unique' },
          {
            id: 'customMerge',
            accessorKey: 'name',
            aggregationFn: customMergeOrder,
          },
          {
            id: 'customNoMerge',
            accessorKey: 'name',
            aggregationFn: customNoMergeOrder,
          },
          {
            id: 'score',
            accessorKey: 'score',
            aggregationFn: 'sum',
            sortFn: 'basic',
          },
        ],
        getRowId: (r) => r.id,
        initialState: { grouping: ['dept', 'team'], sorting },
      })

    // Sort by score desc: all unread order-sensitive columns read after sort
    const scoreTable = makeMultiTable([{ id: 'score', desc: true }])
    const scoreSorted = scoreTable.getSortedRowModel()
    const sortedA = scoreSorted.rows[0]!
    expect(sortedA.id).toBe('dept:A')
    expect(sortedA.subRows.map((r) => r.id)).toEqual([
      'dept:A>team:T2',
      'dept:A>team:T1',
    ])
    expect(sortedA.getValue('firstName')).toBe('Carol')
    expect(sortedA.getValue('lastName')).toBe('Erin')
    expect(sortedA.getValue('uniqueName')).toEqual([
      'Carol',
      'Dan',
      'Bob',
      'Erin',
    ])
    expect(sortedA.getValue('customMerge')).toBe('Carol|Dan::Bob|Erin')
    expect(sortedA.getValue('customNoMerge')).toBe('Carol,Dan,Bob,Erin')

    // Sort by firstName desc: cached during sort, displayed parent order stays valid desc
    const nameTable = makeMultiTable([{ id: 'firstName', desc: true }])
    const nameSorted = nameTable.getSortedRowModel()
    expect(nameSorted.rows.map((r) => r.id)).toEqual(['dept:A', 'dept:B'])
    expect(nameSorted.rows.map((r) => r.getValue('firstName'))).toEqual([
      'Carol',
      'Alice',
    ])
    expect(nameSorted.rows[0]!.getValue('lastName')).toBe('Erin')
    expect(nameSorted.rows[1]!.getValue('lastName')).toBe('Zara')
  })

  it('P1-4.3: preserves lazy rowsById across filtered->sorted, tree->sorted, and grouped->sorted plus lazy cloned leafRows', () => {
    // 1. filtered -> sorted keeps BOTH filteredModel.rowsById and sortedModel.rowsById lazy
    interface FilterSortRow {
      id: string
      group: string
      score: number
    }
    const fsFeatures = testFeatures({
      columnFilteringFeature,
      rowSortingFeature,
      coreRowModel: createCoreRowModel(),
      filteredRowModel: createFilteredRowModel(),
      sortedRowModel: createSortedRowModel(),
      filterFns,
      sortFns,
    })
    const fsData: Array<FilterSortRow> = [
      { id: 'f1', group: 'keep', score: 30 },
      { id: 'f2', group: 'drop', score: 10 },
      { id: 'f3', group: 'keep', score: 5 },
      { id: 'f4', group: 'keep', score: 20 },
    ]
    const fsTable = constructTable({
      features: fsFeatures,
      data: fsData,
      columns: [
        { id: 'group', accessorKey: 'group', filterFn: 'equalsString' },
        { id: 'score', accessorKey: 'score', sortFn: 'basic' },
      ],
      getRowId: (r) => r.id,
      initialState: {
        columnFilters: [{ id: 'group', value: 'keep' }],
        sorting: [{ id: 'score', desc: false }],
      },
    })

    const filteredModel = fsTable.getFilteredRowModel()
    const sortedFilteredModel = fsTable.getSortedRowModel()
    expect(sortedFilteredModel.rows.map((r) => r.id)).toEqual([
      'f3',
      'f4',
      'f1',
    ])
    expect(
      typeof Object.getOwnPropertyDescriptor(filteredModel, 'rowsById')?.get,
      'filteredModel.rowsById stays lazy after sorting',
    ).toBe('function')
    expect(
      typeof Object.getOwnPropertyDescriptor(sortedFilteredModel, 'rowsById')
        ?.get,
      'sortedModel.rowsById stays lazy until accessed',
    ).toBe('function')

    // Materialize rowsById on read and confirm consistency
    for (const row of sortedFilteredModel.flatRows) {
      expect(sortedFilteredModel.rowsById[row.id]).toBe(row)
    }
    expect(sortedFilteredModel.rowsById).toBe(filteredModel.rowsById)

    // 2. tree -> sorted (both single-root len === 1 and multi-root len > 1)
    interface TreeLazyRow {
      id: string
      score: number
      subRows?: Array<TreeLazyRow>
    }
    const treeCases: ReadonlyArray<Array<TreeLazyRow>> = [
      [
        {
          id: 'solo-p',
          score: 10,
          subRows: [
            { id: 'solo-c1', score: 50 },
            { id: 'solo-c2', score: 5 },
          ],
        },
      ],
      [
        {
          id: 'p2',
          score: 20,
          subRows: [
            { id: 'c2a', score: 40 },
            { id: 'c2b', score: 10 },
          ],
        },
        {
          id: 'p1',
          score: 5,
          subRows: [
            { id: 'c1a', score: 99 },
            { id: 'c1b', score: 1 },
          ],
        },
      ],
    ]

    for (const treeData of treeCases) {
      const treeTable = constructTable({
        features: sortFeatures,
        data: treeData,
        columns: [{ id: 'score', accessorKey: 'score', sortFn: 'basic' }],
        getRowId: (r) => r.id,
        getSubRows: (r) => r.subRows,
        initialState: { sorting: [{ id: 'score', desc: false }] },
      })

      const preSorted = treeTable.getPreSortedRowModel()
      const sortedTree = treeTable.getSortedRowModel()

      expect(
        typeof Object.getOwnPropertyDescriptor(sortedTree, 'rowsById')?.get,
        'tree sortedModel.rowsById stays lazy before access',
      ).toBe('function')

      // Read sortedTree.rowsById: must return cloned parents while leaving preSorted.rowsById unmutated
      for (const row of sortedTree.flatRows) {
        expect(sortedTree.rowsById[row.id]).toBe(row)
      }
      for (const origParent of preSorted.rows) {
        expect(preSorted.rowsById[origParent.id]).toBe(origParent)
        expect(sortedTree.rowsById[origParent.id]).not.toBe(origParent)
      }
    }

    // 3. grouped -> sorted keeps grouped.flatRows, grouped.rowsById, sorted.rowsById,
    //    AND cloned/original group leafRows completely lazy!
    interface GroupLazyRow {
      id: string
      region: string
      dept: string
      val: number
    }
    const groupLazyData: Array<GroupLazyRow> = [
      { id: 'g1', region: 'EU', dept: 'Eng', val: 10 },
      { id: 'g2', region: 'EU', dept: 'Eng', val: 30 },
      { id: 'g3', region: 'EU', dept: 'Ops', val: 100 },
      { id: 'g4', region: 'US', dept: 'Eng', val: 5 },
      { id: 'g5', region: 'US', dept: 'Ops', val: 500 },
    ]
    const groupLazyTable = constructTable({
      features: groupedSortFeatures,
      data: groupLazyData,
      columns: [
        { id: 'region', accessorKey: 'region' },
        { id: 'dept', accessorKey: 'dept' },
        {
          id: 'val',
          accessorKey: 'val',
          aggregationFn: 'sum',
          sortFn: 'basic',
        },
      ],
      getRowId: (r) => r.id,
      initialState: {
        grouping: ['region', 'dept'],
        sorting: [{ id: 'val', desc: true }],
      },
    })

    const groupedModel = groupLazyTable.getGroupedRowModel()
    const sortedGroupedModel = groupLazyTable.getSortedRowModel()

    expect(
      typeof Object.getOwnPropertyDescriptor(groupedModel, 'flatRows')?.get,
      'groupedModel.flatRows stays lazy after sorting',
    ).toBe('function')
    expect(
      typeof Object.getOwnPropertyDescriptor(groupedModel, 'rowsById')?.get,
      'groupedModel.rowsById stays lazy after sorting',
    ).toBe('function')
    expect(
      typeof Object.getOwnPropertyDescriptor(sortedGroupedModel, 'rowsById')
        ?.get,
      'sortedGroupedModel.rowsById stays lazy before access',
    ).toBe('function')

    const sortedUS = sortedGroupedModel.rows[0]!
    const sortedEU = sortedGroupedModel.rows[1]!
    const sortedEUEng = sortedEU.subRows[1]!
    const origEU = groupedModel.rows[0]!
    const origUS = groupedModel.rows[1]!
    const origEUEng = origEU.subRows[0]!

    const isLazyProtoProp = (obj: object, key: string): boolean => {
      if (Object.hasOwn(obj, key)) return false
      let proto: object | null = Object.getPrototypeOf(obj)
      while (proto) {
        const desc = Object.getOwnPropertyDescriptor(proto, key)
        if (desc) return typeof desc.get === 'function'
        proto = Object.getPrototypeOf(proto)
      }
      return false
    }

    // Check lazy descriptors BEFORE any Vitest object inspection (e.g. expect(obj).not.toBe(other))
    for (const [label, grp] of [
      ['sortedUS', sortedUS],
      ['sortedEU', sortedEU],
      ['sortedEUEng', sortedEUEng],
      ['origUS', origUS],
      ['origEU', origEU],
      ['origEUEng', origEUEng],
    ] as const) {
      expect(
        isLazyProtoProp(grp, 'leafRows'),
        `${label} (${grp.id}) leafRows stays lazy`,
      ).toBe(true)
    }

    expect(sortedUS.id).toBe('region:US')
    expect(sortedEU.id).toBe('region:EU')
    expect(sortedEUEng.id).toBe('region:EU>dept:Eng')
    expect(sortedUS !== origUS).toBe(true)
    expect(sortedEU !== origEU).toBe(true)
    expect(sortedEUEng !== origEUEng).toBe(true)

    // Overwriting cloned leafRows must not touch original group's lazy leafRows
    ;(
      sortedUS as Row<typeof groupedSortFeatures, GroupLazyRow> & {
        leafRows?: Array<Row<typeof groupedSortFeatures, GroupLazyRow>>
      }
    ).leafRows = []
    expect(
      isLazyProtoProp(origUS, 'leafRows'),
      'origUS.leafRows stays lazy after cloned setter',
    ).toBe(true)

    // Reading cloned leafRows returns canonical pre-sort leaves
    const euLeaves = (
      sortedEU as Row<typeof groupedSortFeatures, GroupLazyRow> & {
        leafRows?: ReadonlyArray<Row<typeof groupedSortFeatures, GroupLazyRow>>
      }
    ).leafRows!
    expect(euLeaves.map((r) => r.id)).toEqual(['g1', 'g2', 'g3'])
    const euEngLeaves = (
      sortedEUEng as Row<typeof groupedSortFeatures, GroupLazyRow> & {
        leafRows?: ReadonlyArray<Row<typeof groupedSortFeatures, GroupLazyRow>>
      }
    ).leafRows!
    expect(euEngLeaves.map((r) => r.id)).toEqual(['g1', 'g2'])

    // Materializing sorted rowsById yields cloned groups while leaving grouped.rowsById unmutated
    for (const row of sortedGroupedModel.flatRows) {
      expect(sortedGroupedModel.rowsById[row.id]).toBe(row)
    }
    expect(groupedModel.rowsById['region:EU']).toBe(origEU)
    expect(sortedGroupedModel.rowsById['region:EU']).toBe(sortedEU)
    expect(groupedModel.rowsById['region:EU>dept:Eng']).toBe(origEUEng)
    expect(sortedGroupedModel.rowsById['region:EU>dept:Eng']).toBe(sortedEUEng)
  })

  it('P2 single-col raw custom sortFn fast path matches asc/desc/invertSorting, non-monotonic & duplicate row.index ties, trees, and multi-col fallback', () => {
    interface RawCustomRow {
      id: string
      weight: number
      tie: number
      subRows?: Array<RawCustomRow>
    }

    const rawSortFn: SortFn<SortFeatures, RawCustomRow> = (rowA, rowB) =>
      rowA.original.weight - rowB.original.weight

    // 1. Non-monotonic row.index + asc/desc x invertSorting matrix
    const baseData: Array<RawCustomRow> = [
      { id: 'r0', weight: 20, tie: 2 },
      { id: 'r1', weight: 10, tie: 1 },
      { id: 'r2', weight: 20, tie: 0 },
      { id: 'r3', weight: 30, tie: 3 },
      { id: 'r4', weight: 10, tie: 4 },
    ]
    const nonMonoOrder = [4, 2, 3, 0, 1] as const

    const createReorderedFilter =
      (duplicateIndices: boolean) =>
      <TFeatures extends TableFeatures, TData extends RowData>() =>
      (table: Table<TFeatures, TData>) =>
      (): RowModel<TFeatures, TData> => {
        const core = table.getCoreRowModel()
        const reordered = nonMonoOrder.map((idx) => {
          const base = core.rows[idx]!
          if (!duplicateIndices) return base
          const clone = Object.create(Object.getPrototypeOf(base)) as Row<
            TFeatures,
            TData
          >
          Object.assign(clone, base, { index: 0 })
          return clone
        })
        return {
          rows: reordered,
          flatRows: reordered.slice(),
          rowsById: core.rowsById,
        }
      }

    for (const duplicateIndices of [false, true]) {
      const customFeatures = testFeatures({
        columnFilteringFeature,
        rowSortingFeature,
        coreRowModel: createCoreRowModel(),
        filteredRowModel: createReorderedFilter(duplicateIndices)(),
        sortedRowModel: createSortedRowModel(),
        filterFns,
        sortFns,
      })

      for (const invertSorting of [false, true]) {
        const table = constructTable({
          features: customFeatures,
          data: baseData,
          columns: [
            {
              id: 'weight',
              accessorKey: 'weight',
              sortFn: rawSortFn as unknown as SortFn<
                typeof customFeatures,
                RawCustomRow
              >,
              sortUndefined: false,
              invertSorting,
            },
            { id: 'tie', accessorKey: 'tie', sortFn: 'basic' },
          ],
          getRowId: (r) => r.id,
        })

        for (const desc of [false, true]) {
          const dir = (desc ? -1 : 1) * (invertSorting ? -1 : 1)
          const expectedIds = nonMonoOrder
            .map((origIdx) => ({
              row: baseData[origIdx]!,
              index: duplicateIndices ? 0 : origIdx,
            }))
            .sort((a, b) => {
              const r = a.row.weight - b.row.weight
              return r !== 0 ? r * dir : a.index - b.index
            })
            .map((e) => e.row.id)

          table.setSorting([{ id: 'weight', desc }])
          const sorted = table.getSortedRowModel()
          expect(
            sorted.rows.map((r) => r.id),
            `dup=${duplicateIndices} inv=${invertSorting} desc=${desc}`,
          ).toEqual(expectedIds)
          expect(sorted.flatRows).not.toBe(sorted.rows)
          expect(sorted.flatRows.map((r) => r.id)).toEqual(expectedIds)

          // Multi-column with col0 raw custom (sortUndefined: false) + col1 basic still breaks ties via col1
          table.setSorting([
            { id: 'weight', desc },
            { id: 'tie', desc: false },
          ])
          const expectedMulti = nonMonoOrder
            .map((origIdx) => ({
              row: baseData[origIdx]!,
              index: duplicateIndices ? 0 : origIdx,
            }))
            .sort((a, b) => {
              const r1 = a.row.weight - b.row.weight
              if (r1 !== 0) return r1 * dir
              const r2 = a.row.tie - b.row.tie
              return r2 !== 0 ? r2 : a.index - b.index
            })
            .map((e) => e.row.id)
          expect(
            table.getSortedRowModel().rows.map((r) => r.id),
            `multi dup=${duplicateIndices} inv=${invertSorting} desc=${desc}`,
          ).toEqual(expectedMulti)
        }
      }
    }

    // 2. Recursive tree sorting with single-col raw custom sortFn (sortUndefined: false)
    const treeData: Array<RawCustomRow> = [
      {
        id: 'p-hi',
        weight: 50,
        tie: 0,
        subRows: [
          { id: 'c2', weight: 30, tie: 0 },
          { id: 'c1', weight: 10, tie: 0 },
        ],
      },
      {
        id: 'p-lo',
        weight: 10,
        tie: 0,
        subRows: [
          { id: 'c4', weight: 90, tie: 0 },
          { id: 'c3', weight: 5, tie: 0 },
        ],
      },
    ]

    const treeTable = constructTable({
      features: sortFeatures,
      data: treeData,
      columns: [
        {
          id: 'weight',
          accessorKey: 'weight',
          sortFn: rawSortFn,
          sortUndefined: false,
        },
      ],
      getRowId: (r) => r.id,
      getSubRows: (r) => r.subRows,
      initialState: { sorting: [{ id: 'weight', desc: false }] },
    })

    const preSorted = treeTable.getPreSortedRowModel()
    const sortedTree = treeTable.getSortedRowModel()
    expect(sortedTree.rows.map((r) => r.id)).toEqual(['p-lo', 'p-hi'])
    expect(sortedTree.rows[0]!.subRows.map((r) => r.id)).toEqual(['c3', 'c4'])
    expect(sortedTree.rows[1]!.subRows.map((r) => r.id)).toEqual(['c1', 'c2'])
    expect(sortedTree.flatRows.map((r) => r.id)).toEqual([
      'p-lo',
      'c3',
      'c4',
      'p-hi',
      'c1',
      'c2',
    ])
    expect(
      typeof Object.getOwnPropertyDescriptor(sortedTree, 'rowsById')?.get,
    ).toBe('function')
    for (const row of sortedTree.flatRows) {
      expect(sortedTree.rowsById[row.id]).toBe(row)
    }
    expect(preSorted.rows[0]!.subRows.map((r) => r.id)).toEqual(['c2', 'c1'])
  })
})

// ---------------------------------------------------------------------------
// 9. PR-4b Scope 1: Lazy flatRows on flatFastPath & Bounded 256-Cap lowerCache
// ---------------------------------------------------------------------------

describe('PR-4b Scope 1: lazy flatRows & bounded lowerCache sort parity', () => {
  it('attaches lazy enumerable flatRows on flatFastPath (multi-row, 1-row, raw custom) while keeping DFS flatRows on trees', () => {
    interface FlatLazyRow {
      id: string
      label: string
      weight: number
      subRows?: Array<FlatLazyRow>
    }

    const assertLazyFlatModel = (
      model: RowModel<SortFeatures, FlatLazyRow>,
      expectedIds: ReadonlyArray<string>,
      label: string,
    ) => {
      // Enumerable & lazy BEFORE first access
      expect(Object.keys(model), `${label} Object.keys`).toContain('flatRows')
      expect(
        typeof Object.getOwnPropertyDescriptor(model, 'flatRows')?.get,
        `${label} flatRows getter defined`,
      ).toBe('function')
      expect(model.rows.map((r) => r.id), `${label} rows order`).toEqual(
        expectedIds,
      )

      // First read materializes an unaliased copy and caches it
      const firstFlat = model.flatRows
      const secondFlat = model.flatRows
      expect(firstFlat !== model.rows, `${label} unaliased`).toBe(true)
      expect(firstFlat === secondFlat, `${label} cached ref`).toBe(true)
      expect(
        Object.getOwnPropertyDescriptor(model, 'flatRows')?.get,
        `${label} memoized to data prop`,
      ).toBeUndefined()
      expect(firstFlat.map((r) => r.id), `${label} flatRows ids`).toEqual(
        expectedIds,
      )
    }

    // 1. Multi-row flat built-in sort
    const flatTable = constructTable({
      features: sortFeatures,
      data: [
        { id: 'r2', label: 'item10', weight: 20 },
        { id: 'r0', label: 'item2', weight: 10 },
        { id: 'r1', label: 'Item1', weight: 30 },
      ],
      columns: [
        { id: 'label', accessorKey: 'label', sortFn: 'alphanumeric' },
        {
          id: 'weight',
          accessorKey: 'weight',
          sortFn: (a, b) => a.original.weight - b.original.weight,
          sortUndefined: false,
        },
      ],
      getRowId: (r) => r.id,
      initialState: { sorting: [{ id: 'label', desc: false }] },
    })

    assertLazyFlatModel(
      flatTable.getSortedRowModel(),
      ['r1', 'r0', 'r2'],
      'flat multi-row built-in',
    )

    // 2. Single-col raw custom sortFn flat fast path
    flatTable.setSorting([{ id: 'weight', desc: true }])
    assertLazyFlatModel(
      flatTable.getSortedRowModel(),
      ['r1', 'r2', 'r0'],
      'flat raw custom sortFn',
    )

    // 3. Single-row flat table (len === 1)
    const singleTable = constructTable({
      features: sortFeatures,
      data: [{ id: 'solo', label: 'Only', weight: 1 }],
      columns: [{ id: 'label', accessorKey: 'label', sortFn: 'text' }],
      getRowId: (r) => r.id,
      initialState: { sorting: [{ id: 'label', desc: false }] },
    })
    assertLazyFlatModel(
      singleTable.getSortedRowModel(),
      ['solo'],
      'flat single-row',
    )

    // 4. Nested subRows tree keeps accurate DFS flatRows
    const treeTable = constructTable({
      features: sortFeatures,
      data: [
        {
          id: 'p2',
          label: 'B',
          weight: 2,
          subRows: [
            { id: 'c2', label: 'Z', weight: 2 },
            { id: 'c1', label: 'A', weight: 1 },
          ],
        },
        { id: 'p1', label: 'A', weight: 1 },
      ],
      columns: [{ id: 'label', accessorKey: 'label', sortFn: 'text' }],
      getRowId: (r) => r.id,
      getSubRows: (r) => r.subRows,
      initialState: { sorting: [{ id: 'label', desc: false }] },
    })
    const treeSorted = treeTable.getSortedRowModel()
    expect(treeSorted.rows.map((r) => r.id)).toEqual(['p1', 'p2'])
    expect(treeSorted.flatRows.map((r) => r.id)).toEqual([
      'p1',
      'p2',
      'c1',
      'c2',
    ])
  })

  it('matches oracle bit-for-bit across low-cardinality Unicode and >256 high-cardinality saturation for CI & CS built-in string sorts', () => {
    interface StringCacheRow {
      id: string
      lowCard: unknown
      lowRole: unknown
      highCard: unknown
    }

    // Low-cardinality vocab (<= 20 distinct values) packed with tricky Unicode + non-strings
    const lowVocab: ReadonlyArray<unknown> = [
      'İ',
      'i\u0307',
      'ı',
      'I',
      'i',
      'aΣ~',
      'aΣa',
      'ß',
      'ẞ',
      'K',
      'k',
      '中文2',
      '中文10',
      'É',
      'é',
      '😀2',
      '😀10',
      42,
      NaN,
      Infinity,
      null,
      undefined,
    ]
    const roleVocab: ReadonlyArray<string> = [
      'Admin',
      'admin',
      'Éditor',
      'editor',
      'İntern',
      'intern',
    ]

    const lowData: Array<StringCacheRow> = Array.from({ length: 88 }, (_, i) => ({
      id: `lc-${i}`,
      lowCard: lowVocab[i % lowVocab.length],
      lowRole: roleVocab[(i * 3) % roleVocab.length],
      highCard: `unused-${i}`,
    }))

    // High-cardinality dataset (340 rows crossing the 256 lowerCache saturation cap)
    // mixes ASCII, tricky Unicode, and repeats both BEFORE and AFTER index 256.
    const unicodeTags = ['İ', 'ı', 'aΣ~', 'aΣa', 'ß', 'ẞ', 'K', 'É', '中文', '😀']
    const highData: Array<StringCacheRow> = Array.from(
      { length: 340 },
      (_, i) => {
        let val: unknown
        if (i === 10 || i === 290) {
          val = 'Repeat_İ_10'
        } else if (i === 20 || i === 300) {
          val = 'repeat_i\u0307_2'
        } else if (i === 260) {
          val = undefined
        } else if (i === 265) {
          val = NaN
        } else if (i === 270) {
          val = 100
        } else {
          const u = unicodeTags[i % unicodeTags.length]!
          const num = (i * 37) % 1000
          val = i % 2 === 0 ? `${u}Item${num}` : `ITEM_${u}_${num}`
        }
        return {
          id: `hc-${i}`,
          lowCard: lowVocab[i % lowVocab.length],
          lowRole: roleVocab[i % roleVocab.length],
          highCard: val,
        }
      },
    )

    const strategies = [
      'alphanumeric',
      'text',
      'alphanumericCaseSensitive',
      'textCaseSensitive',
    ] as const

    for (const [datasetLabel, data, field] of [
      ['low-cardinality', lowData, 'lowCard'],
      ['high-cardinality >256', highData, 'highCard'],
    ] as const) {
      const indexed = data.map((row, index) => ({ row, index }))

      for (const strategy of strategies) {
        const table = constructTable({
          features: sortFeatures,
          data,
          columns: [
            {
              id: 'target',
              accessorKey: field,
              sortFn: strategy,
              sortUndefined: 1,
            },
            {
              id: 'role',
              accessorKey: 'lowRole',
              sortFn: strategy,
              sortUndefined: 1,
            },
          ],
          getRowId: (r) => r.id,
        })

        const specsById: Record<string, RefSortColumnSpec<StringCacheRow>> = {
          target: {
            id: 'target',
            strategy,
            getValue: (r) => r[field],
            sortUndefined: 1,
            invertSorting: false,
          },
          role: {
            id: 'role',
            strategy,
            getValue: (r) => r.lowRole,
            sortUndefined: 1,
            invertSorting: false,
          },
        }

        const sortConfigs: ReadonlyArray<SortingState> = [
          [{ id: 'target', desc: false }],
          [{ id: 'target', desc: true }],
          [
            { id: 'target', desc: false },
            { id: 'role', desc: true },
          ],
          [
            { id: 'target', desc: true },
            { id: 'role', desc: false },
          ],
        ]

        for (const sorting of sortConfigs) {
          table.setSorting(sorting)
          const actualIds = table.getSortedRowModel().rows.map((r) => r.id)
          const expectedIds = refSortRowRecords(indexed, sorting, specsById)
          expect(
            actualIds,
            `${datasetLabel} ${strategy} ${JSON.stringify(sorting)}`,
          ).toEqual(expectedIds)
        }
      }
    }
  })

  it('invalidates lowerCache-backed keys cleanly on data, columns, defaultColumn, and stock .resolveDataValue mutations', () => {
    interface InvalRow {
      id: string
      a: string
      b: string
    }

    const data1: Array<InvalRow> = [
      { id: 'r0', a: 'Beta', b: 'item10' },
      { id: 'r1', a: 'alpha', b: 'item2' },
      { id: 'r2', a: 'Gamma', b: 'item1' },
    ]
    const data2: Array<InvalRow> = [
      { id: 'r0', a: 'Zulu', b: 'item1' },
      { id: 'r1', a: 'Mike', b: 'item10' },
      { id: 'r2', a: 'Alpha', b: 'item2' },
    ]

    const baseCols: Array<ColumnDef<SortFeatures, InvalRow, unknown>> = [
      { id: 'label', accessorKey: 'a', sortFn: 'text' },
      { id: 'code', accessorKey: 'b', sortFn: 'alphanumeric' },
    ]

    const table = constructTable({
      features: sortFeatures,
      data: data1,
      columns: baseCols,
      getRowId: (r) => r.id,
      initialState: { sorting: [{ id: 'label', desc: false }] },
    })

    // 1. Initial warm sort on plain accessorKey 'label' ('alpha' < 'beta' < 'gamma')
    expect(table.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'r1',
      'r0',
      'r2',
    ])

    // 2. Replace data reference -> must reflect data2 ('alpha' < 'mike' < 'zulu')
    table.setOptions((prev) => ({ ...prev, data: data2 }))
    expect(table.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'r2',
      'r1',
      'r0',
    ])

    // 3. Swap columns accessorKey -> sort 'label' by field 'b' ('item1' < 'item10' < 'item2' lexicographically)
    table.setOptions((prev) => ({
      ...prev,
      columns: [
        { id: 'label', accessorKey: 'b', sortFn: 'text' },
        { id: 'code', accessorKey: 'a', sortFn: 'alphanumeric' },
      ],
    }))
    expect(table.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'r0',
      'r1',
      'r2',
    ])

    // 4. Warm 'code' via defaultColumn ('item1' < 'item2' < 'item10'), then swap defaultColumn -> field 'a'
    const defaultColTable = constructTable({
      features: sortFeatures,
      data: data2,
      columns: [{ id: 'code', header: 'Code', sortFn: 'alphanumeric' }],
      defaultColumn: { accessorFn: (r: InvalRow) => r.b },
      getRowId: (r) => r.id,
      initialState: { sorting: [{ id: 'code', desc: false }] },
    })
    expect(defaultColTable.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'r0',
      'r2',
      'r1',
    ])
    defaultColTable.setOptions((prev) => ({
      ...prev,
      defaultColumn: { accessorFn: (r: InvalRow) => r.a },
    }))
    expect(defaultColTable.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'r2',
      'r1',
      'r0',
    ])

    // 5. Post-creation mutation of stock sortFn_alphanumeric.resolveDataValue and sortFn_text.resolveDataValue
    const origAlphaResolve = sortFn_alphanumeric.resolveDataValue
    const origTextResolve = sortFn_text.resolveDataValue
    try {
      const mutData = [
        { id: 'm0', a: 'x3', b: 'c' },
        { id: 'm1', a: 'a9', b: 'a' },
        { id: 'm2', a: 'z1', b: 'b' },
      ]
      const mutTable = constructTable({
        features: sortFeatures,
        data: mutData,
        columns: [
          { id: 'a', accessorKey: 'a', sortFn: 'alphanumeric' },
          { id: 'b', accessorKey: 'b', sortFn: 'text' },
        ],
        getRowId: (r) => r.id,
        initialState: { sorting: [{ id: 'a', desc: false }] },
      })
      // Stock alphanumeric on 'a': 'a9' (m1) < 'x3' (m0) < 'z1' (m2)
      expect(mutTable.getSortedRowModel().rows.map((r) => r.id)).toEqual([
        'm1',
        'm0',
        'm2',
      ])

      // Mutate stock resolveDataValue to sort by trailing digit ('1', '3', '9')
      sortFn_alphanumeric.resolveDataValue = (v: unknown) => String(v).slice(1)
      mutTable.setSorting([{ id: 'a', desc: true }])
      expect(mutTable.getSortedRowModel().rows.map((r) => r.id)).toEqual([
        'm1',
        'm0',
        'm2',
      ])
      mutTable.setSorting([{ id: 'a', desc: false }])
      expect(mutTable.getSortedRowModel().rows.map((r) => r.id)).toEqual([
        'm2',
        'm0',
        'm1',
      ])

      // Warm stock text on 'b': 'a' (m1) < 'b' (m2) < 'c' (m0)
      mutTable.setSorting([{ id: 'b', desc: false }])
      expect(mutTable.getSortedRowModel().rows.map((r) => r.id)).toEqual([
        'm1',
        'm2',
        'm0',
      ])
      // Mutate stock sortFn_text.resolveDataValue to map 'a'->'z', 'b'->'m', 'c'->'a'
      sortFn_text.resolveDataValue = (v: unknown) =>
        v === 'a' ? 'z' : v === 'b' ? 'm' : 'a'
      mutTable.setSorting([{ id: 'b', desc: true }])
      expect(mutTable.getSortedRowModel().rows.map((r) => r.id)).toEqual([
        'm1',
        'm2',
        'm0',
      ])
      mutTable.setSorting([{ id: 'b', desc: false }])
      expect(mutTable.getSortedRowModel().rows.map((r) => r.id)).toEqual([
        'm0',
        'm2',
        'm1',
      ])
    } finally {
      sortFn_alphanumeric.resolveDataValue = origAlphaResolve
      sortFn_text.resolveDataValue = origTextResolve
    }
  })
})
