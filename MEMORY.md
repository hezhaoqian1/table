# 会话交接（2026-12-01）

- **仓库 / 分支**：`D:\oss-labs\tanstack-table`，分支 `ai-lab/table-core-perf`（基于 `main @ 6d48b56f`；本地领先 `github` 约 129 个提交，因早先本地 keyring token 过期未推送）。**铁律**：不动 `main`、不 force-push、不推上游、不改 `size-limit` 配置、不动 `stash@{0}`（旧实验暂存）。
- **子代理 / 后台任务**：当前 **0 个**子代理在跑（历史 24 个均已 `idle`/`errored`，无需等待）。旧会话有 1 个 15 分钟静默心跳 cron，新会话按需决定是否重建。

## 一、已完成并提交的工作（全量 73/73 Vitest `1,628/1,628`、ESLint、tsc、publint 均过）

完整历史见 `HOURLY_BRIEF.md`，最近三个里程碑（`HEAD` 之前）：
1. **1M 行展开 & 3 级分组局部展开零叶子克隆**（`bb3c4ee8`、`7375c839`、`4118f026`）：消除 `expandRows` / `getExpandedDepth` 对 `flatRows`/`rowsById`/最深分组 `subRows` 的提前物化；3 级分组展开顶层组 **`1,600.04 ms (+403.4 MB) → 0.15 ms (+0 MB)`（`10,803.8×`）**，平表全展开 **`1,310.8×`**。
2. **100 列列宽拖拽体验 + 真 Chrome 6 场景基准**（`1f14b1f3`、`56d19605`，`Resize100cBench.tsx` `?mode=resize100c`）：纯 `table-core` **`3.97 → 1.34 ms/帧`（`2.96×`）**；真 Chrome 100 列标准拖拽 `p50` **`21.80 → 14.30 ms`（掉出 16.7ms 帧 `44/60 → 20/60`）**，垂直手抖渲染 **`-50%`**，列虚拟化 **`5.20 ms`（`0/60` 掉帧）**。
3. **100 万行行选择全链路优化 + 真 Chrome A/B**（`488c29cd`、`a7be7a1d`，`Select1mBench.tsx` `?mode=select1m_audit`，Test 53）：
   - 真 Chrome 1M：全选 **`18.6 → 15.4 ms`**、Shift 选 100 行 **`24.8 → 4.7 ms`**、自定义 `getRowId` Shift **`117.8 ms (+24.4 MB) → 21.9 ms (+0.4 MB)`**、全选后 Shift 取消 100 行 **`195.9 → 12.8 ms`（`15.3×`）**、清空 **`163.2 → 4.2 ms`（`38.9×`）**、单击行 `React.memo` 可见行重渲染 **`24 → 1`（`-95.8%`）**；Node 3 级分组 Shift 选 2 个折叠组 **`2,032.19 ms (+403.6 MB) → 0.60 ms`**。
   - 包体基线：`constructTable` **`5,997 B / 6,000 B`（PASS）**，tree-shaking `222 / 244 / 217 B`（PASS），`everything` **`31,442 B`**（`+918 B`，值不值结论已记入 `HOURLY_BRIEF.md`）。

## 二、手上未完成的工作（全部留在工作区，未提交）

**选题**：`column-faceting`（100 万行表头分面筛选下拉 + 数值范围滑块，冷启基线 `516 ms`、内联 `columns` 重渲染空算 `463 ms`）。核心优化已写完：O(C) 内联 `columns` 行为签名复用、`flatRows` 维度 `WeakMap` 缓存（`<=4,096` 唯一值，清空筛选 O(1) 命中）、多列单次 DRAM 融合扫描 `tryFusedFacetPass`（`>=2` 活跃列且 `>=1,024` 行，平铺并行数组）、单列 boxed-count + 1-entry RLE + 高基数早逸出（前 `2,048` 行超 `512` 唯一值直切无分支 `Map`）。

