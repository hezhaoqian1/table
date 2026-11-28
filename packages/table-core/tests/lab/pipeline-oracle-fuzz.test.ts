import { describe, expect, expectTypeOf, it } from 'vitest'
import {
  aggregationFns,
  callMemoOrStaticFn,
  cloneState,
  columnFacetingFeature,
  columnFilteringFeature,
  columnGroupingFeature,
  columnOrderingFeature,
  columnPinningFeature,
  columnVisibilityFeature,
  constructTable,
  coreFeatures,
  createColumnHelper,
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
  memo,
  rowAggregationFeature,
  rowExpandingFeature,
  rowPaginationFeature,
  rowPinningFeature,
  rowSelectionFeature,
  rowSortingFeature,
  sortFns,
} from '../../src'
import { storeReactivityBindings } from '../../src/store-reactivity-bindings'
import { testFeatures } from '../fixtures/features'
import type {
  TableAtomOptions,
  TableReactivityBindings,
} from '../../src/reactivity'
import type {
  ColumnDef,
  ColumnFiltersState,
  ColumnOrderState,
  ColumnPinningState,
  ColumnVisibilityState,
  ExpandedState,
  GroupingState,
  PaginationState,
  Row,
  RowModel,
  RowPinningState,
  RowSelectionState,
  SortingState,
  Table,
  TableOptions,
  TableState,
} from '../../src'

// ---------------------------------------------------------------------------
// Feature bundle covering the full row-model & column/row state pipeline
// ---------------------------------------------------------------------------

const fullFeatures = testFeatures({
  columnFacetingFeature,
  columnFilteringFeature,
  columnGroupingFeature,
  columnOrderingFeature,
  columnPinningFeature,
  columnVisibilityFeature,
  globalFilteringFeature,
  rowAggregationFeature,
  rowExpandingFeature,
  rowPaginationFeature,
  rowPinningFeature,
  rowSelectionFeature,
  rowSortingFeature,
  coreRowModel: createCoreRowModel(),
  filteredRowModel: createFilteredRowModel(),
  groupedRowModel: createGroupedRowModel(),
  sortedRowModel: createSortedRowModel(),
  expandedRowModel: createExpandedRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  facetedRowModel: createFacetedRowModel(),
  facetedUniqueValues: createFacetedUniqueValues(),
  facetedMinMaxValues: createFacetedMinMaxValues(),
  filterFns,
  sortFns,
  aggregationFns,
})

type FullFeatures = typeof fullFeatures

interface FuzzRow {
  id: string
  name: unknown
  category: unknown
  subCategory: unknown
  amount: unknown
  score: unknown
  createdAt: unknown
  tags: unknown
  subRows?: Array<FuzzRow>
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

function shuffle<T>(rng: Rng, items: ReadonlyArray<T>): Array<T> {
  const copy = items.slice()
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = copy[i]!
    copy[i] = copy[j]!
    copy[j] = tmp
  }
  return copy
}

// ---------------------------------------------------------------------------
// Adversarial Seeded Datasets (Flat & Irregular Multi-Level Trees)
// ---------------------------------------------------------------------------

const PROTO_KEYS = [
  '__proto__',
  'constructor',
  'toString',
  'valueOf',
  'hasOwnProperty',
] as const

const NAME_POOL: ReadonlyArray<unknown> = [
  'item1',
  'item2',
  'item10',
  'Item 2',
  'ITEM 10',
  'Alpha 007',
  'alpha 7',
  'Beta-12',
  '',
  '   ',
  '__proto__',
  'constructor',
  'toString',
  null,
  undefined,
  42,
  '42',
  -0,
  NaN,
  Infinity,
  -Infinity,
]

const CATEGORY_POOL: ReadonlyArray<unknown> = [
  'eng',
  'sales',
  'ops',
  '__proto__',
  'constructor',
  'toString',
  '',
  null,
  undefined,
  0,
  -0,
]

const SUBCATEGORY_POOL: ReadonlyArray<unknown> = [
  'tier1',
  'tier2',
  'tier10',
  'valueOf',
  'hasOwnProperty',
  null,
  undefined,
  '',
]

const AMOUNT_POOL: ReadonlyArray<unknown> = [
  -100,
  -0,
  0,
  10,
  25.5,
  100,
  250,
  1000,
  NaN,
  Infinity,
  -Infinity,
  null,
  undefined,
  '42',
  '',
]

const TAG_POOL = [
  'alpha',
  'beta',
  'gamma',
  '__proto__',
  'constructor',
  'urgent',
] as const

function makeAdversarialRow(rng: Rng, id: string): FuzzRow {
  const dateRoll = rng()
  let createdAt: unknown
  if (dateRoll < 0.65) {
    createdAt = new Date(Date.UTC(2020, 0, 1) + randInt(rng, 0, 2000) * 86400000)
  } else if (dateRoll < 0.78) {
    createdAt = new Date(NaN)
  } else if (dateRoll < 0.88) {
    createdAt = null
  } else {
    createdAt = undefined
  }

  const tagRoll = rng()
  let tags: unknown
  if (tagRoll < 0.7) {
    const count = randInt(rng, 0, 3)
    const arr: Array<string> = []
    for (let i = 0; i < count; i++) {
      arr.push(pick(rng, TAG_POOL))
    }
    tags = arr
  } else if (tagRoll < 0.85) {
    tags = 'alpha'
  } else {
    tags = null
  }

  const scoreRoll = rng()
  const score: unknown =
    scoreRoll < 0.7
      ? randInt(rng, -50, 150)
      : pick(rng, [null, undefined, NaN, -0, Infinity, -Infinity, '15', ''])

  return {
    id,
    name: pick(rng, NAME_POOL),
    category: pick(rng, CATEGORY_POOL),
    subCategory: pick(rng, SUBCATEGORY_POOL),
    amount: pick(rng, AMOUNT_POOL),
    score,
    createdAt,
    tags,
  }
}

function generateFlatDataset(seed: number, count: number): Array<FuzzRow> {
  const rng = createRng(seed)
  const rows: Array<FuzzRow> = []
  for (let i = 0; i < count; i++) {
    // Inject prototype-polluting row IDs in the first slots of each dataset
    const id =
      i < PROTO_KEYS.length ? PROTO_KEYS[i]! : `r-${seed}-${i}`
    rows.push(makeAdversarialRow(rng, id))
  }
  return rows
}

function generateTreeDataset(seed: number, targetNodes: number): Array<FuzzRow> {
  const rng = createRng(seed)
  let seq = 0

  const nextId = (): string => {
    const idx = seq++
    if (idx < PROTO_KEYS.length) {
      return PROTO_KEYS[idx]!
    }
    return `t-${seed}-${idx}`
  }

  const roots: Array<FuzzRow> = []
  const queue: Array<{ node: FuzzRow; depth: number }> = []
  const maxDepth = 3
  const initialRoots = Math.max(4, Math.floor(targetNodes * 0.25))

  for (let i = 0; i < initialRoots && seq < targetNodes; i++) {
    const root = makeAdversarialRow(rng, nextId())
    roots.push(root)
    queue.push({ node: root, depth: 0 })
  }

  let head = 0
  while (seq < targetNodes) {
    if (head >= queue.length) {
      const root = makeAdversarialRow(rng, nextId())
      roots.push(root)
      queue.push({ node: root, depth: 0 })
      continue
    }
    const { node, depth } = queue[head++]!
    if (depth >= maxDepth) continue

    const childCount = rng() < 0.25 ? 0 : randInt(rng, 1, 3)
    if (childCount === 0) continue

    const children: Array<FuzzRow> = []
    for (let c = 0; c < childCount && seq < targetNodes; c++) {
      const child = makeAdversarialRow(rng, nextId())
      children.push(child)
      if (depth + 1 < maxDepth) {
        queue.push({ node: child, depth: depth + 1 })
      }
    }
    if (children.length) {
      node.subRows = children
    }
  }

  return roots
}

function collectAllRowIds(rows: ReadonlyArray<FuzzRow>): Array<string> {
  const ids: Array<string> = []
  const visit = (list: ReadonlyArray<FuzzRow>) => {
    for (const r of list) {
      ids.push(r.id)
      if (r.subRows?.length) visit(r.subRows)
    }
  }
  visit(rows)
  return ids
}

// ---------------------------------------------------------------------------
// Dynamic ColumnDef Variants
// ---------------------------------------------------------------------------

function makeColumnDefsVariant(
  variant: 0 | 1 | 2,
): Array<ColumnDef<FullFeatures, FuzzRow, unknown>> {
  if (variant === 0) {
    return [
      {
        id: 'name',
        accessorKey: 'name',
        header: 'Name',
        sortFn: 'alphanumeric',
        filterFn: 'includesString',
        enableGlobalFilter: true,
      },
      {
        id: 'category',
        accessorKey: 'category',
        header: 'Category',
        sortFn: 'text',
        filterFn: 'arrHas',
        enableGlobalFilter: true,
      },
      {
        id: 'subCategory',
        accessorKey: 'subCategory',
        header: 'SubCategory',
        sortFn: 'alphanumeric',
        filterFn: 'includesString',
        enableGlobalFilter: true,
      },
      {
        id: 'amount',
        accessorKey: 'amount',
        header: 'Amount',
        sortFn: 'basic',
        filterFn: 'inNumberRange',
        aggregationFn: 'sum',
      },
      {
        id: 'score',
        accessorKey: 'score',
        header: 'Score',
        sortFn: 'basic',
        filterFn: 'inNumberRange',
        aggregationFn: 'mean',
      },
      {
        id: 'createdAt',
        accessorKey: 'createdAt',
        header: 'CreatedAt',
        sortFn: 'datetime',
        aggregationFn: 'extent',
      },
      {
        id: 'tags',
        accessorKey: 'tags',
        header: 'Tags',
        filterFn: 'arrIncludes',
        aggregationFn: 'uniqueCount',
      },
    ]
  }

  if (variant === 1) {
    // Same column IDs as variant 0, but mutated accessors / sortFn / aggregationFn
    return [
      {
        id: 'name',
        accessorFn: (row) =>
          typeof row.name === 'string' ? `v1:${row.name.toUpperCase()}` : row.name,
        header: 'Name V1',
        sortFn: 'text',
        filterFn: 'includesString',
        enableGlobalFilter: true,
      },
      {
        id: 'category',
        accessorFn: (row) =>
          row.category == null ? 'MISSING' : `cat:${String(row.category)}`,
        header: 'Category V1',
        sortFn: 'alphanumeric',
        filterFn: 'arrHas',
        enableGlobalFilter: true,
      },
      {
        id: 'subCategory',
        accessorKey: 'subCategory',
        header: 'SubCategory V1',
        sortFn: 'text',
        filterFn: 'includesString',
        enableGlobalFilter: true,
      },
      {
        id: 'amount',
        accessorFn: (row) =>
          typeof row.amount === 'number' ? row.amount * 2 : row.amount,
        header: 'Amount x2',
        sortFn: 'basic',
        filterFn: 'inNumberRange',
        aggregationFn: 'median',
      },
      {
        id: 'score',
        accessorFn: (row) =>
          typeof row.score === 'number' ? row.score + 10 : row.score,
        header: 'Score +10',
        sortFn: 'basic',
        filterFn: 'inNumberRange',
        aggregationFn: 'max',
      },
      {
        id: 'createdAt',
        accessorKey: 'createdAt',
        header: 'CreatedAt V1',
        sortFn: 'datetime',
        aggregationFn: 'min',
      },
      {
        id: 'tags',
        accessorKey: 'tags',
        header: 'Tags V1',
        filterFn: 'arrIncludes',
        aggregationFn: 'count',
      },
    ]
  }

  // Variant 2: subset + extra computed column
  return [
    {
      id: 'name',
      accessorKey: 'name',
      header: 'Name V2',
      sortFn: 'alphanumeric',
      filterFn: 'includesString',
      enableGlobalFilter: true,
    },
    {
      id: 'category',
      accessorKey: 'category',
      header: 'Category V2',
      sortFn: 'text',
      filterFn: 'arrHas',
      enableGlobalFilter: true,
    },
    {
      id: 'amount',
      accessorKey: 'amount',
      header: 'Amount V2',
      sortFn: 'basic',
      filterFn: 'inNumberRange',
      aggregationFn: 'sum',
    },
    {
      id: 'computed',
      accessorFn: (row) =>
        `${String(row.category ?? 'none')}:${String(row.amount ?? 'nil')}`,
      header: 'Computed',
      sortFn: 'alphanumeric',
      filterFn: 'includesString',
      enableGlobalFilter: true,
    },
  ]
}

