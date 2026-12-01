import { describe, expect, it, vi } from 'vitest'
import {
  aggregationFn_count,
  aggregationFn_extent,
  aggregationFn_first,
  aggregationFn_last,
  aggregationFn_mean,
  aggregationFn_median,
  aggregationFn_sum,
  aggregationFn_unique,
  aggregationFns,
  columnFilteringFeature,
  columnGroupingFeature,
  columnVisibilityFeature,
  constructAggregationFn,
  constructTable,
  createCoreRowModel,
  createExpandedRowModel,
  createFilteredRowModel,
  createGroupedRowModel,
  createPaginatedRowModel,
  createSortedRowModel,
  filterFns,
  globalFilteringFeature,
  rowAggregationFeature,
  rowExpandingFeature,
  rowPaginationFeature,
  rowSortingFeature,
  sortFns,
} from '../../src'
import { testFeatures } from '../fixtures/features'
import type {
  AggregationContext,
  AggregationFnDef,
  AggregationMergeContext,
  ColumnDef,
  GroupingColumnMode,
  GroupingState,
  Row,
  RowData,
  RowModel,
  Table,
  TableFeature,
  TableFeatures,
} from '../../src'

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
// Feature Bundles & Strictly Typed Helpers
// ---------------------------------------------------------------------------

const groupAggFeatures = testFeatures({
  columnFilteringFeature,
  columnGroupingFeature,
  columnVisibilityFeature,
  rowAggregationFeature,
  coreRowModel: createCoreRowModel(),
  filteredRowModel: createFilteredRowModel(),
  groupedRowModel: createGroupedRowModel(),
  filterFns,
  aggregationFns,
})

type GroupAggFeatures = typeof groupAggFeatures

type GroupedRowWithLeaves<
  TFeatures extends TableFeatures,
  TData extends RowData,
> = Row<TFeatures, TData> & {
  leafRows?: ReadonlyArray<Row<TFeatures, TData>>
}

interface DirectRow {
  id: string
  value: unknown
}

function makeDirectAggContext(
  values: ReadonlyArray<unknown>,
): AggregationContext<GroupAggFeatures, DirectRow, unknown> {
  const rows = values.map((value, index) => ({
    id: `direct-${index}`,
    original: { id: `direct-${index}`, value },
    getValue: () => value,
  }))
  return {
    column: { id: 'value' },
    columnId: 'value',
    maxDepth: 0,
    getValue: (row: { getValue: (colId: string) => unknown }) =>
      row.getValue('value'),
    rows,
    table: {},
  } as unknown as AggregationContext<GroupAggFeatures, DirectRow, unknown>
}

function makeDirectMergeContext<TResult>(
  subRowResults: ReadonlyArray<TResult>,
): AggregationMergeContext<GroupAggFeatures, DirectRow, unknown, TResult> {
  return {
    ...makeDirectAggContext([]),
    subRowResults,
    subRows: [],
  } as unknown as AggregationMergeContext<
    GroupAggFeatures,
    DirectRow,
    unknown,
    TResult
  >
}

// ---------------------------------------------------------------------------
// Independent Brute-Force Grouping & Aggregation Reference Oracle
// ---------------------------------------------------------------------------

type RangeValue = Date | number

function isValidDate(value: unknown): value is Date {
  return value instanceof Date && !Number.isNaN(value.getTime())
}

function getRangeKind(value: unknown): 'date' | 'number' | undefined {
  if (typeof value === 'number') return 'number'
  if (isValidDate(value)) return 'date'
  return undefined
}

function toRangeNumber(value: RangeValue): number {
  return value instanceof Date ? value.getTime() : value
}

function refSum(values: ReadonlyArray<unknown>): number {
  let sum = 0
  for (let i = 0; i < values.length; i++) {
    const v = values[i]
    sum += typeof v === 'number' ? v : 0
  }
  return sum
}

function refMin(values: ReadonlyArray<unknown>): RangeValue | undefined {
  let kind: 'date' | 'number' | undefined
  let result: RangeValue | undefined
  let resultNum = 0
  for (let i = 0; i < values.length; i++) {
    const v = values[i]
    const vKind = getRangeKind(v)
    if (!vKind || (kind !== undefined && vKind !== kind)) continue
    const vNum = toRangeNumber(v as RangeValue)
    if (kind === undefined) {
      kind = vKind
      result = v as RangeValue
      resultNum = vNum
    } else if (vNum - resultNum < 0) {
      result = v as RangeValue
      resultNum = vNum
    }
  }
  return result
}

function refMax(values: ReadonlyArray<unknown>): RangeValue | undefined {
  let kind: 'date' | 'number' | undefined
  let result: RangeValue | undefined
  let resultNum = 0
  for (let i = 0; i < values.length; i++) {
    const v = values[i]
    const vKind = getRangeKind(v)
    if (!vKind || (kind !== undefined && vKind !== kind)) continue
    const vNum = toRangeNumber(v as RangeValue)
    if (kind === undefined) {
      kind = vKind
      result = v as RangeValue
      resultNum = vNum
    } else if (vNum - resultNum > 0) {
      result = v as RangeValue
      resultNum = vNum
    }
  }
  return result
}

function refExtent(
  values: ReadonlyArray<unknown>,
): [RangeValue | undefined, RangeValue | undefined] {
  let kind: 'date' | 'number' | undefined
  let min: RangeValue | undefined
  let max: RangeValue | undefined
  let minNum = 0
  let maxNum = 0
  for (let i = 0; i < values.length; i++) {
    const v = values[i]
    const vKind = getRangeKind(v)
    if (!vKind || (kind !== undefined && vKind !== kind)) continue
    const vNum = toRangeNumber(v as RangeValue)
    if (kind === undefined) {
      kind = vKind
      min = max = v as RangeValue
      minNum = maxNum = vNum
    } else {
      if (vNum - minNum < 0) {
        min = v as RangeValue
        minNum = vNum
      }
      if (vNum - maxNum > 0) {
        max = v as RangeValue
        maxNum = vNum
      }
    }
  }
  if (kind === undefined) return [undefined, undefined]
  return [min, max]
}

function refMean(values: ReadonlyArray<unknown>): number | undefined {
  let count = 0
  let sum = 0
  for (let i = 0; i < values.length; i++) {
    const v = values[i]
    if (v == null || typeof v === 'symbol' || typeof v === 'bigint') continue
    const num = typeof v === 'number' ? v : Number(v)
    if (!Number.isNaN(num)) {
      count++
      sum += num
    }
  }
  return count ? sum / count : undefined
}

function refNaiveMedian(values: ReadonlyArray<unknown>): number | undefined {
  const nums: Array<number> = []
  for (let i = 0; i < values.length; i++) {
    const v = values[i]
    if (typeof v === 'number' && !Number.isNaN(v)) {
      nums.push(v)
    }
  }
  if (!nums.length) return undefined
  nums.sort((a, b) => a - b)
  const mid = Math.floor(nums.length / 2)
  return nums.length % 2 ? nums[mid] : (nums[mid - 1]! + nums[mid]!) / 2
}

function refUnique(values: ReadonlyArray<unknown>): Array<unknown> {
  return Array.from(new Set(values))
}

function refUniqueCount(values: ReadonlyArray<unknown>): number {
  return new Set(values).size
}

function refCount(values: ReadonlyArray<unknown>): number {
  return values.length
}

function assertScalarEqual(
  actual: unknown,
  expected: unknown,
  label: string,
  floatTolerance = 0,
): void {
  if (expected instanceof Date && actual instanceof Date) {
    expect(actual.getTime(), label).toBe(expected.getTime())
    return
  }
  if (typeof expected === 'number' && typeof actual === 'number') {
    if (Number.isNaN(expected)) {
      expect(Number.isNaN(actual), `${label} expected NaN`).toBe(true)
      return
    }
    if (floatTolerance > 0) {
      expect(Math.abs(actual - expected), label).toBeLessThanOrEqual(
        floatTolerance,
      )
      return
    }
    // Treat +0 and -0 as numerically equal
    expect(actual === expected, `${label}: ${actual} vs ${expected}`).toBe(true)
    return
  }
  expect(actual, label).toEqual(expected)
}

function assertExtentEqual(
  actual: unknown,
  expected: [RangeValue | undefined, RangeValue | undefined],
  label: string,
): void {
  expect(Array.isArray(actual), `${label} isArray`).toBe(true)
  const pair = actual as ReadonlyArray<unknown>
  expect(pair.length, `${label} length`).toBe(2)
  assertScalarEqual(pair[0], expected[0], `${label}[0]`)
  assertScalarEqual(pair[1], expected[1], `${label}[1]`)
}

function assertUniqueSetEqual(
  actual: unknown,
  expected: ReadonlyArray<unknown>,
  label: string,
  requireExactOrder: boolean,
): void {
  expect(Array.isArray(actual), `${label} isArray`).toBe(true)
  const arr = actual as ReadonlyArray<unknown>
  expect(arr.length, `${label} length`).toBe(expected.length)
  const actualSet = new Set(arr)
  expect(actualSet.size, `${label} no duplicates`).toBe(arr.length)
  const expectedSet = new Set(expected)
  expect(actualSet.size, `${label} distinct size`).toBe(expectedSet.size)
  for (const val of expectedSet) {
    expect(actualSet.has(val), `${label} missing ${String(val)}`).toBe(true)
  }
  if (requireExactOrder) {
    expect(arr, `${label} exact order`).toEqual(expected)
  }
}

interface RefGroupNode<TRow extends { id: string }> {
  id: string
  depth: number
  parentId: string | undefined
  groupingColumnId: string
  groupingValue: string
  rows: Array<TRow>
  subGroups: Array<RefGroupNode<TRow>>
}

function refBuildGroupTree<TRow extends { id: string }>(
  rows: ReadonlyArray<TRow>,
  grouping: ReadonlyArray<string>,
  getGroupKey: (row: TRow, colId: string, index: number) => unknown,
  depth = 0,
  parentId?: string,
): Array<RefGroupNode<TRow>> {
  const colId = grouping[depth]!
  const map = new Map<string, Array<TRow>>()
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!
    const key = `${getGroupKey(row, colId, i)}`
    let bucket = map.get(key)
    if (!bucket) {
      bucket = []
      map.set(key, bucket)
    }
    bucket.push(row)
  }

  const nodes: Array<RefGroupNode<TRow>> = []
  for (const [groupingValue, groupRows] of map.entries()) {
    const id = parentId
      ? `${parentId}>${colId}:${groupingValue}`
      : `${colId}:${groupingValue}`
    const subGroups =
      depth + 1 < grouping.length
        ? refBuildGroupTree(groupRows, grouping, getGroupKey, depth + 1, id)
        : []
    nodes.push({
      id,
      depth,
      parentId,
      groupingColumnId: colId,
      groupingValue,
      rows: groupRows,
      subGroups,
    })
  }
  return nodes
}

function refFlattenGroupIds<TRow extends { id: string }>(
  nodes: ReadonlyArray<RefGroupNode<TRow>>,
): Array<string> {
  const out: Array<string> = []
  const visit = (node: RefGroupNode<TRow>) => {
    out.push(node.id)
    if (node.subGroups.length) {
      for (const child of node.subGroups) {
        visit(child)
      }
    } else {
      for (const leaf of node.rows) {
        out.push(leaf.id)
      }
    }
  }
  for (const n of nodes) {
    visit(n)
  }
  return out
}

// ---------------------------------------------------------------------------
// 1. Brute-Force Differential Oracle (1-Level, 2-Level, 3-Level Grouping)
// ---------------------------------------------------------------------------

describe('PR-6 differential oracle: 1-level, 2-level & 3-level grouping + all 9 built-ins & custom fns', () => {
  interface OracleRow {
    id: string
    region: unknown
    dept: unknown
    tier: unknown
    amount: unknown
    meanInput: unknown
    tag: unknown
    createdAt: unknown
    weight: number
  }

  function buildSeededDataset(seed: number, count: number): Array<OracleRow> {
    const rng = createRng(seed)
    const regions: ReadonlyArray<unknown> = ['US', 'EU', 'APAC', '', null]
    const depts: ReadonlyArray<unknown> = ['Eng', 'Sales', 'Ops', undefined]
    const tiers: ReadonlyArray<unknown> = [1, 2, '3', '']
    const amounts: ReadonlyArray<unknown> = [
      -50,
      -12.5,
      -0,
      0,
      0.5,
      1,
      2,
      5,
      10,
      25,
      42.25,
      100,
      '2',
      '',
      null,
      undefined,
    ]
    const meanInputs: ReadonlyArray<unknown> = [
      -20,
      -0,
      0,
      0.5,
      2,
      8,
      16,
      '2',
      '4.5',
      '',
      'not-a-num',
      null,
      undefined,
    ]
    const tags: ReadonlyArray<unknown> = [
      'alpha',
      'beta',
      'gamma',
      'delta',
      '',
      0,
      -0,
      null,
      undefined,
    ]
    const dates: ReadonlyArray<unknown> = [
      new Date(Date.UTC(2021, 0, 1)),
      new Date(Date.UTC(2022, 5, 15)),
      new Date(Date.UTC(2023, 11, 31)),
      new Date(Date.UTC(2024, 6, 1)),
      null,
      undefined,
    ]

    const rows: Array<OracleRow> = []
    // Force an unbalanced 1-row group ('SOLO') alongside random multi-row groups
    rows.push({
      id: `s${seed}-solo`,
      region: 'SOLO',
      dept: 'OnlyDept',
      tier: 'OnlyTier',
      amount: 77.5,
      meanInput: '10',
      tag: 'unique-solo',
      createdAt: new Date(Date.UTC(2025, 0, 1)),
      weight: 3,
    })

    for (let i = 0; i < count; i++) {
      rows.push({
        id: `s${seed}-r${i}`,
        region: pick(rng, regions),
        dept: pick(rng, depts),
        tier: pick(rng, tiers),
        amount: pick(rng, amounts),
        meanInput: pick(rng, meanInputs),
        tag: pick(rng, tags),
        createdAt: pick(rng, dates),
        weight: randInt(rng, -5, 15),
      })
    }
    return rows
  }

  it('matches brute-force oracle across 1-level, 2-level, and 3-level grouping for all 9 built-ins + custom (with & without .merge) across 3 seeds', () => {
    const customWithMerge = constructAggregationFn<
      GroupAggFeatures,
      OracleRow,
      unknown,
      number
    >({
      aggregate: ({ rows, getValue }) => {
        let total = 0
        for (let i = 0; i < rows.length; i++) {
          const v = getValue(rows[i]!)
          if (typeof v === 'number') total += v * 2
        }
        return total
      },
      merge: ({ subRowResults }) => {
        let total = 0
        for (let i = 0; i < subRowResults.length; i++) {
          total += subRowResults[i]!
        }
        return total
      },
    })

    const customNoMerge = constructAggregationFn<
      GroupAggFeatures,
      OracleRow,
      unknown,
      number
    >({
      aggregate: ({ rows, getValue }) => {
        let sq = 0
        for (let i = 0; i < rows.length; i++) {
          const v = getValue(rows[i]!)
          if (typeof v === 'number') sq += v * v
        }
        return sq
      },
    })

    const columns: Array<ColumnDef<GroupAggFeatures, OracleRow, unknown>> = [
      { id: 'region', accessorKey: 'region', aggregationFn: 'count' },
      { id: 'dept', accessorKey: 'dept', aggregationFn: 'count' },
      { id: 'tier', accessorKey: 'tier', aggregationFn: 'count' },
      { id: 'sumCol', accessorFn: (r) => r.amount, aggregationFn: 'sum' },
      { id: 'minCol', accessorFn: (r) => r.amount, aggregationFn: 'min' },
      { id: 'maxCol', accessorFn: (r) => r.amount, aggregationFn: 'max' },
      { id: 'extentCol', accessorFn: (r) => r.amount, aggregationFn: 'extent' },
      { id: 'meanCol', accessorFn: (r) => r.meanInput, aggregationFn: 'mean' },
      {
        id: 'medianCol',
        accessorFn: (r) => r.amount,
        aggregationFn: 'median',
      },
      { id: 'uniqueCol', accessorFn: (r) => r.tag, aggregationFn: 'unique' },
      {
        id: 'uniqueCountCol',
        accessorFn: (r) => r.tag,
        aggregationFn: 'uniqueCount',
      },
      { id: 'countCol', accessorFn: (r) => r.amount, aggregationFn: 'count' },
      {
        id: 'dateMin',
        accessorFn: (r) => r.createdAt,
        aggregationFn: 'min',
      },
      {
        id: 'dateMax',
        accessorFn: (r) => r.createdAt,
        aggregationFn: 'max',
      },
      {
        id: 'dateExtent',
        accessorFn: (r) => r.createdAt,
        aggregationFn: 'extent',
      },
      {
        id: 'customMerge',
        accessorFn: (r) => r.weight,
        aggregationFn: customWithMerge,
      },
      {
        id: 'customNoMerge',
        accessorFn: (r) => r.weight,
        aggregationFn: customNoMerge,
      },
      {
        id: 'multiCol',
        accessorFn: (r) => r.amount,
        aggregationFn: ['sum', 'mean', 'uniqueCount'],
      },
    ]

    const groupingLevels: ReadonlyArray<GroupingState> = [
      ['region'],
      ['region', 'dept'],
      ['region', 'dept', 'tier'],
    ]

    const getFieldVal = (row: OracleRow, colId: string): unknown => {
      if (colId === 'region') return row.region
      if (colId === 'dept') return row.dept
      return row.tier
    }

    for (const seed of [101, 202, 303]) {
      const data = buildSeededDataset(seed, 85)

      for (const grouping of groupingLevels) {
        const table = constructTable({
          features: groupAggFeatures,
          data,
          columns,
          getRowId: (r) => r.id,
          initialState: { grouping },
        })

        const model = table.getGroupedRowModel()
        const refTree = refBuildGroupTree(data, grouping, (r, c) =>
          getFieldVal(r, c),
        )

        // Check flatRows exact pre-order IDs and strict rowsById identity
        expect(
          model.flatRows.map((r) => r.id),
          `seed=${seed} grouping=${grouping.join(',')} flatRows`,
        ).toEqual(refFlattenGroupIds(refTree))

        for (const row of model.flatRows) {
          expect(
            model.rowsById[row.id],
            `seed=${seed} rowsById[${row.id}]`,
          ).toBe(row)
        }

        const verifyLevel = (
          actualNodes: ReadonlyArray<Row<GroupAggFeatures, OracleRow>>,
          expectedNodes: ReadonlyArray<RefGroupNode<OracleRow>>,
        ) => {
          expect(actualNodes.length).toBe(expectedNodes.length)
          for (let i = 0; i < expectedNodes.length; i++) {
            const actual = actualNodes[i] as GroupedRowWithLeaves<
              GroupAggFeatures,
              OracleRow
            >
            const exp = expectedNodes[i]!
            const prefix = `seed=${seed} grouping=[${grouping.join(',')}] node=${exp.id}`

            expect(actual.id, `${prefix} id`).toBe(exp.id)
            expect(actual.depth, `${prefix} depth`).toBe(exp.depth)
            expect(actual.parentId, `${prefix} parentId`).toBe(exp.parentId)
            expect(actual.groupingColumnId, `${prefix} groupingColumnId`).toBe(
              exp.groupingColumnId,
            )
            expect(actual.groupingValue, `${prefix} groupingValue`).toBe(
              exp.groupingValue,
            )
            expect(actual.getIsGrouped(), `${prefix} getIsGrouped`).toBe(true)

            const leafIds = (actual.leafRows ?? []).map((r) => r.id)
            expect(leafIds, `${prefix} leafRows`).toEqual(
              exp.rows.map((r) => r.id),
            )

            // Active & ancestor grouping columns return groupedRows[0].getValue(col) ?? undefined
            for (let g = 0; g <= exp.depth; g++) {
              const gCol = grouping[g]!
              const expectedGroupVal =
                getFieldVal(exp.rows[0]!, gCol) ?? undefined
              expect(
                actual.getValue(gCol),
                `${prefix} active/ancestor group col ${gCol}`,
              ).toEqual(expectedGroupVal)
            }
            // Deeper grouping columns aggregate via their aggregationFn ('count')
            for (let g = exp.depth + 1; g < grouping.length; g++) {
              const deeperCol = grouping[g]!
              expect(
                actual.getValue(deeperCol),
                `${prefix} deeper group col ${deeperCol}`,
              ).toBe(exp.rows.length)
            }

            const amounts = exp.rows.map((r) => r.amount)
            const meanInputs = exp.rows.map((r) => r.meanInput)
            const tags = exp.rows.map((r) => r.tag)
            const dates = exp.rows.map((r) => r.createdAt)
            const weights = exp.rows.map((r) => r.weight)

            assertScalarEqual(
              actual.getValue('sumCol'),
              refSum(amounts),
              `${prefix} sum`,
            )
            assertScalarEqual(
              actual.getValue('minCol'),
              refMin(amounts),
              `${prefix} min`,
            )
            assertScalarEqual(
              actual.getValue('maxCol'),
              refMax(amounts),
              `${prefix} max`,
            )
            assertExtentEqual(
              actual.getValue('extentCol'),
              refExtent(amounts),
              `${prefix} extent`,
            )
            assertScalarEqual(
              actual.getValue('meanCol'),
              refMean(meanInputs),
              `${prefix} mean`,
              1e-11,
            )
            assertScalarEqual(
              actual.getValue('medianCol'),
              refNaiveMedian(amounts),
              `${prefix} median`,
            )
            assertUniqueSetEqual(
              actual.getValue('uniqueCol'),
              refUnique(tags),
              `${prefix} unique`,
              grouping.length === 1,
            )
            expect(actual.getValue('uniqueCountCol'), `${prefix} uniqueCount`).toBe(
              refUniqueCount(tags),
            )
            expect(actual.getValue('countCol'), `${prefix} count`).toBe(
              refCount(amounts),
            )

            // Date ranges
            assertScalarEqual(
              actual.getValue('dateMin'),
              refMin(dates),
              `${prefix} dateMin`,
            )
            assertScalarEqual(
              actual.getValue('dateMax'),
              refMax(dates),
              `${prefix} dateMax`,
            )
            assertExtentEqual(
              actual.getValue('dateExtent'),
              refExtent(dates),
              `${prefix} dateExtent`,
            )

            // Custom with merge & without merge
            expect(actual.getValue('customMerge'), `${prefix} customMerge`).toBe(
              weights.reduce((acc, w) => acc + w * 2, 0),
            )
            expect(
              actual.getValue('customNoMerge'),
              `${prefix} customNoMerge`,
            ).toBe(weights.reduce((acc, w) => acc + w * w, 0))

            // Multiple-aggregation keyed object
            const multi = actual.getValue('multiCol') as Record<string, unknown>
            assertScalarEqual(multi.sum, refSum(amounts), `${prefix} multi.sum`)
            assertScalarEqual(
              multi.mean,
              refMean(amounts),
              `${prefix} multi.mean`,
              1e-11,
            )
            expect(multi.uniqueCount, `${prefix} multi.uniqueCount`).toBe(
              refUniqueCount(amounts),
            )

            if (exp.subGroups.length) {
              expect(actual.subRows.length, `${prefix} subGroups.length`).toBe(
                exp.subGroups.length,
              )
              verifyLevel(actual.subRows, exp.subGroups)
            } else {
              expect(actual.subRows.length, `${prefix} leaf subRows.length`).toBe(
                exp.rows.length,
              )
              for (let j = 0; j < exp.rows.length; j++) {
                const leaf = actual.subRows[j]!
                expect(leaf.id, `${prefix} leaf[${j}].id`).toBe(exp.rows[j]!.id)
                expect(leaf.depth, `${prefix} leaf[${j}].depth`).toBe(
                  grouping.length,
                )
                expect(leaf.parentId, `${prefix} leaf[${j}].parentId`).toBe(
                  exp.id,
                )
                expect(leaf.getIsGrouped(), `${prefix} leaf[${j}] grouped`).toBe(
                  false,
                )
              }
            }
          }
        }

        verifyLevel(model.rows, refTree)
      }
    }
  })

  it('handles nonexistent grouping column IDs and custom getGroupingValue accurately', () => {
    interface CustomGroupRow {
      id: string
      region: string
      amount: number
    }

    const data: Array<CustomGroupRow> = [
      { id: 'c0', region: 'US', amount: 80 },
      { id: 'c1', region: 'US', amount: 20 },
      { id: 'c2', region: 'EU', amount: 60 },
      { id: 'c3', region: 'EU', amount: 10 },
      { id: 'c4', region: 'US', amount: 90 },
    ]

    const table = constructTable({
      features: groupAggFeatures,
      data,
      columns: [
        { id: 'region', accessorKey: 'region' },
        {
          id: 'band',
          accessorKey: 'amount',
          getGroupingValue: (orig) => (orig.amount >= 50 ? 'high' : 'low'),
          aggregationFn: 'sum',
        },
        { id: 'amount', accessorKey: 'amount', aggregationFn: 'sum' },
      ],
      getRowId: (r) => r.id,
      initialState: { grouping: ['nonexistent-col'] },
    })

    // Only nonexistent grouping column -> returns pre-grouped model unchanged
    const pre = table.getPreGroupedRowModel()
    expect(table.getGroupedRowModel()).toBe(pre)

    // Mix valid + nonexistent + custom getGroupingValue
    table.setGrouping(['region', 'nonexistent-col', 'band'])
    const grouped = table.getGroupedRowModel()
    expect(grouped.rows.map((r) => r.id)).toEqual(['region:US', 'region:EU'])

    const us = grouped.rows[0]!
    expect(us.subRows.map((r) => r.id)).toEqual([
      'region:US>band:high',
      'region:US>band:low',
    ])
    expect(us.getValue('amount')).toBe(190)
    expect(us.subRows[0]!.getValue('amount')).toBe(170)
    expect(us.subRows[1]!.getValue('amount')).toBe(20)

    const eu = grouped.rows[1]!
    expect(eu.subRows.map((r) => r.id)).toEqual([
      'region:EU>band:high',
      'region:EU>band:low',
    ])
    expect(eu.getValue('amount')).toBe(70)
  })

  it('matches stringified grouping keys for null, undefined, empty string, 0, and -0', () => {
    interface KeyEdgeRow {
      id: string
      key: unknown
      val: number
    }

    const data: Array<KeyEdgeRow> = [
      { id: 'k-null', key: null, val: 1 },
      { id: 'k-undef', key: undefined, val: 2 },
      { id: 'k-empty', key: '', val: 4 },
      { id: 'k-zero', key: 0, val: 8 },
      { id: 'k-negzero', key: -0, val: 16 },
      { id: 'k-strnull', key: 'null', val: 32 },
    ]

    const table = constructTable({
      features: groupAggFeatures,
      data,
      columns: [
        { id: 'key', accessorKey: 'key' },
        { id: 'val', accessorKey: 'val', aggregationFn: 'sum' },
      ],
      getRowId: (r) => r.id,
      initialState: { grouping: ['key'] },
    })

    const grouped = table.getGroupedRowModel()
    // `${null}` === 'null' (merges k-null & k-strnull), `${-0}` === '0' (merges k-zero & k-negzero)
    expect(grouped.rows.map((r) => r.id)).toEqual([
      'key:null',
      'key:undefined',
      'key:',
      'key:0',
    ])
    expect(grouped.rows[0]!.getValue('val')).toBe(33)
    // groupedRows[0].getValue('key') ?? undefined => null ?? undefined === undefined
    expect(grouped.rows[0]!.getValue('key')).toBeUndefined()
    expect(grouped.rows[1]!.getValue('val')).toBe(2)
    expect(grouped.rows[2]!.getValue('val')).toBe(4)
    expect(grouped.rows[2]!.getValue('key')).toBe('')
    expect(grouped.rows[3]!.getValue('val')).toBe(24)
    expect(grouped.rows[3]!.getValue('key')).toBe(0)
  })

  it('invokes custom .merge at ancestor levels while falling back to .aggregate for merge-less custom fns', () => {
    interface SpyAggRow {
      id: string
      l1: string
      l2: string
      v: number
    }

    const data: Array<SpyAggRow> = [
      { id: 'a1', l1: 'R1', l2: 'D1', v: 10 },
      { id: 'a2', l1: 'R1', l2: 'D1', v: 20 },
      { id: 'a3', l1: 'R1', l2: 'D2', v: 30 },
      { id: 'a4', l1: 'R2', l2: 'D1', v: 40 },
    ]

    let mergeAggCalls = 0
    let mergeMergeCalls = 0
    const mergedFn = constructAggregationFn<
      GroupAggFeatures,
      SpyAggRow,
      unknown,
      number
    >({
      aggregate: ({ rows, getValue }) => {
        mergeAggCalls++
        let s = 0
        for (const r of rows) s += Number(getValue(r))
        return s
      },
      merge: ({ subRowResults }) => {
        mergeMergeCalls++
        let s = 0
        for (const res of subRowResults) s += res
        return s
      },
    })

    let noMergeAggCalls = 0
    const noMergeFn = constructAggregationFn<
      GroupAggFeatures,
      SpyAggRow,
      unknown,
      number
    >({
      aggregate: ({ rows, getValue }) => {
        noMergeAggCalls++
        let s = 0
        for (const r of rows) s += Number(getValue(r))
        return s
      },
    })

    const table = constructTable({
      features: groupAggFeatures,
      data,
      columns: [
        { id: 'l1', accessorKey: 'l1' },
        { id: 'l2', accessorKey: 'l2' },
        { id: 'm', accessorKey: 'v', aggregationFn: mergedFn },
        { id: 'nm', accessorKey: 'v', aggregationFn: noMergeFn },
      ],
      getRowId: (r) => r.id,
      initialState: { grouping: ['l1', 'l2'] },
    })

    const grouped = table.getGroupedRowModel()
    // Read root level (depth 0): R1 has 2 child groups (D1, D2), R2 has 1 child group (D1)
    expect(grouped.rows[0]!.getValue('m')).toBe(60)
    expect(grouped.rows[1]!.getValue('m')).toBe(40)
    // 3 leaf groups call aggregate once each; 2 root groups call merge once each
    expect(mergeAggCalls).toBe(3)
    expect(mergeMergeCalls).toBe(2)

    // Reading cached child groups must not re-invoke aggregate
    expect(grouped.rows[0]!.subRows[0]!.getValue('m')).toBe(30)
    expect(grouped.rows[0]!.subRows[1]!.getValue('m')).toBe(30)
    expect(mergeAggCalls).toBe(3)

    // Merge-less custom fn falls back to aggregate at both root and child levels
    expect(grouped.rows[0]!.getValue('nm')).toBe(60)
    expect(grouped.rows[0]!.subRows[0]!.getValue('nm')).toBe(30)
    expect(grouped.rows[1]!.getValue('nm')).toBe(40)
    expect(noMergeAggCalls).toBe(3)
  })
})

