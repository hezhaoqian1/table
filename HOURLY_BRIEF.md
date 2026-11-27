# Hourly Brief — PR-4 & Surprise Audit #2 Closed (`2026-11-27 21:06 +08:00`)

**Branch**: `ai-lab/table-core-perf` (from `main` @ `6d48b56f`, `@tanstack/table-core` v9.3.1)  
**Ops Mode**: Strict single-heavy-task mutex (`vitest --maxWorkers=2`, targeted `--maxWorkers=1`).  
**Note**: Quota pause (`18:10–20:58 +08:00`) recovered cleanly with zero lost work; all 3 persistent subagents reused on original `conversationId`s.

## 1. Merged Commits (`main..HEAD` — 4 Commits Landed)
1. **`4795bd74`** — `test(lab): add 10k/100k benchmark harness, differential oracle fuzzer, and locked baseline` (`8 files, +4,734`, `APPROVE`).
2. **`321a37e1`** — `fix(table-core): harden memo, row cache invalidation, rowsById sync, and grouped row immutability` (`21 files, +1,421/-225`, `APPROVE`, 5 surprise red-team fixes).
3. **`13b454fe`** — `perf(table-core): accelerate global filtering with progressive text cache and incremental narrowing` (`11 files, +2,849/-152`, `APPROVE`).
4. **PR-4 (committing now)** — `perf(table-core): accelerate multi-column sorting with Schwartzian key cache and strict-weak-ordering comparators` (`APPROVE`, 5/5 Surprise Audit #2 red-team defects fixed + verified).

## 2. Verification & Bundle Size (100% Green)
- **Tests**: **67/67 files passed** — **1,434 passed | 10 expected fail (1,444 total)** (`pipeline-oracle-fuzz` 56, `global-filtering-equivalence` 20, `sorting-equivalence` 32, plus all 64 native suites / 1,336 tests).
- **Static & Build**: `eslint ./src` **0 errors, 0 warnings**; `tsc` + `declaration-emit` **0 errors**; `tsdown` + `publint --strict` **PASS**.
- **Bundle `size-limit` (brotli)**: Full **`28.02 kB / 30 kB`** (`1.98 kB` headroom), `constructTable` **`5.43 kB / 6 kB`** (+0 B), `filterFn_includesString` **`238 B / 300 B`**, `sortFn_text` **`236 B / 300 B`**, `aggregationFn_sum` **`151 B / 300 B`**.

## 3. 100k-Row Production Benchmarks vs Locked Baseline (`NODE_ENV=production`, exact checksum parity)
| 100k Benchmark | Baseline Median | Current Median | Speedup | Heap Delta (Base → Now) |
| --- | ---: | ---: | ---: | ---: |
| `filter_global_default_auto` | 1,888.2 ms | **107.0 ms** | **17.64×** | 373.8 → **55.6 MB (-85.1%)** |
| `filter_global` | 176.4 ms | **56.2 ms** | **3.14×** | 55.7 → **5.9 MB (-89.4%)** |
| `filter_global_keystrokes` (5 keys) | 1,217.9 ms | **268.3 ms** | **4.54×** | 248.5 → **50.6 MB (-79.7%)** |
| `filter_global_typing_10char` (`"alice chen"`) | ~2,000+ ms est. | **280.5 ms** | **~7×** | 61.0 MB *(keys #8–10: 0.27/0.06/0.11 ms)* |
| `sort_multi_alphanumeric_cold` | 1,366.0 ms | **102.3 ms** | **13.36×** | 44.1 → **9.2 MB (-79.0%)** |
| `sort_multi_alphanumeric_warm_toggle` | 1,142.4 ms | **119.5 ms** | **9.56×** | 23.8 → **3.9 MB (-83.6%)** |
| `sort_text_and_datetime` | 889.9 ms | **93.0 ms** | **9.57×** | 54.0 → **9.1 MB (-83.2%)** |

## 4. Surprise Audit #2 Red-Team Catches Resolved (5/5 `APPROVE`d)
1. **Permanent `sortKeysCache` poisoning on secondary-to-primary promotion throw** (`createSortedRowModel.ts:375-396`) — latched `validCached.hasUndefined = true` immediately & restored on retry.
2. **`compareBasic` strict-weak-ordering violation on `NaN`/`null`/`undefined` & `Symbol` crash** (`sortFnKind.ts:11-103`, `sortFns.ts:124-179`) — split fast `'text'` kind (`sortFn_text` 236 B) and hardened `compareBasic` with total SWO + `Symbol` guard.
3. **Cross-cutting PR-2 + PR-4 `_valuesCacheVersion === undefined` divergence** (`internalCache.ts:63-98`, `createFilteredRowModel.ts:99`, `globalFilteringFeature.ts:74-79`, `createSortedRowModel.ts:376,494`) — unified `isRowValuesCacheValid` / `readRowPlainOrCachedValue`.
4. **3.4M wasted `rows[i]` lookups + 12 `as any` casts + 256-line switch triplication** (`createSortedRowModel.ts:58-93,439-608`) — direct 2-arg `'alphanumeric'` call (pushed 100k cold sort from `219.6 ms` down to **`102.3 ms`**!) & 0 `as any`.
5. **`sortFn_datetime` `Symbol` `TypeError`** (`sortFnKind.ts:105-118`) — guarded `Symbol` while preserving pinned `new Date(NaN)` vs `1000 === 0`.

## 5. Next-Stage Execution (Launching Immediately, `1.98 kB` Full-Bundle Headroom)
- **PR-6 (NOW)**: 100k 3-Level Grouping & Aggregation (**Design 2** — target `group_3level_aggregate` `1,635 ms / 117 MB` → **~160–240 ms / ~20 MB**, `aggregationFn_sum` stays `151 B / 300 B`, public `mean.merge === undefined` preserved).
- **PR-3 (NEXT)**: Row Pinning + Column Pinning (`~+120–220 B` brotli pre-audited: fixes 2 remaining `rowPinning` `it.fails` + P0 `columnPinning` crash + cuts `row_pinning_unpaginated_keep_false` `155.2 ms → ~1.5 ms`).
- **PR-7 / PR-8 / PR-9**: `row-selection`/`cell-selection` tree & Page 2+ bugs (flips remaining `it.fails`), `row-expanding`/`row-pagination`/`column-resizing` boundaries, and TS generics.
