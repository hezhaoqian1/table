# Lab Memory & Workflow Registry

- **Repository**: `https://github.com/TanStack/table` (`@tanstack/table-core` v9.3.1)
- **Fork Remote**: `github` (`https://github.com/hezhaoqian1/table.git`) — ALWAYS `git push github ai-lab/table-core-perf` after every commit; NEVER force push, NEVER bypass git hooks, NEVER push to upstream.
- **Workspace**: `D:\oss-labs\tanstack-table`
- **Active Branch**: `ai-lab/table-core-perf` (branched from `main` @ `6d48b56f`)

## Active Subagent & Heartbeat Policy (`2026-11-28 18:40 +08:00`)
- **Subagent Model**: Fresh per-task subagents via `invoke_subagent` with `Model: 'inherit'` (NO long-lived session reuse):
  - **`DeepCoder`**: Self-contained implementation / test tasks (parallelize independent non-overlapping scopes).
  - **`DeepInvestigator`**: Read-only investigation, profiling, and mandatory pre-commit diff review (`VERDICT: APPROVE` required before every commit).
- **Heartbeat**: 15-minute daemon cron (`*/15 * * * *`, `task-1978`). On heartbeat, if nothing is actionable/stalled, end turn immediately with **0 tool calls** and **no chat progress recap**. Update `HOURLY_BRIEF.md` ONLY on new commits, milestones, or new decisions.