// ---------------------------------------------------------------------------
// 2. Hierarchical `mean` & `uniqueCount` Parity + Public Contract
// ---------------------------------------------------------------------------

describe('PR-6 hierarchical mean & uniqueCount parity + public contract', () => {
  it('pins public API contract: aggregationFn_mean.merge and aggregationFn_median.merge are undefined', () => {
    expect(aggregationFn_mean.merge).toBeUndefined()
    expect(aggregationFn_median.merge).toBeUndefined()

    expect(aggregationFn_mean.aggregate(makeDirectAggContext([2, 4, 6]))).toBe(
      4,
    )
    expect(
      aggregationFn_median.aggregate(makeDirectAggContext([9, 1, 5])),
    ).toBe(5)
  })

  it('computes true weighted hierarchical mean on unbalanced 3-level trees (never unweighted average of child means)', () => {
    interface UnbalancedRow {
      id: string
      l1: string
      l2: string
      l3: string
      val: unknown
    }

    const data: Array<UnbalancedRow> = [
      // Group G: 1 row of 100 in A/A1 + 99 rows of 0 in B/B1 (49) & B/B2 (50) => true mean = 100/100 = 1 (NOT 50!)
      { id: 'g-a-0', l1: 'G', l2: 'A', l3: 'A1', val: 100 },
    ]
    for (let i = 0; i < 49; i++) {
      data.push({ id: `g-b1-${i}`, l1: 'G', l2: 'B', l3: 'B1', val: 0 })
    }
    for (let i = 0; i < 50; i++) {
      data.push({ id: `g-b2-${i}`, l1: 'G', l2: 'B', l3: 'B2', val: 0 })
    }

    // Group H: child H1 has ONLY null/undefined/NaN-string (count 0 => undefined),
    // H2 has [10, 20, 30] (count 3, sum 60), H3 has [100] (count 1, sum 100) => root mean = 160 / 4 = 40
    data.push(
      { id: 'h-1a', l1: 'H', l2: 'H1', l3: 'X', val: null },
      { id: 'h-1b', l1: 'H', l2: 'H1', l3: 'X', val: undefined },
      { id: 'h-1c', l1: 'H', l2: 'H1', l3: 'X', val: 'not-a-number' },
      { id: 'h-2a', l1: 'H', l2: 'H2', l3: 'Y', val: 10 },
      { id: 'h-2b', l1: 'H', l2: 'H2', l3: 'Y', val: 20 },
      { id: 'h-2c', l1: 'H', l2: 'H2', l3: 'Y', val: 30 },
      { id: 'h-3a', l1: 'H', l2: 'H3', l3: 'Z', val: 100 },
    )

    // Group Empty: all children have zero numeric values => undefined at every level
    data.push(
      { id: 'e-1', l1: 'Empty', l2: 'E1', l3: 'E1a', val: null },
      { id: 'e-2', l1: 'Empty', l2: 'E2', l3: 'E2a', val: undefined },
      { id: 'e-3', l1: 'Empty', l2: 'E2', l3: 'E2b', val: 'abc' },
    )

    const buildTable = () =>
      constructTable({
        features: groupAggFeatures,
        data,
        columns: [
          { id: 'l1', accessorKey: 'l1' },
          { id: 'l2', accessorKey: 'l2' },
          { id: 'l3', accessorKey: 'l3' },
          { id: 'val', accessorKey: 'val', aggregationFn: 'mean' },
        ],
        getRowId: (r) => r.id,
        initialState: { grouping: ['l1', 'l2', 'l3'] },
      })

    // Verify both top-down (depth 0 -> 1 -> 2) and bottom-up (depth 2 -> 1 -> 0) read orders
    for (const order of ['top-down', 'bottom-up'] as const) {
      const table = buildTable()
      const grouped = table.getGroupedRowModel()
      const gRow = grouped.rowsById['l1:G']!
      const gARow = grouped.rowsById['l1:G>l2:A']!
      const gBRow = grouped.rowsById['l1:G>l2:B']!
      const gB1Row = grouped.rowsById['l1:G>l2:B>l3:B1']!
      const hRow = grouped.rowsById['l1:H']!
      const h1Row = grouped.rowsById['l1:H>l2:H1']!
      const h2Row = grouped.rowsById['l1:H>l2:H2']!
      const emptyRow = grouped.rowsById['l1:Empty']!
      const e1Row = grouped.rowsById['l1:Empty>l2:E1']!

      if (order === 'top-down') {
        expect(gRow.getValue('val'), `${order} G`).toBe(1)
        expect(gARow.getValue('val'), `${order} G>A`).toBe(100)
        expect(gBRow.getValue('val'), `${order} G>B`).toBe(0)
        expect(gB1Row.getValue('val'), `${order} G>B>B1`).toBe(0)

        expect(hRow.getValue('val'), `${order} H`).toBe(40)
        expect(h1Row.getValue('val'), `${order} H>H1`).toBeUndefined()
        expect(h2Row.getValue('val'), `${order} H>H2`).toBe(20)

        expect(emptyRow.getValue('val'), `${order} Empty`).toBeUndefined()
        expect(e1Row.getValue('val'), `${order} Empty>E1`).toBeUndefined()
      } else {
        expect(gB1Row.getValue('val'), `${order} G>B>B1`).toBe(0)
        expect(gBRow.getValue('val'), `${order} G>B`).toBe(0)
        expect(gARow.getValue('val'), `${order} G>A`).toBe(100)
        expect(gRow.getValue('val'), `${order} G`).toBe(1)

        expect(h1Row.getValue('val'), `${order} H>H1`).toBeUndefined()
        expect(h2Row.getValue('val'), `${order} H>H2`).toBe(20)
        expect(hRow.getValue('val'), `${order} H`).toBe(40)

        expect(e1Row.getValue('val'), `${order} Empty>E1`).toBeUndefined()
        expect(emptyRow.getValue('val'), `${order} Empty`).toBeUndefined()
      }
    }
  })

  it('computes exact hierarchical uniqueCount & unique with overlapping values across sibling sub-groups (3-level)', () => {
    interface OverlapRow {
      id: string
      l1: string
      l2: string
      l3: string
      tag: unknown
    }

    const data: Array<OverlapRow> = [
      // S1>T1: {a, b, c} (3)
      { id: 'o0', l1: 'R', l2: 'S1', l3: 'T1', tag: 'a' },
      { id: 'o1', l1: 'R', l2: 'S1', l3: 'T1', tag: 'b' },
      { id: 'o2', l1: 'R', l2: 'S1', l3: 'T1', tag: 'c' },
      // S1>T2: {b, c, d} (3) => S1 union = {a, b, c, d} (4, NOT 6!)
      { id: 'o3', l1: 'R', l2: 'S1', l3: 'T2', tag: 'b' },
      { id: 'o4', l1: 'R', l2: 'S1', l3: 'T2', tag: 'c' },
      { id: 'o5', l1: 'R', l2: 'S1', l3: 'T2', tag: 'd' },
      // S2>T3: {c, d, e, -0, NaN} (5)
      { id: 'o6', l1: 'R', l2: 'S2', l3: 'T3', tag: 'c' },
      { id: 'o7', l1: 'R', l2: 'S2', l3: 'T3', tag: 'd' },
      { id: 'o8', l1: 'R', l2: 'S2', l3: 'T3', tag: 'e' },
      { id: 'o9', l1: 'R', l2: 'S2', l3: 'T3', tag: -0 },
      { id: 'o10', l1: 'R', l2: 'S2', l3: 'T3', tag: NaN },
      // S2>T4: {a, e, null, undefined, +0, NaN, a} (6 distinct) => S2 union = {c, d, e, a, null, undefined, 0, NaN} (8)
      { id: 'o11', l1: 'R', l2: 'S2', l3: 'T4', tag: 'a' },
      { id: 'o12', l1: 'R', l2: 'S2', l3: 'T4', tag: 'e' },
      { id: 'o13', l1: 'R', l2: 'S2', l3: 'T4', tag: null },
      { id: 'o14', l1: 'R', l2: 'S2', l3: 'T4', tag: undefined },
      { id: 'o15', l1: 'R', l2: 'S2', l3: 'T4', tag: 0 },
      { id: 'o16', l1: 'R', l2: 'S2', l3: 'T4', tag: NaN },
      { id: 'o17', l1: 'R', l2: 'S2', l3: 'T4', tag: 'a' },
    ]
    // Root R union = {a, b, c, d, e, 0, NaN, null, undefined} => exact 9 distinct values!

    for (const order of ['top-down', 'bottom-up'] as const) {
      const table = constructTable({
        features: groupAggFeatures,
        data,
        columns: [
          { id: 'l1', accessorKey: 'l1' },
          { id: 'l2', accessorKey: 'l2' },
          { id: 'l3', accessorKey: 'l3' },
          { id: 'uniqCnt', accessorKey: 'tag', aggregationFn: 'uniqueCount' },
          { id: 'uniqArr', accessorKey: 'tag', aggregationFn: 'unique' },
        ],
        getRowId: (r) => r.id,
        initialState: { grouping: ['l1', 'l2', 'l3'] },
      })

      const grouped = table.getGroupedRowModel()
      const root = grouped.rowsById['l1:R']!
      const s1 = grouped.rowsById['l1:R>l2:S1']!
      const s2 = grouped.rowsById['l1:R>l2:S2']!
      const t1 = grouped.rowsById['l1:R>l2:S1>l3:T1']!
      const t4 = grouped.rowsById['l1:R>l2:S2>l3:T4']!

      if (order === 'bottom-up') {
        expect(t1.getValue('uniqCnt')).toBe(3)
        expect(t4.getValue('uniqCnt')).toBe(6)
        expect(s1.getValue('uniqCnt')).toBe(4)
        expect(s2.getValue('uniqCnt')).toBe(8)
        expect(root.getValue('uniqCnt')).toBe(9)
      } else {
        expect(root.getValue('uniqCnt')).toBe(9)
        expect(s1.getValue('uniqCnt')).toBe(4)
        expect(s2.getValue('uniqCnt')).toBe(8)
        expect(t1.getValue('uniqCnt')).toBe(3)
        expect(t4.getValue('uniqCnt')).toBe(6)
      }

      assertUniqueSetEqual(
        root.getValue('uniqArr'),
        ['a', 'b', 'c', 'd', 'e', 0, NaN, null, undefined],
        `${order} root unique`,
        false,
      )
      assertUniqueSetEqual(
        s1.getValue('uniqArr'),
        ['a', 'b', 'c', 'd'],
        `${order} s1 unique`,
        false,
      )
    }
  })

  it('preserves mean string coercion ("" -> 0, "2" -> 2) and Symbol/BigInt non-crash safety (direct & 3-level grouped)', () => {
    interface CoerceRow {
      id: string
      l1: string
      l2: string
      l3: string
      val: unknown
    }

    // 1. String coercion across unbalanced sub-groups:
    //    sub1: ['', null, 'x'] => '' coerces to 0 (count 1, sum 0, mean 0)
    //    sub2: ['2', 4, undefined] => '2' coerces to 2 (count 2, sum 6, mean 3)
    //    parent => (0 + 2 + 4) / 3 = 2 (NOT (0 + 3) / 2 = 1.5!)
    const coerceData: Array<CoerceRow> = [
      { id: 'c0', l1: 'C', l2: 'S1', l3: 'T1', val: '' },
      { id: 'c1', l1: 'C', l2: 'S1', l3: 'T1', val: null },
      { id: 'c2', l1: 'C', l2: 'S1', l3: 'T2', val: 'x' },
      { id: 'c3', l1: 'C', l2: 'S2', l3: 'T3', val: '2' },
      { id: 'c4', l1: 'C', l2: 'S2', l3: 'T3', val: 4 },
      { id: 'c5', l1: 'C', l2: 'S2', l3: 'T4', val: undefined },
      // Extended coercion group: [null, undefined, '', '2', 4, 'x', '  6  ', true, false] => sum 13, count 6
      { id: 'e0', l1: 'E', l2: 'S1', l3: 'T1', val: null },
      { id: 'e1', l1: 'E', l2: 'S1', l3: 'T1', val: undefined },
      { id: 'e2', l1: 'E', l2: 'S1', l3: 'T1', val: '' },
      { id: 'e3', l1: 'E', l2: 'S1', l3: 'T2', val: '2' },
      { id: 'e4', l1: 'E', l2: 'S1', l3: 'T2', val: 4 },
      { id: 'e5', l1: 'E', l2: 'S2', l3: 'T3', val: 'x' },
      { id: 'e6', l1: 'E', l2: 'S2', l3: 'T3', val: '  6  ' },
      { id: 'e7', l1: 'E', l2: 'S2', l3: 'T4', val: true },
      { id: 'e8', l1: 'E', l2: 'S2', l3: 'T4', val: false },
    ]

    const coerceTable = constructTable({
      features: groupAggFeatures,
      data: coerceData,
      columns: [
        { id: 'l1', accessorKey: 'l1' },
        { id: 'l2', accessorKey: 'l2' },
        { id: 'l3', accessorKey: 'l3' },
        { id: 'val', accessorKey: 'val', aggregationFn: 'mean' },
      ],
      getRowId: (r) => r.id,
      initialState: { grouping: ['l1', 'l2', 'l3'] },
    })

    const grouped = coerceTable.getGroupedRowModel()
    expect(grouped.rowsById['l1:C>l2:S1']!.getValue('val')).toBe(0)
    expect(grouped.rowsById['l1:C>l2:S2']!.getValue('val')).toBe(3)
    expect(grouped.rowsById['l1:C']!.getValue('val')).toBe(2)
    assertScalarEqual(
      grouped.rowsById['l1:E']!.getValue('val'),
      13 / 6,
      'extended coercion mean',
      1e-12,
    )

    // 2. Symbol & BigInt non-crash safety (direct & 1-level & 3-level grouped)
    const sym1 = Symbol('m1')
    const sym2 = Symbol('m2')

    expect(() =>
      aggregationFn_mean.aggregate(makeDirectAggContext([sym1, sym2])),
    ).not.toThrow()
    expect(
      aggregationFn_mean.aggregate(makeDirectAggContext([sym1, sym2])),
    ).toBeUndefined()

    expect(() =>
      aggregationFn_mean.aggregate(makeDirectAggContext([10, 20, sym1])),
    ).not.toThrow()
    expect(
      aggregationFn_mean.aggregate(makeDirectAggContext([10, 20, sym1])),
    ).toBe(15)

    let directBigIntMix: number | undefined
    expect(() => {
      directBigIntMix = aggregationFn_mean.aggregate(
        makeDirectAggContext([10, 20, BigInt(30), sym2]),
      )
    }).not.toThrow()
    expect(typeof directBigIntMix).toBe('number')
    expect(Number.isFinite(directBigIntMix)).toBe(true)

    let directBigIntOnly: number | undefined
    expect(() => {
      directBigIntOnly = aggregationFn_mean.aggregate(
        makeDirectAggContext([BigInt(5), sym1]),
      )
    }).not.toThrow()

    const symBigData: Array<CoerceRow> = [
      { id: 'sb0', l1: 'SymOnly', l2: 'A', l3: 'X', val: sym1 },
      { id: 'sb1', l1: 'SymOnly', l2: 'B', l3: 'Y', val: sym2 },
      { id: 'sb2', l1: 'SymNum', l2: 'A', l3: 'X', val: 10 },
      { id: 'sb3', l1: 'SymNum', l2: 'A', l3: 'Y', val: sym1 },
      { id: 'sb4', l1: 'SymNum', l2: 'B', l3: 'Z', val: 20 },
      { id: 'sb5', l1: 'BigMix', l2: 'A', l3: 'X', val: 10 },
      { id: 'sb6', l1: 'BigMix', l2: 'A', l3: 'Y', val: BigInt(30) },
      { id: 'sb7', l1: 'BigMix', l2: 'B', l3: 'Z', val: 20 },
      { id: 'sb8', l1: 'BigMix', l2: 'B', l3: 'W', val: sym2 },
      { id: 'sb9', l1: 'BigOnly', l2: 'A', l3: 'X', val: BigInt(5) },
      { id: 'sb10', l1: 'BigOnly', l2: 'B', l3: 'Y', val: sym1 },
    ]

    for (const grouping of [['l1'], ['l1', 'l2', 'l3']] as const) {
      const symTable = constructTable({
        features: groupAggFeatures,
        data: symBigData,
        columns: [
          { id: 'l1', accessorKey: 'l1' },
          { id: 'l2', accessorKey: 'l2' },
          { id: 'l3', accessorKey: 'l3' },
          { id: 'val', accessorKey: 'val', aggregationFn: 'mean' },
        ],
        getRowId: (r) => r.id,
        initialState: { grouping: [...grouping] },
      })

      const m = symTable.getGroupedRowModel()
      expect(() => m.rowsById['l1:SymOnly']!.getValue('val')).not.toThrow()
      expect(m.rowsById['l1:SymOnly']!.getValue('val')).toBeUndefined()

      expect(() => m.rowsById['l1:SymNum']!.getValue('val')).not.toThrow()
      expect(m.rowsById['l1:SymNum']!.getValue('val')).toBe(15)

      let groupedBigMix: unknown
      expect(() => {
        groupedBigMix = m.rowsById['l1:BigMix']!.getValue('val')
      }).not.toThrow()
      expect(Object.is(groupedBigMix, directBigIntMix)).toBe(true)

      let groupedBigOnly: unknown
      expect(() => {
        groupedBigOnly = m.rowsById['l1:BigOnly']!.getValue('val')
      }).not.toThrow()
      expect(Object.is(groupedBigOnly, directBigIntOnly)).toBe(true)
    }
  })
})

// ---------------------------------------------------------------------------
// 3. Quickselect `aggregationFn_median` & `extent.merge` Edge Cases
// ---------------------------------------------------------------------------

