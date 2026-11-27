# Untouched Baseline — `@tanstack/table-core` v9.3.1

- **Git Base**: `main` @ `6d48b56f` (branch `ai-lab/table-core-perf`, zero changes to `packages/table-core/src/`)
- **Captured At**: `2026-11-27 13:47 +08:00`
- **Runtime**: Node `v24.19.0` (Windows x64), `NODE_ENV=production`, `--expose-gc`, deterministic PRNG seed `20260401`
- **Raw JSON**: [`benchmarks/lab/baseline.json`](file:///D:/oss-labs/tanstack-table/benchmarks/lab/baseline.json)

---

## 1. Native Verification Suite (100% Green)

| Check | Command | Result |
| --- | --- | --- |
| Native Unit / Integration / Perf Tests | `vitest run --exclude "tests/lab/**"` | **64 files passed (64), 1,336 tests passed (1,336)** (0 failed, 0 skipped) |
| TypeScript + Declaration Emit | `tsc && tsc -p tests/tsconfig.declaration-emit.json` | **PASS** (0 errors) |
| ESLint (incl. `no-restricted-paths`) | `eslint ./src` | **PASS** (0 errors, 0 warnings) |
| Package Build + Strict Publint | `tsdown && rewrite-table-core-dts.mjs && publint --strict` | **PASS** (210 files, 0 errors/warnings) |
| Lab Differential Fuzzer (`PR-0`) | `vitest run tests/lab/pipeline-oracle-fuzz.test.ts --maxWorkers=1` | **PASS** (22 passed + 22 expected `it.fails` baseline bug repros, 44 total) |

---

## 2. Bundle Size Baseline (`pnpm run size`, brotli)

| Target | Untouched Baseline | Limit | Headroom |
| --- | ---: | ---: | ---: |
| `@tanstack/table-core` (everything) | **24.47 kB** | 30 kB | 5.53 kB |
| `constructTable` (core features only) | **5.24 kB** | 6 kB | 0.76 kB |
| `filterFn_includesString` (tree-shaking) | **177 B** | 300 B | 123 B |
| `sortFn_text` (tree-shaking) | **197 B** | 300 B | 103 B |
| `aggregationFn_sum` (tree-shaking) | **151 B** | 300 B | 149 B |

---

## 3. Untouched Microbenchmark Baseline — 10,000 Rows (`warmup=1, iters=5`)

| Benchmark | Median (ms) | p95 (ms) | Min (ms) | Ops/s | Heap Delta (MB) | Checksum |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| `core_row_model` | 5.031 | 5.640 | 3.933 | 198.75 | 6.785 | `10000:10000:EMP-0:EMP-9999` |
| `sort_multi_alphanumeric_cold` | 58.106 | 59.584 | 54.378 | 17.21 | 9.766 | `10000:EMP-2635:EMP-8443:EMP-5351` |
| `sort_multi_alphanumeric_warm_toggle` | 34.890 | 38.873 | 31.245 | 28.66 | 6.958 | `10000:EMP-2635:EMP-5351` |
| `sort_text_and_datetime` | 42.172 | 45.838 | 35.076 | 23.71 | 10.976 | `10000:EMP-9858:EMP-9104` |
| `group_3level_aggregate` | 138.750 | 146.113 | 123.253 | 7.21 | 24.279 | `5:445:4505215314` |
| `filter_multi_column` | 38.246 | 38.821 | 37.261 | 26.15 | 10.414 | `2484:EMP-0` |
| `filter_multi_column_incremental` | 7.657 | 11.257 | 6.914 | 130.60 | 7.382 | `al:120:EMP-95` |
| `filter_global` | 17.484 | 18.696 | 13.465 | 57.20 | 14.919 | `eng:3787:EMP-0` |
| `filter_global_default_auto` | **194.865** | 213.517 | 172.501 | 5.13 | **40.843** | `auto-eng:3787:EMP-0` |
| `facet_unique_and_minmax` | 8.007 | 10.552 | 6.569 | 124.89 | 2.057 | `4023:8:4023:0-259975` |
| `facet_self_filter_edit` | 11.038 | 12.949 | 10.234 | 90.60 | 8.423 | `1010:8:497` |
| `row_pinning_unpaginated_keep_false` | 11.505 | 12.505 | 10.324 | 86.92 | 0.253 | `50:9900:50:EMP-0:EMP-5099` |
| `memo_noop_hit` | 1.227 | 1.810 | 1.206 | 814.73 | 0.506 | `hits:1000/1000` |
| `pinning_wide_50col` | 30.747 | 31.416 | 30.537 | 32.52 | 18.907 | `50000:T(10/490/10)` |
| `selection_wide_50col` | 21.135 | 22.175 | 20.586 | 47.31 | 4.806 | `10000:true:0` |
| `tree_subrows_filter_from_root` | 26.301 | 26.683 | 24.942 | 38.02 | 9.673 | `644:100:N-309` |
| `tree_subrows_filter_from_leafs` | 46.548 | 50.493 | 44.582 | 21.48 | 21.981 | `4773:100:N-283` |
| `tree_selection_subrows` | 22.393 | 25.633 | 18.263 | 44.66 | 3.474 | `true:3002:428:10000` |

---

## 4. Untouched Microbenchmark Baseline — 100,000 Rows (`warmup=1, iters=3` / `2` for peak-heap benches)

| Benchmark | Median (ms) | p95 (ms) | Min (ms) | Ops/s | Heap Delta (MB) | Checksum |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| `core_row_model` | 70.899 | 71.050 | 66.682 | 14.10 | 70.887 | `100000:100000:EMP-0:EMP-99999` |
| `sort_multi_alphanumeric_cold` | **1365.996** | 1504.392 | 1264.344 | 0.73 | 44.054 | `100000:EMP-54900:EMP-32683:EMP-43265` |
| `sort_multi_alphanumeric_warm_toggle` | **1142.435** | 1171.434 | 1126.475 | 0.88 | 23.843 | `100000:EMP-54900:EMP-43265` |
| `sort_text_and_datetime` | **889.876** | 973.050 | 824.013 | 1.12 | 54.042 | `100000:EMP-46182:EMP-66606` |
| `group_3level_aggregate` | **1616.227** | 1677.676 | 1554.778 | 0.62 | 72.555 | `5:445:44916422910` |
| `filter_multi_column` | **442.280** | 506.824 | 425.090 | 2.26 | 63.421 | `24995:EMP-0` |
| `filter_multi_column_incremental` | 117.032 | 117.855 | 111.696 | 8.54 | 42.134 | `al:1317:EMP-95` |
| `filter_global` | 176.410 | 180.134 | 167.181 | 5.67 | 55.666 | `eng:37605:EMP-0` |
| `filter_global_default_auto` | **1888.157** | 2081.783 | 1694.531 | 0.53 | **373.837** | `auto-eng:37605:EMP-0` |
| `facet_unique_and_minmax` | 113.973 | 121.064 | 108.789 | 8.77 | 20.564 | `40262:8:40262:0-259996` |
| `facet_self_filter_edit` | 170.236 | 175.994 | 158.724 | 5.87 | 43.849 | `10133:8:4989` |
| `row_pinning_unpaginated_keep_false` | **156.614** | 157.900 | 148.048 | 6.38 | 2.649 | `50:99900:50:EMP-0:EMP-50999` |
| `memo_noop_hit` | 2.239 | 2.396 | 1.983 | 446.61 | 0.581 | `hits:1000/1000` |
| `pinning_wide_50col` | 31.209 | 33.475 | 30.465 | 32.04 | 18.542 | `50000:T(10/490/10)` |
| `selection_wide_50col` | **259.583** | 269.926 | 257.293 | 3.85 | 61.038 | `100000:true:0` |
| `tree_subrows_filter_from_root` | 208.688 | 210.745 | 200.984 | 4.79 | 50.196 | `5606:100:N-5170` |
| `tree_subrows_filter_from_leafs` | **394.021** | 403.162 | 384.880 | 2.54 | 74.571 | `48068:100:N-4124` |
| `tree_selection_subrows` | 173.252 | 174.807 | 165.550 | 5.77 | 36.595 | `true:30395:4053:100000` |

---

## 5. Confirmed Untouched-Baseline Bugs (Minimal Deterministic `it.fails` Reproducers in `pipeline-oracle-fuzz.test.ts`)

1. **Bug #1 (`createSortedRowModel.ts:174-193`)**: `rowsById` returns stale uncloned parent with unsorted `subRows` when children reorder (`PR-1`).
2. **Bug #2 (`coreRowsFeature.utils.ts:63-118`)**: `row._valuesCache` / `_uniqueValuesCache` serve stale values forever when `options.columns` changes with stable `data` (`PR-1`).
3. **Bug #3 (`createFilteredRowModel.ts:42-46`)**: `memoDeps` omits `filterFromLeafRows`, `maxLeafRowFilterDepth`, `columns`, `globalFilterFn` (`PR-1`).
4. **Bug #4 (`createFacetedUniqueValues.ts:30-50`, `createFacetedMinMaxValues.ts:30-50`)**: `memoDeps` omits `columns` (`PR-1`/`PR-5`).
5. **Bug #5 (`rowPinningFeature.ts:74-87`)**: `table_getTopRows`/`table_getBottomRows` omit `keepPinnedRows` in `memoDeps` (`PR-6`).
6. **Bug #6 (`createGroupedRowModel.ts:80-119`)**: `grouping: ['nonexistent_col']` skips `resetRowRelationships` and leaves stale `parentId` (`PR-1`).
7. **Bug #7 (`createGroupedRowModel.ts:140` + `rowPinningFeature.utils.ts:126-129`, CRASH)**: In-place `coreRow.parentId` mutation by grouping causes uncaught `Error` in `getTopRows()`/`getBottomRows()` when a pinned row's group is filtered out under `keepPinnedRows: true` (`PR-6`).
8. **Bug #8 (`rowPinningFeature.ts:74-87`)**: `table_getTopRows`/`table_getBottomRows` omit `expanded` in `memoDeps` under `keepPinnedRows: true` (`PR-6`).
