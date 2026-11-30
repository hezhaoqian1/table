# Lab Memory & Workflow Registry

- **Repository**: `https://github.com/TanStack/table` (`@tanstack/table-core` v9.3.1)
- **Fork Remote**: `github` (`https://github.com/hezhaoqian1/table.git`) — ALWAYS `git push github ai-lab/table-core-perf` after every commit; NEVER force push, NEVER bypass git hooks, NEVER push to upstream.
- **Workspace**: `D:\oss-labs\tanstack-table`
- **Active Branch**: `ai-lab/table-core-perf` (branched from `main` @ `6d48b56f`)

## Active Subagent & Heartbeat Policy (`2026-11-29`, see `D:\oss-labs\SUBAGENT_POLICY.md`)
- **Subagent Model**: **One persistent session per role** (`一个角色一个会话，长期复用，不按时间换`), `Model: 'inherit'`. Rotate ONLY when (1) context is nearly full/compressing, (2) 2 consecutive turns have zero verifiable output (or permanent 429 quota exhaustion), or (3) the role finishes its track and switches domain — writing a one-time handover here ONLY when swapping.
- **Reviewer Rotation Handover (`2026-11-30`)**:
  - Retired `table-core-reviewer` (`9533e23d`) and `research` auditor (`d7731c3a`) hit permanent `429 RESOURCE_EXHAUSTED` (125h reset) on their model pool.
  - **Completed & Approved through `HEAD = 5322ee4e`** (115 commits on `ai-lab/table-core-perf`, all passing `size-limit <= 30,000 B`, `constructTable = 5,969 B / 6,000 B`, 73/73 Vitest `1,616/1,616`, real-Chrome verified in `HOURLY_BRIEF.md`): recent commits `0ec9f356`, `2cc22e38` (3-level grouping `67.80 ms` Paint), `c01dae84` (cold sort `65.30 ms` Paint, `1.83×`), `3abab601` (1M filter narrowing `85.30 ms` Paint, `1.33×`), `5322ee4e` (column-pinning parameterization `-162 B` Brotli-11 -> `29,825 B`).
  - **In-Progress Uncommitted Diff (5 files, ready for strict adversarial pre-commit review)**:
    - `packages/table-core/src/features/column-filtering/filterRowsUtils.ts`
    - `packages/table-core/src/features/column-faceting/facetedMemoDeps.ts`
    - `packages/table-core/src/features/column-faceting/createFacetedUniqueValues.ts`
    - `packages/table-core/src/features/column-faceting/createFacetedMinMaxValues.ts`
    - `packages/table-core/tests/lab/redteam-audit-regressions.test.ts` (Test 43)
  - **Key Pitfalls / Hard Boundaries**: NEVER touch `core/` or `utils.ts` casually (`constructTable` at `5,969 B / 6,000 B`); `@tanstack/table-core (everything)` MUST stay `<= 30,000 B` (currently `29,960 B` with this diff); zero new `any`/`@ts-ignore`/`eslint-disable`/weakened assertions; verify getter single-evaluation, exact `Map` insertion order, prototype-safe dicts, and lazy `flatRows` safety.
  - **Repro Commands**: `pnpm --filter @tanstack/table-core exec vitest run --maxWorkers=2`, `pnpm --filter @tanstack/table-core build`, `pnpm --filter @tanstack/table-core exec size-limit --json`.
- **Heartbeat**: 15-minute daemon cron (`*/15 * * * *`, `task-8808`). On heartbeat, if nothing is actionable/stalled, end turn immediately with **0 tool calls** and **no chat progress recap**. Update `HOURLY_BRIEF.md` ONLY on new commits, milestones, or new decisions.

