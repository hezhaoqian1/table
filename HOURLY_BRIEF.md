# Milestone Brief — Batch 1 Split Verified & Audit P1 Commit A Landed (`2026-11-29 02:06 +08:00`)

**Branch**: `ai-lab/table-core-perf` (zero force push, never push upstream; local commits ahead of `github` pending本机 GitHub token refresh)
**Workflow**: 15-min quiet heartbeat (`task-2289`), persistent single-session subagents per role (`D:\oss-labs\SUBAGENT_POLICY.md`), strict single-heavy-task mutex (`vitest --maxWorkers=2`), `benchmarks/lab/react-e2e/.gitignore` excludes all `dist*/` build artifacts.

## 1. Landed Commits (`main..HEAD` — 15 Commits Total)

1. `4795bd74` — PR-0: Lab 10k/100k microbenchmark harness, differential oracle fuzzer, locked baseline (`APPROVE`).
2. `321a37e1` — PR-1: `memo` / row cache invalidation / `rowsById` sync / grouped immutability hardening (`APPROVE`).
3. `13b454fe` — PR-2: 100k global filtering progressive text cache + incremental subset narrowing (`APPROVE`).
4. `140e0a93` — PR-4: 100k multi-column sorting Schwartzian cache + lockstep `compareAlphanumeric` + Surprise Audit #2 fixes (`APPROVE`).
5. `aa780e94` — `fix(table-core)`: preserve `main` null ordering under `compareBasic` desc sorts (`APPROVE`).
6. `6e67bffa` — `test(lab)`: 100k virtualized React 19 + TanStack Virtual Playwright E2E harness with 3-layer attribution (`APPROVE`).
7. `0e074734` — PR-6 + Surprise Audit #3: Single-pass N-level Trie grouping + lazy leaf cloning + lazy `flatRows`/`rowsById` + monomorphic `evalSubtree` + all 6 Surprise Audit #3 fixes (`APPROVE`).
8. `f29ad9c9` — PR-2b: First-keystroke global search optimization (allMatched `rowsById` reuse, lazy `rowsById`, bounded 256-cap `lowerCaches`, Section 9 25/25 tests, `APPROVE`, pushed to `github`).
9. `566e84e9` — Commit 9c: Module-private tuples in selection/spanning/resizing utils (`APPROVE`, `29.95 kB -> 29.85 kB`).
10. `6312df26` — `docs(lab)`: Fine-grained on-demand bundle split breakdown in `HOURLY_BRIEF.md`.
11. `3ac5d061` — `fix(build)`: Normalize Windows path separators in `scripts/rewrite-table-core-dts.mjs` so `dist/types/{Table,Column}.d.ts` pass strict `skipLibCheck: false` consumers (`APPROVE`).
12. `a858d773` — **Batch 1 On-Demand Split**: `feat(table-core): split spreadsheet features into on-demand ./spreadsheet subpath export` (`APPROVE`, `29.85 kB -> 26.07 kB`, `-3.78 kB`).
13. `74c77b1d` — `docs(table-core)`: Updated 3 skill docs (`cell-selection.md`, `cell-spanning.md`, `architecture.md`) & `HOURLY_BRIEF.md` with Batch 1 before/after bundle numbers.
14. `06af6c48` — `docs(lab)`: Recorded live Node.js ESM built-package smoke test results for `@tanstack/table-core/spreadsheet` (`ALL PASS`).
15. **Commit 15 (Audit P1 Commit A — P1-1.1, P1-4.1, P1-4.2)** — `fix(table-core): harden plain-accessor fast paths, O(1) count/first/last, and lazy hierarchical unique aggregation` (`APPROVE`):
    - **P1-1.1**: Track stock `prototype.getValue` (`stockRowGetValues` WeakSet) and stock `accessorFn` (`plainAccessorKeys` WeakMap) so custom class rows before `getCoreRowModel()`, `assignRowPrototype` `getValue` overrides, wrapped/cleared `accessorFn`, and cross-table rows never bypass `row.getValue`.
    - **P1-4.1**: Tag `count`/`first`/`last` as `kind: 3` skipping `checkPlainRows` O(N) scans (flat 100k `2.6–2.8 ms -> 0.011–0.026 ms`, 3-level collapsed `15.4–19.7 ms -> 0.106–0.109 ms`).
    - **P1-4.2**: Tag `aggregationFn_unique` as `kind: 4` with lazy hierarchical `aggPartialCache` (`u:${columnId}` shared with `uniqueCount`, DFS sub-group merge order on 2+ levels, input order preserved on flat & 1-level) — 3-level collapsed 100k `unique` `154 ms -> 17.7–25.4 ms` (`lazy=true`).
    - Verified: **`26.18 kB / 30 kB`** (`3.82 kB` headroom), `constructTable 5.46 kB`, `aggregationFn_sum 206 B`, **69/69 Vitest** (`1,486 passed | 10 expected fail`, incl. 39/39 `grouping-aggregation-equivalence.test.ts` with pre-init empty-data reproducers), `eslint ./src` 0/0, `tsc` + `declaration-emit` 0, `publint --strict` PASS.

