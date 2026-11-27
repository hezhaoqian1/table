# Architectural Decisions & Human Directives Log

This file records every human review/steering decision and every major coordinator architectural decision.

## 2026-11-27 — Round 0 Bootstrap Directives
- **Branch policy**: All lab work stays strictly on `ai-lab/table-core-perf` (branched from `main` @ `6d48b56f`). `main` is never modified.
- **Scope**: Focus on `@tanstack/table-core` (`packages/table-core`, v9.3.1), preserving 100% framework-agnosticism, full adapter compatibility, strict `eslint` feature isolation (`featureStubs.ts`), and `size-limit` budgets.
- **Quality gate**: Every commit requires (1) 100% green native + lab tests, typecheck (`tsc` + declaration-emit), eslint, build, `publint --strict`, `size-limit`, and (2) read-only `reviewer-agent` explicit `APPROVE`.
- **Untouched baseline first**: No edits to `packages/table-core/src/` until native baseline tests + 10k/100k microbenchmarks are measured and recorded in `BASELINE.md`.

## 2026-11-27 13:06 +08:00 — [RESOURCE CONSTRAINT · MANDATORY OPS DIRECTIVE]
Host machine is running 10 concurrent projects (~93% commit memory, 100% CPU). All agents MUST obey these hard limits for the entire session (without changing quality or evolution goals):
1. **Concurrency caps**:
   - **Vitest**: ALWAYS pass `--maxWorkers=2` (or `--maxWorkers=1` for targeted single-file tests). Never run unbounded workers.
   - **`tsc` / `eslint` / `tsdown` / `size-limit` / `publint`**: At most **1 instance** running at any time.
2. **Global single-heavy-task mutex**:
   - Only **1 heavy task** (full Vitest suite, benchmark run, build, typecheck, or lint) may execute at a time across the entire project.
   - Subagents MUST NOT launch full test suites, builds, or 100k benchmarks concurrently; they must queue with the coordinator (main thread) before running any heavy command, and let the coordinator execute serialized full verification gates.
3. **Zero lingering processes & lightweight iteration**:
   - Never run watch mode, dev servers, or browser instances.
   - Use small-scale benchmark parameters (`--scale=10k`, reduced iterations) for fast checks; run 100k measurements only as a single serialized, coordinator-scheduled step.
4. **Synced to all 3 persistent subagents** (`table-core-agent`, `table-bench-fuzz-agent`, `reviewer-agent`).

## 2026-11-27 13:40 +08:00 — [HOUR-2 STEERING DIRECTIVE]
1. **Non-negotiable invariants**: Keep `@tanstack/table-core` 100% framework-agnostic (zero React/Vue/Solid/etc. runtime coupling) and 100% backward-compatible across all public Feature APIs and TypeScript generics (`tsc` + `tsconfig.declaration-emit.json` + `size-limit` + `eslint` feature isolation).
2. **Hour-2 Priority Focus**:
   - **Primary (Track A)**: **100k-row multi-column sorting + multi-level grouping/aggregation hot-path allocation reduction & speedup** (immediately after PR-0 baseline lock & PR-1 cache-consistency foundation: prioritize PR-4 Schwartzian sorting + single-pass `compareAlphanumeric`, PR-2 2M-cell global-filter storm elimination, PR-5 filter/facet GC reduction, PR-6 grouping/aggregation hot-path speedup).
   - **Secondary (Track B)**: **Irregular deep tree `subRows` + cross-page multi-selection + filter/faceting consistency boundary hardening** (PR-7 `selectRowsRecursively` / `cellSelection` Page 2+ / `getIsAllRowsSelected`, PR-8 `subRows`/pagination/faceting/NaN/Symbol boundaries).
3. **Ops compliance maintained**: Strictly serialized single heavy task (`--maxWorkers=2` max, `--maxWorkers=1` targeted) under host memory/CPU cap.
4. **Synced to all 3 persistent subagents** via `send_message`.

## 2026-11-27 14:20 +08:00 (executed 15:58 post-429-reset) — [SURPRISE QUALITY AUDIT DIRECTIVE]
1. **Transparency note**: `table-core-agent` hit a 2-hour API quota limit (HTTP 429) at `13:57 +08:00` right after finishing Parts 1–2 of PR-1 (`utils.ts`, `core/rows/`). Upon quota recovery at `15:58`, PR-0 (`4795bd74`, `reviewer-agent` `APPROVE`) was immediately committed and `table-core-agent` resumed PR-1 Parts 3–6.
2. **Mandatory Audit Gate**:
   - Present the top 2 core RowModel/Feature diffs + differential oracle equivalence test results + 100k microbenchmark data.
   - Dispatch `reviewer-agent` for a strict surprise audit forcing ≥3 real findings (specifically auditing `memo` dep omissions/stale caches, sort stability, `NaN`/`null`/`undefined` mixed-column comparisons, hidden O(n²) loops, and TS generic inference, with exact `file:line`).
   - Add deterministic reproducer tests for all ≥3 findings, fix them completely, and obtain fresh `reviewer-agent` `APPROVE` before proceeding to subsequent PRs.

