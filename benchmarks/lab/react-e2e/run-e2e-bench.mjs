#!/usr/bin/env node
/**
 * Real-browser Playwright E2E input-to-paint latency benchmark for a 100k-row
 * virtualized React 19 + @tanstack/react-table + @tanstack/react-virtual app.
 *
 * Usage:
 *   node benchmarks/lab/react-e2e/run-e2e-bench.mjs \
 *     --distDir=benchmarks/lab/react-e2e/dist \
 *     --label=ai-lab-140e0a93 \
 *     --runs=3 \
 *     --only=searchAuto,searchExplicit,sorting,grouping,selection,colFilterFacet \
 *     --outJson=benchmarks/lab/react-e2e/results-current.json \
 *     --compare=benchmarks/lab/react-e2e/results-main.json
 *
 * Offline side-by-side comparison of two saved JSON reports:
 *   node benchmarks/lab/react-e2e/run-e2e-bench.mjs \
 *     --compare-files=results-main.json,results-ai-lab.json
 */

import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const EXPECTED_SEARCH_TERM = 'alice chen'
const EXPECTED_100K_COUNTS = [
  100000, 50058, 14475, 4971, 4971, 4971, 234, 234, 234, 234,
]

const EXPECTED_COL_FILTER_DEPT_TERM = 'eng'
const EXPECTED_100K_COL_FILTER_ENABLE = {
  rows: 50200,
  firstRowId: 'EMP-0',
  deptFacetCount: 8,
  deptFacetChecksum:
    'Engineering 1=6146|Engineering 10=6303|Engineering 2=6361|Finance=6198|Operations=6344|Research=6279|Sales 1=6332|Sales 2=6237',
  salaryFacetMinMax: '0..259998',
}
const EXPECTED_100K_COL_FILTER_TYPING = [
  {
    prefix: 'e',
    rows: 50200,
    firstRowId: 'EMP-0',
    deptFacetCount: 8,
    deptFacetChecksum: EXPECTED_100K_COL_FILTER_ENABLE.deptFacetChecksum,
    salaryFacetMinMax: '0..259998',
  },
  {
    prefix: 'en',
    rows: 18810,
    firstRowId: 'EMP-0',
    deptFacetCount: 8,
    deptFacetChecksum: EXPECTED_100K_COL_FILTER_ENABLE.deptFacetChecksum,
    salaryFacetMinMax: '0..259997',
  },
  {
    prefix: 'eng',
    rows: 18810,
    firstRowId: 'EMP-0',
    deptFacetCount: 8,
    deptFacetChecksum: EXPECTED_100K_COL_FILTER_ENABLE.deptFacetChecksum,
    salaryFacetMinMax: '0..259997',
  },
]

const DEFAULT_SCENARIOS = [
  'searchAuto',
  'searchExplicit',
  'sorting',
  'grouping',
  'selection',
  'colFilterFacet',
]

const ALL_SCENARIOS = [
  ...DEFAULT_SCENARIOS,
  'scroll1m',
  'pin1m',
  'select1m',
  'sort1m',
  'filter1m',
]

const SCENARIO_ALIASES = {
  searchauto: ['searchAuto'],
  search_auto: ['searchAuto'],
  'search-auto': ['searchAuto'],
  searchexplicit: ['searchExplicit'],
  search_explicit: ['searchExplicit'],
  'search-explicit': ['searchExplicit'],
  search: ['searchAuto', 'searchExplicit'],
  sorting: ['sorting'],
  sort: ['sorting'],
  grouping: ['grouping'],
  group: ['grouping'],
  selection: ['selection'],
  select: ['selection'],
  rowselection: ['selection'],
  row_selection: ['selection'],
  'row-selection': ['selection'],
  colfilterfacet: ['colFilterFacet'],
  col_filter_facet: ['colFilterFacet'],
  'col-filter-facet': ['colFilterFacet'],
  colfilter: ['colFilterFacet'],
  col_filter: ['colFilterFacet'],
  'col-filter': ['colFilterFacet'],
  columnfilter: ['colFilterFacet'],
  facet: ['colFilterFacet'],
  facets: ['colFilterFacet'],
  scroll1m: ['scroll1m'],
  scroll_1m: ['scroll1m'],
  'scroll-1m': ['scroll1m'],
  scroll: ['scroll1m'],
  pin1m: ['pin1m'],
  pin_1m: ['pin1m'],
  'pin-1m': ['pin1m'],
  rowpin1m: ['pin1m'],
  select1m: ['select1m'],
  select_1m: ['select1m'],
  'select-1m': ['select1m'],
  rowselect1m: ['select1m'],
  sort1m: ['sort1m'],
  sort_1m: ['sort1m'],
  'sort-1m': ['sort1m'],
  rowsort1m: ['sort1m'],
  filter1m: ['filter1m'],
  filter_1m: ['filter1m'],
  'filter-1m': ['filter1m'],
  search1m: ['filter1m'],
}

// ---------------------------------------------------------------------------
// CLI Arguments
// ---------------------------------------------------------------------------

function parseOnlyScenarios(raw) {
  const selected = new Set()
  const tokens = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)

  for (const token of tokens) {
    const mapped = SCENARIO_ALIASES[token.toLowerCase()]
    if (!mapped) {
      throw new Error(
        `Unknown scenario "${token}" in --only. Valid scenarios: ${ALL_SCENARIOS.join(', ')}`,
      )
    }
    for (const key of mapped) {
      selected.add(key)
    }
  }

  if (selected.size === 0) {
    throw new Error(
      `--only produced an empty scenario set. Valid scenarios: ${ALL_SCENARIOS.join(', ')}`,
    )
  }

  return selected
}

function parseArgs(argv) {
  const opts = {
    distDir: path.resolve(__dirname, 'dist'),
    label: 'current',
    outPath: null,
    runs: 3,
    runsExplicit: false,
    warmup: 1,
    warmupExplicit: false,
    rows: 100_000,
    rowsExplicit: false,
    scrollTargetRows: 40_000,
    scrollStepRows: 30,
    seed: 20260401,
    seedExplicit: false,
    onlyScenarios: new Set(DEFAULT_SCENARIOS),
    comparePath: null,
    compareFiles: null,
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    let flag = arg
    let value = null
    const eqIdx = arg.indexOf('=')
    if (eqIdx !== -1) {
      flag = arg.slice(0, eqIdx)
      value = arg.slice(eqIdx + 1)
    } else if (arg.startsWith('--') && i + 1 < argv.length) {
      value = argv[i + 1]
      i++
    }

    if (value === null) continue

    if (flag === '--dist' || flag === '--distDir' || flag === '--dist-dir') {
      opts.distDir = path.resolve(value)
    } else if (flag === '--label') {
      opts.label = value
    } else if (flag === '--out' || flag === '--outJson' || flag === '--out-json') {
      opts.outPath = path.resolve(value)
    } else if (flag === '--runs') {
      const n = Number.parseInt(value, 10)
      if (Number.isFinite(n) && n > 0) {
        opts.runs = n
        opts.runsExplicit = true
      }
    } else if (flag === '--warmup') {
      const n = Number.parseInt(value, 10)
      if (Number.isFinite(n) && n >= 0) {
        opts.warmup = n
        opts.warmupExplicit = true
      }
    } else if (flag === '--rows') {
      const n = Number.parseInt(value, 10)
      if (Number.isFinite(n) && n > 0) {
        opts.rows = n
        opts.rowsExplicit = true
      }
    } else if (
      flag === '--scrollRows' ||
      flag === '--scroll-rows' ||
      flag === '--scrollTargetRows'
    ) {
      const n = Number.parseInt(value, 10)
      if (Number.isFinite(n) && n > 0) opts.scrollTargetRows = n
    } else if (flag === '--scrollStep' || flag === '--scroll-step') {
      const n = Number.parseInt(value, 10)
      if (Number.isFinite(n) && n > 0) opts.scrollStepRows = n
    } else if (flag === '--seed') {
      const n = Number.parseInt(value, 10)
      if (Number.isFinite(n)) {
        opts.seed = n
        opts.seedExplicit = true
      }
    } else if (flag === '--only') {
      opts.onlyScenarios = parseOnlyScenarios(value)
    } else if (flag === '--mode') {
      const m = value.trim().toLowerCase()
      if (m === 'default') {
        opts.onlyScenarios = new Set(DEFAULT_SCENARIOS)
      } else {
        opts.onlyScenarios = parseOnlyScenarios(m)
      }
    } else if (flag === '--compare') {
      opts.comparePath = path.resolve(value)
    } else if (flag === '--compare-files' || flag === '--compareFiles') {
      const parts = value
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean)
      if (parts.length !== 2) {
        throw new Error(
          '--compare-files expects exactly two comma-separated paths: base.json,head.json',
        )
      }
      opts.compareFiles = [path.resolve(parts[0]), path.resolve(parts[1])]
    }
  }

  // When running ONLY scroll1m, pin1m, select1m, or sort1m without explicit --rows/--runs/--warmup,
  // default to 1,000,000 rows and 1 full run (0 warmup) for brisk runtime.
  const onlyScroll1m =
    opts.onlyScenarios.size === 1 && opts.onlyScenarios.has('scroll1m')
  const onlyPin1m =
    opts.onlyScenarios.size === 1 && opts.onlyScenarios.has('pin1m')
  const onlySelect1m =
    opts.onlyScenarios.size === 1 && opts.onlyScenarios.has('select1m')
  const onlySort1m =
    opts.onlyScenarios.size === 1 && opts.onlyScenarios.has('sort1m')
  const onlyFilter1m =
    opts.onlyScenarios.size === 1 && opts.onlyScenarios.has('filter1m')
  if (onlyScroll1m || onlyPin1m || onlySelect1m || onlySort1m || onlyFilter1m) {
    if (!opts.rowsExplicit) opts.rows = 1_000_000
    if (!opts.runsExplicit) opts.runs = 1
    if (!opts.warmupExplicit) opts.warmup = 0
  }
  if (
    (onlyPin1m || onlySelect1m || onlySort1m || onlyFilter1m) &&
    !opts.seedExplicit
  ) {
    opts.seed = 42
  }

  return opts
}

// ---------------------------------------------------------------------------
// Statistics Helpers
// ---------------------------------------------------------------------------

function median(values) {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid]
}

function percentile(values, p) {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  )
  return sorted[idx]
}

function summarize(samples) {
  const inputToPaint = samples.map((s) => s.inputToPaintMs)
  const commit = samples.map((s) => s.commitMs)
  const rowModel = samples.map((s) => s.rowModelMs ?? 0)
  const cellEval = samples.map((s) => s.cellEvalMs ?? 0)
  const action = samples.map((s) => s.actionMs ?? 0)
  const selection = samples.map((s) => s.selectionMs ?? 0)
  const facet = samples.map((s) => s.facetMs ?? 0)
  const tableCore = samples.map((s) => s.tableCoreMs ?? 0)
  const reactVirtual = samples.map((s) => s.reactVirtualMs ?? 0)
  const browserPaint = samples.map((s) => s.browserPaintMs ?? 0)
  return {
    runs: samples.length,
    medianPaintMs: round2(median(inputToPaint)),
    p95PaintMs: round2(percentile(inputToPaint, 95)),
    medianCommitMs: round2(median(commit)),
    p95CommitMs: round2(percentile(commit, 95)),
    medianRowModelMs: round2(median(rowModel)),
    medianCellEvalMs: round2(median(cellEval)),
    medianActionMs: round2(median(action)),
    medianSelectionMs: round2(median(selection)),
    medianFacetMs: round2(median(facet)),
    medianTableCoreMs: round2(median(tableCore)),
    p95TableCoreMs: round2(percentile(tableCore, 95)),
    medianReactVirtualMs: round2(median(reactVirtual)),
    p95ReactVirtualMs: round2(percentile(reactVirtual, 95)),
    medianBrowserPaintMs: round2(median(browserPaint)),
    p95BrowserPaintMs: round2(percentile(browserPaint, 95)),
    rawPaintMs: inputToPaint.map(round2),
    rawCommitMs: commit.map(round2),
    rawTableCoreMs: tableCore.map(round2),
    rawReactVirtualMs: reactVirtual.map(round2),
    rawBrowserPaintMs: browserPaint.map(round2),
  }
}

function round2(n) {
  return Math.round(n * 100) / 100
}

// ---------------------------------------------------------------------------
// In-Process Static HTTP Server (Closed Strictly in finally)
// ---------------------------------------------------------------------------

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
}

async function startStaticServer(distDir) {
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    throw new Error(
      `Missing built app at ${path.join(distDir, 'index.html')}. Build with Vite first.`,
    )
  }

  const resolvedDist = path.resolve(distDir)

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1')
    let relPath = decodeURIComponent(reqUrl.pathname)
    if (relPath === '/favicon.ico') {
      res.writeHead(204)
      res.end()
      return
    }
    if (relPath === '/' || relPath === '') {
      relPath = '/index.html'
    }
    const candidate = path.resolve(resolvedDist, `.${relPath}`)
    if (
      candidate !== resolvedDist &&
      !candidate.startsWith(`${resolvedDist}${path.sep}`)
    ) {
      res.writeHead(403)
      res.end('Forbidden')
      return
    }
    fs.readFile(candidate, (err, content) => {
      if (err) {
        res.writeHead(404)
        res.end('Not Found')
        return
      }
      const ext = path.extname(candidate).toLowerCase()
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
        'Cache-Control': 'no-store',
      })
      res.end(content)
    })
  })

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })

  const addr = server.address()
  const port = typeof addr === 'object' && addr ? addr.port : 0
  return { server, baseUrl: `http://127.0.0.1:${port}` }
}

async function closeStaticServer(server) {
  if (!server) return
  await new Promise((resolve) => {
    server.close(() => resolve())
    server.closeAllConnections?.()
  })
}

// ---------------------------------------------------------------------------
// Playwright Interaction Measurement Helpers
// ---------------------------------------------------------------------------

async function loadFreshPage(page, url, expectedRows) {
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.getByTestId('app-ready').waitFor({ state: 'visible', timeout: 60_000 })
  await page.waitForFunction(
    (expected) => {
      const el = document.querySelector('[data-testid="row-count"]')
      const domEl = document.querySelector('[data-testid="rendered-dom-rows"]')
      const m = window.__perfMarks
      return (
        el?.textContent === String(expected) &&
        Number(domEl?.textContent ?? 0) > 0 &&
        Number(domEl?.textContent ?? 999) < 60 &&
        m &&
        m.paintSeq === m.commitSeq &&
        m.commitSeq > 0
      )
    },
    expectedRows,
    { timeout: 60_000 },
  )
}

async function readDomSnapshot(page) {
  return page.evaluate(() => {
    const getText = (id) =>
      document.querySelector(`[data-testid="${id}"]`)?.textContent ?? ''
    const visibleRowIds = Array.from(
      document.querySelectorAll('[data-testid="table-row"]'),
    ).map((el) => el.getAttribute('data-row-id') ?? '')
    const headerCheckbox = document.querySelector(
      '[data-testid="select-all-checkbox"]',
    )
    const rowCheckboxes = Array.from(
      document.querySelectorAll('[data-testid="row-select-checkbox"]'),
    )
    const deptFacetEl = document.querySelector(
      '[data-testid="dept-facet-count"]',
    )
    return {
      rowCount: Number(getText('row-count')),
      firstRowId: getText('first-row-id'),
      renderedDomRows: Number(getText('rendered-dom-rows')),
      selectedCount: Number(getText('selected-count') || 0),
      headerSelectChecked: Boolean(headerCheckbox?.checked),
      visibleRowCheckboxCount: rowCheckboxes.length,
      visibleRowCheckedCount: rowCheckboxes.filter((el) => el.checked).length,
      facetBarVisible: Boolean(
        document.querySelector('[data-testid="facet-bar"]'),
      ),
      deptFilterValue: getText('dept-filter-value'),
      salaryFilterValue: getText('salary-filter-value'),
      deptFacetCount: Number(deptFacetEl?.textContent || 0),
      deptFacetChecksum:
        deptFacetEl?.getAttribute('data-facet-checksum') ?? '',
      salaryFacetMinMax: getText('salary-facet-minmax'),
      filterMode: getText('filter-mode'),
      query: getText('global-filter-value'),
      sortState: getText('sort-state'),
      groupState: getText('group-state'),
      expandedState: getText('expanded-state'),
      visibleRowIds,
    }
  })
}

async function measureInteraction(page, actionFn, verifyDomFn) {
  const prevSeq = await page.evaluate(() => {
    const m = window.__perfMarks
    m.inputStart = 0
    m.commitEnd = 0
    m.paintEnd = 0
    m.rowModelMs = 0
    m.cellEvalMs = 0
    m.actionMs = 0
    m.selectionMs = 0
    m.facetMs = 0
    m.tableCoreMs = 0
    return m.commitSeq
  })

  await actionFn()
  await verifyDomFn()

  await page.waitForFunction(
    (pSeq) => {
      const m = window.__perfMarks
      return (
        m.commitSeq > pSeq &&
        m.paintSeq === m.commitSeq &&
        m.inputStart > 0 &&
        m.commitEnd >= m.inputStart &&
        m.paintEnd >= m.commitEnd
      )
    },
    prevSeq,
    { timeout: 60_000 },
  )

  const marks = await page.evaluate(() => ({
    inputStart: window.__perfMarks.inputStart,
    commitEnd: window.__perfMarks.commitEnd,
    paintEnd: window.__perfMarks.paintEnd,
    rowModelMs: window.__perfMarks.rowModelMs ?? 0,
    cellEvalMs: window.__perfMarks.cellEvalMs ?? 0,
    actionMs: window.__perfMarks.actionMs ?? 0,
    selectionMs: window.__perfMarks.selectionMs ?? 0,
    facetMs: window.__perfMarks.facetMs ?? 0,
    tableCoreMs: window.__perfMarks.tableCoreMs ?? 0,
  }))

  const snapshot = await readDomSnapshot(page)
  if (
    snapshot.visibleRowIds.length <= 0 ||
    snapshot.visibleRowIds.length >= 60 ||
    snapshot.visibleRowIds.length !== snapshot.renderedDomRows
  ) {
    throw new Error(
      `Virtualization check failed: visibleRowIds=${snapshot.visibleRowIds.length}, renderedDomRows=${snapshot.renderedDomRows} (expected > 0, < 60, and equal)`,
    )
  }
  if (snapshot.visibleRowIds[0] !== snapshot.firstRowId) {
    throw new Error(
      `DOM first-row mismatch: visibleRowIds[0]="${snapshot.visibleRowIds[0]}" vs firstRowId="${snapshot.firstRowId}"`,
    )
  }

  const commitMs = marks.commitEnd - marks.inputStart
  const inputToPaintMs = marks.paintEnd - marks.inputStart
  const rowModelMs = marks.rowModelMs
  const cellEvalMs = marks.cellEvalMs
  const actionMs = marks.actionMs
  const selectionMs = marks.selectionMs
  const facetMs = marks.facetMs
  const tableCoreMs = marks.tableCoreMs
  const reactVirtualMs = Math.max(0, commitMs - tableCoreMs)
  const browserPaintMs = Math.max(0, inputToPaintMs - commitMs)

  return {
    commitMs,
    inputToPaintMs,
    rowModelMs,
    cellEvalMs,
    actionMs,
    selectionMs,
    facetMs,
    tableCoreMs,
    reactVirtualMs,
    browserPaintMs,
    snapshot,
  }
}

// ---------------------------------------------------------------------------
// Scenario Runners
// ---------------------------------------------------------------------------

async function runSearchScenario(page, url, opts, explicitMode) {
  await loadFreshPage(page, url, opts.rows)

  if (explicitMode) {
    await page.getByTestId('toggle-auto-filter').click()
    await page.waitForFunction(
      () => {
        const mode = document.querySelector(
          '[data-testid="filter-mode"]',
        )?.textContent
        const domRows = Number(
          document.querySelector('[data-testid="rendered-dom-rows"]')
            ?.textContent ?? 0,
        )
        return (
          mode === 'explicit' &&
          domRows > 0 &&
          domRows < 60 &&
          window.__perfMarks.paintSeq === window.__perfMarks.commitSeq
        )
      },
      undefined,
      { timeout: 30_000 },
    )
  }

  const searchInput = page.getByTestId('global-search')
  await searchInput.click()

  const perKeystroke = []
  let totalPaintMs = 0
  let totalCommitMs = 0
  let totalRowModelMs = 0
  let totalCellEvalMs = 0
  let totalTableCoreMs = 0
  let totalReactVirtualMs = 0
  let totalBrowserPaintMs = 0

  for (let i = 0; i < EXPECTED_SEARCH_TERM.length; i++) {
    const ch = EXPECTED_SEARCH_TERM[i]
    const expectedPrefix = EXPECTED_SEARCH_TERM.slice(0, i + 1)
    const keyName = ch === ' ' ? 'Space' : ch
    const expectedCount =
      opts.rows === 100_000 && opts.seed === 20260401
        ? EXPECTED_100K_COUNTS[i]
        : null

    const result = await measureInteraction(
      page,
      () => page.keyboard.press(keyName),
      async () => {
        await page.waitForFunction(
          ({ prefix, count }) => {
            const q = document.querySelector(
              '[data-testid="global-filter-value"]',
            )?.textContent
            const rc = Number(
              document.querySelector('[data-testid="row-count"]')?.textContent,
            )
            if (q !== prefix) return false
            if (count !== null && rc !== count) return false
            return true
          },
          { prefix: expectedPrefix, count: expectedCount },
          { timeout: 60_000 },
        )
      },
    )

    totalPaintMs += result.inputToPaintMs
    totalCommitMs += result.commitMs
    totalRowModelMs += result.rowModelMs
    totalCellEvalMs += result.cellEvalMs
    totalTableCoreMs += result.tableCoreMs
    totalReactVirtualMs += result.reactVirtualMs
    totalBrowserPaintMs += result.browserPaintMs
    perKeystroke.push({
      keystroke: i + 1,
      char: ch,
      prefix: expectedPrefix,
      matchedRows: result.snapshot.rowCount,
      firstRowId: result.snapshot.firstRowId,
      renderedDomRows: result.snapshot.renderedDomRows,
      commitMs: result.commitMs,
      inputToPaintMs: result.inputToPaintMs,
      rowModelMs: result.rowModelMs,
      cellEvalMs: result.cellEvalMs,
      tableCoreMs: result.tableCoreMs,
      reactVirtualMs: result.reactVirtualMs,
      browserPaintMs: result.browserPaintMs,
    })
  }

  const worstKey = perKeystroke.reduce((a, b) =>
    b.inputToPaintMs > a.inputToPaintMs ? b : a,
  )

  return {
    perKeystroke,
    total: {
      commitMs: totalCommitMs,
      inputToPaintMs: totalPaintMs,
      rowModelMs: totalRowModelMs,
      cellEvalMs: totalCellEvalMs,
      tableCoreMs: totalTableCoreMs,
      reactVirtualMs: totalReactVirtualMs,
      browserPaintMs: totalBrowserPaintMs,
    },
    worstKeystroke: {
      keystroke: worstKey.keystroke,
      prefix: worstKey.prefix,
      commitMs: worstKey.commitMs,
      inputToPaintMs: worstKey.inputToPaintMs,
      rowModelMs: worstKey.rowModelMs,
      cellEvalMs: worstKey.cellEvalMs,
      tableCoreMs: worstKey.tableCoreMs,
      reactVirtualMs: worstKey.reactVirtualMs,
      browserPaintMs: worstKey.browserPaintMs,
    },
  }
}