## 2. Verification & Bundle Size (100% Green — `3.93 kB` Headroom Reclaimed!)

- **Tests**: **69/69 `@tanstack/table-core` Vitest files passed** — **1,476 passed | 10 expected fail (1,486 total)** (incl. `spreadsheetEntry.test.ts` 6/6); **`@tanstack/react-table` 6/6 Vitest (`37/37`) + `test:types` PASS**; `eslint ./src` 0 errors/0 warnings; `tsc` + `declaration-emit` + consumer `Bundler`/`NodeNext` (`skipLibCheck: false`) 0 errors; `publint --strict` PASS; skill snippets 8/8 PASS.
- **`size-limit` (minified + brotli-11)**: Full **`26.07 kB / 30 kB`** (**`-3.78 kB` vs `29.85 kB`**, **`3.93 kB` headroom!**), `constructTable` **`5.43 kB / 6 kB`** (`+0 B`), `filterFn_includesString` **`238 B / 300 B`**, `sortFn_text` **`236 B / 300 B`**, `aggregationFn_sum` **`206 B / 300 B`**.

## 3. 100k Node Microbenchmarks (`main` Baseline vs Commit 7 vs Commit 8 PR-2b)

| Benchmark (100,000 rows)       |     Baseline (`main`) |        Commit 7 (PR-6) |                     Commit 8 (PR-2b) |                              Speedup vs `main` |                      Heap Delta (PR-2b) |
| ------------------------------ | --------------------: | ---------------------: | -----------------------------------: | ---------------------------------------------: | --------------------------------------: |
| `filter_global_default_auto`   | 1,888.2 ms / 373.8 MB |      76.5 ms / 55.5 MB |  **154.2 ms** _(busy)_ / **44.2 MB** |                                 **12.2–24.7×** | **-88.2% vs `main` (-11.4 MB vs PR-2)** |
| `filter_global`                |           — / 55.7 MB |      59.3 ms _(quiet)_ |  **33.7 ms** _(quiet)_ / **2.95 MB** |                              **1.76× vs PR-2** |             **-94.7% heap (`2.95 MB`)** |
| `filter_global_typing_10char`  |                     — |     297.8 ms _(quiet)_ | **197.8 ms** _(quiet)_ / **68.1 MB** | **1.51× vs PR-2** _(Key #1 `92.1 -> 48.5 ms`)_ |                       Bounded `256` cap |
| `group_3level_aggregate`       |    707.1 ms / 72.6 MB | **276.6 ms** / 64.7 MB |               **276.6 ms** / 64.7 MB |                                      **2.56×** |                                  -10.9% |
| `sort_multi_alphanumeric_cold` |  1,366.2 ms / 44.3 MB |   **88.4 ms** / 9.2 MB |                 **88.4 ms** / 9.2 MB |                                     **15.46×** |                                  -79.2% |

## 4. Same-Window Real-Browser 100k Chromium E2E Comparisons

_Production Vite 8 + React 19 + `@tanstack/react-virtual` (26 DOM `<tr>`s / 100k), headless Chromium `1400×900`, `rAF -> MessageChannel`, 1 warmup + 3 measured runs, back-to-back against cached `main` (`6d48b56f`) in the exact same time window, 100% bit-for-bit identical DOM counts & `firstRowId`._

### A. Commit 8 (PR-2b) Same-Window E2E (`~1.35×` busy host window)

| Scenario / Interaction                             | `main` p50 Paint (p95) |      Commit 8 PR-2b p50 Paint (p95) | Speedup vs `main` | Commit 8 Split: TableCore / React+Virt / Paint       |
| -------------------------------------------------- | ---------------------: | ----------------------------------: | ----------------: | ---------------------------------------------------- |
| **Search Auto 10-char total (`"alice chen"`)**     | 2,689.9 ms _(3,285.1)_ |              **375.7 ms** _(436.1)_ |         **7.16×** | `260.1 / 52.6 / 62.0 ms`                             |
| — **Key #1 (`"a"`, 100k matches)**                 |     618.3 ms _(966.0)_ |                **84.4 ms** _(91.6)_ |         **7.33×** | `77.1 / 5.0 / 2.5 ms`                                |
| — **Key #2 (`"al"`, 50,058 matches)**              |     315.5 ms _(345.1)_ |              **127.5 ms** _(144.5)_ |         **2.47×** | `101.7 / 9.3 / 9.0 ms`                               |
| **Search Explicit 10-char total (`"alice chen"`)** | 1,729.0 ms _(1,881.3)_ |              **391.0 ms** _(410.0)_ |         **4.42×** | `283.7 / 47.8 / 63.0 ms`                             |
| — **Key #1 Explicit (`"a"`, 100k matches)**        |     165.0 ms _(172.3)_ |                **76.0 ms** _(81.6)_ |         **2.17×** | `68.2 / 4.4 / 2.6 ms`                                |
| — **Key #2 Explicit (`"al"`, 50,058 matches)**     |     266.3 ms _(266.3)_ |              **129.2 ms** _(135.2)_ |         **2.06×** | `111.0 / 7.5 / 10.1 ms`                              |
| **Header Sort `name` cold asc (p50 / p95)**        |               789.1 ms | **262.9 ms** _(776.5 p95 GC spike)_ | **3.00×** _(p50)_ | _PR-4b inline ASCII fold targets p95 GC spike next!_ |

### B. Commit 7 (PR-6) Same-Window E2E — 3-Level Grouping vs `main` (`551.0 ms` Earlier Baseline & `360.7 ms` Same-Window)

| Scenario / Interaction                           | Earlier `main` Baseline | Same-Window `main` p50 (p95) |    Commit 7 PR-6 p50 Paint (p95) | Speedup vs Same-Window `main` (vs `551 ms`) | Split: TableCore / React+Virt / Paint           |
| ------------------------------------------------ | ----------------------: | ---------------------------: | -------------------------------: | ------------------------------------------: | ----------------------------------------------- |
| **3-Level Group Enable (`group_3level_enable`)** |                551.0 ms |           360.7 ms _(436.3)_ |           **117.2 ms** _(123.9)_ |           **3.08×** (**4.70×** vs `551 ms`) | `110.8` (`17.6 rm + 93.6 agg`) `/ 4.1 / 2.6 ms` |
| Group Expand L0 / L1 / L2 / Collapse             |                       — | 14.2 / 15.2 / 16.3 / 13.9 ms | **14.5 / 14.4 / 15.8 / 14.5 ms** |                                 ~1× (60fps) | `4.9..0.0 / 2.0..4.9 / 7.0..12.8 ms`            |

## 5. 30 kB 包体归因与按需加载拆分选项（实测 Brotli-11，2026-11-28 21:58 +08:00）

### 核心事实：真实按需导入早已远低于 30 kB，卡在 30 kB 的是全量根入口（含 `stockFeatures`）
在当前 `HEAD`（`566e84e9`）用 Rolldown + Brotli-11 实测：
- **真实业务按需导入体积（v9 特性注册 API 天然支持 tree-shaking）**：
  - 最小表格（仅 `constructTable`）：**`5.43 kB`**
  - 典型 CRUD 表格（排序 + 列筛选 + 全局检索 + 分页）：**`12.74 kB`**
  - 完整 DataGrid（3 级分组 + 聚合 + 展开 + 排序 + 筛选，不含电子表格选区/合并）：**`16.37 kB`**
- **为什么 `size-limit` 卡在 `29.85 kB / 30 kB`**：因为根入口 [index.ts](file:///D:/oss-labs/tanstack-table/packages/table-core/src/index.ts) 通过 `export * from './features/stockFeatures'` 把全部 **17 个特性 + 6 个行模型 + 全部内置函数** 打包成一个全量入口测试。

### 全量 17 个特性的真实边际 Brotli-11 体积排名（同时从 `index.ts` 与 `stockFeatures.ts` 移除后的真实降幅）
| 排名 | 特性模块 | 边际 Brotli-11 | 原始 JS | 领域归类 |
| ---: | --- | ---: | ---: | --- |
| 1 | `row-sorting` | **3,285 B** | 12.1 kB | 核心 CRUD |
| 2 | `row-aggregation` | **3,018 B** | 10.7 kB | 分析 / OLAP |
| 3 | `cell-selection` | **2,920 B** | **14.4 kB** | 电子表格（原始体积最大） |
| 4 | `column-filtering` | **2,860 B** | 11.9 kB | 核心 CRUD |
| 5 | `row-selection` | **1,415 B** | 7.3 kB | 核心 CRUD |
| 6 | `column-grouping` | **1,298 B** | 5.0 kB | 分析 / OLAP |
| 7 | `column-pinning` | **1,154 B** | 8.4 kB | 高级网格 |
| 8 | `cell-spanning` | **811 B** | 3.2 kB | 电子表格 |
| 9 | `column-resizing` | **798 B** | 3.3 kB | 高级网格 |
| 10 | `row-expanding` | **785 B** | 3.6 kB | 树形 / 分组 |
| 11 | `row-pagination` | **731 B** | 3.3 kB | 核心 CRUD |
| 12 | `column-faceting` | **696 B** | 4.1 kB | 分析 / OLAP |
| 13–17 | `column-sizing` (490B) / `row-pinning` (484B) / `column-visibility` (463B) / `column-ordering` (310B) / `global-filtering` (298B) | 2,045 B | 11.5 kB | 轻量特性 |

### 细粒度按需加载拆解清单（按「客户端行模型 / 内置函数表 / 领域特性」三层实测）
除整块特性外，也可以把客户端计算引擎、内置函数表或重型子模块拆成独立子路径（沿用 [package.json](file:///D:/oss-labs/tanstack-table/packages/table-core/package.json#L31-L39) 现有的 `./experimental-worker-plugin`、`./static-functions` 子路径模式，支持动态 `import()` 懒加载）：

| 拆分层级 | 可按需拆出的子模块 | 原始 JS 减量 | 真实 Brotli-11 降幅 | 拆后根入口剩余 | 适用场景 / 备注 |
| --- | --- | ---: | ---: | ---: | --- |
| **客户端行模型** | **全部 6 个客户端 RowModel 工厂**（`createFiltered/Sorted/Grouped/Expanded/Paginated/Faceted*`） | 19.3 kB | **`-5,277 B`** | **`24.59 kB`** | 服务端分页/排序/筛选表格完全不需要客户端行模型 |
| ├ 单拆筛选模型 | `createFilteredRowModel` | 5.5 kB | `-1,603 B` | `28.26 kB` | 仅需客户端筛选时按需加载 |
| ├ 单拆排序模型 | `createSortedRowModel` | 5.6 kB | `-1,506 B` | `28.36 kB` | 仅需客户端排序时按需加载 |
| ├ 单拆分组模型 | `createGroupedRowModel`（PR-6 核心） | 2.9 kB | `-851 B` | `29.02 kB` | 仅开启分组时按需加载 |
| └ 单拆分面模型 | `createFaceted*`（3 个分面模型） | 2.4 kB | `-384 B` | `29.48 kB` | 仅做筛选分面直方图/范围时加载 |
| **内置函数注册表** | **全部 3 套内置函数表**（`filterFns` + `sortFns` + `aggregationFns`） | 9.1 kB | **`-2,245 B`** | **`27.62 kB`** | 自定义/服务端函数表格不需要内置注册表 |
| ├ 仅聚合函数表 | `aggregationFns`（9 个内置聚合，PR-6） | 3.2 kB | `-918 B` | `28.95 kB` | 仅聚合表加载 |
| ├ 仅筛选函数表 | `filterFns`（11 个内置筛选） | 4.1 kB | `-753 B` | `29.11 kB` | 仅客户端筛选表加载 |
| └ 仅排序函数表 | `sortFns`（6 个内置排序） | 1.8 kB | `-555 B` | `29.31 kB` | 仅客户端排序表加载 |
| **重型领域特性** | **电子表格能力**（`cellSelectionFeature` `2,920 B` + `cellSpanningFeature` `811 B`） | 17.5 kB | **`-3,822 B`** | **`26.05 kB`** | 95% 常规业务表格不用框选/合并单元格 |
| ├ 分析/OLAP | `rowAggregationFeature+Fns`（`3,018 B`）+ `columnGroupingFeature+Model`（`1,298 B`）+ `columnFacetingFeature+Models`（`696 B`） | 19.7 kB | **`-5,099 B`** | **`24.77 kB`** | BI/透视表按需加载 |
| ├ 固定 + 调宽 | `columnPinning`（`1,154 B`）+ `rowPinning`（`484 B`）+ `columnResizing`（`798 B`） | 14.2 kB | **`-2,522 B`** | **`27.34 kB`** | 高级网格交互按需加载 |
| └ 电子表格 + OLAP | 以上两组同时拆为子路径 | 37.2 kB | **`-8,916 B`** | **`20.95 kB`** | 根入口只保留轻量核心 CRUD |

### 决策选项对比（等你拍板，暂不硬压 9b / 9a）
| 方案 | 做法 | 根入口剩余 | 公开 API 兼容性 |
| --- | --- | ---: | --- |
| **选项 A：拆电子表格子路径** | 拆出 `@tanstack/table-core/spreadsheet`（`cell-selection` + `cell-spanning`） | **`26.05 kB`** | 破坏根入口及 `stockFeatures` 中该 2 项（需同步适配器/测试） |
| **选项 B：拆分析/OLAP 子路径** | 拆出 `@tanstack/table-core/analytics`（`grouping` + `aggregation` + `faceting`） | **`24.77 kB`** | 破坏根入口及 `stockFeatures` 中该 3 项（需改 `size-limit` 路径） |
| **选项 C：拆客户端行模型 / 函数表子路径** | 拆出 `@tanstack/table-core/row-models`（`-5.28 kB`）或 `/fns`（`-2.25 kB`） | **`24.59 / 27.62 kB`** | 破坏根入口的 `create*RowModel` 或 `*Fns` 导入 |
| **选项 D（零破坏推荐）：增量新增按需子路径 + 保留根入口兼容** | 新增 `/spreadsheet`、`/analytics`、`/row-models` 等按需子路径供懒加载；保留根入口 100% 向后兼容 + 合入已测无损的 9b/9a（不改公开 API） | **`29.00 kB`**（余量 1.00 kB，足够 PR-3 + PR-4b） | **100% 向后兼容**（零破坏任何框架适配器） |
| **选项 E：电子表格 + OLAP 全拆** | 选项 A + 选项 B | **`20.95 kB`** | 破坏面最大，需批量迁移多框架适配器与测试 |

### 第一批按需拆出实测前后对比（`@tanstack/table-core/spreadsheet`，已提交，第二批等你看过后再动）
| 目标入口 / 产物 | 拆前（`6312df26`） | 拆后（Batch 1） | 净变化 | 预算上限 |
| --- | ---: | ---: | ---: | ---: |
| `@tanstack/table-core (everything)` | `29.85 kB` | **`26.07 kB`** | **`-3.78 kB`**（余量 **`3.93 kB`**） | `30 kB` |
| `constructTable (core features only)` | `5.43 kB` | **`5.43 kB`** | `+0 B` | `6 kB` |
| `filterFn_includesString` | `238 B` | **`238 B`** | `+0 B` | `300 B` |
| `sortFn_text` | `236 B` | **`236 B`** | `+0 B` | `300 B` |
| `aggregationFn_sum` | `206 B` | **`206 B`** | `+0 B` | `300 B` |
| `@tanstack/table-core/spreadsheet`（全量 `spreadsheetFeatures`） | — | **`5.45 kB`** (`19.99 kB` raw) | 独立按需加载 | — |
| ├ 动态 `import('@tanstack/table-core/spreadsheet')` 异步 chunk | — | **`4.62 kB`** (`17.49 kB` raw) | 懒加载块 | — |
| ├ 仅引 `cellSelectionFeature` | — | **`4.48 kB`**（`0` spanning 泄漏） | 独立摇树 | — |
| └ 仅引 `cellSpanningFeature` | — | **`1.76 kB`**（`0` selection 泄漏） | 独立摇树 | — |

#### 新入口 `@tanstack/table-core/spreadsheet` 真实打包产物冒烟测试（`2026-11-29 00:39 +08:00` — **ALL PASS**）
直接对 `packages/table-core/dist/` 通过 Node.js 原生 `package.json` `"exports"` 动态 `import()` 实跑：
- **隔离校验**：`import('@tanstack/table-core')` 与 `stockFeatures` 均不包含 `cellSelectionFeature` / `cellSpanningFeature` / `spreadsheetFeatures`；`import('@tanstack/table-core/spreadsheet')` 导出 `["cellSelectionFeature", "cellSpanningFeature", "spreadsheetFeatures"]`；
- **合并单元格**：`spanRows: true`（`rowSpan: 2` + `r1.region` 覆盖态）与 `spanColumns`（`colSpan: 2` + `r3.q1` 覆盖态）全过；
- **跨合并选区与键盘导航**：`setFocusedCell('r0', 'region')`（合并单元格计 1 格）→ `extendCellSelection('right')`（覆盖 2 行合并共 3 逻辑格）→ `moveCellSelection('down')`（正确跳过 2 行合并落到 `r2:region`）→ `table.reset()` 清空选区，全过；
- **独立按需注册**：仅注册 `cellSelectionFeature` 或仅注册 `cellSpanningFeature` 均独立通过。

### 深度质量抽查（`6e71c7a8`，`main..566e84e9`）发现的 6 个真实 P1 隐患
- **已修复（Commit 15 / Audit P1 Commit A，`APPROVE`）**：
  1. ~~P1-1.1 原型/访问器绕过~~ — 已用 `stockRowGetValues` + `plainAccessorKeys` 修复并补齐空数据预初始化与跨表复现测试；
  2. ~~P1-4.1 `count`/`first`/`last` O(1) 退化为 O(N)~~ — 已标 `kind: 3` 跳过 `checkPlainRows`（100k `2.6–2.8 ms -> 0.011–0.026 ms`）；
  3. ~~P1-4.2 `aggregationFn_unique` 漏标 `tagAggFn`~~ — 已标 `kind: 4` 并支持懒层级 `aggPartialCache`（100k 3 级折叠 `154 ms -> 17.7–25.4 ms`，`lazy=true`）。
- **下一笔提交修复（Audit P1 Commit B，进行中）**：
  4. **P1-1.2 `createFilteredRowModel` `getCausalKeys` 漏项**：漏了 `globalFilterFn`、`getColumnCanGlobalFilter` 与 `groupedColumnMode`，切换后筛选行数缩水却未触发 `autoResetPageIndex` / `autoResetExpanded`（需兼顾 React 内联箭头函数不误重置）。
  5. **P1-1.3 `grouped -> sorted` 聚合与排序次序矛盾**：克隆分组行丢弃 `_aggregationValuesCache` 后按排序后 `subRows` 重算 `first`/`last`/`unique`，导致分组显示次序倒置并与 `leafRows` 矛盾。
  6. **P1-4.3 `createSortedRowModel` 提前物化懒 `rowsById` / `leafRows`**：`filtered -> sorted` 每次击键浪费 `+14 ms`，`tree -> sorted` `Object.assign` 耗 `120 ms`，`grouped -> sorted` 破坏全部 3 个懒属性（`464 ms` vs 分组 `32 ms`）。

### 当前状态与节奏约束
- **严格小步快提**：已提交 Audit P1 Commit A（绝不攒 20 个以上未提交文件，保留用户未暂存的 `AGENTS.md`）；
- **第二批拆包继续暂停**：等用户看过第一批 `29.85 kB -> 26.07 kB`（`-3.78 kB`）数字及冒烟测试后再决定是否需要第二批；
- **立刻推进（3.82 kB 余量充足）**：继续用持久单会话 `table-core-coder` + `table-core-reviewer` 推进 **Audit P1 Commit B（剩余 3 个 P1 + 4 个 P2）** → **PR-3（清零最后 10 个 `it.fails`）** → **PR-4b Scope 1 + 真实浏览器 E2E**。