## 2026-11-27 16:05 +08:00 — [HOUR-3 / POST-RESET STEERING CHECKPOINT]
1. **Reaffirmed invariants**: Strict `@tanstack/table-core` framework-agnosticism, 100% backward-compatible public Feature APIs & TypeScript generics, `size-limit` & `eslint` feature isolation, and single-heavy-task mutex (`--maxWorkers=2` max, `--maxWorkers=1` targeted).
2. **Immediate sequence**: Finish the `reviewer-agent` surprise red-team audit (fix all ≥3 real findings with reproducer tests + `APPROVE` -> commit **PR-1**), then immediately execute **Track A** (**PR-4** 100k Schwartzian multi-column sorting + single-pass `compareAlphanumeric` → **PR-2** 2M-cell global filter storm fix → **PR-5** filtering/faceting GC overhaul → **PR-6** multi-level grouping/aggregation/row-pinning speedup) followed by **Track B** (**PR-3/PR-7/PR-8** irregular deep `subRows`, cross-page multi-selection, filter/facet/NaN/pagination boundaries).
3. **Synced to all 3 persistent subagents** via `send_message`.

## 2026-11-27 16:45 +08:00 — [PRIORITY PIVOT: PR-2 GLOBAL FILTERING FIRST]
1. **PR-1 Closed**: Commit `321a37e1` (`fix(table-core): harden memo, row cache invalidation, rowsById sync, and grouped row immutability`) landed with 65/65 tests green & `reviewer-agent` `APPROVE`. No more additions to PR-1.
2. **Immediate #1 Priority — Global Filtering (PR-2)**:
   - Baseline pain point: `filter_global_default_auto` at 100k rows takes **1,888.2 ms & +373.8 MB heap**; `filter_global` takes **176.4 ms & +55.7 MB heap**.
   - Architectural direction: Eliminate 2M-cell allocation storm in default `getColumnCanGlobalFilter`; eliminate per-cell repeated `String()` / `.toLowerCase()` and temporary arrays/closures/maps; precompute and cache per-row searchable text with automatic invalidation on `data` / `columns` / `defaultColumn` / `groupedColumnMode` changes; preserve early exit on first match.
   - Target bar: **>= 3x faster** and **>= 50% memory allocation reduction** (expected 10x+ & >80% heap cut on `filter_global_default_auto` and 3x–10x+ on `filter_global` / incremental keystrokes), with **100% exact equivalence to oracle**.
3. **Next Sequence After PR-2**: Multi-column sorting (PR-4) → Multi-level grouping & aggregation (PR-6) → Pinning/Tree/Selection/Boundary hardening.
4. **Hard Guardrails Unchanged**: Public API, TypeScript generic inference, `size-limit` budgets (including `filterFn_includesString <= 300 B`), `eslint` feature isolation, and single-heavy-task mutex (`--maxWorkers=2`).
5. **Synced to all 3 persistent subagents** via `send_message`.

## 2026-11-27 17:15 +08:00 — [PR-2 INCREMENTAL TYPING REFINEMENT & 10-CHAR PER-KEYSTROKE BENCHMARK]
1. **Incremental Prefix/Substring Narrowing (PR-2 Enhancement)**:
   - When the user types char-by-char (`"app" -> "appl"`, or generally any monotonic refinement `nextQ.includes(prevQ)` for built-in `includesString`/`includesStringSensitive` without `'\0'`), narrow strictly over the previous matched row subset (`prevMatchedIndices`) instead of rescanning all 100k rows.
   - Backspace, mid-string edits, or ANY change in `data`, `columns`, `defaultColumn`, `groupedColumnMode`, `getColumnCanGlobalFilter`, `globalFilterFn`, or `columnFilters` MUST invalidate and fall back cleanly to full-table filtering (keeping `row.columnFilters` and `getFacetedRowModel()` 100% oracle-exact).
2. **Simulated 10-Char Typing Benchmark**:
   - Add `filter_global_typing_10char` in `benchmarks/lab/run-bench.mjs`, typing a realistic 10-char search term char-by-char and reporting per-keystroke latency (keys 1..10), match counts, total time, and heap delta at 10k & 100k rows.
3. **Parallel Sorting & Grouping Research**:
   - `reviewer-agent` explores competing optimization schemes for upcoming PR-4 (multi-column sorting) and PR-6 (multi-level grouping/aggregation) in parallel while PR-2 finishes.