async function runSortingScenario(page, url, opts) {
  await loadFreshPage(page, url, opts.rows)
  const initialSnap = await readDomSnapshot(page)

  // 1. Cold alphanumeric asc on 'name'
  const sortNameColdAsc = await measureInteraction(
    page,
    () => page.getByTestId('header-name').click(),
    async () => {
      await page.waitForFunction(
        ({ expectedRows, initialFirst }) => {
          const s = document.querySelector(
            '[data-testid="sort-state"]',
          )?.textContent
          const rc = Number(
            document.querySelector('[data-testid="row-count"]')?.textContent,
          )
          const first = document.querySelector(
            '[data-testid="first-row-id"]',
          )?.textContent
          return (
            s === '[{"id":"name","desc":false}]' &&
            rc === expectedRows &&
            first !== initialFirst
          )
        },
        { expectedRows: opts.rows, initialFirst: initialSnap.firstRowId },
        { timeout: 60_000 },
      )
    },
  )
  if (sortNameColdAsc.snapshot.firstRowId === initialSnap.firstRowId) {
    throw new Error(
      `sort_name_cold_asc did not reorder first row (still "${initialSnap.firstRowId}")`,
    )
  }

  // 2. Warm direction toggle desc on 'name'
  const sortNameWarmDesc = await measureInteraction(
    page,
    () => page.getByTestId('header-name').click(),
    async () => {
      await page.waitForFunction(
        (prevFirst) => {
          const s = document.querySelector(
            '[data-testid="sort-state"]',
          )?.textContent
          const first = document.querySelector(
            '[data-testid="first-row-id"]',
          )?.textContent
          return s === '[{"id":"name","desc":true}]' && first !== prevFirst
        },
        sortNameColdAsc.snapshot.firstRowId,
        { timeout: 60_000 },
      )
    },
  )

  // Reset before 3-column Shift+Click sort
  await page.getByTestId('reset-all').click()
  await page.waitForFunction(
    (origFirst) =>
      document.querySelector('[data-testid="sort-state"]')?.textContent ===
        '[]' &&
      document.querySelector('[data-testid="first-row-id"]')?.textContent ===
        origFirst &&
      window.__perfMarks.paintSeq === window.__perfMarks.commitSeq,
    initialSnap.firstRowId,
    { timeout: 30_000 },
  )

  // 3a. Click 'department'
  const multiStep1 = await measureInteraction(
    page,
    () => page.getByTestId('header-department').click(),
    async () => {
      await page.waitForFunction(
        (initialFirst) => {
          const raw =
            document.querySelector('[data-testid="sort-state"]')?.textContent ??
            '[]'
          const parsed = JSON.parse(raw)
          const first = document.querySelector(
            '[data-testid="first-row-id"]',
          )?.textContent
          return (
            parsed.length === 1 &&
            parsed[0].id === 'department' &&
            first !== initialFirst
          )
        },
        initialSnap.firstRowId,
        { timeout: 60_000 },
      )
    },
  )
  if (multiStep1.snapshot.firstRowId === initialSnap.firstRowId) {
    throw new Error(
      `sort_multi_step1_dept did not reorder first row (still "${initialSnap.firstRowId}")`,
    )
  }

  // 3b. Shift+Click 'salary'
  const multiStep2 = await measureInteraction(
    page,
    () => page.getByTestId('header-salary').click({ modifiers: ['Shift'] }),
    async () => {
      await page.waitForFunction(
        () => {
          const raw =
            document.querySelector('[data-testid="sort-state"]')?.textContent ??
            '[]'
          const parsed = JSON.parse(raw)
          return (
            parsed.length === 2 &&
            parsed[0].id === 'department' &&
            parsed[1].id === 'salary'
          )
        },
        undefined,
        { timeout: 60_000 },
      )
    },
  )

  // 3c. Shift+Click 'name'
  const multiStep3 = await measureInteraction(
    page,
    () => page.getByTestId('header-name').click({ modifiers: ['Shift'] }),
    async () => {
      await page.waitForFunction(
        () => {
          const raw =
            document.querySelector('[data-testid="sort-state"]')?.textContent ??
            '[]'
          const parsed = JSON.parse(raw)
          return (
            parsed.length === 3 &&
            parsed[0].id === 'department' &&
            parsed[1].id === 'salary' &&
            parsed[2].id === 'name'
          )
        },
        undefined,
        { timeout: 60_000 },
      )
    },
  )

  // Reset before cold datetime sort
  await page.getByTestId('reset-all').click()
  await page.waitForFunction(
    (origFirst) =>
      document.querySelector('[data-testid="sort-state"]')?.textContent ===
        '[]' &&
      document.querySelector('[data-testid="first-row-id"]')?.textContent ===
        origFirst &&
      window.__perfMarks.paintSeq === window.__perfMarks.commitSeq,
    initialSnap.firstRowId,
    { timeout: 30_000 },
  )

  // 4. Cold datetime sort on 'createdAt'
  const sortDatetimeCold = await measureInteraction(
    page,
    () => page.getByTestId('header-createdAt').click(),
    async () => {
      await page.waitForFunction(
        ({ expectedRows, initialFirst }) => {
          const raw =
            document.querySelector('[data-testid="sort-state"]')?.textContent ??
            '[]'
          const parsed = JSON.parse(raw)
          const rc = Number(
            document.querySelector('[data-testid="row-count"]')?.textContent,
          )
          const first = document.querySelector(
            '[data-testid="first-row-id"]',
          )?.textContent
          return (
            parsed.length === 1 &&
            parsed[0].id === 'createdAt' &&
            rc === expectedRows &&
            first !== initialFirst
          )
        },
        { expectedRows: opts.rows, initialFirst: initialSnap.firstRowId },
        { timeout: 60_000 },
      )
    },
  )
  if (sortDatetimeCold.snapshot.firstRowId === initialSnap.firstRowId) {
    throw new Error(
      `sort_datetime_cold did not reorder first row (still "${initialSnap.firstRowId}")`,
    )
  }

  return {
    sort_name_cold_asc: sortNameColdAsc,
    sort_name_warm_desc: sortNameWarmDesc,
    sort_multi_step1_dept: multiStep1,
    sort_multi_step2_salary: multiStep2,
    sort_multi_step3_name: multiStep3,
    sort_multi_3col_total: {
      commitMs:
        multiStep1.commitMs + multiStep2.commitMs + multiStep3.commitMs,
      inputToPaintMs:
        multiStep1.inputToPaintMs +
        multiStep2.inputToPaintMs +
        multiStep3.inputToPaintMs,
      rowModelMs:
        multiStep1.rowModelMs + multiStep2.rowModelMs + multiStep3.rowModelMs,
      cellEvalMs:
        multiStep1.cellEvalMs + multiStep2.cellEvalMs + multiStep3.cellEvalMs,
      tableCoreMs:
        multiStep1.tableCoreMs +
        multiStep2.tableCoreMs +
        multiStep3.tableCoreMs,
      reactVirtualMs:
        multiStep1.reactVirtualMs +
        multiStep2.reactVirtualMs +
        multiStep3.reactVirtualMs,
      browserPaintMs:
        multiStep1.browserPaintMs +
        multiStep2.browserPaintMs +
        multiStep3.browserPaintMs,
      snapshot: multiStep3.snapshot,
    },
    sort_datetime_cold: sortDatetimeCold,
  }
}

async function runGroupingScenario(page, url, opts) {
  await loadFreshPage(page, url, opts.rows)

  // 1. Enable 3-level grouping (region -> department -> role + 8 rendered aggregations)
  const enableGroup = await measureInteraction(
    page,
    () => page.getByTestId('toggle-group-3level').click(),
    async () => {
      await page.waitForFunction(
        () => {
          const gs = document.querySelector(
            '[data-testid="group-state"]',
          )?.textContent
          const rc = Number(
            document.querySelector('[data-testid="row-count"]')?.textContent,
          )
          const firstRow = document.querySelector('[data-testid="table-row"]')
          const aggCells = firstRow
            ? firstRow.querySelectorAll('td[data-aggregated="1"]')
            : []
          const hasAggText = Array.from(aggCells).some(
            (td) => (td.textContent ?? '').trim().length > 0,
          )
          return gs === 'region,department,role' && rc === 5 && hasAggText
        },
        undefined,
        { timeout: 60_000 },
      )
    },
  )

  const firstRegionId = enableGroup.snapshot.firstRowId
  if (!firstRegionId.startsWith('region:')) {
    throw new Error(`Expected region group row, got "${firstRegionId}"`)
  }

  // 2. Expand level 0 (region -> reveals 8 departments => 5 + 8 = 13 rows)
  const expandLevel0 = await measureInteraction(
    page,
    () => page.getByTestId(`expand-btn-${firstRegionId}`).click(),
    async () => {
      await page.waitForFunction(
        (regionId) => {
          const rc = Number(
            document.querySelector('[data-testid="row-count"]')?.textContent,
          )
          const rows = document.querySelectorAll('[data-testid="table-row"]')
          const secondId = rows[1]?.getAttribute('data-row-id') ?? ''
          return rc === 13 && secondId.startsWith(`${regionId}>department:`)
        },
        firstRegionId,
        { timeout: 60_000 },
      )
    },
  )

  const firstDeptId = expandLevel0.snapshot.visibleRowIds[1]

  // 3. Expand level 1 (department -> reveals 10 roles => 13 + 10 = 23 rows)
  const expandLevel1 = await measureInteraction(
    page,
    () => page.getByTestId(`expand-btn-${firstDeptId}`).click(),
    async () => {
      await page.waitForFunction(
        (deptId) => {
          const rc = Number(
            document.querySelector('[data-testid="row-count"]')?.textContent,
          )
          const rows = document.querySelectorAll('[data-testid="table-row"]')
          const thirdId = rows[2]?.getAttribute('data-row-id') ?? ''
          return rc === 23 && thirdId.startsWith(`${deptId}>role:`)
        },
        firstDeptId,
        { timeout: 60_000 },
      )
    },
  )

  const firstRoleId = expandLevel1.snapshot.visibleRowIds[2]

  // 4. Expand level 2 (role -> reveals virtualized employee leaf rows => > 23 rows)
  const expandLevel2 = await measureInteraction(
    page,
    () => page.getByTestId(`expand-btn-${firstRoleId}`).click(),
    async () => {
      await page.waitForFunction(
        () => {
          const rc = Number(
            document.querySelector('[data-testid="row-count"]')?.textContent,
          )
          const rows = document.querySelectorAll('[data-testid="table-row"]')
          const fourthId = rows[3]?.getAttribute('data-row-id') ?? ''
          return rc > 23 && fourthId.startsWith('EMP-')
        },
        undefined,
        { timeout: 60_000 },
      )
    },
  )

  // 5. Collapse level 0 (region -> returns to 5 rows)
  const collapseLevel0 = await measureInteraction(
    page,
    () => page.getByTestId(`expand-btn-${firstRegionId}`).click(),
    async () => {
      await page.waitForFunction(
        () => {
          const rc = Number(
            document.querySelector('[data-testid="row-count"]')?.textContent,
          )
          return rc === 5
        },
        undefined,
        { timeout: 60_000 },
      )
    },
  )

  return {
    group_3level_enable: enableGroup,
    group_expand_level0: expandLevel0,
    group_expand_level1: expandLevel1,
    group_expand_level2: expandLevel2,
    group_collapse_level0: collapseLevel0,
    verifiedIds: {
      firstRegionId,
      firstDeptId,
      firstRoleId,
      expandedLeafCount: expandLevel2.snapshot.rowCount - 23,
    },
  }
}

async function runSelectionScenario(page, url, opts) {
  await loadFreshPage(page, url, opts.rows)

  const initSnap = await readDomSnapshot(page)
  if (
    initSnap.selectedCount !== 0 ||
    initSnap.headerSelectChecked !== false ||
    initSnap.visibleRowCheckedCount !== 0 ||
    initSnap.visibleRowCheckboxCount !== initSnap.renderedDomRows
  ) {
    throw new Error(
      `Initial selection state check failed: selectedCount=${initSnap.selectedCount}, headerChecked=${initSnap.headerSelectChecked}, visibleChecked=${initSnap.visibleRowCheckedCount}/${initSnap.visibleRowCheckboxCount}`,
    )
  }

  // 1. Select All 100k rows via header checkbox
  const selectAll = await measureInteraction(
    page,
    () => page.getByTestId('select-all-checkbox').click(),
    async () => {
      await page.waitForFunction(
        (expectedRows) => {
          const countEl = document.querySelector(
            '[data-testid="selected-count"]',
          )
          const headerCb = document.querySelector(
            '[data-testid="select-all-checkbox"]',
          )
          const rowCbs = Array.from(
            document.querySelectorAll('[data-testid="row-select-checkbox"]'),
          )
          return (
            countEl?.textContent === String(expectedRows) &&
            headerCb?.checked === true &&
            rowCbs.length > 0 &&
            rowCbs.every((cb) => cb.checked === true)
          )
        },
        opts.rows,
        { timeout: 60_000 },
      )
    },
  )

  if (
    selectAll.snapshot.selectedCount !== opts.rows ||
    selectAll.snapshot.headerSelectChecked !== true ||
    selectAll.snapshot.visibleRowCheckedCount !==
      selectAll.snapshot.renderedDomRows
  ) {
    throw new Error(
      `selection_select_all_100k verification failed: selectedCount=${selectAll.snapshot.selectedCount}, headerChecked=${selectAll.snapshot.headerSelectChecked}, visibleChecked=${selectAll.snapshot.visibleRowCheckedCount}/${selectAll.snapshot.renderedDomRows}`,
    )
  }

  // 2. Deselect All 100k rows via header checkbox
  const deselectAll = await measureInteraction(
    page,
    () => page.getByTestId('select-all-checkbox').click(),
    async () => {
      await page.waitForFunction(
        () => {
          const countEl = document.querySelector(
            '[data-testid="selected-count"]',
          )
          const headerCb = document.querySelector(
            '[data-testid="select-all-checkbox"]',
          )
          const rowCbs = Array.from(
            document.querySelectorAll('[data-testid="row-select-checkbox"]'),
          )
          return (
            countEl?.textContent === '0' &&
            headerCb?.checked === false &&
            rowCbs.length > 0 &&
            rowCbs.every((cb) => cb.checked === false)
          )
        },
        undefined,
        { timeout: 60_000 },
      )
    },
  )

  if (
    deselectAll.snapshot.selectedCount !== 0 ||
    deselectAll.snapshot.headerSelectChecked !== false ||
    deselectAll.snapshot.visibleRowCheckedCount !== 0
  ) {
    throw new Error(
      `selection_deselect_all_100k verification failed: selectedCount=${deselectAll.snapshot.selectedCount}, headerChecked=${deselectAll.snapshot.headerSelectChecked}, visibleChecked=${deselectAll.snapshot.visibleRowCheckedCount}/${deselectAll.snapshot.renderedDomRows}`,
    )
  }

  return {
    selection_select_all_100k: selectAll,
    selection_deselect_all_100k: deselectAll,
  }
}

async function runColFilterFacetScenario(page, url, opts) {
  await loadFreshPage(page, url, opts.rows)
  const isDefault100k = opts.rows === 100_000 && opts.seed === 20260401

  // 1. Enable multi-column filter + live facets (applies salary [70000, 180000]
  //    and renders dept faceted unique count + salary faceted min..max)
  const enableFacet = await measureInteraction(
    page,
    () => page.getByTestId('toggle-facet-filters').click(),
    async () => {
      await page.waitForFunction(
        ({ expected, checkExact }) => {
          const bar = document.querySelector('[data-testid="facet-bar"]')
          const salVal = document.querySelector(
            '[data-testid="salary-filter-value"]',
          )?.textContent
          const deptFacetEl = document.querySelector(
            '[data-testid="dept-facet-count"]',
          )
          const deptFacetCount = Number(deptFacetEl?.textContent ?? 0)
          const deptChecksum =
            deptFacetEl?.getAttribute('data-facet-checksum') ?? ''
          const salMinMax =
            document.querySelector('[data-testid="salary-facet-minmax"]')
              ?.textContent ?? ''
          const rc = Number(
            document.querySelector('[data-testid="row-count"]')?.textContent ??
              0,
          )
          if (!bar || salVal !== '70000..180000') return false
          if (deptFacetCount <= 0 || !deptChecksum || !salMinMax.includes('..'))
            return false
          if (checkExact) {
            return (
              rc === expected.rows &&
              deptFacetCount === expected.deptFacetCount &&
              deptChecksum === expected.deptFacetChecksum &&
              salMinMax === expected.salaryFacetMinMax
            )
          }
          return rc > 0
        },
        {
          expected: EXPECTED_100K_COL_FILTER_ENABLE,
          checkExact: isDefault100k,
        },
        { timeout: 60_000 },
      )
    },
  )

  const deptInput = page.getByTestId('dept-filter-input')
  await deptInput.click()

  // 2. Type "eng" char-by-char into department filter while salary filter &
  //    live faceted badges remain active
  const perKeystroke = []
  let totalPaintMs = 0
  let totalCommitMs = 0
  let totalRowModelMs = 0
  let totalCellEvalMs = 0
  let totalActionMs = 0
  let totalSelectionMs = 0
  let totalFacetMs = 0
  let totalTableCoreMs = 0
  let totalReactVirtualMs = 0
  let totalBrowserPaintMs = 0

  for (let i = 0; i < EXPECTED_COL_FILTER_DEPT_TERM.length; i++) {
    const ch = EXPECTED_COL_FILTER_DEPT_TERM[i]
    const expectedPrefix = EXPECTED_COL_FILTER_DEPT_TERM.slice(0, i + 1)
    const expectedStep = isDefault100k
      ? EXPECTED_100K_COL_FILTER_TYPING[i]
      : null

    const result = await measureInteraction(
      page,
      () => page.keyboard.press(ch),
      async () => {
        await page.waitForFunction(
          ({ prefix, expected }) => {
            const inputEl = document.querySelector(
              '[data-testid="dept-filter-input"]',
            )
            const q = document.querySelector(
              '[data-testid="dept-filter-value"]',
            )?.textContent
            const salVal = document.querySelector(
              '[data-testid="salary-filter-value"]',
            )?.textContent
            const deptFacetEl = document.querySelector(
              '[data-testid="dept-facet-count"]',
            )
            const deptFacetCount = Number(deptFacetEl?.textContent ?? 0)
            const deptChecksum =
              deptFacetEl?.getAttribute('data-facet-checksum') ?? ''
            const salMinMax =
              document.querySelector('[data-testid="salary-facet-minmax"]')
                ?.textContent ?? ''
            const rc = Number(
              document.querySelector('[data-testid="row-count"]')
                ?.textContent ?? 0,
            )
            if (q !== prefix || inputEl?.value !== prefix) return false
            if (salVal !== '70000..180000') return false
            if (
              deptFacetCount <= 0 ||
              !deptChecksum ||
              !salMinMax.includes('..')
            )
              return false
            if (expected) {
              return (
                rc === expected.rows &&
                deptFacetCount === expected.deptFacetCount &&
                deptChecksum === expected.deptFacetChecksum &&
                salMinMax === expected.salaryFacetMinMax
              )
            }
            return rc > 0
          },
          { prefix: expectedPrefix, expected: expectedStep },
          { timeout: 60_000 },
        )
      },
    )

    totalPaintMs += result.inputToPaintMs
    totalCommitMs += result.commitMs
    totalRowModelMs += result.rowModelMs
    totalCellEvalMs += result.cellEvalMs
    totalActionMs += result.actionMs
    totalSelectionMs += result.selectionMs
    totalFacetMs += result.facetMs
    totalTableCoreMs += result.tableCoreMs
    totalReactVirtualMs += result.reactVirtualMs
    totalBrowserPaintMs += result.browserPaintMs

    perKeystroke.push({
      keystroke: i + 1,
      char: ch,
      prefix: expectedPrefix,
      matchedRows: result.snapshot.rowCount,
      firstRowId: result.snapshot.firstRowId,
      renderedDomRows: result.snapshot.renderedDomRows,
      deptFacetCount: result.snapshot.deptFacetCount,
      deptFacetChecksum: result.snapshot.deptFacetChecksum,
      salaryFacetMinMax: result.snapshot.salaryFacetMinMax,
      commitMs: result.commitMs,
      inputToPaintMs: result.inputToPaintMs,
      rowModelMs: result.rowModelMs,
      cellEvalMs: result.cellEvalMs,
      actionMs: result.actionMs,
      selectionMs: result.selectionMs,
      facetMs: result.facetMs,
      tableCoreMs: result.tableCoreMs,
      reactVirtualMs: result.reactVirtualMs,
      browserPaintMs: result.browserPaintMs,
    })
  }

  const worstKey = perKeystroke.reduce((a, b) =>
    b.inputToPaintMs > a.inputToPaintMs ? b : a,
  )

  return {
    col_filter_facet_enable: enableFacet,
    col_filter_self_edit_typing: {
      perKeystroke,
      total: {
        commitMs: totalCommitMs,
        inputToPaintMs: totalPaintMs,
        rowModelMs: totalRowModelMs,
        cellEvalMs: totalCellEvalMs,
        actionMs: totalActionMs,
        selectionMs: totalSelectionMs,
        facetMs: totalFacetMs,
        tableCoreMs: totalTableCoreMs,
        reactVirtualMs: totalReactVirtualMs,
        browserPaintMs: totalBrowserPaintMs,
      },
      worstKeystroke: {
        keystroke: worstKey.keystroke,
        prefix: worstKey.prefix,
        commitMs: worstKey.commitMs,
        inputToPaintMs: worstKey.inputToPaintMs,
        rowModelMs: worstKey.rowModelMs,
        cellEvalMs: worstKey.cellEvalMs,
        actionMs: worstKey.actionMs,
        selectionMs: worstKey.selectionMs,
        facetMs: worstKey.facetMs,
        tableCoreMs: worstKey.tableCoreMs,
        reactVirtualMs: worstKey.reactVirtualMs,
        browserPaintMs: worstKey.browserPaintMs,
      },
    },
  }
}

// ---------------------------------------------------------------------------
// 1,000,000-Row Virtualized Scroll Scenario + CDP Live JS Heap Telemetry
// ---------------------------------------------------------------------------

const SCROLL1M_ROW_HEIGHT = 32

function mean(values) {
  if (!values.length) return 0
  let sum = 0
  for (let i = 0; i < values.length; i++) sum += values[i]
  return sum / values.length
}

function summarizeScrollFrames(frames) {
  if (!frames.length) {
    return {
      frames: 0,
      p50PaintMs: 0,
      p95PaintMs: 0,
      p99PaintMs: 0,
      maxPaintMs: 0,
      meanPaintMs: 0,
      p50CommitMs: 0,
      p95CommitMs: 0,
      p99CommitMs: 0,
      maxCommitMs: 0,
      p50TableCoreMs: 0,
      p95TableCoreMs: 0,
      p99TableCoreMs: 0,
      maxTableCoreMs: 0,
      meanTableCoreMs: 0,
      p50ReactVirtualMs: 0,
      p95ReactVirtualMs: 0,
      p99ReactVirtualMs: 0,
      p50BrowserPaintMs: 0,
      p95BrowserPaintMs: 0,
      p99BrowserPaintMs: 0,
      jankFramesGt16_7ms: 0,
      jankPctGt16_7ms: 0,
      jankFramesGt50ms: 0,
      jankPctGt50ms: 0,
    }
  }

  const paint = frames.map((f) => f.paintMs)
  const commit = frames.map((f) => f.commitMs)
  const core = frames.map((f) => f.tableCoreMs)
  const reactVirt = frames.map((f) => f.reactVirtualMs)
  const browserPaint = frames.map((f) => f.browserPaintMs)

  let gt16_7 = 0
  let gt50 = 0
  let maxPaint = 0
  let maxCommit = 0
  let maxCore = 0
  for (let i = 0; i < frames.length; i++) {
    const p = paint[i]
    if (p > 16.7) gt16_7++
    if (p > 50) gt50++
    if (p > maxPaint) maxPaint = p
    if (commit[i] > maxCommit) maxCommit = commit[i]
    if (core[i] > maxCore) maxCore = core[i]
  }

  return {
    frames: frames.length,
    p50PaintMs: round2(median(paint)),
    p95PaintMs: round2(percentile(paint, 95)),
    p99PaintMs: round2(percentile(paint, 99)),
    maxPaintMs: round2(maxPaint),
    meanPaintMs: round2(mean(paint)),
    p50CommitMs: round2(median(commit)),
    p95CommitMs: round2(percentile(commit, 95)),
    p99CommitMs: round2(percentile(commit, 99)),
    maxCommitMs: round2(maxCommit),
    p50TableCoreMs: round2(median(core)),
    p95TableCoreMs: round2(percentile(core, 95)),
    p99TableCoreMs: round2(percentile(core, 99)),
    maxTableCoreMs: round2(maxCore),
    meanTableCoreMs: round2(mean(core)),
    p50ReactVirtualMs: round2(median(reactVirt)),
    p95ReactVirtualMs: round2(percentile(reactVirt, 95)),
    p99ReactVirtualMs: round2(percentile(reactVirt, 99)),
    p50BrowserPaintMs: round2(median(browserPaint)),
    p95BrowserPaintMs: round2(percentile(browserPaint, 95)),
    p99BrowserPaintMs: round2(percentile(browserPaint, 99)),
    jankFramesGt16_7ms: gt16_7,
    jankPctGt16_7ms: round2((gt16_7 / frames.length) * 100),
    jankFramesGt50ms: gt50,
    jankPctGt50ms: round2((gt50 / frames.length) * 100),
  }
}

async function sampleCdpHeap(cdp) {
  const before = await cdp.send('Performance.getMetrics')
  const beforeUsedBytes =
    before.metrics.find((m) => m.name === 'JSHeapUsedSize')?.value ?? 0
  const beforeTotalBytes =
    before.metrics.find((m) => m.name === 'JSHeapTotalSize')?.value ?? 0

  // Two explicit GC passes to settle incremental marking and weak references
  await cdp.send('HeapProfiler.collectGarbage')
  await cdp.send('HeapProfiler.collectGarbage')

  const after = await cdp.send('Performance.getMetrics')
  const afterUsedBytes =
    after.metrics.find((m) => m.name === 'JSHeapUsedSize')?.value ?? 0
  const afterTotalBytes =
    after.metrics.find((m) => m.name === 'JSHeapTotalSize')?.value ?? 0

  return {
    beforeGcMB: round2(beforeUsedBytes / (1024 * 1024)),
    beforeGcTotalMB: round2(beforeTotalBytes / (1024 * 1024)),
    usedMB: round2(afterUsedBytes / (1024 * 1024)),
    totalMB: round2(afterTotalBytes / (1024 * 1024)),
    usedBytes: afterUsedBytes,
  }
}

async function readScroll1mParitySnapshot(page, checkpointName) {
  return page.evaluate((name) => {
    const getText = (id) =>
      document.querySelector(`[data-testid="${id}"]`)?.textContent ?? ''
    const scrollEl = document.querySelector('[data-testid="scroll-container"]')
    return {
      name,
      scrollTop: Math.round(scrollEl?.scrollTop ?? 0),
      scrollHeight: Math.round(scrollEl?.scrollHeight ?? 0),
      visibleRowCount: Number(getText('visible-row-count') || 0),
      firstVisibleRowId: getText('first-visible-row-id'),
      lastVisibleRowId: getText('last-visible-row-id'),
      cellChecksum: getText('cell-checksum'),
    }
  }, checkpointName)
}

async function runScrollTargetsInPage(page, rowIndices, rowHeight) {
  return page.evaluate(
    async ({ targets, rh }) => {
      const scrollEl = document.querySelector(
        '[data-testid="scroll-container"]',
      )
      if (!scrollEl) {
        throw new Error('Missing [data-testid="scroll-container"]')
      }
      const perf = window.__scrollPerf
      if (!perf) {
        throw new Error('Missing window.__scrollPerf')
      }

      const maxTop = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight)
      const frames = []

      for (let i = 0; i < targets.length; i++) {
        const targetTop = Math.min(Math.max(0, targets[i] * rh), maxTop)
        if (Math.abs(targetTop - scrollEl.scrollTop) < 1) {
          continue
        }

        const prevSeq = perf.commitSeq
        perf.scrollStart = performance.now()
        perf.commitEnd = 0
        perf.paintEnd = 0
        perf.tableCoreMs = 0

        const painted = new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            perf.onPaintResolve = null
            reject(
              new Error(
                `Scroll frame timed out at targetRow=${targets[i]} targetTop=${targetTop} (prevSeq=${prevSeq}, commitSeq=${perf.commitSeq}, paintSeq=${perf.paintSeq})`,
              ),
            )
          }, 30_000)

          const onPaint = (seq) => {
            if (seq > prevSeq) {
              clearTimeout(timer)
              resolve(seq)
            } else {
              perf.onPaintResolve = onPaint
            }
          }
          perf.onPaintResolve = onPaint
        })

        scrollEl.scrollTop = targetTop
        await painted

        const commitMs = Math.max(0, perf.commitEnd - perf.scrollStart)
        const paintMs = Math.max(0, perf.paintEnd - perf.scrollStart)
        const tableCoreMs = perf.tableCoreMs
        const reactVirtualMs = Math.max(0, commitMs - tableCoreMs)
        const browserPaintMs = Math.max(0, paintMs - commitMs)

        frames.push({
          targetRow: targets[i],
          commitMs,
          paintMs,
          tableCoreMs,
          reactVirtualMs,
          browserPaintMs,
        })
      }

      return frames
    },
    { targets: rowIndices, rh: rowHeight },
  )
}