describe('PR-6 quickselect median & extent.merge edge cases', () => {
  interface MedRow {
    id: string
    l1: string
    l2: string
    l3: string
    val: unknown
  }

  function groupedMedian(values: ReadonlyArray<unknown>, levels: 1 | 3): unknown {
    const data: Array<MedRow> = values.map((val, i) => ({
      id: `m-${i}`,
      l1: 'G',
      l2: `S${i % 3}`,
      l3: `T${i % 5}`,
      val,
    }))
    const table = constructTable({
      features: groupAggFeatures,
      data,
      columns: [
        { id: 'l1', accessorKey: 'l1' },
        { id: 'l2', accessorKey: 'l2' },
        { id: 'l3', accessorKey: 'l3' },
        { id: 'val', accessorKey: 'val', aggregationFn: 'median' },
      ],
      getRowId: (r) => r.id,
      initialState: { grouping: levels === 1 ? ['l1'] : ['l1', 'l2', 'l3'] },
    })
    const model = table.getGroupedRowModel()
    return model.rows[0]?.getValue('val')
  }

  it('computes exact median across boundary shapes, duplicates, sorted/reversed, negatives, and mixed NaN/null/undefined', () => {
    const deterministicCases: ReadonlyArray<{
      label: string
      values: ReadonlyArray<unknown>
    }> = [
      { label: 'empty', values: [] },
      {
        label: 'non-numeric only',
        values: [null, undefined, '10', 'abc', true, Symbol('m')],
      },
      { label: 'single positive', values: [42] },
      { label: 'single negative', values: [-7.5] },
      { label: 'single zero', values: [0] },
      { label: 'two descending', values: [10, 2] },
      { label: 'two ascending', values: [2, 10] },
      { label: 'two opposite sign', values: [-10, 10] },
      { label: 'two equal', values: [5, 5] },
      { label: 'odd length 3', values: [9, 1, 5] },
      { label: 'even length 4', values: [9, 1, 5, 3] },
      { label: 'odd length 7', values: [100, -5, 4, 22, 0, 18, 9] },
      { label: 'even length 8', values: [100, -5, 4, 22, 0, 18, 9, 12] },
      { label: 'all duplicates odd (7)', values: [7, 7, 7, 7, 7, 7, 7] },
      { label: 'all duplicates even (6)', values: [7, 7, 7, 7, 7, 7] },
      {
        label: 'heavy 3-value duplicates (51)',
        values: Array.from({ length: 51 }, (_, i) =>
          i % 3 === 0 ? -1 : i % 3 === 1 ? 0 : 1,
        ),
      },
      {
        label: 'already sorted odd (31)',
        values: Array.from({ length: 31 }, (_, i) => i + 1),
      },
      {
        label: 'already sorted even (32)',
        values: Array.from({ length: 32 }, (_, i) => i + 1),
      },
      {
        label: 'reverse sorted odd (31)',
        values: Array.from({ length: 31 }, (_, i) => 31 - i),
      },
      {
        label: 'reverse sorted even (32)',
        values: Array.from({ length: 32 }, (_, i) => 32 - i),
      },
      { label: 'all negatives', values: [-100, -50, -25, -10, -1] },
      { label: 'infinities + finite', values: [-Infinity, -10, 10, Infinity] },
      {
        label: 'mixed null/undefined/strings',
        values: [null, 10, '5', undefined, 2, 8, 'x', 4],
      },
    ]

    for (const { label, values } of deterministicCases) {
      const expected = refNaiveMedian(values)
      const direct = aggregationFn_median.aggregate(
        makeDirectAggContext(values),
      )
      assertScalarEqual(direct, expected, `direct median (${label})`)

      if (values.length > 0) {
        assertScalarEqual(
          groupedMedian(values, 1),
          expected,
          `1-level grouped median (${label})`,
        )
        assertScalarEqual(
          groupedMedian(values, 3),
          expected,
          `3-level grouped median (${label})`,
        )
      }
    }

    // Mixed NaN/null/undefined: must never hang, must be permutation-invariant,
    // must either skip NaN (returning 2) or propagate NaN (returning NaN),
    // and direct === 1-level === 3-level!
    const nanPermutations: ReadonlyArray<ReadonlyArray<unknown>> = [
      [1, NaN, 2, 3],
      [NaN, 1, 2, 3],
      [3, 2, 1, NaN],
      [1, null, NaN, undefined, 2, 3],
      [NaN, null, 3, undefined, 1, 2, NaN],
    ]
    const baselineNanMedian = aggregationFn_median.aggregate(
      makeDirectAggContext(nanPermutations[0]!),
    )
    expect(
      baselineNanMedian === 2 || Number.isNaN(baselineNanMedian),
      `NaN median must be 2 or NaN, got ${String(baselineNanMedian)}`,
    ).toBe(true)

    for (let i = 0; i < nanPermutations.length; i++) {
      const perm = nanPermutations[i]!
      const direct = aggregationFn_median.aggregate(makeDirectAggContext(perm))
      const g1 = groupedMedian(perm, 1)
      const g3 = groupedMedian(perm, 3)
      expect(
        Object.is(direct, baselineNanMedian),
        `perm ${i} direct permutation invariance`,
      ).toBe(true)
      expect(Object.is(g1, direct), `perm ${i} 1-level === direct`).toBe(true)
      expect(Object.is(g3, direct), `perm ${i} 3-level === direct`).toBe(true)
    }

    const nanOnly = [NaN, null, undefined]
    const directNanOnly = aggregationFn_median.aggregate(
      makeDirectAggContext(nanOnly),
    )
    expect(
      directNanOnly === undefined || Number.isNaN(directNanOnly),
      `nanOnly median must be undefined or NaN`,
    ).toBe(true)
    expect(Object.is(groupedMedian(nanOnly, 1), directNanOnly)).toBe(true)
    expect(Object.is(groupedMedian(nanOnly, 3), directNanOnly)).toBe(true)
  })

  it('matches naive sorted median reference on 500-element seeded random arrays (direct & 3-level grouped)', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const rng = createRng(seed * 7919)
      const len = seed % 2 === 0 ? 500 : 499
      const values: Array<unknown> = []

      for (let i = 0; i < len; i++) {
        if (seed <= 3) {
          // Continuous floats in [-1000, 1000]
          values.push((rng() - 0.5) * 2000)
        } else if (seed <= 6) {
          // Heavy low-cardinality duplicates (integers in [-5, 5])
          values.push(randInt(rng, -5, 5))
        } else {
          // Sparse numeric mixed with ~30% null/undefined/strings
          const r = rng()
          if (r < 0.1) values.push(null)
          else if (r < 0.2) values.push(undefined)
          else if (r < 0.3) values.push('str')
          else values.push(randInt(rng, -500, 500) / 2)
        }
      }

      const expected = refNaiveMedian(values)
      const direct = aggregationFn_median.aggregate(
        makeDirectAggContext(values),
      )
      assertScalarEqual(direct, expected, `500-el direct seed=${seed}`)
      assertScalarEqual(
        groupedMedian(values, 3),
        expected,
        `500-el 3-level grouped seed=${seed}`,
      )
    }
  })

  it('handles empty/null-only child groups cleanly in aggregationFn_extent and extent.merge (numeric & Date)', () => {
    const d1 = new Date(Date.UTC(2022, 0, 1))
    const d2 = new Date(Date.UTC(2023, 5, 1))
    const d3 = new Date(Date.UTC(2024, 11, 31))

    // 1. Direct extent.merge edge cases
    expect(
      aggregationFn_extent.merge!(
        makeDirectMergeContext<
          [RangeValue | undefined, RangeValue | undefined]
        >([
          [undefined, undefined],
          [undefined, undefined],
        ]),
      ),
    ).toEqual([undefined, undefined])

    expect(
      aggregationFn_extent.merge!(
        makeDirectMergeContext<
          [RangeValue | undefined, RangeValue | undefined]
        >([
          [undefined, undefined],
          [5, 20],
          [undefined, undefined],
          [-3, 12],
        ]),
      ),
    ).toEqual([-3, 20])

    expect(
      aggregationFn_extent.merge!(
        makeDirectMergeContext<
          [RangeValue | undefined, RangeValue | undefined]
        >([
          [undefined, undefined],
          [42, 42],
        ]),
      ),
    ).toEqual([42, 42])

    assertExtentEqual(
      aggregationFn_extent.merge!(
        makeDirectMergeContext<
          [RangeValue | undefined, RangeValue | undefined]
        >([
          [undefined, undefined],
          [d2, d3],
          [d1, d2],
          [undefined, undefined],
        ]),
      ),
      [d1, d3],
      'direct date extent.merge',
    )

    // Incompatible range kinds: first valid kind wins
    expect(
      aggregationFn_extent.merge!(
        makeDirectMergeContext<
          [RangeValue | undefined, RangeValue | undefined]
        >([
          [undefined, undefined],
          [10, 20],
          [d1, d3],
        ]),
      ),
    ).toEqual([10, 20])

    // 2. 3-level grouped table with all-null and partial-null children
    interface ExtentRow {
      id: string
      l1: string
      l2: string
      l3: string
      num: unknown
      dt: unknown
    }

    const data: Array<ExtentRow> = [
      // AllNull: every child returns [undefined, undefined]
      {
        id: 'an0',
        l1: 'AllNull',
        l2: 'C1',
        l3: 'L1',
        num: null,
        dt: undefined,
      },
      {
        id: 'an1',
        l1: 'AllNull',
        l2: 'C2',
        l3: 'L2',
        num: undefined,
        dt: new Date(NaN),
      },
      {
        id: 'an2',
        l1: 'AllNull',
        l2: 'C2',
        l3: 'L3',
        num: 'str',
        dt: null,
      },
      // PartialNull: leading null child, valid child, middle null child, valid child
      {
        id: 'pn0',
        l1: 'PartialNull',
        l2: 'C1',
        l3: 'L1',
        num: null,
        dt: null,
      },
      {
        id: 'pn1',
        l1: 'PartialNull',
        l2: 'C1',
        l3: 'L2',
        num: undefined,
        dt: new Date(NaN),
      },
      {
        id: 'pn2',
        l1: 'PartialNull',
        l2: 'C2',
        l3: 'L3',
        num: 10,
        dt: d2,
      },
      {
        id: 'pn3',
        l1: 'PartialNull',
        l2: 'C2',
        l3: 'L4',
        num: 30,
        dt: d3,
      },
      {
        id: 'pn4',
        l1: 'PartialNull',
        l2: 'C3',
        l3: 'L5',
        num: undefined,
        dt: undefined,
      },
      {
        id: 'pn5',
        l1: 'PartialNull',
        l2: 'C4',
        l3: 'L6',
        num: -5,
        dt: d1,
      },
      {
        id: 'pn6',
        l1: 'PartialNull',
        l2: 'C4',
        l3: 'L7',
        num: 15,
        dt: d2,
      },
    ]

    const table = constructTable({
      features: groupAggFeatures,
      data,
      columns: [
        { id: 'l1', accessorKey: 'l1' },
        { id: 'l2', accessorKey: 'l2' },
        { id: 'l3', accessorKey: 'l3' },
        { id: 'num', accessorKey: 'num', aggregationFn: 'extent' },
        { id: 'dt', accessorKey: 'dt', aggregationFn: 'extent' },
      ],
      getRowId: (r) => r.id,
      initialState: { grouping: ['l1', 'l2', 'l3'] },
    })

    const grouped = table.getGroupedRowModel()
    expect(grouped.rowsById['l1:AllNull']!.getValue('num')).toEqual([
      undefined,
      undefined,
    ])
    expect(grouped.rowsById['l1:AllNull']!.getValue('dt')).toEqual([
      undefined,
      undefined,
    ])
    expect(grouped.rowsById['l1:AllNull>l2:C2']!.getValue('num')).toEqual([
      undefined,
      undefined,
    ])

    expect(grouped.rowsById['l1:PartialNull>l2:C1']!.getValue('num')).toEqual([
      undefined,
      undefined,
    ])
    expect(grouped.rowsById['l1:PartialNull']!.getValue('num')).toEqual([
      -5, 30,
    ])
    assertExtentEqual(
      grouped.rowsById['l1:PartialNull']!.getValue('dt'),
      [d1, d3],
      '3-level grouped date extent with null children',
    )
  })
})

// ---------------------------------------------------------------------------
// 4. Upstream Immutability, Tree subRows, groupedColumnMode, _valuesCache,
//    O(N) Accessor Call Spy & Cache Invalidation
// ---------------------------------------------------------------------------

describe('PR-6 immutability, tree subRows, groupedColumnMode, _valuesCache, O(N) spy & invalidation', () => {
  it('never mutates upstream core or filtered rows across group -> regroup -> ungroup transitions', () => {
    interface FlatRow {
      id: string
      a: string
      b: string
      c: string
      val: number
    }

    const data: Array<FlatRow> = [
      { id: 'f0', a: 'A1', b: 'B1', c: 'C1', val: 10 },
      { id: 'f1', a: 'A1', b: 'B1', c: 'C2', val: 20 },
      { id: 'f2', a: 'A1', b: 'B2', c: 'C1', val: 30 },
      { id: 'f3', a: 'A2', b: 'B1', c: 'C2', val: 40 },
      { id: 'f4', a: 'A2', b: 'B2', c: 'C1', val: 50 },
    ]

    const table = constructTable({
      features: groupAggFeatures,
      data,
      columns: [
        { id: 'a', accessorKey: 'a' },
        { id: 'b', accessorKey: 'b' },
        { id: 'c', accessorKey: 'c' },
        { id: 'val', accessorKey: 'val', aggregationFn: 'sum' },
      ],
      getRowId: (r) => r.id,
    })

    const core = table.getCoreRowModel()
    const filtered = table.getFilteredRowModel()

    const snapshot = (rows: ReadonlyArray<Row<GroupAggFeatures, FlatRow>>) =>
      rows.map((r) => ({
        ref: r,
        id: r.id,
        depth: r.depth,
        parentId: r.parentId,
        subRowsRef: r.subRows,
        subRowIds: r.subRows.map((s) => s.id),
        original: r.original,
      }))

    const coreSnap = snapshot(core.flatRows)
    const filteredSnap = snapshot(filtered.flatRows)

    const transitions: ReadonlyArray<GroupingState> = [
      ['a'],
      ['a', 'b', 'c'],
      ['c', 'a'],
      [],
      ['b'],
    ]

    for (const grouping of transitions) {
      table.setGrouping(grouping)
      const grouped = table.getGroupedRowModel()
      for (const row of grouped.flatRows) {
        row.getValue('val')
      }

      for (const s of coreSnap) {
        expect(s.ref.depth).toBe(s.depth)
        expect(s.ref.parentId).toBe(s.parentId)
        expect(s.ref.subRows).toBe(s.subRowsRef)
        expect(s.ref.subRows.map((r) => r.id)).toEqual(s.subRowIds)
        expect(s.ref.original).toBe(s.original)
      }
      for (const s of filteredSnap) {
        expect(s.ref.depth).toBe(s.depth)
        expect(s.ref.parentId).toBe(s.parentId)
        expect(s.ref.subRows).toBe(s.subRowsRef)
        expect(s.ref.subRows.map((r) => r.id)).toEqual(s.subRowIds)
        expect(s.ref.original).toBe(s.original)
      }
    }
  })

  it('groups irregular nested subRows trees without mutating upstream tree rows and preserves deepest leafRows', () => {
    interface TreeRow {
      id: string
      region: string
      dept: string
      val: number
      subRows?: Array<TreeRow>
    }

    const treeData: Array<TreeRow> = [
      {
        id: 'root-1',
        region: 'US',
        dept: 'Eng',
        val: 100,
        subRows: [
          {
            id: 'child-1a',
            region: 'US',
            dept: 'Eng',
            val: 10,
            subRows: [
              { id: 'grand-1a1', region: 'US', dept: 'Eng', val: 3 },
              { id: 'grand-1a2', region: 'US', dept: 'Eng', val: 7 },
            ],
          },
          { id: 'child-1b', region: 'US', dept: 'Eng', val: 20 },
        ],
      },
      {
        id: 'root-2',
        region: 'US',
        dept: 'Ops',
        val: 50,
      },
      {
        id: 'root-3',
        region: 'EU',
        dept: 'Eng',
        val: 200,
        subRows: [{ id: 'child-3a', region: 'EU', dept: 'Eng', val: 40 }],
      },
    ]

    const table = constructTable({
      features: groupAggFeatures,
      data: treeData,
      columns: [
        { id: 'region', accessorKey: 'region' },
        { id: 'dept', accessorKey: 'dept' },
        { id: 'val', accessorKey: 'val', aggregationFn: 'sum' },
      ],
      getRowId: (r) => r.id,
      getSubRows: (r) => r.subRows,
    })

    const core = table.getCoreRowModel()
    const upstreamSnap = core.flatRows.map((r) => ({
      ref: r,
      id: r.id,
      depth: r.depth,
      parentId: r.parentId,
      subRowsRef: r.subRows,
      subRowIds: r.subRows.map((s) => s.id),
    }))

    for (const grouping of [['region'], ['region', 'dept']] as const) {
      table.setGrouping([...grouping])
      const grouped = table.getGroupedRowModel()

      // Every row in flatRows must match rowsById strictly
      for (const row of grouped.flatRows) {
        expect(grouped.rowsById[row.id]).toBe(row)
      }

      // Check deepest leafRows on US root group: root-1 descends to [grand-1a1, grand-1a2, child-1b], root-2 is leaf
      const usGroup = grouped.rowsById['region:US'] as GroupedRowWithLeaves<
        GroupAggFeatures,
        TreeRow
      >
      expect((usGroup.leafRows ?? []).map((r) => r.id)).toEqual([
        'grand-1a1',
        'grand-1a2',
        'child-1b',
        'root-2',
      ])
      // Default maxAggregationDepth=0 sums root-level grouped rows (root-1: 100 + root-2: 50 = 150)
      expect(usGroup.getValue('val')).toBe(150)

      // Cloned descendants inside grouped model must have shifted depths and updated parentIds
      const clonedRoot1 = grouped.rowsById['root-1']!
      const clonedChild1a = grouped.rowsById['child-1a']!
      const clonedGrand1a1 = grouped.rowsById['grand-1a1']!
      expect(clonedRoot1.depth).toBe(grouping.length)
      expect(clonedChild1a.depth).toBe(grouping.length + 1)
      expect(clonedChild1a.parentId).toBe('root-1')
      expect(clonedGrand1a1.depth).toBe(grouping.length + 2)
      expect(clonedGrand1a1.parentId).toBe('child-1a')

      // Upstream core tree rows must remain completely unmutated!
      for (const s of upstreamSnap) {
        expect(s.ref.depth, `upstream ${s.id} depth`).toBe(s.depth)
        expect(s.ref.parentId, `upstream ${s.id} parentId`).toBe(s.parentId)
        expect(s.ref.subRows, `upstream ${s.id} subRows ref`).toBe(s.subRowsRef)
        expect(
          s.ref.subRows.map((r) => r.id),
          `upstream ${s.id} subRowIds`,
        ).toEqual(s.subRowIds)
      }
    }
  })

  it('honors groupedColumnMode ("reorder" | "remove" | false) on visible leaf columns while preserving grouped row model', () => {
    interface ModeRow {
      id: string
      region: string
      dept: string
      amount: number
    }

    const data: Array<ModeRow> = [
      { id: 'm0', region: 'US', dept: 'Eng', amount: 10 },
      { id: 'm1', region: 'US', dept: 'Ops', amount: 25 },
      { id: 'm2', region: 'EU', dept: 'Eng', amount: 40 },
    ]

    const columns: Array<ColumnDef<GroupAggFeatures, ModeRow, unknown>> = [
      { id: 'id', accessorKey: 'id' },
      { id: 'region', accessorKey: 'region' },
      { id: 'dept', accessorKey: 'dept' },
      { id: 'amount', accessorKey: 'amount', aggregationFn: 'sum' },
    ]

    const modes: ReadonlyArray<{
      mode: GroupingColumnMode
      expectedCols: ReadonlyArray<string>
    }> = [
      { mode: 'reorder', expectedCols: ['dept', 'region', 'id', 'amount'] },
      { mode: 'remove', expectedCols: ['id', 'amount'] },
      { mode: false, expectedCols: ['id', 'region', 'dept', 'amount'] },
    ]

    const table = constructTable({
      features: groupAggFeatures,
      data,
      columns,
      getRowId: (r) => r.id,
      groupedColumnMode: 'reorder',
      initialState: { grouping: ['dept', 'region'] },
    })

    for (const { mode, expectedCols } of modes) {
      table.setOptions((prev) => ({ ...prev, groupedColumnMode: mode }))
      expect(
        table.getVisibleLeafColumns().map((c) => c.id),
        `groupedColumnMode=${String(mode)}`,
      ).toEqual(expectedCols)

      const grouped = table.getGroupedRowModel()
      expect(grouped.rows.map((r) => r.id)).toEqual(['dept:Eng', 'dept:Ops'])
      expect(grouped.rows[0]!.getValue('amount')).toBe(50)
      expect(grouped.rows[1]!.getValue('amount')).toBe(25)
    }
  })

  it('honors pre-populated row._valuesCache (_valuesCacheVersion === undefined) for both grouping keys and aggregated values', () => {
    interface CachedGroupRow {
      id: string
      groupKey: string
      subKey: string
      amount: number
      tag: string
    }

    const data: Array<CachedGroupRow> = [
      {
        id: 'p0',
        groupKey: 'RAW-X',
        subKey: 'RAW-S1',
        amount: 999,
        tag: 'raw-a',
      },
      {
        id: 'p1',
        groupKey: 'RAW-X',
        subKey: 'RAW-S2',
        amount: 888,
        tag: 'raw-b',
      },
      {
        id: 'p2',
        groupKey: 'RAW-Y',
        subKey: 'RAW-S1',
        amount: 777,
        tag: 'raw-c',
      },
      {
        id: 'p3',
        groupKey: 'RAW-Y',
        subKey: 'RAW-S2',
        amount: 666,
        tag: 'raw-d',
      },
    ]

    const overrides: Record<
      string,
      { groupKey: string; subKey: string; amount: number; tag: string }
    > = {
      p0: { groupKey: 'CACHED-A', subKey: 'SUB-1', amount: 10, tag: 't1' },
      p1: { groupKey: 'CACHED-A', subKey: 'SUB-2', amount: 30, tag: 't2' },
      p2: { groupKey: 'CACHED-A', subKey: 'SUB-2', amount: 20, tag: 't1' },
      p3: { groupKey: 'CACHED-B', subKey: 'SUB-1', amount: 50, tag: 't3' },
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
              const ov = overrides[row.id]
              if (ov) {
                row._valuesCacheVersion = undefined
                row._valuesCache['groupKey'] = ov.groupKey
                row._valuesCache['subKey'] = ov.subKey
                row._valuesCache['amount'] = ov.amount
                row._valuesCache['amountStats'] = ov.amount
                row._valuesCache['tag'] = ov.tag
              }
            }
          }
          return model
        }
      }
    }

    const prePopFeatures = testFeatures({
      columnGroupingFeature,
      rowAggregationFeature,
      coreRowModel: createPrePopulatedCoreRowModel(),
      groupedRowModel: createGroupedRowModel(),
      aggregationFns,
    })

    const table = constructTable({
      features: prePopFeatures,
      data,
      columns: [
        { id: 'groupKey', accessorKey: 'groupKey' },
        { id: 'subKey', accessorKey: 'subKey' },
        { id: 'amount', accessorKey: 'amount', aggregationFn: 'sum' },
        {
          id: 'amountStats',
          accessorKey: 'amount',
          aggregationFn: ['mean', 'min', 'max', 'extent', 'median'],
        },
        { id: 'tag', accessorKey: 'tag', aggregationFn: 'uniqueCount' },
      ],
      getRowId: (r) => r.id,
      initialState: { grouping: ['groupKey', 'subKey'] },
    })

    // Do NOT call row.getValue() beforehand! Grouping + aggregation must read pre-populated _valuesCache
    const grouped = table.getGroupedRowModel()
    expect(grouped.rows.map((r) => r.id)).toEqual([
      'groupKey:CACHED-A',
      'groupKey:CACHED-B',
    ])

    const groupA = grouped.rowsById['groupKey:CACHED-A']!
    const groupASub2 = grouped.rowsById['groupKey:CACHED-A>subKey:SUB-2']!
    const groupB = grouped.rowsById['groupKey:CACHED-B']!

    // CACHED-A has amounts [10, 30, 20] => sum=60, mean=20, min=10, max=30, extent=[10,30], median=20, unique tags={t1,t2}=2
    expect(groupA.getValue('amount')).toBe(60)
    expect(groupA.getValue('tag')).toBe(2)
    expect(groupA.getValue('amountStats')).toEqual({
      mean: 20,
      min: 10,
      max: 30,
      extent: [10, 30],
      median: 20,
    })

    // CACHED-A > SUB-2 has amounts [30, 20] => sum=50, mean=25, extent=[20,30], median=25, unique tags={t2,t1}=2
    expect(groupASub2.getValue('amount')).toBe(50)
    expect(groupASub2.getValue('tag')).toBe(2)
    expect(groupASub2.getValue('amountStats')).toEqual({
      mean: 25,
      min: 20,
      max: 30,
      extent: [20, 30],
      median: 25,
    })

    // CACHED-B has amount [50] => sum=50, tag='t3' => uniqueCount=1
    expect(groupB.getValue('amount')).toBe(50)
    expect(groupB.getValue('tag')).toBe(1)

    // Verify consistency with row.getValue()
    for (const row of table.getCoreRowModel().flatRows) {
      const ov = overrides[row.id]!
      expect(row.getValue('groupKey')).toBe(ov.groupKey)
      expect(row.getValue('amount')).toBe(ov.amount)
      expect(row.getValue('amountStats')).toBe(ov.amount)
      expect(row.getValue('tag')).toBe(ov.tag)
    }
  })

  it('avoids redundant ancestor leaf re-reads on 3-level grouped tables (O(N) accessorFn & leaf getValue spy for sum, mean, uniqueCount)', () => {
    interface SpyRow {
      id: string
      l1: string
      l2: string
      l3: string
      sumVal: number
      meanVal: number
      uniqVal: string
    }

    // 2 x 3 x 4 = 24 leaf groups, 5 rows per leaf group => N = 120 rows
    const data: Array<SpyRow> = []
    for (let i = 0; i < 120; i++) {
      data.push({
        id: `spy-${i}`,
        l1: `L1-${i % 2}`,
        l2: `L2-${Math.floor(i / 2) % 3}`,
        l3: `L3-${Math.floor(i / 6) % 4}`,
        sumVal: (i % 17) + 1,
        meanVal: (i % 13) * 2,
        uniqVal: `tag-${i % 9}`,
      })
    }

    for (const order of ['top-down', 'bottom-up'] as const) {
      const accessorCalls: Record<string, Map<string, number>> = {
        l1: new Map(),
        l2: new Map(),
        l3: new Map(),
        sumVal: new Map(),
        meanVal: new Map(),
        uniqVal: new Map(),
      }
      const leafGetValueCalls: Record<string, number> = {
        sumVal: 0,
        meanVal: 0,
        uniqVal: 0,
      }

      const bumpAccessor = (col: string, rowId: string) => {
        const m = accessorCalls[col]!
        m.set(rowId, (m.get(rowId) ?? 0) + 1)
      }

      const createSpyCoreRowModel = <
        TFeatures extends TableFeatures,
        TData extends RowData,
      >() => {
        const baseFactory = createCoreRowModel<TFeatures, TData>()
        return (table: Table<TFeatures, TData>) => {
          const getBase = baseFactory(table)
          const wrapped = new WeakSet<object>()
          return (): RowModel<TFeatures, TData> => {
            const model = getBase()
            if (!wrapped.has(model)) {
              wrapped.add(model)
              for (const row of model.flatRows) {
                const origGetValue = row.getValue
                row.getValue = function <TValue>(
                  this: Row<TFeatures, TData>,
                  colId: string,
                ): TValue {
                  if (colId in leafGetValueCalls) {
                    leafGetValueCalls[colId] =
                      (leafGetValueCalls[colId] ?? 0) + 1
                  }
                  return origGetValue.call(this, colId) as TValue
                }
              }
            }
            return model
          }
        }
      }

      const spyFeatures = testFeatures({
        columnGroupingFeature,
        rowAggregationFeature,
        coreRowModel: createSpyCoreRowModel(),
        groupedRowModel: createGroupedRowModel(),
        aggregationFns,
      })

      const table = constructTable({
        features: spyFeatures,
        data,
        columns: [
          {
            id: 'l1',
            accessorFn: (r) => {
              bumpAccessor('l1', r.id)
              return r.l1
            },
          },
          {
            id: 'l2',
            accessorFn: (r) => {
              bumpAccessor('l2', r.id)
              return r.l2
            },
          },
          {
            id: 'l3',
            accessorFn: (r) => {
              bumpAccessor('l3', r.id)
              return r.l3
            },
          },
          {
            id: 'sumVal',
            accessorFn: (r) => {
              bumpAccessor('sumVal', r.id)
              return r.sumVal
            },
            aggregationFn: 'sum',
          },
          {
            id: 'meanVal',
            accessorFn: (r) => {
              bumpAccessor('meanVal', r.id)
              return r.meanVal
            },
            aggregationFn: 'mean',
          },
          {
            id: 'uniqVal',
            accessorFn: (r) => {
              bumpAccessor('uniqVal', r.id)
              return r.uniqVal
            },
            aggregationFn: 'uniqueCount',
          },
        ],
        getRowId: (r) => r.id,
        initialState: { grouping: ['l1', 'l2', 'l3'] },
      })

      const grouped = table.getGroupedRowModel()
      const groupNodesByDepth: [
        Array<Row<typeof spyFeatures, SpyRow>>,
        Array<Row<typeof spyFeatures, SpyRow>>,
        Array<Row<typeof spyFeatures, SpyRow>>,
      ] = [[], [], []]

      for (const row of grouped.flatRows) {
        if (row.getIsGrouped()) {
          groupNodesByDepth[row.depth as 0 | 1 | 2].push(row)
        }
      }

      const depthOrder: ReadonlyArray<0 | 1 | 2> =
        order === 'top-down' ? [0, 1, 2] : [2, 1, 0]

      for (const d of depthOrder) {
        for (const groupRow of groupNodesByDepth[d]) {
          const leafOriginals = (
            (groupRow as GroupedRowWithLeaves<typeof spyFeatures, SpyRow>)
              .leafRows ?? []
          ).map((r) => r.original)

          expect(groupRow.getValue('sumVal')).toBe(
            refSum(leafOriginals.map((r) => r.sumVal)),
          )
          assertScalarEqual(
            groupRow.getValue('meanVal'),
            refMean(leafOriginals.map((r) => r.meanVal)),
            `${order} d=${d} ${groupRow.id} mean`,
            1e-12,
          )
          expect(groupRow.getValue('uniqVal')).toBe(
            refUniqueCount(leafOriginals.map((r) => r.uniqVal)),
          )
        }
      }

      // Every leaf row's accessorFn must be invoked exactly ONCE per column
      for (const colId of [
        'l1',
        'l2',
        'l3',
        'sumVal',
        'meanVal',
        'uniqVal',
      ] as const) {
        for (const row of data) {
          expect(
            accessorCalls[colId]!.get(row.id),
            `${order} accessorFn(${colId}) for ${row.id}`,
          ).toBe(1)
        }
      }

      // Leaf row.getValue() must NOT be re-invoked at every ancestor level (O(N), NOT 3*N!)
      expect(
        leafGetValueCalls['sumVal'],
        `${order} leaf getValue(sumVal)`,
      ).toBeLessThanOrEqual(data.length)
      expect(
        leafGetValueCalls['meanVal'],
        `${order} leaf getValue(meanVal)`,
      ).toBeLessThanOrEqual(data.length)
      expect(
        leafGetValueCalls['uniqVal'],
        `${order} leaf getValue(uniqVal)`,
      ).toBeLessThanOrEqual(data.length)
    }
  })

  it('invalidates grouped row model and aggregation caches when data, columns, defaultColumn, or grouping changes', () => {
    interface InvRow {
      id: string
      region: string
      dept: string
      amount: number
      alt: number
    }

    const data1: Array<InvRow> = [
      { id: 'i0', region: 'US', dept: 'Eng', amount: 10, alt: 100 },
      { id: 'i1', region: 'US', dept: 'Ops', amount: 30, alt: 200 },
      { id: 'i2', region: 'EU', dept: 'Eng', amount: 50, alt: 300 },
    ]

    const cols1: Array<ColumnDef<GroupAggFeatures, InvRow, unknown>> = [
      { id: 'region', accessorFn: (r) => r.region },
      { id: 'dept', accessorFn: (r) => r.dept },
      { id: 'amount', accessorFn: (r) => r.amount, aggregationFn: 'sum' },
      { id: 'defaulted', accessorFn: (r) => r.amount },
      { id: 'fromDefaultAcc', header: 'FromDefaultAcc', aggregationFn: 'sum' },
    ]

    const table = constructTable({
      features: groupAggFeatures,
      data: data1,
      columns: cols1,
      defaultColumn: {
        aggregationFn: 'sum',
        accessorFn: (r: InvRow) => r.amount,
      },
      getRowId: (r) => r.id,
      initialState: { grouping: ['region', 'dept'] },
    })

    // Warm all caches
    expect(
      table.getGroupedRowModel().rowsById['region:US']!.getValue('amount'),
    ).toBe(40)
    expect(
      table.getGroupedRowModel().rowsById['region:US']!.getValue('defaulted'),
    ).toBe(40)
    expect(
      table
        .getGroupedRowModel()
        .rowsById['region:US']!.getValue('fromDefaultAcc'),
    ).toBe(40)
    expect(table.getColumn('amount')!.getAggregationValue()).toBe(90)

    // 1. Update data -> must immediately reflect new values & new group
    const data2: Array<InvRow> = [
      { id: 'i0', region: 'US', dept: 'Eng', amount: 100, alt: 1 },
      { id: 'i1', region: 'US', dept: 'Ops', amount: 25, alt: 2 },
      { id: 'i2', region: 'APAC', dept: 'Eng', amount: 75, alt: 3 },
    ]
    table.setOptions((prev) => ({ ...prev, data: data2 }))
    expect(table.getGroupedRowModel().rows.map((r) => r.id)).toEqual([
      'region:US',
      'region:APAC',
    ])
    expect(
      table.getGroupedRowModel().rowsById['region:US']!.getValue('amount'),
    ).toBe(125)
    expect(table.getColumn('amount')!.getAggregationValue()).toBe(200)

    // 2. Update ONLY columns (keep data2 ref identical) -> swap accessorFn & aggregationFn
    const cols2: Array<ColumnDef<GroupAggFeatures, InvRow, unknown>> = [
      { id: 'region', accessorFn: (r) => r.region },
      { id: 'dept', accessorFn: (r) => r.dept },
      { id: 'amount', accessorFn: (r) => r.amount * 2, aggregationFn: 'max' },
      { id: 'defaulted', accessorFn: (r) => r.amount },
      { id: 'fromDefaultAcc', header: 'FromDefaultAcc', aggregationFn: 'sum' },
    ]
    table.setOptions((prev) => ({ ...prev, columns: cols2 }))
    expect(
      table.getGroupedRowModel().rowsById['region:US']!.getValue('amount'),
    ).toBe(200)
    expect(table.getColumn('amount')!.getAggregationValue()).toBe(200)

    // 3. Update ONLY defaultColumn (keep BOTH data2 and cols2 refs identical)
    table.setOptions((prev) => ({
      ...prev,
      defaultColumn: {
        aggregationFn: 'min',
        accessorFn: (r: InvRow) => r.alt,
      },
    }))
    // 'defaulted' inherits aggregationFn: 'min' on r.amount => min(100, 25) = 25
    expect(
      table.getGroupedRowModel().rowsById['region:US']!.getValue('defaulted'),
    ).toBe(25)
    // 'fromDefaultAcc' inherits accessorFn: (r) => r.alt with sum => 1 + 2 = 3
    expect(
      table
        .getGroupedRowModel()
        .rowsById['region:US']!.getValue('fromDefaultAcc'),
    ).toBe(3)

    // 4. Mutate grouping state transitions
    table.setGrouping(['dept', 'region'])
    expect(table.getGroupedRowModel().rows.map((r) => r.id)).toEqual([
      'dept:Eng',
      'dept:Ops',
    ])
    expect(
      table.getGroupedRowModel().rowsById['dept:Eng']!.getValue('defaulted'),
    ).toBe(75)

    table.setGrouping([])
    expect(table.getGroupedRowModel().rows.map((r) => r.id)).toEqual([
      'i0',
      'i1',
      'i2',
    ])

    table.setGrouping(['region'])
    expect(table.getGroupedRowModel().rows.map((r) => r.id)).toEqual([
      'region:US',
      'region:APAC',
    ])
  })
})