// ---------------------------------------------------------------------------
// Value Canonicalization & Exact Differential Oracle Verification
// ---------------------------------------------------------------------------

function canonicalizeValue(value: unknown): unknown {
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return '__NaN__'
    if (Object.is(value, -0)) return '__NEG_ZERO__'
    if (value === Infinity) return '__INF__'
    if (value === -Infinity) return '__NEG_INF__'
    return value
  }
  if (typeof value === 'bigint') {
    return `__BigInt(${value.toString()})__`
  }
  if (value instanceof Date) {
    const t = value.getTime()
    return Number.isNaN(t) ? '__InvalidDate__' : `__Date(${t})__`
  }
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue)
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = Object.create(null) as Record<
      string,
      unknown
    >
    const keys = Object.keys(value).sort()
    for (const k of keys) {
      out[k] = canonicalizeValue((value as Record<string, unknown>)[k])
    }
    return out
  }
  return value
}

function canonicalizeFacetMap(map: Map<unknown, number>): Array<[string, number]> {
  const entries: Array<[string, number]> = []
  for (const [k, count] of map.entries()) {
    const keyStr =
      k === undefined
        ? '"__undefined__"'
        : JSON.stringify(canonicalizeValue(k))
    entries.push([keyStr, count])
  }
  entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  return entries
}

interface RowSnapshot {
  id: string
  depth: number
  parentId: string | undefined
  subRowIds: Array<string>
  cells: Array<{ colId: string; value: unknown }>
}

function snapshotRows(rows: ReadonlyArray<Row<FullFeatures, FuzzRow>>): Array<RowSnapshot> {
  return rows.map((row) => ({
    id: row.id,
    depth: row.depth,
    parentId: row.parentId,
    subRowIds: row.subRows.map((sub) => sub.id),
    cells: row.getVisibleCells().map((cell) => ({
      colId: cell.column.id,
      value: canonicalizeValue(cell.getValue()),
    })),
  }))
}

function assertRowModelInternalConsistency(
  model: RowModel<FullFeatures, FuzzRow>,
  label: string,
  strictRowsById: boolean,
) {
  for (const row of model.flatRows) {
    const byId = model.rowsById[row.id]
    expect(
      byId,
      `${label}: rowsById missing flatRow id=${row.id}`,
    ).toBeDefined()
    expect(
      byId?.id,
      `${label}: rowsById[${row.id}].id mismatch`,
    ).toBe(row.id)
    expect(
      byId?.depth,
      `${label}: rowsById[${row.id}].depth mismatch`,
    ).toBe(row.depth)
    expect(
      byId?.parentId,
      `${label}: rowsById[${row.id}].parentId mismatch`,
    ).toBe(row.parentId)
    if (strictRowsById) {
      expect(
        byId,
        `${label}: rowsById[${row.id}] reference desynced from flatRows entry (subRows=[${byId?.subRows.map((s) => s.id).join(',')}] vs [${row.subRows.map((s) => s.id).join(',')}])`,
      ).toBe(row)
      expect(
        byId?.subRows.map((s) => s.id),
        `${label}: rowsById[${row.id}].subRows mismatch`,
      ).toEqual(row.subRows.map((s) => s.id))
    }
  }
}

interface OracleConfig {
  data: Array<FuzzRow>
  columns: Array<ColumnDef<FullFeatures, FuzzRow, unknown>>
  isTree: boolean
  filterFromLeafRows: boolean
  paginateExpandedRows: boolean
  keepPinnedRows: boolean
}

function buildOracleTable(
  cfg: OracleConfig,
  state: Partial<TableState<FullFeatures>>,
): Table<FullFeatures, FuzzRow> {
  const options: TableOptions<FullFeatures, FuzzRow> = {
    features: fullFeatures,
    data: cfg.data,
    columns: cfg.columns,
    getRowId: (row) => row.id,
    getSubRows: cfg.isTree ? (row) => row.subRows : undefined,
    filterFromLeafRows: cfg.filterFromLeafRows,
    paginateExpandedRows: cfg.paginateExpandedRows,
    keepPinnedRows: cfg.keepPinnedRows,
    autoResetPageIndex: false,
    autoResetExpanded: false,
    autoResetSorting: false,
    globalFilterFn: 'includesString',
    initialState: cloneState(state),
  }
  return constructTable(options)
}

function assertExactOracleEquivalence(
  stateful: Table<FullFeatures, FuzzRow>,
  cfg: OracleConfig,
  contextTag: string,
  strictRowsById = true,
) {
  const snapshotState = cloneState(stateful.store.state)
  const oracle = buildOracleTable(cfg, snapshotState)

  // 1. Final getRowModel() rows (ids, depths, parentIds, subRowIds, visible cell values)
  const sFinal = stateful.getRowModel()
  const oFinal = oracle.getRowModel()

  expect(
    snapshotRows(sFinal.rows),
    `${contextTag}: getRowModel().rows mismatch`,
  ).toEqual(snapshotRows(oFinal.rows))

  // 2. getRowModel().flatRows ids & rowsById consistency
  expect(
    sFinal.flatRows.map((r) => r.id),
    `${contextTag}: getRowModel().flatRows ids mismatch`,
  ).toEqual(oFinal.flatRows.map((r) => r.id))

  assertRowModelInternalConsistency(
    sFinal,
    `${contextTag} stateful.getRowModel`,
    strictRowsById,
  )
  assertRowModelInternalConsistency(
    oFinal,
    `${contextTag} oracle.getRowModel`,
    strictRowsById,
  )

  // 3. getSortedRowModel() rows / flatRows / rowsById consistency & oracle match
  const sSorted = stateful.getSortedRowModel()
  const oSorted = oracle.getSortedRowModel()

  expect(
    sSorted.rows.map((r) => ({
      id: r.id,
      depth: r.depth,
      parentId: r.parentId,
      subRows: r.subRows.map((c) => c.id),
    })),
    `${contextTag}: getSortedRowModel().rows mismatch`,
  ).toEqual(
    oSorted.rows.map((r) => ({
      id: r.id,
      depth: r.depth,
      parentId: r.parentId,
      subRows: r.subRows.map((c) => c.id),
    })),
  )

  expect(
    sSorted.flatRows.map((r) => r.id),
    `${contextTag}: getSortedRowModel().flatRows mismatch`,
  ).toEqual(oSorted.flatRows.map((r) => r.id))

  assertRowModelInternalConsistency(
    sSorted,
    `${contextTag} stateful.getSortedRowModel`,
    strictRowsById,
  )
  assertRowModelInternalConsistency(
    oSorted,
    `${contextTag} oracle.getSortedRowModel`,
    strictRowsById,
  )

  // 4. Faceted unique values & min/max values (column-level + global)
  for (const colId of ['category', 'amount']) {
    const sCol = stateful.getColumn(colId)
    const oCol = oracle.getColumn(colId)
    expect(Boolean(sCol), `${contextTag}: column presence mismatch for ${colId}`).toBe(
      Boolean(oCol),
    )
    if (sCol && oCol) {
      expect(
        canonicalizeFacetMap(sCol.getFacetedUniqueValues()),
        `${contextTag}: column(${colId}).getFacetedUniqueValues mismatch`,
      ).toEqual(canonicalizeFacetMap(oCol.getFacetedUniqueValues()))

      expect(
        canonicalizeValue(sCol.getFacetedMinMaxValues()),
        `${contextTag}: column(${colId}).getFacetedMinMaxValues mismatch`,
      ).toEqual(canonicalizeValue(oCol.getFacetedMinMaxValues()))
    }
  }

  expect(
    canonicalizeFacetMap(stateful.getGlobalFacetedUniqueValues()),
    `${contextTag}: getGlobalFacetedUniqueValues mismatch`,
  ).toEqual(canonicalizeFacetMap(oracle.getGlobalFacetedUniqueValues()))

  expect(
    canonicalizeValue(stateful.getGlobalFacetedMinMaxValues()),
    `${contextTag}: getGlobalFacetedMinMaxValues mismatch`,
  ).toEqual(canonicalizeValue(oracle.getGlobalFacetedMinMaxValues()))

  // 5. Row selection & row pinning exact match
  const sSelected = stateful.getSelectedRowModel()
  const oSelected = oracle.getSelectedRowModel()
  expect(
    sSelected.rows.map((r) => r.id),
    `${contextTag}: getSelectedRowModel().rows mismatch`,
  ).toEqual(oSelected.rows.map((r) => r.id))
  expect(
    sSelected.flatRows.map((r) => r.id),
    `${contextTag}: getSelectedRowModel().flatRows mismatch`,
  ).toEqual(oSelected.flatRows.map((r) => r.id))

  expect(
    stateful.getTopRows().map((r) => r.id),
    `${contextTag}: getTopRows mismatch`,
  ).toEqual(oracle.getTopRows().map((r) => r.id))
  expect(
    stateful.getCenterRows().map((r) => r.id),
    `${contextTag}: getCenterRows mismatch`,
  ).toEqual(oracle.getCenterRows().map((r) => r.id))
  expect(
    stateful.getBottomRows().map((r) => r.id),
    `${contextTag}: getBottomRows mismatch`,
  ).toEqual(oracle.getBottomRows().map((r) => r.id))

  // 6. Header groups exact match
  expect(
    stateful.getHeaderGroups().map((g) => g.headers.map((h) => h.column.id)),
    `${contextTag}: getHeaderGroups mismatch`,
  ).toEqual(
    oracle.getHeaderGroups().map((g) => g.headers.map((h) => h.column.id)),
  )
}

// ---------------------------------------------------------------------------
// Stateful Random Mutation Engine
// ---------------------------------------------------------------------------

type FuzzOp =
  | 'swapData'
  | 'updateColumns'
  | 'sorting'
  | 'columnFilters'
  | 'globalFilter'
  | 'grouping'
  | 'expanded'
  | 'pagination'
  | 'columnVisibility'
  | 'columnOrder'
  | 'columnPinning'
  | 'rowPinning'
  | 'keepPinnedRows'
  | 'rowSelection'
  | 'filterFromLeafRows'
  | 'paginateExpandedRows'

const ALL_OPS: ReadonlyArray<FuzzOp> = [
  'swapData',
  'updateColumns',
  'sorting',
  'columnFilters',
  'globalFilter',
  'grouping',
  'expanded',
  'pagination',
  'columnVisibility',
  'columnOrder',
  'columnPinning',
  'rowPinning',
  'keepPinnedRows',
  'rowSelection',
  'filterFromLeafRows',
  'paginateExpandedRows',
]

