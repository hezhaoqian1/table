# Hourly Brief — Real-Browser 100k React E2E Verified & PR-6 Resuming (`2026-11-27 22:14 +08:00`)

**Branch**: `ai-lab/table-core-perf` (synced to `github/ai-lab/table-core-perf` after every commit)  
**Ops Mode**: Strict single-heavy-task mutex (`vitest --maxWorkers=2`), zero lingering servers/browsers, `benchmarks/lab/react-e2e/.gitignore` excludes all `dist*/` build artifacts.

## 1. Landed & Pushing Now (`main..HEAD` — 6 Commits Total)
1. `4795bd74` — Lab 10k/100k microbenchmark harness, differential oracle fuzzer, locked baseline (`APPROVE`).
2. `321a37e1` — PR-1: `memo` / row cache / `rowsById` / grouped immutability hardening + 5 red-team fixes (`APPROVE`).
3. `13b454fe` — PR-2: 100k global filtering progressive text cache + incremental subset narrowing (`APPROVE`).
4. `140e0a93` — PR-4: 100k multi-column sorting Schwartzian cache + lockstep `compareAlphanumeric` + 5 Surprise Audit #2 fixes (`APPROVE`).
5. **Commit 5 (committing & pushing now)** — `fix(table-core): preserve main null ordering under compareBasic desc sorts` (`sortFnKind.ts:52`, restores 100% `EMP-54900` / `EMP-42629` parity with `main` on `salary desc`, 0 B delta, `APPROVE`).
6. **Commit 6 (committing & pushing now)** — `test(lab): add 100k virtualized React 19 Playwright E2E benchmark with 3-layer attribution` (`benchmarks/lab/react-e2e/`, `.gitignore`, `results-main.json`, `results-ai-lab.json`, `APPROVE`).

## 2. Verification & Bundle Size (100% Green)
- **Tests**: **67/67 Vitest files passed** — **1,434 passed | 10 expected fail (1,444 total)**; `eslint ./src` 0 errors/0 warnings; `tsc` + `declaration-emit` 0 errors; `publint --strict` PASS.
- **`size-limit` (brotli)**: Full **`28.02 kB / 30 kB`**, `constructTable` **`5.43 kB / 6 kB`**, `filterFn_includesString` **`238 B / 300 B`**, `sortFn_text` **`236 B / 300 B`**, `aggregationFn_sum` **`151 B / 300 B`**.

## 3. Real-Browser 100k Virtualized React 19 E2E Comparison (`main` `6d48b56f` vs `ai-lab`, Same Machine & Window)
*Production Vite 8 + React 19 + `@tanstack/react-virtual` (26 rendered `<tr>` DOM nodes out of 100,000), headless Chromium `1400×900`, `rAF -> MessageChannel` unclamped INP paint timing, 1 warmup + 3 measured runs, 100% bit-for-bit identical DOM counts & `firstRowId`.*

| Scenario / Interaction | `main` p50 Paint (p95) | `ai-lab` p50 Paint (p95) | Speedup (p50) | `ai-lab` Split: TableCore / React+Virt / Paint |
| --- | ---: | ---: | ---: | --- |
| Search Auto 10-char total (`"alice chen"`) | 2,731.1 ms *(3,382.3)* | **330.8 ms** *(351.0)* | **8.26×** | `248.3 / 36.4 / 44.8 ms` |
| Search Auto worst single key | 769.7 ms *(860.7)* | **108.4 ms** *(122.4)* | **7.10×** | `94.2 / 5.5 / 7.3 ms` |
| Search Explicit 10-char total | 1,276.7 ms *(1,808.7)* | **327.6 ms** *(392.7)* | **3.90×** | `226.3 / 35.2 / 60.5 ms` |
| Header Sort `name` cold asc | 684.1 ms *(889.9)* | **186.1 ms** *(746.6)* | **3.68×** | `170.9 / 5.5 / 9.7 ms` |
| Header Sort `name` warm desc | 552.8 ms *(977.2)* | **148.7 ms** *(166.6)* | **3.72×** | `136.2 / 4.3 / 8.2 ms` |
| Header Sort 3-col Shift+Click total | 1,023.1 ms *(1,449.8)* | **277.5 ms** *(280.0)* | **3.69×** | `249.1 / 10.2 / 17.8 ms` |
| Header Sort `createdAt` datetime cold | 326.1 ms *(430.3)* | **64.5 ms** *(65.5)* | **5.06×** | `52.7 / 3.2 / 7.7 ms` |
| 3-Level Group Enable *(pre-PR-6!)* | 550.9 ms *(626.6)* | **633.9 ms** *(772.2)* | *PR-6 target!* | **`622.2` / 6.7 / 3.7 ms (98.2% TableCore!)** |
| Group Expand L0 / L1 / L2 / Collapse | 20.8 / 14.6 / 15.5 / 12.4 ms | **22.1 / 14.4 / 15.7 / 13.3 ms** | ~1× (60fps) | `14.4..0.1 / 2.2..3.9 / 3.4..11.8 ms` |

