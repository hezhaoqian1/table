# Milestone Brief — PR-6 Multi-Level Grouping/Aggregation & Surprise Audit #3 Landed (`2026-11-28 18:45 +08:00`)

**Branch**: `ai-lab/table-core-perf` (synced to `github/ai-lab/table-core-perf` after every commit; zero force push, never push upstream)  
**Workflow**: 15-min quiet heartbeat, fresh per-task `DeepCoder`/`DeepInvestigator` (`inherit`), strict single-heavy-task mutex (`vitest --maxWorkers=2`), `benchmarks/lab/react-e2e/.gitignore` excludes all `dist*/` build artifacts.

## 1. Landed Commits (`main..HEAD` — 7 Commits Total)
1. `4795bd74` — PR-0: Lab 10k/100k microbenchmark harness, differential oracle fuzzer, locked baseline (`APPROVE`).
2. `321a37e1` — PR-1: `memo` / row cache invalidation / `rowsById` sync / grouped immutability hardening (`APPROVE`).
3. `13b454fe` — PR-2: 100k global filtering progressive text cache + incremental subset narrowing (`APPROVE`).
4. `140e0a93` — PR-4: 100k multi-column sorting Schwartzian cache + lockstep `compareAlphanumeric` + Surprise Audit #2 fixes (`APPROVE`).
5. `aa780e94` — `fix(table-core)`: preserve `main` null ordering under `compareBasic` desc sorts (`APPROVE`).
6. `6e67bffa` — `test(lab)`: 100k virtualized React 19 + TanStack Virtual Playwright E2E harness with 3-layer attribution (`APPROVE`).
7. **Commit 7 (PR-6 + Surprise Audit #3 — landing & pushing now)** — `perf(table-core): accelerate multi-level grouping and aggregation with trie, lazy cloning, and audit #3 fixes` (`APPROVE`):
   - Single-pass N-level Trie grouping + lazy leaf cloning + lazy `flatRows`/`rowsById` preserved across `createExpandedRowModel` and `createPaginatedRowModel`;
   - Per-model identity `WeakMap` for order-preserving `parent.leafRows` and `clonedResolver` (immune to colliding leaf/group IDs & sibling over-cloning, propagates across `grouped -> sorted` cloned group rows);
   - Compact single-column monomorphic `evalSubtree` + hierarchical partial merging (`mean`/`uniqueCount` via `aggPartialCache`) + O(N) DNF Quickselect `median` + inline numeric `reduceRange` + positional `createRevisionedRowModelMemo`;
   - All 6 Surprise Audit #3 fixes closed with deterministic reproducer tests: untracked `row_getGroupingValue` cache hit (`trackedOptionsReads === 0`), custom `.merge` cloned `context.rows` + lazy `first`/`last`, lazy `createPaginatedRowModel`, `protoGetValue` override check in `matchRowGlobalFast`, lazy `getAggregationRows()` eliminating `O(N × depth)` tree scans, and `Object.create(null)`/`Symbol.toPrimitive` crash guards in `compareDatetime` & `createFacetedMinMaxValues`.

## 2. Verification & Bundle Size (100% Green — Hard 30 kB Cap Respected)
- **Tests**: **68/68 Vitest files passed** — **1,466 passed | 10 expected fail (1,476 total)** (incl. `grouping-aggregation-equivalence` 29/29, `global-filtering-equivalence` 21/21, `sorting-equivalence` 33/33, `pipeline-oracle-fuzz` 57/57); `eslint ./src` 0 errors/0 warnings; `tsc` + `declaration-emit` 0 errors; `publint --strict` PASS.
- **`size-limit` (brotli)**: Full **`29.88 kB / 30 kB`**, `constructTable` **`5.43 kB / 6 kB`** (`+0 B`), `filterFn_includesString` **`238 B / 300 B`**, `sortFn_text` **`236 B / 300 B`**, `aggregationFn_sum` **`206 B / 300 B`**.

## 3. 100k Node Microbenchmarks (`main` Baseline vs Commit 7)
| Benchmark (100,000 rows) | Baseline (`main`) | Commit 7 (`ai-lab`) | Speedup | Heap Delta | Checksum |
| --- | ---: | ---: | ---: | ---: | --- |
| `group_3level_aggregate` | 707.1 ms / 72.6 MB | **276.6 ms** / 64.7 MB | **2.56×** | -10.9% | `5:445:44916422910` |
| `sort_multi_alphanumeric_cold` | 1,366.2 ms / 44.3 MB | **88.4 ms** / 9.2 MB | **15.46×** | -79.2% | `100000:EMP-54900:EMP-32683:EMP-43265` |
| `filter_global_default_auto` | 1,888.2 ms / 373.8 MB | **76.5 ms** / 55.5 MB | **24.67×** | -85.1% | `auto-eng:37605:EMP-0` |
| `facet_unique_and_minmax` | — | **55.1 ms** / 19.1 MB | — | — | `40262:8:40262:0-259996` |

## 4. Same-Window Real-Browser 100k Chromium E2E Comparison (`main` `6d48b56f` vs Commit 7 PR-6)
*Production Vite 8 + React 19 + `@tanstack/react-virtual` (26 DOM `<tr>`s / 100k), headless Chromium `1400×900`, `rAF -> MessageChannel`, 1 warmup + 3 measured runs, back-to-back in the exact same time window, 100% bit-for-bit identical DOM counts & `firstRowId`.*

| Scenario / Interaction | `main` p50 Paint (p95) | Pre-PR-6 `ai-lab` *(prev window)* | Commit 7 PR-6 p50 Paint (p95) | Speedup vs `main` (same window) | Commit 7 Split: TableCore / React+Virt / Paint |
| --- | ---: | ---: | ---: | ---: | --- |
| **3-Level Group Enable (`group_3level_enable`)** | 360.7 ms *(436.3)* | 633.9 ms *(-15% vs main!)* | **117.2 ms** *(123.9)* | **3.08×** | `110.8` (`17.6 rm + 93.6 agg`) `/ 4.1 / 2.6 ms` |
| Group Expand L0 / L1 / L2 / Collapse | 14.2 / 15.2 / 16.3 / 13.9 ms | 22.1 / 14.4 / 15.7 / 13.3 ms | **14.5 / 14.4 / 15.8 / 14.5 ms** | ~1× (60fps) | `4.9..0.0 / 2.0..4.9 / 7.0..12.8 ms` |
| **Search Auto 10-char total (`"alice chen"`)** | 2,021.8 ms *(2,236.9)* | 330.8 ms *(351.0)* | **266.9 ms** *(272.9)* | **7.58×** | `173.7 / 24.7 / 61.7 ms` |
| — **Key #1 (`"a"`, 100k matches)** | 400.5 ms *(642.7)* | 85.3 ms *(89.4)* | **54.1 ms** *(58.1)* | **7.40×** | `49.9 / 2.6 / 1.6 ms` *(PR-2b target `< 50 ms`!)* |
| — **Key #2 (`"al"`, 50,058 matches)** | 189.2 ms *(224.3)* | 108.4 ms *(122.4)* | **75.9 ms** *(77.4)* | **2.49×** | `66.4 / 4.6 / 4.5 ms` *(PR-2b target `< 50 ms`!)* |
| **Header Sort `name` cold asc (p50 / p95)** | 425.9 ms *(517.4)* | 186.1 ms *(746.6 GC spike)* | **119.9 ms** *(126.6)* | **3.55×** | `108.2 / 4.7 / 6.4 ms` *(PR-4b ASCII fold next!)* |
| Header Sort `name` warm desc | 382.2 ms *(437.2)* | 148.7 ms *(166.6)* | **101.5 ms** *(107.0)* | **3.77×** | `90.5 / 3.3 / 7.7 ms` |
| Header Sort 3-col Shift+Click total | 769.1 ms *(786.2)* | 277.5 ms *(280.0)* | **210.4 ms** *(214.3)* | **3.66×** | `188.2 / 8.8 / 13.4 ms` |
| Header Sort `createdAt` datetime cold | 226.4 ms *(274.0)* | 64.5 ms *(65.5)* | **50.2 ms** *(52.2)* | **4.51×** | `40.6 / 2.5 / 6.1 ms` |

## 5. Immediate Next Track
1. **Reclaim Real Brotli-11 Headroom** (currently `29.88 kB / 30 kB`, `120 B` left) — launch `DeepInvestigator` to find 400–800 B of true Brotli-11 entropy reductions without touching public APIs or losing speed.
2. **PR-2b (Global Search Keys #1 `'a'` & #2 `'al'` `< 50 ms`)** — reuse `rowsById` on full flat match, lazy `rowsById` on partial flat matches, bounded `lowerCache` (cap 256, auto-invalidated on `data`/`columns`/`defaultColumn`), mutation-invalidation & Unicode tests + 100k heap delta.
3. **PR-4b (Cold Sort `name` GC-Free Inline ASCII Folding)** — eliminate 100k `.toLowerCase()` string allocations via inline ASCII folding with strict `>= 128` fallback to `.toLowerCase()` (`中文`, accented Latin, Turkish `İ/ı/I/i`), full Unicode parity tests + 100k heap delta.
4. **PR-3 (Row/Column Pinning)** — fix `rowPinningFeature.ts:76-86` `memoDeps` (flips all 10 remaining `it.fails` -> `0`) & O(N+P) unpaginated pinning.