function runDifferentialFuzzSeed(args: {
  seed: number
  steps: number
  isTree: boolean
  allowedOps: ReadonlyArray<FuzzOp>
  strictRowsById?: boolean
  allowNonexistentGrouping?: boolean
}) {
  const {
    seed,
    steps,
    isTree,
    allowedOps,
    strictRowsById = true,
    allowNonexistentGrouping = true,
  } = args
  const rng = createRng(seed)

  const cfg: OracleConfig = {
    data: isTree
      ? generateTreeDataset(seed, 28)
      : generateFlatDataset(seed, 30),
    columns: makeColumnDefsVariant(0),
    isTree,
    filterFromLeafRows: false,
    paginateExpandedRows: true,
    keepPinnedRows: true,
  }

  const stateful = constructTable<FullFeatures, FuzzRow>({
    features: fullFeatures,
    data: cfg.data,
    columns: cfg.columns,
    getRowId: (row) => row.id,
    getSubRows: cfg.isTree ? (row) => row.subRows : undefined,
    filterFromLeafRows: cfg.filterFromLeafRows,
    paginateExpandedRows: cfg.paginateExpandedRows,
    keepPinnedRows: cfg.keepPinnedRows,
    autoResetPageIndex: false,
    autoResetExpanded: false,
    autoResetSorting: false,
    globalFilterFn: 'includesString',
    initialState: {
      pagination: { pageIndex: 0, pageSize: 10 },
    },
  })

  const opLog: Array<string> = []
  assertExactOracleEquivalence(
    stateful,
    cfg,
    `[seed=${seed} step=0 init]`,
    strictRowsById,
  )

  for (let step = 1; step <= steps; step++) {
    const op = pick(rng, allowedOps)
    const leafColIds = stateful.getAllLeafColumns().map((c) => c.id)
    const allRowIds = collectAllRowIds(cfg.data)

    switch (op) {
      case 'swapData': {
        const roll = rng()
        if (roll < 0.15) {
          cfg.data = []
        } else if (roll < 0.55) {
          const nextSeed = seed * 31 + step * 17
          cfg.data = isTree
            ? generateTreeDataset(nextSeed, randInt(rng, 10, 32))
            : generateFlatDataset(nextSeed, randInt(rng, 8, 35))
        } else {
          cfg.data = shuffle(rng, cfg.data)
        }
        stateful.setOptions((prev) => ({ ...prev, data: cfg.data }))
        opLog.push(`${step}:swapData(len=${cfg.data.length})`)
        break
      }

      case 'updateColumns': {
        const variant = pick(rng, [0, 1, 2] as const)
        cfg.columns = makeColumnDefsVariant(variant)
        stateful.setOptions((prev) => ({ ...prev, columns: cfg.columns }))
        opLog.push(`${step}:updateColumns(v${variant})`)
        break
      }

      case 'sorting': {
        const count = pick(rng, [0, 1, 2, 3] as const)
        const chosen = shuffle(rng, [...leafColIds, 'nonexistent_col']).slice(
          0,
          count,
        )
        const nextSorting: SortingState = chosen.map((id) => ({
          id,
          desc: rng() < 0.5,
        }))
        stateful.setSorting(nextSorting)
        opLog.push(
          `${step}:sorting(${nextSorting.map((s) => `${s.id}:${s.desc ? 'd' : 'a'}`).join(',')})`,
        )
        break
      }

      case 'columnFilters': {
        const nextFilters: ColumnFiltersState = []
        if (rng() < 0.5) {
          nextFilters.push({
            id: 'name',
            value: pick(rng, ['item', '2', '__proto__', 'a', '']),
          })
        }
        if (rng() < 0.5) {
          nextFilters.push({
            id: 'amount',
            value: pick(rng, [
              [0, 250],
              [-100, 100],
              [50, undefined],
              [undefined, 50],
            ]),
          })
        }
        if (rng() < 0.5) {
          nextFilters.push({
            id: 'category',
            value: shuffle(rng, ['eng', 'sales', 'ops', '__proto__', 'constructor']).slice(
              0,
              randInt(rng, 1, 3),
            ),
          })
        }
        if (rng() < 0.3 && leafColIds.includes('tags')) {
          nextFilters.push({
            id: 'tags',
            value: [pick(rng, TAG_POOL)],
          })
        }
        stateful.setColumnFilters(nextFilters)
        opLog.push(
          `${step}:columnFilters(${nextFilters.map((f) => f.id).join(',')})`,
        )
        break
      }

      case 'globalFilter': {
        const gf = pick(rng, [undefined, '', 'item', 'eng', '42', '__proto__', 'tier'])
        stateful.setGlobalFilter(gf)
        opLog.push(`${step}:globalFilter(${String(gf)})`)
        break
      }

      case 'grouping': {
        const groupingChoices: ReadonlyArray<GroupingState> =
          allowNonexistentGrouping
            ? [
                [],
                ['category'],
                ['category', 'subCategory'],
                ['subCategory', 'category'],
                ['nonexistent_col'],
              ]
            : [
                [],
                ['category'],
                ['category', 'subCategory'],
                ['subCategory', 'category'],
              ]
        const nextGrouping: GroupingState = pick(rng, groupingChoices)
        stateful.setGrouping(nextGrouping)
        opLog.push(`${step}:grouping(${nextGrouping.join('>')})`)
        break
      }

      case 'expanded': {
        const roll = rng()
        let nextExpanded: ExpandedState
        if (roll < 0.3) {
          nextExpanded = true
        } else if (roll < 0.6) {
          nextExpanded = {}
        } else {
          const map: Record<string, boolean> = Object.create(null) as Record<
            string,
            boolean
          >
          const candidates = stateful
            .getPreExpandedRowModel()
            .flatRows.map((r) => r.id)
          const subset = shuffle(rng, candidates).slice(0, randInt(rng, 1, 6))
          for (const id of subset) {
            map[id] = rng() < 0.8
          }
          nextExpanded = map
        }
        stateful.setExpanded(nextExpanded)
        opLog.push(
          `${step}:expanded(${nextExpanded === true ? 'true' : Object.keys(nextExpanded).length})`,
        )
        break
      }

      case 'pagination': {
        const nextPagination: PaginationState = {
          pageIndex: pick(rng, [0, 1, 2, 5]),
          pageSize: pick(rng, [5, 10, 20, 50]),
        }
        stateful.setPagination(nextPagination)
        opLog.push(
          `${step}:pagination(${nextPagination.pageIndex}x${nextPagination.pageSize})`,
        )
        break
      }

      case 'columnVisibility': {
        const vis: ColumnVisibilityState = Object.create(null) as ColumnVisibilityState
        for (const id of leafColIds) {
          if (rng() < 0.3) vis[id] = false
        }
        stateful.setColumnVisibility(vis)
        opLog.push(`${step}:columnVisibility(hidden=${Object.keys(vis).length})`)
        break
      }

      case 'columnOrder': {
        const nextOrder: ColumnOrderState =
          rng() < 0.35 ? [] : shuffle(rng, leafColIds)
        stateful.setColumnOrder(nextOrder)
        opLog.push(`${step}:columnOrder(${nextOrder.length})`)
        break
      }

      case 'columnPinning': {
        const shuffled = shuffle(rng, leafColIds)
        const nextPinning: ColumnPinningState =
          rng() < 0.3
            ? { start: [], end: [] }
            : {
                start: shuffled.slice(0, randInt(rng, 0, 2)),
                end: shuffled.slice(2, 2 + randInt(rng, 0, 2)),
              }
        stateful.setColumnPinning(nextPinning)
        opLog.push(
          `${step}:columnPinning(s=${nextPinning.start.length},e=${nextPinning.end.length})`,
        )
        break
      }

      case 'rowPinning': {
        const shuffledIds = shuffle(rng, allRowIds)
        const nextRowPinning: RowPinningState =
          rng() < 0.3
            ? { top: [], bottom: [] }
            : {
                top: shuffledIds.slice(0, randInt(rng, 0, 3)),
                bottom: shuffledIds.slice(3, 3 + randInt(rng, 0, 3)),
              }
        stateful.setRowPinning(nextRowPinning)
        opLog.push(
          `${step}:rowPinning(t=${nextRowPinning.top.length},b=${nextRowPinning.bottom.length})`,
        )
        break
      }

      case 'keepPinnedRows': {
        cfg.keepPinnedRows = !cfg.keepPinnedRows
        stateful.setOptions((prev) => ({
          ...prev,
          keepPinnedRows: cfg.keepPinnedRows,
        }))
        opLog.push(`${step}:keepPinnedRows(${cfg.keepPinnedRows})`)
        break
      }

      case 'rowSelection': {
        const roll = rng()
        if (roll < 0.25) {
          stateful.toggleAllRowsSelected(true)
          opLog.push(`${step}:rowSelection(toggleAll:true)`)
        } else if (roll < 0.45) {
          stateful.toggleAllRowsSelected(false)
          opLog.push(`${step}:rowSelection(toggleAll:false)`)
        } else if (roll < 0.65) {
          stateful.toggleAllPageRowsSelected()
          opLog.push(`${step}:rowSelection(toggleAllPage)`)
        } else {
          const sel: RowSelectionState = Object.create(null) as RowSelectionState
          for (const id of shuffle(rng, allRowIds).slice(0, randInt(rng, 0, 6))) {
            sel[id] = true
          }
          stateful.setRowSelection(sel)
          opLog.push(`${step}:rowSelection(set:${Object.keys(sel).length})`)
        }
        break
      }

      case 'filterFromLeafRows': {
        cfg.filterFromLeafRows = !cfg.filterFromLeafRows
        stateful.setOptions((prev) => ({
          ...prev,
          filterFromLeafRows: cfg.filterFromLeafRows,
        }))
        opLog.push(`${step}:filterFromLeafRows(${cfg.filterFromLeafRows})`)
        break
      }

      case 'paginateExpandedRows': {
        cfg.paginateExpandedRows = !cfg.paginateExpandedRows
        stateful.setOptions((prev) => ({
          ...prev,
          paginateExpandedRows: cfg.paginateExpandedRows,
        }))
        opLog.push(`${step}:paginateExpandedRows(${cfg.paginateExpandedRows})`)
        break
      }
    }

    const recentHistory = opLog.slice(-6).join(' -> ')
    assertExactOracleEquivalence(
      stateful,
      cfg,
      `[seed=${seed} isTree=${isTree} step=${step}/${steps} history=${recentHistory}]`,
      strictRowsById,
    )
  }
}

// ---------------------------------------------------------------------------
// Configurable CI-friendly seed/step counts
// ---------------------------------------------------------------------------

const envRecord = process.env as Record<string, string | undefined>
const SEED_COUNT = Number.parseInt(envRecord.FUZZ_SEEDS ?? '5', 10)
const STEP_COUNT = Number.parseInt(envRecord.FUZZ_STEPS ?? '45', 10)

const BASELINE_PASSING_OPS: ReadonlyArray<FuzzOp> = [
  'swapData',
  'sorting',
  'columnFilters',
  'globalFilter',
  'grouping',
  'expanded',
  'pagination',
  'columnVisibility',
  'columnOrder',
  'columnPinning',
  'rowSelection',
  'paginateExpandedRows',
]

// ---------------------------------------------------------------------------
// 1. Baseline-Passing Differential Fuzzers (Flat Tables & Irregular Trees)
//    Runs pure state ops + valid/empty grouping + paginateExpandedRows and
//    verifies exact oracle equivalence + rowsById presence/depth/parentId.
//    (Omits rowPinning under grouping+filtering+expanding, which triggers
//    baseline bugs #7 and #8 proven via it.fails below.)
// ---------------------------------------------------------------------------

describe('differential oracle fuzz: baseline-passing state pipeline vs fresh oracle', () => {
  const flatSeeds = Array.from({ length: SEED_COUNT }, (_, i) => 6001 + i)
  const treeSeeds = Array.from({ length: SEED_COUNT }, (_, i) => 7001 + i)

  it.each(flatSeeds)(
    'flat table state pipeline matches fresh oracle across all steps (seed=%i)',
    (seed) => {
      runDifferentialFuzzSeed({
        seed,
        steps: STEP_COUNT,
        isTree: false,
        allowedOps: BASELINE_PASSING_OPS,
        strictRowsById: false,
        allowNonexistentGrouping: false,
      })
    },
  )

  it.each(treeSeeds)(
    'irregular subRows tree state pipeline matches fresh oracle across all steps (seed=%i)',
    (seed) => {
      runDifferentialFuzzSeed({
        seed,
        steps: STEP_COUNT,
        isTree: true,
        allowedOps: BASELINE_PASSING_OPS,
        strictRowsById: false,
        allowNonexistentGrouping: false,
      })
    },
  )

  it('flat table rowPinning + pagination + sorting + selection matches fresh oracle (seed=8001)', () => {
    runDifferentialFuzzSeed({
      seed: 8001,
      steps: 45,
      isTree: false,
      allowedOps: [
        'swapData',
        'sorting',
        'columnFilters',
        'pagination',
        'columnVisibility',
        'columnOrder',
        'columnPinning',
        'rowPinning',
        'rowSelection',
      ],
      strictRowsById: true,
      allowNonexistentGrouping: false,
    })
  })
})

// ---------------------------------------------------------------------------
// 2. Full-Spectrum & Strict rowsById Differential Fuzzers
//    Seeds fixed by PR-1 now run as `it()`; remaining baseline bugs stay
//    `it.fails()` without weakening assertions or using `.skip`, and will
//    flip to `it()` as PR-6 / PR-7 land.
// ---------------------------------------------------------------------------