- **工作区文件（7 个，均未提交）**：
  - `packages/table-core/src/features/column-faceting/facetedMemoDeps.ts`（签名、缓存、`computeSinglePlainUnique`、`tryFusedFacetPass`）
  - `packages/table-core/src/features/column-faceting/createFacetedRowModel.ts`（签名依赖 + 无其他筛选时跳过 `getFilteredRowModel()` + 标记内置工厂）
  - `packages/table-core/src/features/column-faceting/createFacetedUniqueValues.ts`（接入缓存/融合/单列快路径 + `__global__` 提升 `isPlainRow`）
  - `packages/table-core/src/features/column-faceting/createFacetedMinMaxValues.ts`（接入缓存/融合 + `value === value`）
  - `packages/table-core/tests/lab/redteam-audit-regressions.test.ts`（已补 **Test 54a–54e**：内联 `columns`、融合批次、原型键/`NaN`/`-0`/`Symbol`/插入序、高基数溢出、`_valuesCache`/`row.getValue` 覆盖与自定义 `facetedRowModel` 绕过）
  - `benchmarks/lab/react-e2e/src/Facet1mBench.tsx`（新建未追踪，`?mode=facet1m`，7 个 `React.memo` 分面控件 + 内联 `columns` + 清空/换 1M 数据）
  - `benchmarks/lab/react-e2e/src/App.tsx`（接入 `facet1m` 路由）
- **已写好的 A/B 脚本（在旧会话 scratch 目录）**：
  - `C:\Users\hezha\.gemini\antigravity-cli\brain\e26a9791-401f-4e78-bcd0-919634e2f637\scratch\run-facet1m-node-ab.mjs`
  - `C:\Users\hezha\.gemini\antigravity-cli\brain\e26a9791-401f-4e78-bcd0-919634e2f637\scratch\run-facet1m-chrome-ab.mjs`
- **当前进度**：
  - **已过**：定向 Vitest 86/86（含 Test 54）、`eslint --max-warnings=0`（0/0）、`tsc --noEmit`（0）、`declaration-emit`（0）。
  - **未做**：按当前工作区源码重编 `packages/table-core/dist` → 编 `a7be7a1d` 基线 dist → 跑 3 轮交替 Node & 真 Chrome 1M A/B → 贴结果给用户 → 跑全量 73 文件 Vitest、`publint --strict --pack npm`、`size-limit --json`（预计 ~32.5 kB，可酌情轻压 Brotli 并在 `HOURLY_BRIEF.md` 说明）→ 提交。

## 三、踩过的坑（务必避开）

1. **Windows 工具链**：PowerShell 5.1 无 `&&`（用 `;`）；全局 `pnpm.ps1` 受 ExecutionPolicy 限制，且 `attw`/`publint` 默认调 `pnpm pack` 会挂 → 一律用 `node` 直接调 `tsdown`/`vitest`/`eslint`/`tsc`/`size-limit`，`publint` 用 `publint.cmd --strict --pack npm`；**不要跑 `nx build @tanstack/table-core`**。
2. **Playwright 浏览器**：机器缺默认 `chromium_headless_shell`，E2E 脚本已内置回退到 `%LOCALAPPDATA%\ms-playwright\chromium-*\chrome-win64\chrome.exe` 或系统 Chrome/Edge。
3. **包体硬边界**：`constructTable` 只剩 **3 B** 余量（`5,997 / 6,000 B`），**绝不随手改 `src/core/` 和 `src/utils.ts`**；不改 `size-limit` 配置，超出 30 kB 须在 `HOURLY_BRIEF.md` 说清值不值。
4. **V8 性能与框架语义坑**：
   - 100 万自定义字符串 ID 写普通对象 `obj[id]` 会触发 V8 全局字符串 intern 风暴（400–500 ms），小集合用 `Set<string>`；100 万键字典做 `for..in` 会物化 `EnumCache`（500+ ms）。
   - `facetedMemoDeps.ts` 里不要把混合类型塞进数组 tuple（`uAcc`/`mAcc`）或抽 `readPlainCell` 小函数，否则破坏 `PACKED_DOUBLE_ELEMENTS` 与单态 IC（实测 F8/F9 倒退 1.7–1.8×），保持平铺并行数组 + 内联 `row.original[key]`。
   - `react-e2e` 的 `useTable` 传 `features`（不是 `_features`）；最深分组行 `subRows` 是原型懒 getter（`!Object.hasOwn(row, 'subRows')`）。