function buildStepTargets(startRow, endRow, stepRows) {
  const targets = []
  for (let r = startRow; r <= endRow; r += stepRows) {
    targets.push(r)
  }
  return targets
}

async function runScroll1mScenario(page, baseUrl, opts) {
  const scrollRows = opts.rowsExplicit ? opts.rows : 1_000_000
  const stepRows = opts.scrollStepRows
  const targetRows = Math.min(
    opts.scrollTargetRows,
    Math.max(stepRows * 3, scrollRows - 100),
  )

  const scrollUrl = `${baseUrl}/?mode=scroll1m&rows=${scrollRows}&seed=${opts.seed}&deferMount=1`

  let cdp = null
  try {
    cdp = await page.context().newCDPSession(page)
    await cdp.send('Performance.enable')
    await cdp.send('HeapProfiler.enable')

    // 1. Load dataset ONLY (table not yet mounted)
    await page.goto(scrollUrl, { waitUntil: 'domcontentloaded' })
    await page
      .getByTestId('data-ready')
      .waitFor({ state: 'visible', timeout: 120_000 })

    // Checkpoint 0: Live JS Heap after 1M dataset gen (before TanStack Table mount)
    const baselineHeap = await sampleCdpHeap(cdp)

    // 2. Mount the 1M-row virtualized TanStack Table and measure mount-to-paint
    await page.getByTestId('mount-table-btn').click()
    await page
      .getByTestId('scroll-container')
      .waitFor({ state: 'visible', timeout: 120_000 })
    await page.waitForFunction(
      (expectedRows) => {
        const rc = Number(
          document.querySelector('[data-testid="row-count"]')?.textContent ?? 0,
        )
        const vis = Number(
          document.querySelector('[data-testid="visible-row-count"]')
            ?.textContent ?? 0,
        )
        const p = window.__scrollPerf
        return (
          rc === expectedRows &&
          vis > 0 &&
          vis < 60 &&
          p &&
          p.mountStart > 0 &&
          p.mountCommitEnd >= p.mountStart &&
          p.mountPaintEnd >= p.mountCommitEnd &&
          p.paintSeq === p.commitSeq
        )
      },
      scrollRows,
      { timeout: 120_000 },
    )

    const mountMarks = await page.evaluate(() => {
      const p = window.__scrollPerf
      const commitMs = Math.max(0, p.mountCommitEnd - p.mountStart)
      const paintMs = Math.max(0, p.mountPaintEnd - p.mountStart)
      const tableCoreMs = p.mountTableCoreMs
      return {
        commitMs,
        inputToPaintMs: paintMs,
        tableCoreMs,
        reactVirtualMs: Math.max(0, commitMs - tableCoreMs),
        browserPaintMs: Math.max(0, paintMs - commitMs),
      }
    })

    const parityCheckpoints = []
    const mountSnap = await readScroll1mParitySnapshot(page, 'mount')
    if (
      scrollRows >= 1_000_000 &&
      mountSnap.scrollHeight < scrollRows * SCROLL1M_ROW_HEIGHT
    ) {
      throw new Error(
        `1M layout height check failed: scrollHeight=${mountSnap.scrollHeight} < ${scrollRows * SCROLL1M_ROW_HEIGHT}`,
      )
    }
    parityCheckpoints.push(mountSnap)

    // Checkpoint 1: Live JS Heap immediately after 1M table mount + initial paint
    const mountHeap = await sampleCdpHeap(cdp)

    // 3. Continuous scroll sweeps across 0 -> targetRows (default 40,000 distinct rows
    //    stepping 30 rows/frame = 100% distinct rows per frame, zero gaps, zero overlap)
    const p1End = Math.max(stepRows, Math.floor((targetRows * 0.25) / stepRows) * stepRows)
    const p2End = Math.max(p1End + stepRows, Math.floor((targetRows * 0.625) / stepRows) * stepRows)
    const p3End = Math.max(p2End + stepRows, Math.floor(targetRows / stepRows) * stepRows)

    const phase1Targets = buildStepTargets(stepRows, p1End, stepRows)
    const phase1Frames = await runScrollTargetsInPage(
      page,
      phase1Targets,
      SCROLL1M_ROW_HEIGHT,
    )
    const snapP1 = await readScroll1mParitySnapshot(page, `after_${p1End}`)
    parityCheckpoints.push(snapP1)
    const heapP1 = await sampleCdpHeap(cdp)

    const phase2Targets = buildStepTargets(p1End + stepRows, p2End, stepRows)
    const phase2Frames = await runScrollTargetsInPage(
      page,
      phase2Targets,
      SCROLL1M_ROW_HEIGHT,
    )
    const snapP2 = await readScroll1mParitySnapshot(page, `after_${p2End}`)
    parityCheckpoints.push(snapP2)
    const heapP2 = await sampleCdpHeap(cdp)

    const phase3Targets = buildStepTargets(p2End + stepRows, p3End, stepRows)
    const phase3Frames = await runScrollTargetsInPage(
      page,
      phase3Targets,
      SCROLL1M_ROW_HEIGHT,
    )
    const snapP3 = await readScroll1mParitySnapshot(page, `after_${p3End}`)
    parityCheckpoints.push(snapP3)
    const heapP3 = await sampleCdpHeap(cdp)

    // 4. Deep random-access jumps across the entire 32,000,000 px 1M range
    const deepJumpSpecs = [
      { name: 'jump_25pct', row: Math.floor(scrollRows * 0.25) },
      { name: 'jump_50pct', row: Math.floor(scrollRows * 0.5) },
      { name: 'jump_75pct', row: Math.floor(scrollRows * 0.75) },
      { name: 'jump_tail', row: Math.max(0, scrollRows - 20) },
    ]
    const deepJumpFrames = []
    for (const spec of deepJumpSpecs) {
      const jf = await runScrollTargetsInPage(
        page,
        [spec.row],
        SCROLL1M_ROW_HEIGHT,
      )
      deepJumpFrames.push(...jf)
      const jSnap = await readScroll1mParitySnapshot(page, spec.name)
      parityCheckpoints.push(jSnap)
      if (spec.name === 'jump_tail') {
        const expectedLastId = String(scrollRows - 1)
        if (jSnap.lastVisibleRowId !== expectedLastId) {
          throw new Error(
            `1M tail scroll verification failed: lastVisibleRowId="${jSnap.lastVisibleRowId}" (expected "${expectedLastId}")`,
          )
        }
      }
    }

    const heapAfterDeepJumps = await sampleCdpHeap(cdp)

    const allFrames = [
      ...phase1Frames,
      ...phase2Frames,
      ...phase3Frames,
      ...deepJumpFrames,
    ]
    const distinctRowsScrolled =
      Number(snapP3.lastVisibleRowId || p3End) +
      1 +
      deepJumpSpecs.length * 30

    const allHeapSamples = [
      baselineHeap,
      mountHeap,
      heapP1,
      heapP2,
      heapP3,
      heapAfterDeepJumps,
    ]
    const peakHeapBeforeGcMB = round2(
      Math.max(...allHeapSamples.map((h) => h.beforeGcMB)),
    )
    const peakLiveHeapAfterGcMB = round2(
      Math.max(...allHeapSamples.map((h) => h.usedMB)),
    )

    return {
      rows: scrollRows,
      rowHeightPx: SCROLL1M_ROW_HEIGHT,
      stepRows,
      phaseEnds: { p1End, p2End, p3End },
      distinctRowsScrolled,
      mount: mountMarks,
      heap: {
        baselineDataHeapMB: baselineHeap.usedMB,
        mountHeapMB: mountHeap.usedMB,
        mountHeapDeltaMB: round2(mountHeap.usedMB - baselineHeap.usedMB),
        phase1HeapMB: heapP1.usedMB,
        phase1ScrollDeltaMB: round2(heapP1.usedMB - mountHeap.usedMB),
        phase2HeapMB: heapP2.usedMB,
        phase2ScrollDeltaMB: round2(heapP2.usedMB - mountHeap.usedMB),
        phase3HeapMB: heapP3.usedMB,
        phase3ScrollDeltaMB: round2(heapP3.usedMB - mountHeap.usedMB),
        finalHeapMB: heapAfterDeepJumps.usedMB,
        scrollRetainedHeapDeltaMB: round2(
          heapAfterDeepJumps.usedMB - mountHeap.usedMB,
        ),
        peakHeapBeforeGcMB,
        peakLiveHeapAfterGcMB,
      },
      framesAll: summarizeScrollFrames(allFrames),
      phases: {
        phase1: summarizeScrollFrames(phase1Frames),
        phase2: summarizeScrollFrames(phase2Frames),
        phase3: summarizeScrollFrames(phase3Frames),
        deepJumps: summarizeScrollFrames(deepJumpFrames),
      },
      parityCheckpoints,
    }
  } finally {
    if (cdp) {
      await cdp.detach().catch(() => {})
    }
  }
}

function aggregateScroll1mRuns(runs) {
  const first = runs[0]
  const medField = (getter) => round2(median(runs.map(getter)))
  const aggFrameSummary = (getter) => ({
    frames: first.framesAll.frames,
    p50PaintMs: medField((r) => getter(r).p50PaintMs),
    p95PaintMs: medField((r) => getter(r).p95PaintMs),
    p99PaintMs: medField((r) => getter(r).p99PaintMs),
    maxPaintMs: medField((r) => getter(r).maxPaintMs),
    meanPaintMs: medField((r) => getter(r).meanPaintMs),
    p50CommitMs: medField((r) => getter(r).p50CommitMs),
    p95CommitMs: medField((r) => getter(r).p95CommitMs),
    p99CommitMs: medField((r) => getter(r).p99CommitMs),
    maxCommitMs: medField((r) => getter(r).maxCommitMs),
    p50TableCoreMs: medField((r) => getter(r).p50TableCoreMs),
    p95TableCoreMs: medField((r) => getter(r).p95TableCoreMs),
    p99TableCoreMs: medField((r) => getter(r).p99TableCoreMs),
    maxTableCoreMs: medField((r) => getter(r).maxTableCoreMs),
    meanTableCoreMs: medField((r) => getter(r).meanTableCoreMs),
    p50ReactVirtualMs: medField((r) => getter(r).p50ReactVirtualMs),
    p95ReactVirtualMs: medField((r) => getter(r).p95ReactVirtualMs),
    p99ReactVirtualMs: medField((r) => getter(r).p99ReactVirtualMs),
    p50BrowserPaintMs: medField((r) => getter(r).p50BrowserPaintMs),
    p95BrowserPaintMs: medField((r) => getter(r).p95BrowserPaintMs),
    p99BrowserPaintMs: medField((r) => getter(r).p99BrowserPaintMs),
    jankFramesGt16_7ms: Math.round(
      median(runs.map((r) => getter(r).jankFramesGt16_7ms)),
    ),
    jankPctGt16_7ms: medField((r) => getter(r).jankPctGt16_7ms),
    jankFramesGt50ms: Math.round(
      median(runs.map((r) => getter(r).jankFramesGt50ms)),
    ),
    jankPctGt50ms: medField((r) => getter(r).jankPctGt50ms),
  })

  return {
    rows: first.rows,
    rowHeightPx: first.rowHeightPx,
    stepRows: first.stepRows,
    phaseEnds: first.phaseEnds,
    distinctRowsScrolled: first.distinctRowsScrolled,
    mount: summarize(runs.map((r) => r.mount)),
    heap: {
      baselineDataHeapMB: medField((r) => r.heap.baselineDataHeapMB),
      mountHeapMB: medField((r) => r.heap.mountHeapMB),
      mountHeapDeltaMB: medField((r) => r.heap.mountHeapDeltaMB),
      phase1HeapMB: medField((r) => r.heap.phase1HeapMB),
      phase1ScrollDeltaMB: medField((r) => r.heap.phase1ScrollDeltaMB),
      phase2HeapMB: medField((r) => r.heap.phase2HeapMB),
      phase2ScrollDeltaMB: medField((r) => r.heap.phase2ScrollDeltaMB),
      phase3HeapMB: medField((r) => r.heap.phase3HeapMB),
      phase3ScrollDeltaMB: medField((r) => r.heap.phase3ScrollDeltaMB),
      finalHeapMB: medField((r) => r.heap.finalHeapMB),
      scrollRetainedHeapDeltaMB: medField(
        (r) => r.heap.scrollRetainedHeapDeltaMB,
      ),
      peakHeapBeforeGcMB: medField((r) => r.heap.peakHeapBeforeGcMB),
      peakLiveHeapAfterGcMB: medField((r) => r.heap.peakLiveHeapAfterGcMB),
    },
    framesAll: aggFrameSummary((r) => r.framesAll),
    phases: {
      phase1: {
        ...aggFrameSummary((r) => r.phases.phase1),
        frames: first.phases.phase1.frames,
      },
      phase2: {
        ...aggFrameSummary((r) => r.phases.phase2),
        frames: first.phases.phase2.frames,
      },
      phase3: {
        ...aggFrameSummary((r) => r.phases.phase3),
        frames: first.phases.phase3.frames,
      },
      deepJumps: {
        ...aggFrameSummary((r) => r.phases.deepJumps),
        frames: first.phases.deepJumps.frames,
      },
    },
    parityCheckpoints: first.parityCheckpoints,
  }
}

// ---------------------------------------------------------------------------
// 1,000,000-Row Pinning & Unpinning Scenario (?mode=pin1m / --mode=pin1m)
// ---------------------------------------------------------------------------

async function readPin1mParitySnapshot(page, checkpointName) {
  return page.evaluate((name) => {
    const getText = (id) =>
      document.querySelector(`[data-testid="${id}"]`)?.textContent ?? ''
    const scrollEl = document.querySelector('[data-testid="scroll-container"]')
    return {
      name,
      scrollTop: Math.round(scrollEl?.scrollTop ?? 0),
      centerRowCount: Number(getText('row-count') || 0),
      pinnedTopIds: getText('pinned-top-ids'),
      pinnedBottomIds: getText('pinned-bottom-ids'),
      pinnedTopDomCount: document.querySelectorAll(
        '[data-testid="pinned-top-row"]',
      ).length,
      pinnedBottomDomCount: document.querySelectorAll(
        '[data-testid="pinned-bottom-row"]',
      ).length,
      visibleRowCount: Number(getText('visible-row-count') || 0),
      firstVisibleRowId: getText('first-visible-row-id'),
      lastVisibleRowId: getText('last-visible-row-id'),
      cellChecksum: getText('cell-checksum'),
    }
  }, checkpointName)
}

async function pickInViewportPinRowId(page, preferredId = null) {
  return page.evaluate((pref) => {
    const container = document.querySelector('[data-testid="scroll-container"]')
    if (!container) {
      throw new Error('Missing [data-testid="scroll-container"]')
    }
    const cRect = container.getBoundingClientRect()
    const headerEl = container.querySelector('thead')
    const headerBottom = headerEl
      ? headerEl.getBoundingClientRect().bottom
      : cRect.top + 32
    const minTop = headerBottom - 0.5
    const maxBottom = cRect.bottom + 0.5

    const isUnobstructed = (rowEl) => {
      const r = rowEl.getBoundingClientRect()
      return r.height > 0 && r.top >= minTop && r.bottom <= maxBottom
    }

    if (pref !== null) {
      const prefRow = container.querySelector(
        `[data-testid="scroll1m-row"][data-row-id="${pref}"]`,
      )
      if (
        prefRow &&
        isUnobstructed(prefRow) &&
        prefRow.querySelector(`[data-testid="pin-top-btn-${pref}"]`)
      ) {
        return pref
      }
    }

    const rows = Array.from(
      container.querySelectorAll('[data-testid="scroll1m-row"]'),
    )
    for (const rowEl of rows) {
      const rowId = rowEl.getAttribute('data-row-id')
      if (!rowId) continue
      if (
        isUnobstructed(rowEl) &&
        rowEl.querySelector(`[data-testid="pin-top-btn-${rowId}"]`)
      ) {
        return rowId
      }
    }

    throw new Error(
      `No unobstructed in-viewport center row found (scrollTop=${container.scrollTop}, rows=${rows.length})`,
    )
  }, preferredId)
}

async function measurePinClick(page, buttonTestId, verifyFn) {
  const prevSeq = await page.evaluate(() => {
    const p = window.__scrollPerf
    p.scrollStart = 0
    p.commitEnd = 0
    p.paintEnd = 0
    p.tableCoreMs = 0
    p.topRowsMs = 0
    p.bottomRowsMs = 0
    p.pinRowsMs = 0
    p.centerRowsMs = 0
    p.actionMs = 0
    return p.commitSeq
  })

  await page.getByTestId(buttonTestId).click()
  await verifyFn()

  await page.waitForFunction(
    (pSeq) => {
      const p = window.__scrollPerf
      return (
        p &&
        p.commitSeq > pSeq &&
        p.paintSeq === p.commitSeq &&
        p.scrollStart > 0 &&
        p.commitEnd >= p.scrollStart &&
        p.paintEnd >= p.commitEnd
      )
    },
    prevSeq,
    { timeout: 60_000 },
  )

  return page.evaluate(() => {
    const p = window.__scrollPerf
    const commitMs = Math.max(0, p.commitEnd - p.scrollStart)
    const clickToPaintMs = Math.max(0, p.paintEnd - p.scrollStart)
    const tableCoreMs = p.tableCoreMs ?? 0
    const topRowsMs = p.topRowsMs ?? 0
    const bottomRowsMs = p.bottomRowsMs ?? 0
    const pinRowsMs = p.pinRowsMs ?? topRowsMs + bottomRowsMs
    const centerRowsMs = p.centerRowsMs ?? 0
    const actionMs = p.actionMs ?? 0
    const r2 = (n) => Math.round(n * 100) / 100
    return {
      commitMs: r2(commitMs),
      clickToPaintMs: r2(clickToPaintMs),
      inputToPaintMs: r2(clickToPaintMs),
      tableCoreMs: r2(tableCoreMs),
      topRowsMs: r2(topRowsMs),
      bottomRowsMs: r2(bottomRowsMs),
      pinRowsMs: r2(pinRowsMs),
      centerRowsMs: r2(centerRowsMs),
      actionMs: r2(actionMs),
      reactVirtualMs: r2(Math.max(0, commitMs - tableCoreMs)),
      browserPaintMs: r2(Math.max(0, clickToPaintMs - commitMs)),
    }
  })
}

function summarizePinClickSamples(samples) {
  if (!samples.length) {
    return {
      count: 0,
      p50ClickToPaintMs: 0,
      p95ClickToPaintMs: 0,
      maxClickToPaintMs: 0,
      meanClickToPaintMs: 0,
      p50TableCoreMs: 0,
      p95TableCoreMs: 0,
      maxTableCoreMs: 0,
      p50TopRowsMs: 0,
      p95TopRowsMs: 0,
      maxTopRowsMs: 0,
      p50PinRowsMs: 0,
      p95PinRowsMs: 0,
      maxPinRowsMs: 0,
      p50CenterRowsMs: 0,
      p95CenterRowsMs: 0,
      maxCenterRowsMs: 0,
      p50ReactVirtualMs: 0,
      p50BrowserPaintMs: 0,
    }
  }
  const paint = samples.map((s) => s.clickToPaintMs)
  const core = samples.map((s) => s.tableCoreMs)
  const top = samples.map((s) => s.topRowsMs)
  const pin = samples.map((s) => s.pinRowsMs)
  const center = samples.map((s) => s.centerRowsMs)
  const rv = samples.map((s) => s.reactVirtualMs)
  const bp = samples.map((s) => s.browserPaintMs)
  return {
    count: samples.length,
    p50ClickToPaintMs: round2(median(paint)),
    p95ClickToPaintMs: round2(percentile(paint, 95)),
    maxClickToPaintMs: round2(Math.max(...paint)),
    meanClickToPaintMs: round2(mean(paint)),
    p50TableCoreMs: round2(median(core)),
    p95TableCoreMs: round2(percentile(core, 95)),
    maxTableCoreMs: round2(Math.max(...core)),
    p50TopRowsMs: round2(median(top)),
    p95TopRowsMs: round2(percentile(top, 95)),
    maxTopRowsMs: round2(Math.max(...top)),
    p50PinRowsMs: round2(median(pin)),
    p95PinRowsMs: round2(percentile(pin, 95)),
    maxPinRowsMs: round2(Math.max(...pin)),
    p50CenterRowsMs: round2(median(center)),
    p95CenterRowsMs: round2(percentile(center, 95)),
    maxCenterRowsMs: round2(Math.max(...center)),
    p50ReactVirtualMs: round2(median(rv)),
    p50BrowserPaintMs: round2(median(bp)),
  }
}

async function runPin1mScenario(page, baseUrl, opts) {
  const pinRows = opts.rowsExplicit ? opts.rows : 1_000_000
  const pinUrl = `${baseUrl}/?mode=pin1m&rows=${pinRows}&seed=${opts.seed}&deferMount=1`

  let cdp = null
  try {
    cdp = await page.context().newCDPSession(page)
    await cdp.send('Performance.enable')
    await cdp.send('HeapProfiler.enable')

    // 0. Load dataset ONLY (pre-mount baseline heap)
    await page.goto(pinUrl, { waitUntil: 'domcontentloaded' })
    await page
      .getByTestId('data-ready')
      .waitFor({ state: 'visible', timeout: 120_000 })

    const dataOnlyHeap = await sampleCdpHeap(cdp)

    // Mount 1M table
    await page.getByTestId('mount-table-btn').click()
    await page
      .getByTestId('scroll-container')
      .waitFor({ state: 'visible', timeout: 120_000 })
    await page.waitForFunction(
      (expectedRows) => {
        const rc = Number(
          document.querySelector('[data-testid="row-count"]')?.textContent ?? 0,
        )
        const vis = Number(
          document.querySelector('[data-testid="visible-row-count"]')
            ?.textContent ?? 0,
        )
        const p = window.__scrollPerf
        return (
          rc === expectedRows &&
          vis > 0 &&
          vis < 60 &&
          p &&
          p.mountStart > 0 &&
          p.mountCommitEnd >= p.mountStart &&
          p.mountPaintEnd >= p.mountCommitEnd &&
          p.paintSeq === p.commitSeq
        )
      },
      pinRows,
      { timeout: 120_000 },
    )

    const mountMarks = await page.evaluate(() => {
      const p = window.__scrollPerf
      const commitMs = Math.max(0, p.mountCommitEnd - p.mountStart)
      const paintMs = Math.max(0, p.mountPaintEnd - p.mountStart)
      const tableCoreMs = p.mountTableCoreMs
      const r2 = (n) => Math.round(n * 100) / 100
      return {
        commitMs: r2(commitMs),
        inputToPaintMs: r2(paintMs),
        tableCoreMs: r2(tableCoreMs),
        reactVirtualMs: r2(Math.max(0, commitMs - tableCoreMs)),
        browserPaintMs: r2(Math.max(0, paintMs - commitMs)),
      }
    })

    const parityCheckpoints = []
    parityCheckpoints.push(await readPin1mParitySnapshot(page, 'mount'))
    const afterMountHeap = await sampleCdpHeap(cdp)

    // Step 1 — First Pin at Row 0 (exposes lazy rowsById materialization spike)
    const step1RowId = await pickInViewportPinRowId(page, '0')
    if (step1RowId !== '0') {
      throw new Error(`Expected initial row 0 in viewport, got "${step1RowId}"`)
    }
    const step1FirstPin = await measurePinClick(
      page,
      'pin-top-btn-0',
      async () => {
        await page.waitForFunction(
          (expectedCenter) => {
            const topIds = document.querySelector(
              '[data-testid="pinned-top-ids"]',
            )?.textContent
            const rc = Number(
              document.querySelector('[data-testid="row-count"]')?.textContent ??
                0,
            )
            const topDom = document.querySelectorAll(
              '[data-testid="pinned-top-row"]',
            ).length
            return topIds === '0' && rc === expectedCenter && topDom === 1
          },
          pinRows - 1,
          { timeout: 60_000 },
        )
      },
    )
    parityCheckpoints.push(await readPin1mParitySnapshot(page, 'first_pin_row0'))
    const afterFirstPinHeap = await sampleCdpHeap(cdp)

    // Step 2 — Deep Scroll to 500,000 + Pin Top
    const target500k = Math.floor(pinRows * 0.5)
    await runScrollTargetsInPage(page, [target500k], SCROLL1M_ROW_HEIGHT)
    const rowId500k = await pickInViewportPinRowId(page)
    const expectedTopAfterStep2 = `0,${rowId500k}`
    const step2Pin500k = await measurePinClick(
      page,
      `pin-top-btn-${rowId500k}`,
      async () => {
        await page.waitForFunction(
          ({ expectedTop, expectedCenter }) => {
            const topIds = document.querySelector(
              '[data-testid="pinned-top-ids"]',
            )?.textContent
            const rc = Number(
              document.querySelector('[data-testid="row-count"]')?.textContent ??
                0,
            )
            const topDom = document.querySelectorAll(
              '[data-testid="pinned-top-row"]',
            ).length
            return topIds === expectedTop && rc === expectedCenter && topDom === 2
          },
          { expectedTop: expectedTopAfterStep2, expectedCenter: pinRows - 2 },
          { timeout: 60_000 },
        )
      },
    )
    parityCheckpoints.push(await readPin1mParitySnapshot(page, 'pin_500k_top'))

    // Step 3 — Deep Scroll to 999,980 + Pin Bottom
    const targetTail = Math.max(0, pinRows - 20)
    await runScrollTargetsInPage(page, [targetTail], SCROLL1M_ROW_HEIGHT)
    const rowIdTail = await pickInViewportPinRowId(page)
    const step3PinBottom = await measurePinClick(
      page,
      `pin-bottom-btn-${rowIdTail}`,
      async () => {
        await page.waitForFunction(
          ({ expectedBottom, expectedCenter }) => {
            const botIds = document.querySelector(
              '[data-testid="pinned-bottom-ids"]',
            )?.textContent
            const rc = Number(
              document.querySelector('[data-testid="row-count"]')?.textContent ??
                0,
            )
            const botDom = document.querySelectorAll(
              '[data-testid="pinned-bottom-row"]',
            ).length
            return (
              botIds === expectedBottom &&
              rc === expectedCenter &&
              botDom === 1
            )
          },
          { expectedBottom: rowIdTail, expectedCenter: pinRows - 3 },
          { timeout: 60_000 },
        )
      },
    )
    parityCheckpoints.push(
      await readPin1mParitySnapshot(page, 'pin_tail_bottom'),
    )

    // Step 4 — Repeated Pin/Unpin Burst (6 toggles: pin + unpin at 250k, 500k, 750k)
    const burstTargets = [
      { tag: '250k', row: Math.floor(pinRows * 0.25) },
      { tag: '500k', row: Math.floor(pinRows * 0.5) },
      { tag: '750k', row: Math.floor(pinRows * 0.75) },
    ]
    const burstClicks = []

    for (const bt of burstTargets) {
      await runScrollTargetsInPage(page, [bt.row], SCROLL1M_ROW_HEIGHT)
      const burstRowId = await pickInViewportPinRowId(page)
      const expectedTopPinned = `${expectedTopAfterStep2},${burstRowId}`

      const pinSample = await measurePinClick(
        page,
        `pin-top-btn-${burstRowId}`,
        async () => {
          await page.waitForFunction(
            ({ expectedTop, expectedCenter }) => {
              const topIds = document.querySelector(
                '[data-testid="pinned-top-ids"]',
              )?.textContent
              const rc = Number(
                document.querySelector('[data-testid="row-count"]')
                  ?.textContent ?? 0,
              )
              const topDom = document.querySelectorAll(
                '[data-testid="pinned-top-row"]',
              ).length
              return (
                topIds === expectedTop && rc === expectedCenter && topDom === 3
              )
            },
            { expectedTop: expectedTopPinned, expectedCenter: pinRows - 4 },
            { timeout: 60_000 },
          )
        },
      )
      burstClicks.push({
        op: `pin_${bt.tag}`,
        rowId: burstRowId,
        ...pinSample,
      })

      const unpinSample = await measurePinClick(
        page,
        `unpin-btn-${burstRowId}`,
        async () => {
          await page.waitForFunction(
            ({ expectedTop, expectedCenter }) => {
              const topIds = document.querySelector(
                '[data-testid="pinned-top-ids"]',
              )?.textContent
              const rc = Number(
                document.querySelector('[data-testid="row-count"]')
                  ?.textContent ?? 0,
              )
              const topDom = document.querySelectorAll(
                '[data-testid="pinned-top-row"]',
              ).length
              return (
                topIds === expectedTop && rc === expectedCenter && topDom === 2
              )
            },
            {
              expectedTop: expectedTopAfterStep2,
              expectedCenter: pinRows - 3,
            },
            { timeout: 60_000 },
          )
        },
      )
      burstClicks.push({
        op: `unpin_${bt.tag}`,
        rowId: burstRowId,
        ...unpinSample,
      })
    }

    parityCheckpoints.push(await readPin1mParitySnapshot(page, 'after_burst'))
    const afterBurstHeap = await sampleCdpHeap(cdp)

    // Step 5 — Unpin All (reset-pinning-btn -> check permanent rowsById heap leak)
    const step5UnpinAll = await measurePinClick(
      page,
      'reset-pinning-btn',
      async () => {
        await page.waitForFunction(
          (expectedCenter) => {
            const topIds = document.querySelector(
              '[data-testid="pinned-top-ids"]',
            )?.textContent
            const botIds = document.querySelector(
              '[data-testid="pinned-bottom-ids"]',
            )?.textContent
            const rc = Number(
              document.querySelector('[data-testid="row-count"]')?.textContent ??
                0,
            )
            const topDom = document.querySelectorAll(
              '[data-testid="pinned-top-row"]',
            ).length
            const botDom = document.querySelectorAll(
              '[data-testid="pinned-bottom-row"]',
            ).length
            return (
              topIds === '' &&
              botIds === '' &&
              rc === expectedCenter &&
              topDom === 0 &&
              botDom === 0
            )
          },
          pinRows,
          { timeout: 60_000 },
        )
      },
    )
    parityCheckpoints.push(
      await readPin1mParitySnapshot(page, 'after_unpin_all'),
    )
    const afterUnpinAllHeap = await sampleCdpHeap(cdp)

    const allHeapSamples = [
      dataOnlyHeap,
      afterMountHeap,
      afterFirstPinHeap,
      afterBurstHeap,
      afterUnpinAllHeap,
    ]
    const peakHeapBeforeGcMb = round2(
      Math.max(...allHeapSamples.map((h) => h.beforeGcMB)),
    )

    const allPinClicks = [
      { op: 'first_pin_row0', rowId: step1RowId, ...step1FirstPin },
      { op: 'pin_500k_top', rowId: rowId500k, ...step2Pin500k },
      { op: 'pin_tail_bottom', rowId: rowIdTail, ...step3PinBottom },
      ...burstClicks,
      { op: 'unpin_all', rowId: 'all', ...step5UnpinAll },
    ]

    return {
      rows: pinRows,
      rowHeightPx: SCROLL1M_ROW_HEIGHT,
      mount: mountMarks,
      heap: {
        dataOnlyHeapMb: dataOnlyHeap.usedMB,
        afterMountHeapMb: afterMountHeap.usedMB,
        mountHeapDeltaMb: round2(afterMountHeap.usedMB - dataOnlyHeap.usedMB),
        afterFirstPinHeapMb: afterFirstPinHeap.usedMB,
        firstPinHeapDeltaMb: round2(
          afterFirstPinHeap.usedMB - afterMountHeap.usedMB,
        ),
        afterBurstHeapMb: afterBurstHeap.usedMB,
        burstHeapDeltaMb: round2(afterBurstHeap.usedMB - afterMountHeap.usedMB),
        afterUnpinAllHeapMb: afterUnpinAllHeap.usedMB,
        unpinAllRetainedDeltaMb: round2(
          afterUnpinAllHeap.usedMB - afterMountHeap.usedMB,
        ),
        peakHeapBeforeGcMb,
      },
      steps: {
        firstPinRow0: { rowId: step1RowId, ...step1FirstPin },
        pin500kTop: { rowId: rowId500k, ...step2Pin500k },
        pinTailBottom: { rowId: rowIdTail, ...step3PinBottom },
        burstToggles: burstClicks,
        burstSummary: summarizePinClickSamples(burstClicks),
        unpinAll: step5UnpinAll,
        allPinClicksSummary: summarizePinClickSamples(allPinClicks),
      },
      parityCheckpoints,
    }
  } finally {
    if (cdp) {
      await cdp.detach().catch(() => {})
    }
  }
}