describe('differential oracle fuzz: full-spectrum & strict rowsById', () => {
  const flatPassingSeeds = [1003, 1005] as const
  const flatRemainingBugSeeds = [1001, 1002, 1004] as const
  const treePassingSeeds = [2003, 2005] as const
  const treeRemainingBugSeeds = [2001, 2002, 2004] as const

  // Fixed in PR-1 (rowsById desync, stale _valuesCache, filterFromLeafRows, nonexistent-col grouping, global facet columns dep)
  it.each(flatPassingSeeds)(
    'flat table full-spectrum fuzz with strict rowsById matches fresh oracle (seed=%i)',
    (seed) => {
      runDifferentialFuzzSeed({
        seed,
        steps: 45,
        isTree: false,
        allowedOps: ALL_OPS,
        strictRowsById: true,
        allowNonexistentGrouping: true,
      })
    },
  )

  // Remaining baseline bugs (PR-6 / PR-7: keepPinnedRows / rowPinning / expanded deps): flip to it.each() once fixed.
  it.fails.each(flatRemainingBugSeeds)(
    'flat table full-spectrum fuzz with strict rowsById matches fresh oracle (seed=%i)',
    (seed) => {
      runDifferentialFuzzSeed({
        seed,
        steps: 45,
        isTree: false,
        allowedOps: ALL_OPS,
        strictRowsById: true,
        allowNonexistentGrouping: true,
      })
    },
  )

  // Fixed in PR-1 (rowsById desync, stale _valuesCache, filterFromLeafRows, nonexistent-col grouping, global facet columns dep)
  it.each(treePassingSeeds)(
    'irregular subRows tree full-spectrum fuzz with strict rowsById matches fresh oracle (seed=%i)',
    (seed) => {
      runDifferentialFuzzSeed({
        seed,
        steps: 45,
        isTree: true,
        allowedOps: ALL_OPS,
        strictRowsById: true,
        allowNonexistentGrouping: true,
      })
    },
  )

  // Remaining baseline bugs (PR-6 / PR-7: keepPinnedRows / rowPinning / expanded deps): flip to it.each() once fixed.
  it.fails.each(treeRemainingBugSeeds)(
    'irregular subRows tree full-spectrum fuzz with strict rowsById matches fresh oracle (seed=%i)',
    (seed) => {
      runDifferentialFuzzSeed({
        seed,
        steps: 45,
        isTree: true,
        allowedOps: ALL_OPS,
        strictRowsById: true,
        allowNonexistentGrouping: true,
      })
    },
  )

  const PURE_STATE_OPS: ReadonlyArray<FuzzOp> = [
    'swapData',
    'sorting',
    'columnFilters',
    'globalFilter',
    'grouping',
    'expanded',
    'pagination',
    'columnVisibility',
    'columnOrder',
    'columnPinning',
    'rowPinning',
    'rowSelection',
  ]

  // Fixed in PR-1 (nonexistent-column grouping reset + strict rowsById + unmutated core rows)
  it(
    'flat table pure state transitions with nonexistent-col grouping & strict rowsById (seed=3001)',
    () => {
      runDifferentialFuzzSeed({
        seed: 3001,
        steps: 50,
        isTree: false,
        allowedOps: PURE_STATE_OPS,
        strictRowsById: true,
        allowNonexistentGrouping: true,
      })
    },
  )

  // Remaining baseline bug (PR-6: rowPinning + expanded on tree rows): flip to it() once PR-6 lands.
  it.fails(
    'irregular subRows tree pure state transitions with strict rowsById (seed=3002)',
    () => {
      runDifferentialFuzzSeed({
        seed: 3002,
        steps: 50,
        isTree: true,
        allowedOps: PURE_STATE_OPS,
        strictRowsById: true,
        allowNonexistentGrouping: true,
      })
    },
  )

  const STATE_OPS_WITH_ROW_PINNING: ReadonlyArray<FuzzOp> = [
    'swapData',
    'sorting',
    'columnFilters',
    'globalFilter',
    'grouping',
    'expanded',
    'pagination',
    'columnVisibility',
    'columnOrder',
    'columnPinning',
    'rowPinning',
    'rowSelection',
    'paginateExpandedRows',
  ]

  // Fixed in PR-1 (Red-Team #4: createGroupedRowModel no longer mutates coreRow.parentId in-place)
  it(
    'flat table pure state transitions with rowPinning + grouping + filtering (seed=6001)',
    () => {
      runDifferentialFuzzSeed({
        seed: 6001,
        steps: 45,
        isTree: false,
        allowedOps: STATE_OPS_WITH_ROW_PINNING,
        strictRowsById: false,
        allowNonexistentGrouping: false,
      })
    },
  )

  // Baseline bug #8 (PR-6): getTopRows/getBottomRows memoDeps missing expanded when keepPinnedRows is true.
  it.fails(
    'tree pure state transitions with rowPinning + expanded + filtering (seed=7001)',
    () => {
      runDifferentialFuzzSeed({
        seed: 7001,
        steps: 45,
        isTree: true,
        allowedOps: STATE_OPS_WITH_ROW_PINNING,
        strictRowsById: false,
        allowNonexistentGrouping: false,
      })
    },
  )
})

// ---------------------------------------------------------------------------
// 3. Minimal Focused Invariant Probes (isolating each individual cache boundary)
//    5 probes fixed by PR-1 now run as `it()`; the remaining 3 rowPinning
//    probes stay `it.fails()` until PR-6 lands.
// ---------------------------------------------------------------------------

describe('minimal cache-coherence & row-model consistency probes', () => {
  // Fixed in PR-1 (createSortedRowModel rowsById desync on cloned parent rows)
  it(
    'getSortedRowModel().rowsById stays consistent with cloned parent rows when subRows reorder',
    () => {
    const data: Array<FuzzRow> = [
      {
        id: 'parent-1',
        name: 'Parent',
        category: 'eng',
        subCategory: 'tier1',
        amount: 100,
        score: 10,
        createdAt: new Date(Date.UTC(2024, 0, 1)),
        tags: ['alpha'],
        subRows: [
          {
            id: 'child-b',
            name: 'B',
            category: 'eng',
            subCategory: 'tier1',
            amount: 10,
            score: 1,
            createdAt: new Date(Date.UTC(2024, 0, 2)),
            tags: [],
          },
          {
            id: 'child-a',
            name: 'A',
            category: 'eng',
            subCategory: 'tier1',
            amount: 50,
            score: 2,
            createdAt: new Date(Date.UTC(2024, 0, 3)),
            tags: [],
          },
        ],
      },
    ]

    const table = constructTable<FullFeatures, FuzzRow>({
      features: fullFeatures,
      data,
      columns: makeColumnDefsVariant(0),
      getRowId: (r) => r.id,
      getSubRows: (r) => r.subRows,
      initialState: {
        sorting: [{ id: 'amount', desc: true }],
      },
    })

    const sorted = table.getSortedRowModel()
    const parentInRows = sorted.rows[0]!
    expect(parentInRows.subRows.map((r) => r.id)).toEqual(['child-a', 'child-b'])
    // rowsById['parent-1'] must point to the sorted cloned parent, NOT stale unsorted preSorted row
    expect(sorted.rowsById['parent-1']).toBe(parentInRows)
    expect(sorted.rowsById['parent-1']?.subRows.map((r) => r.id)).toEqual([
      'child-a',
      'child-b',
    ])
  })

  // Fixed in PR-1 (row._valuesCache stale read on columns accessorFn update)
  it(
    'updating columns accessorFn via setOptions invalidates row._valuesCache and derived models',
    () => {
    const data = generateFlatDataset(4001, 6)
    const table = constructTable<FullFeatures, FuzzRow>({
      features: fullFeatures,
      data,
      columns: makeColumnDefsVariant(0),
      getRowId: (r) => r.id,
    })

    // Populate row._valuesCache under variant 0
    const beforeAmounts = table
      .getRowModel()
      .rows.map((r) => r.getValue('amount'))
    expect(beforeAmounts.length).toBe(6)

    // Switch to variant 1 (amount accessor now doubles numeric values)
    const nextCols = makeColumnDefsVariant(1)
    table.setOptions((prev) => ({ ...prev, columns: nextCols }))

    const oracle = buildOracleTable(
      {
        data,
        columns: nextCols,
        isTree: false,
        filterFromLeafRows: false,
        paginateExpandedRows: true,
        keepPinnedRows: true,
      },
      table.store.state,
    )

    expect(
      table.getRowModel().rows.map((r) => canonicalizeValue(r.getValue('amount'))),
    ).toEqual(
      oracle.getRowModel().rows.map((r) => canonicalizeValue(r.getValue('amount'))),
    )
  })

  // Fixed in PR-1 (createFilteredRowModel missing filterFromLeafRows dep)
  it(
    'toggling filterFromLeafRows via setOptions recomputes getFilteredRowModel()',
    () => {
    const data: Array<FuzzRow> = [
      {
        id: 'p1',
        name: 'parent-miss',
        category: 'ops',
        subCategory: 'tier1',
        amount: 10,
        score: 1,
        createdAt: null,
        tags: [],
        subRows: [
          {
            id: 'c1',
            name: 'leaf-hit',
            category: 'eng',
            subCategory: 'tier1',
            amount: 500,
            score: 99,
            createdAt: null,
            tags: [],
          },
        ],
      },
    ]

    const table = constructTable<FullFeatures, FuzzRow>({
      features: fullFeatures,
      data,
      columns: makeColumnDefsVariant(0),
      getRowId: (r) => r.id,
      getSubRows: (r) => r.subRows,
      filterFromLeafRows: false,
      initialState: {
        columnFilters: [{ id: 'name', value: 'leaf-hit' }],
      },
    })

    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([])

    table.setOptions((prev) => ({ ...prev, filterFromLeafRows: true }))

    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual(['p1'])
    expect(
      table.getFilteredRowModel().rows[0]?.subRows.map((r) => r.id),
    ).toEqual(['c1'])
  })

  // Baseline bug: flip to it() in PR-6 (rowPinningFeature getTopRows/getBottomRows missing keepPinnedRows dep)
  it.fails(
    'toggling keepPinnedRows via setOptions recomputes getTopRows() and getBottomRows()',
    () => {
    const data = generateFlatDataset(4002, 12)
    const table = constructTable<FullFeatures, FuzzRow>({
      features: fullFeatures,
      data,
      columns: makeColumnDefsVariant(0),
      getRowId: (r) => r.id,
      keepPinnedRows: true,
      initialState: {
        pagination: { pageIndex: 0, pageSize: 3 },
        rowPinning: { top: [data[10]!.id], bottom: [data[11]!.id] },
      },
    })

    expect(table.getTopRows().map((r) => r.id)).toEqual([data[10]!.id])
    expect(table.getBottomRows().map((r) => r.id)).toEqual([data[11]!.id])

    table.setOptions((prev) => ({ ...prev, keepPinnedRows: false }))

    expect(table.getTopRows().map((r) => r.id)).toEqual([])
    expect(table.getBottomRows().map((r) => r.id)).toEqual([])
  })

  // Fixed in PR-1 (createGroupedRowModel now resets parentId when grouping has only nonexistent columns)
  it(
    'switching grouping to a non-existent column resets prior grouped row depths and parentIds',
    () => {
    const data = generateFlatDataset(4003, 6)
    const table = constructTable<FullFeatures, FuzzRow>({
      features: fullFeatures,
      data,
      columns: makeColumnDefsVariant(0),
      getRowId: (r) => r.id,
      initialState: {
        grouping: ['category'],
      },
    })

    // Group once so leaf rows get depth=1 and parentId='category:...'
    table.getGroupedRowModel()

    // Switch grouping to a non-existent column id
    table.setGrouping(['nonexistent_col'])

    const oracle = buildOracleTable(
      {
        data,
        columns: makeColumnDefsVariant(0),
        isTree: false,
        filterFromLeafRows: false,
        paginateExpandedRows: true,
        keepPinnedRows: true,
      },
      table.store.state,
    )

    expect(
      table.getGroupedRowModel().rows.map((r) => ({
        id: r.id,
        depth: r.depth,
        parentId: r.parentId,
      })),
    ).toEqual(
      oracle.getGroupedRowModel().rows.map((r) => ({
        id: r.id,
        depth: r.depth,
        parentId: r.parentId,
      })),
    )
  })

  // Fixed in PR-1 (createFacetedUniqueValues/MinMaxValues now track columns dep for global context)
  it(
    'updating columns via setOptions recomputes getGlobalFacetedUniqueValues() and getGlobalFacetedMinMaxValues()',
    () => {
    const data = generateFlatDataset(4004, 8)
    const table = constructTable<FullFeatures, FuzzRow>({
      features: fullFeatures,
      data,
      columns: makeColumnDefsVariant(0),
      getRowId: (r) => r.id,
    })

    // Warm global faceted values under variant 0 (7 columns)
    table.getGlobalFacetedUniqueValues()
    table.getGlobalFacetedMinMaxValues()

    // Switch to variant 2 (removes subCategory/score/tags, adds computed)
    const nextCols = makeColumnDefsVariant(2)
    table.setOptions((prev) => ({ ...prev, columns: nextCols }))

    const oracle = buildOracleTable(
      {
        data,
        columns: nextCols,
        isTree: false,
        filterFromLeafRows: false,
        paginateExpandedRows: true,
        keepPinnedRows: true,
      },
      table.store.state,
    )

    expect(
      canonicalizeFacetMap(table.getGlobalFacetedUniqueValues()),
    ).toEqual(canonicalizeFacetMap(oracle.getGlobalFacetedUniqueValues()))
    expect(
      canonicalizeValue(table.getGlobalFacetedMinMaxValues()),
    ).toEqual(canonicalizeValue(oracle.getGlobalFacetedMinMaxValues()))
  })

  // Fixed in PR-1 (Red-Team #4: createGroupedRowModel no longer mutates coreRow.parentId in-place)
  it(
    'getTopRows() does not throw when a previously grouped pinned row is filtered out under keepPinnedRows: true',
    () => {
      const data: Array<FuzzRow> = [
        {
          id: 'row-eng',
          name: 'Alice',
          category: 'eng',
          subCategory: 'tier1',
          amount: 100,
          score: 10,
          createdAt: null,
          tags: [],
        },
        {
          id: 'row-sales',
          name: 'Bob',
          category: 'sales',
          subCategory: 'tier1',
          amount: 200,
          score: 20,
          createdAt: null,
          tags: [],
        },
      ]

      const table = constructTable<FullFeatures, FuzzRow>({
        features: fullFeatures,
        data,
        columns: makeColumnDefsVariant(0),
        getRowId: (r) => r.id,
        keepPinnedRows: true,
        initialState: {
          grouping: ['category'],
          rowPinning: { top: ['row-eng'], bottom: [] },
        },
      })

      // Grouping mutates coreRow('row-eng').parentId = 'category:eng'
      table.getGroupedRowModel()
      // Filter removes 'row-eng' and its group 'category:eng'
      table.setColumnFilters([{ id: 'category', value: ['sales'] }])
      // Falling back to coreRowModel hits stale parentId 'category:eng' and throws in table_getRow
      expect(() => table.getTopRows()).not.toThrow()
    },
  )

  // Baseline bug #8: flip to it() in PR-6 (rowPinningFeature getTopRows/getBottomRows missing expanded dep when keepPinnedRows: true)
  it.fails(
    'toggling expanded state recomputes getTopRows() for a pinned child row when keepPinnedRows: true',
    () => {
      const data: Array<FuzzRow> = [
        {
          id: 'parent-1',
          name: 'Parent',
          category: 'eng',
          subCategory: 'tier1',
          amount: 10,
          score: 1,
          createdAt: null,
          tags: [],
          subRows: [
            {
              id: 'child-1',
              name: 'Child',
              category: 'eng',
              subCategory: 'tier1',
              amount: 20,
              score: 2,
              createdAt: null,
              tags: [],
            },
          ],
        },
      ]

      const table = constructTable<FullFeatures, FuzzRow>({
        features: fullFeatures,
        data,
        columns: makeColumnDefsVariant(0),
        getRowId: (r) => r.id,
        getSubRows: (r) => r.subRows,
        keepPinnedRows: true,
        initialState: {
          // Filter hides all rows so getRowModel().rows stays [] (same ref)
          columnFilters: [{ id: 'category', value: ['sales'] }],
          rowPinning: { top: ['child-1'], bottom: [] },
          expanded: {},
        },
      })

      expect(table.getTopRows().map((r) => r.id)).toEqual([])

      // Expanding parent makes keepPinnedRows child eligible in getTopRows()
      table.setExpanded(true)
      expect(table.getTopRows().map((r) => r.id)).toEqual(['child-1'])
    },
  )
})