// ---------------------------------------------------------------------------
// 5. PR-6 Round 2: Prototype-Safe _valuesCache, row.getValue Overrides &
//    Order-Preserving Cloned leafRows
// ---------------------------------------------------------------------------

describe('PR-6 Round 2: prototype-safe _valuesCache, row.getValue overrides & order-preserving cloned leafRows', () => {
  it('handles prototype-named column IDs ("toString", "constructor", "valueOf") on both null-proto and plain-object _valuesCache rows', () => {
    type ProtoDataRow = Record<string, unknown> & { id: string }

    const makeProtoRow = (
      id: string,
      groupStr: string,
      num: number,
      tag: string,
    ): ProtoDataRow => {
      const row: ProtoDataRow = { id }
      const setField = (key: string, val: unknown) => {
        row[key] = val
      }
      setField('toString', groupStr)
      setField('constructor', num)
      setField('valueOf', tag)
      return row
    }

    const data: Array<ProtoDataRow> = [
      makeProtoRow('p0', 'G1', 10, 'tagA'),
      makeProtoRow('p1', 'G1', 30, 'tagB'),
      makeProtoRow('p2', 'G2', 50, 'tagA'),
    ]

    const columns: Array<ColumnDef<GroupAggFeatures, ProtoDataRow, unknown>> = [
      { id: 'toString', accessorKey: 'toString' },
      {
        id: 'constructor',
        accessorKey: 'constructor',
        aggregationFn: ['sum', 'mean', 'min', 'max', 'median'],
      },
      { id: 'valueOf', accessorKey: 'valueOf', aggregationFn: 'uniqueCount' },
    ]

    // Case A: Standard null-prototype makeObjectMap() _valuesCache rows
    const stdTable = constructTable({
      features: groupAggFeatures,
      data,
      columns,
      getRowId: (r) => r.id,
      initialState: { grouping: ['toString'] },
    })

    const stdGrouped = stdTable.getGroupedRowModel()
    expect(stdGrouped.rows.map((r) => r.id)).toEqual([
      'toString:G1',
      'toString:G2',
    ])
    expect(stdGrouped.rowsById['toString:G1']!.getValue('constructor')).toEqual(
      {
        sum: 40,
        mean: 20,
        min: 10,
        max: 30,
        median: 20,
      },
    )
    expect(stdGrouped.rowsById['toString:G1']!.getValue('valueOf')).toBe(2)
    expect(stdGrouped.rowsById['toString:G2']!.getValue('constructor')).toEqual(
      {
        sum: 50,
        mean: 50,
        min: 50,
        max: 50,
        median: 50,
      },
    )
    expect(stdGrouped.rowsById['toString:G2']!.getValue('valueOf')).toBe(1)

    // Case B: Custom coreRowModel rows with plain {} (Object.prototype) _valuesCache
    // and _valuesCacheVersion = undefined. Inherited Object.prototype.toString /
    // constructor / valueOf MUST NOT leak as cached values, while own cached keys win.
    const createPlainCacheCoreRowModel = <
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
              const plainCache: Record<string, unknown> = {}
              if (row.id === 'p0') {
                // Own override on p0 only; p1 & p2 leave 'constructor' uncached on plain {}
                plainCache['constructor'] = 100
              }
              row._valuesCache = plainCache
              row._valuesCacheVersion = undefined
            }
          }
          return model
        }
      }
    }

    const plainCacheFeatures = testFeatures({
      columnGroupingFeature,
      rowAggregationFeature,
      coreRowModel: createPlainCacheCoreRowModel(),
      groupedRowModel: createGroupedRowModel(),
      aggregationFns,
    })

    const plainTable = constructTable({
      features: plainCacheFeatures,
      data,
      columns: [
        { id: 'toString', accessorKey: 'toString' },
        {
          id: 'constructor',
          accessorKey: 'constructor',
          aggregationFn: ['sum', 'mean', 'min', 'max', 'median'],
        },
        { id: 'valueOf', accessorKey: 'valueOf', aggregationFn: 'uniqueCount' },
      ],
      getRowId: (r) => r.id,
      initialState: { grouping: ['toString'] },
    })

    const plainGrouped = plainTable.getGroupedRowModel()
    expect(plainGrouped.rows.map((r) => r.id)).toEqual([
      'toString:G1',
      'toString:G2',
    ])
    // G1: p0 has own cached 100, p1 reads original 30 => sum=130, mean=65, min=30, max=100, median=65
    expect(
      plainGrouped.rowsById['toString:G1']!.getValue('constructor'),
    ).toEqual({
      sum: 130,
      mean: 65,
      min: 30,
      max: 100,
      median: 65,
    })
    expect(plainGrouped.rowsById['toString:G1']!.getValue('valueOf')).toBe(2)
    // G2: p2 leaves 'constructor' uncached on plain {} => must read original 50 (NOT Object)
    expect(
      plainGrouped.rowsById['toString:G2']!.getValue('constructor'),
    ).toEqual({
      sum: 50,
      mean: 50,
      min: 50,
      max: 50,
      median: 50,
    })
    expect(plainGrouped.rowsById['toString:G2']!.getValue('valueOf')).toBe(1)
  })

  it('invokes vi.spyOn(row, "getValue") and own-property row.getValue overrides on plain accessorKey columns during groupBy and aggregation', () => {
    interface OverridePlainRow {
      id: string
      groupCol: string
      subCol: string
      val: number
      tag: string
    }

    const data: Array<OverridePlainRow> = [
      { id: 'r0', groupCol: 'G1', subCol: 'S1', val: 10, tag: 'a' },
      { id: 'r1', groupCol: 'G1', subCol: 'S1', val: 20, tag: 'b' },
      { id: 'r2', groupCol: 'G1', subCol: 'S2', val: 30, tag: 'c' },
      { id: 'r3', groupCol: 'G2', subCol: 'S1', val: 40, tag: 'd' },
    ]

    let r1Spy: ReturnType<typeof vi.spyOn> | undefined

    const createSpiedCoreRowModel = <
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
              if (row.id === 'r1') {
                r1Spy = vi.spyOn(row, 'getValue')
              } else if (row.id === 'r2') {
                row.getValue = function <TValue>(colId: string): TValue {
                  if (colId === 'groupCol') return 'OVERRIDE-G' as TValue
                  if (colId === 'subCol') return 'OVERRIDE-S' as TValue
                  if (
                    colId === 'sumCol' ||
                    colId === 'meanCol' ||
                    colId === 'medCol'
                  ) {
                    return 1000 as TValue
                  }
                  if (colId === 'uniqCol') return 'override-tag' as TValue
                  return undefined as TValue
                }
              }
            }
          }
          return model
        }
      }
    }

    const spiedFeatures = testFeatures({
      columnGroupingFeature,
      rowAggregationFeature,
      coreRowModel: createSpiedCoreRowModel(),
      groupedRowModel: createGroupedRowModel(),
      aggregationFns,
    })

    const table = constructTable({
      features: spiedFeatures,
      data,
      columns: [
        { id: 'groupCol', accessorKey: 'groupCol' },
        { id: 'subCol', accessorKey: 'subCol' },
        { id: 'sumCol', accessorKey: 'val', aggregationFn: 'sum' },
        { id: 'meanCol', accessorKey: 'val', aggregationFn: 'mean' },
        { id: 'medCol', accessorKey: 'val', aggregationFn: 'median' },
        { id: 'uniqCol', accessorKey: 'tag', aggregationFn: 'uniqueCount' },
      ],
      getRowId: (r) => r.id,
      initialState: { grouping: ['groupCol', 'subCol'] },
    })

    const grouped = table.getGroupedRowModel()

    // r2's own getValue override must route it into OVERRIDE-G > OVERRIDE-S (NOT G1 > S2)
    expect(grouped.rows.map((r) => r.id)).toEqual([
      'groupCol:G1',
      'groupCol:OVERRIDE-G',
      'groupCol:G2',
    ])

    const g1 = grouped.rowsById['groupCol:G1']!
    const overrideG = grouped.rowsById['groupCol:OVERRIDE-G']!
    const overrideSub =
      grouped.rowsById['groupCol:OVERRIDE-G>subCol:OVERRIDE-S']!

    // G1 contains r0 (10, 'a') & r1 (20, 'b')
    expect(g1.getValue('sumCol')).toBe(30)
    expect(g1.getValue('meanCol')).toBe(15)
    expect(g1.getValue('medCol')).toBe(15)
    expect(g1.getValue('uniqCol')).toBe(2)

    // OVERRIDE-G contains r2 with overridden values (1000, 'override-tag')
    expect(overrideG.getValue('sumCol')).toBe(1000)
    expect(overrideG.getValue('meanCol')).toBe(1000)
    expect(overrideG.getValue('medCol')).toBe(1000)
    expect(overrideG.getValue('uniqCol')).toBe(1)
    expect(overrideSub.getValue('sumCol')).toBe(1000)

    // r1's vi.spyOn(row, 'getValue') MUST have been invoked for groupBy & all 4 aggregations
    expect(r1Spy).toBeDefined()
    const spiedColsSeen = r1Spy!.mock.calls.map(
      (args: ReadonlyArray<unknown>) => args[0],
    )
    expect(spiedColsSeen.length).toBeGreaterThanOrEqual(6)
    expect(spiedColsSeen).toContain('groupCol')
    expect(spiedColsSeen).toContain('subCol')
    expect(spiedColsSeen).toContain('sumCol')
    expect(spiedColsSeen).toContain('meanCol')
    expect(spiedColsSeen).toContain('medCol')
    expect(spiedColsSeen).toContain('uniqCol')
  })

  it('preserves exact original encounter order and strict cloned leaf identity on 2-level & 3-level parent leafRows for order-sensitive aggregations', () => {
    interface OrderRow {
      id: string
      l1: string
      l2: string
      l3: string
    }

    // Interleaved rows where sub-group clustered order differs from original encounter order:
    //   2-level l1:A => original: r0,r1,r2,r3,r4,r5 (clustered would be r0,r2,r4,r1,r3,r5)
    //   3-level l1:A>l2:X => original: r0,r2,r4 (clustered would be r0,r4,r2)
    //   3-level l1:A>l2:Y => original: r1,r3,r5 (clustered would be r1,r5,r3)
    const data: Array<OrderRow> = [
      { id: 'r0', l1: 'A', l2: 'X', l3: 'P' },
      { id: 'r1', l1: 'A', l2: 'Y', l3: 'Q' },
      { id: 'r2', l1: 'A', l2: 'X', l3: 'R' },
      { id: 'r3', l1: 'A', l2: 'Y', l3: 'P' },
      { id: 'r4', l1: 'A', l2: 'X', l3: 'P' },
      { id: 'r5', l1: 'A', l2: 'Y', l3: 'Q' },
    ]

    const joinIds = constructAggregationFn<
      GroupAggFeatures,
      OrderRow,
      unknown,
      string
    >({
      aggregate: ({ rows }) => rows.map((r) => r.id).join(','),
    })

    const table = constructTable({
      features: groupAggFeatures,
      data,
      columns: [
        { id: 'l1', accessorKey: 'l1' },
        { id: 'l2', accessorKey: 'l2' },
        { id: 'l3', accessorKey: 'l3' },
        { id: 'joinOrder', accessorKey: 'id', aggregationFn: joinIds },
      ],
      getRowId: (r) => r.id,
    })

    const core = table.getCoreRowModel()

    // 1. 2-level grouping ['l1', 'l2']
    table.setGrouping(['l1', 'l2'])
    const grouped2 = table.getGroupedRowModel()
    const g2Root = grouped2.rowsById['l1:A'] as GroupedRowWithLeaves<
      GroupAggFeatures,
      OrderRow
    >
    const g2X = grouped2.rowsById['l1:A>l2:X'] as GroupedRowWithLeaves<
      GroupAggFeatures,
      OrderRow
    >
    const g2Y = grouped2.rowsById['l1:A>l2:Y'] as GroupedRowWithLeaves<
      GroupAggFeatures,
      OrderRow
    >

    expect(g2Root.getValue('joinOrder')).toBe('r0,r1,r2,r3,r4,r5')
    expect(g2X.getValue('joinOrder')).toBe('r0,r2,r4')
    expect(g2Y.getValue('joinOrder')).toBe('r1,r3,r5')
    expect((g2Root.leafRows ?? []).map((r) => r.id)).toEqual([
      'r0',
      'r1',
      'r2',
      'r3',
      'r4',
      'r5',
    ])
    for (const groupNode of [g2Root, g2X, g2Y]) {
      for (const leaf of groupNode.leafRows ?? []) {
        expect(leaf, `2-level ${groupNode.id} leaf ${leaf.id} === rowsById`).toBe(
          grouped2.rowsById[leaf.id],
        )
        expect(
          leaf,
          `2-level ${groupNode.id} leaf ${leaf.id} !== core`,
        ).not.toBe(core.rowsById[leaf.id])
        expect(leaf.depth).toBe(2)
      }
    }

    // 2. 3-level grouping ['l1', 'l2', 'l3']
    table.setGrouping(['l1', 'l2', 'l3'])
    const grouped3 = table.getGroupedRowModel()
    const g3Root = grouped3.rowsById['l1:A'] as GroupedRowWithLeaves<
      GroupAggFeatures,
      OrderRow
    >
    const g3X = grouped3.rowsById['l1:A>l2:X'] as GroupedRowWithLeaves<
      GroupAggFeatures,
      OrderRow
    >
    const g3Y = grouped3.rowsById['l1:A>l2:Y'] as GroupedRowWithLeaves<
      GroupAggFeatures,
      OrderRow
    >
    const g3XP = grouped3.rowsById['l1:A>l2:X>l3:P'] as GroupedRowWithLeaves<
      GroupAggFeatures,
      OrderRow
    >
    const g3YQ = grouped3.rowsById['l1:A>l2:Y>l3:Q'] as GroupedRowWithLeaves<
      GroupAggFeatures,
      OrderRow
    >

    expect(g3Root.getValue('joinOrder')).toBe('r0,r1,r2,r3,r4,r5')
    expect(g3X.getValue('joinOrder')).toBe('r0,r2,r4')
    expect(g3Y.getValue('joinOrder')).toBe('r1,r3,r5')
    expect(g3XP.getValue('joinOrder')).toBe('r0,r4')
    expect(g3YQ.getValue('joinOrder')).toBe('r1,r5')

    expect((g3Root.leafRows ?? []).map((r) => r.id)).toEqual([
      'r0',
      'r1',
      'r2',
      'r3',
      'r4',
      'r5',
    ])
    expect((g3X.leafRows ?? []).map((r) => r.id)).toEqual(['r0', 'r2', 'r4'])
    expect((g3Y.leafRows ?? []).map((r) => r.id)).toEqual(['r1', 'r3', 'r5'])

    for (const groupNode of [g3Root, g3X, g3Y, g3XP, g3YQ]) {
      for (const leaf of groupNode.leafRows ?? []) {
        expect(leaf, `3-level ${groupNode.id} leaf ${leaf.id} === rowsById`).toBe(
          grouped3.rowsById[leaf.id],
        )
        expect(
          leaf,
          `3-level ${groupNode.id} leaf ${leaf.id} !== core`,
        ).not.toBe(core.rowsById[leaf.id])
        expect(leaf.depth).toBe(3)
      }
    }
  })
})

