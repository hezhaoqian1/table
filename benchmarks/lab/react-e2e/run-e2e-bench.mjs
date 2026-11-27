#!/usr/bin/env node
/**
 * Real-browser Playwright E2E input-to-paint latency benchmark for a 100k-row
 * virtualized React 19 + @tanstack/react-table + @tanstack/react-virtual app.
 *
 * Usage:
 *   node benchmarks/lab/react-e2e/run-e2e-bench.mjs \
 *     --dist=benchmarks/lab/react-e2e/dist \
 *     --label=ai-lab-140e0a93 \
 *     --runs=3 \
 *     --out=benchmarks/lab/react-e2e/results-current.json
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

// ---------------------------------------------------------------------------
// CLI Arguments
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const opts = {
    distDir: path.resolve(__dirname, 'dist'),
    label: 'current',
    outPath: null,
    runs: 3,
    warmup: 1,
    rows: 100_000,
    seed: 20260401,
  }

  for (const arg of argv) {
    if (arg.startsWith('--dist=')) {
      opts.distDir = path.resolve(arg.slice('--dist='.length))
    } else if (arg.startsWith('--label=')) {
      opts.label = arg.slice('--label='.length)
    } else if (arg.startsWith('--out=')) {
      opts.outPath = path.resolve(arg.slice('--out='.length))
    } else if (arg.startsWith('--runs=')) {
      const n = Number.parseInt(arg.slice('--runs='.length), 10)
      if (Number.isFinite(n) && n > 0) opts.runs = n
    } else if (arg.startsWith('--warmup=')) {
      const n = Number.parseInt(arg.slice('--warmup='.length), 10)
      if (Number.isFinite(n) && n >= 0) opts.warmup = n
    } else if (arg.startsWith('--rows=')) {
      const n = Number.parseInt(arg.slice('--rows='.length), 10)
      if (Number.isFinite(n) && n > 0) opts.rows = n
    } else if (arg.startsWith('--seed=')) {
      const n = Number.parseInt(arg.slice('--seed='.length), 10)
      if (Number.isFinite(n)) opts.seed = n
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
    return {
      rowCount: Number(getText('row-count')),
      firstRowId: getText('first-row-id'),
      renderedDomRows: Number(getText('rendered-dom-rows')),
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
  const tableCoreMs = marks.tableCoreMs
  const reactVirtualMs = Math.max(0, commitMs - tableCoreMs)
  const browserPaintMs = Math.max(0, inputToPaintMs - commitMs)

  return {
    commitMs,
    inputToPaintMs,
    rowModelMs,
    cellEvalMs,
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

  addRow(
    'Search (Auto)',
    'search_auto_10char_total',
    report.scenarios.searchAuto.total,
    '10 chars -> 234 rows',
  )
  addRow(
    'Search (Auto)',
    'search_auto_worst_key',
    report.scenarios.searchAuto.worstKeystroke,
    'peak single keystroke',
  )
  addRow(
    'Search (Explicit)',
    'search_explicit_10char_total',
    report.scenarios.searchExplicit.total,
    '10 chars -> 234 rows',
  )
  addRow(
    'Search (Explicit)',
    'search_explicit_worst_key',
    report.scenarios.searchExplicit.worstKeystroke,
    'peak single keystroke',
  )

  for (const [k, m] of Object.entries(report.scenarios.sorting)) {
    addRow(
      'Header Sort',
      k,
      m,
      `${m.verifiedRowCount} rows, first=${m.verifiedFirstRowId}, dom=${m.verifiedDomRows}`,
    )
  }

  for (const [k, m] of Object.entries(report.scenarios.grouping.metrics)) {
    addRow(
      '3-Level Group',
      k,
      m,
      `${m.verifiedRowCount} rows, first=${m.verifiedFirstRowId}, dom=${m.verifiedDomRows}`,
    )
  }

  for (const [title, searchResult] of [
    ['Scenario A: Global Search Per-Keystroke (Default Auto `getColumnCanGlobalFilter`)', report.scenarios.searchAuto],
    ['Scenario B: Global Search Per-Keystroke (Explicit `() => true`)', report.scenarios.searchExplicit],
  ]) {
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

  console.log(lines.join('\n'))
}

// ---------------------------------------------------------------------------
// Main Entrypoint
// ---------------------------------------------------------------------------

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  let server = null
  let browser = null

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
    const context = await browser.newContext({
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

    for (let iter = 0; iter < totalIterations; iter++) {
      const isWarmup = iter < opts.warmup

      const sAuto = await runSearchScenario(page, pageUrl, opts, false)
      assertNoPageErrors('searchAuto')

      const sExplicit = await runSearchScenario(page, pageUrl, opts, true)
      assertNoPageErrors('searchExplicit')

      const sortRes = await runSortingScenario(page, pageUrl, opts)
      assertNoPageErrors('sorting')

      const groupRes = await runGroupingScenario(page, pageUrl, opts)
      assertNoPageErrors('grouping')

      if (!isWarmup) {
        searchAutoRuns.push(sAuto)
        searchExplicitRuns.push(sExplicit)
        sortingRuns.push(sortRes)
        groupingRuns.push(groupRes)
      }
    }

    const report = {
      label: opts.label,
      timestamp: new Date().toISOString(),
      rows: opts.rows,
      seed: opts.seed,
      runs: opts.runs,
      warmup: opts.warmup,
      distDir: opts.distDir,
      scenarios: {
        searchAuto: aggregateSearchRuns(searchAutoRuns),
        searchExplicit: aggregateSearchRuns(searchExplicitRuns),
        sorting: aggregateMetricMap(sortingRuns, [
          'sort_name_cold_asc',
          'sort_name_warm_desc',
          'sort_multi_step1_dept',
          'sort_multi_step2_salary',
          'sort_multi_step3_name',
          'sort_multi_3col_total',
          'sort_datetime_cold',
        ]),
        grouping: {
          verifiedIds: groupingRuns[0].verifiedIds,
          metrics: aggregateMetricMap(groupingRuns, [
            'group_3level_enable',
            'group_expand_level0',
            'group_expand_level1',
            'group_expand_level2',
            'group_collapse_level0',
          ]),
        },
      },
    }

    printMarkdownReport(report)

    if (opts.outPath) {
      fs.mkdirSync(path.dirname(opts.outPath), { recursive: true })
      fs.writeFileSync(opts.outPath, `${JSON.stringify(report, null, 2)}\n`)
      console.log(`\nSaved JSON report to ${opts.outPath}`)
    }
  } finally {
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