// ---------------------------------------------------------------------------
// 4. Memo Over-Invalidation / Cache Stability Invariants
// ---------------------------------------------------------------------------

describe('memo over-invalidation & cache stability invariants', () => {
  function createWarmTable() {
    const data = generateFlatDataset(5001, 40)
    const table = constructTable<FullFeatures, FuzzRow>({
      features: fullFeatures,
      data,
      columns: makeColumnDefsVariant(0),
      getRowId: (r) => r.id,
      autoResetPageIndex: false,
      autoResetExpanded: false,
      autoResetSorting: false,
      globalFilterFn: 'includesString',
      initialState: {
        columnFilters: [{ id: 'category', value: ['eng', 'sales', 'ops'] }],
        grouping: ['category'],
        sorting: [{ id: 'amount', desc: true }],
        expanded: true,
        pagination: { pageIndex: 0, pageSize: 10 },
      },
    })

    const refs = {
      core: table.getCoreRowModel(),
      filtered: table.getFilteredRowModel(),
      grouped: table.getGroupedRowModel(),
      sorted: table.getSortedRowModel(),
      expanded: table.getExpandedRowModel(),
      paginated: table.getPaginatedRowModel(),
      headers: table.getHeaderGroups(),
    }

    return { table, refs }
  }

  it('changing pagination does NOT recompute core, filtered, grouped, sorted, or expanded row models', () => {
    const { table, refs } = createWarmTable()
    table.setPagination({ pageIndex: 1, pageSize: 5 })

    expect(table.getCoreRowModel()).toBe(refs.core)
    expect(table.getFilteredRowModel()).toBe(refs.filtered)
    expect(table.getGroupedRowModel()).toBe(refs.grouped)
    expect(table.getSortedRowModel()).toBe(refs.sorted)
    expect(table.getExpandedRowModel()).toBe(refs.expanded)
    expect(table.getPaginatedRowModel()).not.toBe(refs.paginated)
  })

  it('changing rowSelection does NOT recompute any row model stage or headerGroups', () => {
    const { table, refs } = createWarmTable()
    table.toggleAllRowsSelected(true)

    expect(table.getCoreRowModel()).toBe(refs.core)
    expect(table.getFilteredRowModel()).toBe(refs.filtered)
    expect(table.getGroupedRowModel()).toBe(refs.grouped)
    expect(table.getSortedRowModel()).toBe(refs.sorted)
    expect(table.getExpandedRowModel()).toBe(refs.expanded)
    expect(table.getPaginatedRowModel()).toBe(refs.paginated)
    expect(table.getHeaderGroups()).toBe(refs.headers)
  })

  it('changing columnVisibility or columnPinning does NOT recompute any row model stage', () => {
    const { table, refs } = createWarmTable()

    table.setColumnVisibility({ score: false, tags: false })
    expect(table.getCoreRowModel()).toBe(refs.core)
    expect(table.getFilteredRowModel()).toBe(refs.filtered)
    expect(table.getGroupedRowModel()).toBe(refs.grouped)
    expect(table.getSortedRowModel()).toBe(refs.sorted)
    expect(table.getExpandedRowModel()).toBe(refs.expanded)
    expect(table.getPaginatedRowModel()).toBe(refs.paginated)

    table.setColumnPinning({ start: ['name'], end: ['amount'] })
    expect(table.getCoreRowModel()).toBe(refs.core)
    expect(table.getFilteredRowModel()).toBe(refs.filtered)
    expect(table.getGroupedRowModel()).toBe(refs.grouped)
    expect(table.getSortedRowModel()).toBe(refs.sorted)
    expect(table.getExpandedRowModel()).toBe(refs.expanded)
    expect(table.getPaginatedRowModel()).toBe(refs.paginated)
  })

  it('changing rowPinning does NOT recompute row models or headerGroups', () => {
    const { table, refs } = createWarmTable()
    table.setRowPinning({ top: ['__proto__'], bottom: ['constructor'] })

    expect(table.getCoreRowModel()).toBe(refs.core)
    expect(table.getFilteredRowModel()).toBe(refs.filtered)
    expect(table.getGroupedRowModel()).toBe(refs.grouped)
    expect(table.getSortedRowModel()).toBe(refs.sorted)
    expect(table.getExpandedRowModel()).toBe(refs.expanded)
    expect(table.getPaginatedRowModel()).toBe(refs.paginated)
    expect(table.getHeaderGroups()).toBe(refs.headers)
  })

  it('changing sorting does NOT recompute core, filtered, or grouped row models', () => {
    const { table, refs } = createWarmTable()
    table.setSorting([{ id: 'amount', desc: false }])

    expect(table.getCoreRowModel()).toBe(refs.core)
    expect(table.getFilteredRowModel()).toBe(refs.filtered)
    expect(table.getGroupedRowModel()).toBe(refs.grouped)
    expect(table.getSortedRowModel()).not.toBe(refs.sorted)
  })

  it('structurally equal no-op state updates preserve referential stability via setStateSlice', () => {
    const { table, refs } = createWarmTable()

    table.setSorting([{ id: 'amount', desc: true }])
    table.setColumnFilters([{ id: 'category', value: ['eng', 'sales', 'ops'] }])
    table.setGrouping(['category'])
    table.setPagination({ pageIndex: 0, pageSize: 10 })

    expect(table.getCoreRowModel()).toBe(refs.core)
    expect(table.getFilteredRowModel()).toBe(refs.filtered)
    expect(table.getGroupedRowModel()).toBe(refs.grouped)
    expect(table.getSortedRowModel()).toBe(refs.sorted)
    expect(table.getExpandedRowModel()).toBe(refs.expanded)
    expect(table.getPaginatedRowModel()).toBe(refs.paginated)
  })
})

// ---------------------------------------------------------------------------
// 5. Extreme Data Boundaries & Runtime Resilience
// ---------------------------------------------------------------------------