function aggregatePin1mRuns(runs) {
  const first = runs[0]
  const medField = (getter) => round2(median(runs.map(getter)))
  const aggStep = (getter) => ({
    rowId: getter(first).rowId,
    commitMs: medField((r) => getter(r).commitMs),
    clickToPaintMs: medField((r) => getter(r).clickToPaintMs),
    inputToPaintMs: medField((r) => getter(r).clickToPaintMs),
    tableCoreMs: medField((r) => getter(r).tableCoreMs),
    topRowsMs: medField((r) => getter(r).topRowsMs),
    bottomRowsMs: medField((r) => getter(r).bottomRowsMs),
    pinRowsMs: medField((r) => getter(r).pinRowsMs),
    centerRowsMs: medField((r) => getter(r).centerRowsMs),
    actionMs: medField((r) => getter(r).actionMs),
    reactVirtualMs: medField((r) => getter(r).reactVirtualMs),
    browserPaintMs: medField((r) => getter(r).browserPaintMs),
  })
  const aggClickSummary = (getter) => ({
    count: getter(first).count,
    p50ClickToPaintMs: medField((r) => getter(r).p50ClickToPaintMs),
    p95ClickToPaintMs: medField((r) => getter(r).p95ClickToPaintMs),
    maxClickToPaintMs: medField((r) => getter(r).maxClickToPaintMs),
    meanClickToPaintMs: medField((r) => getter(r).meanClickToPaintMs),
    p50TableCoreMs: medField((r) => getter(r).p50TableCoreMs),
    p95TableCoreMs: medField((r) => getter(r).p95TableCoreMs),
    maxTableCoreMs: medField((r) => getter(r).maxTableCoreMs),
    p50TopRowsMs: medField((r) => getter(r).p50TopRowsMs),
    p95TopRowsMs: medField((r) => getter(r).p95TopRowsMs),
    maxTopRowsMs: medField((r) => getter(r).maxTopRowsMs),
    p50PinRowsMs: medField((r) => getter(r).p50PinRowsMs),
    p95PinRowsMs: medField((r) => getter(r).p95PinRowsMs),
    maxPinRowsMs: medField((r) => getter(r).maxPinRowsMs),
    p50CenterRowsMs: medField((r) => getter(r).p50CenterRowsMs),
    p95CenterRowsMs: medField((r) => getter(r).p95CenterRowsMs),
    maxCenterRowsMs: medField((r) => getter(r).maxCenterRowsMs),
    p50ReactVirtualMs: medField((r) => getter(r).p50ReactVirtualMs),
    p50BrowserPaintMs: medField((r) => getter(r).p50BrowserPaintMs),
  })

  return {
    rows: first.rows,
    rowHeightPx: first.rowHeightPx,
    mount: summarize(runs.map((r) => r.mount)),
    heap: {
      dataOnlyHeapMb: medField((r) => r.heap.dataOnlyHeapMb),
      afterMountHeapMb: medField((r) => r.heap.afterMountHeapMb),
      mountHeapDeltaMb: medField((r) => r.heap.mountHeapDeltaMb),
      afterFirstPinHeapMb: medField((r) => r.heap.afterFirstPinHeapMb),
      firstPinHeapDeltaMb: medField((r) => r.heap.firstPinHeapDeltaMb),
      afterBurstHeapMb: medField((r) => r.heap.afterBurstHeapMb),
      burstHeapDeltaMb: medField((r) => r.heap.burstHeapDeltaMb),
      afterUnpinAllHeapMb: medField((r) => r.heap.afterUnpinAllHeapMb),
      unpinAllRetainedDeltaMb: medField((r) => r.heap.unpinAllRetainedDeltaMb),
      peakHeapBeforeGcMb: medField((r) => r.heap.peakHeapBeforeGcMb),
    },
    steps: {
      firstPinRow0: aggStep((r) => r.steps.firstPinRow0),
      pin500kTop: aggStep((r) => r.steps.pin500kTop),
      pinTailBottom: aggStep((r) => r.steps.pinTailBottom),
      burstToggles: first.steps.burstToggles.map((t, idx) => ({
        op: t.op,
        ...aggStep((r) => r.steps.burstToggles[idx]),
      })),
      burstSummary: aggClickSummary((r) => r.steps.burstSummary),
      unpinAll: aggStep((r) => r.steps.unpinAll),
      allPinClicksSummary: aggClickSummary((r) => r.steps.allPinClicksSummary),
    },
    parityCheckpoints: first.parityCheckpoints,
  }
}

// ---------------------------------------------------------------------------
// 1,000,000-Row Selection Scenario (?mode=select1m / --only=select1m)
// ---------------------------------------------------------------------------

async function readSelect1mParitySnapshot(page, name) {
  return page.evaluate((cpName) => {
    const inspect = window.__select1mInspect?.() ?? {
      flatRowsLazy: false,
      rowsByIdLazy: false,
      selectedKeyCount: -1,
      isAllSelected: false,
      isSomeSelected: false,
    }
    const headerBox = document.querySelector(
      '[data-testid="select1m-all-checkbox"]',
    )
    return {
      name: cpName,
      rowCount: Number(
        document.querySelector('[data-testid="row-count"]')?.textContent ?? 0,
      ),
      headerState:
        document.querySelector('[data-testid="select1m-all-state"]')
          ?.textContent ?? '',
      headerChecked: Boolean(headerBox?.checked),
      headerIndeterminate: Boolean(headerBox?.indeterminate),
      selectedKeyCount: inspect.selectedKeyCount,
      flatRowsLazy: inspect.flatRowsLazy,
      rowsByIdLazy: inspect.rowsByIdLazy,
      visibleSelectedIds:
        document.querySelector('[data-testid="select1m-visible-selected"]')
          ?.textContent ?? '',
      firstVisibleRowId:
        document.querySelector('[data-testid="first-visible-row-id"]')
          ?.textContent ?? '',
      cellChecksum:
        document.querySelector('[data-testid="cell-checksum"]')?.textContent ??
        '',
    }
  }, name)
}

async function runSelect1mScenario(page, baseUrl, opts) {
  const selectRows = opts.rowsExplicit ? opts.rows : 1_000_000
  const selectUrl = `${baseUrl}/?mode=select1m&rows=${selectRows}&seed=${opts.seed}&deferMount=1`

  let cdp = null
  try {
    cdp = await page.context().newCDPSession(page)
    await cdp.send('Performance.enable')
    await cdp.send('HeapProfiler.enable')

    await page.goto(selectUrl, { waitUntil: 'domcontentloaded' })
    await page
      .getByTestId('data-ready')
      .waitFor({ state: 'visible', timeout: 120_000 })

    const dataOnlyHeap = await sampleCdpHeap(cdp)

    await page.getByTestId('mount-table-btn').click()
    await page
      .getByTestId('scroll-container')
      .waitFor({ state: 'visible', timeout: 120_000 })
    await page.waitForFunction(
      (expectedRows) => {
        const rc = Number(
          document.querySelector('[data-testid="row-count"]')?.textContent ?? 0,
        )
        const vis = Number(
          document.querySelector('[data-testid="visible-row-count"]')
            ?.textContent ?? 0,
        )
        const p = window.__scrollPerf
        return (
          rc === expectedRows &&
          vis > 0 &&
          vis < 60 &&
          p &&
          p.mountStart > 0 &&
          p.mountCommitEnd >= p.mountStart &&
          p.mountPaintEnd >= p.mountCommitEnd &&
          p.paintSeq === p.commitSeq
        )
      },
      selectRows,
      { timeout: 120_000 },
    )

    const mountMarks = await page.evaluate(() => {
      const p = window.__scrollPerf
      const commitMs = Math.max(0, p.mountCommitEnd - p.mountStart)
      const paintMs = Math.max(0, p.mountPaintEnd - p.mountStart)
      const tableCoreMs = p.mountTableCoreMs
      const r2 = (n) => Math.round(n * 100) / 100
      return {
        commitMs: r2(commitMs),
        inputToPaintMs: r2(paintMs),
        tableCoreMs: r2(tableCoreMs),
        reactVirtualMs: r2(Math.max(0, commitMs - tableCoreMs)),
        browserPaintMs: r2(Math.max(0, paintMs - commitMs)),
      }
    })

    const parityCheckpoints = []
    parityCheckpoints.push(await readSelect1mParitySnapshot(page, 'mount'))
    const afterMountHeap = await sampleCdpHeap(cdp)

    // Step 1 — Single Row Select (row 0 -> checks lazy flatRows preservation)
    const step1SelectRow0 = await measurePinClick(
      page,
      'select1m-row-0',
      async () => {
        await page.waitForFunction(
          () => {
            const box = document.querySelector('[data-testid="select1m-row-0"]')
            const st = document.querySelector(
              '[data-testid="select1m-all-state"]',
            )?.textContent
            return Boolean(box?.checked) && st === 'some'
          },
          null,
          { timeout: 60_000 },
        )
      },
    )
    const cp1 = await readSelect1mParitySnapshot(page, 'select_row0')
    if (cp1.selectedKeyCount !== 1) {
      throw new Error(
        `select1m Step 1 expected 1 selected row, got ${cp1.selectedKeyCount}`,
      )
    }
    parityCheckpoints.push(cp1)
    const afterRow0Heap = await sampleCdpHeap(cdp)

    // Step 2 — Select All 1M Rows via header checkbox
    const step2SelectAll = await measurePinClick(
      page,
      'select1m-all-checkbox',
      async () => {
        await page.waitForFunction(
          () => {
            const st = document.querySelector(
              '[data-testid="select1m-all-state"]',
            )?.textContent
            const box = document.querySelector(
              '[data-testid="select1m-all-checkbox"]',
            )
            return st === 'all' && Boolean(box?.checked)
          },
          null,
          { timeout: 60_000 },
        )
      },
    )
    const cp2 = await readSelect1mParitySnapshot(page, 'select_all_1m')
    if (cp2.selectedKeyCount !== selectRows) {
      throw new Error(
        `select1m Step 2 expected ${selectRows} selected rows, got ${cp2.selectedKeyCount}`,
      )
    }
    parityCheckpoints.push(cp2)
    const afterSelectAllHeap = await sampleCdpHeap(cdp)

    // Step 3 — Scroll to bottom & uncheck last row (999,999)
    const lastRowId = String(selectRows - 1)
    await runScrollTargetsInPage(page, [selectRows - 1], SCROLL1M_ROW_HEIGHT)
    await page
      .getByTestId(`select1m-row-${lastRowId}`)
      .waitFor({ state: 'visible', timeout: 60_000 })

    const step3UncheckLast = await measurePinClick(
      page,
      `select1m-row-${lastRowId}`,
      async () => {
        await page.waitForFunction(
          (id) => {
            const box = document.querySelector(
              `[data-testid="select1m-row-${id}"]`,
            )
            const st = document.querySelector(
              '[data-testid="select1m-all-state"]',
            )?.textContent
            return !box?.checked && st === 'some'
          },
          lastRowId,
          { timeout: 60_000 },
        )
      },
    )
    const cp3 = await readSelect1mParitySnapshot(page, 'uncheck_last_row')
    if (cp3.selectedKeyCount !== selectRows - 1) {
      throw new Error(
        `select1m Step 3 expected ${selectRows - 1} selected rows, got ${cp3.selectedKeyCount}`,
      )
    }
    parityCheckpoints.push(cp3)

    // Step 4 — Re-check last row (999,999 -> back to ALL selected)
    const step4RecheckLast = await measurePinClick(
      page,
      `select1m-row-${lastRowId}`,
      async () => {
        await page.waitForFunction(
          (id) => {
            const box = document.querySelector(
              `[data-testid="select1m-row-${id}"]`,
            )
            const st = document.querySelector(
              '[data-testid="select1m-all-state"]',
            )?.textContent
            return Boolean(box?.checked) && st === 'all'
          },
          lastRowId,
          { timeout: 60_000 },
        )
      },
    )
    const cp4 = await readSelect1mParitySnapshot(page, 'recheck_last_row')
    if (cp4.selectedKeyCount !== selectRows) {
      throw new Error(
        `select1m Step 4 expected ${selectRows} selected rows, got ${cp4.selectedKeyCount}`,
      )
    }
    parityCheckpoints.push(cp4)

    // Step 5 — Uncheck last row again, then Clear All via toggleAllRowsSelected(false)
    await measurePinClick(page, `select1m-row-${lastRowId}`, async () => {
      await page.waitForFunction(
        (id) => {
          const box = document.querySelector(
            `[data-testid="select1m-row-${id}"]`,
          )
          const st = document.querySelector(
            '[data-testid="select1m-all-state"]',
          )?.textContent
          return !box?.checked && st === 'some'
        },
        lastRowId,
        { timeout: 60_000 },
      )
    })

    const step5ClearAll = await measurePinClick(
      page,
      'clear-selection-btn',
      async () => {
        await page.waitForFunction(
          () => {
            const st = document.querySelector(
              '[data-testid="select1m-all-state"]',
            )?.textContent
            const visSel = document.querySelector(
              '[data-testid="select1m-visible-selected"]',
            )?.textContent
            return st === 'none' && visSel === ''
          },
          null,
          { timeout: 60_000 },
        )
      },
    )
    const cp5 = await readSelect1mParitySnapshot(page, 'after_clear_all')
    if (cp5.selectedKeyCount !== 0) {
      throw new Error(
        `select1m Step 5 expected 0 selected rows, got ${cp5.selectedKeyCount}`,
      )
    }
    parityCheckpoints.push(cp5)
    const afterClearAllHeap = await sampleCdpHeap(cdp)

    const allHeapSamples = [
      dataOnlyHeap,
      afterMountHeap,
      afterRow0Heap,
      afterSelectAllHeap,
      afterClearAllHeap,
    ]
    const peakHeapBeforeGcMb = round2(
      Math.max(...allHeapSamples.map((h) => h.beforeGcMB)),
    )

    return {
      rows: selectRows,
      rowHeightPx: SCROLL1M_ROW_HEIGHT,
      mount: mountMarks,
      heap: {
        dataOnlyHeapMb: dataOnlyHeap.usedMB,
        afterMountHeapMb: afterMountHeap.usedMB,
        mountHeapDeltaMb: round2(afterMountHeap.usedMB - dataOnlyHeap.usedMB),
        afterRow0HeapMb: afterRow0Heap.usedMB,
        row0HeapDeltaMb: round2(afterRow0Heap.usedMB - afterMountHeap.usedMB),
        afterSelectAllHeapMb: afterSelectAllHeap.usedMB,
        selectAllHeapDeltaMb: round2(
          afterSelectAllHeap.usedMB - afterMountHeap.usedMB,
        ),
        afterClearAllHeapMb: afterClearAllHeap.usedMB,
        clearAllRetainedDeltaMb: round2(
          afterClearAllHeap.usedMB - afterMountHeap.usedMB,
        ),
        peakHeapBeforeGcMb,
      },
      steps: {
        selectRow0: { rowId: '0', ...step1SelectRow0 },
        selectAll1m: { rowId: 'all', ...step2SelectAll },
        uncheckLastRow: { rowId: lastRowId, ...step3UncheckLast },
        recheckLastRow: { rowId: lastRowId, ...step4RecheckLast },
        clearAllAfterPartial: { rowId: 'all', ...step5ClearAll },
      },
      parityCheckpoints,
    }
  } finally {
    if (cdp) {
      await cdp.detach().catch(() => {})
    }
  }
}

function aggregateSelect1mRuns(runs) {
  const first = runs[0]
  const medField = (getter) => round2(median(runs.map(getter)))
  const aggStep = (getter) => ({
    rowId: getter(first).rowId,
    commitMs: medField((r) => getter(r).commitMs),
    clickToPaintMs: medField((r) => getter(r).clickToPaintMs),
    inputToPaintMs: medField((r) => getter(r).clickToPaintMs),
    tableCoreMs: medField((r) => getter(r).tableCoreMs),
    headerCheckMs: medField(
      (r) => getter(r).topRowsMs + getter(r).bottomRowsMs,
    ),
    actionMs: medField((r) => getter(r).actionMs),
    reactVirtualMs: medField((r) => getter(r).reactVirtualMs),
    browserPaintMs: medField((r) => getter(r).browserPaintMs),
  })
  return {
    rows: first.rows,
    rowHeightPx: first.rowHeightPx,
    mount: summarize(runs.map((r) => r.mount)),
    heap: {
      dataOnlyHeapMb: medField((r) => r.heap.dataOnlyHeapMb),
      afterMountHeapMb: medField((r) => r.heap.afterMountHeapMb),
      mountHeapDeltaMb: medField((r) => r.heap.mountHeapDeltaMb),
      afterRow0HeapMb: medField((r) => r.heap.afterRow0HeapMb),
      row0HeapDeltaMb: medField((r) => r.heap.row0HeapDeltaMb),
      afterSelectAllHeapMb: medField((r) => r.heap.afterSelectAllHeapMb),
      selectAllHeapDeltaMb: medField((r) => r.heap.selectAllHeapDeltaMb),
      afterClearAllHeapMb: medField((r) => r.heap.afterClearAllHeapMb),
      clearAllRetainedDeltaMb: medField((r) => r.heap.clearAllRetainedDeltaMb),
      peakHeapBeforeGcMb: medField((r) => r.heap.peakHeapBeforeGcMb),
    },
    steps: {
      selectRow0: aggStep((r) => r.steps.selectRow0),
      selectAll1m: aggStep((r) => r.steps.selectAll1m),
      uncheckLastRow: aggStep((r) => r.steps.uncheckLastRow),
      recheckLastRow: aggStep((r) => r.steps.recheckLastRow),
      clearAllAfterPartial: aggStep((r) => r.steps.clearAllAfterPartial),
    },
    parityCheckpoints: first.parityCheckpoints,
  }
}

// ---------------------------------------------------------------------------
// 1,000,000-Row Sorting Scenario (?mode=sort1m / --only=sort1m)
// ---------------------------------------------------------------------------

async function readSort1mParitySnapshot(page, name) {
  return page.evaluate((cpName) => {
    const inspect = window.__sort1mInspect?.() ?? {
      flatRowsLazy: false,
      rowsByIdLazy: false,
      sortedFlatRowsLazy: false,
      sortedRowsByIdLazy: false,
      sortingJson: '[]',
    }
    return {
      name: cpName,
      rowCount: Number(
        document.querySelector('[data-testid="row-count"]')?.textContent ?? 0,
      ),
      sortingJson: inspect.sortingJson,
      flatRowsLazy: inspect.flatRowsLazy,
      rowsByIdLazy: inspect.rowsByIdLazy,
      sortedFlatRowsLazy: inspect.sortedFlatRowsLazy,
      sortedRowsByIdLazy: inspect.sortedRowsByIdLazy,
      firstVisibleRowId:
        document.querySelector('[data-testid="first-visible-row-id"]')
          ?.textContent ?? '',
      lastVisibleRowId:
        document.querySelector('[data-testid="last-visible-row-id"]')
          ?.textContent ?? '',
      cellChecksum:
        document.querySelector('[data-testid="cell-checksum"]')?.textContent ??
        '',
    }
  }, name)
}