## 四、下一步打算做什么

1. **优先交付用户刚要的结果**（用户原话："faceting 这块的回归测试补完以后，一百万行 Node 和 Chrome 的 A/B 结果贴我看看"）：重编 `table-core`（after）并用临时 `git worktree` 编 `a7be7a1d`（before），跑 `run-facet1m-node-ab.mjs` 与 `run-facet1m-chrome-ab.mjs`（各 3 轮交替、校验 parity），把 Node + 真 Chrome A/B 对比表贴给用户。
2. **收尾提交**：跑全量 73 文件 Vitest、`publint --strict --pack npm`、`size-limit --json`（如 Brotli 增量偏大且有低风险瘦身空间可顺手压缩并在 `HOURLY_BRIEF.md` 说明），分单主题提交 `column-faceting` + Test 54 与 `Facet1mBench.tsx` + `HOURLY_BRIEF.md`。

## 五、常用测试与基准命令（Windows PowerShell，工作目录 `D:\oss-labs\tanstack-table`）

```powershell
# 1. 构建 table-core（每次跑 Node/Chrome 基准或 size-limit 前先跑）
cd D:\oss-labs\tanstack-table\packages\table-core; node ../../node_modules/tsdown/dist/run.mjs --no-attw --no-publint

# 2. 定向 & 全量测试（严格单重任务，全量务必 --maxWorkers=2）
cd D:\oss-labs\tanstack-table\packages\table-core; node ../../node_modules/vitest/vitest.mjs run tests/lab/redteam-audit-regressions.test.ts tests/createFacetedRowModels.test.ts tests/columnFacetingFeature.test.ts tests/lab/faceting-filtering-equivalence.test.ts --maxWorkers=1
cd D:\oss-labs\tanstack-table\packages\table-core; node ../../node_modules/vitest/vitest.mjs run --maxWorkers=2

# 3. Lint / 类型 / 声明发射 / 包发布校验 / 体积
cd D:\oss-labs\tanstack-table\packages\table-core; node ../../node_modules/eslint/bin/eslint.js src/features/column-faceting tests/lab/redteam-audit-regressions.test.ts --max-warnings=0
cd D:\oss-labs\tanstack-table\packages\table-core; node ../../node_modules/typescript/bin/tsc --noEmit; node ../../node_modules/typescript/bin/tsc -p tests/tsconfig.declaration-emit.json --noEmit
cd D:\oss-labs\tanstack-table\packages\table-core; & "..\..\node_modules\.bin\publint.cmd" --strict --pack npm
cd D:\oss-labs\tanstack-table\packages\table-core; node ../../node_modules/size-limit/bin.js --json

# 4. 1M Node A/B（需先用临时 git worktree 编一份 a7be7a1d 的 index.js 作为 <beforeIndexJs>）
$scratch = 'C:\Users\hezha\.gemini\antigravity-cli\brain\e26a9791-401f-4e78-bcd0-919634e2f637\scratch'
node --expose-gc "$scratch\run-facet1m-node-ab.mjs" "<beforeIndexJs>" "packages/table-core/dist/index.js" "$scratch\res-node-facet1m-ab.json" 3

# 5. 构建 React E2E 包 & 跑 1M 真 Chrome A/B（before/after 各用对应 TABLE_CORE_ENTRY 编到不同 E2E_OUT_DIR）
$env:TABLE_CORE_ENTRY = (Resolve-Path 'packages/table-core/dist/index.js').Path
$env:E2E_OUT_DIR = "$scratch\dist-facet1m-after"
node examples/react/virtualized-rows/node_modules/vite/bin/vite.js build -c benchmarks/lab/react-e2e/vite.config.mjs
node "$scratch\run-facet1m-chrome-ab.mjs" "$scratch\dist-facet1m-before" "a7be7a1d" "$scratch\dist-facet1m-after" "wip-facet" "$scratch\res-chrome-facet1m-ab.json" 3
```

---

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