## Handover Snapshot from Retired Subagents (Archived — Do Not Resume)
Prior sessions (`4024544e...`, `08b4a4d5...`, `df75e0c2...`, and earlier per-task `DeepCoder`/`DeepInvestigator` runs through Audit P1 Commit A) completed and landed:
1. **Landed & Verified Work (`main..HEAD`, 15 Commits)**:
   - `4795bd74` (PR-0), `321a37e1` (PR-1), `13b454fe` (PR-2), `140e0a93` + `aa780e94` (PR-4), `6e67bffa` (React 19 100k Playwright E2E), `0e074734` (PR-6 + Audit #3), `f29ad9c9` (PR-2b, last commit pushed to `github` before local keyring token expiry).
   - `566e84e9` (Commit 9c tuple refactor), `6312df26` (on-demand split table), `3ac5d061` (Windows `.d.ts` rewrite fix), `a858d773` + `74c77b1d` + `06af6c48` (**Batch 1 `@tanstack/table-core/spreadsheet`**: `29.85 -> 26.07 kB`, `-3.78 kB`, built-package Node ESM smoke test ALL PASS; **Batch 2 strictly held** pending user decision).
   - **Commit 15 (Audit P1 Commit A)**: P1-1.1 (`stockRowGetValues` + `plainAccessorKeys`), P1-4.1 (`kind: 3` O(1) `count`/`first`/`last`), P1-4.2 (`kind: 4` lazy hierarchical `unique`), `26.18 kB / 30 kB`, 69/69 Vitest (`1,486 passed | 10 expected fail`), `APPROVE`.
2. **Active Upcoming Track for Persistent `table-core-coder` & `table-core-reviewer`**:
   - **Audit P1 Commit B** (remaining 3 P1s + 4 P2s from `6e71c7a8`): P1-1.2 (`createFilteredRowModel` `getCausalKeys`), P1-1.3 (`grouped -> sorted` cloned group row aggregation consistency), P1-4.3 (`createSortedRowModel` lazy `rowsById` + preserve lazy `leafRows`), plus 4 P2s (`/* @__PURE__ */` on 4 `new WeakMap()`s, drop dead `GroupedRowRawInfo.isFlat`, single-col raw custom `sortFn` direct sort, reuse `row._valuesCacheVersion` in `columnGroupingFeature.ts:89`).
   - **PR-3 (`row-pinning` + `column-pinning` + `column-visibility`, blueprint from `67f5e588`)**: Flips **ALL 10 remaining `it.fails` -> 0** in `pipeline-oracle-fuzz.test.ts`, O(N+P) `row_pinning_unpaginated_keep_false` (`156.6 -> ~4.5–5.5 ms`), P0 partial `initialState.columnPinning` crash fix, group-column mixed start/end leaf priority, stack-safe `row_pin`, `getIsRowExpanded` in `memoDeps`, stale `defaultColumn` invalidation, unregistered `columnVisibilityFeature` guard.
   - **PR-4b Scope 1 (blueprint from `0f8f1b80`) + Same-Window Chromium 100k E2E**: Lazy `flatRows` on `flatFastPath` (`-0.8 MB`/sort) + bounded 256-cap `lowerCache` on low-cardinality sort columns (DO NOT use inline ASCII case-folding — `0f8f1b80` proved `+44–124%` V8 regression!).
   - **PR-7 (`row-selection` + `cell-selection`)** & **PR-8 (Boundaries)** & **PR-9 (TS Generics & `expectTypeOf`)**.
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

## Lessons Learned / Regression Guardrails (Do Not Repeat)
- **High-Cardinality Grouping Regression (`0e074734`, 2026-11-28)**:
  - **What introduced it**: Commit `0e074734` (`perf(table-core): accelerate multi-level grouping and aggregation and close surprise audit #3`) added per-group-row lazy `subRows`/`leafRows` and per-row `getGroupedValue` in `packages/table-core/src/features/column-grouping/createGroupedRowModel.ts`.
  - **Why it regressed when `G ≈ N` (50k rows → 50k unique groups: `1.67×–2.20×` slower than `main`)**: While `0e074734` gave `3×–6×` speedup on low-cardinality 3-level grouping (`400 groups / 100k rows`), when group count approaches row count it ran per synthetic group row: (1) `constructRow` creating data prop `subRows: []`, then `defineLazyProp` (`Object.defineProperty`) × 2 on `subRows` and `leafRows` (+ 3 closures), forcing V8 hidden-class transition from data prop to accessor/dictionary mode; (2) per-row `getGroupedValue` closure + `markGroupedGetValue` (`WeakSet.add`); (3) `Object.assign(row, { ... })` temporary object allocation.
  - **Rule for future optimizations**: Never attach `Object.defineProperty` lazy getters or per-instance method closures onto per-row objects whose count can scale with `O(N)`. Put shared methods and lazy property accessors on a shared per-model prototype (`Object.create(getRowPrototype(table))`) instead, and ALWAYS benchmark both low-cardinality (`G << N`) AND high-cardinality (`G ≈ N`, e.g., 50k unique groups) plus unpaginated `>4k` re-render and wide/high-card (`200-col`) regimes before landing any row-model optimization.