async function runSort1mScenario(page, baseUrl, opts) {
  const sortRows = opts.rowsExplicit ? opts.rows : 1_000_000
  const sortUrl = `${baseUrl}/?mode=sort1m&rows=${sortRows}&seed=${opts.seed}&deferMount=1`

  let cdp = null
  try {
    cdp = await page.context().newCDPSession(page)
    await cdp.send('Performance.enable')
    await cdp.send('HeapProfiler.enable')

    await page.goto(sortUrl, { waitUntil: 'domcontentloaded' })
    await page
      .getByTestId('data-ready')
      .waitFor({ state: 'visible', timeout: 120_000 })

    const dataOnlyHeap = await sampleCdpHeap(cdp)

    await page.getByTestId('mount-table-btn').click()
    await page
      .getByTestId('scroll-container')
      .waitFor({ state: 'visible', timeout: 120_000 })
    await page.waitForFunction(
      (expectedRows) => {
        const rc = Number(
          document.querySelector('[data-testid="row-count"]')?.textContent ?? 0,
        )
        const vis = Number(
          document.querySelector('[data-testid="visible-row-count"]')
            ?.textContent ?? 0,
        )
        const p = window.__scrollPerf
        return (
          rc === expectedRows &&
          vis > 0 &&
          vis < 60 &&
          p &&
          p.mountStart > 0 &&
          p.mountCommitEnd >= p.mountStart &&
          p.mountPaintEnd >= p.mountCommitEnd &&
          p.paintSeq === p.commitSeq
        )
      },
      sortRows,
      { timeout: 120_000 },
    )

    const mountMarks = await page.evaluate(() => {
      const p = window.__scrollPerf
      const commitMs = Math.max(0, p.mountCommitEnd - p.mountStart)
      const paintMs = Math.max(0, p.mountPaintEnd - p.mountStart)
      const tableCoreMs = p.mountTableCoreMs
      const r2 = (n) => Math.round(n * 100) / 100
      return {
        commitMs: r2(commitMs),
        inputToPaintMs: r2(paintMs),
        tableCoreMs: r2(tableCoreMs),
        reactVirtualMs: r2(Math.max(0, commitMs - tableCoreMs)),
        browserPaintMs: r2(Math.max(0, paintMs - commitMs)),
      }
    })

    const parityCheckpoints = []
    parityCheckpoints.push(await readSort1mParitySnapshot(page, 'mount'))
    const afterMountHeap = await sampleCdpHeap(cdp)

    const clickSortAndWait = async (btnTestId, colId, prevStateJson) => {
      return measurePinClick(page, btnTestId, async () => {
        await page.waitForFunction(
          ({ cid, prev }) => {
            const st =
              document.querySelector('[data-testid="sort1m-state"]')
                ?.textContent ?? '[]'
            if (st === prev) return false
            try {
              const arr = JSON.parse(st)
              if (cid === null) return arr.length === 0
              return arr.length === 1 && arr[0]?.id === cid
            } catch {
              return false
            }
          },
          { cid: colId, prev: prevStateJson },
          { timeout: 120_000 },
        )
      })
    }

    // Step 1 — Cold Numeric Sort (salary, stock default alphanumeric)
    const step1SalaryCold = await clickSortAndWait(
      'sort1m-btn-salary',
      'salary',
      '[]',
    )
    const cp1 = await readSort1mParitySnapshot(page, 'salary_cold')
    parityCheckpoints.push(cp1)
    const afterSalaryColdHeap = await sampleCdpHeap(cdp)

    // Step 2 — Warm Numeric Flip (salary opposite dir)
    const step2SalaryFlip = await clickSortAndWait(
      'sort1m-btn-salary',
      'salary',
      cp1.sortingJson,
    )
    const cp2 = await readSort1mParitySnapshot(page, 'salary_flip')
    parityCheckpoints.push(cp2)

    // Step 3 — Cold String Sort (dept, low-cardinality stock alphanumeric)
    const step3DeptCold = await clickSortAndWait(
      'sort1m-btn-dept',
      'dept',
      cp2.sortingJson,
    )
    const cp3 = await readSort1mParitySnapshot(page, 'dept_cold')
    parityCheckpoints.push(cp3)
    const afterDeptColdHeap = await sampleCdpHeap(cdp)

    // Step 4 — Warm String Flip (dept opposite dir)
    const step4DeptFlip = await clickSortAndWait(
      'sort1m-btn-dept',
      'dept',
      cp3.sortingJson,
    )
    const cp4 = await readSort1mParitySnapshot(page, 'dept_flip')
    parityCheckpoints.push(cp4)

    // Step 5 — Cold Numeric Sort (score, sortFn: 'basic')
    const step5ScoreCold = await clickSortAndWait(
      'sort1m-btn-score',
      'score',
      cp4.sortingJson,
    )
    const cp5 = await readSort1mParitySnapshot(page, 'score_basic_cold')
    parityCheckpoints.push(cp5)
    const afterScoreBasicHeap = await sampleCdpHeap(cdp)

    // Step 6 — Warm Numeric Flip (score, sortFn: 'basic')
    const step6ScoreFlip = await clickSortAndWait(
      'sort1m-btn-score',
      'score',
      cp5.sortingJson,
    )
    const cp6 = await readSort1mParitySnapshot(page, 'score_basic_flip')
    parityCheckpoints.push(cp6)

    // Step 7 — Clear Sort (checks permanent retained heap from sortKeysCache)
    const step7ClearSort = await clickSortAndWait(
      'reset-sort-btn',
      null,
      cp6.sortingJson,
    )
    const cp7 = await readSort1mParitySnapshot(page, 'after_clear_sort')
    parityCheckpoints.push(cp7)
    const afterClearSortHeap = await sampleCdpHeap(cdp)

    const allHeapSamples = [
      dataOnlyHeap,
      afterMountHeap,
      afterSalaryColdHeap,
      afterDeptColdHeap,
      afterScoreBasicHeap,
      afterClearSortHeap,
    ]
    const peakHeapBeforeGcMb = round2(
      Math.max(...allHeapSamples.map((h) => h.beforeGcMB)),
    )

    return {
      rows: sortRows,
      rowHeightPx: SCROLL1M_ROW_HEIGHT,
      mount: mountMarks,
      heap: {
        dataOnlyHeapMb: dataOnlyHeap.usedMB,
        afterMountHeapMb: afterMountHeap.usedMB,
        mountHeapDeltaMb: round2(afterMountHeap.usedMB - dataOnlyHeap.usedMB),
        afterSalaryColdHeapMb: afterSalaryColdHeap.usedMB,
        salaryColdHeapDeltaMb: round2(
          afterSalaryColdHeap.usedMB - afterMountHeap.usedMB,
        ),
        afterDeptColdHeapMb: afterDeptColdHeap.usedMB,
        deptColdHeapDeltaMb: round2(
          afterDeptColdHeap.usedMB - afterMountHeap.usedMB,
        ),
        afterScoreBasicHeapMb: afterScoreBasicHeap.usedMB,
        scoreBasicHeapDeltaMb: round2(
          afterScoreBasicHeap.usedMB - afterMountHeap.usedMB,
        ),
        afterClearSortHeapMb: afterClearSortHeap.usedMB,
        clearSortRetainedDeltaMb: round2(
          afterClearSortHeap.usedMB - afterMountHeap.usedMB,
        ),
        peakHeapBeforeGcMb,
      },
      steps: {
        salaryCold: { colId: 'salary', ...step1SalaryCold },
        salaryFlip: { colId: 'salary', ...step2SalaryFlip },
        deptCold: { colId: 'dept', ...step3DeptCold },
        deptFlip: { colId: 'dept', ...step4DeptFlip },
        scoreBasicCold: { colId: 'score', ...step5ScoreCold },
        scoreBasicFlip: { colId: 'score', ...step6ScoreFlip },
        clearSort: { colId: 'none', ...step7ClearSort },
      },
      parityCheckpoints,
    }
  } finally {
    if (cdp) {
      await cdp.detach().catch(() => {})
    }
  }
}

function aggregateSort1mRuns(runs) {
  const first = runs[0]
  const medField = (getter) => round2(median(runs.map(getter)))
  const aggStep = (getter) => ({
    colId: getter(first).colId,
    commitMs: medField((r) => getter(r).commitMs),
    clickToPaintMs: medField((r) => getter(r).clickToPaintMs),
    inputToPaintMs: medField((r) => getter(r).clickToPaintMs),
    tableCoreMs: medField((r) => getter(r).tableCoreMs),
    sortModelMs: medField((r) => getter(r).centerRowsMs),
    actionMs: medField((r) => getter(r).actionMs),
    reactVirtualMs: medField((r) => getter(r).reactVirtualMs),
    browserPaintMs: medField((r) => getter(r).browserPaintMs),
  })
  return {
    rows: first.rows,
    rowHeightPx: first.rowHeightPx,
    mount: summarize(runs.map((r) => r.mount)),
    heap: {
      dataOnlyHeapMb: medField((r) => r.heap.dataOnlyHeapMb),
      afterMountHeapMb: medField((r) => r.heap.afterMountHeapMb),
      mountHeapDeltaMb: medField((r) => r.heap.mountHeapDeltaMb),
      afterSalaryColdHeapMb: medField((r) => r.heap.afterSalaryColdHeapMb),
      salaryColdHeapDeltaMb: medField((r) => r.heap.salaryColdHeapDeltaMb),
      afterDeptColdHeapMb: medField((r) => r.heap.afterDeptColdHeapMb),
      deptColdHeapDeltaMb: medField((r) => r.heap.deptColdHeapDeltaMb),
      afterScoreBasicHeapMb: medField((r) => r.heap.afterScoreBasicHeapMb),
      scoreBasicHeapDeltaMb: medField((r) => r.heap.scoreBasicHeapDeltaMb),
      afterClearSortHeapMb: medField((r) => r.heap.afterClearSortHeapMb),
      clearSortRetainedDeltaMb: medField((r) => r.heap.clearSortRetainedDeltaMb),
      peakHeapBeforeGcMb: medField((r) => r.heap.peakHeapBeforeGcMb),
    },
    steps: {
      salaryCold: aggStep((r) => r.steps.salaryCold),
      salaryFlip: aggStep((r) => r.steps.salaryFlip),
      deptCold: aggStep((r) => r.steps.deptCold),
      deptFlip: aggStep((r) => r.steps.deptFlip),
      scoreBasicCold: aggStep((r) => r.steps.scoreBasicCold),
      scoreBasicFlip: aggStep((r) => r.steps.scoreBasicFlip),
      clearSort: aggStep((r) => r.steps.clearSort),
    },
    parityCheckpoints: first.parityCheckpoints,
  }
}

// ---------------------------------------------------------------------------
// 1,000,000-Row Column Filtering + Global Search Scenario (--only=filter1m)
// ---------------------------------------------------------------------------

async function readFilter1mParitySnapshot(page, name) {
  return page.evaluate((cpName) => {
    const inspect = window.__filter1mInspect?.() ?? {
      flatRowsLazy: false,
      rowsByIdLazy: false,
      filteredFlatRowsLazy: false,
      filteredRowsByIdLazy: false,
      columnFiltersJson: '[]',
      globalFilter: '',
    }
    return {
      name: cpName,
      rowCount: Number(
        document.querySelector('[data-testid="row-count"]')?.textContent ?? 0,
      ),
      columnFiltersJson: inspect.columnFiltersJson,
      globalFilter: inspect.globalFilter,
      flatRowsLazy: inspect.flatRowsLazy,
      rowsByIdLazy: inspect.rowsByIdLazy,
      filteredFlatRowsLazy: inspect.filteredFlatRowsLazy,
      filteredRowsByIdLazy: inspect.filteredRowsByIdLazy,
      firstVisibleRowId:
        document.querySelector('[data-testid="first-visible-row-id"]')
          ?.textContent ?? '',
      lastVisibleRowId:
        document.querySelector('[data-testid="last-visible-row-id"]')
          ?.textContent ?? '',
      cellChecksum:
        document.querySelector('[data-testid="cell-checksum"]')?.textContent ??
        '',
    }
  }, name)
}

async function runFilter1mScenario(page, baseUrl, opts) {
  const filterRows = opts.rowsExplicit ? opts.rows : 1_000_000
  const filterUrl = `${baseUrl}/?mode=filter1m&rows=${filterRows}&seed=${opts.seed}&deferMount=1`

  let cdp = null
  try {
    cdp = await page.context().newCDPSession(page)
    await cdp.send('Performance.enable')
    await cdp.send('HeapProfiler.enable')

    await page.goto(filterUrl, { waitUntil: 'domcontentloaded' })
    await page
      .getByTestId('data-ready')
      .waitFor({ state: 'visible', timeout: 120_000 })

    const dataOnlyHeap = await sampleCdpHeap(cdp)

    await page.getByTestId('mount-table-btn').click()
    await page
      .getByTestId('scroll-container')
      .waitFor({ state: 'visible', timeout: 120_000 })
    await page.waitForFunction(
      (expectedRows) => {
        const rc = Number(
          document.querySelector('[data-testid="row-count"]')?.textContent ?? 0,
        )
        const vis = Number(
          document.querySelector('[data-testid="visible-row-count"]')
            ?.textContent ?? 0,
        )
        const p = window.__scrollPerf
        return (
          rc === expectedRows &&
          vis > 0 &&
          vis < 60 &&
          p &&
          p.mountStart > 0 &&
          p.mountCommitEnd >= p.mountStart &&
          p.mountPaintEnd >= p.mountCommitEnd &&
          p.paintSeq === p.commitSeq
        )
      },
      filterRows,
      { timeout: 120_000 },
    )

    const mountMarks = await page.evaluate(() => {
      const p = window.__scrollPerf
      const commitMs = Math.max(0, p.mountCommitEnd - p.mountStart)
      const paintMs = Math.max(0, p.mountPaintEnd - p.mountStart)
      const tableCoreMs = p.mountTableCoreMs
      const r2 = (n) => Math.round(n * 100) / 100
      return {
        commitMs: r2(commitMs),
        inputToPaintMs: r2(paintMs),
        tableCoreMs: r2(tableCoreMs),
        reactVirtualMs: r2(Math.max(0, commitMs - tableCoreMs)),
        browserPaintMs: r2(Math.max(0, paintMs - commitMs)),
      }
    })

    const parityCheckpoints = []
    parityCheckpoints.push(await readFilter1mParitySnapshot(page, 'mount'))
    const afterMountHeap = await sampleCdpHeap(cdp)

    const clickFilterAndWait = async (btnTestId, prevStateJson) => {
      return measurePinClick(page, btnTestId, async () => {
        await page.waitForFunction(
          (prev) => {
            const st =
              document.querySelector('[data-testid="filter1m-state"]')
                ?.textContent ?? '{}'
            return st !== prev
          },
          prevStateJson,
          { timeout: 180_000 },
        )
      })
    }

    const readFilterStateJson = () =>
      page.evaluate(
        () =>
          document.querySelector('[data-testid="filter1m-state"]')
            ?.textContent ?? '{}',
      )

    // Step 1 — Column Filter: dept includes "eng" (auto -> includesString)
    let prevState = await readFilterStateJson()
    const step1ColDeptEng = await clickFilterAndWait(
      'filter1m-dept-eng',
      prevState,
    )
    const cp1 = await readFilter1mParitySnapshot(page, 'col_dept_eng')
    parityCheckpoints.push(cp1)
    const afterColDeptHeap = await sampleCdpHeap(cdp)

    // Step 2 — Multi-Column Filter: dept "eng" + salary [120000, 180000]
    prevState = await readFilterStateJson()
    const step2ColDeptSalary = await clickFilterAndWait(
      'filter1m-dept-salary',
      prevState,
    )
    const cp2 = await readFilter1mParitySnapshot(page, 'col_dept_salary')
    parityCheckpoints.push(cp2)

    // Step 3 — Clear Column Filters
    prevState = await readFilterStateJson()
    const step3ClearCol = await clickFilterAndWait(
      'filter1m-clear-col',
      prevState,
    )
    const cp3 = await readFilter1mParitySnapshot(page, 'after_clear_col')
    parityCheckpoints.push(cp3)
    const afterClearColHeap = await sampleCdpHeap(cdp)

    // Step 4 — Global Search Cold: "ali" across all 15 columns × 1,000,000 rows
    prevState = await readFilterStateJson()
    const step4GlobalAli = await clickFilterAndWait(
      'filter1m-global-ali',
      prevState,
    )
    const cp4 = await readFilter1mParitySnapshot(page, 'global_ali')
    parityCheckpoints.push(cp4)
    const afterGlobalAliHeap = await sampleCdpHeap(cdp)

    // Step 5 — Global Search Monotonic Narrowing: "alice c"
    prevState = await readFilterStateJson()
    const step5GlobalAliceC = await clickFilterAndWait(
      'filter1m-global-alice-c',
      prevState,
    )
    const cp5 = await readFilter1mParitySnapshot(page, 'global_alice_c')
    parityCheckpoints.push(cp5)

    // Step 6 — Clear Global Search (measures permanent retained heap)
    prevState = await readFilterStateJson()
    const step6ClearGlobal = await clickFilterAndWait(
      'filter1m-clear-global',
      prevState,
    )
    const cp6 = await readFilter1mParitySnapshot(page, 'after_clear_global')
    parityCheckpoints.push(cp6)
    const afterClearGlobalHeap = await sampleCdpHeap(cdp)

    const allHeapSamples = [
      dataOnlyHeap,
      afterMountHeap,
      afterColDeptHeap,
      afterClearColHeap,
      afterGlobalAliHeap,
      afterClearGlobalHeap,
    ]
    const peakHeapBeforeGcMb = round2(
      Math.max(...allHeapSamples.map((h) => h.beforeGcMB)),
    )

    return {
      rows: filterRows,
      rowHeightPx: SCROLL1M_ROW_HEIGHT,
      mount: mountMarks,
      heap: {
        dataOnlyHeapMb: dataOnlyHeap.usedMB,
        afterMountHeapMb: afterMountHeap.usedMB,
        mountHeapDeltaMb: round2(afterMountHeap.usedMB - dataOnlyHeap.usedMB),
        afterColDeptHeapMb: afterColDeptHeap.usedMB,
        colDeptHeapDeltaMb: round2(
          afterColDeptHeap.usedMB - afterMountHeap.usedMB,
        ),
        afterClearColHeapMb: afterClearColHeap.usedMB,
        clearColRetainedDeltaMb: round2(
          afterClearColHeap.usedMB - afterMountHeap.usedMB,
        ),
        afterGlobalAliHeapMb: afterGlobalAliHeap.usedMB,
        globalAliHeapDeltaMb: round2(
          afterGlobalAliHeap.usedMB - afterMountHeap.usedMB,
        ),
        afterClearGlobalHeapMb: afterClearGlobalHeap.usedMB,
        clearGlobalRetainedDeltaMb: round2(
          afterClearGlobalHeap.usedMB - afterMountHeap.usedMB,
        ),
        totalRetainedVsDataMb: round2(
          afterClearGlobalHeap.usedMB - dataOnlyHeap.usedMB,
        ),
        peakHeapBeforeGcMb,
      },
      steps: {
        colDeptEng: { matchedRows: cp1.rowCount, ...step1ColDeptEng },
        colDeptSalary: { matchedRows: cp2.rowCount, ...step2ColDeptSalary },
        clearCol: { matchedRows: cp3.rowCount, ...step3ClearCol },
        globalAli: { matchedRows: cp4.rowCount, ...step4GlobalAli },
        globalAliceC: { matchedRows: cp5.rowCount, ...step5GlobalAliceC },
        clearGlobal: { matchedRows: cp6.rowCount, ...step6ClearGlobal },
      },
      parityCheckpoints,
    }
  } finally {
    if (cdp) {
      await cdp.detach().catch(() => {})
    }
  }
}

function aggregateFilter1mRuns(runs) {
  const first = runs[0]
  const medField = (getter) => round2(median(runs.map(getter)))
  const aggStep = (getter) => ({
    matchedRows: getter(first).matchedRows,
    commitMs: medField((r) => getter(r).commitMs),
    clickToPaintMs: medField((r) => getter(r).clickToPaintMs),
    inputToPaintMs: medField((r) => getter(r).clickToPaintMs),
    tableCoreMs: medField((r) => getter(r).tableCoreMs),
    filterModelMs: medField((r) => getter(r).centerRowsMs),
    actionMs: medField((r) => getter(r).actionMs),
    reactVirtualMs: medField((r) => getter(r).reactVirtualMs),
    browserPaintMs: medField((r) => getter(r).browserPaintMs),
  })
  return {
    rows: first.rows,
    rowHeightPx: first.rowHeightPx,
    mount: summarize(runs.map((r) => r.mount)),
    heap: {
      dataOnlyHeapMb: medField((r) => r.heap.dataOnlyHeapMb),
      afterMountHeapMb: medField((r) => r.heap.afterMountHeapMb),
      mountHeapDeltaMb: medField((r) => r.heap.mountHeapDeltaMb),
      afterColDeptHeapMb: medField((r) => r.heap.afterColDeptHeapMb),
      colDeptHeapDeltaMb: medField((r) => r.heap.colDeptHeapDeltaMb),
      afterClearColHeapMb: medField((r) => r.heap.afterClearColHeapMb),
      clearColRetainedDeltaMb: medField((r) => r.heap.clearColRetainedDeltaMb),
      afterGlobalAliHeapMb: medField((r) => r.heap.afterGlobalAliHeapMb),
      globalAliHeapDeltaMb: medField((r) => r.heap.globalAliHeapDeltaMb),
      afterClearGlobalHeapMb: medField((r) => r.heap.afterClearGlobalHeapMb),
      clearGlobalRetainedDeltaMb: medField(
        (r) => r.heap.clearGlobalRetainedDeltaMb,
      ),
      totalRetainedVsDataMb: medField((r) => r.heap.totalRetainedVsDataMb),
      peakHeapBeforeGcMb: medField((r) => r.heap.peakHeapBeforeGcMb),
    },
    steps: {
      colDeptEng: aggStep((r) => r.steps.colDeptEng),
      colDeptSalary: aggStep((r) => r.steps.colDeptSalary),
      clearCol: aggStep((r) => r.steps.clearCol),
      globalAli: aggStep((r) => r.steps.globalAli),
      globalAliceC: aggStep((r) => r.steps.globalAliceC),
      clearGlobal: aggStep((r) => r.steps.clearGlobal),
    },
    parityCheckpoints: first.parityCheckpoints,
  }
}

// ---------------------------------------------------------------------------
// Aggregation & Reporting
// ---------------------------------------------------------------------------

function aggregateSearchRuns(runs) {
  const perKeystroke = []
  for (let k = 0; k < EXPECTED_SEARCH_TERM.length; k++) {
    const samples = runs.map((r) => r.perKeystroke[k])
    perKeystroke.push({
      keystroke: k + 1,
      char: samples[0].char,
      prefix: samples[0].prefix,
      matchedRows: samples[0].matchedRows,
      firstRowId: samples[0].firstRowId,
      renderedDomRows: samples[0].renderedDomRows,
      ...summarize(samples),
    })
  }
  return {
    total: summarize(runs.map((r) => r.total)),
    worstKeystroke: summarize(runs.map((r) => r.worstKeystroke)),
    perKeystroke,
  }
}

function aggregateMetricMap(runs, keys) {
  const out = {}
  for (const key of keys) {
    const samples = runs.map((r) => r[key])
    out[key] = {
      ...summarize(samples),
      verifiedRowCount: samples[0].snapshot.rowCount,
      verifiedFirstRowId: samples[0].snapshot.firstRowId,
      verifiedDomRows: samples[0].snapshot.renderedDomRows,
    }
  }
  return out
}

function aggregateSelectionRuns(runs, keys) {
  const out = {}
  for (const key of keys) {
    const samples = runs.map((r) => r[key])
    out[key] = {
      ...summarize(samples),
      verifiedRowCount: samples[0].snapshot.rowCount,
      verifiedFirstRowId: samples[0].snapshot.firstRowId,
      verifiedDomRows: samples[0].snapshot.renderedDomRows,
      verifiedSelectedCount: samples[0].snapshot.selectedCount,
      verifiedHeaderChecked: samples[0].snapshot.headerSelectChecked,
      verifiedVisibleCheckedCount: samples[0].snapshot.visibleRowCheckedCount,
    }
  }
  return out
}

function aggregateColFilterTypingRuns(runs) {
  const perKeystroke = []
  for (let k = 0; k < EXPECTED_COL_FILTER_DEPT_TERM.length; k++) {
    const samples = runs.map((r) => r.perKeystroke[k])
    perKeystroke.push({
      keystroke: k + 1,
      char: samples[0].char,
      prefix: samples[0].prefix,
      matchedRows: samples[0].matchedRows,
      firstRowId: samples[0].firstRowId,
      renderedDomRows: samples[0].renderedDomRows,
      deptFacetCount: samples[0].deptFacetCount,
      deptFacetChecksum: samples[0].deptFacetChecksum,
      salaryFacetMinMax: samples[0].salaryFacetMinMax,
      ...summarize(samples),
    })
  }
  return {
    total: summarize(runs.map((r) => r.total)),
    worstKeystroke: summarize(runs.map((r) => r.worstKeystroke)),
    perKeystroke,
  }
}

function aggregateColFilterFacetRuns(runs) {
  const enableSamples = runs.map((r) => r.col_filter_facet_enable)
  return {
    col_filter_facet_enable: {
      ...summarize(enableSamples),
      verifiedRowCount: enableSamples[0].snapshot.rowCount,
      verifiedFirstRowId: enableSamples[0].snapshot.firstRowId,
      verifiedDomRows: enableSamples[0].snapshot.renderedDomRows,
      verifiedDeptFacetCount: enableSamples[0].snapshot.deptFacetCount,
      verifiedDeptFacetChecksum: enableSamples[0].snapshot.deptFacetChecksum,
      verifiedSalaryFacetMinMax: enableSamples[0].snapshot.salaryFacetMinMax,
    },
    col_filter_self_edit_typing: aggregateColFilterTypingRuns(
      runs.map((r) => r.col_filter_self_edit_typing),
    ),
  }
}

