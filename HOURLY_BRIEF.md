# Hourly Brief — Hour 1 (`2026-11-27 12:22 → 13:40 +08:00`)

**Branch**: `ai-lab/table-core-perf` (from `main` @ `6d48b56f`, `@tanstack/table-core` v9.3.1)  
**Ops Mode**: Strict single-heavy-task mutex (`vitest --maxWorkers=2`, targeted `--maxWorkers=1`) active since 13:06 due to host 93% RAM / 100% CPU cap.

## 1. Commits & Working Tree (`main..HEAD`)
- **Merged commits (Hour 1)**: `0` (strictly held until untouched 10k/100k `baseline.json` locks & PR-0 passes `reviewer-agent` `APPROVE`).
- **Staged/untracked lab artifacts ready for PR-0 commit**:
  - `benchmarks/lab/run-bench.mjs` (56.3 KB, 10k/100k deterministic production-bundle microbenchmarks)
  - `packages/table-core/tests/lab/pipeline-oracle-fuzz.test.ts` (65.4 KB, seeded differential oracle fuzzer + 6 baseline bug probes)
  - Root tracking docs: `DECISIONS.md`, `MEMORY.md`, `ROADMAP.md`, `HOURLY_BRIEF.md` (`BASELINE.md` locks immediately when `run-bench.mjs` completes)
  - **`packages/table-core/src/` diff**: `0 files changed` (untouched baseline preserved).

## 2. Verification & Untouched Baseline Metrics
| Gate | Status | Untouched Baseline Result |
| --- | --- | --- |
| Native Vitest (`packages/table-core`) | PASS | **64 files, 1,336 tests passed** (0 failed, 0 skipped) |
| TypeScript (`tsc` + `tsconfig.declaration-emit.json`) | PASS | 0 errors |
| ESLint (`eslint ./src`, incl. `no-restricted-paths`) | PASS | 0 errors, 0 warnings |
| Build (`tsdown` + `rewrite-table-core-dts.mjs`) + `publint --strict` | PASS | 210 files, 0 errors/warnings |
| Bundle `size-limit` (brotli) | PASS | Full `24.47 kB / 30 kB`, Core `5.24 kB / 6 kB`, `filterFn_includesString` `177 B / 300 B`, `sortFn_text` `197 B / 300 B`, `aggregationFn_sum` `151 B / 300 B` |
| Lab Fuzzer (`tests/lab/pipeline-oracle-fuzz.test.ts`) | RUNNING | Single-worker verification executing now (`table-bench-fuzz-agent`) |
| 10k / 100k Microbenchmark (`benchmarks/lab/baseline.json`) | NEXT | Queued immediately after fuzzer single-worker check (exclusive heavy slot) |

## 3. Real Bugs & Bottlenecks Discovered (Audit + Differential Oracle Fuzzer)
`reviewer-agent` deep audit + `pipeline-oracle-fuzz.test.ts` surfaced **7 P0, 12 P1, 9 P2** real defects on untouched `main`:
1. **Stale Row Value Caches Across Column Updates (P0)**: `row._valuesCache`, `_uniqueValuesCache`, and `_groupingValuesCache` outlive column generations (`createCoreRowModel` memoizes on `data` only) and return stale values forever when `options.columns` updates.
2. **`rowsById` / `flatRows` Desync on Cloned Tree Parents (P0)**: `createSortedRowModel` clones parents when `subRows` reorder but returns unmodified `preSortedRowModel.rowsById` (stale unsorted `subRows`); `rowSelection`'s `selectRowsRecursively` pushes uncloned parents to `flatRows`/`rowsById`.
3. **2M-Cell Allocation Storm in `globalFilteringFeature` (P0)**: default `getColumnCanGlobalFilter` calls `row.getAllCellsByColumnId()[col.id]` inside `flatRows.find()` before checking `column.accessorFn` — >250 MB heap spike on 100k rows with a display/all-null column.
4. **Missing `memoDeps` & `memo()` Primitive Bugs (P0/P1)**: `memo()` thrashes on `NaN`, skips initial `memoDeps: () => []`, and poisons cache on thrown errors; `callMemoOrStaticFn` double-calls on nullish returns; `createFilteredRowModel` (`filterFromLeafRows`/`columns`), `createSortedRowModel` (`columns`), `rowPinning` (`keepPinnedRows`/`expanded`), and `createFaceted*` (`columns`) omit critical deps.
5. **Tree/Grouping/Pinning/Selection Crashes & O(N²) Traps (P0/P1)**: `columnPinningFeature.getInitialState` spread order leaves `end: undefined` crash; `grouping: ['nonexistent']` leaves stale `parentId`; `groupedRow.getValue('missing')` throws; `cellSelection.stepCoordinate` fails on Page 2+ merged cells; `createSortedRowModel` runs O(N log N) double `getValue` + `resolveDataValue`; `rowPinning` O(N×P) `visibleRows.find` & `orderByColumnPinning` O(N×C×P).

## 4. Red-Team Rejections Caught Before Landing
- **PR-0 (`REQUEST_CHANGES` -> fixed now)**: `reviewer-agent` caught that initial `run-bench.mjs` masked PR-2's 2M-cell global-filter storm (columns explicitly set `enableGlobalFilter`), masked PR-6's O(N×P) row pinning (paginated to 50 rows), had cross-iteration selectivity drift, and let baseline-failing probes break CI instead of using `it.fails(...)`. All 4 fixes applied by `table-bench-fuzz-agent`.
- **PR-1 / PR-4 / PR-6 / PR-7 pre-review**: Prevented 8 subtle contract regressions (`memo` re-entrancy order, `sortUndefined` raw sentinel before `resolveDataValue`, `autoReset.test.ts:208` inline-`columns` guard, `serializeRebuild.test.ts:155` mutable `columnFiltersMeta`, `rowSelectionFeature.test.ts:462` & `741` pinned contracts, `aggregationFns.test.ts:72` `mean('') === 0`).

## 5. Hour-2 Execution Forks (Locked Per 13:40 Human Directive)
- **Fork A (SELECTED — Primary Hour-2 Track)**: Immediately after PR-0 locks `BASELINE.md`, land **PR-1** (memo/cache consistency + `rowsById` + grouping guards) → **PR-4** (100k Schwartzian multi-col sorting + single-pass `compareAlphanumeric`) → **PR-2 & PR-5 & PR-6** (2M-cell global filter + filter/facet/grouping/aggregation hot-path allocation reduction).
- **Fork B (SELECTED — Secondary Hour-2 Track)**: Follow immediately with **PR-7 & PR-8** (deep irregular `subRows` tree + cross-page multi-selection/range/cell-selection Page 2+ + filter/faceting `NaN`/`null`/`Symbol`/pagination bounds).
- **Fork C (Deferred to Hour 3)**: `DeepKeys<T>` built-in exclusions, `@ts-ignore` internal slot cleanup, `featureStubs.ts` consolidation, and expanded `expectTypeOf` regression suite (PR-9).