// ---------------------------------------------------------------------------
// 6. PR-6 Round 3c: Red-Team Edge Cases & Fused Cache Invalidation
// ---------------------------------------------------------------------------

describe('PR-6 Round 3c: red-team edge cases & fused cache invalidation', () => {
  it('does not eagerly evaluate or warn on unread auto-aggregation columns with partial registry', () => {
    interface PartialRegRow {
      id: string
      region: string
      amount: number
      createdAt: Date
      extra: number
    }

    const partialFeatures = testFeatures({
      columnGroupingFeature,
      rowAggregationFeature,
      coreRowModel: createCoreRowModel(),
      groupedRowModel: createGroupedRowModel(),
      aggregationFns: {
        sum: aggregationFn_sum,
      },
    })

    let unreadAccessorCalls = 0
    const data: Array<PartialRegRow> = [
      {
        id: 'p0',
        region: 'US',
        amount: 10,
        createdAt: new Date(Date.UTC(2024, 0, 1)),
        extra: 1,
      },
      {
        id: 'p1',
        region: 'US',
        amount: 30,
        createdAt: new Date(Date.UTC(2024, 5, 1)),
        extra: 2,
      },
      {
        id: 'p2',
        region: 'EU',
        amount: 50,
        createdAt: new Date(Date.UTC(2024, 11, 1)),
        extra: 3,
      },
    ]

    const table = constructTable({
      features: partialFeatures,
      data,
      columns: [
        { id: 'region', accessorKey: 'region' },
        { id: 'amount', accessorKey: 'amount', aggregationFn: 'sum' },
        { id: 'createdAt', accessorKey: 'createdAt' },
        {
          id: 'unreadSpy',
          accessorFn: (r) => {
            unreadAccessorCalls++
            return r.extra
          },
        },
      ],
      getRowId: (r) => r.id,
      initialState: { grouping: ['region'] },
    })

    const coreRow0 = table.getCoreRowModel().rows[0]!
    const getValueSpy = vi.spyOn(coreRow0, 'getValue')
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    try {
      const grouped = table.getGroupedRowModel()
      expect(grouped.rows[0]!.getValue('amount')).toBe(40)
      expect(warnSpy).toHaveBeenCalledTimes(0)
      expect(unreadAccessorCalls).toBe(0)

      const calledColIds = getValueSpy.mock.calls.map((args) => args[0])
      expect(calledColIds).not.toContain('createdAt')
      expect(calledColIds).not.toContain('unreadSpy')
    } finally {
      warnSpy.mockRestore()
      getValueSpy.mockRestore()
    }
  })

  it('passes cloned rows (depth, parentId, rowsById identity) to custom merge-less aggregate on all depths for flat and tree subRows inputs', () => {
    interface FlatCloneRow {
      id: string
      l1: string
      l2: string
      l3: string
    }

    interface ObservedRowInfo<
      TFeatures extends TableFeatures,
      TData extends RowData,
    > {
      id: string
      depth: number
      parentId: string | undefined
      isCore: boolean
      ref: Row<TFeatures, TData>
    }

    const flatData: Array<FlatCloneRow> = [
      { id: 'r0', l1: 'A', l2: 'X', l3: 'P' },
      { id: 'r1', l1: 'A', l2: 'Y', l3: 'Q' },
      { id: 'r2', l1: 'A', l2: 'X', l3: 'R' },
      { id: 'r3', l1: 'A', l2: 'Y', l3: 'P' },
      { id: 'r4', l1: 'A', l2: 'X', l3: 'P' },
      { id: 'r5', l1: 'A', l2: 'Y', l3: 'Q' },
    ]

    for (const grouping of [
      ['l1', 'l2'],
      ['l1', 'l2', 'l3'],
    ] as ReadonlyArray<GroupingState>) {
      const coreRowSet = new Set<Row<GroupAggFeatures, FlatCloneRow>>()
      const inspectFn = constructAggregationFn<
        GroupAggFeatures,
        FlatCloneRow,
        unknown,
        Array<ObservedRowInfo<GroupAggFeatures, FlatCloneRow>>
      >({
        aggregate: ({ rows }) =>
          rows.map((r) => ({
            id: r.id,
            depth: r.depth,
            parentId: r.parentId,
            isCore: coreRowSet.has(r),
            ref: r,
          })),
      })

      const table = constructTable({
        features: groupAggFeatures,
        data: flatData,
        columns: [
          { id: 'l1', accessorKey: 'l1' },
          { id: 'l2', accessorKey: 'l2' },
          { id: 'l3', accessorKey: 'l3' },
          { id: 'inspect', accessorKey: 'id', aggregationFn: inspectFn },
        ],
        getRowId: (r) => r.id,
        initialState: { grouping },
      })

      for (const r of table.getCoreRowModel().flatRows) {
        coreRowSet.add(r)
      }

      const grouped = table.getGroupedRowModel()
      const rootNode = grouped.rows[0]!
      const depth1X = rootNode.subRows[0]!
      const depth1Y = rootNode.subRows[1]!

      // Read custom merge-less aggregate BEFORE accessing grouped.flatRows / grouped.rowsById
      const rootObserved = rootNode.getValue('inspect') as Array<
        ObservedRowInfo<GroupAggFeatures, FlatCloneRow>
      >
      const xObserved = depth1X.getValue('inspect') as Array<
        ObservedRowInfo<GroupAggFeatures, FlatCloneRow>
      >
      const yObserved = depth1Y.getValue('inspect') as Array<
        ObservedRowInfo<GroupAggFeatures, FlatCloneRow>
      >

      expect(rootObserved.map((o) => o.id)).toEqual([
        'r0',
        'r1',
        'r2',
        'r3',
        'r4',
        'r5',
      ])
      expect(xObserved.map((o) => o.id)).toEqual(['r0', 'r2', 'r4'])
      expect(yObserved.map((o) => o.id)).toEqual(['r1', 'r3', 'r5'])

      const allObservedLists: Array<{
        label: string
        items: Array<ObservedRowInfo<GroupAggFeatures, FlatCloneRow>>
      }> = [
        { label: `d0(${grouping.length})`, items: rootObserved },
        { label: `d1X(${grouping.length})`, items: xObserved },
        { label: `d1Y(${grouping.length})`, items: yObserved },
      ]

      if (grouping.length === 3) {
        const depth2XP = depth1X.subRows[0]!
        const depth2XR = depth1X.subRows[1]!
        allObservedLists.push(
          {
            label: 'd2XP',
            items: depth2XP.getValue('inspect') as Array<
              ObservedRowInfo<GroupAggFeatures, FlatCloneRow>
            >,
          },
          {
            label: 'd2XR',
            items: depth2XR.getValue('inspect') as Array<
              ObservedRowInfo<GroupAggFeatures, FlatCloneRow>
            >,
          },
        )
      }

      const expectedParentId = (orig: FlatCloneRow): string =>
        grouping.length === 2
          ? `l1:${orig.l1}>l2:${orig.l2}`
          : `l1:${orig.l1}>l2:${orig.l2}>l3:${orig.l3}`

      for (const { label, items } of allObservedLists) {
        for (const obs of items) {
          expect(obs.isCore, `${label} ${obs.id} cloned`).toBe(false)
          expect(obs.depth, `${label} ${obs.id} depth`).toBe(grouping.length)
          expect(obs.parentId, `${label} ${obs.id} parentId`).toBe(
            expectedParentId(obs.ref.original),
          )
          expect(obs.ref, `${label} ${obs.id} === rowsById`).toBe(
            grouped.rowsById[obs.id],
          )
        }
      }
    }

    // Tree subRows input (maxAggregationDepth: 0 and maxAggregationDepth: Infinity)
    interface TreeCloneRow {
      id: string
      region: string
      dept: string
      subRows?: Array<TreeCloneRow>
    }

    const treeData: Array<TreeCloneRow> = [
      {
        id: 't0',
        region: 'US',
        dept: 'Eng',
        subRows: [
          {
            id: 't0a',
            region: 'US',
            dept: 'Eng',
            subRows: [{ id: 't0a1', region: 'US', dept: 'Eng' }],
          },
          { id: 't0b', region: 'US', dept: 'Eng' },
        ],
      },
      {
        id: 't1',
        region: 'US',
        dept: 'Ops',
        subRows: [{ id: 't1a', region: 'US', dept: 'Ops' }],
      },
      { id: 't2', region: 'US', dept: 'Eng' },
    ]

    const coreTreeSet = new Set<Row<GroupAggFeatures, TreeCloneRow>>()
    const inspectTreeFn = constructAggregationFn<
      GroupAggFeatures,
      TreeCloneRow,
      unknown,
      Array<ObservedRowInfo<GroupAggFeatures, TreeCloneRow>>
    >({
      aggregate: ({ rows }) =>
        rows.map((r) => ({
          id: r.id,
          depth: r.depth,
          parentId: r.parentId,
          isCore: coreTreeSet.has(r),
          ref: r,
        })),
    })

    const treeTable = constructTable({
      features: groupAggFeatures,
      data: treeData,
      columns: [
        { id: 'region', accessorKey: 'region' },
        { id: 'dept', accessorKey: 'dept' },
        {
          id: 'inspectRoot',
          accessorKey: 'id',
          aggregationFn: inspectTreeFn,
          maxAggregationDepth: 0,
        },
        {
          id: 'inspectDeep',
          accessorKey: 'id',
          aggregationFn: inspectTreeFn,
          maxAggregationDepth: Infinity,
        },
      ],
      getRowId: (r) => r.id,
      getSubRows: (r) => r.subRows,
      initialState: { grouping: ['region', 'dept'] },
    })

    for (const r of treeTable.getCoreRowModel().flatRows) {
      coreTreeSet.add(r)
    }

    const groupedTree = treeTable.getGroupedRowModel()
    const usTree = groupedTree.rows[0]!
    const usEngTree = usTree.subRows[0]!

    // maxAggregationDepth: 0 (depth 0 & depth 1)
    const rootDepth0 = usTree.getValue('inspectRoot') as Array<
      ObservedRowInfo<GroupAggFeatures, TreeCloneRow>
    >
    const engDepth0 = usEngTree.getValue('inspectRoot') as Array<
      ObservedRowInfo<GroupAggFeatures, TreeCloneRow>
    >
    expect(rootDepth0.map((o) => [o.id, o.depth, o.parentId])).toEqual([
      ['t0', 2, 'region:US>dept:Eng'],
      ['t1', 2, 'region:US>dept:Ops'],
      ['t2', 2, 'region:US>dept:Eng'],
    ])
    expect(engDepth0.map((o) => [o.id, o.depth, o.parentId])).toEqual([
      ['t0', 2, 'region:US>dept:Eng'],
      ['t2', 2, 'region:US>dept:Eng'],
    ])

    // maxAggregationDepth: Infinity (depth 0 & depth 1)
    const rootDeep = usTree.getValue('inspectDeep') as Array<
      ObservedRowInfo<GroupAggFeatures, TreeCloneRow>
    >
    const engDeep = usEngTree.getValue('inspectDeep') as Array<
      ObservedRowInfo<GroupAggFeatures, TreeCloneRow>
    >
    expect(rootDeep.map((o) => [o.id, o.depth, o.parentId])).toEqual([
      ['t0a1', 4, 't0a'],
      ['t0b', 3, 't0'],
      ['t1a', 3, 't1'],
      ['t2', 2, 'region:US>dept:Eng'],
    ])
    expect(engDeep.map((o) => [o.id, o.depth, o.parentId])).toEqual([
      ['t0a1', 4, 't0a'],
      ['t0b', 3, 't0'],
      ['t2', 2, 'region:US>dept:Eng'],
    ])

    for (const list of [rootDepth0, engDepth0, rootDeep, engDeep]) {
      for (const obs of list) {
        expect(obs.isCore, `tree ${obs.id} cloned`).toBe(false)
        expect(obs.ref, `tree ${obs.id} === rowsById`).toBe(
          groupedTree.rowsById[obs.id],
        )
      }
    }

    // Grouped -> Sorted cloned-group-row (this !== row):
    // Sorting sub-groups forces createSortedRowModel to clone the parent group row.
    // Reading custom merge-less aggregate on the sorted clone MUST still receive cloned leaves.
    interface GroupedSortedRow {
      id: string
      region: string
      dept: string
      val: number
    }

    const groupedSortedFeatures = testFeatures({
      columnGroupingFeature,
      rowAggregationFeature,
      rowSortingFeature,
      coreRowModel: createCoreRowModel(),
      groupedRowModel: createGroupedRowModel(),
      sortedRowModel: createSortedRowModel(),
      aggregationFns,
      sortFns,
    })

    const gsData: Array<GroupedSortedRow> = [
      { id: 's0', region: 'US', dept: 'Eng', val: 10 },
      { id: 's1', region: 'US', dept: 'Ops', val: 50 },
      { id: 's2', region: 'US', dept: 'Eng', val: 5 },
    ]

    const gsCoreSet = new Set<
      Row<typeof groupedSortedFeatures, GroupedSortedRow>
    >()
    const gsInspectFn = constructAggregationFn<
      typeof groupedSortedFeatures,
      GroupedSortedRow,
      unknown,
      Array<ObservedRowInfo<typeof groupedSortedFeatures, GroupedSortedRow>>
    >({
      aggregate: ({ rows }) =>
        rows.map((r) => ({
          id: r.id,
          depth: r.depth,
          parentId: r.parentId,
          isCore: gsCoreSet.has(r),
          ref: r,
        })),
    })

    const gsTable = constructTable({
      features: groupedSortedFeatures,
      data: gsData,
      columns: [
        { id: 'region', accessorKey: 'region' },
        { id: 'dept', accessorKey: 'dept' },
        {
          id: 'val',
          accessorKey: 'val',
          aggregationFn: 'sum',
          sortFn: 'basic',
        },
        { id: 'inspect', accessorKey: 'id', aggregationFn: gsInspectFn },
      ],
      getRowId: (r) => r.id,
      initialState: {
        grouping: ['region', 'dept'],
        sorting: [{ id: 'val', desc: true }],
      },
    })

    for (const r of gsTable.getCoreRowModel().flatRows) {
      gsCoreSet.add(r)
    }

    // Call getSortedRowModel() BEFORE reading the custom merge-less 'inspect' column
    const gsSorted = gsTable.getSortedRowModel()
    const gsGrouped = gsTable.getGroupedRowModel()
    const sortedUs = gsSorted.rows[0]!
    expect(sortedUs).not.toBe(gsGrouped.rows[0])
    expect(sortedUs.subRows.map((r) => r.id)).toEqual([
      'region:US>dept:Ops',
      'region:US>dept:Eng',
    ])

    const sortedUsObserved = sortedUs.getValue('inspect') as Array<
      ObservedRowInfo<typeof groupedSortedFeatures, GroupedSortedRow>
    >
    expect(sortedUsObserved.map((o) => [o.id, o.depth, o.parentId])).toEqual([
      ['s0', 2, 'region:US>dept:Eng'],
      ['s1', 2, 'region:US>dept:Ops'],
      ['s2', 2, 'region:US>dept:Eng'],
    ])
    for (const obs of sortedUsObserved) {
      expect(obs.isCore, `grouped->sorted ${obs.id} cloned`).toBe(false)
      expect(obs.ref, `grouped->sorted ${obs.id} === rowsById`).toBe(
        gsGrouped.rowsById[obs.id],
      )
    }
  })

  it('resolves colliding leaf IDs ("region:US") accurately in parent.leafRows without materializing sibling groups', () => {
    interface CollideRow {
      id: string
      region: string
      dept: string
      amount: number
    }

    const data: Array<CollideRow> = [
      { id: 'region:US', region: 'US', dept: 'Eng', amount: 10 },
      { id: 'us-ops', region: 'US', dept: 'Ops', amount: 20 },
      { id: 'us-eng-2', region: 'US', dept: 'Eng', amount: 30 },
      { id: 'eu-eng', region: 'EU', dept: 'Eng', amount: 40 },
      { id: 'eu-ops', region: 'EU', dept: 'Ops', amount: 50 },
    ]

    const table = constructTable({
      features: groupAggFeatures,
      data,
      columns: [
        { id: 'region', accessorKey: 'region' },
        { id: 'dept', accessorKey: 'dept' },
        { id: 'amount', accessorKey: 'amount', aggregationFn: 'sum' },
      ],
      getRowId: (r) => r.id,
      initialState: { grouping: ['region', 'dept'] },
    })

    const grouped = table.getGroupedRowModel()
    // Do NOT touch grouped.flatRows or grouped.rowsById before reading usGroup.leafRows!
    const usGroup = grouped.rows[0] as GroupedRowWithLeaves<
      GroupAggFeatures,
      CollideRow
    >
    const euGroup = grouped.rows[1]!
    const euDeepestGroup = euGroup.subRows[0]!

    expect(isLazyProtoProp(euDeepestGroup, 'subRows')).toBe(true)

    const usLeaves = usGroup.leafRows ?? []
    expect(usLeaves.map((r) => r.id)).toEqual([
      'region:US',
      'us-ops',
      'us-eng-2',
    ])

    // Colliding leaf MUST be the cloned leaf row (NOT the group row usGroup!)
    const collidingLeaf = usLeaves[0]!
    expect(collidingLeaf).not.toBe(usGroup)
    expect(collidingLeaf.getIsGrouped()).toBe(false)
    expect(collidingLeaf.depth).toBe(2)
    expect(collidingLeaf.parentId).toBe('region:US>dept:Eng')
    expect(collidingLeaf.original).toBe(data[0])

    // Reading usGroup.leafRows MUST NOT materialize sibling EU deepest sub-group's lazy subRows
    expect(isLazyProtoProp(euDeepestGroup, 'subRows')).toBe(true)
  })

  it('invalidates groupedRowRawRows when deepestGroup.subRows is reassigned to [] after materialization', () => {
    interface MutSubRowsRow {
      id: string
      region: string
      amount: number
    }

    const expandGroupFeatures = testFeatures({
      columnGroupingFeature,
      rowAggregationFeature,
      rowExpandingFeature,
      coreRowModel: createCoreRowModel(),
      groupedRowModel: createGroupedRowModel(),
      expandedRowModel: createExpandedRowModel(),
      aggregationFns,
    })

    const data: Array<MutSubRowsRow> = [
      { id: 'u0', region: 'US', amount: 10 },
      { id: 'u1', region: 'US', amount: 20 },
      { id: 'e0', region: 'EU', amount: 50 },
    ]

    const table = constructTable({
      features: expandGroupFeatures,
      data,
      columns: [
        { id: 'region', accessorKey: 'region' },
        { id: 'sumCol', accessorKey: 'amount', aggregationFn: 'sum' },
        { id: 'countCol', accessorKey: 'amount', aggregationFn: 'count' },
      ],
      getRowId: (r) => r.id,
      paginateExpandedRows: true,
      initialState: { grouping: ['region'] },
    })

    const grouped = table.getGroupedRowModel()
    const usGroup = grouped.rows[0]!

    // Materialize subRows first
    expect(usGroup.subRows.map((r) => r.id)).toEqual(['u0', 'u1'])
    expect(usGroup.getCanExpand()).toBe(true)

    // Reassign materialized subRows to []
    usGroup.subRows = []

    expect(usGroup.getCanExpand()).toBe(false)

    // Expanding all rows must NOT emit stale leaf rows under usGroup (while EU still expands)
    table.setExpanded(true)
    expect(table.getExpandedRowModel().rows.map((r) => r.id)).toEqual([
      'region:US',
      'region:EU',
      'e0',
    ])

    // Fresh uncached aggregations on usGroup must evaluate against [] (0, NOT stale 30 / 2)
    expect(usGroup.getValue('sumCol')).toBe(0)
    expect(usGroup.getValue('countCol')).toBe(0)
  })

  it('handles mixed bottom-up fused child + sibling FUSED_ABORT and rejects mutated built-in .aggregate/.merge', () => {
    // Part A: Mixed bottom-up fused child (US>Eng) + sibling own getValue override (US>Ops)
    interface MixedRow {
      id: string
      region: string
      dept: string
      score: number
      tag: string
    }

    let countingAfterEng = false
    let u0ScoreReadsBeforeEng = 0
    let u0TagReadsBeforeEng = 0
    let u0ScoreReadsAfterEng = 0
    let u0TagReadsAfterEng = 0

    const u0Row = { id: 'u0', region: 'US', dept: 'Eng' } as MixedRow
    Object.defineProperty(u0Row, 'score', {
      enumerable: true,
      get() {
        if (countingAfterEng) u0ScoreReadsAfterEng++
        else u0ScoreReadsBeforeEng++
        return 100
      },
    })
    Object.defineProperty(u0Row, 'tag', {
      enumerable: true,
      get() {
        if (countingAfterEng) u0TagReadsAfterEng++
        else u0TagReadsBeforeEng++
        return 't1'
      },
    })

    // Place Ops (u2, u3) BEFORE Eng (u0, u1) so usGroup's fused sweep aborts
    // immediately on subRows[0] (Ops/u3 own getValue) before touching Eng.
    const mixedData: Array<MixedRow> = [
      { id: 'u2', region: 'US', dept: 'Ops', score: 10, tag: 't2' },
      { id: 'u3', region: 'US', dept: 'Ops', score: 10, tag: 't3' },
      u0Row,
      { id: 'u1', region: 'US', dept: 'Eng', score: 200, tag: 't2' },
    ]

    const createMixedCoreRowModel = <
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
              if (row.id === 'u3') {
                const origGetValue = row.getValue
                row.getValue = function <TValue>(
                  this: Row<TFeatures, TData>,
                  colId: string,
                ): TValue {
                  if (colId === 'score') return 500 as TValue
                  if (colId === 'tag') return 'override-tag' as TValue
                  return origGetValue.call(this, colId) as TValue
                }
              }
            }
          }
          return model
        }
      }
    }

    const mixedFeatures = testFeatures({
      columnGroupingFeature,
      rowAggregationFeature,
      coreRowModel: createMixedCoreRowModel(),
      groupedRowModel: createGroupedRowModel(),
      aggregationFns,
    })

    const mixedTable = constructTable({
      features: mixedFeatures,
      data: mixedData,
      columns: [
        { id: 'region', accessorKey: 'region' },
        { id: 'dept', accessorKey: 'dept' },
        { id: 'score', accessorKey: 'score', aggregationFn: 'mean' },
        { id: 'tag', accessorKey: 'tag', aggregationFn: 'uniqueCount' },
      ],
      getRowId: (r) => r.id,
      initialState: { grouping: ['region', 'dept'] },
    })

    const grouped = mixedTable.getGroupedRowModel()
    const usGroup = grouped.rows[0]!
    expect(usGroup.subRows[0]!.id).toBe('region:US>dept:Ops')
    const engGroup = usGroup.subRows[1]!
    expect(engGroup.id).toBe('region:US>dept:Eng')

    // 1. Read Eng child first -> runs fused bottom-up path on u0 & u1 and commits aggPartialCache
    expect(engGroup.getValue('score')).toBe(150)
    expect(engGroup.getValue('tag')).toBe(2)
    expect(u0ScoreReadsBeforeEng).toBeGreaterThanOrEqual(1)
    expect(u0TagReadsBeforeEng).toBeGreaterThanOrEqual(1)

    // 2. Enable post-Eng getter counter on u0.original.score / u0.original.tag:
    //    usGroup's fused sweep aborts immediately on subRows[0] (Ops/u3), and
    //    runHierarchicalPartial MUST reuse Eng's aggPartialCache without re-reading u0!
    countingAfterEng = true

    // Exact oracle values:
    // score: (100 + 200 + 10 + 500) / 4 = 202.5
    // tag: Set({'t1', 't2', 'override-tag'}).size = 3
    expect(usGroup.getValue('score')).toBe(202.5)
    expect(usGroup.getValue('tag')).toBe(3)
    expect(u0ScoreReadsAfterEng).toBe(0)
    expect(u0TagReadsAfterEng).toBe(0)

    // Part B: Objects inheriting built-in [AGG_FN_KIND] symbol with overridden .aggregate / .merge
    // MUST be rejected by getTrustedBuiltInMeta and run the overridden function
    const overriddenSumAgg = Object.create(
      aggregationFn_sum,
    ) as AggregationFnDef<GroupAggFeatures, MixedRow, unknown, number>
    overriddenSumAgg.aggregate = ({ rows, getValue }) => {
      let sum = 1000
      for (const r of rows) {
        const v = getValue(r)
        if (typeof v === 'number') sum += v
      }
      return sum
    }

    const overriddenSumMerge = Object.create(
      aggregationFn_sum,
    ) as AggregationFnDef<GroupAggFeatures, MixedRow, unknown, number>
    overriddenSumMerge.merge = ({ subRowResults }) => {
      let sum = 0
      for (const v of subRowResults) {
        if (typeof v === 'number') sum += v
      }
      return sum * 10
    }

    const overriddenMeanAgg = Object.create(
      aggregationFn_mean,
    ) as AggregationFnDef<GroupAggFeatures, MixedRow, unknown, number>
    overriddenMeanAgg.aggregate = () => 42

    const overrideTable = constructTable({
      features: groupAggFeatures,
      data: mixedData,
      columns: [
        { id: 'region', accessorKey: 'region' },
        { id: 'dept', accessorKey: 'dept' },
        { id: 'sumAgg', accessorKey: 'score', aggregationFn: overriddenSumAgg },
        {
          id: 'sumMerge',
          accessorKey: 'score',
          aggregationFn: overriddenSumMerge,
        },
        {
          id: 'meanAgg',
          accessorKey: 'score',
          aggregationFn: overriddenMeanAgg,
        },
      ],
      getRowId: (r) => r.id,
      initialState: { grouping: ['region', 'dept'] },
    })

    const ovGrouped = overrideTable.getGroupedRowModel()
    const ovUs = ovGrouped.rows[0]!
    const ovOps = ovUs.subRows[0]!
    const ovEng = ovUs.subRows[1]!
    expect(ovOps.id).toBe('region:US>dept:Ops')
    expect(ovEng.id).toBe('region:US>dept:Eng')

    // Eng: 100 + 200 + 1000 = 1300; Ops: 10 + 10 + 1000 = 1020; US merged = 2320
    expect(ovEng.getValue('sumAgg')).toBe(1300)
    expect(ovOps.getValue('sumAgg')).toBe(1020)
    expect(ovUs.getValue('sumAgg')).toBe(2320)

    // sumMerge: leaf groups use normal sum (300, 20), US root runs overridden .merge => 320 * 10 = 3200
    expect(ovEng.getValue('sumMerge')).toBe(300)
    expect(ovOps.getValue('sumMerge')).toBe(20)
    expect(ovUs.getValue('sumMerge')).toBe(3200)

    // meanAgg: returns 42 at both leaf group and root (not fused mean 80)
    expect(ovEng.getValue('meanAgg')).toBe(42)
    expect(ovUs.getValue('meanAgg')).toBe(42)
  })

  it('invalidates fused and median caches across data, columns, defaultColumn, and _valuesCacheVersion transitions on plain accessorKey columns', () => {
    interface FusedInvRow {
      id: string
      region: string
      dept: string
      amount: number
      alt: number
      tag: string
      altTag: string
    }

    const data1: Array<FusedInvRow> = [
      {
        id: 'f0',
        region: 'US',
        dept: 'Eng',
        amount: 10,
        alt: 100,
        tag: 'a',
        altTag: 'x',
      },
      {
        id: 'f1',
        region: 'US',
        dept: 'Eng',
        amount: 30,
        alt: 200,
        tag: 'b',
        altTag: 'x',
      },
      {
        id: 'f2',
        region: 'US',
        dept: 'Ops',
        amount: 50,
        alt: 400,
        tag: 'a',
        altTag: 'y',
      },
    ]

    const cols1: Array<ColumnDef<GroupAggFeatures, FusedInvRow, unknown>> = [
      { id: 'region', accessorKey: 'region' },
      { id: 'dept', accessorKey: 'dept' },
      { id: 'sumCol', accessorKey: 'amount', aggregationFn: 'sum' },
      { id: 'meanCol', accessorKey: 'amount', aggregationFn: 'mean' },
      { id: 'minCol', accessorKey: 'amount', aggregationFn: 'min' },
      { id: 'maxCol', accessorKey: 'amount', aggregationFn: 'max' },
      { id: 'extentCol', accessorKey: 'amount', aggregationFn: 'extent' },
      { id: 'medianCol', accessorKey: 'amount', aggregationFn: 'median' },
      { id: 'uniqCol', accessorKey: 'tag', aggregationFn: 'uniqueCount' },
      { id: 'countCol', accessorKey: 'amount', aggregationFn: 'count' },
      { id: 'defaultCol', accessorKey: 'amount' },
    ]

    const table = constructTable({
      features: groupAggFeatures,
      data: data1,
      columns: cols1,
      defaultColumn: { aggregationFn: 'sum' },
      getRowId: (r) => r.id,
      initialState: { grouping: ['region', 'dept'] },
    })

    // Warm all fused & median columns on data1 ([10, 30, 50], tags ['a', 'b', 'a'])
    const g1Us = table.getGroupedRowModel().rows[0]!
    expect(g1Us.getValue('sumCol')).toBe(90)
    expect(g1Us.getValue('meanCol')).toBe(30)
    expect(g1Us.getValue('minCol')).toBe(10)
    expect(g1Us.getValue('maxCol')).toBe(50)
    expect(g1Us.getValue('extentCol')).toEqual([10, 50])
    expect(g1Us.getValue('medianCol')).toBe(30)
    expect(g1Us.getValue('uniqCol')).toBe(2)
    expect(g1Us.getValue('countCol')).toBe(3)
    expect(g1Us.getValue('defaultCol')).toBe(90)

    // (a) Replace data via setOptions ([2, 8, 20, 40], tags ['p', 'q', 'r', 'p'])
    const data2: Array<FusedInvRow> = [
      {
        id: 'f0',
        region: 'US',
        dept: 'Eng',
        amount: 2,
        alt: 100,
        tag: 'p',
        altTag: 'z1',
      },
      {
        id: 'f1',
        region: 'US',
        dept: 'Eng',
        amount: 8,
        alt: 300,
        tag: 'q',
        altTag: 'z1',
      },
      {
        id: 'f2',
        region: 'US',
        dept: 'Ops',
        amount: 20,
        alt: 500,
        tag: 'r',
        altTag: 'z1',
      },
      {
        id: 'f3',
        region: 'US',
        dept: 'Ops',
        amount: 40,
        alt: 700,
        tag: 'p',
        altTag: 'z2',
      },
    ]
    table.setOptions((prev) => ({ ...prev, data: data2 }))
    const g2Us = table.getGroupedRowModel().rows[0]!
    expect(g2Us.getValue('sumCol')).toBe(70)
    expect(g2Us.getValue('meanCol')).toBe(17.5)
    expect(g2Us.getValue('minCol')).toBe(2)
    expect(g2Us.getValue('maxCol')).toBe(40)
    expect(g2Us.getValue('extentCol')).toEqual([2, 40])
    expect(g2Us.getValue('medianCol')).toBe(14)
    expect(g2Us.getValue('uniqCol')).toBe(3)
    expect(g2Us.getValue('countCol')).toBe(4)
    expect(g2Us.getValue('defaultCol')).toBe(70)

    // (b) Replace columns (keep data2 ref identical), swapping accessorKey amount -> alt & tag -> altTag
    //     alt = [100, 300, 500, 700], altTag = ['z1', 'z1', 'z1', 'z2']
    const cols2: Array<ColumnDef<GroupAggFeatures, FusedInvRow, unknown>> = [
      { id: 'region', accessorKey: 'region' },
      { id: 'dept', accessorKey: 'dept' },
      { id: 'sumCol', accessorKey: 'alt', aggregationFn: 'sum' },
      { id: 'meanCol', accessorKey: 'alt', aggregationFn: 'mean' },
      { id: 'minCol', accessorKey: 'alt', aggregationFn: 'min' },
      { id: 'maxCol', accessorKey: 'alt', aggregationFn: 'max' },
      { id: 'extentCol', accessorKey: 'alt', aggregationFn: 'extent' },
      { id: 'medianCol', accessorKey: 'alt', aggregationFn: 'median' },
      { id: 'uniqCol', accessorKey: 'altTag', aggregationFn: 'uniqueCount' },
      { id: 'countCol', accessorKey: 'alt', aggregationFn: 'count' },
      { id: 'defaultCol', accessorKey: 'alt' },
    ]
    table.setOptions((prev) => ({ ...prev, columns: cols2 }))
    const g3Us = table.getGroupedRowModel().rows[0]!
    expect(g3Us.getValue('sumCol')).toBe(1600)
    expect(g3Us.getValue('meanCol')).toBe(400)
    expect(g3Us.getValue('minCol')).toBe(100)
    expect(g3Us.getValue('maxCol')).toBe(700)
    expect(g3Us.getValue('extentCol')).toEqual([100, 700])
    expect(g3Us.getValue('medianCol')).toBe(400)
    expect(g3Us.getValue('uniqCol')).toBe(2)
    expect(g3Us.getValue('countCol')).toBe(4)
    expect(g3Us.getValue('defaultCol')).toBe(1600)

    // (c) Replace ONLY defaultColumn (keep BOTH data2 and cols2 refs identical)
    table.setOptions((prev) => ({
      ...prev,
      defaultColumn: { aggregationFn: 'max' },
    }))
    expect(table.getGroupedRowModel().rows[0]!.getValue('defaultCol')).toBe(700)

    table.setOptions((prev) => ({
      ...prev,
      defaultColumn: { aggregationFn: 'mean' },
    }))
    expect(table.getGroupedRowModel().rows[0]!.getValue('defaultCol')).toBe(400)

    // (d) In-place row._valuesCache pre-population: matching vs mismatched _valuesCacheVersion
    const cacheCols: Array<ColumnDef<GroupAggFeatures, FusedInvRow, unknown>> =
      [
        { id: 'region', accessorKey: 'region' },
        { id: 'dept', accessorKey: 'dept' },
        { id: 'sumCol', accessorKey: 'amount', aggregationFn: 'sum' },
        { id: 'meanCol', accessorKey: 'amount', aggregationFn: 'mean' },
        { id: 'medianCol', accessorKey: 'amount', aggregationFn: 'median' },
      ]

    const cacheTable = constructTable({
      features: groupAggFeatures,
      data: data1,
      columns: cacheCols,
      getRowId: (r) => r.id,
      initialState: { grouping: ['region', 'dept'] },
    })

    // Populate _valuesCache on core rows with matching _valuesCacheVersion
    const coreRows = cacheTable.getCoreRowModel().rows
    for (const row of coreRows) {
      // Calling row.getValue('region') stamps row._valuesCacheVersion = current columnsVersion
      row.getValue('region')
      row._valuesCache['sumCol'] = 1000
      row._valuesCache['meanCol'] = 1000
      row._valuesCache['medianCol'] = 1000
    }

    // Matching version -> fused & median paths MUST read cached 1000
    const matchingUs = cacheTable.getGroupedRowModel().rows[0]!
    expect(matchingUs.getValue('sumCol')).toBe(3000)
    expect(matchingUs.getValue('meanCol')).toBe(1000)
    expect(matchingUs.getValue('medianCol')).toBe(1000)

    // Bump columnsVersion via a new columns array ref -> _valuesCacheVersion is now MISMATCHED!
    // Fused & median paths MUST ignore stale 1000 and read fresh row.original.amount ([10, 30, 50])
    cacheTable.setOptions((prev) => ({
      ...prev,
      columns: [...cacheCols],
    }))
    const mismatchedUs = cacheTable.getGroupedRowModel().rows[0]!
    expect(mismatchedUs.getValue('sumCol')).toBe(90)
    expect(mismatchedUs.getValue('meanCol')).toBe(30)
    expect(mismatchedUs.getValue('medianCol')).toBe(30)
  })
})