describe('extreme data boundaries & runtime resilience', () => {
  it('handles completely empty dataset across the entire feature pipeline', () => {
    const table = constructTable<FullFeatures, FuzzRow>({
      features: fullFeatures,
      data: [],
      columns: makeColumnDefsVariant(0),
      getRowId: (r) => r.id,
      globalFilterFn: 'includesString',
      initialState: {
        columnFilters: [{ id: 'name', value: 'x' }],
        globalFilter: 'y',
        grouping: ['category', 'subCategory'],
        sorting: [{ id: 'amount', desc: true }],
        expanded: true,
        pagination: { pageIndex: 0, pageSize: 10 },
      },
    })

    expect(table.getRowModel().rows).toEqual([])
    expect(table.getRowModel().flatRows).toEqual([])
    expect(table.getSelectedRowModel().rows).toEqual([])
    expect(table.getTopRows()).toEqual([])
    expect(table.getCenterRows()).toEqual([])
    expect(table.getBottomRows()).toEqual([])
    expect(table.getColumn('category')?.getFacetedUniqueValues().size).toBe(0)
    expect(table.getColumn('amount')?.getFacetedMinMaxValues()).toBeUndefined()
    expect(table.getGlobalFacetedMinMaxValues()).toBeUndefined()
  })

  it('handles prototype-polluting row IDs and group keys safely without prototype leaks', () => {
    const rows: Array<FuzzRow> = PROTO_KEYS.map((key, idx) => ({
      id: key,
      name: key,
      category: key,
      subCategory: PROTO_KEYS[(idx + 1) % PROTO_KEYS.length]!,
      amount: idx * 10,
      score: idx,
      createdAt: new Date(Date.UTC(2024, 0, idx + 1)),
      tags: [key],
    }))

    const protoSelection: RowSelectionState = Object.create(
      null,
    ) as RowSelectionState
    protoSelection['__proto__'] = true
    protoSelection['constructor'] = true

    const table = constructTable<FullFeatures, FuzzRow>({
      features: fullFeatures,
      data: rows,
      columns: makeColumnDefsVariant(0),
      getRowId: (r) => r.id,
      initialState: {
        grouping: ['category'],
        expanded: true,
        rowSelection: protoSelection,
        rowPinning: { top: ['__proto__'], bottom: ['toString'] },
      },
    })

    const grouped = table.getGroupedRowModel()
    expect(grouped.rows.length).toBe(PROTO_KEYS.length)
    expect(Object.getPrototypeOf(grouped.rowsById)).toBeNull()
    expect(table.getSelectedRowModel().rows.map((r) => r.id)).toEqual([
      '__proto__',
      'constructor',
    ])
    expect(table.getTopRows().map((r) => r.id)).toEqual(['__proto__'])
    expect(table.getBottomRows().map((r) => r.id)).toEqual(['toString'])

    const uniqueCategories = table.getColumn('category')!.getFacetedUniqueValues()
    for (const key of PROTO_KEYS) {
      expect(uniqueCategories.get(key)).toBe(1)
    }
  })

  it('handles NaN, -0, Infinity, -Infinity, null, undefined, and BigInt safely across sorting/filtering/faceting/grouping', () => {
    const boundaryRows: Array<FuzzRow> = [
      {
        id: 'b-null',
        name: null,
        category: 'edge',
        subCategory: 'a',
        amount: null,
        score: null,
        createdAt: null,
        tags: null,
      },
      {
        id: 'b-undef',
        name: undefined,
        category: 'edge',
        subCategory: 'a',
        amount: undefined,
        score: undefined,
        createdAt: undefined,
        tags: undefined,
      },
      {
        id: 'b-nan',
        name: NaN,
        category: 'edge',
        subCategory: 'a',
        amount: NaN,
        score: NaN,
        createdAt: new Date(NaN),
        tags: [],
      },
      {
        id: 'b-neg0',
        name: -0,
        category: 'edge',
        subCategory: 'a',
        amount: -0,
        score: -0,
        createdAt: new Date(0),
        tags: ['alpha'],
      },
      {
        id: 'b-inf',
        name: Infinity,
        category: 'edge',
        subCategory: 'b',
        amount: Infinity,
        score: Infinity,
        createdAt: new Date(Date.UTC(2025, 0, 1)),
        tags: ['alpha'],
      },
      {
        id: 'b-neginf',
        name: -Infinity,
        category: 'edge',
        subCategory: 'b',
        amount: -Infinity,
        score: -Infinity,
        createdAt: new Date(Date.UTC(2020, 0, 1)),
        tags: ['beta'],
      },
      {
        id: 'b-bigint',
        name: 9007199254740993n as unknown,
        category: 'bigint',
        subCategory: 'b',
        amount: 1000n as unknown,
        score: 50,
        createdAt: new Date(Date.UTC(2023, 5, 1)),
        tags: ['gamma'],
      },
    ]

    const table = constructTable<FullFeatures, FuzzRow>({
      features: fullFeatures,
      data: boundaryRows,
      columns: makeColumnDefsVariant(0),
      getRowId: (r) => r.id,
      initialState: {
        sorting: [
          { id: 'name', desc: false },
          { id: 'amount', desc: false },
        ],
      },
    })

    // Sorting must not throw and must retain all 7 rows
    expect(table.getSortedRowModel().rows.length).toBe(7)

    // inNumberRange rejects non-numbers (null, undefined, NaN, BigInt) cleanly
    table.setColumnFilters([{ id: 'amount', value: [-10, 10] }])
    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual(['b-neg0'])

    // includesString works on BigInt & handles null/undefined cleanly
    table.setColumnFilters([{ id: 'name', value: '9007199254740993' }])
    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
      'b-bigint',
    ])

    // Grouping + sum aggregation handles BigInt without crashing (typeof 1000n !== 'number')
    table.setColumnFilters([])
    table.setGrouping(['category'])
    const grouped = table.getGroupedRowModel()
    expect(grouped.rows.length).toBe(2)
    for (const grp of grouped.rows) {
      expect(() => grp.getValue('amount')).not.toThrow()
      expect(() => grp.getValue('tags')).not.toThrow()
    }

    // Faceted min/max handles NaN/Infinity/BigInt cleanly
    const minMax = table.getColumn('amount')?.getFacetedMinMaxValues()
    expect(minMax).toEqual([-Infinity, Infinity])
  })

  it('handles massive dynamic column switching and cross-page multi-selection accurately', () => {
    interface DynamicRow {
      id: string
      [key: string]: string | number
    }

    const rows: Array<DynamicRow> = Array.from({ length: 65 }, (_, i) => {
      const obj: DynamicRow = { id: `dyn-${i}` }
      for (let c = 0; c < 40; c++) {
        obj[`col_${c}`] = c % 2 === 0 ? i * 10 + c : `val-${i}-${c}`
      }
      return obj
    })

    const makeCols = (
      start: number,
      end: number,
    ): Array<ColumnDef<FullFeatures, DynamicRow, unknown>> =>
      Array.from({ length: end - start }, (_, idx) => {
        const colIdx = start + idx
        return {
          id: `col_${colIdx}`,
          accessorKey: `col_${colIdx}`,
          header: `Col ${colIdx}`,
        }
      })

    const table = constructTable<FullFeatures, DynamicRow>({
      features: fullFeatures,
      data: rows,
      columns: makeCols(0, 40),
      getRowId: (r) => r.id,
      autoResetPageIndex: false,
      initialState: {
        pagination: { pageIndex: 0, pageSize: 20 },
      },
    })

    expect(table.getVisibleLeafColumns().length).toBe(40)
    expect(table.getRowModel().rows[0]?.getVisibleCells().length).toBe(40)

    // Cross-page multi-selection: select page 0 (rows 0..19), navigate to page 2 (rows 40..59), select page 2
    table.toggleAllPageRowsSelected(true)
    expect(table.getSelectedRowModel().flatRows.length).toBe(20)
    expect(table.getIsAllPageRowsSelected()).toBe(true)

    table.setPageIndex(2)
    expect(table.getIsAllPageRowsSelected()).toBe(false)
    table.toggleAllPageRowsSelected(true)
    expect(table.getSelectedRowModel().flatRows.length).toBe(40)
    expect(table.getIsAllPageRowsSelected()).toBe(true)

    // Swap columns dynamically from 40 -> 15 different cols -> 30 cols
    table.setOptions((prev) => ({ ...prev, columns: makeCols(10, 25) }))
    expect(table.getVisibleLeafColumns().length).toBe(15)
    expect(table.getRowModel().rows[0]?.getVisibleCells().length).toBe(15)
    expect(table.getSelectedRowModel().flatRows.length).toBe(40)

    table.setOptions((prev) => ({ ...prev, columns: makeCols(0, 30) }))
    expect(table.getVisibleLeafColumns().length).toBe(30)
    expect(table.getRowModel().rows[0]?.getVisibleCells().length).toBe(30)
  })
})

// ---------------------------------------------------------------------------
// 6. Strict TypeScript Type-Level Regressions (expectTypeOf)
// ---------------------------------------------------------------------------

describe('strict TypeScript type-level regressions', () => {
  interface TypedRecord {
    id: string
    label: string
    count: number
    nested: { active: boolean }
  }

  it('preserves exact inferred types for columnHelper, constructTable, row models, and state slices', () => {
    const helper = createColumnHelper<FullFeatures, TypedRecord>()
    const labelCol = helper.accessor('label', { header: 'Label' })
    const countCol = helper.accessor('count', {
      header: 'Count',
      aggregationFn: 'sum',
    })
    const activeCol = helper.accessor((row) => row.nested.active, {
      id: 'active',
      header: 'Active',
    })

    const columns = helper.columns([labelCol, countCol, activeCol])

    const table = constructTable({
      features: fullFeatures,
      data: [
        { id: '1', label: 'A', count: 10, nested: { active: true } },
      ] satisfies Array<TypedRecord>,
      columns,
    })

    expectTypeOf(table.getRowModel().rows).toEqualTypeOf<
      Array<Row<FullFeatures, TypedRecord>>
    >()
    expectTypeOf(table.getCoreRowModel().rows[0]!.original).toEqualTypeOf<TypedRecord>()
    expectTypeOf(table.store.state.sorting).toEqualTypeOf<SortingState>()
    expectTypeOf(table.store.state.columnFilters).toEqualTypeOf<ColumnFiltersState>()
    expectTypeOf(table.store.state.grouping).toEqualTypeOf<GroupingState>()
    expectTypeOf(table.store.state.expanded).toEqualTypeOf<ExpandedState>()
    expectTypeOf(table.store.state.pagination).toEqualTypeOf<PaginationState>()
    expectTypeOf(table.store.state.columnVisibility).toEqualTypeOf<ColumnVisibilityState>()
    expectTypeOf(table.store.state.columnOrder).toEqualTypeOf<ColumnOrderState>()
    expectTypeOf(table.store.state.columnPinning).toEqualTypeOf<ColumnPinningState>()
    expectTypeOf(table.store.state.rowPinning).toEqualTypeOf<RowPinningState>()
    expectTypeOf(table.store.state.rowSelection).toEqualTypeOf<RowSelectionState>()

    // Runtime smoke check so test executes cleanly
    expect(table.getRowModel().rows.length).toBe(1)
  })
})

// ---------------------------------------------------------------------------
// 7. PR-1 Core Utility & Grouped-Row Correctness Regressions
// ---------------------------------------------------------------------------

