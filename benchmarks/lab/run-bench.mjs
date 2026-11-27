#!/usr/bin/env node
/**
 * Deterministic 10k / 100k microbenchmark suite for `@tanstack/table-core`.
 *
 * Imports directly from the production-built ESM bundle:
 *   ../../packages/table-core/dist/index.js
 *   ../../packages/table-core/dist/store-reactivity-bindings.js
 *
 * Usage:
 *   NODE_ENV=production node --expose-gc benchmarks/lab/run-bench.mjs --scale=both --json=benchmarks/lab/baseline.json
 *   NODE_ENV=production node --expose-gc benchmarks/lab/run-bench.mjs --scale=10k
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'

import {
  aggregationFn_count,
  aggregationFn_extent,
  aggregationFn_max,
  aggregationFn_mean,
  aggregationFn_median,
  aggregationFn_min,
  aggregationFn_sum,
  aggregationFn_uniqueCount,
  columnFacetingFeature,
  columnFilteringFeature,
  columnGroupingFeature,
  columnOrderingFeature,
  columnPinningFeature,
  columnVisibilityFeature,
  constructTable,
  coreFeatures,
  createCoreRowModel,
  createExpandedRowModel,
  createFacetedMinMaxValues,
  createFacetedRowModel,
  createFacetedUniqueValues,
  createFilteredRowModel,
  createGroupedRowModel,
  createPaginatedRowModel,
  createSortedRowModel,
  filterFn_arrHas,
  filterFn_inNumberRange,
  filterFn_includesString,
  globalFilteringFeature,
  rowAggregationFeature,
  rowExpandingFeature,
  rowPaginationFeature,
  rowPinningFeature,
  rowSelectionFeature,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_basic,
  sortFn_datetime,
  sortFn_text,
} from '../../packages/table-core/dist/index.js'
import { storeReactivityBindings } from '../../packages/table-core/dist/store-reactivity-bindings.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

// ---------------------------------------------------------------------------
// CLI argument parsing
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const opts = {
    scale: 'both', // '10k' | '100k' | 'both'
    jsonPath: null,
    mdPath: null,
    seed: 20260401,
    filter: null,
    iters10k: 5,
    iters100k: 3,
    warmup10k: 1,
    warmup100k: 1,
    itersOverride: null,
    warmupOverride: null,
  }

  for (const arg of argv) {
    if (arg.startsWith('--scale=')) {
      opts.scale = arg.slice('--scale='.length)
    } else if (arg.startsWith('--json=')) {
      opts.jsonPath = arg.slice('--json='.length)
    } else if (arg.startsWith('--md=')) {
      opts.mdPath = arg.slice('--md='.length)
    } else if (arg.startsWith('--seed=')) {
      opts.seed = Number.parseInt(arg.slice('--seed='.length), 10)
    } else if (arg.startsWith('--filter=')) {
      opts.filter = arg.slice('--filter='.length)
    } else if (arg.startsWith('--iters=')) {
      const n = Number.parseInt(arg.slice('--iters='.length), 10)
      if (Number.isFinite(n) && n > 0) {
        opts.iters10k = n
        opts.iters100k = n
        opts.itersOverride = n
      }
    } else if (arg.startsWith('--warmup=')) {
      const n = Number.parseInt(arg.slice('--warmup='.length), 10)
      if (Number.isFinite(n) && n >= 0) {
        opts.warmup10k = n
        opts.warmup100k = n
        opts.warmupOverride = n
      }
    }
  }

  if (!['10k', '100k', 'both'].includes(opts.scale)) {
    throw new Error(
      `Invalid --scale=${opts.scale}. Expected one of: 10k, 100k, both`,
    )
  }

  return opts
}

// ---------------------------------------------------------------------------
// Deterministic PRNG (Mulberry32)
// ---------------------------------------------------------------------------

function createRng(seed) {
  let state = seed >>> 0
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)]
}

function randInt(rng, min, max) {
  return min + Math.floor(rng() * (max - min + 1))
}

// ---------------------------------------------------------------------------
// Deterministic Dataset Generators
// ---------------------------------------------------------------------------

const FIRST_NAMES = [
  'Alice',
  'Bob',
  'Carol',
  'David',
  'Elena',
  'Frank',
  'Grace',
  'Henry',
  'Iris',
  'Jack',
  'Kira',
  'Liam',
  'Maya',
  'Noah',
  'Olivia',
  'Priya',
  'Quinn',
  'Rafael',
  'Sofia',
  'Tariq',
]

const LAST_NAMES = [
  'Anderson',
  'Brooks',
  'Chen',
  'Diaz',
  'Evans',
  'Foster',
  'Garcia',
  'Huang',
  'Ibrahim',
  'Jensen',
  'Kim',
  'Lopez',
  'Miller',
  'Nakamura',
  'Okafor',
  'Patel',
  'Rivera',
  'Singh',
  'Taylor',
  'Weber',
]

const DEPARTMENTS = [
  'Engineering 1',
  'Engineering 2',
  'Engineering 10',
  'Sales 1',
  'Sales 2',
  'Finance',
  'Operations',
  'Research',
]

const REGIONS = ['NA', 'EU', 'APAC', 'LATAM', 'MEA']

const ROLES = [
  'Staff',
  'Senior',
  'Principal',
  'Lead',
  'Manager',
  'Director',
  'Analyst',
  'Associate',
  'Specialist',
  'Architect',
]

const CITIES = [
  'Austin',
  'Berlin',
  'Chicago',
  'Dublin',
  'Edinburgh',
  'Frankfurt',
  'Geneva',
  'Helsinki',
  'Istanbul',
  'Jakarta',
  'Kyoto',
  'London',
  'Madrid',
  'Nairobi',
  'Oslo',
  'Paris',
  'Quebec',
  'Rome',
  'Seattle',
  'Tokyo',
  'Utrecht',
  'Vienna',
  'Warsaw',
  'Zurich',
]

const STATUSES = ['active', 'remote', 'leave', 'contract']

const NOTES_TEMPLATES = [
  'Q4 platform migration lead for core pipeline',
  'Handles enterprise customer onboarding and SLA',
  'Focus on latency reduction and memory profiling',
  'Coordinates regional compliance and audit metrics',
  'Maintains search indexing and analytics dashboards',
  'Owns billing reconciliation and revenue forecasts',
]

function generateEmployeeDataset(count, seed) {
  const rng = createRng(seed)
  const rows = new Array(count)
  const baseTs = Date.UTC(2018, 0, 1)
  const spanMs = 8 * 365 * 24 * 60 * 60 * 1000

  for (let i = 0; i < count; i++) {
    const first = pick(rng, FIRST_NAMES)
    const last = pick(rng, LAST_NAMES)
    const badge = randInt(rng, 1, 2500)
    const department = pick(rng, DEPARTMENTS)
    const region = pick(rng, REGIONS)
    const role = pick(rng, ROLES)
    const city = pick(rng, CITIES)
    const status = pick(rng, STATUSES)
    const isNullSalary = rng() < 0.02
    const salary = isNullSalary ? null : randInt(rng, 45000, 260000)
    const bonus = randInt(rng, 0, 40000)
    const age = randInt(rng, 21, 68)
    const score = Math.round(rng() * 10000) / 100
    const rating = Math.round((1 + rng() * 4) * 10) / 10
    const tenure = randInt(rng, 0, 25)
    const createdAt = new Date(baseTs + Math.floor(rng() * spanMs))
    const name = `${first} ${last} ${badge}`
    const email = `${first.toLowerCase()}.${last.toLowerCase()}${badge}@example.com`
    const notes = `${pick(rng, NOTES_TEMPLATES)} #${badge % 97}`

    rows[i] = {
      id: `EMP-${i}`,
      name,
      department,
      region,
      role,
      salary,
      bonus,
      age,
      score,
      rating,
      tenure,
      city,
      status,
      email,
      notes,
      sparseNotes: null,
      createdAt,
    }
  }

  return rows
}

function generateWideDataset(rowCount, colCount, seed) {
  const rng = createRng(seed + 101)
  const colKeys = Array.from({ length: colCount }, (_, c) => `col_${c}`)
  const shortTokens = ['alpha', 'beta', 'gamma', 'delta', 'omega', 'sigma']
  const rows = new Array(rowCount)

  for (let i = 0; i < rowCount; i++) {
    const obj = { id: `W-${i}` }
    for (let c = 0; c < colCount; c++) {
      obj[colKeys[c]] =
        c % 2 === 0
          ? randInt(rng, 0, 10000)
          : `${pick(rng, shortTokens)}-${(i + c) % 500}`
    }
    rows[i] = obj
  }

  const columns = colKeys.map((key, idx) => ({
    id: key,
    accessorKey: key,
    header: `Column ${idx}`,
  }))

  return { rows, columns, colKeys }
}

function generateIrregularTreeDataset(targetNodeCount, seed) {
  const rng = createRng(seed + 202)
  let nextId = 0
  const maxDepth = 3 // depths 0, 1, 2, 3 = 4 levels

  function makeNode(depth) {
    const idNum = nextId++
    const first = pick(rng, FIRST_NAMES)
    const department = pick(rng, DEPARTMENTS)
    const salary = randInt(rng, 40000, 220000)
    const score = Math.round(rng() * 1000) / 10
    const status = pick(rng, STATUSES)
    return {
      id: `N-${idNum}`,
      name: `${first} Node ${idNum % 997}`,
      department,
      salary,
      score,
      status,
      depthHint: depth,
      subRows: [],
    }
  }

  const roots = []
  const queue = []

  const rootCount = Math.max(20, Math.floor(targetNodeCount * 0.08))
  for (let i = 0; i < rootCount && nextId < targetNodeCount; i++) {
    const node = makeNode(0)
    roots.push(node)
    queue.push({ node, depth: 0 })
  }

  let qHead = 0
  while (nextId < targetNodeCount) {
    if (qHead >= queue.length) {
      const node = makeNode(0)
      roots.push(node)
      queue.push({ node, depth: 0 })
      continue
    }

    const { node, depth } = queue[qHead++]
    if (depth >= maxDepth) continue

    const roll = rng()
    let childCount = 0
    if (depth === 0) {
      childCount = roll < 0.15 ? 0 : randInt(rng, 1, 5)
    } else if (depth === 1) {
      childCount = roll < 0.25 ? 0 : randInt(rng, 1, 4)
    } else {
      childCount = roll < 0.35 ? 0 : randInt(rng, 1, 3)
    }

    for (let c = 0; c < childCount && nextId < targetNodeCount; c++) {
      const child = makeNode(depth + 1)
      node.subRows.push(child)
      if (depth + 1 < maxDepth) {
        queue.push({ node: child, depth: depth + 1 })
      }
    }
  }

  return { roots, totalNodes: nextId }
}

// ---------------------------------------------------------------------------
// Feature Bundles & Column Definitions
// ---------------------------------------------------------------------------

function makeFeatures(extra) {
  return {
    ...coreFeatures,
    coreReactivityFeature: storeReactivityBindings(),
    ...extra,
  }
}

const EMPLOYEE_COLUMNS = [
  {
    id: 'id',
    accessorKey: 'id',
    header: 'ID',
    enableGlobalFilter: true,
    sortFn: 'alphanumeric',
    filterFn: 'includesString',
  },
  {
    id: 'name',
    accessorKey: 'name',
    header: 'Name',
    enableGlobalFilter: true,
    sortFn: 'alphanumeric',
    filterFn: 'includesString',
  },
  {
    id: 'nameText',
    accessorKey: 'name',
    header: 'Name (Text)',
    enableGlobalFilter: false,
    sortFn: 'text',
  },
  {
    id: 'department',
    accessorKey: 'department',
    header: 'Department',
    enableGlobalFilter: true,
    sortFn: 'alphanumeric',
    filterFn: 'arrHas',
  },
  {
    id: 'region',
    accessorKey: 'region',
    header: 'Region',
    enableGlobalFilter: true,
    sortFn: 'text',
    filterFn: 'arrHas',
  },
  {
    id: 'role',
    accessorKey: 'role',
    header: 'Role',
    enableGlobalFilter: true,
    sortFn: 'text',
  },
  {
    id: 'salary',
    accessorKey: 'salary',
    header: 'Salary',
    enableGlobalFilter: false,
    sortFn: 'basic',
    filterFn: 'inNumberRange',
    aggregationFn: 'sum',
  },
  {
    id: 'bonus',
    accessorKey: 'bonus',
    header: 'Bonus',
    enableGlobalFilter: false,
    sortFn: 'basic',
    aggregationFn: 'mean',
  },
  {
    id: 'age',
    accessorKey: 'age',
    header: 'Age',
    enableGlobalFilter: false,
    sortFn: 'basic',
    aggregationFn: 'min',
  },
  {
    id: 'score',
    accessorKey: 'score',
    header: 'Score',
    enableGlobalFilter: false,
    sortFn: 'basic',
    aggregationFn: 'max',
  },
  {
    id: 'rating',
    accessorKey: 'rating',
    header: 'Rating',
    enableGlobalFilter: false,
    sortFn: 'basic',
    aggregationFn: 'extent',
  },
  {
    id: 'tenure',
    accessorKey: 'tenure',
    header: 'Tenure',
    enableGlobalFilter: false,
    sortFn: 'basic',
    aggregationFn: 'median',
  },
  {
    id: 'city',
    accessorKey: 'city',
    header: 'City',
    enableGlobalFilter: true,
    sortFn: 'text',
    aggregationFn: 'uniqueCount',
  },
  {
    id: 'status',
    accessorKey: 'status',
    header: 'Status',
    enableGlobalFilter: true,
    sortFn: 'text',
    aggregationFn: 'count',
  },
  {
    id: 'email',
    accessorKey: 'email',
    header: 'Email',
    enableGlobalFilter: true,
  },
  {
    id: 'notes',
    accessorKey: 'notes',
    header: 'Notes',
    enableGlobalFilter: false,
  },
  {
    id: 'createdAt',
    accessorKey: 'createdAt',
    header: 'Created At',
    enableGlobalFilter: false,
    sortFn: 'datetime',
  },
]

// Columns omitting `enableGlobalFilter` to exercise default `getColumnCanGlobalFilter`
// auto-detection, including a display column and an all-null sparse column.
const EMPLOYEE_AUTO_GLOBAL_COLUMNS = [
  { id: 'actions', header: 'Actions' },
  { id: 'id', accessorKey: 'id', header: 'ID' },
  { id: 'name', accessorKey: 'name', header: 'Name' },
  { id: 'department', accessorKey: 'department', header: 'Department' },
  { id: 'region', accessorKey: 'region', header: 'Region' },
  { id: 'role', accessorKey: 'role', header: 'Role' },
  { id: 'city', accessorKey: 'city', header: 'City' },
  { id: 'status', accessorKey: 'status', header: 'Status' },
  { id: 'email', accessorKey: 'email', header: 'Email' },
  { id: 'sparseNotes', accessorKey: 'sparseNotes', header: 'Sparse Notes' },
]

const TREE_COLUMNS = [
  {
    id: 'name',
    accessorKey: 'name',
    header: 'Name',
    sortFn: 'alphanumeric',
    filterFn: 'includesString',
  },
  {
    id: 'department',
    accessorKey: 'department',
    header: 'Department',
    sortFn: 'alphanumeric',
    filterFn: 'arrHas',
  },
  {
    id: 'salary',
    accessorKey: 'salary',
    header: 'Salary',
    sortFn: 'basic',
    filterFn: 'inNumberRange',
  },
  {
    id: 'score',
    accessorKey: 'score',
    header: 'Score',
    sortFn: 'basic',
  },
  {
    id: 'status',
    accessorKey: 'status',
    header: 'Status',
    sortFn: 'text',
  },
]

const AGG_COLUMN_IDS = [
  'salary',
  'bonus',
  'age',
  'score',
  'rating',
  'tenure',
  'city',
  'status',
]

// ---------------------------------------------------------------------------
// Measurement Harness
// ---------------------------------------------------------------------------

function percentile(sorted, p) {
  if (sorted.length === 0) return 0
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  )
  return sorted[idx]
}

function median(sorted) {
  if (sorted.length === 0) return 0
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid]
}

function round3(n) {
  return Math.round(n * 1000) / 1000
}

function drainTurn() {
  return new Promise((resolve) => setImmediate(resolve))
}

async function measureBenchmark(spec, { warmup, iterations }) {
  let ctx = spec.init ? spec.init() : {}

  // Warmup phase
  for (let w = 0; w < warmup; w++) {
    let iterState = spec.beforeEach ? spec.beforeEach(ctx, w, true) : null
    spec.run(ctx, iterState, w)
    iterState = null
    // Drain microtasks scheduled by tableMemo onAfterUpdate so previous tables
    // can be collected instead of piling up on the microtask queue.
    await drainTurn()
    if (typeof globalThis.gc === 'function') {
      globalThis.gc()
    }
  }

  const times = []
  const heapDeltasMb = []
  let expectedChecksum = null
  let perKeystrokeBuckets = null

  for (let i = 0; i < iterations; i++) {
    let iterState = spec.beforeEach ? spec.beforeEach(ctx, i, false) : null
    await drainTurn()
    if (typeof globalThis.gc === 'function') {
      globalThis.gc()
    }
    const heapBefore = process.memoryUsage().heapUsed
    const t0 = performance.now()
    const rawResult = spec.run(ctx, iterState, i)
    const t1 = performance.now()
    const heapAfter = process.memoryUsage().heapUsed

    const isStructured =
      rawResult !== null &&
      typeof rawResult === 'object' &&
      'checksum' in rawResult
    const checksum = isStructured ? rawResult.checksum : rawResult

    if (expectedChecksum === null) {
      expectedChecksum = checksum
    } else if (checksum !== expectedChecksum) {
      throw new Error(
        `Benchmark "${spec.name}" checksum drifted between measured iterations: expected "${expectedChecksum}", got "${checksum}" at iteration ${i}`,
      )
    }

    if (isStructured && Array.isArray(rawResult.perKeystroke)) {
      if (perKeystrokeBuckets === null) {
        perKeystrokeBuckets = rawResult.perKeystroke.map((entry) => ({
          keystroke: entry.keystroke,
          prefix: entry.prefix,
          matches: entry.matches,
          times: [],
        }))
      }
      for (let k = 0; k < rawResult.perKeystroke.length; k++) {
        perKeystrokeBuckets[k].times.push(rawResult.perKeystroke[k].ms)
      }
    }

    times.push(t1 - t0)
    heapDeltasMb.push((heapAfter - heapBefore) / (1024 * 1024))
    iterState = null
    await drainTurn()
    if (typeof globalThis.gc === 'function') {
      globalThis.gc()
    }
  }

  // Release context immediately so memory is freed before next benchmark
  ctx = null

  const sortedTimes = times.slice().sort((a, b) => a - b)
  const sortedHeaps = heapDeltasMb.slice().sort((a, b) => a - b)
  const medMs = median(sortedTimes)
  const p95Ms = percentile(sortedTimes, 95)
  const minMs = sortedTimes[0]
  const maxMs = sortedTimes[sortedTimes.length - 1]
  const meanMs = times.reduce((acc, v) => acc + v, 0) / times.length
  const opsPerSec = medMs > 0 ? 1000 / medMs : Infinity
  const heapDeltaMb = median(sortedHeaps)

  const record = {
    name: spec.name,
    description: spec.description,
    iterations,
    warmup,
    medianMs: round3(medMs),
    p95Ms: round3(p95Ms),
    minMs: round3(minMs),
    maxMs: round3(maxMs),
    meanMs: round3(meanMs),
    opsPerSec: round3(opsPerSec),
    heapDeltaMb: round3(heapDeltaMb),
    checksum: expectedChecksum,
  }

  if (perKeystrokeBuckets !== null) {
    record.extra = {
      perKeystroke: perKeystrokeBuckets.map((bucket) => {
        const sorted = bucket.times.slice().sort((a, b) => a - b)
        return {
          keystroke: bucket.keystroke,
          prefix: bucket.prefix,
          matches: bucket.matches,
          medianMs: round3(median(sorted)),
          p95Ms: round3(percentile(sorted, 95)),
          minMs: round3(sorted[0]),
        }
      }),
    }
  }

  return record
}

// ---------------------------------------------------------------------------
// Benchmark Definitions (Lazy Dataset Groups for Low Peak Memory)
// ---------------------------------------------------------------------------

function buildBenchmarkGroups(scaleLabel, rowCount, seed) {
  const sortFeatures = makeFeatures({
    rowSortingFeature,
    coreRowModel: createCoreRowModel(),
    sortedRowModel: createSortedRowModel(),
    sortFns: {
      alphanumeric: sortFn_alphanumeric,
      basic: sortFn_basic,
      text: sortFn_text,
      datetime: sortFn_datetime,
    },
  })

  const groupFeatures = makeFeatures({
    columnGroupingFeature,
    rowAggregationFeature,
    coreRowModel: createCoreRowModel(),
    groupedRowModel: createGroupedRowModel(),
    aggregationFns: {
      sum: aggregationFn_sum,
      mean: aggregationFn_mean,
      min: aggregationFn_min,
      max: aggregationFn_max,
      extent: aggregationFn_extent,
      median: aggregationFn_median,
      uniqueCount: aggregationFn_uniqueCount,
      count: aggregationFn_count,
    },
  })

  const filterFeatures = makeFeatures({
    columnFilteringFeature,
    globalFilteringFeature,
    coreRowModel: createCoreRowModel(),
    filteredRowModel: createFilteredRowModel(),
    filterFns: {
      includesString: filterFn_includesString,
      inNumberRange: filterFn_inNumberRange,
      arrHas: filterFn_arrHas,
    },
  })

  const facetFeatures = makeFeatures({
    columnFilteringFeature,
    columnFacetingFeature,
    coreRowModel: createCoreRowModel(),
    filteredRowModel: createFilteredRowModel(),
    facetedRowModel: createFacetedRowModel(),
    facetedUniqueValues: createFacetedUniqueValues(),
    facetedMinMaxValues: createFacetedMinMaxValues(),
    filterFns: {
      includesString: filterFn_includesString,
      inNumberRange: filterFn_inNumberRange,
      arrHas: filterFn_arrHas,
    },
  })

  const unpaginatedRowPinFeatures = makeFeatures({
    rowPinningFeature,
    coreRowModel: createCoreRowModel(),
  })

  const wideFeatures = makeFeatures({
    columnVisibilityFeature,
    columnOrderingFeature,
    columnPinningFeature,
    rowPinningFeature,
    rowPaginationFeature,
    rowSelectionFeature,
    coreRowModel: createCoreRowModel(),
    paginatedRowModel: createPaginatedRowModel(),
  })

  const treeFeatures = makeFeatures({
    columnFilteringFeature,
    rowSortingFeature,
    rowExpandingFeature,
    rowPaginationFeature,
    coreRowModel: createCoreRowModel(),
    filteredRowModel: createFilteredRowModel(),
    sortedRowModel: createSortedRowModel(),
    expandedRowModel: createExpandedRowModel(),
    paginatedRowModel: createPaginatedRowModel(),
    filterFns: {
      includesString: filterFn_includesString,
      inNumberRange: filterFn_inNumberRange,
      arrHas: filterFn_arrHas,
    },
    sortFns: {
      alphanumeric: sortFn_alphanumeric,
      basic: sortFn_basic,
      text: sortFn_text,
    },
  })

  const treeSelectionFeatures = makeFeatures({
    rowExpandingFeature,
    rowSelectionFeature,
    coreRowModel: createCoreRowModel(),
    expandedRowModel: createExpandedRowModel(),
  })

  const fullFeatures = makeFeatures({
    columnFilteringFeature,
    globalFilteringFeature,
    columnGroupingFeature,
    rowAggregationFeature,
    rowSortingFeature,
    rowExpandingFeature,
    rowPaginationFeature,
    columnVisibilityFeature,
    columnOrderingFeature,
    columnPinningFeature,
    rowPinningFeature,
    rowSelectionFeature,
    coreRowModel: createCoreRowModel(),
    filteredRowModel: createFilteredRowModel(),
    groupedRowModel: createGroupedRowModel(),
    sortedRowModel: createSortedRowModel(),
    expandedRowModel: createExpandedRowModel(),
    paginatedRowModel: createPaginatedRowModel(),
    filterFns: {
      includesString: filterFn_includesString,
      inNumberRange: filterFn_inNumberRange,
      arrHas: filterFn_arrHas,
    },
    sortFns: {
      alphanumeric: sortFn_alphanumeric,
      basic: sortFn_basic,
      text: sortFn_text,
      datetime: sortFn_datetime,
    },
    aggregationFns: {
      sum: aggregationFn_sum,
      mean: aggregationFn_mean,
      min: aggregationFn_min,
      max: aggregationFn_max,
      extent: aggregationFn_extent,
      median: aggregationFn_median,
      uniqueCount: aggregationFn_uniqueCount,
      count: aggregationFn_count,
    },
  })

  return [
    // Group 1: Employee dataset benchmarks
    {
      names: [
        'core_row_model',
        'sort_multi_alphanumeric_cold',
        'sort_multi_alphanumeric_warm_toggle',
        'sort_text_and_datetime',
        'group_3level_aggregate',
        'filter_multi_column',
        'filter_multi_column_incremental',
        'filter_global',
        'filter_global_default_auto',
        'filter_global_keystrokes',
        'filter_global_typing_10char',
        'facet_unique_and_minmax',
        'facet_self_filter_edit',
        'row_pinning_unpaginated_keep_false',
        'memo_noop_hit',
      ],
      buildSpecs: () => {
        const employeeData = generateEmployeeDataset(rowCount, seed)
        return [
          // 1. core_row_model
          {
            name: 'core_row_model',
            description: `constructTable + getCoreRowModel() cold build (${scaleLabel})`,
            run: () => {
              const table = constructTable({
                features: makeFeatures({ coreRowModel: createCoreRowModel() }),
                data: employeeData,
                columns: EMPLOYEE_COLUMNS,
                getRowId: (row) => row.id,
              })
              const model = table.getCoreRowModel()
              return `${model.rows.length}:${model.flatRows.length}:${model.rows[0]?.id}:${model.rows[model.rows.length - 1]?.id}`
            },
          },

          // 2a. sort_multi_alphanumeric_cold
          {
            name: 'sort_multi_alphanumeric_cold',
            description: `3-col sort (department alphanumeric asc, salary basic desc, name alphanumeric asc) cold cache (${scaleLabel})`,
            beforeEach: () => {
              const table = constructTable({
                features: sortFeatures,
                data: employeeData,
                columns: EMPLOYEE_COLUMNS,
                getRowId: (row) => row.id,
                initialState: {
                  sorting: [
                    { id: 'department', desc: false },
                    { id: 'salary', desc: true },
                    { id: 'name', desc: false },
                  ],
                },
              })
              table.getCoreRowModel()
              return table
            },
            run: (_ctx, table) => {
              const sorted = table.getSortedRowModel()
              return `${sorted.rows.length}:${sorted.rows[0]?.id}:${sorted.rows[Math.floor(sorted.rows.length / 2)]?.id}:${sorted.rows[sorted.rows.length - 1]?.id}`
            },
          },

          // 2b. sort_multi_alphanumeric_warm_toggle
          {
            name: 'sort_multi_alphanumeric_warm_toggle',
            description: `3-col sort re-sort on warmed _valuesCache from opposite direction (${scaleLabel})`,
            init: () => {
              const table = constructTable({
                features: sortFeatures,
                data: employeeData,
                columns: EMPLOYEE_COLUMNS,
                getRowId: (row) => row.id,
                initialState: {
                  sorting: [
                    { id: 'department', desc: true },
                    { id: 'salary', desc: false },
                    { id: 'name', desc: true },
                  ],
                },
              })
              table.getSortedRowModel()
              return { table }
            },
            beforeEach: (ctx) => {
              ctx.table.setSorting([
                { id: 'department', desc: true },
                { id: 'salary', desc: false },
                { id: 'name', desc: true },
              ])
              ctx.table.getSortedRowModel()
              return null
            },
            run: (ctx) => {
              ctx.table.setSorting([
                { id: 'department', desc: false },
                { id: 'salary', desc: true },
                { id: 'name', desc: false },
              ])
              const sorted = ctx.table.getSortedRowModel()
              return `${sorted.rows.length}:${sorted.rows[0]?.id}:${sorted.rows[sorted.rows.length - 1]?.id}`
            },
          },

          // 3. sort_text_and_datetime
          {
            name: 'sort_text_and_datetime',
            description: `2-col sort (name text asc + createdAt datetime desc) (${scaleLabel})`,
            beforeEach: () => {
              const table = constructTable({
                features: sortFeatures,
                data: employeeData,
                columns: EMPLOYEE_COLUMNS,
                getRowId: (row) => row.id,
                initialState: {
                  sorting: [
                    { id: 'nameText', desc: false },
                    { id: 'createdAt', desc: true },
                  ],
                },
              })
              table.getCoreRowModel()
              return table
            },
            run: (_ctx, table) => {
              const sorted = table.getSortedRowModel()
              return `${sorted.rows.length}:${sorted.rows[0]?.id}:${sorted.rows[sorted.rows.length - 1]?.id}`
            },
          },

          // 4. group_3level_aggregate
          {
            name: 'group_3level_aggregate',
            description: `3-level nested grouping (region -> department -> role) + 8 aggregations across all group rows (${scaleLabel})`,
            scale100k: { warmup: 1, iterations: 2 },
            beforeEach: () => {
              const table = constructTable({
                features: groupFeatures,
                data: employeeData,
                columns: EMPLOYEE_COLUMNS,
                getRowId: (row) => row.id,
                initialState: {
                  grouping: ['region', 'department', 'role'],
                },
              })
              table.getCoreRowModel()
              return table
            },
            run: (_ctx, table) => {
              const grouped = table.getGroupedRowModel()
              let groupCount = 0
              let numericAccum = 0
              for (let i = 0; i < grouped.flatRows.length; i++) {
                const row = grouped.flatRows[i]
                if (!row.getIsGrouped()) continue
                groupCount++
                for (let c = 0; c < AGG_COLUMN_IDS.length; c++) {
                  const val = row.getValue(AGG_COLUMN_IDS[c])
                  if (typeof val === 'number' && Number.isFinite(val)) {
                    numericAccum += val
                  } else if (Array.isArray(val) && typeof val[0] === 'number') {
                    numericAccum +=
                      val[0] + (typeof val[1] === 'number' ? val[1] : 0)
                  }
                }
              }
              return `${grouped.rows.length}:${groupCount}:${Math.round(numericAccum)}`
            },
          },

          // 5a. filter_multi_column
          {
            name: 'filter_multi_column',
            description: `3 simultaneous column filters (includesString, inNumberRange, arrHas) (${scaleLabel})`,
            beforeEach: () => {
              const table = constructTable({
                features: filterFeatures,
                data: employeeData,
                columns: EMPLOYEE_COLUMNS,
                getRowId: (row) => row.id,
                autoResetPageIndex: false,
              })
              table.getCoreRowModel()
              return table
            },
            run: (_ctx, table) => {
              table.setColumnFilters([
                { id: 'name', value: 'a' },
                { id: 'salary', value: [75000, 195000] },
                {
                  id: 'department',
                  value: [
                    'Engineering 1',
                    'Engineering 2',
                    'Engineering 10',
                    'Research',
                  ],
                },
              ])
              const filtered = table.getFilteredRowModel()
              return `${filtered.rows.length}:${filtered.rows[0]?.id ?? 'none'}`
            },
          },

          // 5b. filter_multi_column_incremental
          {
            name: 'filter_multi_column_incremental',
            description: `Incremental filter edit on warmed 3-filter table (${scaleLabel})`,
            init: () => {
              const table = constructTable({
                features: filterFeatures,
                data: employeeData,
                columns: EMPLOYEE_COLUMNS,
                getRowId: (row) => row.id,
              })
              table.getCoreRowModel()
              return { table }
            },
            beforeEach: (ctx) => {
              ctx.table.setColumnFilters([
                { id: 'name', value: 'a' },
                { id: 'salary', value: [75000, 195000] },
                {
                  id: 'department',
                  value: [
                    'Engineering 1',
                    'Engineering 2',
                    'Engineering 10',
                    'Research',
                  ],
                },
              ])
              ctx.table.getFilteredRowModel()
              return null
            },
            run: (ctx) => {
              ctx.table.setColumnFilters([
                { id: 'name', value: 'al' },
                { id: 'salary', value: [85000, 200000] },
                {
                  id: 'department',
                  value: [
                    'Engineering 1',
                    'Engineering 2',
                    'Engineering 10',
                    'Research',
                  ],
                },
              ])
              const filtered = ctx.table.getFilteredRowModel()
              return `al:${filtered.rows.length}:${filtered.rows[0]?.id ?? 'none'}`
            },
          },

          // 6a. filter_global (explicit enableGlobalFilter)
          {
            name: 'filter_global',
            description: `Global includesString filter across 8 explicitly-enabled columns (${scaleLabel})`,
            init: () => {
              const table = constructTable({
                features: filterFeatures,
                data: employeeData,
                columns: EMPLOYEE_COLUMNS,
                getRowId: (row) => row.id,
                globalFilterFn: 'includesString',
              })
              table.getCoreRowModel()
              return { table }
            },
            beforeEach: (ctx) => {
              ctx.table.setGlobalFilter('')
              ctx.table.getFilteredRowModel()
              return null
            },
            run: (ctx) => {
              ctx.table.setGlobalFilter('eng')
              const filtered = ctx.table.getFilteredRowModel()
              return `eng:${filtered.rows.length}:${filtered.rows[0]?.id ?? 'none'}`
            },
          },

          // 6b. filter_global_default_auto (default getColumnCanGlobalFilter with display + all-null columns)
          {
            name: 'filter_global_default_auto',
            description: `Cold global filter with default auto-detection (omits enableGlobalFilter; includes display & all-null column) (${scaleLabel})`,
            scale100k: { warmup: 1, iterations: 2 },
            beforeEach: () => {
              const table = constructTable({
                features: filterFeatures,
                data: employeeData,
                columns: EMPLOYEE_AUTO_GLOBAL_COLUMNS,
                getRowId: (row) => row.id,
                globalFilterFn: 'includesString',
              })
              table.getCoreRowModel()
              return table
            },
            run: (_ctx, table) => {
              table.setGlobalFilter('eng')
              const filtered = table.getFilteredRowModel()
              return `auto-eng:${filtered.rows.length}:${filtered.rows[0]?.id ?? 'none'}`
            },
          },

          // 6c. filter_global_keystrokes (5 consecutive realistic typing keystrokes on same table instance)
          {
            name: 'filter_global_keystrokes',
            description: `5 consecutive global filter keystrokes ('e' -> 'en' -> 'eng' -> 'engi' -> 'zzzz') on same table instance (${scaleLabel})`,
            scale100k: { warmup: 1, iterations: 2 },
            beforeEach: () => {
              const table = constructTable({
                features: filterFeatures,
                data: employeeData,
                columns: EMPLOYEE_COLUMNS,
                getRowId: (row) => row.id,
                globalFilterFn: 'includesString',
              })
              table.getCoreRowModel()
              return table
            },
            run: (_ctx, table) => {
              const queries = ['e', 'en', 'eng', 'engi', 'zzzz']
              const counts = new Array(queries.length)
              for (let q = 0; q < queries.length; q++) {
                table.setGlobalFilter(queries[q])
                counts[q] = table.getFilteredRowModel().rows.length
              }
              return `ks:${counts.join(':')}`
            },
          },

          // 6d. filter_global_typing_10char (10-char progressive typing with per-keystroke breakdown)
          {
            name: 'filter_global_typing_10char',
            description: `Simulated 10-char typing ('alice chen' keystrokes #1..#10) with per-keystroke latency breakdown (${scaleLabel})`,
            scale100k: { warmup: 1, iterations: 3 },
            beforeEach: () => {
              const table = constructTable({
                features: filterFeatures,
                data: employeeData,
                columns: EMPLOYEE_COLUMNS,
                getRowId: (row) => row.id,
                globalFilterFn: 'includesString',
              })
              table.getCoreRowModel()
              return table
            },
            run: (_ctx, table) => {
              const term = 'alice chen'
              const perKeystroke = new Array(term.length)
              const counts = new Array(term.length)
              for (let k = 0; k < term.length; k++) {
                const prefix = term.slice(0, k + 1)
                const kt0 = performance.now()
                table.setGlobalFilter(prefix)
                const filtered = table.getFilteredRowModel()
                const kt1 = performance.now()
                const matches = filtered.rows.length
                counts[k] = matches
                perKeystroke[k] = {
                  keystroke: k + 1,
                  prefix,
                  matches,
                  ms: kt1 - kt0,
                }
              }
              return {
                checksum: `type10:${counts.join(':')}`,
                perKeystroke,
              }
            },
          },

          // 7a. facet_unique_and_minmax
          {
            name: 'facet_unique_and_minmax',
            description: `getFacetedRowModel + getFacetedUniqueValues (dept) + getFacetedMinMaxValues (salary) with active region filter (${scaleLabel})`,
            init: () => {
              const table = constructTable({
                features: facetFeatures,
                data: employeeData,
                columns: EMPLOYEE_COLUMNS,
                getRowId: (row) => row.id,
              })
              table.getCoreRowModel()
              return { table }
            },
            beforeEach: (ctx) => {
              // Prime opposite filter first so memos invalidate cleanly for ['NA', 'EU']
              ctx.table.setColumnFilters([{ id: 'region', value: ['LATAM'] }])
              ctx.table.getFilteredRowModel()
              ctx.table.getColumn('department').getFacetedUniqueValues()
              ctx.table.getColumn('salary').getFacetedMinMaxValues()

              ctx.table.setColumnFilters([
                { id: 'region', value: ['NA', 'EU'] },
              ])
              // Prime filteredRowModel so timed section isolates faceting work
              ctx.table.getFilteredRowModel()
              return null
            },
            run: (ctx) => {
              const deptCol = ctx.table.getColumn('department')
              const salaryCol = ctx.table.getColumn('salary')
              const deptFacetModel = deptCol.getFacetedRowModel()
              const uniqueMap = deptCol.getFacetedUniqueValues()
              const salFacetModel = salaryCol.getFacetedRowModel()
              const minMax = salaryCol.getFacetedMinMaxValues()
              return `${deptFacetModel.rows.length}:${uniqueMap.size}:${salFacetModel.rows.length}:${minMax ? `${minMax[0]}-${minMax[1]}` : 'none'}`
            },
          },

          // 7b. facet_self_filter_edit
          {
            name: 'facet_self_filter_edit',
            description: `Editing department's own filter while reading department.getFacetedUniqueValues() with active region filter (${scaleLabel})`,
            init: () => {
              const table = constructTable({
                features: facetFeatures,
                data: employeeData,
                columns: EMPLOYEE_COLUMNS,
                getRowId: (row) => row.id,
              })
              table.getCoreRowModel()
              return { table }
            },
            beforeEach: (ctx) => {
              ctx.table.setColumnFilters([
                { id: 'region', value: ['NA', 'EU'] },
                { id: 'department', value: ['Finance'] },
              ])
              ctx.table.getFilteredRowModel()
              ctx.table.getColumn('department').getFacetedUniqueValues()
              return null
            },
            run: (ctx) => {
              ctx.table.setColumnFilters([
                { id: 'region', value: ['NA', 'EU'] },
                {
                  id: 'department',
                  value: ['Engineering 1', 'Engineering 2'],
                },
              ])
              const filtered = ctx.table.getFilteredRowModel()
              const deptUnique = ctx.table
                .getColumn('department')
                .getFacetedUniqueValues()
              return `${filtered.rows.length}:${deptUnique.size}:${deptUnique.get('Finance') ?? 0}`
            },
          },

          // 8. row_pinning_unpaginated_keep_false
          {
            name: 'row_pinning_unpaginated_keep_false',
            description: `Unpaginated row pinning (keepPinnedRows: false, 50 top + 50 bottom pinned rows across full dataset) (${scaleLabel})`,
            init: () => {
              const topIds = Array.from(
                { length: 50 },
                (_, idx) => `EMP-${Math.floor((idx * rowCount) / 100)}`,
              )
              const bottomIds = Array.from(
                { length: 50 },
                (_, idx) =>
                  `EMP-${rowCount - 1 - Math.floor((idx * rowCount) / 100)}`,
              )
              const table = constructTable({
                features: unpaginatedRowPinFeatures,
                data: employeeData,
                columns: EMPLOYEE_COLUMNS,
                getRowId: (row) => row.id,
                keepPinnedRows: false,
              })
              table.getRowModel()
              return { table, topIds, bottomIds }
            },
            beforeEach: (ctx) => {
              ctx.table.setRowPinning({ top: [], bottom: [] })
              ctx.table.getTopRows()
              ctx.table.getCenterRows()
              ctx.table.getBottomRows()
              return null
            },
            run: (ctx) => {
              ctx.table.setRowPinning({
                top: ctx.topIds,
                bottom: ctx.bottomIds,
              })
              const top = ctx.table.getTopRows()
              const center = ctx.table.getCenterRows()
              const bottom = ctx.table.getBottomRows()
              return `${top.length}:${center.length}:${bottom.length}:${top[0]?.id}:${bottom[bottom.length - 1]?.id}`
            },
          },

          // 9. memo_noop_hit
          {
            name: 'memo_noop_hit',
            description: `1,000 calls to getRowModel() + getHeaderGroups() with unchanged deps + unrelated selection update cache-hit check (${scaleLabel})`,
            init: () => {
              const table = constructTable({
                features: fullFeatures,
                data: employeeData,
                columns: EMPLOYEE_COLUMNS,
                getRowId: (row) => row.id,
                autoResetPageIndex: false,
                autoResetExpanded: false,
                autoResetSorting: false,
                initialState: {
                  columnFilters: [{ id: 'salary', value: [60000, 220000] }],
                  grouping: ['region', 'department'],
                  sorting: [{ id: 'salary', desc: true }],
                  expanded: true,
                  pagination: { pageIndex: 0, pageSize: 50 },
                },
              })
              const coreRef = table.getCoreRowModel()
              const filteredRef = table.getFilteredRowModel()
              const groupedRef = table.getGroupedRowModel()
              const sortedRef = table.getSortedRowModel()
              const finalRef = table.getRowModel()
              const headersRef = table.getHeaderGroups()
              return {
                table,
                coreRef,
                filteredRef,
                groupedRef,
                sortedRef,
                finalRef,
                headersRef,
              }
            },
            beforeEach: (ctx) => {
              ctx.table.setRowSelection({})
              return null
            },
            run: (ctx) => {
              ctx.table.setRowSelection({ 'EMP-0': true })

              let hits = 0
              for (let k = 0; k < 1000; k++) {
                const rm = ctx.table.getRowModel()
                const hg = ctx.table.getHeaderGroups()
                if (rm === ctx.finalRef && hg === ctx.headersRef) {
                  hits++
                }
              }

              if (
                ctx.table.getCoreRowModel() !== ctx.coreRef ||
                ctx.table.getFilteredRowModel() !== ctx.filteredRef ||
                ctx.table.getGroupedRowModel() !== ctx.groupedRef ||
                ctx.table.getSortedRowModel() !== ctx.sortedRef
              ) {
                throw new Error(
                  'memo_noop_hit detected unexpected upstream row model recomputation on unrelated state update!',
                )
              }
              return `hits:${hits}/1000`
            },
          },
        ]
      },
    },

    // Group 2: Wide 50-column dataset benchmarks
    {
      names: ['pinning_wide_50col', 'selection_wide_50col'],
      buildSpecs: () => {
        const wide = generateWideDataset(rowCount, 50, seed)
        return [
          // 10. pinning_wide_50col (500 rows x 50 cols, 10 pinned cols, warmed getRowModel)
          {
            name: 'pinning_wide_50col',
            description: `50-col table: 10 pinned cols (5 start/5 end) + visible/start/center/end cells across 500-row page (warmed row model) + 20 pinned rows (${scaleLabel})`,
            beforeEach: () => {
              const startCols = wide.colKeys.slice(0, 5)
              const endCols = wide.colKeys.slice(45, 50)
              const topRowIds = Array.from(
                { length: 10 },
                (_, idx) => `W-${idx * 3}`,
              )
              const bottomRowIds = Array.from(
                { length: 10 },
                (_, idx) => `W-${rowCount - 1 - idx * 3}`,
              )

              const table = constructTable({
                features: wideFeatures,
                data: wide.rows,
                columns: wide.columns,
                getRowId: (row) => row.id,
                keepPinnedRows: true,
                initialState: {
                  pagination: { pageIndex: 0, pageSize: 500 },
                  columnPinning: { start: startCols, end: endCols },
                  rowPinning: { top: topRowIds, bottom: bottomRowIds },
                },
              })
              // Warm getRowModel() before timing cell & row pinning
              const pageRows = table.getRowModel().rows
              return { table, pageRows }
            },
            run: (_ctx, { table, pageRows }) => {
              let cellCount = 0
              for (let i = 0; i < pageRows.length; i++) {
                const row = pageRows[i]
                cellCount += row.getVisibleCells().length
                cellCount += row.getStartVisibleCells().length
                cellCount += row.getCenterVisibleCells().length
                cellCount += row.getEndVisibleCells().length
              }
              const top = table.getTopRows()
              const center = table.getCenterRows()
              const bottom = table.getBottomRows()
              return `${cellCount}:T(${top.length}/${center.length}/${bottom.length})`
            },
          },

          // 11. selection_wide_50col
          {
            name: 'selection_wide_50col',
            description: `50-col table: toggleAllRowsSelected(true) + getSelectedRowModel() + getIsAllRowsSelected() + toggleAllRowsSelected(false) (${scaleLabel})`,
            beforeEach: () => {
              const table = constructTable({
                features: wideFeatures,
                data: wide.rows,
                columns: wide.columns,
                getRowId: (row) => row.id,
                initialState: {
                  pagination: { pageIndex: 0, pageSize: 50 },
                },
              })
              table.getCoreRowModel()
              return table
            },
            run: (_ctx, table) => {
              table.toggleAllRowsSelected(true)
              const selected = table.getSelectedRowModel()
              const allSelected = table.getIsAllRowsSelected()
              table.toggleAllRowsSelected(false)
              const afterClear = table.getSelectedRowModel()
              return `${selected.flatRows.length}:${allSelected}:${afterClear.flatRows.length}`
            },
          },
        ]
      },
    },

    // Group 3: Irregular 4-level tree dataset benchmarks
    {
      names: [
        'tree_subrows_filter_from_root',
        'tree_subrows_filter_from_leafs',
        'tree_selection_subrows',
      ],
      buildSpecs: () => {
        const tree = generateIrregularTreeDataset(rowCount, seed)
        return [
          // 12a. tree_subrows_filter_from_root
          {
            name: 'tree_subrows_filter_from_root',
            description: `${tree.totalNodes}-node irregular 4-level tree (filterFromLeafRows: false) -> filter -> sort -> expand -> paginate (${scaleLabel})`,
            beforeEach: () => {
              const table = constructTable({
                features: treeFeatures,
                data: tree.roots,
                columns: TREE_COLUMNS,
                getRowId: (row) => row.id,
                getSubRows: (row) =>
                  row.subRows.length ? row.subRows : undefined,
                filterFromLeafRows: false,
                paginateExpandedRows: true,
                initialState: {
                  columnFilters: [
                    { id: 'salary', value: [70000, 180000] },
                    {
                      id: 'department',
                      value: [
                        'Engineering 1',
                        'Engineering 2',
                        'Engineering 10',
                        'Sales 1',
                      ],
                    },
                  ],
                  sorting: [
                    { id: 'department', desc: false },
                    { id: 'salary', desc: true },
                  ],
                  expanded: true,
                  pagination: { pageIndex: 0, pageSize: 100 },
                },
              })
              table.getCoreRowModel()
              return table
            },
            run: (_ctx, table) => {
              const model = table.getRowModel()
              const expanded = table.getExpandedRowModel()
              return `${expanded.rows.length}:${model.rows.length}:${model.rows[0]?.id ?? 'none'}`
            },
          },

          // 12b. tree_subrows_filter_from_leafs
          {
            name: 'tree_subrows_filter_from_leafs',
            description: `${tree.totalNodes}-node irregular 4-level tree (filterFromLeafRows: true) -> filter -> sort -> expand -> paginate (${scaleLabel})`,
            scale100k: { warmup: 1, iterations: 2 },
            beforeEach: () => {
              const table = constructTable({
                features: treeFeatures,
                data: tree.roots,
                columns: TREE_COLUMNS,
                getRowId: (row) => row.id,
                getSubRows: (row) =>
                  row.subRows.length ? row.subRows : undefined,
                filterFromLeafRows: true,
                paginateExpandedRows: true,
                initialState: {
                  columnFilters: [
                    { id: 'salary', value: [70000, 180000] },
                    {
                      id: 'department',
                      value: [
                        'Engineering 1',
                        'Engineering 2',
                        'Engineering 10',
                        'Sales 1',
                      ],
                    },
                  ],
                  sorting: [
                    { id: 'department', desc: false },
                    { id: 'salary', desc: true },
                  ],
                  expanded: true,
                  pagination: { pageIndex: 0, pageSize: 100 },
                },
              })
              table.getCoreRowModel()
              return table
            },
            run: (_ctx, table) => {
              const model = table.getRowModel()
              const expanded = table.getExpandedRowModel()
              return `${expanded.rows.length}:${model.rows.length}:${model.rows[0]?.id ?? 'none'}`
            },
          },

          // 13. tree_selection_subrows
          {
            name: 'tree_selection_subrows',
            description: `${tree.totalNodes}-node expanded tree: toggleAllRowsSelected + partial leaf selection + getIsSomeSelected/getIsAllSubRowsSelected across all expanded rows (${scaleLabel})`,
            init: () => {
              const table = constructTable({
                features: treeSelectionFeatures,
                data: tree.roots,
                columns: TREE_COLUMNS,
                getRowId: (row) => row.id,
                getSubRows: (row) =>
                  row.subRows.length ? row.subRows : undefined,
                initialState: {
                  expanded: true,
                },
              })
              const expandedRows = table.getExpandedRowModel().rows
              // Precompute a deterministic partial leaf selection map (~50% leaves)
              const partialSelection = Object.create(null)
              let leafIdx = 0
              for (let i = 0; i < expandedRows.length; i++) {
                const r = expandedRows[i]
                if (!r.subRows.length) {
                  if (leafIdx % 2 === 0) {
                    partialSelection[r.id] = true
                  }
                  leafIdx++
                }
              }
              return { table, expandedRows, partialSelection }
            },
            beforeEach: (ctx) => {
              ctx.table.setRowSelection({})
              return null
            },
            run: (ctx) => {
              ctx.table.toggleAllRowsSelected(true)
              const allSel = ctx.table.getIsAllRowsSelected()

              // Apply partial selection (fresh copy so memo always recomputes)
              ctx.table.setRowSelection(
                Object.assign(Object.create(null), ctx.partialSelection),
              )

              let someCount = 0
              let allSubCount = 0
              const rows = ctx.expandedRows
              for (let i = 0; i < rows.length; i++) {
                const row = rows[i]
                if (row.getIsSomeSelected()) someCount++
                if (row.getIsAllSubRowsSelected()) allSubCount++
              }
              return `${allSel}:${someCount}:${allSubCount}:${rows.length}`
            },
          },
        ]
      },
    },
  ]
}

// ---------------------------------------------------------------------------
// Formatting & Main Runner
// ---------------------------------------------------------------------------

function formatMarkdownTable(scaleResults) {
  const lines = []
  for (const [scaleLabel, results] of Object.entries(scaleResults)) {
    lines.push(`### Scale: ${scaleLabel}`)
    lines.push('')
    lines.push(
      '| Benchmark | Median (ms) | p95 (ms) | Min (ms) | Ops/s | Heap Delta (MB) | Checksum |',
    )
    lines.push('| --- | ---: | ---: | ---: | ---: | ---: | --- |')
    for (const r of results) {
      lines.push(
        `| \`${r.name}\` | ${r.medianMs.toFixed(3)} | ${r.p95Ms.toFixed(3)} | ${r.minMs.toFixed(3)} | ${r.opsPerSec.toFixed(2)} | ${r.heapDeltaMb.toFixed(3)} | \`${r.checksum}\` |`,
      )
    }
    lines.push('')

    for (const r of results) {
      if (r.extra?.perKeystroke?.length) {
        lines.push(
          `#### Per-Keystroke Latency Breakdown: \`${r.name}\` (${scaleLabel})`,
        )
        lines.push('')
        lines.push(
          '| Keystroke # | Typed Prefix | Matches | Median (ms) | p95 (ms) |',
        )
        lines.push('| ---: | --- | ---: | ---: | ---: |')
        for (const ks of r.extra.perKeystroke) {
          lines.push(
            `| ${ks.keystroke} | \`${ks.prefix}\` | ${ks.matches} | ${ks.medianMs.toFixed(3)} | ${ks.p95Ms.toFixed(3)} |`,
          )
        }
        lines.push('')
      }
    }
  }
  return lines.join('\n')
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))

  if (process.env.NODE_ENV === 'development') {
    console.warn(
      '[WARN] NODE_ENV=development is active! tableMemo debug checks add overhead; run with NODE_ENV=production for accurate production baselines.',
    )
  }

  const scales =
    opts.scale === 'both'
      ? [
          {
            label: '10k',
            rows: 10_000,
            iterations: opts.iters10k,
            warmup: opts.warmup10k,
          },
          {
            label: '100k',
            rows: 100_000,
            iterations: opts.iters100k,
            warmup: opts.warmup100k,
          },
        ]
      : opts.scale === '10k'
        ? [
            {
              label: '10k',
              rows: 10_000,
              iterations: opts.iters10k,
              warmup: opts.warmup10k,
            },
          ]
        : [
            {
              label: '100k',
              rows: 100_000,
              iterations: opts.iters100k,
              warmup: opts.warmup100k,
            },
          ]

  const pkgJsonPath = path.resolve(
    __dirname,
    '../../packages/table-core/package.json',
  )
  const pkgJson = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'))

  const report = {
    meta: {
      package: pkgJson.name,
      version: pkgJson.version,
      timestamp: new Date().toISOString(),
      nodeVersion: process.version,
      nodeEnv: process.env.NODE_ENV ?? '(unset)',
      exposeGc: typeof globalThis.gc === 'function',
      platform: `${os.platform()} ${os.arch()}`,
      cpuModel: os.cpus()[0]?.model ?? 'unknown',
      cpuCount: os.cpus().length,
      seed: opts.seed,
    },
    scales: {},
  }

  console.log(
    `Running @tanstack/table-core v${pkgJson.version} microbenchmarks (NODE_ENV=${report.meta.nodeEnv}, exposeGc=${report.meta.exposeGc}, seed=${opts.seed})`,
  )

  for (const scale of scales) {
    console.log(
      `\n--- Building datasets & running scale=${scale.label} (${scale.rows} rows, warmup=${scale.warmup}, iters=${scale.iterations}) ---`,
    )
    const groups = buildBenchmarkGroups(scale.label, scale.rows, opts.seed)

    const results = []
    for (const group of groups) {
      if (
        opts.filter &&
        !group.names.some((name) => name.includes(opts.filter))
      ) {
        continue
      }
      let specs = group
        .buildSpecs()
        .filter((s) => !opts.filter || s.name.includes(opts.filter))
      for (const spec of specs) {
        const specWarmup =
          opts.warmupOverride !== null
            ? opts.warmupOverride
            : scale.label === '100k' && spec.scale100k
              ? spec.scale100k.warmup
              : scale.warmup
        const specIters =
          opts.itersOverride !== null
            ? opts.itersOverride
            : scale.label === '100k' && spec.scale100k
              ? spec.scale100k.iterations
              : scale.iterations

        const result = await measureBenchmark(spec, {
          warmup: specWarmup,
          iterations: specIters,
        })
        results.push(result)
        console.log(
          `  [${scale.label}] ${result.name.padEnd(36)} median=${result.medianMs.toFixed(3).padStart(9)}ms  p95=${result.p95Ms.toFixed(3).padStart(9)}ms  min=${result.minMs.toFixed(3).padStart(9)}ms  ops/s=${result.opsPerSec.toFixed(2).padStart(9)}  heap=${result.heapDeltaMb.toFixed(2).padStart(7)}MB  [${result.checksum}]`,
        )
        await drainTurn()
        if (typeof globalThis.gc === 'function') {
          globalThis.gc()
        }
      }
      specs = null
      await drainTurn()
      if (typeof globalThis.gc === 'function') {
        globalThis.gc()
      }
    }

    report.scales[scale.label] = results
  }

  const markdown = formatMarkdownTable(report.scales)
  console.log('\n' + markdown)

  if (opts.jsonPath) {
    const absJson = path.resolve(process.cwd(), opts.jsonPath)
    fs.mkdirSync(path.dirname(absJson), { recursive: true })
    fs.writeFileSync(absJson, JSON.stringify(report, null, 2) + '\n', 'utf8')
    console.log(`Wrote JSON benchmark report to ${absJson}`)
  }

  if (opts.mdPath) {
    const absMd = path.resolve(process.cwd(), opts.mdPath)
    fs.mkdirSync(path.dirname(absMd), { recursive: true })
    fs.writeFileSync(absMd, markdown + '\n', 'utf8')
    console.log(`Wrote Markdown benchmark table to ${absMd}`)
  }
}

await main()