// ---------------------------------------------------------------------------
// 7. Surprise Audit #3 Reproducers: Custom .merge Cloned Rows, Lazy Pagination
//    & O(N) Tree Aggregation
// ---------------------------------------------------------------------------

describe('PR-6 Surprise Audit #3: custom .merge cloned rows, lazy pagination & O(N) tree aggregation', () => {
  it('passes cloned rows (shifted depth & parentId) to custom .merge context.rows while built-in first/last preserve lazy subRows', () => {
    interface MergeRow {
      id: string
      region: string
      dept: string
      amount: number
    }

    interface MergeMetaResult {
      count: number
      meta: Array<readonly [string, number, string | undefined, boolean]>
    }

    const data: Array<MergeRow> = [
      { id: 'r0', region: 'US', dept: 'Eng', amount: 10 },
      { id: 'r1', region: 'US', dept: 'Ops', amount: 20 },
      { id: 'r2', region: 'US', dept: 'Eng', amount: 30 },
      { id: 'r3', region: 'EU', dept: 'Eng', amount: 40 },
    ]

    const coreRows = new Set<Row<GroupAggFeatures, MergeRow>>()

    const customMergeFn = constructAggregationFn<
      GroupAggFeatures,
      MergeRow,
      unknown,
      MergeMetaResult
    >({
      aggregate: ({ rows }) => ({
        count: rows.length,
        meta: rows.map(
          (r) => [r.id, r.depth, r.parentId, coreRows.has(r)] as const,
        ),
      }),
      merge: ({ rows, subRowResults }) => ({
        count: subRowResults.reduce((acc, item) => acc + item.count, 0),
        meta: rows.map(
          (r) => [r.id, r.depth, r.parentId, coreRows.has(r)] as const,
        ),
      }),
    })

    const table = constructTable({
      features: groupAggFeatures,
      data,
      columns: [
        { id: 'region', accessorKey: 'region' },
        { id: 'dept', accessorKey: 'dept' },
        { id: 'customMerge', accessorKey: 'amount', aggregationFn: customMergeFn },
      ],
      getRowId: (r) => r.id,
      initialState: { grouping: ['region', 'dept'] },
    })

    for (const r of table.getCoreRowModel().flatRows) {
      coreRows.add(r)
    }

    const grouped = table.getGroupedRowModel()
    // Read BEFORE touching grouped.flatRows or grouped.rowsById!
    const usRes = grouped.rows[0]!.getValue('customMerge') as MergeMetaResult
    expect(usRes.count).toBe(3)
    expect(usRes.meta).toEqual([
      ['r0', 2, 'region:US>dept:Eng', false],
      ['r1', 2, 'region:US>dept:Ops', false],
      ['r2', 2, 'region:US>dept:Eng', false],
    ])

    // Separate table: built-in 'first' & 'last' must NOT eagerly materialize deepestGroup.subRows
    const firstLastTable = constructTable({
      features: groupAggFeatures,
      data,
      columns: [
        { id: 'region', accessorKey: 'region' },
        { id: 'dept', accessorKey: 'dept' },
        { id: 'firstCol', accessorKey: 'amount', aggregationFn: 'first' },
        { id: 'lastCol', accessorKey: 'amount', aggregationFn: 'last' },
      ],
      getRowId: (r) => r.id,
      initialState: { grouping: ['region', 'dept'] },
    })

    const flGrouped = firstLastTable.getGroupedRowModel()
    const flUs = flGrouped.rows[0]!
    const flUsEng = flUs.subRows[0]!
    const flUsOps = flUs.subRows[1]!
    const flEuEng = flGrouped.rows[1]!.subRows[0]!

    expect(flUs.getValue('firstCol')).toBe(10)
    // aggregationFn_last merges child groups via subRowResults[length - 1]:
    // US sub-groups are [Eng (last=30), Ops (last=20)] -> merge([30, 20]) === 20
    expect(flUs.getValue('lastCol')).toBe(20)
    expect(flUsEng.getValue('firstCol')).toBe(10)
    expect(flUsEng.getValue('lastCol')).toBe(30)
    expect(flUsOps.getValue('firstCol')).toBe(20)
    expect(flUsOps.getValue('lastCol')).toBe(20)

    expect(isLazyProtoProp(flUsEng, 'subRows')).toBe(true)
    expect(isLazyProtoProp(flUsOps, 'subRows')).toBe(true)
    expect(isLazyProtoProp(flEuEng, 'subRows')).toBe(true)
  })

  it('preserves PR-6 lazy grouping (flatRows, rowsById, deepest subRows) through createPaginatedRowModel and matches exact eager parity', () => {
    interface PageGroupRow {
      id: string
      region: string
      dept: string
      amount: number
    }

    const paginatedGroupFeatures = testFeatures({
      columnGroupingFeature,
      rowAggregationFeature,
      rowExpandingFeature,
      rowPaginationFeature,
      coreRowModel: createCoreRowModel(),
      groupedRowModel: createGroupedRowModel(),
      expandedRowModel: createExpandedRowModel(),
      paginatedRowModel: createPaginatedRowModel(),
      aggregationFns,
    })

    const data: Array<PageGroupRow> = [
      { id: 'p0', region: 'US', dept: 'Eng', amount: 10 },
      { id: 'p1', region: 'US', dept: 'Ops', amount: 20 },
      { id: 'p2', region: 'EU', dept: 'Eng', amount: 30 },
      { id: 'p3', region: 'EU', dept: 'Ops', amount: 40 },
      { id: 'p4', region: 'APAC', dept: 'Eng', amount: 50 },
      { id: 'p5', region: 'APAC', dept: 'Ops', amount: 60 },
    ]

    for (const paginateExpandedRows of [true, false] as const) {
      const table = constructTable({
        features: paginatedGroupFeatures,
        data,
        columns: [
          { id: 'region', accessorKey: 'region' },
          { id: 'dept', accessorKey: 'dept' },
          { id: 'amount', accessorKey: 'amount', aggregationFn: 'sum' },
        ],
        getRowId: (r) => r.id,
        paginateExpandedRows,
        initialState: {
          grouping: ['region', 'dept'],
          expanded: {},
          pagination: { pageIndex: 0, pageSize: 2 },
        },
      })

      const grouped = table.getGroupedRowModel()
      const pageModel = table.getRowModel()
      const explicitPageModel = table.getPaginatedRowModel()

      expect(pageModel).toBe(explicitPageModel)
      expect(pageModel.rows.map((r) => r.id)).toEqual([
        'region:US',
        'region:EU',
      ])

      const deepestUsEng = grouped.rows[0]!.subRows[0]!

      // ALL 5 lazy getters MUST remain unmaterialized right after getRowModel()/getPaginatedRowModel()
      expect(
        typeof Object.getOwnPropertyDescriptor(grouped, 'flatRows')?.get,
        `paginateExpandedRows=${paginateExpandedRows} grouped.flatRows lazy`,
      ).toBe('function')
      expect(
        typeof Object.getOwnPropertyDescriptor(grouped, 'rowsById')?.get,
        `paginateExpandedRows=${paginateExpandedRows} grouped.rowsById lazy`,
      ).toBe('function')
      expect(
        typeof Object.getOwnPropertyDescriptor(pageModel, 'flatRows')?.get,
        `paginateExpandedRows=${paginateExpandedRows} pageModel.flatRows lazy`,
      ).toBe('function')
      expect(
        typeof Object.getOwnPropertyDescriptor(pageModel, 'rowsById')?.get,
        `paginateExpandedRows=${paginateExpandedRows} pageModel.rowsById lazy`,
      ).toBe('function')
      expect(
        isLazyProtoProp(deepestUsEng, 'subRows'),
        `paginateExpandedRows=${paginateExpandedRows} deepest.subRows lazy`,
      ).toBe(true)

      // Materialize flatRows & rowsById and verify exact parity
      const expectedPageFlatIds = [
        'region:US',
        'region:US>dept:Eng',
        'p0',
        'region:US>dept:Ops',
        'p1',
        'region:EU',
        'region:EU>dept:Eng',
        'p2',
        'region:EU>dept:Ops',
        'p3',
      ]
      expect(
        pageModel.flatRows.map((r) => r.id),
        `paginateExpandedRows=${paginateExpandedRows} pageModel.flatRows`,
      ).toEqual(expectedPageFlatIds)

      for (const row of pageModel.flatRows) {
        expect(
          pageModel.rowsById[row.id],
          `paginateExpandedRows=${paginateExpandedRows} pageModel.rowsById[${row.id}]`,
        ).toBe(row)
        expect(
          grouped.rowsById[row.id],
          `paginateExpandedRows=${paginateExpandedRows} grouped.rowsById[${row.id}]`,
        ).toBe(row)
      }
    }
  })

  it('avoids eager O(N x depth) tree subRows descent on ancestor groups when built-in canMerge applies', () => {
    interface TreeAggRow {
      id: string
      l1: string
      l2: string
      l3: string
      amount: number
      tag: string
      subRows?: Array<TreeAggRow>
    }

    const treeData: Array<TreeAggRow> = [
      {
        id: 't0',
        l1: 'A',
        l2: 'X',
        l3: 'P',
        amount: 0,
        tag: 'root',
        subRows: [
          {
            id: 't0a',
            l1: 'A',
            l2: 'X',
            l3: 'P',
            amount: 0,
            tag: 'mid',
            subRows: [
              { id: 't0a1', l1: 'A', l2: 'X', l3: 'P', amount: 10, tag: 'k1' },
              { id: 't0a2', l1: 'A', l2: 'X', l3: 'P', amount: 20, tag: 'k2' },
            ],
          },
          { id: 't0b', l1: 'A', l2: 'X', l3: 'P', amount: 30, tag: 'k1' },
        ],
      },
      {
        id: 't1',
        l1: 'A',
        l2: 'Y',
        l3: 'Q',
        amount: 0,
        tag: 'root',
        subRows: [
          { id: 't1a', l1: 'A', l2: 'Y', l3: 'Q', amount: 40, tag: 'k2' },
        ],
      },
      {
        id: 't2',
        l1: 'A',
        l2: 'X',
        l3: 'R',
        amount: 0,
        tag: 'root',
        subRows: [
          { id: 't2a', l1: 'A', l2: 'X', l3: 'R', amount: 50, tag: 'k3' },
        ],
      },
    ]

    const subRowsReadsById: Record<string, number> = {}
    const resetReads = () => {
      for (const k of Object.keys(subRowsReadsById)) {
        subRowsReadsById[k] = 0
      }
    }

    const createCountingTreeCoreRowModel = <
      TFeatures extends TableFeatures,
      TData extends RowData,
    >() => {
      const baseFactory = createCoreRowModel<TFeatures, TData>()
      return (table: Table<TFeatures, TData>) => {
        const getBase = baseFactory(table)
        const wrapped = new WeakSet<object>()
        return (): RowModel<TFeatures, TData> => {
          const model = getBase()
          if (!wrapped.has(model)) {
            wrapped.add(model)
            for (const row of model.flatRows) {
              const backedSubRows = row.subRows
              subRowsReadsById[row.id] = 0
              Object.defineProperty(row, 'subRows', {
                configurable: true,
                enumerable: true,
                get() {
                  subRowsReadsById[row.id] =
                    (subRowsReadsById[row.id] ?? 0) + 1
                  return backedSubRows
                },
              })
            }
          }
          return model
        }
      }
    }

    const treeCountFeatures = testFeatures({
      columnGroupingFeature,
      rowAggregationFeature,
      coreRowModel: createCountingTreeCoreRowModel(),
      groupedRowModel: createGroupedRowModel(),
      aggregationFns,
    })

    const table = constructTable({
      features: treeCountFeatures,
      data: treeData,
      columns: [
        { id: 'l1', accessorKey: 'l1' },
        { id: 'l2', accessorKey: 'l2' },
        { id: 'l3', accessorKey: 'l3' },
        {
          id: 'sumCol',
          accessorKey: 'amount',
          aggregationFn: 'sum',
          maxAggregationDepth: Infinity,
        },
        {
          id: 'meanCol',
          accessorKey: 'amount',
          aggregationFn: 'mean',
          maxAggregationDepth: Infinity,
        },
        {
          id: 'uniqueCountCol',
          accessorKey: 'tag',
          aggregationFn: 'uniqueCount',
          maxAggregationDepth: Infinity,
        },
      ],
      getRowId: (r) => r.id,
      getSubRows: (r) => r.subRows,
      initialState: { grouping: ['l1', 'l2', 'l3'] },
    })

    const grouped = table.getGroupedRowModel()
    const rootA = grouped.rows[0]!

    // Measure each built-in aggregation independently:
    // Each deepest leaf row's subRows must be visited AT MOST ONCE (depth 2 only, NOT 3x = O(N * depth)!)
    resetReads()
    expect(rootA.getValue('sumCol')).toBe(150)
    expect(subRowsReadsById['t0a1'], 'sumCol t0a1 descents').toBeLessThanOrEqual(
      1,
    )
    expect(subRowsReadsById['t1a'], 'sumCol t1a descents').toBeLessThanOrEqual(
      1,
    )
    expect(subRowsReadsById['t2a'], 'sumCol t2a descents').toBeLessThanOrEqual(
      1,
    )

    resetReads()
    expect(rootA.getValue('meanCol')).toBe(30)
    expect(
      subRowsReadsById['t0a1'],
      'meanCol t0a1 descents',
    ).toBeLessThanOrEqual(1)
    expect(subRowsReadsById['t1a'], 'meanCol t1a descents').toBeLessThanOrEqual(
      1,
    )
    expect(subRowsReadsById['t2a'], 'meanCol t2a descents').toBeLessThanOrEqual(
      1,
    )

    resetReads()
    expect(rootA.getValue('uniqueCountCol')).toBe(3)
    expect(
      subRowsReadsById['t0a1'],
      'uniqueCountCol t0a1 descents',
    ).toBeLessThanOrEqual(1)
    expect(
      subRowsReadsById['t1a'],
      'uniqueCountCol t1a descents',
    ).toBeLessThanOrEqual(1)
    expect(
      subRowsReadsById['t2a'],
      'uniqueCountCol t2a descents',
    ).toBeLessThanOrEqual(1)
  })
})

// ---------------------------------------------------------------------------
// Audit P1 Commit A Reproducers:
// - P1-1.1: Stock prototype getValue, custom assignRowPrototype, wrapped accessorFn
// - P1-4.1: O(1) complexity for count / first / last (no checkPlainRows scan)
// - P1-4.2: Lazy hierarchical aggregationFn_unique + multi-agg parity
// ---------------------------------------------------------------------------