### Per-Keystroke p50 / p95 Input-to-Paint & 3-Layer Split — Default Auto (`"alice chen"`, 100k rows)
| Key | Prefix | Matches | `main` p50 (p95) ms | `ai-lab` p50 (p95) ms | Speedup | `ai-lab` TableCore / React+Virt / Paint |
| ---: | --- | ---: | ---: | ---: | ---: | --- |
| 1 | `a` | 100,000 | 710.6 *(860.7)* | **85.3** *(89.4)* | **8.3×** | `78.9 / 3.8 / 2.2 ms` |
| 2 | `al` | 50,058 | 287.5 *(323.4)* | **108.4** *(122.4)* | **2.7×** | `94.2 / 5.5 / 7.3 ms` |
| 3 | `ali` | 14,475 | 248.5 *(250.6)* | **59.2** *(65.4)* | **4.2×** | `46.8 / 4.6 / 7.7 ms` |
| 4 | `alic` | 4,971 | 224.3 *(234.3)* | **25.9** *(26.6)* | **8.7×** | `13.1 / 4.5 / 8.2 ms` |
| 5 | `alice` | 4,971 | 196.3 *(235.8)* | **7.8** *(7.8)* | **25.2×** | `3.3 / 2.4 / 1.7 ms` |
| 6 | `alice ` | 4,971 | 181.2 *(221.7)* | **7.6** *(10.0)* | **23.8×** | `3.1 / 2.2 / 1.9 ms` |
| 7 | `alice c` | 234 | 181.5 *(223.2)* | **19.5** *(21.8)* | **9.3×** | `6.6 / 4.4 / 8.1 ms` |
| 8 | `alice ch` | 234 | 177.9 *(218.3)* | **4.4** *(5.8)* | **40.4×** | `0.4 / 2.3 / 1.7 ms` |
| 9 | `alice che` | 234 | 166.1 *(769.7)* | **4.7** *(9.6)* | **35.3×** | `0.3 / 2.2 / 1.7 ms` |
| 10 | `alice chen` | 234 | 170.7 *(243.0)* | **5.2** *(13.1)* | **32.8×** | `0.3 / 3.1 / 1.9 ms` |

## 4. >50ms Bottleneck Attribution Verdict & Immediate Next Steps
- **React 19 + TanStack Virtual is NOT the bottleneck**: only `2.1–6.7 ms` across ALL 100k interactions (`BrowserPaint` `1.7–11.8 ms`).
- **Every >50ms stall is 80–98% inside `table-core`**:
  1. Keys #1–#3 (`78.9 / 94.2 / 46.8 ms` in `TableCore`) are cold population of remaining 6–7 columns + `100k`/`50k` filtered-row array construction (once narrowed at Key #4+, `TableCore` drops to `13.1 → 3.3 → 0.3 ms`!).
  2. **`group_3level_enable` (`633.9 ms`, `622.2 ms` = 98.2% in `TableCore`)** is now the #1 user-visible freeze!
- **Resuming Immediately**: Pop `wip-pr6-grouping-aggregation` → fix `leafRows` original-order bug, cut PR-6 brotli delta from `+840 B` to `<= +450 B`, replace hot-loop `hasOwnProperty.call` with pointer/null-proto fast reads to push `group_3level_aggregate` from `707 ms` toward `~200–350 ms`, re-run Playwright E2E on `group_3level_enable`, commit & push! Next: PR-3 (Row/Column Pinning — fixes all 10 remaining `it.fails`!) → PR-7 (Selection) → PR-8 (Boundaries).
