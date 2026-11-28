# Milestone Brief — Commit 8 (PR-2b Global Search First-Filter Optimization) Landed (`2026-11-28 20:02 +08:00`)

**Branch**: `ai-lab/table-core-perf` (synced to `github/ai-lab/table-core-perf` after every commit; zero force push, never push upstream)  
**Workflow**: 15-min quiet heartbeat, fresh per-task `DeepCoder`/`DeepInvestigator` (`inherit`), strict single-heavy-task mutex (`vitest --maxWorkers=2`), `benchmarks/lab/react-e2e/.gitignore` excludes all `dist*/` build artifacts.

## 1. Landed Commits (`main..HEAD` — 8 Commits Total)
1. `4795bd74` — PR-0: Lab 10k/100k microbenchmark harness, differential oracle fuzzer, locked baseline (`APPROVE`).
2. `321a37e1` — PR-1: `memo` / row cache invalidation / `rowsById` sync / grouped immutability hardening (`APPROVE`).
3. `13b454fe` — PR-2: 100k global filtering progressive text cache + incremental subset narrowing (`APPROVE`).
4. `140e0a93` — PR-4: 100k multi-column sorting Schwartzian cache + lockstep `compareAlphanumeric` + Surprise Audit #2 fixes (`APPROVE`).
5. `aa780e94` — `fix(table-core)`: preserve `main` null ordering under `compareBasic` desc sorts (`APPROVE`).
6. `6e67bffa` — `test(lab)`: 100k virtualized React 19 + TanStack Virtual Playwright E2E harness with 3-layer attribution (`APPROVE`).
7. `0e074734` — PR-6 + Surprise Audit #3: Single-pass N-level Trie grouping + lazy leaf cloning + lazy `flatRows`/`rowsById` + monomorphic `evalSubtree` + all 6 Surprise Audit #3 fixes (`APPROVE`).
8. **Commit 8 (PR-2b — landing & pushing now)** — `perf(table-core): optimize first-keystroke global search with lazy rowsById and bounded lowercase cache` (`APPROVE`):
   - Full flat match (`allMatched`) reuses `rowModel.rowsById` directly and skips 100k `matchedIndices.push`;
   - Partial/empty flat matches define self-replacing enumerable lazy `rowsById` via `defineLazyProp` backed by prototype-safe `makeObjectMap()`;
   - Bounded per-column `lowerCaches` (`Map<string, string>`, hard cap `256` entries, `null` saturation on 257th distinct value) stored inside WeakMap-backed `GlobalSearchCache` (auto-invalidates on `data`/`columns`/`defaultColumn` changes; zero allocation for `includesStringSensitive`);
   - Compacted `GlobalNarrowingState` referencing `cache: GlobalSearchCache` directly (guarantees `caseSensitive`, `rowModel`, `flatRowsLength`, `columnsVersion`, `globalColumns` invariants);
   - Added Section 9 of [global-filtering-equivalence.test.ts](file:///D:/oss-labs/tanstack-table/packages/table-core/tests/lab/global-filtering-equivalence.test.ts) (+4 comprehensive tests -> 25/25: `256` cap + saturation + `data`/`columns`/`defaultColumn` invalidation, lazy `rowsById` + prototype keys, 71-query Unicode parity across Chinese/accented Latin/Turkish `İ/ı/I/i`/emoji, mixed non-string + combined `columnFilters` + `allMatched`).

## 2. Verification & Bundle Size (100% Green — Hard 30 kB Cap Respected)
- **Tests**: **68/68 Vitest files passed** — **1,470 passed | 10 expected fail (1,480 total)** (incl. `global-filtering-equivalence` **25/25**, `grouping-aggregation-equivalence` 29/29, `sorting-equivalence` 33/33, `pipeline-oracle-fuzz` 57/57); `eslint ./src` 0 errors/0 warnings; `tsc` + `declaration-emit` 0 errors; `publint --strict` PASS.
- **`size-limit` (brotli-11)**: Full **`29.95 kB / 30 kB`** (`+70 B` vs `0e074734`, `50 B` remaining -> Commit 9 Brotli-11 headroom reduction immediately next!), `constructTable` **`5.43 kB / 6 kB`** (`+0 B`), `filterFn_includesString` **`238 B / 300 B`**, `sortFn_text` **`236 B / 300 B`**, `aggregationFn_sum` **`206 B / 300 B`**.

## 3. 100k Node Microbenchmarks (`main` Baseline vs Commit 7 vs Commit 8 PR-2b)
| Benchmark (100,000 rows) | Baseline (`main`) | Commit 7 (PR-6) | Commit 8 (PR-2b) | Speedup vs `main` | Heap Delta (PR-2b) |
| --- | ---: | ---: | ---: | ---: | ---: |
| `filter_global_default_auto` | 1,888.2 ms / 373.8 MB | 76.5 ms / 55.5 MB | **154.2 ms** *(busy)* / **44.2 MB** | **12.2–24.7×** | **-88.2% vs `main` (-11.4 MB vs PR-2)** |
| `filter_global` | — / 55.7 MB | 59.3 ms *(quiet)* | **33.7 ms** *(quiet)* / **2.95 MB** | **1.76× vs PR-2** | **-94.7% heap (`2.95 MB`)** |
| `filter_global_typing_10char` | — | 297.8 ms *(quiet)* | **197.8 ms** *(quiet)* / **68.1 MB** | **1.51× vs PR-2** *(Key #1 `92.1 -> 48.5 ms`)* | Bounded `256` cap |
| `group_3level_aggregate` | 707.1 ms / 72.6 MB | **276.6 ms** / 64.7 MB | **276.6 ms** / 64.7 MB | **2.56×** | -10.9% |
| `sort_multi_alphanumeric_cold` | 1,366.2 ms / 44.3 MB | **88.4 ms** / 9.2 MB | **88.4 ms** / 9.2 MB | **15.46×** | -79.2% |

## 4. Same-Window Real-Browser 100k Chromium E2E Comparisons
*Production Vite 8 + React 19 + `@tanstack/react-virtual` (26 DOM `<tr>`s / 100k), headless Chromium `1400×900`, `rAF -> MessageChannel`, 1 warmup + 3 measured runs, back-to-back against cached `main` (`6d48b56f`) in the exact same time window, 100% bit-for-bit identical DOM counts & `firstRowId`.*

### A. Commit 8 (PR-2b) Same-Window E2E (`~1.35×` busy host window)
| Scenario / Interaction | `main` p50 Paint (p95) | Commit 8 PR-2b p50 Paint (p95) | Speedup vs `main` | Commit 8 Split: TableCore / React+Virt / Paint |
| --- | ---: | ---: | ---: | --- |
| **Search Auto 10-char total (`"alice chen"`)** | 2,689.9 ms *(3,285.1)* | **375.7 ms** *(436.1)* | **7.16×** | `260.1 / 52.6 / 62.0 ms` |
| — **Key #1 (`"a"`, 100k matches)** | 618.3 ms *(966.0)* | **84.4 ms** *(91.6)* | **7.33×** | `77.1 / 5.0 / 2.5 ms` |
| — **Key #2 (`"al"`, 50,058 matches)** | 315.5 ms *(345.1)* | **127.5 ms** *(144.5)* | **2.47×** | `101.7 / 9.3 / 9.0 ms` |
| **Search Explicit 10-char total (`"alice chen"`)** | 1,729.0 ms *(1,881.3)* | **391.0 ms** *(410.0)* | **4.42×** | `283.7 / 47.8 / 63.0 ms` |
| — **Key #1 Explicit (`"a"`, 100k matches)** | 165.0 ms *(172.3)* | **76.0 ms** *(81.6)* | **2.17×** | `68.2 / 4.4 / 2.6 ms` |
| — **Key #2 Explicit (`"al"`, 50,058 matches)** | 266.3 ms *(266.3)* | **129.2 ms** *(135.2)* | **2.06×** | `111.0 / 7.5 / 10.1 ms` |
| **Header Sort `name` cold asc (p50 / p95)** | 789.1 ms | **262.9 ms** *(776.5 p95 GC spike)* | **3.00×** *(p50)* | *PR-4b inline ASCII fold targets p95 GC spike next!* |

### B. Commit 7 (PR-6) Same-Window E2E — 3-Level Grouping vs `main` (`551.0 ms` Earlier Baseline & `360.7 ms` Same-Window)
| Scenario / Interaction | Earlier `main` Baseline | Same-Window `main` p50 (p95) | Commit 7 PR-6 p50 Paint (p95) | Speedup vs Same-Window `main` (vs `551 ms`) | Split: TableCore / React+Virt / Paint |
| --- | ---: | ---: | ---: | ---: | --- |
| **3-Level Group Enable (`group_3level_enable`)** | 551.0 ms | 360.7 ms *(436.3)* | **117.2 ms** *(123.9)* | **3.08×** (**4.70×** vs `551 ms`) | `110.8` (`17.6 rm + 93.6 agg`) `/ 4.1 / 2.6 ms` |
| Group Expand L0 / L1 / L2 / Collapse | — | 14.2 / 15.2 / 16.3 / 13.9 ms | **14.5 / 14.4 / 15.8 / 14.5 ms** | ~1× (60fps) | `4.9..0.0 / 2.0..4.9 / 7.0..12.8 ms` |

## 5. Immediate Next Track (Parallel Subagents Dispatched)
1. **Commit 9 — Verified Brotli-11 True Entropy Reduction (`-796 B` measured -> `~29.16 kB / 30 kB`, `constructTable -146 B`)**: Zero public API changes, zero perf regression (`assignInternalTableAPIs`/`assignInternalProtoAPIs` dev-gating, internal tuple structs in sort/filter/agg/selection/spanning/resizing, collapse `column_toggleSorting` dead enum, drop dead `GroupedRowRawInfo.isFlat` across all 5 files).
2. **PR-4b (Cold Sort `name` p95 GC-Free Inline ASCII Folding)**: Design audit running (`DeepInvestigator`), ready for immediate `DeepCoder` once Commit 9 lands — eliminates 100k `.toLowerCase()` allocations with strict `>= 128` Unicode fallback + full Unicode parity tests + same-window Chromium E2E.
3. **PR-3 (Row/Column Pinning + Flip All 10 Remaining `it.fails` -> `0`)**: Design audit running (`DeepInvestigator`), ready for immediate `DeepCoder` right after PR-4b.