describe('Audit P1-1.1: plain-accessor fast paths respect prototype getValue and wrapped accessorFn', () => {
  it('calls prototype getValue on custom class rows passed to column.getAggregationValue before getCoreRowModel runs', () => {
    class CustomClassRow {
      id: string
      original: { amount: number; tag: string }
      subRows: Array<CustomClassRow> = []
      private readonly computedAmount: number
      private readonly computedTag: string

      constructor(id: string, amount: number, tag: string) {
        this.id = id
        this.original = { amount: 999, tag: 'STALE_ORIG' }
        this.computedAmount = amount
        this.computedTag = tag
      }

      getValue(columnId: string): unknown {
        return columnId === 'uniqCol' || columnId === 'uniqCntCol'
          ? this.computedTag
          : this.computedAmount
      }
    }

    const stockOnlyFeatures = testFeatures({
      rowAggregationFeature,
      aggregationFns,
    })

    const table = constructTable({
      features: stockOnlyFeatures,
      data: [] as Array<{ amount: number; tag: string }>,
      columns: [
        { id: 'amount', accessorKey: 'amount', aggregationFn: 'sum' },
        { id: 'meanCol', accessorKey: 'amount', aggregationFn: 'mean' },
        { id: 'firstCol', accessorKey: 'amount', aggregationFn: 'first' },
        { id: 'lastCol', accessorKey: 'amount', aggregationFn: 'last' },
        { id: 'uniqCol', accessorKey: 'tag', aggregationFn: 'unique' },
        { id: 'uniqCntCol', accessorKey: 'tag', aggregationFn: 'uniqueCount' },
      ],
    })

    const customRows = [
      new CustomClassRow('c0', 10, 'tA'),
      new CustomClassRow('c1', 20, 'tB'),
    ]

    // Verify getValue is inherited on CustomClassRow.prototype, NOT an own property
    expect(Object.prototype.hasOwnProperty.call(customRows[0], 'getValue')).toBe(
      false,
    )
    // Verify table._rowPrototype is uninitialized before getAggregationValue runs
    expect((table as unknown as { _rowPrototype?: unknown })._rowPrototype).toBe(
      undefined,
    )

    // BEFORE _rowPrototype exists (empty data => getCoreRowModel builds 0 rows):
    // must invoke CustomClassRow.prototype.getValue, NOT original.amount (1998)
    expect(
      table
        .getColumn('amount')!
        .getAggregationValue({ rows: customRows as any }),
    ).toBe(30)
    expect((table as unknown as { _rowPrototype?: unknown })._rowPrototype).toBe(
      undefined,
    )
    expect(
      table
        .getColumn('meanCol')!
        .getAggregationValue({ rows: customRows as any }),
    ).toBe(15)
    expect(
      table
        .getColumn('firstCol')!
        .getAggregationValue({ rows: customRows as any }),
    ).toBe(10)
    expect(
      table
        .getColumn('lastCol')!
        .getAggregationValue({ rows: customRows as any }),
    ).toBe(20)
    expect(
      table
        .getColumn('uniqCol')!
        .getAggregationValue({ rows: customRows as any }),
    ).toEqual(['tA', 'tB'])
    expect(
      table
        .getColumn('uniqCntCol')!
        .getAggregationValue({ rows: customRows as any }),
    ).toBe(2)
    expect((table as unknown as { _rowPrototype?: unknown })._rowPrototype).toBe(
      undefined,
    )

    // AFTER _rowPrototype exists on a populated table: custom class rows still must NOT match table._rowPrototype.getValue
    const populatedTable = constructTable({
      features: stockOnlyFeatures,
      data: [{ amount: 1, tag: 'core' }],
      columns: [
        { id: 'amount', accessorKey: 'amount', aggregationFn: 'sum' },
        { id: 'firstCol', accessorKey: 'amount', aggregationFn: 'first' },
        { id: 'lastCol', accessorKey: 'amount', aggregationFn: 'last' },
        { id: 'uniqCol', accessorKey: 'tag', aggregationFn: 'unique' },
      ],
    })
    expect(populatedTable.getCoreRowModel().rows).toHaveLength(1)
    expect(
      (populatedTable as unknown as { _rowPrototype?: unknown })._rowPrototype,
    ).toBeDefined()
    expect(
      populatedTable
        .getColumn('amount')!
        .getAggregationValue({ rows: customRows as any }),
    ).toBe(30)
    expect(
      populatedTable
        .getColumn('firstCol')!
        .getAggregationValue({ rows: customRows as any }),
    ).toBe(10)
    expect(
      populatedTable
        .getColumn('lastCol')!
        .getAggregationValue({ rows: customRows as any }),
    ).toBe(20)
    expect(
      populatedTable
        .getColumn('uniqCol')!
        .getAggregationValue({ rows: customRows as any }),
    ).toEqual(['tA', 'tB'])
  })

  it('respects custom assignRowPrototype getValue override across global filter, sort, groupBy, and aggregation', () => {
    interface RowItem {
      id: string
      label: string
      meta: { code: string }
      sortKey: number
      bucket: string
      sub: string
      amount: number
    }

    const customProtoFeature: TableFeature = {
      assignRowPrototype: (prototype) => {
        const baseGetValue = prototype.getValue as (
          this: unknown,
          columnId: string,
        ) => unknown
        prototype.getValue = function (this: unknown, columnId: string) {
          const base = baseGetValue.call(this, columnId)
          if (columnId === 'label' && typeof base === 'string') {
            return `PROTO_${base}`
          }
          if (
            columnId === 'meta' &&
            base &&
            typeof base === 'object' &&
            'code' in base
          ) {
            return `CODE_${String((base as { code: string }).code)}`
          }
          if (columnId === 'sortKey' && typeof base === 'number') {
            return 100 - base
          }
          if (columnId === 'bucket' && typeof base === 'string') {
            return base === 'rawC' ? 'G2' : 'G1'
          }
          if (
            (columnId === 'amount' ||
              columnId === 'amountMean' ||
              columnId === 'amountFirst' ||
              columnId === 'amountLast' ||
              columnId === 'amountUnique' ||
              columnId === 'amountUniqueCount') &&
            typeof base === 'number'
          ) {
            return base * 10
          }
          return base
        }
      },
    }

    const data: Array<RowItem> = [
      {
        id: 'r1',
        label: 'alpha',
        meta: { code: 'M1' },
        sortKey: 1,
        bucket: 'rawA',
        sub: 'S1',
        amount: 1,
      },
      {
        id: 'r2',
        label: 'beta',
        meta: { code: 'M2' },
        sortKey: 2,
        bucket: 'rawB',
        sub: 'S1',
        amount: 2,
      },
      {
        id: 'r3',
        label: 'gamma',
        meta: { code: 'M3' },
        sortKey: 3,
        bucket: 'rawB',
        sub: 'S2',
        amount: 2,
      },
      {
        id: 'r4',
        label: 'delta',
        meta: { code: 'M4' },
        sortKey: 4,
        bucket: 'rawC',
        sub: 'S2',
        amount: 5,
      },
    ]

    const baseFeatures = testFeatures({
      columnFilteringFeature,
      globalFilteringFeature,
      rowSortingFeature,
      columnGroupingFeature,
      rowAggregationFeature,
      coreRowModel: createCoreRowModel(),
      filteredRowModel: createFilteredRowModel(),
      sortedRowModel: createSortedRowModel(),
      groupedRowModel: createGroupedRowModel(),
      filterFns,
      sortFns,
      aggregationFns,
    })
    const features = {
      ...baseFeatures,
      customProtoFeature,
    } as typeof baseFeatures

    const table = constructTable({
      features,
      data,
      getRowId: (r) => r.id,
      columns: [
        { id: 'label', accessorKey: 'label' },
        { id: 'meta', accessorKey: 'meta' },
        { id: 'sortKey', accessorKey: 'sortKey', sortFn: 'basic' },
        { id: 'bucket', accessorKey: 'bucket' },
        { id: 'sub', accessorKey: 'sub' },
        { id: 'amount', accessorKey: 'amount', aggregationFn: 'sum' },
        { id: 'amountMean', accessorKey: 'amount', aggregationFn: 'mean' },
        { id: 'amountFirst', accessorKey: 'amount', aggregationFn: 'first' },
        { id: 'amountLast', accessorKey: 'amount', aggregationFn: 'last' },
        { id: 'amountUnique', accessorKey: 'amount', aggregationFn: 'unique' },
        {
          id: 'amountUniqueCount',
          accessorKey: 'amount',
          aggregationFn: 'uniqueCount',
        },
      ],
      initialState: {
        sorting: [{ id: 'sortKey', desc: false }],
      },
    })

    // 1. Default getColumnCanGlobalFilter sees string returned by prototype getValue on object column
    expect(table.getColumn('meta')!.getCanGlobalFilter()).toBe(true)

    // 2. Global filtering (built-in includesString fast path) matches transformed strings
    table.setGlobalFilter('proto_beta')
    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual(['r2'])
    table.setGlobalFilter('code_m4')
    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual(['r4'])
    table.setGlobalFilter('')

    // 3. Sorting uses 100 - sortKey => descending raw order [r4, r3, r2, r1]
    expect(table.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'r4',
      'r3',
      'r2',
      'r1',
    ])

    // 4. Flat aggregation uses amount * 10 => [10, 20, 20, 50]
    expect(table.getColumn('amount')!.getAggregationValue()).toBe(100)
    expect(table.getColumn('amountMean')!.getAggregationValue()).toBe(25)
    expect(table.getColumn('amountFirst')!.getAggregationValue()).toBe(10)
    expect(table.getColumn('amountLast')!.getAggregationValue()).toBe(50)
    expect(table.getColumn('amountUnique')!.getAggregationValue()).toEqual([
      10, 20, 50,
    ])
    expect(table.getColumn('amountUniqueCount')!.getAggregationValue()).toBe(3)

    // 5. Grouping + 2-level grouped aggregation uses overridden bucket & amount
    table.setGrouping(['bucket', 'sub'])
    const grouped = table.getGroupedRowModel()
    expect(grouped.rows.map((r) => r.id)).toEqual(['bucket:G1', 'bucket:G2'])
    const g1 = grouped.rows[0]!
    const g2 = grouped.rows[1]!
    expect(g1.getValue('amount')).toBe(50) // 10 + 20 + 20
    expect(g1.getValue('amountMean')).toBeCloseTo(50 / 3, 10)
    expect(g1.getValue('amountFirst')).toBe(10)
    expect(g1.getValue('amountLast')).toBe(20)
    assertUniqueSetEqual(
      g1.getValue('amountUnique'),
      [10, 20],
      'proto g1 unique',
      false,
    )
    expect(g1.getValue('amountUniqueCount')).toBe(2)
    expect(g2.getValue('amount')).toBe(50)
  })

  it('respects custom initColumnInstanceData wrapping column.accessorFn across global filter, sort, groupBy, and aggregation', () => {
    interface RowItem {
      id: string
      label: string
      meta: { code: string }
      sortKey: number
      bucket: string
      sub: string
      amount: number
    }

    const wrapAccessorFeature: TableFeature = {
      initColumnInstanceData: (column) => {
        const col = column as unknown as {
          id: string
          accessorFn?: (row: unknown, idx: number) => unknown
        }
        const orig = col.accessorFn
        if (!orig) return
        if (col.id === 'label') {
          col.accessorFn = (row, idx) => `WRAP_${String(orig(row, idx))}`
        } else if (col.id === 'meta') {
          col.accessorFn = (row, idx) => {
            const v = orig(row, idx) as { code: string }
            return `WRAPCODE_${v.code}`
          }
        } else if (col.id === 'sortKey') {
          col.accessorFn = (row, idx) => 100 - Number(orig(row, idx))
        } else if (col.id === 'bucket') {
          col.accessorFn = (row, idx) =>
            orig(row, idx) === 'rawC' ? 'W2' : 'W1'
        } else if (col.id.startsWith('amount')) {
          col.accessorFn = (row, idx) => Number(orig(row, idx)) * 100
        }
      },
    }

    const data: Array<RowItem> = [
      {
        id: 'r1',
        label: 'alpha',
        meta: { code: 'Z1' },
        sortKey: 1,
        bucket: 'rawA',
        sub: 'S1',
        amount: 1,
      },
      {
        id: 'r2',
        label: 'beta',
        meta: { code: 'Z2' },
        sortKey: 2,
        bucket: 'rawB',
        sub: 'S1',
        amount: 2,
      },
      {
        id: 'r3',
        label: 'gamma',
        meta: { code: 'Z3' },
        sortKey: 3,
        bucket: 'rawB',
        sub: 'S2',
        amount: 2,
      },
      {
        id: 'r4',
        label: 'delta',
        meta: { code: 'Z4' },
        sortKey: 4,
        bucket: 'rawC',
        sub: 'S2',
        amount: 5,
      },
    ]

    const baseFeatures = testFeatures({
      columnFilteringFeature,
      globalFilteringFeature,
      rowSortingFeature,
      columnGroupingFeature,
      rowAggregationFeature,
      coreRowModel: createCoreRowModel(),
      filteredRowModel: createFilteredRowModel(),
      sortedRowModel: createSortedRowModel(),
      groupedRowModel: createGroupedRowModel(),
      filterFns,
      sortFns,
      aggregationFns,
    })
    const features = {
      ...baseFeatures,
      wrapAccessorFeature,
    } as typeof baseFeatures

    const table = constructTable({
      features,
      data,
      getRowId: (r) => r.id,
      columns: [
        { id: 'label', accessorKey: 'label' },
        { id: 'meta', accessorKey: 'meta' },
        { id: 'sortKey', accessorKey: 'sortKey', sortFn: 'basic' },
        { id: 'bucket', accessorKey: 'bucket' },
        { id: 'sub', accessorKey: 'sub' },
        { id: 'amount', accessorKey: 'amount', aggregationFn: 'sum' },
        { id: 'amountMean', accessorKey: 'amount', aggregationFn: 'mean' },
        { id: 'amountFirst', accessorKey: 'amount', aggregationFn: 'first' },
        { id: 'amountLast', accessorKey: 'amount', aggregationFn: 'last' },
        { id: 'amountUnique', accessorKey: 'amount', aggregationFn: 'unique' },
        {
          id: 'amountUniqueCount',
          accessorKey: 'amount',
          aggregationFn: 'uniqueCount',
        },
      ],
      initialState: {
        sorting: [{ id: 'sortKey', desc: false }],
      },
    })

    // 1. Default getColumnCanGlobalFilter sees string returned by wrapped accessorFn
    expect(table.getColumn('meta')!.getCanGlobalFilter()).toBe(true)

    // 2. Global filter matches wrapped strings
    table.setGlobalFilter('wrap_gamma')
    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual(['r3'])
    table.setGlobalFilter('wrapcode_z2')
    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual(['r2'])
    table.setGlobalFilter('')

    // 3. Sorting uses wrapped 100 - sortKey
    expect(table.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'r4',
      'r3',
      'r2',
      'r1',
    ])

    // 4. Flat aggregation uses wrapped amount * 100 => [100, 200, 200, 500]
    expect(table.getColumn('amount')!.getAggregationValue()).toBe(1000)
    expect(table.getColumn('amountMean')!.getAggregationValue()).toBe(250)
    expect(table.getColumn('amountFirst')!.getAggregationValue()).toBe(100)
    expect(table.getColumn('amountLast')!.getAggregationValue()).toBe(500)
    expect(table.getColumn('amountUnique')!.getAggregationValue()).toEqual([
      100, 200, 500,
    ])
    expect(table.getColumn('amountUniqueCount')!.getAggregationValue()).toBe(3)

    // 5. Grouping + 2-level grouped aggregation uses wrapped bucket & amount
    table.setGrouping(['bucket', 'sub'])
    const grouped = table.getGroupedRowModel()
    expect(grouped.rows.map((r) => r.id)).toEqual(['bucket:W1', 'bucket:W2'])
    const w1 = grouped.rows[0]!
    const w2 = grouped.rows[1]!
    expect(w1.getValue('amount')).toBe(500)
    expect(w1.getValue('amountMean')).toBeCloseTo(500 / 3, 10)
    expect(w1.getValue('amountFirst')).toBe(100)
    expect(w1.getValue('amountLast')).toBe(200)
    assertUniqueSetEqual(
      w1.getValue('amountUnique'),
      [100, 200],
      'wrapped w1 unique',
      false,
    )
    expect(w1.getValue('amountUniqueCount')).toBe(2)
    expect(w2.getValue('amount')).toBe(500)
  })

  it('calls row.getValue when rows from another stock table are passed to column.getAggregationValue', () => {
    const aggOnlyFeatures = testFeatures({
      rowAggregationFeature,
      aggregationFns,
    })

    const sourceTable = constructTable({
      features: aggOnlyFeatures,
      data: [
        { id: 's0', amount: 10, tag: 'rawA' },
        { id: 's1', amount: 20, tag: 'rawB' },
      ],
      getRowId: (r) => r.id,
      columns: [
        { id: 'amount', accessorFn: (r) => r.amount * 100 },
        { id: 'firstCol', accessorFn: (r) => r.amount * 100 },
        { id: 'lastCol', accessorFn: (r) => r.amount * 100 },
        { id: 'uniqCol', accessorFn: (r) => `SRC_${r.tag}` },
        { id: 'uniqCntCol', accessorFn: (r) => `SRC_${r.tag}` },
      ],
    })

    const targetTable = constructTable({
      features: aggOnlyFeatures,
      data: [{ id: 't0', amount: 1, tag: 'target' }],
      getRowId: (r) => r.id,
      columns: [
        { id: 'amount', accessorKey: 'amount', aggregationFn: 'sum' },
        { id: 'firstCol', accessorKey: 'amount', aggregationFn: 'first' },
        { id: 'lastCol', accessorKey: 'amount', aggregationFn: 'last' },
        { id: 'uniqCol', accessorKey: 'tag', aggregationFn: 'unique' },
        { id: 'uniqCntCol', accessorKey: 'tag', aggregationFn: 'uniqueCount' },
      ],
    })

    // Materialize stock _rowPrototype on sourceTable
    const sourceRows = sourceTable.getCoreRowModel().rows

    // 1. Pre-init empty targetTable (_rowPrototype === undefined):
    // must still invoke sourceRow.getValue(columnId) rather than reading original directly.
    const emptyTargetTable = constructTable({
      features: aggOnlyFeatures,
      data: [] as Array<{ id: string; amount: number; tag: string }>,
      getRowId: (r) => r.id,
      columns: [
        { id: 'amount', accessorKey: 'amount', aggregationFn: 'sum' },
        { id: 'firstCol', accessorKey: 'amount', aggregationFn: 'first' },
        { id: 'lastCol', accessorKey: 'amount', aggregationFn: 'last' },
        { id: 'uniqCol', accessorKey: 'tag', aggregationFn: 'unique' },
        { id: 'uniqCntCol', accessorKey: 'tag', aggregationFn: 'uniqueCount' },
      ],
    })
    expect(
      (emptyTargetTable as unknown as { _rowPrototype?: unknown })
        ._rowPrototype,
    ).toBe(undefined)
    expect(
      emptyTargetTable.getColumn('amount')!.getAggregationValue({
        rows: sourceRows as any,
      }),
    ).toBe(3000)
    expect(
      emptyTargetTable.getColumn('firstCol')!.getAggregationValue({
        rows: sourceRows as any,
      }),
    ).toBe(1000)
    expect(
      emptyTargetTable.getColumn('lastCol')!.getAggregationValue({
        rows: sourceRows as any,
      }),
    ).toBe(2000)
    expect(
      emptyTargetTable.getColumn('uniqCol')!.getAggregationValue({
        rows: sourceRows as any,
      }),
    ).toEqual(['SRC_rawA', 'SRC_rawB'])
    expect(
      emptyTargetTable.getColumn('uniqCntCol')!.getAggregationValue({
        rows: sourceRows as any,
      }),
    ).toBe(2)
    expect(
      (emptyTargetTable as unknown as { _rowPrototype?: unknown })
        ._rowPrototype,
    ).toBe(undefined)

    // 2. Post-init targetTable (BOTH tables carry stockRowGetValues with distinct prototype.getValue identity)
    expect(targetTable.getCoreRowModel().rows).toHaveLength(1)
    expect(
      (targetTable as unknown as { _rowPrototype?: unknown })._rowPrototype,
    ).toBeDefined()

    // Cross-table stock rows have distinct prototype.getValue function identity,
    // so targetTable must invoke sourceRow.getValue(columnId) rather than reading original directly.
    expect(
      targetTable.getColumn('amount')!.getAggregationValue({
        rows: sourceRows as any,
      }),
    ).toBe(3000)
    expect(
      targetTable.getColumn('firstCol')!.getAggregationValue({
        rows: sourceRows as any,
      }),
    ).toBe(1000)
    expect(
      targetTable.getColumn('lastCol')!.getAggregationValue({
        rows: sourceRows as any,
      }),
    ).toBe(2000)
    expect(
      targetTable.getColumn('uniqCol')!.getAggregationValue({
        rows: sourceRows as any,
      }),
    ).toEqual(['SRC_rawA', 'SRC_rawB'])
    expect(
      targetTable.getColumn('uniqCntCol')!.getAggregationValue({
        rows: sourceRows as any,
      }),
    ).toBe(2)
  })

  it('disables plain-accessor fast paths when initColumnInstanceData clears accessorFn or mutates columnDef.accessorKey', () => {
    interface MutColRow {
      id: string
      raw: string
      alt: string
      num: number
      altNum: number
    }

    const mutateColFeature: TableFeature = {
      initColumnInstanceData: (column) => {
        const col = column as unknown as {
          id: string
          accessorFn?: unknown
          columnDef: { accessorKey?: string }
        }
        if (col.id === 'cleared') {
          col.accessorFn = undefined
        } else if (col.id === 'rekeyed') {
          col.columnDef.accessorKey = 'alt'
        } else if (col.id === 'rekeyedNum') {
          col.columnDef.accessorKey = 'altNum'
        }
      },
    }

    const baseFeatures = testFeatures({
      columnFilteringFeature,
      globalFilteringFeature,
      rowSortingFeature,
      columnGroupingFeature,
      rowAggregationFeature,
      coreRowModel: createCoreRowModel(),
      filteredRowModel: createFilteredRowModel(),
      sortedRowModel: createSortedRowModel(),
      groupedRowModel: createGroupedRowModel(),
      filterFns,
      sortFns,
      aggregationFns,
    })
    const features = {
      ...baseFeatures,
      mutateColFeature,
    } as typeof baseFeatures

    const data: Array<MutColRow> = [
      { id: 'r1', raw: 'RAW_ONE', alt: 'ALT_Z', num: 1, altNum: 30 },
      { id: 'r2', raw: 'RAW_TWO', alt: 'ALT_A', num: 2, altNum: 10 },
    ]

    const table = constructTable({
      features,
      data,
      getRowId: (r) => r.id,
      columns: [
        {
          id: 'cleared',
          accessorKey: 'raw',
          enableGlobalFilter: true,
          enableSorting: true,
          aggregationFn: 'unique',
        },
        {
          id: 'rekeyed',
          accessorKey: 'raw',
          enableGlobalFilter: true,
          enableSorting: true,
        },
        {
          id: 'rekeyedNum',
          accessorKey: 'num',
          aggregationFn: 'sum',
          sortFn: 'basic',
        },
      ],
      initialState: {
        sorting: [{ id: 'rekeyedNum', desc: false }],
      },
    })

    // 1. Cleared accessorFn returns undefined across getValue, global filter, grouping, and aggregation
    expect(table.getCoreRowModel().rows[0]!.getValue('cleared')).toBeUndefined()
    table.setGlobalFilter('RAW_ONE')
    expect(table.getFilteredRowModel().rows).toHaveLength(0)

    // 2. Rekeyed accessorKey matches 'alt' (not stale 'raw') across global filter, sort, groupBy, and aggregation
    table.setGlobalFilter('ALT_A')
    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual(['r2'])
    table.setGlobalFilter('')

    expect(table.getSortedRowModel().rows.map((r) => r.id)).toEqual([
      'r2',
      'r1',
    ])
    expect(table.getColumn('cleared')!.getAggregationValue()).toEqual([
      undefined,
    ])
    expect(table.getColumn('rekeyedNum')!.getAggregationValue()).toBe(40)

    table.setGrouping(['cleared'])
    expect(table.getGroupedRowModel().rows.map((r) => r.id)).toEqual([
      'cleared:undefined',
    ])

    table.setGrouping(['rekeyed'])
    expect(table.getGroupedRowModel().rows.map((r) => r.id)).toEqual([
      'rekeyed:ALT_Z',
      'rekeyed:ALT_A',
    ])
  })
})

