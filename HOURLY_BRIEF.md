# Hourly Brief — PR-2 Landed & Next-Stage Launch (`2026-11-27 17:32 +08:00`)

**Branch**: `ai-lab/table-core-perf` (from `main` @ `6d48b56f`, `@tanstack/table-core` v9.3.1)  
**Ops Mode**: Strict single-heavy-task mutex (`vitest --maxWorkers=2`, targeted `--maxWorkers=1`).

## 1. Merged Commits (`main..HEAD` — 3 Commits Landed)
1. **`4795bd74`** — `test(lab): add 10k/100k benchmark harness, differential oracle fuzzer, and locked baseline` (`8 files, +4,734`, `APPROVE`).
2. **`321a37e1`** — `fix(table-core): harden memo, row cache invalidation, rowsById sync, and grouped row immutability` (`21 files, +1,421/-225`, `APPROVE`, 5 surprise red-team fixes).
3. **PR-2 (committing now)** — `perf(table-core): accelerate global filtering with progressive text cache and incremental narrowing` (`APPROVE`, **67/67 Vitest files / 1,422 passed / 10 expected `it.fails`**, 0 ESLint warnings, 0 TS errors, `publint --strict` PASS).

## 2. Verification & Bundle Size (100% Green)
- **Tests**: 64 native files (**1,336 passed**) + 3 lab suites (`pipeline-oracle-fuzz` 56, `global-filtering-equivalence` 19, `sorting-equivalence` 21) = **1,422 passed, 10 expected fail (1,432 total)**.
- **Bundle `size-limit` (brotli)**: Full **`26.47 kB / 30 kB`** (3.53 kB headroom), Core `constructTable` **`5.43 kB / 6 kB`** (+0 B in PR-2), `filterFn_includesString` **`238 B / 300 B`**, `sortFn_text` **`197 B / 300 B`**, `aggregationFn_sum` **`151 B / 300 B`**.

## 3. 100k-Row Global Filtering Real Benchmark Impact (`NODE_ENV=production`, Node v24.19)
| 100k Benchmark | Untouched Baseline | PR-2 Pass 1 (Cache) | PR-2 Final (+ Narrowing) | Speedup vs Baseline | Heap Delta (Baseline → PR-2) |
| --- | ---: | ---: | ---: | ---: | ---: |
| `filter_global_default_auto` | **1,888.2 ms** | 90.0 ms | **140.2 ms** *(90–140ms)* | **13.5× – 21.0×** | **373.8 → 54.4–55.5 MB (-85%)** |
| `filter_global` | **176.4 ms** | 38.3 ms | **63.7 ms** *(38–64ms)* | **2.8× – 4.6×** | **55.7 → 4.6–5.9 MB (-89–92%)** |
| `filter_global_keystrokes` (5 keys) | **1,217.9 ms** | 303.4 ms | **382.5 ms** *(303–382ms)* | **3.2× – 4.0×** | **248.5 → 28.3–50.5 MB (-80–89%)** |
| `filter_global_typing_10char` (10 keys) | *(~2,000+ ms est.)* | 619.8 ms | **361.8 ms** | **1.71× vs Pass 1 (~5.5× vs `main`)** | 57.4 → 61.1 MB |

### Simulated 10-Char Typing Per-Keystroke Latency (`"alice chen"`, 100k rows)
| Keystroke | `#1 'a'` | `#2 'al'` | `#3 'ali'` | `#4 'alic'` | `#5 'alice'` | `#6 'alice '` | `#7 'alice c'` | `#8 'alice ch'` | `#9 'alice che'` | `#10 'alice chen'` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Matches | 100,000 | 50,058 | 14,475 | 4,971 | 4,971 | 4,971 | 234 | 234 | 234 | 234 |
| Pass 1 (ms) | 81.8 | 94.8 | 108.8 | 62.8 | 44.5 | 46.0 | 50.1 | 48.4 | 48.5 | 49.2 |
| **Pass 2 (ms)** | 114.5 | 121.8 | 91.6 | **18.4** | **4.24** | **4.39** | **8.82** | **0.47** | **0.23** | **0.10** |

## 4. Red-Team Catches Resolved Before PR-2 Commit
- `reviewer-agent` caught & `table-core-agent` fixed: (1) `flags.filterKeys = undefined` exception recovery (replacing vacuous `everyKeyPresent([], next) === true`); (2) `activeRowHasFreshMeta` lazy fresh map preventing tree snapshot `columnFiltersMeta` aliasing; (3) global-only narrowing gate (`colFilterCount === 0`) & top-of-function `narrowingRef.current = undefined` clear across `'eng' -> '' -> 'engi'` preserving `getFacetedRowModel()` 100%.

## 5. Next-Stage Execution (R&D Brief Complete — Launching Immediately)
- **PR-4 — 100k Multi-Column Sorting (Design B — LAUNCHING NOW)**: Schwartzian PACKED_SMI `indices` + lazy tie-keys + `WeakMap<RowModel, Map<Column, CachedKeys>>` per-column key cache + lockstep `compareAlphanumeric` (target: `1,366ms / 1,142ms / 890ms` → **5–9× faster, -75–85% GC**, `sortFn_text <= 300 B`).
- **PR-6 — 100k 3-Level Grouping & Aggregation (Design 2 — NEXT)**: Plain-`accessorKey` fast reads + monomorphic leaf clone + Quickselect `median` + internal hierarchical merge for `mean`/`uniqueCount` (target: `1,616ms / 72.6MB` → **7–10× faster, -70% heap**).
- **PR-3 / PR-7 / PR-8**: Column/row pinning (`156.6 ms` unpaginated), deep `subRows`, cross-page selection, and remaining 10 `it.fails` baseline bugs.