## Handover Snapshot from Retired Persistent Subagents (Archived — Do Not Resume)
Prior persistent sessions (`table-core-agent` `4024544e...`, `table-bench-fuzz-agent` `08b4a4d5...`, `reviewer-agent` `df75e0c2...`) completed and handed over all state below:
1. **Landed & Verified Work (`main..HEAD` + PR-6 landing now)**:
   - `4795bd74` (PR-0): 10k/100k benchmark harness (`benchmarks/lab/run-bench.mjs`), `baseline.json`, `BASELINE.md`, differential oracle fuzzer (`pipeline-oracle-fuzz.test.ts`).
   - `321a37e1` (PR-1): `memo` / row cache invalidation / `rowsById` sync / grouped row immutability hardening + `core/internalCache.ts`.
   - `13b454fe` (PR-2): 100k global filtering progressive text cache + incremental subset narrowing (`1,888ms -> 76.5ms`, -85% heap; `global-filtering-equivalence.test.ts`).
   - `140e0a93` + `aa780e94` (PR-4): 100k multi-column Schwartzian sorting + WeakMap key cache + lockstep `compareAlphanumeric` + SWO `compareBasic` + `Symbol`-safe `compareDatetime` + `main` desc null-ordering parity (`1,366ms -> 88.4ms`, -79% heap; `sorting-equivalence.test.ts`).
   - `6e67bffa`: 100k virtualized React 19 + `@tanstack/react-virtual` Playwright E2E harness (`benchmarks/lab/react-e2e/`, `.gitignore` excludes `dist*/`) with 3-layer attribution (`TableCore` / `React+Virt` / `BrowserPaint`).
   - **Commit 7 (PR-6 + Surprise Audit #3 — landing now)**: Single-Pass N-Level Trie grouping + lazy leaf cloning + lazy `flatRows`/`rowsById` (through `createExpandedRowModel` & `createPaginatedRowModel`) + identity `WeakMap` `parent.leafRows`/`clonedResolver` + `evalSubtree` single-column monomorphic subtree evaluator + `runHierarchicalPartial` (`mean`/`uniqueCount` via `aggPartialCache`) + O(N) DNF Quickselect `median` + inline numeric `reduceRange` + positional `createRevisionedRowModelMemo` + all 6 Surprise Audit #3 fixes (`row_getGroupingValue` untracked cache hit, custom `.merge` cloned `context.rows`, lazy `createPaginatedRowModel`, `protoGetValue` in `matchRowGlobalFast`, lazy `getAggregationRows()`, `Object.create(null)`/`Symbol.toPrimitive` safety in `compareDatetime` & `createFacetedMinMaxValues`). Verified `29.88 kB / 30 kB`, 68/68 Vitest (`1,466 passed | 10 expected fail`), Node 100k `group_3level_aggregate` `707ms -> 276.6ms`, Chromium `group_3level_enable` `360.7ms -> 117.2ms` (3.08× faster than `main`).
2. **Pre-Audited Upcoming PR Blueprints (Ready for Fresh `DeepCoder` / `DeepInvestigator`)**:
   - **Brotli-11 Headroom Recovery** (needed right away since PR-6 sits at `29.88 kB / 30 kB`, `120 B` left): Note empirically verified that pure boilerplate deduplication in `columnPinning`/`filterFns` broke LZ77 back-references (`+30 B` in Brotli-11); real savings must target unique Brotli-11 entropy (e.g., compacting `evalSubtree` / `rowAggregationFeature.utils.ts`, dev-only checks/strings, dead branches) measured directly with `size-limit`.
   - **PR-2b (Global Search First-Filter Keys #1 `'a'` & #2 `'al'` `< 50 ms`)**: Reuse `rowModel.rowsById` on full flat match (`allMatched: true` on `GlobalNarrowingState`), lazy `rowsById` via `defineLazyProp` on partial flat matches, bounded per-column `lowerCache` (`Map<string, string>`, hard cap `256` entries, stored inside `GlobalSearchCache` WeakMap so it auto-invalidates on `data`/`columns`/`defaultColumn` changes). Must include mutation-invalidation + >256-cap + Unicode case parity tests & 100k heap delta.
   - **PR-4b (Cold Sort `name` p95 GC Spike Elimination)**: Inline ASCII case-folding (`65..90 -> +32`) over raw string refs in `primaryKeys` for built-in case-insensitive `'alphanumeric'` & `'text'` (killing 100k `.toLowerCase()` string allocs / V8 Major GC pauses), with mandatory fallback to `.toLowerCase()` on ANY code unit `>= 128` (`中文`, accented Latin `É/é/Ü/ß`, Turkish `İ/ı/I/i`, surrogates) + dedicated Unicode parity & cache-invalidation tests + 100k heap delta.
   - **PR-3 (`row-pinning` + `column-pinning`)**: Fix `rowPinningFeature.ts:76-86` `memoDeps` (flips **ALL 10 remaining `it.fails`** in `pipeline-oracle-fuzz.test.ts` -> **0 `it.fails`**!), O(N+P) `row_pinning_unpaginated_keep_false` (`155ms -> ~1.5ms`), P0 partial `initialState.columnPinning` spread-order crash, WeakMap pinned Set, drop double `allCells` scan in `row_getVisibleCells`.
   - **PR-7 (`row-selection` + `cell-selection`)**: Fix `selectRowsRecursively` `flatRows`/`rowsById` desync, stale-id `getIsAllRowsSelected`, Page 2+ `cellSelectionFeature.utils.ts:901` merged-cell nav, speed up `selection_wide_50col` & `tree_selection_subrows`.
   - **PR-8 (Boundaries)** & **PR-9 (TS Generics & `expectTypeOf`)**.
3. **Pinned Native Test Contracts (Do Not Break)**:
   - `aggregationFns.test.ts:72-75,82-83`: `mean` coerces `'' -> 0`, `'2' -> 2`; public `aggregationFn_mean.merge === undefined` & `aggregationFn_median.merge === undefined`.
   - `sortFns.test.ts:178-246,278,349-354`: exact remaining-chunk-count diff & >15-digit `parseInt` collapse in `compareAlphanumeric`; `sortFn_datetime(new Date(NaN), 1000) === 0`; post-creation `.resolveDataValue` mutation.
   - `rowPinningFeature.utils.test.ts:271,289-294`: `row.position = position` and mocked `getRowModel()` with `rowsById: {}`.
   - `rowSelectionFeature.test.ts:462,741`: `isSubRowSelected` `'some'` on 0-selectable sibling subtree; 0 `enableRowSelection` calls when all rows selected.
   - `constructRow.test.ts:39`: `expect(row).toHaveProperty('_valuesCache')`.
4. **Untouched `main` (`6d48b56f`) Built Artifacts Cached in Scratch**:
   - `C:\Users\hezha\.gemini\antigravity-cli\brain\e26a9791-401f-4e78-bcd0-919634e2f637\scratch\dist-main` (pre-built Vite E2E bundle for instant same-window Chromium comparisons!).

## Windows Toolchain & Ops Policy
- Node `v24.19.0`; PowerShell 5.1 (no `&&`; use `; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }`).
- Native `pnpm 12.6.0` wrapper:
  ```powershell
  $pnpmDir = 'D:\.pnpm-store\v11\links\@pnpm\exe.win32-x64\12.6.0\bc99b03d18afd872f7b487ee1d8a62d1ce0cb268dab51614e43f30aae446b37b\node_modules\@pnpm\exe.win32-x64'
  $env:PATH = "$pnpmDir;$env:PATH"
  $env:npm_config_manage_package_manager_versions='false'
  $env:pnpm_config_manage_package_manager_versions='false'
  ```
- **Resource & Concurrency Cap**: Vitest ALWAYS `--maxWorkers=2` (full) or `--maxWorkers=1` (targeted). Strictly 1 heavy task (`vitest`, `tsc`, `eslint`, `build`, `size-limit`, benchmark, Playwright) at a time serialized by coordinator; subagents do edit-only or read-only work. Zero lingering dev servers/watchers/browsers.
- **`size-limit` Hard Budgets**: `@tanstack/table-core <= 30 kB`, `constructTable <= 6 kB`, `filterFn_includesString` / `sortFn_text` / `aggregationFn_sum <= 300 B` each. Never raise limits.