describe('Audit P1-4.1: O(1) complexity for count, first, last (skip checkPlainRows)', () => {
  it('reads 0 rows for count and at most 1 row for first/last on a 500-row flat table, and O(groups) on 3-level grouped tables', () => {
    interface CountedRow {
      id: string
      g1: string
      g2: string
      g3: string
      val: number
    }

    let origValReads = 0
    let valuesCacheReads = 0
    const rowCount = 500

    const data: Array<CountedRow> = Array.from({ length: rowCount }, (_, i) => {
      const backing = {
        id: `row-${i}`,
        g1: `G1_${i % 2}`,
        g2: `G2_${Math.floor(i / 2) % 2}`,
        g3: `G3_${Math.floor(i / 4) % 2}`,
        val: i * 3 + 7,
      }
      return new Proxy(backing, {
        get(target, prop, receiver) {
          if (prop === 'val') origValReads++
          return Reflect.get(target, prop, receiver)
        },
      })
    })

    const table = constructTable({
      features: groupAggFeatures,
      data,
      getRowId: (r) => r.id,
      columns: [
        { id: 'g1', accessorKey: 'g1' },
        { id: 'g2', accessorKey: 'g2' },
        { id: 'g3', accessorKey: 'g3' },
        { id: 'countCol', accessorKey: 'val', aggregationFn: 'count' },
        { id: 'firstCol', accessorKey: 'val', aggregationFn: 'first' },
        { id: 'lastCol', accessorKey: 'val', aggregationFn: 'last' },
      ],
    })

    // Instrument _valuesCache getter on every core row while preserving stock prototype getValue
    const coreRows = table.getCoreRowModel().rows
    for (const row of coreRows) {
      let backingCache = row._valuesCache
      Object.defineProperty(row, '_valuesCache', {
        configurable: true,
        enumerable: true,
        get() {
          valuesCacheReads++
          return backingCache
        },
        set(next) {
          backingCache = next
        },
      })
    }

    // Flat table O(1) checks
    origValReads = 0
    valuesCacheReads = 0
    expect(table.getColumn('countCol')!.getAggregationValue()).toBe(500)
    expect(origValReads, 'flat count original reads').toBe(0)
    expect(valuesCacheReads, 'flat count _valuesCache reads').toBe(0)

    origValReads = 0
    valuesCacheReads = 0
    expect(table.getColumn('firstCol')!.getAggregationValue()).toBe(7)
    expect(origValReads, 'flat first original reads').toBeLessThanOrEqual(1)
    expect(valuesCacheReads, 'flat first _valuesCache reads').toBeLessThanOrEqual(
      1,
    )

    origValReads = 0
    valuesCacheReads = 0
    expect(table.getColumn('lastCol')!.getAggregationValue()).toBe(
      499 * 3 + 7,
    )
    expect(origValReads, 'flat last original reads').toBeLessThanOrEqual(1)
    expect(valuesCacheReads, 'flat last _valuesCache reads').toBeLessThanOrEqual(
      1,
    )

    // 3-level grouped table (2 * 2 * 2 = 8 deepest groups) O(groups) checks
    table.setGrouping(['g1', 'g2', 'g3'])
    const grouped = table.getGroupedRowModel()
    expect(grouped.rows).toHaveLength(2)

    origValReads = 0
    valuesCacheReads = 0
    const counts = grouped.rows.map((r) => r.getValue('countCol'))
    expect(counts).toEqual([250, 250])
    expect(origValReads, '3-lvl count original reads').toBe(0)
    expect(valuesCacheReads, '3-lvl count _valuesCache reads').toBe(0)

    origValReads = 0
    valuesCacheReads = 0
    const firsts = grouped.rows.map((r) => r.getValue('firstCol'))
    expect(firsts).toEqual([7, 10])
    expect(origValReads, '3-lvl first original reads').toBeLessThanOrEqual(8)
    expect(
      valuesCacheReads,
      '3-lvl first _valuesCache reads',
    ).toBeLessThanOrEqual(8)

    origValReads = 0
    valuesCacheReads = 0
    const lasts = grouped.rows.map((r) => r.getValue('lastCol'))
    // Deepest group order under G1_0 ends with G2_1 > G3_1 (index 494: 494%2=0, floor(494/2)%2=1, floor(494/4)%2=1)
    // and under G1_1 ends with G2_1 > G3_1 (index 495: 495%2=1, floor(495/2)%2=1, floor(495/4)%2=1)
    expect(lasts).toEqual([494 * 3 + 7, 495 * 3 + 7])
    expect(origValReads, '3-lvl last original reads').toBeLessThanOrEqual(8)
    expect(
      valuesCacheReads,
      '3-lvl last _valuesCache reads',
    ).toBeLessThanOrEqual(8)

    // Deepest subRows must remain lazy (never materialized)
    const deepest = grouped.rows[0]!.subRows[0]!.subRows[0]!
    expect(isLazyProtoProp(deepest, 'subRows')).toBe(true)

    // Confirm built-in count/first/last public contract intact
    expect(typeof aggregationFn_count.merge).toBe('function')
    expect(typeof aggregationFn_first.merge).toBe('function')
    expect(typeof aggregationFn_last.merge).toBe('function')
  })
})

describe('Audit P1-4.2: lazy hierarchical aggregationFn_unique & multi-aggregation parity', () => {
  it('keeps public contract intact and never materializes deepest subRows on collapsed 3-level groups', () => {
    expect(aggregationFn_unique.merge).toBeUndefined()
    expect(Object.keys(aggregationFn_unique)).toEqual(['aggregate'])

    interface UniqueRow {
      id: string
      l1: string
      l2: string
      l3: string
      tag: unknown
    }

    const data: Array<UniqueRow> = [
      { id: 'u0', l1: 'A', l2: 'X', l3: 'P', tag: 'red' },
      { id: 'u1', l1: 'A', l2: 'X', l3: 'P', tag: -0 },
      { id: 'u2', l1: 'A', l2: 'X', l3: 'Q', tag: 'blue' },
      { id: 'u3', l1: 'A', l2: 'X', l3: 'Q', tag: Number.NaN },
      { id: 'u4', l1: 'A', l2: 'Y', l3: 'P', tag: 'red' },
      { id: 'u5', l1: 'A', l2: 'Y', l3: 'P', tag: null },
      { id: 'u6', l1: 'A', l2: 'Y', l3: 'Q', tag: undefined },
      { id: 'u7', l1: 'A', l2: 'Y', l3: 'Q', tag: 0 },
      { id: 'u8', l1: 'A', l2: 'Y', l3: 'Q', tag: Number.NaN },
      { id: 'u9', l1: 'B', l2: 'X', l3: 'P', tag: 'green' },
      { id: 'u10', l1: 'B', l2: 'Y', l3: 'Q', tag: 'red' },
      { id: 'u11', l1: 'B', l2: 'Y', l3: 'Q', tag: 'green' },
    ]

    for (const grouping of [['l1'], ['l1', 'l2'], ['l1', 'l2', 'l3']]) {
      for (const order of ['top-down', 'bottom-up'] as const) {
        const table = constructTable({
          features: groupAggFeatures,
          data,
          getRowId: (r) => r.id,
          columns: [
            { id: 'l1', accessorKey: 'l1' },
            { id: 'l2', accessorKey: 'l2' },
            { id: 'l3', accessorKey: 'l3', aggregationFn: 'unique' },
            { id: 'uniq', accessorKey: 'tag', aggregationFn: 'unique' },
            {
              id: 'multiUniq',
              accessorKey: 'tag',
              aggregationFn: ['unique', 'uniqueCount'],
            },
            {
              id: 'multiReversed',
              accessorKey: 'tag',
              aggregationFn: [
                { id: 'uCnt', aggregationFn: 'uniqueCount' },
                { id: 'uArr', aggregationFn: 'unique' },
              ],
            },
          ],
          initialState: { grouping },
        })

        const grouped = table.getGroupedRowModel()

        // Collect all deepest group rows WITHOUT touching their lazy subRows
        const deepestGroups: Array<Row<GroupAggFeatures, UniqueRow>> = []
        const walkGroups = (
          nodes: ReadonlyArray<Row<GroupAggFeatures, UniqueRow>>,
          depth: number,
        ) => {
          for (const node of nodes) {
            if (depth === grouping.length - 1) {
              deepestGroups.push(node)
            } else {
              walkGroups(node.subRows, depth + 1)
            }
          }
        }
        walkGroups(grouped.rows, 0)

        const verifyGroup = (
          node: Row<GroupAggFeatures, UniqueRow>,
          matchingRows: ReadonlyArray<UniqueRow>,
          label: string,
        ) => {
          const expectedTags = refUnique(matchingRows.map((r) => r.tag))
          const expectedCount = refUniqueCount(matchingRows.map((r) => r.tag))

          assertUniqueSetEqual(
            node.getValue('uniq'),
            expectedTags,
            `${label} uniq`,
            grouping.length === 1,
          )

          const multi = node.getValue('multiUniq') as {
            unique: Array<unknown>
            uniqueCount: number
          }
          assertUniqueSetEqual(
            multi.unique,
            expectedTags,
            `${label} multi.unique`,
            grouping.length === 1,
          )
          expect(multi.uniqueCount, `${label} multi.uniqueCount`).toBe(
            expectedCount,
          )

          const multiRev = node.getValue('multiReversed') as {
            uCnt: number
            uArr: Array<unknown>
          }
          expect(multiRev.uCnt, `${label} multiRev.uCnt`).toBe(expectedCount)
          assertUniqueSetEqual(
            multiRev.uArr,
            expectedTags,
            `${label} multiRev.uArr`,
            grouping.length === 1,
          )

          // Deeper grouping column l3 aggregated with unique on ancestor levels
          if (grouping.length === 3 && node.depth < 2) {
            const expectedL3 = refUnique(matchingRows.map((r) => r.l3))
            assertUniqueSetEqual(
              node.getValue('l3'),
              expectedL3,
              `${label} deeper-l3 unique`,
              false,
            )
          }
        }

        const filterMatching = (
          nodeId: string,
        ): ReadonlyArray<UniqueRow> => {
          const parts = nodeId.split('>')
          return data.filter((item) =>
            parts.every((part) => {
              const [col, val] = part.split(':')
              return String(item[col as 'l1' | 'l2' | 'l3']) === val
            }),
          )
        }

        if (order === 'bottom-up') {
          for (const d of deepestGroups) {
            verifyGroup(d, filterMatching(d.id), `${grouping.join('>')} ${order} ${d.id}`)
          }
          for (const r of grouped.rows) {
            verifyGroup(r, filterMatching(r.id), `${grouping.join('>')} ${order} ${r.id}`)
          }
        } else {
          for (const r of grouped.rows) {
            verifyGroup(r, filterMatching(r.id), `${grouping.join('>')} ${order} ${r.id}`)
          }
          for (const d of deepestGroups) {
            verifyGroup(d, filterMatching(d.id), `${grouping.join('>')} ${order} ${d.id}`)
          }
        }

        // Every deepest group's subRows must STILL be lazy (never cloned!)
        for (const d of deepestGroups) {
          expect(
            isLazyProtoProp(d, 'subRows'),
            `${grouping.join('>')} ${order} ${d.id} subRows remains lazy`,
          ).toBe(true)
        }
      }
    }

    // Mutating a child's returned unique array must NOT corrupt parent's merged unique result
    const mutTable = constructTable({
      features: groupAggFeatures,
      data,
      getRowId: (r) => r.id,
      columns: [
        { id: 'l1', accessorKey: 'l1' },
        { id: 'l2', accessorKey: 'l2' },
        { id: 'uniq', accessorKey: 'tag', aggregationFn: 'unique' },
      ],
      initialState: { grouping: ['l1', 'l2'] },
    })
    const mutGrouped = mutTable.getGroupedRowModel()
    const rootA = mutGrouped.rows[0]!
    const childAX = rootA.subRows[0]!
    const childArr = childAX.getValue('uniq') as Array<unknown>
    childArr.push('INJECTED_MUTATION')
    const rootArr = rootA.getValue('uniq') as Array<unknown>
    expect(rootArr).not.toContain('INJECTED_MUTATION')
    assertUniqueSetEqual(
      rootArr,
      ['red', 0, 'blue', Number.NaN, null, undefined],
      'parent unaffected by child array mutation',
      false,
    )
  })

  it('bails out cleanly in evalNode without cascading child.getValue retries and keeps deepest subRows lazy', () => {
    interface BailRow {
      id: string
      l1: string
      l2: string
      l3: string
      tag: string
    }

    const data: Array<BailRow> = [
      { id: 'b0', l1: 'A', l2: 'X', l3: 'P', tag: 't1' },
      { id: 'b1', l1: 'A', l2: 'X', l3: 'Q', tag: 't2' },
      { id: 'b2', l1: 'A', l2: 'Y', l3: 'P', tag: 't3' },
      { id: 'b3', l1: 'A', l2: 'Y', l3: 'Q', tag: 't1' },
    ]

    // 1. Custom own getValue on a depth-2 grouped child: must invoke child.getValue ONLY once (not 3x)
    const customChildTable = constructTable({
      features: groupAggFeatures,
      data,
      getRowId: (r) => r.id,
      columns: [
        { id: 'l1', accessorKey: 'l1' },
        { id: 'l2', accessorKey: 'l2' },
        { id: 'l3', accessorKey: 'l3' },
        { id: 'uniq', accessorKey: 'tag', aggregationFn: 'unique' },
      ],
      initialState: { grouping: ['l1', 'l2', 'l3'] },
    })
    const customGrouped = customChildTable.getGroupedRowModel()
    const customRoot = customGrouped.rows[0]!
    const customLeafGroup = customRoot.subRows[0]!.subRows[0]!
    const origChildGetValue = customLeafGroup.getValue.bind(customLeafGroup)
    let childCalls = 0
    customLeafGroup.getValue = ((colId: string) => {
      childCalls++
      if (colId === 'uniq') return ['CUSTOM_OVERRIDE']
      return origChildGetValue(colId)
    }) as typeof customLeafGroup.getValue

    assertUniqueSetEqual(
      customRoot.getValue('uniq'),
      ['t1', 't2', 't3'],
      'bail custom child getValue parity',
      true,
    )
    expect(childCalls, 'custom l3 child getValue called only once on bail').toBe(
      1,
    )
    expect(
      isLazyProtoProp(customLeafGroup, 'subRows'),
      'deepest subRows stays lazy on bail',
    ).toBe(true)

    // 2. Pre-populated _aggregationValuesCache without aggPartialCache entry
    const prePopTable = constructTable({
      features: groupAggFeatures,
      data,
      getRowId: (r) => r.id,
      columns: [
        { id: 'l1', accessorKey: 'l1' },
        { id: 'l2', accessorKey: 'l2' },
        { id: 'l3', accessorKey: 'l3' },
        { id: 'uniq', accessorKey: 'tag', aggregationFn: 'unique' },
      ],
      initialState: { grouping: ['l1', 'l2', 'l3'] },
    })
    const prePopGrouped = prePopTable.getGroupedRowModel()
    const prePopRoot = prePopGrouped.rows[0]!
    const prePopLeafGroup = prePopRoot.subRows[0]!.subRows[0]!
    ;(
      prePopLeafGroup as unknown as {
        _aggregationValuesCache?: Record<string, unknown>
      }
    )._aggregationValuesCache = { uniq: ['PREPOP_ONLY'] }

    assertUniqueSetEqual(
      prePopRoot.getValue('uniq'),
      ['t1', 't2', 't3'],
      'bail pre-populated _aggregationValuesCache parity',
      true,
    )
    expect(
      isLazyProtoProp(prePopLeafGroup, 'subRows'),
      'deepest subRows stays lazy on pre-pop bail',
    ).toBe(true)
  })

  it('defers child unique array materialization until read, preserves child referential stability, and shares Set across multi-agg unique/uniqueCount', () => {
    interface SpyUniqueRow {
      id: string
      l1: string
      l2: string
      l3: string
      tag: string
    }

    let tagReads = 0
    const rawItems: Array<SpyUniqueRow> = [
      { id: 's0', l1: 'A', l2: 'X', l3: 'P', tag: 'red' },
      { id: 's1', l1: 'A', l2: 'X', l3: 'Q', tag: 'blue' },
      { id: 's2', l1: 'A', l2: 'Y', l3: 'P', tag: 'red' },
      { id: 's3', l1: 'A', l2: 'Y', l3: 'Q', tag: 'green' },
    ]
    const data = rawItems.map(
      (item) =>
        new Proxy(item, {
          get(target, prop, receiver) {
            if (prop === 'tag') tagReads++
            return Reflect.get(target, prop, receiver)
          },
        }),
    )

    const table = constructTable({
      features: groupAggFeatures,
      data,
      getRowId: (r) => r.id,
      columns: [
        { id: 'l1', accessorKey: 'l1' },
        { id: 'l2', accessorKey: 'l2' },
        { id: 'l3', accessorKey: 'l3' },
        { id: 'uniq', accessorKey: 'tag', aggregationFn: 'unique' },
        {
          id: 'multi',
          accessorKey: 'tag',
          aggregationFn: ['unique', 'uniqueCount'],
        },
      ],
      initialState: { grouping: ['l1', 'l2', 'l3'] },
    })

    const grouped = table.getGroupedRowModel()
    const rootA = grouped.rows[0]!
    const midX = rootA.subRows[0]!
    const deepP = midX.subRows[0]!

    // 1. Single unique: reading root reads each leaf once; collapsed children stay unmaterialized
    tagReads = 0
    assertUniqueSetEqual(
      rootA.getValue('uniq'),
      ['red', 'blue', 'green'],
      'rootA unique',
      false,
    )
    expect(tagReads, 'single unique reads each leaf once').toBe(4)
    expect(
      (midX as unknown as { _aggregationValuesCache?: Record<string, unknown> })
        ._aggregationValuesCache?.uniq,
      'collapsed mid group does not eagerly allocate unique array',
    ).toBeUndefined()

    // Reading collapsed children later hits aggPartialCache with 0 leaf reads and stabilizes ref
    tagReads = 0
    const midArr1 = midX.getValue('uniq')
    const midArr2 = midX.getValue('uniq')
    const deepArr = deepP.getValue('uniq')
    expect(tagReads, 'post-root child unique reads 0 leaves').toBe(0)
    expect(midArr1).toBe(midArr2)
    assertUniqueSetEqual(midArr1, ['red', 'blue'], 'midX unique', false)
    assertUniqueSetEqual(deepArr, ['red'], 'deepP unique', true)
    expect(
      isLazyProtoProp(deepP, 'subRows'),
      'deepP subRows remains lazy',
    ).toBe(true)

    // 2. Multi-agg ['unique', 'uniqueCount']: shares Set under u:multi so each leaf is read ONCE
    tagReads = 0
    const multiVal = rootA.getValue('multi') as {
      unique: Array<unknown>
      uniqueCount: number
    }
    expect(tagReads, 'multi-agg unique+uniqueCount reads each leaf once').toBe(
      4,
    )
    assertUniqueSetEqual(
      multiVal.unique,
      ['red', 'blue', 'green'],
      'multi unique',
      false,
    )
    expect(multiVal.uniqueCount).toBe(3)
    expect(
      isLazyProtoProp(deepP, 'subRows'),
      'deepP subRows remains lazy after multi-agg',
    ).toBe(true)
  })

  it('matches frontier oracle for aggregationFn_unique and multi-agg with maxAggregationDepth > 0 on nested subRows trees', () => {
    interface TreeUniqueRow {
      id: string
      l1: string
      l2: string
      tag: string
      subRows?: Array<TreeUniqueRow>
    }

    const treeData: Array<TreeUniqueRow> = [
      {
        id: 't0',
        l1: 'A',
        l2: 'X',
        tag: 'root0',
        subRows: [
          {
            id: 't0-0',
            l1: 'A',
            l2: 'X',
            tag: 'child1',
            subRows: [
              { id: 't0-0-0', l1: 'A', l2: 'X', tag: 'grand1' },
              { id: 't0-0-1', l1: 'A', l2: 'X', tag: 'shared' },
            ],
          },
          { id: 't0-1', l1: 'A', l2: 'X', tag: 'shared' },
        ],
      },
      {
        id: 't1',
        l1: 'A',
        l2: 'Y',
        tag: 'root1',
        subRows: [
          { id: 't1-0', l1: 'A', l2: 'Y', tag: 'shared' },
          { id: 't1-1', l1: 'A', l2: 'Y', tag: 'child2' },
        ],
      },
      {
        id: 't2',
        l1: 'A',
        l2: 'Y',
        tag: 'ragged-leaf',
      },
    ]

    for (const order of ['top-down', 'bottom-up'] as const) {
      const table = constructTable({
        features: groupAggFeatures,
        data: treeData,
        getRowId: (r) => r.id,
        getSubRows: (r) => r.subRows,
        columns: [
          { id: 'l1', accessorKey: 'l1' },
          { id: 'l2', accessorKey: 'l2' },
          {
            id: 'uniqD1',
            accessorKey: 'tag',
            aggregationFn: 'unique',
            maxAggregationDepth: 1,
          },
          {
            id: 'uniqInf',
            accessorKey: 'tag',
            aggregationFn: 'unique',
            maxAggregationDepth: Infinity,
          },
          {
            id: 'multiD1',
            accessorKey: 'tag',
            aggregationFn: ['unique', 'uniqueCount'],
            maxAggregationDepth: 1,
          },
          {
            id: 'multiInf',
            accessorKey: 'tag',
            aggregationFn: ['unique', 'uniqueCount'],
            maxAggregationDepth: Infinity,
          },
        ],
        initialState: { grouping: ['l1', 'l2'] },
      })

      const grouped = table.getGroupedRowModel()
      const rootA = grouped.rows[0]!
      const childX = rootA.subRows[0]!
      const childY = rootA.subRows[1]!

      const checkChildren = () => {
        assertUniqueSetEqual(
          childX.getValue('uniqD1'),
          ['child1', 'shared'],
          `${order} childX uniqD1`,
          true,
        )
        assertUniqueSetEqual(
          childX.getValue('uniqInf'),
          ['grand1', 'shared'],
          `${order} childX uniqInf`,
          true,
        )
        assertUniqueSetEqual(
          childY.getValue('uniqD1'),
          ['shared', 'child2', 'ragged-leaf'],
          `${order} childY uniqD1`,
          true,
        )
        const multiXD1 = childX.getValue('multiD1') as {
          unique: Array<unknown>
          uniqueCount: number
        }
        assertUniqueSetEqual(
          multiXD1.unique,
          ['child1', 'shared'],
          `${order} childX multiD1.unique`,
          true,
        )
        expect(multiXD1.uniqueCount).toBe(2)
      }

      const checkRoot = () => {
        // Depth-1 frontier across A: [child1, shared] U [shared, child2, ragged-leaf]
        assertUniqueSetEqual(
          rootA.getValue('uniqD1'),
          ['child1', 'shared', 'child2', 'ragged-leaf'],
          `${order} rootA uniqD1`,
          false,
        )
        // Infinity frontier across A: [grand1, shared] U [shared, child2, ragged-leaf]
        assertUniqueSetEqual(
          rootA.getValue('uniqInf'),
          ['grand1', 'shared', 'child2', 'ragged-leaf'],
          `${order} rootA uniqInf`,
          false,
        )
        const multiRootD1 = rootA.getValue('multiD1') as {
          unique: Array<unknown>
          uniqueCount: number
        }
        assertUniqueSetEqual(
          multiRootD1.unique,
          ['child1', 'shared', 'child2', 'ragged-leaf'],
          `${order} rootA multiD1.unique`,
          false,
        )
        expect(multiRootD1.uniqueCount).toBe(4)

        const multiRootInf = rootA.getValue('multiInf') as {
          unique: Array<unknown>
          uniqueCount: number
        }
        assertUniqueSetEqual(
          multiRootInf.unique,
          ['grand1', 'shared', 'child2', 'ragged-leaf'],
          `${order} rootA multiInf.unique`,
          false,
        )
        expect(multiRootInf.uniqueCount).toBe(4)
      }

      if (order === 'bottom-up') {
        checkChildren()
        checkRoot()
      } else {
        checkRoot()
        checkChildren()
      }

      expect(
        isLazyProtoProp(childX, 'subRows'),
        `${order} childX subRows remains lazy`,
      ).toBe(true)
      expect(
        isLazyProtoProp(childY, 'subRows'),
        `${order} childY subRows remains lazy`,
      ).toBe(true)
    }
  })

  it('does not treat deeper grouped children on the same columnId as leaves or poison aggPartialCache for unique', () => {
    interface SameColRow {
      region: string
      dept: string
      code: number | string
    }

    const data: Array<SameColRow> = [
      { region: 'NA', dept: 'Eng', code: 1 },
      { region: 'NA', dept: 'Eng', code: '1' },
    ]

    const table = constructTable({
      features: groupAggFeatures,
      data,
      columns: [
        { id: 'region', accessorKey: 'region' },
        { id: 'dept', accessorKey: 'dept' },
        { id: 'code', accessorKey: 'code', aggregationFn: 'unique' },
      ],
      initialState: { grouping: ['region', 'dept', 'code'] },
    })

    const grouped = table.getGroupedRowModel()
    const regionGroup = grouped.rows[0]!
    const deptGroup = regionGroup.subRows[0]!

    // Reading top-level group first must not mis-evaluate deptGroup's child
    // codeGroup as a leaf row or poison deptGroup's aggPartialCache.
    assertUniqueSetEqual(
      regionGroup.getValue('code'),
      [1, '1'],
      'regionGroup unique on deeper-grouped column',
      false,
    )
    assertUniqueSetEqual(
      deptGroup.getValue('code'),
      [1, '1'],
      'deptGroup unique on deeper-grouped column after regionGroup read',
      false,
    )
  })
})
