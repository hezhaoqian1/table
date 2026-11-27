# Hourly Brief — Checkpoint (`2026-11-27 16:05 +08:00`)

**Branch**: `ai-lab/table-core-perf` (from `main` @ `6d48b56f`, `@tanstack/table-core` v9.3.1)  
**Note**: 13:57–15:58 paused by 2h API HTTP 429 quota limit; resumed 15:58 with full velocity under strict single-heavy-task mutex (`vitest --maxWorkers=2`, targeted `--maxWorkers=1`).

## 1. Commits & Working Tree (`main..HEAD`)
- **Merged Commit #1**: `4795bd74` — `test(lab): add 10k/100k benchmark harness, differential oracle fuzzer, and locked baseline` (`8 files, +4,734 lines`, `reviewer-agent` `APPROVE`).
- **PR-1 Working Tree (in surprise red-team review before commit)**: `12 files changed, +223 / -84` across `utils.ts`, `core/rows/*`, `createSortedRowModel.ts`, `column-grouping/*`, `createFilteredRowModel.ts`, `createFacetedUniqueValues.ts`, `createFacetedMinMaxValues.ts`.

## 2. Verification & 100k-Row Microbenchmark Baseline (`baseline.json`, Node v24.19, `NODE_ENV=production`)
- **Tests**: Native **64 files / 1,336 tests passed** + Lab Fuzzer **44 tests** (`22 baseline-passing + 9 newly fixed by PR-1` flipping `it.fails → it()` + `13 remaining baseline-bug repros for PR-5/6/7`).
- **Static & Bundle Gates (on PR-1)**: `eslint` 0 errors, `tsc` + `declaration-emit` 0 errors, `tsdown` + `publint --strict` PASS; `size-limit` full `24.76 kB / 30 kB` (+0.29 kB), `constructTable` `5.28 kB / 6 kB` (+40 B), `filterFn_includesString` `177 B`, `sortFn_text` `197 B`, `aggregationFn_sum` `151 B`.

| 100k-Row Benchmark (Untouched Baseline — PR-4/2/5/6 Next) | Median (ms) | Heap Delta (MB) | Target PR |
| --- | ---: | ---: | --- |
| `filter_global_default_auto` (2M-cell storm) | **1,888.2** | **373.8** | PR-2 |
| `group_3level_aggregate` (3-level + 8 aggs) | **1,616.2** | 72.6 | PR-6 |
| `sort_multi_alphanumeric_cold` / `warm_toggle` | **1,366.0 / 1,142.4** | 44.1 / 23.8 | PR-4 |
| `sort_text_and_datetime` | **889.9** | 54.0 | PR-4 |
| `filter_multi_column` / `tree_subrows_filter_from_leafs` | **442.3 / 394.0** | 63.4 / 74.6 | PR-5 |
| `facet_self_filter_edit` / `facet_unique_and_minmax` | **170.2 / 114.0** | 43.8 / 20.6 | PR-5 |
| `row_pinning_unpaginated_keep_false` / `tree_selection_subrows` | **156.6 / 173.3** | 2.6 / 36.6 | PR-6 / PR-7 |

## 3. Bugs Caught by Oracle Fuzzer & Status
- **Fixed in PR-1 (verified by 9 `it.fails` flipping to pass)**: (1) `createSortedRowModel` cloned parent missing from `rowsById`; (2) `row._valuesCache`/`_uniqueValuesCache`/`_groupingValuesCache` permanent stale reads on `options.columns` update; (3) `createFilteredRowModel` missing `filterFromLeafRows`/`columns`/`globalFilterFn` deps; (4) `createFaceted*` missing `columns` dep; (5) `grouping: ['nonexistent']` stale `parentId`; plus `memo()` `NaN`/0-dep/throw-safety & `callMemoOrStaticFn` nullish fallthrough.
- **Remaining Confirmed Baseline Bugs (queued in PR-5/6/7/8)**: `rowPinning` missing `keepPinnedRows` & `expanded` deps; `grouping` in-place `coreRow.parentId` crash under `keepPinnedRows: true` + filtering; `selectRowsRecursively` `flatRows`/`rowsById` desync; `columnPinning` partial `initialState` `end: undefined` crash; `cellSelection` Page 2+ merged-cell navigation; `createFacetedMinMaxValues` `Number(null) === 0`.

## 4. Red-Team Gate & Next-Hour Forks
- **Active Gate**: `reviewer-agent` is completing the strict surprise audit of PR-1 (forced ≥3 concrete `file:line` findings → add repro tests → fix → `APPROVE` → commit PR-1).
- **Fork A (SELECTED — Primary Next Hour)**: **Track A — 100k Multi-Col Sorting + Multi-Level Grouping/Aggregation Hot-Path Speedup**: PR-1 commit → **PR-4** (Schwartzian O(N) key pre-resolution + single-pass `compareAlphanumeric`) → **PR-2** (2M-cell global filter storm fix) → **PR-5** (filter/facet GC overhaul) → **PR-6** (3-level grouping/aggregation/row-pinning speedup) + full 100k before/after delta table.
- **Fork B (SELECTED — Secondary)**: **Track B — Deep Irregular `subRows` + Cross-Page Multi-Selection + Filter/Faceting Consistency Hardening**: PR-3 (`columnPinning`), PR-7 (`rowSelection` + `cellSelection`), PR-8 (`subRows`/`NaN`/`null`/`Symbol`/pagination bounds).
- **Fork C (Deferred)**: PR-9 TypeScript `DeepKeys` cleanup, `featureStubs` consolidation, expanded `expectTypeOf` suite.