4. **Hard Guardrails**: Keep public API, TypeScript generics, `size-limit` budgets (`30 kB / 6 kB / 300 B`), ESLint isolation, and `--maxWorkers=2` single-heavy-task mutex strictly intact.
5. **Synced to all 3 persistent subagents** via `send_message` + updated `HOURLY_BRIEF.md`.

## 2026-11-27 17:45 +08:00 — [SURPRISE QUALITY AUDIT #2 (PR-2 & PR-4)]
1. **Audit Scope**: Present the past hour's top 2 core RowModel/Feature diffs (PR-2 `13b454fe` global filtering + PR-4 `row-sorting/` Design B), equivalence tests against brute-force oracles, and 100k microbenchmark data.
2. **Mandatory Red-Team Gate**: Dispatched `reviewer-agent` for strict surprise review of PR-2 (`13b454fe`) + PR-4 (`row-sorting/`) forcing ≥3 real, concrete `file:line` defects (focusing on `memo`/cache staleness, sort stability, `NaN`/`null`/`undefined`/`Symbol` mixed-column comparisons, hidden O(n²) loops, and TS generic inference).
3. **Closure Rule**: Add deterministic reproducer tests and thoroughly fix all ≥3 findings + re-pass `reviewer-agent` `APPROVE` before committing PR-4 and moving on to PR-6 (3-level grouping & aggregation).

## 2026-11-27 21:33 +08:00 — [PUSH POLICY + REAL 100K VIRTUALIZED REACT PLAYWRIGHT E2E VERIFICATION]
1. **GitHub Push Policy**: Immediately run `git push github ai-lab/table-core-perf`, and **push to `github ai-lab/table-core-perf` after EVERY subsequent commit**.
2. **PR-4 Multi-Column Sorting**: All 5 Surprise Audit #2 defects fixed, verified (67/67 Vitest, 1,434 passed, 32 sorting equivalence/stability/`NaN`/`null`/`undefined`/`Symbol` tests, `reviewer-agent` `APPROVE`), committed as `140e0a93`, and pushed to GitHub.
3. **Real User-Perspective Browser Verification (Before PR-6)**:
   - Spin up a real 100k-row virtualized React example (`@tanstack/react-table` + `@tanstack/react-virtual`, production build) and use Playwright in a real browser to measure true **input-to-paint** user latency:
     1. Typing char-by-char in the global search box (keydown → DOM update + paint per keystroke);
     2. Clicking column headers to sort (cold multi-column sort, direction toggle, text/datetime);
     3. Enabling/expanding multi-level grouping rows (click → DOM update + paint).
   - Always shut down browser + preview server immediately in `try/finally` (strict zero-lingering-process ops rule).
4. **PR-6 Sequencing**: Temporarily stashed PR-6 WIP (`wip-pr6-grouping-aggregation`) so E2E measurements run on clean committed `140e0a93`; resume, polish (`leafRows` order fix + `size-limit` trim + hot-path aggregation speedup), commit, push, and re-measure grouping E2E immediately afterward.
5. **Synced to all 3 persistent subagents** via `send_message`.

## 2026-11-27 22:02 +08:00 — [E2E HYGIENE, MAIN-VS-AILAB P50/P95 & >50MS LAYER ATTRIBUTION]
1. **No Built Artifacts Committed**: Added `benchmarks/lab/react-e2e/.gitignore` ignoring `dist/` and `dist-*/`; all Vite build outputs stay in scratch/ignored paths, committing only source code, runner scripts, and benchmark results.
2. **Same-Machine Same-Window Baseline Comparison**: Compare `main` (`6d48b56f`) vs `ai-lab` (`140e0a93`) on the exact same `benchmarks/lab/react-e2e/run-e2e-bench.mjs` harness with per-keystroke p50/p95 input-to-paint latency.
3. **>50ms Layer Attribution Breakdown**: Whenever any 100k typing keystroke (or sort/group interaction) exceeds `50 ms`, split total `inputToPaintMs` into three exact layers:
   - `tableCoreMs` (`table.getRowModel()` computation time inside `@tanstack/table-core`),
   - `reactVirtualMs` (`commitMs - tableCoreMs`: React reconciliation + `@tanstack/react-virtual` measurement),
   - `browserPaintMs` (`inputToPaintMs - commitMs`: Chromium style/layout/composite paint).
4. **Sequencing & Push**: Record full E2E results + attribution in `HOURLY_BRIEF.md`, commit & `git push github ai-lab/table-core-perf`, then immediately resume PR-6 multi-level grouping & aggregation.
5. **Synced to all 3 persistent subagents** via `send_message`.

*(Subsequent hourly human decisions will be appended here with timestamp and synced immediately to all 3 persistent subagents.)*