function printMarkdownReport(report) {
  const lines = []
  lines.push(
    `# Real-Browser React 19 + TanStack Virtual E2E Benchmark (${report.label})`,
  )
  lines.push('')
  lines.push(
    `- **Rows**: ${report.rows.toLocaleString('en-US')} | **Seed**: ${report.seed} | **Measured Runs**: ${report.runs} (warmup: ${report.warmup}) | **Viewport**: 1400x900`,
  )
  lines.push(`- **Dist**: \`${report.distDir}\``)
  lines.push('')

  const hasDefaultScenarios = Boolean(
    report.scenarios.searchAuto ||
      report.scenarios.searchExplicit ||
      report.scenarios.sorting ||
      report.scenarios.grouping ||
      report.scenarios.selection ||
      report.scenarios.colFilterFacet,
  )

  if (hasDefaultScenarios) {
    lines.push(
      '## Summary (3-Layer Split: TableCore + React/Virtual + BrowserPaint = Input-to-Paint)',
    )
    lines.push('')
    lines.push(
      '| Scenario | Metric | Median Paint (ms) | p95 Paint (ms) | TableCore (ms) | React+Virt (ms) | BrowserPaint (ms) | DOM Verify |',
    )
    lines.push('| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |')
  }

  const addRow = (scenario, name, m, verify) => {
    lines.push(
      `| ${scenario} | \`${name}\` | ${m.medianPaintMs.toFixed(2)} | ${m.p95PaintMs.toFixed(2)} | ${m.medianTableCoreMs.toFixed(2)} | ${m.medianReactVirtualMs.toFixed(2)} | ${m.medianBrowserPaintMs.toFixed(2)} | ${verify} |`,
    )
  }

  if (report.scenarios.searchAuto) {
    const lastAuto =
      report.scenarios.searchAuto.perKeystroke[
        report.scenarios.searchAuto.perKeystroke.length - 1
      ]
    addRow(
      'Search (Auto)',
      'search_auto_10char_total',
      report.scenarios.searchAuto.total,
      `10 chars -> ${lastAuto.matchedRows} rows`,
    )
    addRow(
      'Search (Auto)',
      'search_auto_worst_key',
      report.scenarios.searchAuto.worstKeystroke,
      'peak single keystroke',
    )
  }

  if (report.scenarios.searchExplicit) {
    const lastExplicit =
      report.scenarios.searchExplicit.perKeystroke[
        report.scenarios.searchExplicit.perKeystroke.length - 1
      ]
    addRow(
      'Search (Explicit)',
      'search_explicit_10char_total',
      report.scenarios.searchExplicit.total,
      `10 chars -> ${lastExplicit.matchedRows} rows`,
    )
    addRow(
      'Search (Explicit)',
      'search_explicit_worst_key',
      report.scenarios.searchExplicit.worstKeystroke,
      'peak single keystroke',
    )
  }

  if (report.scenarios.sorting) {
    for (const [k, m] of Object.entries(report.scenarios.sorting)) {
      addRow(
        'Header Sort',
        k,
        m,
        `${m.verifiedRowCount} rows, first=${m.verifiedFirstRowId}, dom=${m.verifiedDomRows}`,
      )
    }
  }

  if (report.scenarios.grouping) {
    for (const [k, m] of Object.entries(report.scenarios.grouping.metrics)) {
      addRow(
        '3-Level Group',
        k,
        m,
        `${m.verifiedRowCount} rows, first=${m.verifiedFirstRowId}, dom=${m.verifiedDomRows}`,
      )
    }
  }

  if (report.scenarios.selection) {
    for (const [k, m] of Object.entries(report.scenarios.selection)) {
      addRow(
        'Bulk Selection',
        k,
        m,
        `selected=${m.verifiedSelectedCount}, header=${m.verifiedHeaderChecked}, checked=${m.verifiedVisibleCheckedCount}/${m.verifiedDomRows}`,
      )
    }
  }

  if (report.scenarios.colFilterFacet) {
    const cf = report.scenarios.colFilterFacet
    const en = cf.col_filter_facet_enable
    addRow(
      'Col Filter + Facet',
      'col_filter_facet_enable',
      en,
      `${en.verifiedRowCount} rows, facets=${en.verifiedDeptFacetCount}, sal=${en.verifiedSalaryFacetMinMax}, dom=${en.verifiedDomRows}`,
    )
    const lastKey =
      cf.col_filter_self_edit_typing.perKeystroke[
        cf.col_filter_self_edit_typing.perKeystroke.length - 1
      ]
    addRow(
      'Col Filter + Facet',
      'col_filter_self_edit_typing_total',
      cf.col_filter_self_edit_typing.total,
      `3 chars ("eng") -> ${lastKey.matchedRows} rows, facets=${lastKey.deptFacetCount}, sal=${lastKey.salaryFacetMinMax}`,
    )
    addRow(
      'Col Filter + Facet',
      'col_filter_self_edit_typing_worst_key',
      cf.col_filter_self_edit_typing.worstKeystroke,
      'peak single keystroke',
    )
  }

  for (const [title, searchResult] of [
    [
      'Scenario A: Global Search Per-Keystroke (Default Auto `getColumnCanGlobalFilter`)',
      report.scenarios.searchAuto,
    ],
    [
      'Scenario B: Global Search Per-Keystroke (Explicit `() => true`)',
      report.scenarios.searchExplicit,
    ],
  ]) {
    if (!searchResult) continue
    lines.push('')
    lines.push(`## ${title}`)
    lines.push('')
    lines.push(
      '| Key # | Prefix | Matched Rows | DOM Rows | Median Paint (ms) | TableCore (ms) | React+Virt (ms) | BrowserPaint (ms) | p95 Paint (ms) |',
    )
    lines.push('| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |')
    for (const k of searchResult.perKeystroke) {
      lines.push(
        `| ${k.keystroke} | \`${k.prefix}\` | ${k.matchedRows.toLocaleString('en-US')} | ${k.renderedDomRows} | ${k.medianPaintMs.toFixed(2)} | ${k.medianTableCoreMs.toFixed(2)} | ${k.medianReactVirtualMs.toFixed(2)} | ${k.medianBrowserPaintMs.toFixed(2)} | ${k.p95PaintMs.toFixed(2)} |`,
      )
    }
  }

  if (report.scenarios.colFilterFacet) {
    lines.push('')
    lines.push(
      '## Scenario C: Multi-Column Filter + Live Faceted Self-Edit Per-Keystroke (`salary: [70000, 180000]`, typing `"eng"` in `department`)',
    )
    lines.push('')
    lines.push(
      '| Key # | Prefix | Matched Rows | Dept Facets | Salary Min..Max | DOM Rows | Median Paint (ms) | TableCore (ms) | Facet (ms) | React+Virt (ms) | BrowserPaint (ms) | p95 Paint (ms) |',
    )
    lines.push(
      '| ---: | --- | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    )
    for (const k of report.scenarios.colFilterFacet.col_filter_self_edit_typing
      .perKeystroke) {
      lines.push(
        `| ${k.keystroke} | \`${k.prefix}\` | ${k.matchedRows.toLocaleString('en-US')} | ${k.deptFacetCount} | \`${k.salaryFacetMinMax}\` | ${k.renderedDomRows} | ${k.medianPaintMs.toFixed(2)} | ${k.medianTableCoreMs.toFixed(2)} | ${(k.medianFacetMs ?? 0).toFixed(2)} | ${k.medianReactVirtualMs.toFixed(2)} | ${k.medianBrowserPaintMs.toFixed(2)} | ${k.p95PaintMs.toFixed(2)} |`,
      )
    }
  }

  if (report.scenarios.scroll1m) {
    const s1m = report.scenarios.scroll1m
    const h = s1m.heap
    const m = s1m.mount
    const f = s1m.framesAll
    const pe = s1m.phaseEnds
    lines.push('')
    lines.push(
      `## 1,000,000-Row Virtualized Scroll Benchmark (${s1m.rows.toLocaleString('en-US')} rows × 15 cols, rowHeight=${s1m.rowHeightPx}px, ${s1m.distinctRowsScrolled.toLocaleString('en-US')} distinct rows scrolled across ${f.frames} frames)`,
    )
    lines.push('')
    lines.push('### Mount & Live Chromium JS Heap Trajectory (CDP `JSHeapUsedSize` after GC)')
    lines.push('')
    lines.push('| Checkpoint | Value | Delta vs Baseline / Mount |')
    lines.push('| --- | ---: | ---: |')
    lines.push(
      `| 1M Mount-to-Paint (median / p95) | ${m.medianPaintMs.toFixed(2)} ms / ${m.p95PaintMs.toFixed(2)} ms | TableCore ${m.medianTableCoreMs.toFixed(2)} ms · React+Virt ${m.medianReactVirtualMs.toFixed(2)} ms · Paint ${m.medianBrowserPaintMs.toFixed(2)} ms |`,
    )
    lines.push(
      `| Baseline Data Heap (pre-mount) | ${h.baselineDataHeapMB.toFixed(2)} MB | baseline |`,
    )
    lines.push(
      `| After 1M Table Mount | ${h.mountHeapMB.toFixed(2)} MB | +${h.mountHeapDeltaMB.toFixed(2)} MB vs data |`,
    )
    lines.push(
      `| After Phase 1 (row ${pe.p1End.toLocaleString('en-US')}) | ${h.phase1HeapMB.toFixed(2)} MB | ${h.phase1ScrollDeltaMB >= 0 ? '+' : ''}${h.phase1ScrollDeltaMB.toFixed(2)} MB vs mount |`,
    )
    lines.push(
      `| After Phase 2 (row ${pe.p2End.toLocaleString('en-US')}) | ${h.phase2HeapMB.toFixed(2)} MB | ${h.phase2ScrollDeltaMB >= 0 ? '+' : ''}${h.phase2ScrollDeltaMB.toFixed(2)} MB vs mount |`,
    )
    lines.push(
      `| After Phase 3 (row ${pe.p3End.toLocaleString('en-US')}) | ${h.phase3HeapMB.toFixed(2)} MB | ${h.phase3ScrollDeltaMB >= 0 ? '+' : ''}${h.phase3ScrollDeltaMB.toFixed(2)} MB vs mount |`,
    )
    lines.push(
      `| After Deep Jumps (25% / 50% / 75% / tail) | ${h.finalHeapMB.toFixed(2)} MB | **${h.scrollRetainedHeapDeltaMB >= 0 ? '+' : ''}${h.scrollRetainedHeapDeltaMB.toFixed(2)} MB retained** |`,
    )
    lines.push(
      `| Peak Heap (before GC / after GC) | ${h.peakHeapBeforeGcMB.toFixed(2)} MB / ${h.peakLiveHeapAfterGcMB.toFixed(2)} MB | GC headroom |`,
    )

    lines.push('')
    lines.push('### Per-Frame Scroll-to-Paint Latency & 3-Layer Split')
    lines.push('')
    lines.push(
      '| Phase | Frames | p50 Paint (ms) | p95 Paint (ms) | p99 Paint (ms) | Max Paint (ms) | p50 Core (ms) | p95 Core (ms) | p50 React+Virt (ms) | p50 PaintLayer (ms) | Jank >16.7ms | Jank >50ms |',
    )
    lines.push(
      '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    )
    const addScrollPhaseRow = (label, st) => {
      lines.push(
        `| ${label} | ${st.frames} | ${st.p50PaintMs.toFixed(2)} | ${st.p95PaintMs.toFixed(2)} | ${st.p99PaintMs.toFixed(2)} | ${st.maxPaintMs.toFixed(2)} | ${st.p50TableCoreMs.toFixed(2)} | ${st.p95TableCoreMs.toFixed(2)} | ${st.p50ReactVirtualMs.toFixed(2)} | ${st.p50BrowserPaintMs.toFixed(2)} | ${st.jankFramesGt16_7ms} (${st.jankPctGt16_7ms.toFixed(1)}%) | ${st.jankFramesGt50ms} (${st.jankPctGt50ms.toFixed(1)}%) |`,
      )
    }
    addScrollPhaseRow('**All Scroll Frames**', s1m.framesAll)
    addScrollPhaseRow(`Phase 1 (0 -> ${pe.p1End.toLocaleString('en-US')})`, s1m.phases.phase1)
    addScrollPhaseRow(
      `Phase 2 (${pe.p1End.toLocaleString('en-US')} -> ${pe.p2End.toLocaleString('en-US')})`,
      s1m.phases.phase2,
    )
    addScrollPhaseRow(
      `Phase 3 (${pe.p2End.toLocaleString('en-US')} -> ${pe.p3End.toLocaleString('en-US')})`,
      s1m.phases.phase3,
    )
    addScrollPhaseRow('Deep Jumps (25%/50%/75%/tail)', s1m.phases.deepJumps)

    lines.push('')
    lines.push('### DOM Parity Checkpoints')
    lines.push('')
    lines.push(
      '| Checkpoint | scrollTop (px) | Visible Rows | First Row ID | Last Row ID | Checksum (truncated) |',
    )
    lines.push('| --- | ---: | ---: | --- | --- | --- |')
    for (const cp of s1m.parityCheckpoints) {
      const shortSum =
        cp.cellChecksum.length > 72
          ? `${cp.cellChecksum.slice(0, 69)}...`
          : cp.cellChecksum
      lines.push(
        `| \`${cp.name}\` | ${cp.scrollTop.toLocaleString('en-US')} | ${cp.visibleRowCount} | \`${cp.firstVisibleRowId}\` | \`${cp.lastVisibleRowId}\` | \`${shortSum}\` |`,
      )
    }
  }

  if (report.scenarios.pin1m) {
    const p1m = report.scenarios.pin1m
    const h = p1m.heap
    const m = p1m.mount
    const st = p1m.steps
    lines.push('')
    lines.push(
      `## 1,000,000-Row Pinning & Unpinning Benchmark (${p1m.rows.toLocaleString('en-US')} rows, seed=${report.seed}, rowHeight=${p1m.rowHeightPx}px)`,
    )
    lines.push('')
    lines.push('### Live Chromium JS Heap Trajectory (CDP `JSHeapUsedSize` after GC)')
    lines.push('')
    lines.push('| Checkpoint | Live Heap (MB) | Delta vs Data / Mount |')
    lines.push('| --- | ---: | ---: |')
    lines.push(
      `| Data Only (pre-mount) | ${h.dataOnlyHeapMb.toFixed(2)} MB | baseline |`,
    )
    lines.push(
      `| After 1M Table Mount | ${h.afterMountHeapMb.toFixed(2)} MB | +${h.mountHeapDeltaMb.toFixed(2)} MB vs data |`,
    )
    lines.push(
      `| After Step 1 (First Pin @ row 0) | ${h.afterFirstPinHeapMb.toFixed(2)} MB | **${h.firstPinHeapDeltaMb >= 0 ? '+' : ''}${h.firstPinHeapDeltaMb.toFixed(2)} MB vs mount** |`,
    )
    lines.push(
      `| After Step 4 (6-Toggle Burst) | ${h.afterBurstHeapMb.toFixed(2)} MB | ${h.burstHeapDeltaMb >= 0 ? '+' : ''}${h.burstHeapDeltaMb.toFixed(2)} MB vs mount |`,
    )
    lines.push(
      `| After Step 5 (Unpin All) | ${h.afterUnpinAllHeapMb.toFixed(2)} MB | **${h.unpinAllRetainedDeltaMb >= 0 ? '+' : ''}${h.unpinAllRetainedDeltaMb.toFixed(2)} MB permanently retained** |`,
    )
    lines.push(
      `| Peak Pre-GC Heap | ${h.peakHeapBeforeGcMb.toFixed(2)} MB | peak before GC |`,
    )

    lines.push('')
    lines.push('### Pin / Unpin Click-to-Paint Latency & Attribution')
    lines.push('')
    lines.push(
      '| Step | Click-to-Paint (ms) | TableCore (ms) | TopRows (ms) | BottomRows (ms) | CenterRows (ms) | React+Virt (ms) | BrowserPaint (ms) |',
    )
    lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |')
    lines.push(
      `| Mount (1M rows) | ${m.medianPaintMs.toFixed(2)} | ${m.medianTableCoreMs.toFixed(2)} | - | - | - | ${m.medianReactVirtualMs.toFixed(2)} | ${m.medianBrowserPaintMs.toFixed(2)} |`,
    )
    const addStepRow = (label, s) => {
      lines.push(
        `| ${label} | ${s.clickToPaintMs.toFixed(2)} | ${s.tableCoreMs.toFixed(2)} | ${s.topRowsMs.toFixed(2)} | ${s.bottomRowsMs.toFixed(2)} | ${s.centerRowsMs.toFixed(2)} | ${s.reactVirtualMs.toFixed(2)} | ${s.browserPaintMs.toFixed(2)} |`,
      )
    }
    addStepRow(`Step 1: First Pin Top (row \`${st.firstPinRow0.rowId}\`)`, st.firstPinRow0)
    addStepRow(`Step 2: Pin Top @ 500k (row \`${st.pin500kTop.rowId}\`)`, st.pin500kTop)
    addStepRow(`Step 3: Pin Bottom @ tail (row \`${st.pinTailBottom.rowId}\`)`, st.pinTailBottom)
    addStepRow('Step 5: Unpin All (`resetRowPinning`)', st.unpinAll)

    const bs = st.burstSummary
    const as = st.allPinClicksSummary
    lines.push('')
    lines.push(
      '| Aggregate | Clicks | p50 Paint (ms) | p95 Paint (ms) | Max Paint (ms) | p50 Core (ms) | p95 Core (ms) | Max Core (ms) | p50 PinRows (ms) | p50 CenterRows (ms) |',
    )
    lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |')
    lines.push(
      `| Step 4 Burst (250k/500k/750k pin+unpin) | ${bs.count} | ${bs.p50ClickToPaintMs.toFixed(2)} | ${bs.p95ClickToPaintMs.toFixed(2)} | ${bs.maxClickToPaintMs.toFixed(2)} | ${bs.p50TableCoreMs.toFixed(2)} | ${bs.p95TableCoreMs.toFixed(2)} | ${bs.maxTableCoreMs.toFixed(2)} | ${bs.p50PinRowsMs.toFixed(2)} | ${bs.p50CenterRowsMs.toFixed(2)} |`,
    )
    lines.push(
      `| All Pin/Unpin Clicks (Steps 1-5) | ${as.count} | ${as.p50ClickToPaintMs.toFixed(2)} | ${as.p95ClickToPaintMs.toFixed(2)} | ${as.maxClickToPaintMs.toFixed(2)} | ${as.p50TableCoreMs.toFixed(2)} | ${as.p95TableCoreMs.toFixed(2)} | ${as.maxTableCoreMs.toFixed(2)} | ${as.p50PinRowsMs.toFixed(2)} | ${as.p50CenterRowsMs.toFixed(2)} |`,
    )

    lines.push('')
    lines.push('### DOM Parity Checkpoints')
    lines.push('')
    lines.push(
      '| Checkpoint | Center Rows | Pinned Top IDs | Pinned Bottom IDs | First Visible ID | Checksum (truncated) |',
    )
    lines.push('| --- | ---: | --- | --- | --- | --- |')
    for (const cp of p1m.parityCheckpoints) {
      const shortSum =
        cp.cellChecksum.length > 64
          ? `${cp.cellChecksum.slice(0, 61)}...`
          : cp.cellChecksum
      lines.push(
        `| \`${cp.name}\` | ${cp.centerRowCount.toLocaleString('en-US')} | \`${cp.pinnedTopIds}\` | \`${cp.pinnedBottomIds}\` | \`${cp.firstVisibleRowId}\` | \`${shortSum}\` |`,
      )
    }
  }

  if (report.scenarios.select1m) {
    const s1m = report.scenarios.select1m
    const h = s1m.heap
    const m = s1m.mount
    const st = s1m.steps
    lines.push('')
    lines.push(
      `## 1,000,000-Row Selection Benchmark (${s1m.rows.toLocaleString('en-US')} rows, seed=${report.seed}, rowHeight=${s1m.rowHeightPx}px)`,
    )
    lines.push('')
    lines.push('### Live Chromium JS Heap Trajectory (CDP `JSHeapUsedSize` after GC)')
    lines.push('')
    lines.push('| Checkpoint | Live Heap (MB) | Delta vs Data / Mount |')
    lines.push('| --- | ---: | ---: |')
    lines.push(
      `| Data Only (pre-mount) | ${h.dataOnlyHeapMb.toFixed(2)} MB | baseline |`,
    )
    lines.push(
      `| After 1M Table Mount | ${h.afterMountHeapMb.toFixed(2)} MB | +${h.mountHeapDeltaMb.toFixed(2)} MB vs data |`,
    )
    lines.push(
      `| After Step 1 (Select Row 0) | ${h.afterRow0HeapMb.toFixed(2)} MB | **${h.row0HeapDeltaMb >= 0 ? '+' : ''}${h.row0HeapDeltaMb.toFixed(2)} MB vs mount** |`,
    )
    lines.push(
      `| After Step 2 (Select All 1M) | ${h.afterSelectAllHeapMb.toFixed(2)} MB | ${h.selectAllHeapDeltaMb >= 0 ? '+' : ''}${h.selectAllHeapDeltaMb.toFixed(2)} MB vs mount |`,
    )
    lines.push(
      `| After Step 5 (Clear All) | ${h.afterClearAllHeapMb.toFixed(2)} MB | **${h.clearAllRetainedDeltaMb >= 0 ? '+' : ''}${h.clearAllRetainedDeltaMb.toFixed(2)} MB retained** |`,
    )
    lines.push(
      `| Peak Pre-GC Heap | ${h.peakHeapBeforeGcMb.toFixed(2)} MB | peak before GC |`,
    )
    lines.push('')
    lines.push('### Selection Click-to-Paint Latency & Attribution')
    lines.push('')
    lines.push(
      '| Step | Click-to-Paint (ms) | TableCore (ms) | Action (ms) | HeaderCheck (ms) | React+Virt (ms) | BrowserPaint (ms) |',
    )
    lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: |')
    lines.push(
      `| Mount (1M rows) | ${m.medianPaintMs.toFixed(2)} | ${m.medianTableCoreMs.toFixed(2)} | - | - | ${m.medianReactVirtualMs.toFixed(2)} | ${m.medianBrowserPaintMs.toFixed(2)} |`,
    )
    const addSelRow = (label, s) => {
      lines.push(
        `| ${label} | ${s.clickToPaintMs.toFixed(2)} | ${s.tableCoreMs.toFixed(2)} | ${s.actionMs.toFixed(2)} | ${s.headerCheckMs.toFixed(2)} | ${s.reactVirtualMs.toFixed(2)} | ${s.browserPaintMs.toFixed(2)} |`,
      )
    }
    addSelRow('Step 1: Select Single Row (`row 0`)', st.selectRow0)
    addSelRow('Step 2: Select All 1M (`toggleAll true`)', st.selectAll1m)
    addSelRow(`Step 3: Uncheck Last Row (\`${st.uncheckLastRow.rowId}\`)`, st.uncheckLastRow)
    addSelRow(`Step 4: Re-check Last Row (\`${st.recheckLastRow.rowId}\`)`, st.recheckLastRow)
    addSelRow('Step 5: Clear All After Uncheck 1 (`toggleAll false`)', st.clearAllAfterPartial)
    lines.push('')
    lines.push('### DOM Parity & Lazy Core Checkpoints')
    lines.push('')
    lines.push(
      '| Checkpoint | Selected Keys | Header State | `flatRows` Lazy | `rowsById` Lazy | First Visible ID |',
    )
    lines.push('| --- | ---: | --- | --- | --- | --- |')
    for (const cp of s1m.parityCheckpoints) {
      lines.push(
        `| \`${cp.name}\` | ${cp.selectedKeyCount.toLocaleString('en-US')} | \`${cp.headerState}\` (chk=${cp.headerChecked}, ind=${cp.headerIndeterminate}) | ${cp.flatRowsLazy} | ${cp.rowsByIdLazy} | \`${cp.firstVisibleRowId}\` |`,
      )
    }
  }

  if (report.scenarios.sort1m) {
    const s1m = report.scenarios.sort1m
    const h = s1m.heap
    const m = s1m.mount
    const st = s1m.steps

    lines.push('')
    lines.push(
      `## 1,000,000-Row Sorting Benchmark (${s1m.rows.toLocaleString('en-US')} rows, seed=${report.seed}, rowHeight=${s1m.rowHeightPx}px)`,
    )
    lines.push('')
    lines.push('### Live Chromium JS Heap Trajectory (CDP `JSHeapUsedSize` after GC)')
    lines.push('')
    lines.push('| Checkpoint | Live Heap (MB) | Delta vs Data / Mount |')
    lines.push('| --- | ---: | ---: |')
    lines.push(
      `| Data Only (pre-mount) | ${h.dataOnlyHeapMb.toFixed(2)} MB | baseline |`,
    )
    lines.push(
      `| After 1M Table Mount | ${h.afterMountHeapMb.toFixed(2)} MB | +${h.mountHeapDeltaMb.toFixed(2)} MB vs data |`,
    )
    lines.push(
      `| After Step 1 (Salary Cold Sort) | ${h.afterSalaryColdHeapMb.toFixed(2)} MB | +${h.salaryColdHeapDeltaMb.toFixed(2)} MB vs mount |`,
    )
    lines.push(
      `| After Step 3 (Dept Cold Sort) | ${h.afterDeptColdHeapMb.toFixed(2)} MB | +${h.deptColdHeapDeltaMb.toFixed(2)} MB vs mount |`,
    )
    lines.push(
      `| After Step 5 (Score Basic Sort) | ${h.afterScoreBasicHeapMb.toFixed(2)} MB | +${h.scoreBasicHeapDeltaMb.toFixed(2)} MB vs mount |`,
    )
    lines.push(
      `| After Step 7 (Clear Sort) | ${h.afterClearSortHeapMb.toFixed(2)} MB | **${h.clearSortRetainedDeltaMb >= 0 ? '+' : ''}${h.clearSortRetainedDeltaMb.toFixed(2)} MB retained** |`,
    )
    lines.push(
      `| Peak Pre-GC Heap | ${h.peakHeapBeforeGcMb.toFixed(2)} MB | peak before GC |`,
    )
    lines.push('')
    lines.push('### Sorting Click-to-Paint Latency & Attribution')
    lines.push('')
    lines.push(
      '| Step | Click-to-Paint (ms) | TableCore (ms) | SortModel (ms) | Action (ms) | React+Virt (ms) | BrowserPaint (ms) |',
    )
    lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: |')
    lines.push(
      `| Mount (1M rows) | ${m.medianPaintMs.toFixed(2)} | ${m.medianTableCoreMs.toFixed(2)} | - | - | ${m.medianReactVirtualMs.toFixed(2)} | ${m.medianBrowserPaintMs.toFixed(2)} |`,
    )
    const addSortRow = (label, s) => {
      lines.push(
        `| ${label} | ${s.clickToPaintMs.toFixed(2)} | ${s.tableCoreMs.toFixed(2)} | ${s.sortModelMs.toFixed(2)} | ${s.actionMs.toFixed(2)} | ${s.reactVirtualMs.toFixed(2)} | ${s.browserPaintMs.toFixed(2)} |`,
      )
    }
    addSortRow('Step 1: Cold Numeric (`salary`, default alphanumeric)', st.salaryCold)
    addSortRow('Step 2: Warm Flip (`salary`, opposite dir)', st.salaryFlip)
    addSortRow('Step 3: Cold String (`dept`, default alphanumeric)', st.deptCold)
    addSortRow('Step 4: Warm Flip (`dept`, opposite dir)', st.deptFlip)
    addSortRow('Step 5: Cold Numeric (`score`, `sortFn: basic`)', st.scoreBasicCold)
    addSortRow('Step 6: Warm Flip (`score`, `sortFn: basic`)', st.scoreBasicFlip)
    addSortRow('Step 7: Clear Sort (`resetSorting`)', st.clearSort)
    lines.push('')
    lines.push('### DOM Parity & Lazy Core Checkpoints')
    lines.push('')
    lines.push(
      '| Checkpoint | Sorting | `core.flatRows` Lazy | `sorted.flatRows` Lazy | First / Last Visible ID |',
    )
    lines.push('| --- | --- | --- | --- | --- |')
    for (const cp of s1m.parityCheckpoints) {
      lines.push(
        `| \`${cp.name}\` | \`${cp.sortingJson}\` | ${cp.flatRowsLazy} | ${cp.sortedFlatRowsLazy} | \`${cp.firstVisibleRowId}\` .. \`${cp.lastVisibleRowId}\` |`,
      )
    }
  }

  if (report.scenarios.filter1m) {
    const f1m = report.scenarios.filter1m
    const h = f1m.heap
    const m = f1m.mount
    const st = f1m.steps

    lines.push('')
    lines.push(
      `## 1,000,000-Row Filtering & Global Search Benchmark (${f1m.rows.toLocaleString('en-US')} rows, seed=${report.seed}, rowHeight=${f1m.rowHeightPx}px)`,
    )
    lines.push('')
    lines.push('### Live Chromium JS Heap Trajectory (CDP `JSHeapUsedSize` after GC)')
    lines.push('')
    lines.push('| Checkpoint | Live Heap (MB) | Delta vs Data / Mount |')
    lines.push('| --- | ---: | ---: |')
    lines.push(
      `| Data Only (pre-mount) | ${h.dataOnlyHeapMb.toFixed(2)} MB | baseline |`,
    )
    lines.push(
      `| After 1M Table Mount | ${h.afterMountHeapMb.toFixed(2)} MB | **+${h.mountHeapDeltaMb.toFixed(2)} MB vs data** |`,
    )
    lines.push(
      `| After Step 1 (Col Filter: Dept \`eng\`) | ${h.afterColDeptHeapMb.toFixed(2)} MB | ${h.colDeptHeapDeltaMb >= 0 ? '+' : ''}${h.colDeptHeapDeltaMb.toFixed(2)} MB vs mount |`,
    )
    lines.push(
      `| After Step 3 (Clear Col Filters) | ${h.afterClearColHeapMb.toFixed(2)} MB | ${h.clearColRetainedDeltaMb >= 0 ? '+' : ''}${h.clearColRetainedDeltaMb.toFixed(2)} MB vs mount |`,
    )
    lines.push(
      `| After Step 4 (Global Search: \`ali\`) | ${h.afterGlobalAliHeapMb.toFixed(2)} MB | ${h.globalAliHeapDeltaMb >= 0 ? '+' : ''}${h.globalAliHeapDeltaMb.toFixed(2)} MB vs mount |`,
    )
    lines.push(
      `| After Step 6 (Clear Global Search) | ${h.afterClearGlobalHeapMb.toFixed(2)} MB | **${h.clearGlobalRetainedDeltaMb >= 0 ? '+' : ''}${h.clearGlobalRetainedDeltaMb.toFixed(2)} MB vs mount (+${h.totalRetainedVsDataMb.toFixed(2)} MB vs data)** |`,
    )
    lines.push(
      `| Peak Pre-GC Heap | ${h.peakHeapBeforeGcMb.toFixed(2)} MB | peak before GC |`,
    )
    lines.push('')
    lines.push('### Filtering Click-to-Paint Latency & Attribution')
    lines.push('')
    lines.push(
      '| Step | Matched | Click-to-Paint (ms) | TableCore (ms) | FilterModel (ms) | Action (ms) | React+Virt (ms) | BrowserPaint (ms) |',
    )
    lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |')
    lines.push(
      `| Mount (1M rows) | ${f1m.rows.toLocaleString('en-US')} | ${m.medianPaintMs.toFixed(2)} | ${m.medianTableCoreMs.toFixed(2)} | - | - | ${m.medianReactVirtualMs.toFixed(2)} | ${m.medianBrowserPaintMs.toFixed(2)} |`,
    )
    const addFilterRow = (label, s) => {
      lines.push(
        `| ${label} | ${s.matchedRows.toLocaleString('en-US')} | ${s.clickToPaintMs.toFixed(2)} | ${s.tableCoreMs.toFixed(2)} | ${s.filterModelMs.toFixed(2)} | ${s.actionMs.toFixed(2)} | ${s.reactVirtualMs.toFixed(2)} | ${s.browserPaintMs.toFixed(2)} |`,
      )
    }
    addFilterRow('Step 1: Col Filter (`dept: "eng"`)', st.colDeptEng)
    addFilterRow('Step 2: Multi-Col (`dept` + `salary 120k..180k`)', st.colDeptSalary)
    addFilterRow('Step 3: Clear Col Filters (`resetColumnFilters`)', st.clearCol)
    addFilterRow('Step 4: Global Search Cold (`"ali"`, 15 cols)', st.globalAli)
    addFilterRow('Step 5: Global Narrowing (`"alice c"`)', st.globalAliceC)
    addFilterRow('Step 6: Clear Global Search (`""`)', st.clearGlobal)
    lines.push('')
    lines.push('### DOM Parity & Lazy Core Checkpoints')
    lines.push('')
    lines.push(
      '| Checkpoint | Rows | `core.flatRows` Lazy | `filtered.flatRows` Lazy | First / Last Visible ID |',
    )
    lines.push('| --- | ---: | --- | --- | --- |')
    for (const cp of f1m.parityCheckpoints) {
      lines.push(
        `| \`${cp.name}\` | ${cp.rowCount.toLocaleString('en-US')} | ${cp.flatRowsLazy} | ${cp.filteredFlatRowsLazy} | \`${cp.firstVisibleRowId}\` .. \`${cp.lastVisibleRowId}\` |`,
      )
    }
  }

  console.log(lines.join('\n'))
}

function formatSpeedup(baseMs, headMs) {
  if (!Number.isFinite(baseMs) || !Number.isFinite(headMs) || headMs <= 0) {
    return 'n/a'
  }
  return `${(baseMs / headMs).toFixed(2)}x`
}

function printComparisonReport(baseReport, headReport) {
  const lines = []
  const parityErrors = []

  lines.push('')
  lines.push(
    `# Side-by-Side E2E Comparison: \`${baseReport.label}\` (base) vs \`${headReport.label}\` (head)`,
  )

  const bS = baseReport.scenarios ?? {}
  const hS = headReport.scenarios ?? {}

  const hasSharedDefault = Boolean(
    (bS.searchAuto && hS.searchAuto) ||
      (bS.searchExplicit && hS.searchExplicit) ||
      (bS.sorting && hS.sorting) ||
      (bS.grouping?.metrics && hS.grouping?.metrics) ||
      (bS.selection && hS.selection) ||
      (bS.colFilterFacet && hS.colFilterFacet),
  )

  if (hasSharedDefault) {
    lines.push('')
    lines.push(
      '| Scenario | Metric | Base Paint (ms) | Head Paint (ms) | Paint Speedup | Base Core (ms) | Head Core (ms) | Core Speedup | Parity |',
    )
    lines.push('| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |')
  }

  const compareRow = (scenario, name, b, h, parityCheck) => {
    let parityStatus = 'OK'
    if (parityCheck) {
      const err = parityCheck()
      if (err) {
        parityStatus = `MISMATCH: ${err}`
        parityErrors.push(`${name}: ${err}`)
      }
    }
    lines.push(
      `| ${scenario} | \`${name}\` | ${b.medianPaintMs.toFixed(2)} | ${h.medianPaintMs.toFixed(2)} | ${formatSpeedup(b.medianPaintMs, h.medianPaintMs)} | ${b.medianTableCoreMs.toFixed(2)} | ${h.medianTableCoreMs.toFixed(2)} | ${formatSpeedup(b.medianTableCoreMs, h.medianTableCoreMs)} | ${parityStatus} |`,
    )
  }

  const checkKeystrokesParity = (bKeys, hKeys, extraFields = []) => () => {
    if (bKeys.length !== hKeys.length) {
      return `keystroke len ${bKeys.length} vs ${hKeys.length}`
    }
    for (let i = 0; i < bKeys.length; i++) {
      const bk = bKeys[i]
      const hk = hKeys[i]
      if (bk.matchedRows !== hk.matchedRows || bk.firstRowId !== hk.firstRowId) {
        return `key ${i + 1} (${bk.prefix}) rows/first ${bk.matchedRows}/${bk.firstRowId} vs ${hk.matchedRows}/${hk.firstRowId}`
      }
      for (const f of extraFields) {
        if (bk[f] !== hk[f]) {
          return `key ${i + 1} (${bk.prefix}) ${f} "${bk[f]}" vs "${hk[f]}"`
        }
      }
    }
    return null
  }

  if (bS.searchAuto && hS.searchAuto) {
    compareRow(
      'Search (Auto)',
      'search_auto_10char_total',
      bS.searchAuto.total,
      hS.searchAuto.total,
      checkKeystrokesParity(
        bS.searchAuto.perKeystroke,
        hS.searchAuto.perKeystroke,
      ),
    )
    compareRow(
      'Search (Auto)',
      'search_auto_worst_key',
      bS.searchAuto.worstKeystroke,
      hS.searchAuto.worstKeystroke,
    )
  }

  if (bS.searchExplicit && hS.searchExplicit) {
    compareRow(
      'Search (Explicit)',
      'search_explicit_10char_total',
      bS.searchExplicit.total,
      hS.searchExplicit.total,
      checkKeystrokesParity(
        bS.searchExplicit.perKeystroke,
        hS.searchExplicit.perKeystroke,
      ),
    )
    compareRow(
      'Search (Explicit)',
      'search_explicit_worst_key',
      bS.searchExplicit.worstKeystroke,
      hS.searchExplicit.worstKeystroke,
    )
  }

  if (bS.sorting && hS.sorting) {
    for (const k of Object.keys(hS.sorting)) {
      if (!bS.sorting[k]) continue
      const bm = bS.sorting[k]
      const hm = hS.sorting[k]
      compareRow('Header Sort', k, bm, hm, () =>
        bm.verifiedRowCount !== hm.verifiedRowCount ||
        bm.verifiedFirstRowId !== hm.verifiedFirstRowId
          ? `rows/first ${bm.verifiedRowCount}/${bm.verifiedFirstRowId} vs ${hm.verifiedRowCount}/${hm.verifiedFirstRowId}`
          : null,
      )
    }
  }

  if (bS.grouping?.metrics && hS.grouping?.metrics) {
    for (const k of Object.keys(hS.grouping.metrics)) {
      if (!bS.grouping.metrics[k]) continue
      const bm = bS.grouping.metrics[k]
      const hm = hS.grouping.metrics[k]
      compareRow('3-Level Group', k, bm, hm, () =>
        bm.verifiedRowCount !== hm.verifiedRowCount ||
        bm.verifiedFirstRowId !== hm.verifiedFirstRowId
          ? `rows/first ${bm.verifiedRowCount}/${bm.verifiedFirstRowId} vs ${hm.verifiedRowCount}/${hm.verifiedFirstRowId}`
          : null,
      )
    }
  }

  if (bS.selection && hS.selection) {
    for (const k of Object.keys(hS.selection)) {
      if (!bS.selection[k]) continue
      const bm = bS.selection[k]
      const hm = hS.selection[k]
      compareRow('Bulk Selection', k, bm, hm, () =>
        bm.verifiedSelectedCount !== hm.verifiedSelectedCount ||
        bm.verifiedHeaderChecked !== hm.verifiedHeaderChecked ||
        bm.verifiedRowCount !== hm.verifiedRowCount ||
        bm.verifiedFirstRowId !== hm.verifiedFirstRowId
          ? `selected=${bm.verifiedSelectedCount}/${bm.verifiedHeaderChecked} vs ${hm.verifiedSelectedCount}/${hm.verifiedHeaderChecked}`
          : null,
      )
    }
  }

  if (bS.colFilterFacet && hS.colFilterFacet) {
    const bEn = bS.colFilterFacet.col_filter_facet_enable
    const hEn = hS.colFilterFacet.col_filter_facet_enable
    compareRow('Col Filter + Facet', 'col_filter_facet_enable', bEn, hEn, () =>
      bEn.verifiedRowCount !== hEn.verifiedRowCount ||
      bEn.verifiedFirstRowId !== hEn.verifiedFirstRowId ||
      bEn.verifiedDeptFacetCount !== hEn.verifiedDeptFacetCount ||
      bEn.verifiedDeptFacetChecksum !== hEn.verifiedDeptFacetChecksum ||
      bEn.verifiedSalaryFacetMinMax !== hEn.verifiedSalaryFacetMinMax
        ? `rows/facets/sal mismatch`
        : null,
    )
    const bTyp = bS.colFilterFacet.col_filter_self_edit_typing
    const hTyp = hS.colFilterFacet.col_filter_self_edit_typing
    compareRow(
      'Col Filter + Facet',
      'col_filter_self_edit_typing_total',
      bTyp.total,
      hTyp.total,
      checkKeystrokesParity(bTyp.perKeystroke, hTyp.perKeystroke, [
        'deptFacetCount',
        'deptFacetChecksum',
        'salaryFacetMinMax',
      ]),
    )
    compareRow(
      'Col Filter + Facet',
      'col_filter_self_edit_typing_worst_key',
      bTyp.worstKeystroke,
      hTyp.worstKeystroke,
    )
  }

  if (bS.scroll1m && hS.scroll1m) {
    const b1 = bS.scroll1m
    const h1 = hS.scroll1m
    const bCps = b1.parityCheckpoints ?? []
    const hCps = h1.parityCheckpoints ?? []
    let scrollParity = 'OK'
    if (bCps.length !== hCps.length) {
      scrollParity = `MISMATCH: checkpoints ${bCps.length} vs ${hCps.length}`
      parityErrors.push(`scroll1m: ${scrollParity}`)
    } else {
      for (let i = 0; i < bCps.length; i++) {
        const bc = bCps[i]
        const hc = hCps[i]
        if (
          bc.name !== hc.name ||
          bc.visibleRowCount !== hc.visibleRowCount ||
          bc.firstVisibleRowId !== hc.firstVisibleRowId ||
          bc.lastVisibleRowId !== hc.lastVisibleRowId ||
          bc.cellChecksum !== hc.cellChecksum
        ) {
          const detail = `checkpoint ${bc.name} mismatch (first=${bc.firstVisibleRowId}/${hc.firstVisibleRowId}, last=${bc.lastVisibleRowId}/${hc.lastVisibleRowId}, rows=${bc.visibleRowCount}/${hc.visibleRowCount})`
          scrollParity = `MISMATCH: ${detail}`
          parityErrors.push(`scroll1m: ${detail}`)
          break
        }
      }
    }

    const fmtDelta = (bv, hv, unit) => {
      const diff = hv - bv
      const sign = diff > 0 ? '+' : ''
      return `${sign}${diff.toFixed(2)} ${unit}`
    }

    lines.push('')
    lines.push(
      `## 1,000,000-Row Virtualized Scroll Comparison (${h1.rows.toLocaleString('en-US')} rows, ${h1.framesAll.frames} frames, DOM Parity across ${hCps.length} checkpoints: **${scrollParity}**)`,
    )
    lines.push('')
    lines.push('| Category | Metric | Base | Head | Delta / Ratio |')
    lines.push('| --- | --- | ---: | ---: | ---: |')

    const addS1mRow = (cat, metric, bVal, hVal, unit, ratioMode = 'speedup') => {
      let comp = fmtDelta(bVal, hVal, unit)
      if (ratioMode === 'speedup') {
        comp = `${formatSpeedup(bVal, hVal)} (${fmtDelta(bVal, hVal, unit)})`
      } else if (ratioMode === 'reduction') {
        const pct =
          bVal > 0 ? `${(((bVal - hVal) / bVal) * 100).toFixed(1)}% less` : 'n/a'
        comp = `${fmtDelta(bVal, hVal, unit)} (${pct})`
      }
      lines.push(
        `| ${cat} | ${metric} | ${bVal.toFixed(2)} ${unit} | ${hVal.toFixed(2)} ${unit} | ${comp} |`,
      )
    }

    addS1mRow('Mount', 'Mount-to-Paint (median)', b1.mount.medianPaintMs, h1.mount.medianPaintMs, 'ms', 'speedup')
    addS1mRow('Mount', 'Mount TableCore (median)', b1.mount.medianTableCoreMs, h1.mount.medianTableCoreMs, 'ms', 'speedup')
    addS1mRow('Heap (CDP)', 'Baseline Data Heap', b1.heap.baselineDataHeapMB, h1.heap.baselineDataHeapMB, 'MB', 'delta')
    addS1mRow('Heap (CDP)', 'Mount Live Heap', b1.heap.mountHeapMB, h1.heap.mountHeapMB, 'MB', 'reduction')
    addS1mRow('Heap (CDP)', '**Mount Heap Delta (vs data)**', b1.heap.mountHeapDeltaMB, h1.heap.mountHeapDeltaMB, 'MB', 'reduction')
    addS1mRow('Heap (CDP)', `Live Heap @ ${h1.phaseEnds.p1End.toLocaleString('en-US')} rows`, b1.heap.phase1HeapMB, h1.heap.phase1HeapMB, 'MB', 'reduction')
    addS1mRow('Heap (CDP)', `Live Heap @ ${h1.phaseEnds.p2End.toLocaleString('en-US')} rows`, b1.heap.phase2HeapMB, h1.heap.phase2HeapMB, 'MB', 'reduction')
    addS1mRow('Heap (CDP)', `Live Heap @ ${h1.phaseEnds.p3End.toLocaleString('en-US')} rows`, b1.heap.phase3HeapMB, h1.heap.phase3HeapMB, 'MB', 'reduction')
    addS1mRow('Heap (CDP)', 'Final Live Heap (after deep jumps)', b1.heap.finalHeapMB, h1.heap.finalHeapMB, 'MB', 'reduction')
    addS1mRow('Heap (CDP)', '**Scroll Retained Heap Delta (leak)**', b1.heap.scrollRetainedHeapDeltaMB, h1.heap.scrollRetainedHeapDeltaMB, 'MB', 'reduction')
    addS1mRow('Heap (CDP)', 'Peak Pre-GC Heap', b1.heap.peakHeapBeforeGcMB, h1.heap.peakHeapBeforeGcMB, 'MB', 'reduction')
    addS1mRow('Scroll Latency', 'All Frames p50 Paint', b1.framesAll.p50PaintMs, h1.framesAll.p50PaintMs, 'ms', 'speedup')
    addS1mRow('Scroll Latency', 'All Frames p95 Paint', b1.framesAll.p95PaintMs, h1.framesAll.p95PaintMs, 'ms', 'speedup')
    addS1mRow('Scroll Latency', 'All Frames p99 Paint', b1.framesAll.p99PaintMs, h1.framesAll.p99PaintMs, 'ms', 'speedup')
    addS1mRow('Scroll Latency', 'All Frames Max Paint', b1.framesAll.maxPaintMs, h1.framesAll.maxPaintMs, 'ms', 'speedup')
    addS1mRow('Scroll Latency', 'All Frames Mean Paint', b1.framesAll.meanPaintMs, h1.framesAll.meanPaintMs, 'ms', 'speedup')
    addS1mRow('Scroll Core', 'All Frames p50 TableCore', b1.framesAll.p50TableCoreMs, h1.framesAll.p50TableCoreMs, 'ms', 'speedup')
    addS1mRow('Scroll Core', 'All Frames p95 TableCore', b1.framesAll.p95TableCoreMs, h1.framesAll.p95TableCoreMs, 'ms', 'speedup')
    addS1mRow('Scroll Core', 'All Frames p99 TableCore', b1.framesAll.p99TableCoreMs, h1.framesAll.p99TableCoreMs, 'ms', 'speedup')
    addS1mRow('Scroll Core', 'All Frames Max TableCore', b1.framesAll.maxTableCoreMs, h1.framesAll.maxTableCoreMs, 'ms', 'speedup')
    lines.push(
      `| Scroll Jank | Frames > 16.7ms | ${b1.framesAll.jankFramesGt16_7ms} (${b1.framesAll.jankPctGt16_7ms.toFixed(1)}%) | ${h1.framesAll.jankFramesGt16_7ms} (${h1.framesAll.jankPctGt16_7ms.toFixed(1)}%) | ${h1.framesAll.jankFramesGt16_7ms - b1.framesAll.jankFramesGt16_7ms} frames |`,
    )
    lines.push(
      `| Scroll Jank | Frames > 50ms | ${b1.framesAll.jankFramesGt50ms} (${b1.framesAll.jankPctGt50ms.toFixed(1)}%) | ${h1.framesAll.jankFramesGt50ms} (${h1.framesAll.jankPctGt50ms.toFixed(1)}%) | ${h1.framesAll.jankFramesGt50ms - b1.framesAll.jankFramesGt50ms} frames |`,
    )
    addS1mRow('Phase Degradation', 'Phase 1 p95 Paint', b1.phases.phase1.p95PaintMs, h1.phases.phase1.p95PaintMs, 'ms', 'speedup')
    addS1mRow('Phase Degradation', 'Phase 2 p95 Paint', b1.phases.phase2.p95PaintMs, h1.phases.phase2.p95PaintMs, 'ms', 'speedup')
    addS1mRow('Phase Degradation', 'Phase 3 p95 Paint', b1.phases.phase3.p95PaintMs, h1.phases.phase3.p95PaintMs, 'ms', 'speedup')
    addS1mRow('Phase Degradation', 'Deep Jumps p95 Paint', b1.phases.deepJumps.p95PaintMs, h1.phases.deepJumps.p95PaintMs, 'ms', 'speedup')
  }

  if (bS.pin1m && hS.pin1m) {
    const bp = bS.pin1m
    const hp = hS.pin1m
    const bCps = bp.parityCheckpoints ?? []
    const hCps = hp.parityCheckpoints ?? []
    let pinParity = 'OK'
    if (bCps.length !== hCps.length) {
      pinParity = `MISMATCH: checkpoints ${bCps.length} vs ${hCps.length}`
      parityErrors.push(`pin1m: ${pinParity}`)
    } else {
      for (let i = 0; i < bCps.length; i++) {
        const bc = bCps[i]
        const hc = hCps[i]
        if (
          bc.name !== hc.name ||
          bc.centerRowCount !== hc.centerRowCount ||
          bc.pinnedTopIds !== hc.pinnedTopIds ||
          bc.pinnedBottomIds !== hc.pinnedBottomIds ||
          bc.pinnedTopDomCount !== hc.pinnedTopDomCount ||
          bc.pinnedBottomDomCount !== hc.pinnedBottomDomCount ||
          bc.firstVisibleRowId !== hc.firstVisibleRowId ||
          bc.cellChecksum !== hc.cellChecksum
        ) {
          const detail = `checkpoint ${bc.name} mismatch (center=${bc.centerRowCount}/${hc.centerRowCount}, top="${bc.pinnedTopIds}"/"${hc.pinnedTopIds}", bottom="${bc.pinnedBottomIds}"/"${hc.pinnedBottomIds}", first=${bc.firstVisibleRowId}/${hc.firstVisibleRowId})`
          pinParity = `MISMATCH: ${detail}`
          parityErrors.push(`pin1m: ${detail}`)
          break
        }
      }
    }

    const fmtDelta = (bv, hv, unit) => {
      const diff = hv - bv
      const sign = diff > 0 ? '+' : ''
      return `${sign}${diff.toFixed(2)} ${unit}`
    }

    lines.push('')
    lines.push(
      `## 1,000,000-Row Pinning & Unpinning Comparison (${hp.rows.toLocaleString('en-US')} rows, DOM Parity across ${hCps.length} checkpoints: **${pinParity}**)`,
    )
    lines.push('')
    lines.push('| Category | Metric | Base | Head | Delta / Ratio |')
    lines.push('| --- | --- | ---: | ---: | ---: |')

    const addPinRow = (cat, metric, bVal, hVal, unit, ratioMode = 'speedup') => {
      let comp = fmtDelta(bVal, hVal, unit)
      if (ratioMode === 'speedup') {
        comp = `${formatSpeedup(bVal, hVal)} (${fmtDelta(bVal, hVal, unit)})`
      } else if (ratioMode === 'reduction') {
        const pct =
          bVal > 0 ? `${(((bVal - hVal) / bVal) * 100).toFixed(1)}% less` : 'n/a'
        comp = `${fmtDelta(bVal, hVal, unit)} (${pct})`
      }
      lines.push(
        `| ${cat} | ${metric} | ${bVal.toFixed(2)} ${unit} | ${hVal.toFixed(2)} ${unit} | ${comp} |`,
      )
    }

    addPinRow('Mount', 'Mount-to-Paint', bp.mount.medianPaintMs, hp.mount.medianPaintMs, 'ms', 'speedup')
    addPinRow('Mount', 'Mount TableCore', bp.mount.medianTableCoreMs, hp.mount.medianTableCoreMs, 'ms', 'speedup')
    addPinRow('Heap (CDP)', 'Data Only Heap', bp.heap.dataOnlyHeapMb, hp.heap.dataOnlyHeapMb, 'MB', 'delta')
    addPinRow('Heap (CDP)', 'After Mount Heap', bp.heap.afterMountHeapMb, hp.heap.afterMountHeapMb, 'MB', 'reduction')
    addPinRow('Heap (CDP)', '**After First Pin Heap**', bp.heap.afterFirstPinHeapMb, hp.heap.afterFirstPinHeapMb, 'MB', 'reduction')
    addPinRow('Heap (CDP)', '**First Pin Heap Spike (vs mount)**', bp.heap.firstPinHeapDeltaMb, hp.heap.firstPinHeapDeltaMb, 'MB', 'reduction')
    addPinRow('Heap (CDP)', 'After Burst Heap', bp.heap.afterBurstHeapMb, hp.heap.afterBurstHeapMb, 'MB', 'reduction')
    addPinRow('Heap (CDP)', '**After Unpin All Heap**', bp.heap.afterUnpinAllHeapMb, hp.heap.afterUnpinAllHeapMb, 'MB', 'reduction')
    addPinRow('Heap (CDP)', '**Unpin All Permanent Retained Delta**', bp.heap.unpinAllRetainedDeltaMb, hp.heap.unpinAllRetainedDeltaMb, 'MB', 'reduction')
    addPinRow('Heap (CDP)', 'Peak Pre-GC Heap', bp.heap.peakHeapBeforeGcMb, hp.heap.peakHeapBeforeGcMb, 'MB', 'reduction')

    addPinRow('Step 1 (Row 0)', 'First Pin Click-to-Paint', bp.steps.firstPinRow0.clickToPaintMs, hp.steps.firstPinRow0.clickToPaintMs, 'ms', 'speedup')
    addPinRow('Step 1 (Row 0)', 'First Pin TableCore', bp.steps.firstPinRow0.tableCoreMs, hp.steps.firstPinRow0.tableCoreMs, 'ms', 'speedup')
    addPinRow('Step 1 (Row 0)', 'First Pin TopRows (`rowsById`)', bp.steps.firstPinRow0.topRowsMs, hp.steps.firstPinRow0.topRowsMs, 'ms', 'speedup')
    addPinRow('Step 1 (Row 0)', 'First Pin CenterRows', bp.steps.firstPinRow0.centerRowsMs, hp.steps.firstPinRow0.centerRowsMs, 'ms', 'speedup')

    addPinRow('Step 2 (500k)', 'Pin Top @ 500k Click-to-Paint', bp.steps.pin500kTop.clickToPaintMs, hp.steps.pin500kTop.clickToPaintMs, 'ms', 'speedup')
    addPinRow('Step 2 (500k)', 'Pin Top @ 500k TableCore', bp.steps.pin500kTop.tableCoreMs, hp.steps.pin500kTop.tableCoreMs, 'ms', 'speedup')
    addPinRow('Step 2 (500k)', 'Pin Top @ 500k CenterRows', bp.steps.pin500kTop.centerRowsMs, hp.steps.pin500kTop.centerRowsMs, 'ms', 'speedup')

    addPinRow('Step 3 (Tail)', 'Pin Bottom @ Tail Click-to-Paint', bp.steps.pinTailBottom.clickToPaintMs, hp.steps.pinTailBottom.clickToPaintMs, 'ms', 'speedup')
    addPinRow('Step 3 (Tail)', 'Pin Bottom @ Tail TableCore', bp.steps.pinTailBottom.tableCoreMs, hp.steps.pinTailBottom.tableCoreMs, 'ms', 'speedup')
    addPinRow('Step 3 (Tail)', 'Pin Bottom @ Tail CenterRows', bp.steps.pinTailBottom.centerRowsMs, hp.steps.pinTailBottom.centerRowsMs, 'ms', 'speedup')

    addPinRow('Step 4 (Burst 6x)', 'Burst p50 Click-to-Paint', bp.steps.burstSummary.p50ClickToPaintMs, hp.steps.burstSummary.p50ClickToPaintMs, 'ms', 'speedup')
    addPinRow('Step 4 (Burst 6x)', 'Burst p95 Click-to-Paint', bp.steps.burstSummary.p95ClickToPaintMs, hp.steps.burstSummary.p95ClickToPaintMs, 'ms', 'speedup')
    addPinRow('Step 4 (Burst 6x)', 'Burst p50 TableCore', bp.steps.burstSummary.p50TableCoreMs, hp.steps.burstSummary.p50TableCoreMs, 'ms', 'speedup')
    addPinRow('Step 4 (Burst 6x)', 'Burst p50 CenterRows', bp.steps.burstSummary.p50CenterRowsMs, hp.steps.burstSummary.p50CenterRowsMs, 'ms', 'speedup')

    addPinRow('Step 5 (Unpin All)', 'Reset Pinning Click-to-Paint', bp.steps.unpinAll.clickToPaintMs, hp.steps.unpinAll.clickToPaintMs, 'ms', 'speedup')
    addPinRow('Step 5 (Unpin All)', 'Reset Pinning TableCore', bp.steps.unpinAll.tableCoreMs, hp.steps.unpinAll.tableCoreMs, 'ms', 'speedup')

    addPinRow('All Pin Clicks', 'p50 Click-to-Paint', bp.steps.allPinClicksSummary.p50ClickToPaintMs, hp.steps.allPinClicksSummary.p50ClickToPaintMs, 'ms', 'speedup')
    addPinRow('All Pin Clicks', 'p95 Click-to-Paint', bp.steps.allPinClicksSummary.p95ClickToPaintMs, hp.steps.allPinClicksSummary.p95ClickToPaintMs, 'ms', 'speedup')
    addPinRow('All Pin Clicks', 'Max Click-to-Paint', bp.steps.allPinClicksSummary.maxClickToPaintMs, hp.steps.allPinClicksSummary.maxClickToPaintMs, 'ms', 'speedup')
    addPinRow('All Pin Clicks', 'p50 TableCore', bp.steps.allPinClicksSummary.p50TableCoreMs, hp.steps.allPinClicksSummary.p50TableCoreMs, 'ms', 'speedup')
  }

  if (bS.select1m && hS.select1m) {
    const bs = bS.select1m
    const hs = hS.select1m
    const bCps = bs.parityCheckpoints ?? []
    const hCps = hs.parityCheckpoints ?? []
    let selParity = 'OK'
    if (bCps.length !== hCps.length) {
      selParity = `MISMATCH: checkpoints ${bCps.length} vs ${hCps.length}`
      parityErrors.push(`select1m: ${selParity}`)
    } else {
      for (let i = 0; i < bCps.length; i++) {
        const bc = bCps[i]
        const hc = hCps[i]
        if (
          bc.name !== hc.name ||
          bc.rowCount !== hc.rowCount ||
          bc.headerState !== hc.headerState ||
          bc.headerChecked !== hc.headerChecked ||
          bc.headerIndeterminate !== hc.headerIndeterminate ||
          bc.selectedKeyCount !== hc.selectedKeyCount ||
          bc.visibleSelectedIds !== hc.visibleSelectedIds ||
          bc.firstVisibleRowId !== hc.firstVisibleRowId ||
          bc.cellChecksum !== hc.cellChecksum
        ) {
          const detail = `checkpoint ${bc.name} mismatch (keys=${bc.selectedKeyCount}/${hc.selectedKeyCount}, state="${bc.headerState}"/"${hc.headerState}")`
          selParity = `MISMATCH: ${detail}`
          parityErrors.push(`select1m: ${detail}`)
          break
        }
      }
    }

    const fmtDelta = (bv, hv, unit) => {
      const diff = hv - bv
      const sign = diff > 0 ? '+' : ''
      return `${sign}${diff.toFixed(2)} ${unit}`
    }

    lines.push('')
    lines.push(
      `## 1,000,000-Row Selection Comparison (${hs.rows.toLocaleString('en-US')} rows, DOM Parity across ${hCps.length} checkpoints: **${selParity}**)`,
    )
    lines.push('')
    lines.push('| Category | Metric | Base | Head | Delta / Ratio |')
    lines.push('| --- | --- | ---: | ---: | ---: |')

    const addSelCmp = (cat, metric, bVal, hVal, unit, ratioMode = 'speedup') => {
      let comp = fmtDelta(bVal, hVal, unit)
      if (ratioMode === 'speedup') {
        comp = `${formatSpeedup(bVal, hVal)} (${fmtDelta(bVal, hVal, unit)})`
      } else if (ratioMode === 'reduction') {
        const pct =
          bVal > 0 ? `${(((bVal - hVal) / bVal) * 100).toFixed(1)}% less` : 'n/a'
        comp = `${fmtDelta(bVal, hVal, unit)} (${pct})`
      }
      lines.push(
        `| ${cat} | ${metric} | ${bVal.toFixed(2)} ${unit} | ${hVal.toFixed(2)} ${unit} | ${comp} |`,
      )
    }

    addSelCmp('Heap (CDP)', 'Row 0 Select Heap Delta', bs.heap.row0HeapDeltaMb, hs.heap.row0HeapDeltaMb, 'MB', 'reduction')
    addSelCmp('Heap (CDP)', 'Select All 1M Heap Delta', bs.heap.selectAllHeapDeltaMb, hs.heap.selectAllHeapDeltaMb, 'MB', 'reduction')
    addSelCmp('Heap (CDP)', 'Clear All Retained Delta', bs.heap.clearAllRetainedDeltaMb, hs.heap.clearAllRetainedDeltaMb, 'MB', 'reduction')
    addSelCmp('Step 1 (Row 0)', 'Click-to-Paint', bs.steps.selectRow0.clickToPaintMs, hs.steps.selectRow0.clickToPaintMs, 'ms', 'speedup')
    addSelCmp('Step 2 (All 1M)', 'Click-to-Paint', bs.steps.selectAll1m.clickToPaintMs, hs.steps.selectAll1m.clickToPaintMs, 'ms', 'speedup')
    addSelCmp('Step 3 (Uncheck Last)', 'Click-to-Paint', bs.steps.uncheckLastRow.clickToPaintMs, hs.steps.uncheckLastRow.clickToPaintMs, 'ms', 'speedup')
    addSelCmp('Step 3 (Uncheck Last)', 'TableCore', bs.steps.uncheckLastRow.tableCoreMs, hs.steps.uncheckLastRow.tableCoreMs, 'ms', 'speedup')
    addSelCmp('Step 4 (Re-check Last)', 'Click-to-Paint', bs.steps.recheckLastRow.clickToPaintMs, hs.steps.recheckLastRow.clickToPaintMs, 'ms', 'speedup')
    addSelCmp('Step 5 (Clear All)', 'Click-to-Paint', bs.steps.clearAllAfterPartial.clickToPaintMs, hs.steps.clearAllAfterPartial.clickToPaintMs, 'ms', 'speedup')
    addSelCmp('Step 5 (Clear All)', 'TableCore', bs.steps.clearAllAfterPartial.tableCoreMs, hs.steps.clearAllAfterPartial.tableCoreMs, 'ms', 'speedup')
  }

  if (bS.sort1m && hS.sort1m) {
    const bs = bS.sort1m
    const hs = hS.sort1m
    const bCps = bs.parityCheckpoints ?? []
    const hCps = hs.parityCheckpoints ?? []
    let sortParity = 'OK'
    if (bCps.length !== hCps.length) {
      sortParity = `MISMATCH: checkpoint count ${bCps.length} vs ${hCps.length}`
      parityErrors.push(`sort1m: ${sortParity}`)
    } else {
      for (let i = 0; i < bCps.length; i++) {
        const bc = bCps[i]
        const hc = hCps[i]
        if (
          bc.name !== hc.name ||
          bc.rowCount !== hc.rowCount ||
          bc.sortingJson !== hc.sortingJson ||
          bc.firstVisibleRowId !== hc.firstVisibleRowId ||
          bc.lastVisibleRowId !== hc.lastVisibleRowId ||
          bc.cellChecksum !== hc.cellChecksum
        ) {
          const detail = `checkpoint ${bc.name} mismatch (first=${bc.firstVisibleRowId}/${hc.firstVisibleRowId}, last=${bc.lastVisibleRowId}/${hc.lastVisibleRowId})`
          sortParity = `MISMATCH: ${detail}`
          parityErrors.push(`sort1m: ${detail}`)
          break
        }
      }
    }

    const fmtDelta = (bv, hv, unit) => {
      const diff = hv - bv
      const sign = diff > 0 ? '+' : ''
      return `${sign}${diff.toFixed(2)} ${unit}`
    }

    lines.push('')
    lines.push(
      `## 1,000,000-Row Sorting Comparison (${hs.rows.toLocaleString('en-US')} rows, DOM Parity across ${hCps.length} checkpoints: **${sortParity}**)`,
    )
    lines.push('')
    lines.push('| Category | Metric | Base | Head | Delta / Ratio |')
    lines.push('| --- | --- | ---: | ---: | ---: |')

    const addSortCmp = (cat, metric, bVal, hVal, unit, ratioMode = 'speedup') => {
      let comp = fmtDelta(bVal, hVal, unit)
      if (ratioMode === 'speedup') {
        comp = `${formatSpeedup(bVal, hVal)} (${fmtDelta(bVal, hVal, unit)})`
      } else if (ratioMode === 'reduction') {
        const pct =
          bVal > 0 ? `${(((bVal - hVal) / bVal) * 100).toFixed(1)}% less` : 'n/a'
        comp = `${fmtDelta(bVal, hVal, unit)} (${pct})`
      }
      lines.push(
        `| ${cat} | ${metric} | ${bVal.toFixed(2)} ${unit} | ${hVal.toFixed(2)} ${unit} | ${comp} |`,
      )
    }

    addSortCmp('Heap (CDP)', 'After 3-Col Clear Retained Delta', bs.heap.clearSortRetainedDeltaMb, hs.heap.clearSortRetainedDeltaMb, 'MB', 'reduction')
    addSortCmp('Heap (CDP)', 'Peak Pre-GC Heap', bs.heap.peakHeapBeforeGcMb, hs.heap.peakHeapBeforeGcMb, 'MB', 'reduction')
    addSortCmp('Step 1 (Salary Cold)', 'Click-to-Paint', bs.steps.salaryCold.clickToPaintMs, hs.steps.salaryCold.clickToPaintMs, 'ms', 'speedup')
    addSortCmp('Step 2 (Salary Flip)', 'Click-to-Paint', bs.steps.salaryFlip.clickToPaintMs, hs.steps.salaryFlip.clickToPaintMs, 'ms', 'speedup')
    addSortCmp('Step 3 (Dept Cold)', 'Click-to-Paint', bs.steps.deptCold.clickToPaintMs, hs.steps.deptCold.clickToPaintMs, 'ms', 'speedup')
    addSortCmp('Step 4 (Dept Flip)', 'Click-to-Paint', bs.steps.deptFlip.clickToPaintMs, hs.steps.deptFlip.clickToPaintMs, 'ms', 'speedup')
    addSortCmp('Step 5 (Score Basic Cold)', 'Click-to-Paint', bs.steps.scoreBasicCold.clickToPaintMs, hs.steps.scoreBasicCold.clickToPaintMs, 'ms', 'speedup')
    addSortCmp('Step 6 (Score Basic Flip)', 'Click-to-Paint', bs.steps.scoreBasicFlip.clickToPaintMs, hs.steps.scoreBasicFlip.clickToPaintMs, 'ms', 'speedup')
    addSortCmp('Step 7 (Clear Sort)', 'Click-to-Paint', bs.steps.clearSort.clickToPaintMs, hs.steps.clearSort.clickToPaintMs, 'ms', 'speedup')
  }

  if (bS.filter1m && hS.filter1m) {
    const bf = bS.filter1m
    const hf = hS.filter1m
    let filterParity = 'OK'
    const bCps = bf.parityCheckpoints ?? []
    const hCps = hf.parityCheckpoints ?? []
    if (bCps.length !== hCps.length) {
      filterParity = `MISMATCH: checkpoint count ${bCps.length} vs ${hCps.length}`
      parityErrors.push(`filter1m: ${filterParity}`)
    } else {
      for (let i = 0; i < bCps.length; i++) {
        const bCp = bCps[i]
        const hCp = hCps[i]
        if (
          bCp.name !== hCp.name ||
          bCp.rowCount !== hCp.rowCount ||
          bCp.firstVisibleRowId !== hCp.firstVisibleRowId ||
          bCp.lastVisibleRowId !== hCp.lastVisibleRowId ||
          bCp.cellChecksum !== hCp.cellChecksum
        ) {
          const detail = `${bCp.name}: rows=${bCp.rowCount}vs${hCp.rowCount} first=${bCp.firstVisibleRowId}vs${hCp.firstVisibleRowId} last=${bCp.lastVisibleRowId}vs${hCp.lastVisibleRowId}`
          filterParity = `MISMATCH: ${detail}`
          parityErrors.push(`filter1m: ${detail}`)
          break
        }
      }
    }

    const fmtDelta = (bv, hv, unit) => {
      const diff = hv - bv
      const sign = diff > 0 ? '+' : ''
      return `${sign}${diff.toFixed(2)} ${unit}`
    }

    lines.push('')
    lines.push(
      `## 1,000,000-Row Filtering & Search Comparison (${hf.rows.toLocaleString('en-US')} rows, DOM Parity across ${hCps.length} checkpoints: **${filterParity}**)`,
    )
    lines.push('')
    lines.push('| Category | Metric | Base | Head | Delta / Ratio |')
    lines.push('| --- | --- | ---: | ---: | ---: |')

    const addFilterCmp = (cat, metric, bVal, hVal, unit, ratioMode = 'speedup') => {
      let comp = fmtDelta(bVal, hVal, unit)
      if (ratioMode === 'speedup') {
        comp = `${formatSpeedup(bVal, hVal)} (${fmtDelta(bVal, hVal, unit)})`
      } else if (ratioMode === 'reduction') {
        const pct =
          bVal > 0 ? `${(((bVal - hVal) / bVal) * 100).toFixed(1)}% less` : 'n/a'
        comp = `${fmtDelta(bVal, hVal, unit)} (${pct})`
      }
      lines.push(
        `| ${cat} | ${metric} | ${bVal.toFixed(2)} ${unit} | ${hVal.toFixed(2)} ${unit} | ${comp} |`,
      )
    }

    addFilterCmp('1M Mount', 'Mount-to-Paint', bf.mount.medianPaintMs, hf.mount.medianPaintMs, 'ms', 'speedup')
    addFilterCmp('Heap (CDP)', 'Mount Heap Overhead (vs data)', bf.heap.mountHeapDeltaMb, hf.heap.mountHeapDeltaMb, 'MB', 'reduction')
    addFilterCmp('Heap (CDP)', 'After Global Search Heap (vs data)', bf.heap.afterGlobalAliHeapMb - bf.heap.dataOnlyHeapMb, hf.heap.afterGlobalAliHeapMb - hf.heap.dataOnlyHeapMb, 'MB', 'reduction')
    addFilterCmp('Heap (CDP)', 'After All Clear Retained (vs data)', bf.heap.totalRetainedVsDataMb, hf.heap.totalRetainedVsDataMb, 'MB', 'reduction')
    addFilterCmp('Heap (CDP)', 'Peak Pre-GC Heap', bf.heap.peakHeapBeforeGcMb, hf.heap.peakHeapBeforeGcMb, 'MB', 'reduction')
    addFilterCmp('Step 1 (Col Dept)', 'Click-to-Paint', bf.steps.colDeptEng.clickToPaintMs, hf.steps.colDeptEng.clickToPaintMs, 'ms', 'speedup')
    addFilterCmp('Step 2 (Multi-Col)', 'Click-to-Paint', bf.steps.colDeptSalary.clickToPaintMs, hf.steps.colDeptSalary.clickToPaintMs, 'ms', 'speedup')
    addFilterCmp('Step 3 (Clear Col)', 'Click-to-Paint', bf.steps.clearCol.clickToPaintMs, hf.steps.clearCol.clickToPaintMs, 'ms', 'speedup')
    addFilterCmp('Step 4 (Global Cold)', 'Click-to-Paint', bf.steps.globalAli.clickToPaintMs, hf.steps.globalAli.clickToPaintMs, 'ms', 'speedup')
    addFilterCmp('Step 5 (Global Narrow)', 'Click-to-Paint', bf.steps.globalAliceC.clickToPaintMs, hf.steps.globalAliceC.clickToPaintMs, 'ms', 'speedup')
    addFilterCmp('Step 6 (Clear Global)', 'Click-to-Paint', bf.steps.clearGlobal.clickToPaintMs, hf.steps.clearGlobal.clickToPaintMs, 'ms', 'speedup')
  }

  console.log(lines.join('\n'))

  if (parityErrors.length > 0) {
    throw new Error(
      `Parity mismatch between ${baseReport.label} and ${headReport.label}:\n  - ${parityErrors.join('\n  - ')}`,
    )
  }
}

// ---------------------------------------------------------------------------
// Main Entrypoint
// ---------------------------------------------------------------------------

async function main() {
  const opts = parseArgs(process.argv.slice(2))

  if (opts.compareFiles) {
    const [basePath, headPath] = opts.compareFiles
    const baseReport = JSON.parse(fs.readFileSync(basePath, 'utf8'))
    const headReport = JSON.parse(fs.readFileSync(headPath, 'utf8'))
    printComparisonReport(baseReport, headReport)
    return
  }

  let server = null
  let browser = null
  let context = null

  try {
    const started = await startStaticServer(opts.distDir)
    server = started.server
    const pageUrl = `${started.baseUrl}/?rows=${opts.rows}&seed=${opts.seed}`

    const launchOpts = { headless: true }
    const envExe = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
    if (envExe && fs.existsSync(envExe)) {
      launchOpts.executablePath = envExe
    } else if (!fs.existsSync(chromium.executablePath())) {
      const candidates = []
      const localAppData = process.env.LOCALAPPDATA
      if (localAppData) {
        const msPwDir = path.join(localAppData, 'ms-playwright')
        if (fs.existsSync(msPwDir)) {
          const dirs = fs
            .readdirSync(msPwDir)
            .filter((d) => d.startsWith('chromium-'))
            .sort()
            .reverse()
          for (const d of dirs) {
            candidates.push(path.join(msPwDir, d, 'chrome-win64', 'chrome.exe'))
            candidates.push(path.join(msPwDir, d, 'chrome-win', 'chrome.exe'))
          }
        }
      }
      candidates.push(
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      )
      const found = candidates.find((p) => fs.existsSync(p))
      if (found) {
        launchOpts.executablePath = found
      }
    }
    browser = await chromium.launch(launchOpts)
    context = await browser.newContext({
      viewport: { width: 1400, height: 900 },
    })
    const page = await context.newPage()

    const pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err))
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        pageErrors.push(new Error(`console.error: ${msg.text()}`))
      }
    })

    const assertNoPageErrors = (phase) => {
      if (pageErrors.length > 0) {
        const msg = pageErrors.map((e) => e.message).join('; ')
        throw new Error(`Browser page error during ${phase}: ${msg}`)
      }
    }

    const totalIterations = opts.warmup + opts.runs
    const searchAutoRuns = []
    const searchExplicitRuns = []
    const sortingRuns = []
    const groupingRuns = []
    const selectionRuns = []
    const colFilterFacetRuns = []
    const scroll1mRuns = []
    const pin1mRuns = []
    const select1mRuns = []
    const sort1mRuns = []
    const filter1mRuns = []

    const has = (name) => opts.onlyScenarios.has(name)

    for (let iter = 0; iter < totalIterations; iter++) {
      const isWarmup = iter < opts.warmup

      if (has('searchAuto')) {
        const sAuto = await runSearchScenario(page, pageUrl, opts, false)
        assertNoPageErrors('searchAuto')
        if (!isWarmup) searchAutoRuns.push(sAuto)
      }

      if (has('searchExplicit')) {
        const sExplicit = await runSearchScenario(page, pageUrl, opts, true)
        assertNoPageErrors('searchExplicit')
        if (!isWarmup) searchExplicitRuns.push(sExplicit)
      }

      if (has('sorting')) {
        const sortRes = await runSortingScenario(page, pageUrl, opts)
        assertNoPageErrors('sorting')
        if (!isWarmup) sortingRuns.push(sortRes)
      }

      if (has('grouping')) {
        const groupRes = await runGroupingScenario(page, pageUrl, opts)
        assertNoPageErrors('grouping')
        if (!isWarmup) groupingRuns.push(groupRes)
      }

      if (has('selection')) {
        const selRes = await runSelectionScenario(page, pageUrl, opts)
        assertNoPageErrors('selection')
        if (!isWarmup) selectionRuns.push(selRes)
      }

      if (has('colFilterFacet')) {
        const cfRes = await runColFilterFacetScenario(page, pageUrl, opts)
        assertNoPageErrors('colFilterFacet')
        if (!isWarmup) colFilterFacetRuns.push(cfRes)
      }

      if (has('scroll1m')) {
        const s1mRes = await runScroll1mScenario(page, started.baseUrl, opts)
        assertNoPageErrors('scroll1m')
        if (!isWarmup) scroll1mRuns.push(s1mRes)
      }

      if (has('pin1m')) {
        const p1mRes = await runPin1mScenario(page, started.baseUrl, opts)
        assertNoPageErrors('pin1m')
        if (!isWarmup) pin1mRuns.push(p1mRes)
      }

      if (has('select1m')) {
        const sel1mRes = await runSelect1mScenario(page, started.baseUrl, opts)
        assertNoPageErrors('select1m')
        if (!isWarmup) select1mRuns.push(sel1mRes)
      }

      if (has('sort1m')) {
        const sort1mRes = await runSort1mScenario(page, started.baseUrl, opts)
        assertNoPageErrors('sort1m')
        if (!isWarmup) sort1mRuns.push(sort1mRes)
      }

      if (has('filter1m')) {
        const filter1mRes = await runFilter1mScenario(
          page,
          started.baseUrl,
          opts,
        )
        assertNoPageErrors('filter1m')
        if (!isWarmup) filter1mRuns.push(filter1mRes)
      }
    }

    const scenarios = {}

    if (has('searchAuto')) {
      scenarios.searchAuto = aggregateSearchRuns(searchAutoRuns)
    }
    if (has('searchExplicit')) {
      scenarios.searchExplicit = aggregateSearchRuns(searchExplicitRuns)
    }
    if (has('sorting')) {
      scenarios.sorting = aggregateMetricMap(sortingRuns, [
        'sort_name_cold_asc',
        'sort_name_warm_desc',
        'sort_multi_step1_dept',
        'sort_multi_step2_salary',
        'sort_multi_step3_name',
        'sort_multi_3col_total',
        'sort_datetime_cold',
      ])
    }
    if (has('grouping')) {
      scenarios.grouping = {
        verifiedIds: groupingRuns[0].verifiedIds,
        metrics: aggregateMetricMap(groupingRuns, [
          'group_3level_enable',
          'group_expand_level0',
          'group_expand_level1',
          'group_expand_level2',
          'group_collapse_level0',
        ]),
      }
    }
    if (has('selection')) {
      scenarios.selection = aggregateSelectionRuns(selectionRuns, [
        'selection_select_all_100k',
        'selection_deselect_all_100k',
      ])
    }
    if (has('colFilterFacet')) {
      scenarios.colFilterFacet =
        aggregateColFilterFacetRuns(colFilterFacetRuns)
    }
    if (has('scroll1m')) {
      scenarios.scroll1m = aggregateScroll1mRuns(scroll1mRuns)
    }
    if (has('pin1m')) {
      scenarios.pin1m = aggregatePin1mRuns(pin1mRuns)
    }
    if (has('select1m')) {
      scenarios.select1m = aggregateSelect1mRuns(select1mRuns)
    }
    if (has('sort1m')) {
      scenarios.sort1m = aggregateSort1mRuns(sort1mRuns)
    }
    if (has('filter1m')) {
      scenarios.filter1m = aggregateFilter1mRuns(filter1mRuns)
    }

    const report = {
      label: opts.label,
      timestamp: new Date().toISOString(),
      rows: opts.rows,
      seed: opts.seed,
      runs: opts.runs,
      warmup: opts.warmup,
      distDir: opts.distDir,
      scenarios,
    }

    printMarkdownReport(report)

    if (opts.outPath) {
      fs.mkdirSync(path.dirname(opts.outPath), { recursive: true })
      fs.writeFileSync(opts.outPath, `${JSON.stringify(report, null, 2)}\n`)
      console.log(`\nSaved JSON report to ${opts.outPath}`)
    }

    if (opts.comparePath) {
      const baseReport = JSON.parse(fs.readFileSync(opts.comparePath, 'utf8'))
      printComparisonReport(baseReport, report)
    }
  } finally {
    if (context) {
      await context.close().catch(() => {})
    }
    if (browser) {
      await browser.close().catch(() => {})
    }
    if (server) {
      await closeStaticServer(server).catch(() => {})
    }
  }
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