describe('PR-1 core utility & grouped-row correctness regressions', () => {
  it('memo() treats NaN deps as equal via Object.is and distinguishes -0 from +0', () => {
    let depValue = Number.NaN
    let runs = 0

    const fn = memo({
      memoDeps: (): [number, string] => [depValue, 'stable'],
      fn: (val, tag) => {
        runs++
        return `${Object.is(val, -0) ? '-0' : String(val)}:${tag}:${runs}`
      },
    })

    expect(fn()).toBe('NaN:stable:1')
    expect(fn()).toBe('NaN:stable:1')
    expect(runs).toBe(1)

    depValue = -0
    expect(fn()).toBe('-0:stable:2')
    expect(fn()).toBe('-0:stable:2')
    expect(runs).toBe(2)

    depValue = 0
    expect(fn()).toBe('0:stable:3')
    expect(fn()).toBe('0:stable:3')
    expect(runs).toBe(3)
  })

  it('memo() executes fn on first run when memoDeps returns an empty 0-dep tuple', () => {
    let runs = 0
    const fn = memo({
      memoDeps: (): [] => [],
      fn: () => {
        runs++
        return 'zero-dep-value'
      },
    })

    expect(fn()).toBe('zero-dep-value')
    expect(runs).toBe(1)
    expect(fn()).toBe('zero-dep-value')
    expect(runs).toBe(1)
  })

  it('memo() is throw-safe and never poisons cached deps/result on initial or subsequent failure', () => {
    let key = 'initial'
    let shouldThrow = true
    let runs = 0

    const fn = memo({
      memoDeps: (): [string] => [key],
      fn: (k) => {
        runs++
        if (shouldThrow) {
          throw new Error(`boom:${k}`)
        }
        return `ok:${k}:${runs}`
      },
    })

    // First-run throw must not cache undefined or lock in deps
    expect(() => fn()).toThrow('boom:initial')
    expect(runs).toBe(1)

    shouldThrow = false
    expect(fn()).toBe('ok:initial:2')
    expect(fn()).toBe('ok:initial:2')
    expect(runs).toBe(2)

    // Subsequent throw on new dep must preserve previous valid cache and retry on next call
    key = 'broken'
    shouldThrow = true
    expect(() => fn()).toThrow('boom:broken')
    expect(runs).toBe(3)
    expect(() => fn()).toThrow('boom:broken')
    expect(runs).toBe(4)

    // Returning to prior dep still hits intact cache
    key = 'initial'
    expect(fn()).toBe('ok:initial:2')
    expect(runs).toBe(4)

    // Once fixed, calling with 'broken' succeeds and caches cleanly
    key = 'broken'
    shouldThrow = false
    expect(fn()).toBe('ok:broken:5')
    expect(fn()).toBe('ok:broken:5')
    expect(runs).toBe(5)
  })

  it('callMemoOrStaticFn does not double-call or fall back to staticFn on nullish/falsy returns', () => {
    const cases: ReadonlyArray<unknown> = [undefined, null, false, 0, '']

    for (const returnValue of cases) {
      let instanceCalls = 0
      let staticCalls = 0

      const obj = {
        tag: 'bound',
        getVal(this: { tag: string }, arg: string): unknown {
          instanceCalls++
          expect(this.tag).toBe('bound')
          expect(arg).toBe('payload')
          return returnValue
        },
      }

      const result = callMemoOrStaticFn(
        obj,
        'getVal',
        (target, arg: string): unknown => {
          staticCalls++
          return `static:${target.tag}:${arg}`
        },
        'payload',
      )

      expect(result).toBe(returnValue)
      expect(instanceCalls).toBe(1)
      expect(staticCalls).toBe(0)
    }

    // Missing instance method cleanly delegates to staticFn once
    let staticCalls = 0
    const missingObj: Record<string, unknown> = { id: 'plain' }
    const fallbackResult = callMemoOrStaticFn(
      missingObj,
      'getVal',
      (target, suffix: string) => {
        staticCalls++
        return `${String(target.id)}:${suffix}`
      },
      'ok',
    )
    expect(fallbackResult).toBe('plain:ok')
    expect(staticCalls).toBe(1)
  })

  it('groupedRow.getValue returns undefined without crashing for missing, display, or prototype-key columns', () => {
    const data: Array<FuzzRow> = [
      {
        id: 'g-1',
        name: 'Alice',
        category: 'eng',
        subCategory: 'tier1',
        amount: 100,
        score: 50,
        createdAt: new Date(Date.UTC(2024, 0, 1)),
        tags: ['alpha'],
      },
      {
        id: 'g-2',
        name: 'Bob',
        category: 'eng',
        subCategory: 'tier2',
        amount: 200,
        score: 75,
        createdAt: new Date(Date.UTC(2024, 0, 2)),
        tags: ['beta'],
      },
    ]

    const columnsWithDisplay: Array<ColumnDef<FullFeatures, FuzzRow, unknown>> = [
      ...makeColumnDefsVariant(0),
      { id: 'actions', header: 'Actions' },
    ]

    const table = constructTable<FullFeatures, FuzzRow>({
      features: fullFeatures,
      data,
      columns: columnsWithDisplay,
      getRowId: (r) => r.id,
      initialState: {
        grouping: ['category'],
      },
    })

    const groupedRow = table.getGroupedRowModel().rows[0]!
    expect(groupedRow.getIsGrouped()).toBe(true)
    expect(groupedRow.getValue('category')).toBe('eng')
    expect(groupedRow.getValue('amount')).toBe(300)

    // Missing column IDs, display columns, and prototype keys must never throw
    expect(() => groupedRow.getValue('missingCol')).not.toThrow()
    expect(groupedRow.getValue('missingCol')).toBeUndefined()
    expect(() => groupedRow.getValue('actions')).not.toThrow()
    expect(groupedRow.getValue('actions')).toBeUndefined()
    for (const protoKey of PROTO_KEYS) {
      expect(() => groupedRow.getValue(protoKey)).not.toThrow()
      expect(groupedRow.getValue(protoKey)).toBeUndefined()
    }
  })

  // -------------------------------------------------------------------------
  // PR-1 Red-Team Audit Regression Tests (#1 - #5)
  // -------------------------------------------------------------------------

  async function flushMicrotasks() {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  }

  interface RedTeamRow {
    id: string
    name: string
    category: string
    subCategory: string
    age: number
    amount: number
    subRows?: Array<RedTeamRow>
  }

  function makeRedTeamRows(count: number): Array<RedTeamRow> {
    const categories = ['eng', 'eng', 'sales', 'ops', 'fin', 'hr'] as const
    const subCategories = ['tier1', 'tier2'] as const
    return Array.from({ length: count }, (_, i) => ({
      id: String(i),
      name: `User ${i}`,
      category: categories[i % categories.length]!,
      subCategory: subCategories[i % subCategories.length]!,
      age: 20 + ((i * 7) % 45),
      amount: (i + 1) * 10,
    }))
  }

  function makeRedTeamColumns(): Array<
    ColumnDef<FullFeatures, RedTeamRow, unknown>
  > {
    return [
      {
        id: 'name',
        accessorKey: 'name',
        header: 'Name',
        sortFn: 'alphanumeric',
        filterFn: 'includesString',
        enableGlobalFilter: true,
      },
      {
        id: 'category',
        accessorKey: 'category',
        header: 'Category',
        sortFn: 'text',
        filterFn: 'equalsString',
        enableGlobalFilter: true,
      },
      {
        id: 'subCategory',
        accessorKey: 'subCategory',
        header: 'SubCategory',
        sortFn: 'text',
        filterFn: 'equalsString',
        enableGlobalFilter: true,
      },
      {
        id: 'age',
        accessorKey: 'age',
        header: 'Age',
        sortFn: 'basic',
        aggregationFn: 'mean',
      },
      {
        id: 'amount',
        accessorKey: 'amount',
        header: 'Amount',
        sortFn: 'basic',
        aggregationFn: 'sum',
      },
    ]
  }

  it('Red-Team #1: same-tick microtask onAfterUpdate race still fires autoResetPageIndex & autoResetExpanded', async () => {
    const data = makeRedTeamRows(30)

    // 1a. Same-tick sorting mutation after initial getRowModel()
    const sortTable = constructTable<FullFeatures, RedTeamRow>({
      features: fullFeatures,
      data,
      columns: makeRedTeamColumns(),
      getRowId: (r) => r.id,
      autoResetPageIndex: true,
      autoResetExpanded: true,
      initialState: {
        pagination: { pageIndex: 0, pageSize: 10 },
      },
    })
    sortTable.getRowModel() // Run #1 (schedules M1)
    sortTable.setPageIndex(2)
    sortTable.setSorting([{ id: 'age', desc: true }])
    sortTable.getRowModel() // Run #2 in same tick (schedules M2)
    await flushMicrotasks()
    expect(sortTable.store.state.pagination.pageIndex).toBe(0)

    // 1b. Same-tick columnFilters mutation after initial getRowModel()
    const filterTable = constructTable<FullFeatures, RedTeamRow>({
      features: fullFeatures,
      data,
      columns: makeRedTeamColumns(),
      getRowId: (r) => r.id,
      autoResetPageIndex: true,
      autoResetExpanded: true,
      initialState: {
        pagination: { pageIndex: 0, pageSize: 5 },
      },
    })
    filterTable.getRowModel()
    filterTable.setPageIndex(2)
    filterTable.setColumnFilters([{ id: 'category', value: 'eng' }])
    filterTable.getRowModel()
    await flushMicrotasks()
    expect(filterTable.store.state.pagination.pageIndex).toBe(0)

    // 1c. Same-tick grouping mutation resets both pageIndex and expanded
    const groupTable = constructTable<FullFeatures, RedTeamRow>({
      features: fullFeatures,
      data,
      columns: makeRedTeamColumns(),
      getRowId: (r) => r.id,
      autoResetPageIndex: true,
      autoResetExpanded: true,
      initialState: {
        pagination: { pageIndex: 0, pageSize: 5 },
      },
    })
    groupTable.getRowModel()
    groupTable.setPageIndex(2)
    groupTable.setExpanded({ '0': true })
    groupTable.setGrouping(['category'])
    groupTable.getRowModel()
    await flushMicrotasks()
    expect(groupTable.store.state.pagination.pageIndex).toBe(0)
    expect(groupTable.store.state.expanded).toEqual({})
  })

  it('Red-Team #2: chained pipeline inline-columns re-render does NOT reset pageIndex or expanded', async () => {
    const data = makeRedTeamRows(48) // 16 rows in category 'eng' -> >= 3 pages at pageSize 5

    // 2a. Active column filter + sorting: [] + pageIndex: 2
    const filteredTable = constructTable<FullFeatures, RedTeamRow>({
      features: fullFeatures,
      data,
      columns: makeRedTeamColumns(),
      getRowId: (r) => r.id,
      autoResetPageIndex: true,
      autoResetExpanded: true,
      initialState: {
        columnFilters: [{ id: 'category', value: 'eng' }],
        sorting: [],
        pagination: { pageIndex: 0, pageSize: 5 },
      },
    })
    filteredTable.getRowModel()
    filteredTable.setPageIndex(2)
    filteredTable.getRowModel()
    await flushMicrotasks()
    expect(filteredTable.store.state.pagination.pageIndex).toBe(2)

    // Fresh inline columns reference must NOT cascade autoResetPageIndex
    filteredTable.setOptions((prev) => ({
      ...prev,
      columns: [...prev.columns],
    }))
    filteredTable.getRowModel()
    await flushMicrotasks()
    expect(filteredTable.store.state.pagination.pageIndex).toBe(2)

    // 2b. Active grouping + expanded + pageIndex: 1
    const groupedTable = constructTable<FullFeatures, RedTeamRow>({
      features: fullFeatures,
      data,
      columns: makeRedTeamColumns(),
      getRowId: (r) => r.id,
      autoResetPageIndex: true,
      autoResetExpanded: true,
      initialState: {
        grouping: ['category'],
        pagination: { pageIndex: 0, pageSize: 3 },
      },
    })
    groupedTable.getRowModel()
    groupedTable.setExpanded({ 'category:eng': true })
    groupedTable.setPageIndex(1)
    groupedTable.getRowModel()
    await flushMicrotasks()
    expect(groupedTable.store.state.pagination.pageIndex).toBe(1)
    expect(groupedTable.store.state.expanded).toEqual({ 'category:eng': true })

    groupedTable.setOptions((prev) => ({
      ...prev,
      columns: [...prev.columns],
    }))
    groupedTable.getRowModel()
    await flushMicrotasks()
    expect(groupedTable.store.state.pagination.pageIndex).toBe(1)
    expect(groupedTable.store.state.expanded).toEqual({ 'category:eng': true })
  })

  it('Red-Team #3a: groupedColumnMode remove invalidates globalFilter and global facets when grouping removes a column', () => {
    const data: Array<RedTeamRow> = [
      {
        id: 'only-cat-eng',
        name: 'Alice',
        category: 'eng',
        subCategory: 'tier1',
        age: 30,
        amount: 100,
      },
      {
        id: 'name-eng',
        name: 'Engineer Bob',
        category: 'sales',
        subCategory: 'tier2',
        age: 40,
        amount: 200,
      },
      {
        id: 'neither',
        name: 'Carol',
        category: 'ops',
        subCategory: 'tier1',
        age: 50,
        amount: 300,
      },
    ]

    const columns = makeRedTeamColumns()
    const table = constructTable<FullFeatures, RedTeamRow>({
      features: fullFeatures,
      data,
      columns,
      getRowId: (r) => r.id,
      groupedColumnMode: 'remove',
      globalFilterFn: 'includesString',
      autoResetPageIndex: false,
      autoResetExpanded: false,
      initialState: {
        globalFilter: 'eng',
        grouping: [],
      },
    })

    // Warm filtered model & global facets before grouping
    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
      'only-cat-eng',
      'name-eng',
    ])
    table.getGlobalFacetedUniqueValues()
    table.getGlobalFacetedMinMaxValues()

    // Grouping by 'category' under groupedColumnMode: 'remove' removes 'category' from leaf columns
    table.setGrouping(['category'])

    const oracle = constructTable<FullFeatures, RedTeamRow>({
      features: fullFeatures,
      data,
      columns,
      getRowId: (r) => r.id,
      groupedColumnMode: 'remove',
      globalFilterFn: 'includesString',
      autoResetPageIndex: false,
      autoResetExpanded: false,
      initialState: cloneState(table.store.state),
    })

    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual(
      oracle.getFilteredRowModel().rows.map((r) => r.id),
    )
    expect(table.getFilteredRowModel().rows.map((r) => r.id)).toEqual([
      'name-eng',
    ])
    expect(canonicalizeFacetMap(table.getGlobalFacetedUniqueValues())).toEqual(
      canonicalizeFacetMap(oracle.getGlobalFacetedUniqueValues()),
    )
    expect(canonicalizeValue(table.getGlobalFacetedMinMaxValues())).toEqual(
      canonicalizeValue(oracle.getGlobalFacetedMinMaxValues()),
    )
  })

  it('Red-Team #3b: updating options.defaultColumn invalidates row values, grouping values, and groupedRowModel even when columns & data refs stay identical', () => {
    const data: Array<RedTeamRow> = [
      {
        id: 'd1',
        name: 'Alice',
        category: 'eng',
        subCategory: 'tier1',
        age: 30,
        amount: 100,
      },
      {
        id: 'd2',
        name: 'Bob',
        category: 'sales',
        subCategory: 'tier2',
        age: 40,
        amount: 200,
      },
    ]

    const stableColumns: Array<ColumnDef<FullFeatures, RedTeamRow, unknown>> = [
      { id: 'category', accessorKey: 'category', header: 'Category' },
      { id: 'derived', header: 'Derived' },
    ]

    const table = constructTable<FullFeatures, RedTeamRow>({
      features: fullFeatures,
      data,
      columns: stableColumns,
      getRowId: (r) => r.id,
      defaultColumn: {
        accessorFn: (row) => `v1:${row.name}`,
        getGroupingValue: (row) => `g1:${row.category}`,
      },
      initialState: {
        grouping: ['category'],
      },
    })

    const coreRow0 = table.getCoreRowModel().rows[0]!
    expect(coreRow0.getValue('derived')).toBe('v1:Alice')
    expect(coreRow0.getGroupingValue('category')).toBe('g1:eng')
    expect(table.getGroupedRowModel().rows.map((r) => r.id)).toEqual([
      'category:g1:eng',
      'category:g1:sales',
    ])

    // Update ONLY defaultColumn while keeping exact same `data` and `columns` references
    table.setOptions((prev) => ({
      ...prev,
      defaultColumn: {
        accessorFn: (row) => `v2:${row.name.toUpperCase()}`,
        getGroupingValue: (row) => `g2:${row.subCategory}`,
      },
    }))

    expect(coreRow0.getValue('derived')).toBe('v2:ALICE')
    expect(coreRow0.getGroupingValue('category')).toBe('g2:tier1')
    expect(table.getGroupedRowModel().rows.map((r) => r.id)).toEqual([
      'category:g2:tier1',
      'category:g2:tier2',
    ])
  })

  it('Red-Team #3c: row.getValue / getUniqueValues / getGroupingValue do not create tracked optionsStore reads', () => {
    const baseBindings = storeReactivityBindings()
    let untrackDepth = 0
    let trackedOptionsReads = 0
    let recording = false

    const trackingBindings: TableReactivityBindings = {
      ...baseBindings,
      untrack: <T>(fn: () => T): T => {
        untrackDepth++
        try {
          return baseBindings.untrack(fn)
        } finally {
          untrackDepth--
        }
      },
      createWritableAtom: <T>(
        initialValue: T,
        options?: TableAtomOptions<T>,
      ) => {
        const atom = baseBindings.createWritableAtom(initialValue, options)
        if (options?.debugName === 'table/optionsStore') {
          const originalGet = atom.get.bind(atom)
          atom.get = () => {
            if (recording && untrackDepth === 0) {
              trackedOptionsReads++
            }
            return originalGet()
          }
        }
        return atom
      },
    }

    const trackedFeatures = {
      ...coreFeatures,
      coreReactivityFeature: trackingBindings,
      columnGroupingFeature,
      coreRowModel: createCoreRowModel(),
      groupedRowModel: createGroupedRowModel(),
    }

    const data = makeRedTeamRows(4)
    const columns: Array<ColumnDef<typeof trackedFeatures, RedTeamRow, unknown>> =
      [
        { id: 'name', accessorKey: 'name' },
        {
          id: 'category',
          accessorKey: 'category',
          getGroupingValue: (r) => r.category,
        },
      ]

    const table = constructTable({
      features: trackedFeatures,
      data,
      columns,
      getRowId: (r) => r.id,
    })

    // Warm caches once
    const row = table.getCoreRowModel().rows[0]!
    expect(row.getValue('name')).toBe('User 0')
    expect(row.getUniqueValues('name')).toEqual(['User 0'])
    expect(row.getGroupingValue('category')).toBe('eng')

    // Subsequent reads inside a tracked context must NOT subscribe to table/optionsStore
    recording = true
    try {
      expect(row.getValue('name')).toBe('User 0')
      expect(row.getUniqueValues('name')).toEqual(['User 0'])
      expect(row.getGroupingValue('category')).toBe('eng')
    } finally {
      recording = false
    }

    expect(trackedOptionsReads).toBe(0)
  })

  it('Red-Team #4: createGroupedRowModel does not mutate core/filtered rows and cloned sorted grouped rows compute aggregations accurately', () => {
    const data: Array<RedTeamRow> = [
      {
        id: 'r1',
        name: 'Alice',
        category: 'eng',
        subCategory: 'tier1',
        age: 20,
        amount: 50,
      },
      {
        id: 'r2',
        name: 'Bob',
        category: 'eng',
        subCategory: 'tier2',
        age: 40,
        amount: 500,
      },
      {
        id: 'r3',
        name: 'Carol',
        category: 'sales',
        subCategory: 'tier1',
        age: 30,
        amount: 10,
      },
      {
        id: 'r4',
        name: 'Dave',
        category: 'sales',
        subCategory: 'tier2',
        age: 50,
        amount: 300,
      },
    ]

    const table = constructTable<FullFeatures, RedTeamRow>({
      features: fullFeatures,
      data,
      columns: makeRedTeamColumns(),
      getRowId: (r) => r.id,
      initialState: {
        grouping: ['category', 'subCategory'],
        sorting: [{ id: 'amount', desc: true }],
      },
    })

    const grouped = table.getGroupedRowModel()
    expect(grouped.rows.length).toBe(2)

    // Core & filtered row models must remain completely unmutated while grouped
    for (const coreRow of table.getCoreRowModel().rows) {
      expect(coreRow.depth).toBe(0)
      expect(coreRow.parentId).toBeUndefined()
    }
    for (const filteredRow of table.getFilteredRowModel().rows) {
      expect(filteredRow.depth).toBe(0)
      expect(filteredRow.parentId).toBeUndefined()
    }
    expect(table.getMaxSubRowDepth()).toBe(0)

    // Sorting reorders grouped subRows (tier2=500 before tier1=50), cloning parent grouped row
    const sorted = table.getSortedRowModel()
    expect(sorted.rows.map((r) => r.id)).toEqual([
      'category:eng',
      'category:sales',
    ])
    const engGroup = sorted.rows[0]!
    expect(engGroup.subRows.map((r) => r.id)).toEqual([
      'category:eng>subCategory:tier2',
      'category:eng>subCategory:tier1',
    ])
    expect(sorted.rowsById['category:eng']).toBe(engGroup)

    // Reading both previously-read ('amount') and unread ('age') aggregations on cloned grouped row
    expect(engGroup.getValue('amount')).toBe(550)
    expect(engGroup.getValue('age')).toBe(30)
    expect(engGroup.subRows[0]!.getValue('amount')).toBe(500)
    expect(engGroup.subRows[0]!.getValue('age')).toBe(40)
  })

  it('Red-Team #5: createFacetedRowModel reacts to filterFromLeafRows/maxLeafRowFilterDepth and createFacetedMinMaxValues handles Symbol safely', () => {
    const treeData: Array<RedTeamRow> = [
      {
        id: 'p1',
        name: 'parent-ops',
        category: 'ops',
        subCategory: 'tier1',
        age: 40,
        amount: 100,
        subRows: [
          {
            id: 'c1',
            name: 'child-eng',
            category: 'eng',
            subCategory: 'tier2',
            age: 25,
            amount: 200,
          },
        ],
      },
    ]

    const columns = makeRedTeamColumns()
    const treeTable = constructTable<FullFeatures, RedTeamRow>({
      features: fullFeatures,
      data: treeData,
      columns,
      getRowId: (r) => r.id,
      getSubRows: (r) => r.subRows,
      filterFromLeafRows: false,
      maxLeafRowFilterDepth: 100,
      initialState: {
        columnFilters: [{ id: 'category', value: 'eng' }],
      },
    })

    // Under filterFromLeafRows: false, parent ('ops') fails so 'name' facet row model is empty
    expect(treeTable.getColumn('name')!.getFacetedRowModel().rows).toEqual([])

    // Toggling filterFromLeafRows: true must invalidate and recompute col.getFacetedRowModel()
    treeTable.setOptions((prev) => ({ ...prev, filterFromLeafRows: true }))
    const oracleLeaf = constructTable<FullFeatures, RedTeamRow>({
      features: fullFeatures,
      data: treeData,
      columns,
      getRowId: (r) => r.id,
      getSubRows: (r) => r.subRows,
      filterFromLeafRows: true,
      maxLeafRowFilterDepth: 100,
      initialState: cloneState(treeTable.store.state),
    })
    expect(
      treeTable.getColumn('name')!.getFacetedRowModel().rows.map((r) => r.id),
    ).toEqual(
      oracleLeaf.getColumn('name')!.getFacetedRowModel().rows.map((r) => r.id),
    )
    expect(
      treeTable.getColumn('name')!.getFacetedRowModel().rows.map((r) => r.id),
    ).toEqual(['p1'])

    // Tightening maxLeafRowFilterDepth: 0 must also invalidate col.getFacetedRowModel()
    treeTable.setOptions((prev) => ({ ...prev, maxLeafRowFilterDepth: 0 }))
    expect(treeTable.getColumn('name')!.getFacetedRowModel().rows).toEqual([])

    // Symbol values in createFacetedMinMaxValues must not throw TypeError
    const symData: Array<FuzzRow> = [
      {
        id: 'sym-1',
        name: Symbol('x') as unknown,
        category: 'a',
        subCategory: 'b',
        amount: Symbol('x') as unknown,
        score: 1,
        createdAt: null,
        tags: [],
      },
      {
        id: 'sym-2',
        name: 'n1',
        category: 'a',
        subCategory: 'b',
        amount: 10,
        score: 2,
        createdAt: null,
        tags: [],
      },
      {
        id: 'sym-3',
        name: 'n2',
        category: 'a',
        subCategory: 'b',
        amount: 20,
        score: 3,
        createdAt: null,
        tags: [],
      },
    ]

    const symTable = constructTable<FullFeatures, FuzzRow>({
      features: fullFeatures,
      data: symData,
      columns: makeColumnDefsVariant(0),
      getRowId: (r) => r.id,
    })

    expect(() => symTable.getColumn('amount')!.getFacetedMinMaxValues()).not.toThrow()
    expect(symTable.getColumn('amount')!.getFacetedMinMaxValues()).toEqual([10, 20])
    expect(() => symTable.getGlobalFacetedMinMaxValues()).not.toThrow()

    // Null still follows pinned [0, 20] contract (Number(null) === 0)
    const nullData: Array<FuzzRow> = [
      {
        id: 'null-1',
        name: 'n0',
        category: 'a',
        subCategory: 'b',
        amount: null,
        score: 1,
        createdAt: null,
        tags: [],
      },
      ...symData.slice(1),
    ]
    const nullTable = constructTable<FullFeatures, FuzzRow>({
      features: fullFeatures,
      data: nullData,
      columns: makeColumnDefsVariant(0),
      getRowId: (r) => r.id,
    })
    expect(nullTable.getColumn('amount')!.getFacetedMinMaxValues()).toEqual([0, 20])
  })

  it('Surprise Audit #3: createFacetedMinMaxValues handles Object.create(null) and throwing [Symbol.toPrimitive] safely', () => {
    const nullProtoObj: unknown = Object.create(null)
    const throwingPrim: unknown = {
      [Symbol.toPrimitive]() {
        throw new TypeError('boom')
      },
    }

    const makeRow = (id: string, amount: unknown): FuzzRow => ({
      id,
      name: id,
      category: 'a',
      subCategory: 'b',
      amount,
      score: 1,
      createdAt: null,
      tags: [],
    })

    // Case A: Adversarial non-coercible objects + Symbol + undefined alongside 10 & 25 => exact [10, 25]
    const nonNullData: Array<FuzzRow> = [
      makeRow('a1', 10),
      makeRow('a2', nullProtoObj),
      makeRow('a3', throwingPrim),
      makeRow('a4', Symbol('s')),
      makeRow('a5', undefined),
      makeRow('a6', 25),
    ]
    const nonNullTable = constructTable<FullFeatures, FuzzRow>({
      features: fullFeatures,
      data: nonNullData,
      columns: makeColumnDefsVariant(0),
      getRowId: (r) => r.id,
    })
    expect(() =>
      nonNullTable.getColumn('amount')!.getFacetedMinMaxValues(),
    ).not.toThrow()
    expect(nonNullTable.getColumn('amount')!.getFacetedMinMaxValues()).toEqual([
      10, 25,
    ])
    expect(() => nonNullTable.getGlobalFacetedMinMaxValues()).not.toThrow()

    // Case B: Including null alongside adversarial objects (pinned Number(null) === 0 => [0, 25])
    const withNullTable = constructTable<FullFeatures, FuzzRow>({
      features: fullFeatures,
      data: [...nonNullData, makeRow('a7', null)],
      columns: makeColumnDefsVariant(0),
      getRowId: (r) => r.id,
    })
    expect(() =>
      withNullTable.getColumn('amount')!.getFacetedMinMaxValues(),
    ).not.toThrow()
    expect(withNullTable.getColumn('amount')!.getFacetedMinMaxValues()).toEqual(
      [0, 25],
    )

    // Case C: ONLY uncoercible adversarial values => no throw, returns undefined
    const allAdversarialTable = constructTable<FullFeatures, FuzzRow>({
      features: fullFeatures,
      data: [
        makeRow('b1', nullProtoObj),
        makeRow('b2', throwingPrim),
        makeRow('b3', Symbol('s')),
        makeRow('b4', undefined),
      ],
      columns: makeColumnDefsVariant(0),
      getRowId: (r) => r.id,
    })
    expect(() =>
      allAdversarialTable.getColumn('amount')!.getFacetedMinMaxValues(),
    ).not.toThrow()
    expect(
      allAdversarialTable.getColumn('amount')!.getFacetedMinMaxValues(),
    ).toBeUndefined()
  })
})
