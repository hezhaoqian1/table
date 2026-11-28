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

const ALL_SCENARIOS = [
  'searchAuto',
  'searchExplicit',
  'sorting',
  'grouping',
  'selection',
  'colFilterFacet',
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
    warmup: 1,
    rows: 100_000,
    seed: 20260401,
    onlyScenarios: new Set(ALL_SCENARIOS),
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
      if (Number.isFinite(n) && n > 0) opts.runs = n
    } else if (flag === '--warmup') {
      const n = Number.parseInt(value, 10)
      if (Number.isFinite(n) && n >= 0) opts.warmup = n
    } else if (flag === '--rows') {
      const n = Number.parseInt(value, 10)
      if (Number.isFinite(n) && n > 0) opts.rows = n
    } else if (flag === '--seed') {
      const n = Number.parseInt(value, 10)
      if (Number.isFinite(n)) opts.seed = n
    } else if (flag === '--only') {
      opts.onlyScenarios = parseOnlyScenarios(value)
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

  lines.push(
    '## Summary (3-Layer Split: TableCore + React/Virtual + BrowserPaint = Input-to-Paint)',
  )
  lines.push('')
  lines.push(
    '| Scenario | Metric | Median Paint (ms) | p95 Paint (ms) | TableCore (ms) | React+Virt (ms) | BrowserPaint (ms) | DOM Verify |',
  )
  lines.push('| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |')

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
  lines.push('')
  lines.push(
    '| Scenario | Metric | Base Paint (ms) | Head Paint (ms) | Paint Speedup | Base Core (ms) | Head Core (ms) | Core Speedup | Parity |',
  )
  lines.push('| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |')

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

  const bS = baseReport.scenarios ?? {}
  const hS = headReport.scenarios ?? {}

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
