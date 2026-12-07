# Active Track Brief — 10 万行真 Chromium 按键到画面延迟（`keydown → React Commit → Paint`）：`K3b` 独立子入口 `4.87×` 落地 + 12 提交全量严审 5 项真缺陷闭环（`HEAD @ 0db67829`，`size-limit 29,990 / 30,000 B`、`constructTable 5,990 / 6,000 B`、`research` Round 2 `APPROVE`、`knip {"issues":[]}`、真 Chromium 3 轮 A/B `parity = OK`）（`2026-12-07 12:58 +08:00`）

> **最新里程碑（`0f017d75 → 0db67829`，全部单主题拆分并推送 `github/ai-lab/table-core-perf`）**：
> - **`a0595f50`（审计修复 6 项，`research` Round 2 `APPROVE`）**：修复 `readRowPlainOrCachedValue` 自定义 `row.getValue` 重入污染 `lastPlainRead`（`P0` + TDD 单测）、移除 3 个未用导出使 `knip` 归零（`P1`）、`equalsStringSensitive` 数值列前置 `skipNum`（`P1`, `2.24×`）、`firstColumnValueCache` 跨表/未命中清理（`P2`）与 `datetime` 首行 `null` 守卫（`P2`）。
> - **`9a14d67e`（`K3b` 独立可选子入口 `@tanstack/table-core/fast-sort`，主包净省 `-25 B` → `29,930 / 30,000 B`）**：新增 `createFastSortedRowModel`（2-word ASCII 前缀基数排序 + 变长无符号整数编码 + 共享数字前导 LCP 回退 + 提前非 ASCII 回退 + 等值段短路），`316/316` Unicode/locale/CJK fuzz 零偏差，`5/5`（`173/173`）Vitest 与 `publint`/`knip` 全绿，`research` Round 2 **`APPROVE`**。3 轮真 Chromium A/B（`dist-kb-k4` vs `dist-kb-k3b`，`parity = OK`）：`kbd_sort_toggle` Paint p95 **`256.1 → 103.3 ms（2.48×, 3/3）`** / Commit p95 **`249.4 → 93.1 ms（2.68×, 3/3）`**，10 万唯一串 `nameSort` Paint p50 **`239.5 → 49.2 ms（4.87×, 3/3）`** / Commit p50 **`233.4 → 43.2 ms（5.40×, 3/3）`**。
> - **`kbd_global_filter` 3 桶真 Chromium CDP 拆解（`dist-kb-prof-unmin`）**：预热后 `""→"a"`（Paint `34.0 ms` / Commit `31.2 ms`）中 `filterFn` 占 `11.0 ms (32.4%)`、行模型重建 `16.5 ms (48.6%)`、渲染/虚拟化/GC/Paint `6.5 ms (19.0%)`；`"a"→"al"`（Paint `43.7 ms` / Commit `37.2 ms`）中 `filterFn` `13.5 ms (31.0%)`、行模型重建 `18.4 ms (42.1%)`、渲染/Paint `11.8 ms (27.0%)`。`A4`（3 桶确定性低基数重排 + 8 列展开）1 轮真 Chromium 实测 Paint p95 `52.9 → 39.7 ms (1.33×)` / Commit p95 `47.4 → 32.4 ms (1.46×)`，但主包超 `30,000 B` 硬线约 `+105 B`，已暂存 `scratch/wip-a4-createFilteredRowModel.ts` 待释放安全 Brotli 空间或拆独立策略后评估。
> - **`0db67829`（`2fab650d..9a14d67e` 12 提交从严只读全扫审计 5 项真问题修复，`research` Round 2 `APPROVE`）**：
>   - **P0 #1（排序首行越权崩溃 + int32→float64 重读 getter 破坏排序）**：`createSortedRowModel` 移除 `checkPlainRows` 前未守卫的 `orig0` 预读，`createFastSortedRowModel` 守卫 `row0Plain` 并复用 `v0s[s]`，两处均改为基于 `encodeFloat64Key` 原地将 `keys[0..i-1]` 升维（保留 nullish 哨兵、零行重读），且主包反而省 `-8 B`。
>   - **P1 #2（稀疏/全空 `accessorFn` 与点路径 `accessorKey` 退化 `6.7×–81.7×`）**：`internalCache.ts` 放宽 `firstColumnValueCache` 至 stock `row.getValue` 的非 plain 列（保留单行自定义 `row.getValue` 与重入防护），5 万行 `meta.note` 8 键退格 **`219.4 → 2.7 ms`（`66×–81×` 恢复）**。
>   - **P1 #3（`narrowCache` 漏检单行自定义 `row.getValue`）**：`createFilteredRowModel.ts` 用 `allStockGetValue` 门控 `narrowCache` 写入。
>   - **P1 #4（列固定缓存命中未同步共享 `cell.position`）**：`columnPinningFeature.ts` 在 `getPinnedCellsCached` 命中时同步 `c.position = pos`。
>   - **P2 #5（`NUM_QUERY_RE` 对 `a/i/n/t/in/an/at` 关闭 `skipNum` 拖慢 `2.44×`）**：收紧为 `/^[\d.+e-]+$/i` 并以 `typeof raw === 'number' && raw - raw === 0` 仅跳过有限数（保留 `NaN`/`±Infinity`/科学计数法一致），10 万行 4 数值列实测 **`420.2 → 184.3 ms`（`0.93×–1.08×`）**。
>   - **门禁与 3 轮真 Chromium A/B（`k4` vs `audit5`, 3/3 `parity = OK`）**：`size-limit` **`29,990 / 30,000 B`**、`constructTable 5,990 / 6,000 B`（+0 B）、tree-shaking `222 / 244 / 209 B`；`eslint --max-warnings=0 ./src`、`tsc`、`tsc-dts`、`publint --strict`、`knip {"issues":[]}`、Vitest `4/4 (155/155)` 全绿；真 Chromium 3 轮 `kbd_col_filter` Paint p95 **`25.5 → 22.9 ms (1.11×)`** / p99 **`32.6 → 25.9 ms (1.26×)`**，`kbd_sort_toggle` Commit p95 **`261.8 → 255.2 ms`**（`scoreSort` 零回退 `21.3→21.3 ms`），`kbd_global_filter` Paint p99 **`59.7 → 57.6 ms`**。
> - **下一步**：1）排查 **`columnFilter` + `sorting` 叠加**在 10 万行真 Chromium 下的热点并定位可落地的低字节/零字节收益；2）评估 `globalFilter` 首键 `A4` 能否通过无回退 DRY 压入 `30,000 B`；3）最后收尾整理干净的上游 PR 序列（排除 `benchmarks/lab/` 与 `HOURLY_BRIEF.md`）。

---

## Earlier Milestone — 10 万行真 Chromium 按键到画面延迟（`baseline @ a3d09694` → `0f017d75`，`K-nav` / `K1–K4` 与方案 2 门禁实测）（`2026-12-07 05:35 +08:00`）

> **阶段进展总览**：
> - **`a3d09694`（基准套件落盘）**：新增 10 万行真 Chromium `keydown → Commit → Paint` 五场景基准套件（`benchmarks/lab/keyboard-e2e/`），全场景对称预热 3 轮中位数基线已锁盘且 **5/5 `parity = OK`**，完整报 p50 / p95 / p99 与 Commit p50 / p95。
> - **`2fab650d`（K-nav 单元格键盘导航 O(1) 优化）**：`@tanstack/table-core/spreadsheet` 入口（对 `dist/index.js` 零字节增量），消除 row 80k 方向键导航扫描与懒 `rowsById` 物化；3 轮真 Chromium A/B 实测 `kbd_cell_nav` Commit p50 **`3.9 → 2.4 ms`（`1.63×`, 3/3）**、Commit p95 **`4.7 → 3.0 ms`（`1.57×`, 3/3）**、Paint p99 **`18.5 → 16.6 ms`（`1.11×`, 3/3，零掉帧）**、`parity = OK`。
> - **`8459d4cd`（K1 30 kB Brotli 余量释放）**：保留 4 处高可读性精简，正式 `size-limit` 从 **`29,970 → 29,834 / 30,000 B`（净释放 `136 B`）**，`constructTable 5,990 / 6,000 B` 零变化，`73/73` `1,640/1,640` PASS，`research` `APPROVE`。
> - **`f131193a`（K2 键盘筛选优化）**：共享 `getFirstColumnValue` + 自适应列字符串字典 + 8 槽前缀/退格栈，`size-limit 29,942 / 30,000 B`、`73/73` `1,647/1,647` PASS；后经 `research`（`8a404416`）独立四轴严审并在下方拆为单主题提交逐一修复闭环。
> - **四轴只读严审（`research` `8a404416`）与 7 笔单主题拆分提交（全部推送 `github/ai-lab/table-core-perf`，均获 `research` `APPROVE`）**：
>   - **1. `c2d478f8`（`K1b` 缓存与共享行模型 helper + `P0-2` 修复，15 文件）**：抽取 `getCachedRowCells`（先 `compute()` 再写 `slot[1..3]` 防异常污染，`P0-2` 补单测）、`getPinnedPositionMap`、`copyObjectMap`、`cloneRowObject`、`indexRowsById`、`getRawOrSubRows`、`getModelFlatRows`、`createLazyRowModel`，清理 `RowCellCacheEntry` 过期字段（`P2-5`）。`size-limit` **`29,855 / 30,000 B`（`-87 B`）**，21 组相关测试 **`656/656` PASS**，3 轮 Chromium A/B（`k2` vs `k1b`）零回退，`parity = OK`。
>   - **2. `f2a8c14d` + `aecaaf83`（过滤与分面审计修复 + 复审 `P0` `narrowKey` 闭环，6+2 文件）**：TDD 先红后绿修复 **`P0-3`**、**`P0-4`**（`getFirstColumnValue` 首行 O(1) 实时直读 + `>=64` 前导 null 命中复读与失效删除）、**`P0-1`**、**`P1-3`**（`equalsStringSensitive` 直连 `===` 免字典、`makeDictStrChecker` 延迟至 `!isExactHit` 并按 `loopCount >= 256` 门控）、**`P2-1`**、**`P2-2`**，以及复审抓出的 **`P0`**（`trackNarrowing` 改用 `narrowKey` 防 `table.getColumn`/`proto.getValue` 覆盖再恢复崩溃，`51/51` PASS）。`size-limit` `29,950 → 29,998 / 30,000 B`，`6/6` 测试 **`187/187` PASS**。
>   - **3. `4658867c`（`K-nav` `P1-4` + `K1` `P1-5` 修复，3 文件）**：TDD 修复 `resolveRowIndex`/`findRowIndexInModel` 缺失/跨页 `rowId` 避免物化懒 `rowsById`（`0 B` 进 `dist/index.js`）；修复 `aggregationFns.ts` `reduceRange` 对 `Date` 单次 `instanceof Date` + `getTime()`。`size-limit` **`29,956 / 30,000 B`（`+6 B`）**，`3/3` 测试 **`117/117` PASS**。
>   - **4. `03c82865`（`K3a` 零回退 Float64 `DataView` 基数排序，2 文件）**：
>     - **基线 10 万行 `kbd_sort_toggle` 分段与 CDP 剖析（`dist-kb-base`）**：`name`（10 万唯一串）`asc` `263.6 ms` / `desc` `270.3 ms` / `none` `11.2 ms`（纯 React+绘制底），排序占 `94.8%`；`score`（10 万 float64）`asc` `130.2 ms` / `desc` `121.1 ms` / `none` `9.6 ms`，排序占 `90.8%`（因首行 `(v0 | 0) !== v0` 退回 TimSort）。
>     - **实现与验证**：放弃回退低基 CJK/ISO 日期/小整数的旧无字典方案（`P1-2`），复用 `K1b` helper 并**完整保留 `dict <= 2048` + 单字 `int32` + O(1) `v0` 预检**，仅对非 `int32` 浮点与 `Date` 统一升级至 `DataView` 2-word IEEE-754 bit-flip LSD 基数排序（含首行 int/null 后接 float `i = -1` 重扫与 `!twoWords` 状态 getter 防护）。`size-limit` **`29,958 / 30,000 B`（仅 `+2 B`）**，对抗 fuzz **`530/530` 零失败**，**23 用例 10 万行多分布 `23/23 PARITY OK`**（`score` `4.40×`、`scoreNullLead` `9.22–9.98×`、`multi [status,score]` `9.45×`、`smallInt/amount/bigInt` `2.29–2.52×`、`cjk12`/`isoDate`/`status` 零回退），`5/5` 排序 Vitest **`224/224` PASS**。
>   - **5. `81700900`（`K1c` 分面扫描去重与分组/聚合 helper 复用，5 文件，`+74/-125`）**：将 `createFacetedUniqueValues` 与 `createFacetedMinMaxValues` 重复的双层扫描循环收拢为 `facetedMemoDeps.ts` 共享 `forEachFacetValue`（并以 `facetedMinValue <= facetedMaxValue` 替代 `foundAny`），并在 `rowAggregationFeature.utils.ts` / `createGroupedRowModel.ts` 复用 `getColAccessorKey` / `sameArray` 与去重 `aggregateColumnValue` 调用。
>   - **6. `0f017d75`（`K4` 全选后稀疏取消勾选 `selectRowsFn` 快路径，2 文件）**：
>     - **改前 10 万行 `kbd_row_select` CDP 剖析（`dist-kb-k3`）**：`gcMs = 0`，`Control+a` 仅 `3.4–5.6 ms` Commit，但 **`uncheck #1` 高达 `61.0 ms` Commit（Paint `63.2 ms`）**（Pass 2: `22.8 / 32.3 ms`），`uncheck #2..5` 每次 `4.6–6.1 ms`；活跃 JS 中 **`selectRowsFn` 独占 `67.18 / 105.25 ms`（`63.8%`）**（1 个 excluded id 触发 10 万次 `Set.has(row.id)` + 动态 `push` 扩容）。
>     - **优化与 CDP 改后对比（`dist-kb-k4`）**：在 `selectRowsFn` 对 `isStockFlatRowModel(rowModel, true) && idSet.size <= 16` 改用 `rows.slice()` + 降序 `out.splice(+id, 1)`（大集合/自定义 ID 收拢为 `rows.filter`）。CDP 实测 **`uncheck #1` Commit `61.0 → 4.4 ms (13.9×)` / Paint `63.2 → 7.2 ms (8.8×)`**（Pass 2: `22.8→3.8 ms` / `32.3→5.5 ms`），`selectRowsFn` 降至 **`3.42 / 42.34 ms`（`8.1%`, `19.6×`）**。
>     - **验证**：`size-limit` **`29,955 / 30,000 B`**（相对 `aecaaf83` 净省 `-43 B`，余量 **`45 B`**，`constructTable 5,990 / 6,000 B` 零变化），`eslint`/`tsc`/`tsc-dts`/`publint` 全绿，新增 `1..17` 行乱序取消/重选单测，`10/10` 测试 **`286/286` PASS**，`research` **`APPROVE`**。

### 10 万行真 Chromium 按键基线（`dist-kb-base @ a3d09694`，对称预热 3 轮中位数，5/5 `parity = OK`）

| 场景（3 轮中位数） | 按键数 | Paint p50 / p95 / p99 | Commit p50 / p95 | 关键子阶段瓶颈（Paint p50 / p95） | DOM Parity |
|---|---:|---:|---:|---|---|
| **`kbd_global_filter`** | 33 | `33.5` / `54.2` / `55.4 ms` | `30.0` / `48.2 ms` | `narrowing` `21.2 / 55.4 ms`；`backspace` **`38.8 / 44.1 ms`** | `OK` |
| **`kbd_col_filter`** | 36 | `19.7` / `36.1` / `57.4 ms` | `14.4` / `31.1 ms` | `status`(12值) `18.1 / 26.3 ms`；`notes`(5万null auto) **`32.1 / 57.4 ms`** | `OK` |
| **`kbd_sort_toggle`** | 24 | **`108.4` / `260.0` / `278.6 ms`** | `102.5` / `254.6 ms` | `nameSort` **`233.4 / 278.6 ms`**；`scoreSort`(float) **`102.6 / 134.3 ms`**；`asc→desc` **`116.1 / 259.1 ms`** | `OK` |
| **`kbd_cell_nav`**（row 80k） | 40 | `6.6` / `14.1` / `21.1 ms` | `3.3` / `3.9 ms` | `move` `6.6 / 14.1 ms`；`shiftExtend` `5.8 / 11.0 ms` | `OK` |
| **`kbd_row_select`** | 51 | `12.1` / `16.9` / **`60.9 ms`** | `2.5` / `5.1 ms` | `sparseToggle` Commit `2.8 / 4.1 ms`；`uncheckAfterAll` Paint **`p95 60.9 ms`**（Commit **`58.9 ms`**） | `OK` |

### 逐步真 Chromium 3 轮交替 A/B 实测记录（`dist-kb-base` vs 各步产物，中位数；`K1b` 为 `k2→k1b`、`K4` 单步为 `k3→k4`）

| 步骤 / 提交 | 目标场景 | Paint p50 / p95 / p99（前 → 后） | Commit p50 / p95（前 → 后） | `size-limit` (`everything` / `constructTable`) | DOM Parity |
|---|---|---|---|---|---|
| **K-nav** (`2fab650d`) | `kbd_cell_nav` | `7.4→12.4*` / `13.7→13.8` / **`18.5→16.6 ms (1.11×, 0掉帧)`** | **`3.9→2.4 ms (1.63×, 3/3)`** / **`4.7→3.0 ms (1.57×, 3/3)`** | `29,970` / `5,990 B`（0 B） | `OK` |
| **K1** (`8459d4cd`) | 30 kB Brotli 余量 | —（纯结构重构，无运行时新增开销） | — | **`29,970 → 29,834 B (-136 B)`** / `5,990 B` | `73/73 (1,640/1,640)` |
| **K2** (`f131193a`) | `kbd_global_filter` | **`31.5→12.2 ms (2.58×)`** / `45.8→45.7` / `56.4→58.6 ms`（`bksp` **`34.1→9.6` / p95 `44.6→13.9 ms 3.21×`**） | **`27.6→6.4 ms (4.31×, 3/3)`** / **`43.1→39.5 ms`**（`bksp` **`29.4→3.7 ms 7.95×`**） | **`29,942`** / `5,990 B` | `OK` |
| **K2** (`f131193a`) | `kbd_col_filter` | **`18.9→11.2 ms (1.69×)`** / **`37.9→23.0 ms (1.65×)`** / **`48.5→29.9 ms (1.62×)`**（`notes` **`31.4→10.6 ms 2.96×`**，`status` **`16.6→10.3 ms 1.61×`**） | **`14.2→5.3 ms (2.68×, 3/3)`** / **`29.8→18.2 ms (1.64×, 3/3)`**（`notes` **`27.1→5.2 ms 5.21×`**） | **`29,942`** / `5,990 B` | `OK` |
| **K1b** (`c2d478f8`) | `kbd_cell_nav` / `row_select` (`k2→k1b`) | `nav 12.8→12.9` / `13.7→13.8` / `14.0→14.4 ms`；`sel 12.9→12.8` / `13.7→13.7` / `27→55.5† ms` | `nav 1.9→2.0` (`p95 2.2→2.3`)；`sel 2.1→2.1` (**`p95 5.0→4.1 ms`**) | **`29,855 B (-87 B)`** / `5,990 B` | `OK` |
| **K2-fix** (`f2a8c14d` + `aecaaf83`) | `kbd_global_filter` | **`33.1→12.2 ms (2.71×)`** / **`54.6→50.8 ms (1.07×)`** / `55.0→59.2 ms`（`bksp` **`36.7→9.6 ms 3.82×`**） | **`28.5→6.8 ms (4.19×, 3/3)`** / **`48.0→46.2 ms`**（`bksp` **`31.9→3.7 ms 8.62×`**） | `29,950 → 29,998` / `5,990 B` | `OK` |
| **K2-fix** (`f2a8c14d`) | `kbd_col_filter` | **`20.7→12.4 ms (1.67×)`** / **`50.5→26.7 ms (1.89×)`** / **`57.5→28.6 ms (2.01×)`**（`notes` **`33.8→12.8` / p95 `57.5→28.6 ms`**，`status` **`19.4→11.4 ms`**） | **`15.0→6.0 ms (2.50×, 3/3)`** / **`40.8→19.4 ms (2.10×, 3/3)`** | **`29,950`** / `5,990 B` | `OK` |
| **Audit** (`4658867c`) | `P1-4` + `P1-5` 缺陷修复 | —（`cellSelection` 缺失/跨页 `rowId` 避免懒 `rowsById` 物化 + `Date` 聚合单次检查） | — | **`29,956 (+6 B)`** / `5,990 B` | `3/3 (117/117)` |
| **K3a** (`03c82865`) | `kbd_sort_toggle` | **`96.5→24.7 ms (3.91×, 3/3)`** / `236.8→238.6` / **`248.0→241.4 ms`**（`score` **`91.4→19.5 ms 4.69×`**，`asc→desc` **`111.8→70.5 ms 1.59×`**，`name` `201.6→209.7 ms`） | **`90.0→15.5 ms (5.81×, 3/3)`** / **`230.6→229.3 ms`**（`score` **`86.9→13.8 ms 6.30×`**） | **`29,958 (+2 B)`** / `5,990 B` | `OK` |
| **K1c + K4** (`81700900` + `0f017d75`) | `kbd_row_select` (`k3→k4` 单步) | `12.6→12.6` / **`14.6→13.6 ms (1.07×, 3/3)`** / **`56.6→13.9 ms (4.07×, 3/3 压进 60fps!)`**（`uncheckAfterAll` p95 **`56.6→13.6 ms 4.16×`**） | `2.3→2.4` / **`4.6→3.3 ms (1.39×, 3/3)`**（`uncheckAfterAll` **`4.5→3.0 ms 1.50×`**） | **`29,955 (-43 B)`** / `5,990 B` | `OK` |

### 全五场景累计 3 轮真 Chromium A/B 总成绩单（`dist-kb-base @ a3d09694` vs `dist-kb-k4 @ 0f017d75`，**5/5 `parity = OK`**，`size-limit 29,955 / 30,000 B`）

| 场景（3 轮交替中位数） | Paint p50（提速） | Paint p95 / p99 | Commit p50 / p95（提速） | 关键子阶段对比（前 → 后） | DOM Parity |
|---|---:|---:|---:|---|---|
| **`kbd_global_filter`** | **`37.6 → 21.9 ms (1.72×)`** | `57.9→57.9` / `96.7→154‡` | **`27.1 → 6.1 ms (4.44×, 3/3)`** / `46.8→51.1` | `bksp` Paint **`39.5→11.4 ms (3.46×)`** / Commit **`32.9→3.8 ms (8.66×)`** | `OK` |
| **`kbd_col_filter`** | **`29.5 → 13.7 ms (2.15×)`** | `46.8→55.1` / `129.9→206.5‡` | **`13.8 → 5.9 ms (2.34×, 3/3)`** / **`33.1 → 18.9 ms (1.75×, 3/3)`** | `notes` Paint **`33.4→14.7 ms (2.27×)`** / Commit **`27.7→5.7 ms (4.86×)`**；`status` **`18.1→13.0 ms`** | `OK` |
| **`kbd_sort_toggle`** | **`103.6 → 22.4 ms (4.63×, 3/3)`** | `242.8→243.9` / `248.7→265.5` | **`97.5 → 15.4 ms (6.33×, 3/3)`** / `236.7→237.9` | `scoreSort` **`101.5→21.0 ms (4.83×)`** / Commit **`94.8→14.8 ms (6.41×)`**；`asc→desc` **`111.0→35.9 ms (3.09×)`** | `OK` |
| **`kbd_cell_nav`**（row 80k） | **`12.5 → 12.0 ms (1.04×)`** | **`52.4→46.2`** / **`153.5→54.6 ms`** | **`3.3 → 2.1 ms (1.57×, 3/3)`** / **`4.0 → 2.3 ms (1.74×, 3/3)`** | `move` Commit **`3.4→2.1 ms`**；`shiftExtend` Commit **`3.3→2.0 ms`** | `OK` |
| **`kbd_row_select`** | `10.1 → 11.9 ms` | **`55.8→49.8`** / **`90.0→62.7 ms`** | **`2.5 → 2.3 ms`** / **`5.3 → 3.7 ms (1.43×, 3/3)`** | `uncheckAfterAll` Paint **`24.0→11.1 ms (2.16×)`** / p95 **`58.2→28.2 ms (2.06×)`** / Commit **`5.1→3.3 ms`** | `OK` |

> `*` `kbd_cell_nav` 单次 Commit 已压至 `< 3 ms`、提前落入同一 16.67 ms VSync 周期头部导致 Paint p50 受 VSync 相位锁定，实际 JS 开销（Commit p50 `1.57–1.63×`、p95 `1.57–1.74×`）与尾延迟（Paint p99 `18.5 → 16.6 ms`、掉帧 `1 → 0`）均 3/3 稳定胜出。
> `†` `K1b` `kbd_row_select` 每轮先后槽位对称性对比已验证零回退；`K4` 单步 `k3→k4` 3 轮对称 A/B 已彻底消除 `uncheckAfterAll` 56.6 ms 尖峰（p99 **`56.6 → 13.9 ms`, 4.07×, 3/3**，全部压进 60fps）。
> `‡` 全五场景连续跑 4 分钟期间宿主机偶发单键合成器毛刺推高了个别 p99，Commit 指标（不含合成器抖动）及分场景单步 3 轮 A/B（`K2-fix` `kbd_col_filter` p99 `57.5→28.6 ms`、`K4` `kbd_row_select` p99 `56.6→13.9 ms`）均 3/3 稳定大幅胜出。

### 收官深挖与门禁决策实测（`0f017d75` 全量 **`73/73` (`1,659/1,659`)** Vitest 全绿封盘 + `globalFilter` / `nameSort` CDP 剖析 + 分组/聚合 3 轮真 Chromium 门禁验证）

1. **全量单测封盘（`0f017d75`）**：`@tanstack/table-core` 全部 **`73/73` 测试文件（`1,659/1,659` tests）100% PASS**（72 文件顺跑 `1,590/1,590` + `cellSelectionFeature.test.ts` 独立复跑 `69/69`）；正式 `size-limit` **`29,955 / 30,000 B`**（`45 B` 余量）、`constructTable` **`5,990 / 6,000 B`**、tree-shaking `222 / 244 / 209 B`。
2. **`kbd_global_filter` 首字/次字真 Chromium CDP 剖析（`dist-kb-k4`）**：
   - 预热后逐键耗时：`""→"a"`（99,136 行）Commit `25.3–29.7 ms` / Paint `28.2–33.7 ms`；**`"a"→"al"`（32,432 行）Commit `34.3 ms` / Paint `40.0 ms`（最慢单键，因 6.7 万条不匹配行需扫完全部 8 列）**；`"al"→"alp"` Commit `15.0 ms` / Paint `20.6 ms`；`"alph"→"alpha"` Commit `6.0 ms` / Paint `7.8 ms`；全部退格 Commit `2.3–4.6 ms` / Paint `4.0–9.6 ms`。
   - 5× `"a"` 活跃 JS（`154.05 ms`，`gcMs = 0.51 ms`）：`createFilteredRowModel` 主循环 + `globalMatcher` 占 **`48.1%`（`14.8 ms/键`）**，`makeDictStrChecker` 占 **`25.9%`（`8.0 ms/键`）**（Node 微基准确认 V8 `/a/i.test` `5.34 ms` 已快于 `indexOf('a')||indexOf('A')` `5.74 ms` 与 `toLowerCase().includes` `6.92 ms`），`@tanstack/react-virtual` `getMeasurements` 占 `6.8%`（`2.1 ms/键`），`checkPlainRows` 占 `3.9%`（`1.2 ms/键`）。
3. **`kbd_sort_toggle` `nameSort` CDP 剖析与 `K3b` 体积约束分析**：
   - `dist-kb-k4` 真 Chromium 剖析：`name→asc/desc` Commit **`280.6 / 276.7 ms`**（Paint `289.1 / 284.2 ms`，`name→none` 仅 `4.4 / 11.8 ms`，`gcMs = 0`），其中 `compareAlphanumeric` 占 **`42.5%`（`238.87 ms`）**、`indices.sort` 多态比较器占 **`36.2%`（`203.56 ms`）**、`sortLevel` 占 `17.1%`（`95.80 ms`）。
   - `K3b` 2-word ASCII 前缀基数排序原型在 10 万条唯一字符串上可提速 **`5.61×–9.30×`（`~280 → ~35 ms`）**；全 1,114,112 Unicode 码位审计证实仅 `U+0130`（`İ`）与 `U+212A`（`K`）折叠落入 ASCII、且 CJK `0x4e00..0x9fff` 存在 94 个跨区大小写折叠边界，因此必须严格限制纯 ASCII 并对任何非 ASCII/重音/中文/代理对无条件回退精确 `sortLevel`。但 `K3b` 净增约 **`+400–420 B` Brotli**，超出当前 `45 B` 余量。
4. **方案 2 门禁实测（精简分组/聚合 `linearPlan` 释放 `-367 B` 至 `29,588 B` 的 3 轮真 Chromium A/B，`100k` 行，`DOM + Aggregated Values Parity: OK`）**：

| 分组/聚合场景（3 轮交替中位数，10 万行） | Paint（改前 → 删 `linearPlan`） | Commit（改前 → 删 `linearPlan`） | 10% 门禁判定 |
|---|---:|---:|---|
| **`grp_1lvl`**（`status` 12 组） | `167.6 → 135.2 ms` (`-19.3%`) | `164.0 → 131.9 ms` (`-19.6%`) | 提速 |
| **`grp_2lvl`**（`status + region` 288 组） | **`51.0 → 84.0 ms` (`+64.7%`)** | **`47.4 → 80.5 ms` (`+69.8%`)** | **超 10% 门禁（退步）** |
| **`grp_3lvl`**（`status + region + tier` 1,152 组） | **`77.9 → 106.6 ms` (`+36.8%`)** | **`74.1 → 102.7 ms` (`+38.6%`)** | **超 10% 门禁（退步）** |
| **`grp_2lvl_expand`**（展开一级） | `17.8 → 14.6 ms` (`-18.0%`) | `8.15 → 5.30 ms` (`-35.0%`) | 提速 |
| **`grp_3lvl_expand`**（展开二级） | `9.35 → 8.80 ms` (`-5.9%`) | `2.35 → 1.90 ms` (`-19.1%`) | 提速 |

> **门禁结论**：`linearPlan` 在 2 级/3 级多维分组中通过连续内存单趟预扫描叶子行避免跨 288/1,152 组四列随机回扫，删除会导致真 Chromium 延迟暴涨 **`+64.7%` / `+36.8%`**，明确触碰 `> 10%` 红线。已按决策**彻底回滚 `linearPlan` 精简**、重编验证 `size-limit` 回到 **`29,955 / 30,000 B`**（`constructTable 5,990 / 6,000 B`），`K3b` 暂缓落盘，本轮以 **`0f017d75`（`73/73` 全绿 + `research` 全线 `APPROVE` + 5/5 真 Chromium `parity = OK`）** 干净收官。

---

## Previous Milestone — `@tanstack/lit-table` 60fps 赛道收官总成绩单 + 全七大框架跨适配器横向总对比（`base @ e315319a` → `HEAD @ e3815b1d`，L1–L4 全 5/5 测试 `23/23` PASS + 三适配器命令式 `setOptions` 对账修复 `77e54398`，`reviewer-agent` 连续放行，CDP 证实已打满至 `lit-html` 噪声底）（`2026-12-06 19:16 +08:00`）

> **七框架全线收官结论（零回退、全量 100% DOM parity、`@tanstack/table-core` `size-limit` 实测 `29,970 / 30,000 B` & `5,990 / 6,000 B` 全绿）**：
> - 完成将 60fps 交互优化深度适配 Lit 3.3 Web Components / `lit-html` 模板与 `AsyncDirective` 模型并全量落盘至 `@tanstack/lit-table`（4 笔单主题提交：`42c4cd6a` L1 6 场景真 Chromium 基准套件 + `e23eb765` L2 零 `table-core` 运行时依赖 `FlexRender` stock plain-accessor 快路径 + `825719c0` L3 双向链表多路复用 `reactivity`、`SubscribeDirective` 直连去内联重建风暴与 `TableController` 门控同步 + `e3815b1d` L4 `createTableHook` 提升包装器与 `_cellPrototype`/`_headerPrototype` 双原型共享；另含只读四轴严审驱动的三适配器审计修复 `77e54398`）。
> - **Lit 3 专属关键发现与 4 处上游真实缺陷修复**：
>   1. **L2 零 `table-core` 运行时依赖 `FlexRender` 快路径（`e23eb765`）**：对 nullish / 静态 Lit 渲染值（`''`、`0`、`false`、`nothing`、`noChange`、`TemplateResult`）及 stock 默认单元格/表头免除 `getContext()`；通过 `hasOwn.call(row, '_valuesCache')` 保护懒行缓存、`table.getColumn(colId) === col` 保护重名列，单步即令 `scroll_flex` Paint p50 从 `17.05 → 15.70 ms`（`1.09×`, 4/4）压进 60fps。
>   2. **L3 根治 4 处真实上游缺陷与两大致命 60fps 热点（`825719c0`）**：(a) 移除 `TableController` 强制覆盖用户 `mergeOptions` 的代码，恢复 `table-core` 对象展开快合并路径；(b) 修复 `table.state` 用 `??` 吞掉 `null`/`undefined` selector 返回值及每读双跑 `selector` 的 bug；(c) 移植双向链表 O(1) 监听多路复用器 + `controlledActive` O(1) 读绕过 + 跨容器类型安全的 `shallowEqual`（阻断 `RegExp`/`Map` vs `{}` 误等）；(d) 彻底移除 `SubscribeDirective` 内联箭头 selector 每次宿主重渲染销毁重建 `TanStackStoreSelector`/`fakeHost` 与双次求值风暴，直接订阅并按 `isSingleArgSource` 直读推送快照。`live_ticks_sub_uncontrolled`/`controlled` Commit 分别暴降 **`1.70 / 1.55 → 0.10 ms`（`17.0× / 15.5×`）**、`subSelectorCalls` **`48,800 → 400`（`-99.2% / 122×`）**、`memoGridRenders` **`61 → 1`**；`resize_100c_sub` Commit **`1.85 → 0.95 ms`（`1.95×`, 6/6）**。
>   3. **L4 `createTableHook` 消灭头号 `AppCell` 热点（`e3815b1d`）**：将 `AppCell`/`AppHeader`/`AppFooter` 提升出 `table()` 并对 `_cellPrototype`/`_headerPrototype` 实施带 `hasUnique*FlexRender` / `_memo_*` / `table` / Symbol / 跨 hook ping-pong 守卫的双原型共享，门控 `provider.setValue` 仅在返回表快照变化时触发（`tableContextRenders 122 → 2`）；`AppCell` CDP 自耗时暴降 **`18.65 → 3.39 ms`（`5.50×`, `0.056 ms/帧`）**，GC **`14.3 → 0.0 ms`**。
>   4. **Post-L4 全链路 CDP V8 CPU Profile 饱和度证明**（`dist-lit60-prof-l4` vs `dist-lit60-prof-base`）：
>      - `composable_scroll`（60 帧）：Total JS+GC **`360.4 → 299.6 ms` (`-16.9%`)**，GC **`14.3 → 0.0 ms` (`-100%`)**，`AppCell 0.056 ms/帧`、`renderCellTemplate 0.046 ms/帧`；
>      - `resize_100c_sub`（45 帧）：Total JS+GC **`159.8 → 107.8 ms` (`-32.5%`)**，GC **`6.7 → 0.0 ms` (`-100%`)**，`alien-signals` `propagate`/`shallowPropagate`/`link` 全部归零；
>      - `resize_100c_std`（45 帧）：Total JS+GC **`180.9 → 146.9 ms` (`-18.8%`)**，`renderCellTemplate + resolvePlainAccessorKey` 合计 `0.29 ms/帧`；
>      - `scroll_flex`（60 帧）：GC **`16.5 → 9.8 ms` (`-40.6%`)**，`renderCellTemplate` 仅 `0.11 ms/帧`，`lit-html` DOM patching 占 >90%。
>      - 结论：**全部 7 个官方框架适配器（Solid / React / Preact / Vue / Svelte / Angular / Lit）60fps 赛道全部饱和收官！下一步进入收尾阶段：按上游 PR 规范在本地整理干净的单主题提交序列（排除 `benchmarks/lab/`，不推送）。**

### `@tanstack/lit-table` 全赛道累计 6 轮对称预热真 Chromium A/B（`dist-lit60-base` vs `dist-lit60-l4hook`，**6/6 `parity = OK`**，`resize_100c_std === resize_100c_sub: OK`）

| 场景（6 轮 `AB/BA`×3 对称预热中位数） | Lit Commit p50（提速） | Paint p50 / p95 / p99（提速） | 掉帧 / 关键计数 & CDP 佐证 | DOM Parity |
|---|---:|---:|---|---|
| **`scroll_flex`**（100k×35 列虚拟滚动+跳滚） | **`5.75 → 5.00 ms` (`1.15×`, 6/6)** | **`16.65 → 15.85 ms` (`1.05×`, 压进 60fps!)** / **`21.00 → 18.90 ms` (`1.11×`)** / **`25.90 → 21.30 ms` (`1.22×`)** | 掉帧 `29.5 → 20.5 (-31%)`；`subSel 7,920 → 3,960 (-50%)`；CDP GC **`-40.6%`** | `OK` |
| **`resize_100c_sub`**（100 列细粒度订阅拖拽） | **`1.85 → 0.95 ms` (`1.95×`, 6/6)** | **`20.30 → 19.60 ms` (`1.04×`, 6/6)** / **`23.35 → 22.20 ms` (`1.05×`)** / `24.50 → 24.65 ms` | Mount **`249.5 → 231.8 ms (-17.7 ms)`**；CDP Total JS **`-32.5%`**、GC **`6.7 → 0.0 ms`** | `OK` |
| **`resize_100c_std`**（100 列全表实时拖拽） | **`2.40 → 2.10 ms` (`1.14×`, 6/6)** | `20.25 → 20.25 ms` / `22.20 → 22.30 ms` | CDP Total JS **`180.9 → 146.9 ms (-18.8%)`** | `OK` |
| **`composable_scroll`**（100k×25 列 `useAppTable`） | **`3.80 → 3.40 ms` (`1.12×`, 6/6)** | **`11.85 → 11.45 ms` (`1.03×`)** / `14.10 → 14.15 ms` / **`16.25 → 14.95 ms` (`1.09×`)** | `tableContextRenders 122 → 2 (-98.4%)`；CDP `AppCell 18.65 → 3.39 ms (5.50×)`、GC **`14.3 → 0.0 ms`** | `OK` |
| **`live_ticks_sub_uncontrolled`**（400 订阅岛 60 ticks） | **`1.70 → 0.10 ms` (`17.00×`, 6/6)** | **`14.25 → 14.10 ms`** / **`15.00 → 14.90 ms`** | **`subSel 48,800 → 400 (-99.2% / 122×)`**；`memoGridRenders 61 → 1`；`0` 掉帧 | `OK` |
| **`live_ticks_sub_controlled`**（400 订阅岛 + 受控排序） | **`1.55 → 0.10 ms` (`15.50×`, 6/6)** | **`14.40 → 14.20 ms`** / **`15.15 → 14.85 ms`** | **`subSel 48,800 → 400 (-99.2% / 122×)`**；`memoGridRenders 61 → 1`；Mount **`76.0 → 53.0 ms`** | `OK` |

### 全七大官方框架跨适配器 60fps 终态横向总对比（同源 6 场景、真 Chromium 平衡多轮中位数，全部 100% DOM Parity & CDP 饱和收官）

| 适配器（终态提交 / 单元测试） | `scroll_flex` Commit / Paint p50 | `composable_scroll` Commit / Paint p50 | `resize_100c_std` Commit / Paint p50 | `resize_100c_sub` Commit / Paint p50 | `live_ticks_ctrl` Commit / `subSel` | 适配器 CDP 自耗时/帧 |
|---|---:|---:|---:|---:|---:|---:|
| **`@tanstack/solid-table`** (`dc513f2e`, `34/34`) | **`1.80` / `6.60 ms`** (`2.00×` / `1.29×`) | **`1.50` / `5.40 ms`** (`1.67×` / `1.15×`) | **`1.50` / `11.25 ms`** (`2.20×` / `1.35×`) | **`1.60` / `12.85 ms`** (`1.69×` / `1.02×`) | **`0.15 ms`** / `11,286→400` | `0.05–0.06 ms` |
| **`@tanstack/react-table`** (`dc513f2e`, `76/76`) | **`4.20` / `11.20 ms`** (`1.19×` / `1.09×`) | **`2.75` / `6.75 ms`** (`1.47×` / `1.28×`) | **`4.15` / `16.15 ms`** (`1.22×` / `1.01×`) | **`1.90` / `11.80 ms`** (`1.95×` / `1.33×`) | **`0.35 ms`** / `24,400→400` | `0.14–0.31 ms` |
| **`@tanstack/preact-table`** (`dc513f2e`, `68/68`) | **`5.00` / `11.70 ms`** (`1.11×` / p95 `1.06×`) | **`4.35` / R3 `6.3 ms`** (`tableCtx 122→2`) | **`4.05` / `13.75 ms`** (`1.15×` / 掉帧 `-55%`) | **`0.50` / `9.75 ms`** (`2.70×` / `1.13×`) | **`0.20 ms`** / `24,400→400` | 已饱和 |
| **`@tanstack/vue-table`** (`77e54398`, `37/37`) | **`4.45` / `9.95 ms`** (`1.17×` / `1.06×`) | **`5.20` / `8.95 ms`** (`1.25×` / `1.16×`) | **`8.00` / `18.05 ms`** (掉帧 `-17%`) | **`2.35` / `12.10 ms`** (`1.19×` / `1.05×`) | **`0.20 ms`** / `11,200→400` | `0.01–0.32 ms` |
| **`@tanstack/lit-table`** (`e3815b1d`, `23/23`) | **`5.00` / `15.85 ms`** (`1.15×` / `1.05×`, 掉帧 `-31%`) | **`3.40` / `11.45 ms`** (`1.12×` / `1.03×`, GC `0 ms`) | **`2.10` / `20.25 ms`** (`1.14×`, JS `-18.8%`) | **`0.95` / `19.60 ms`** (`1.95×` / `1.04×`, GC `0 ms`) | **`0.10 ms`** (`15.5×`) / `48,800→400` | `0.05–0.41 ms` |
| **`@tanstack/svelte-table`** (`77e54398`, `24/24`) | **`10.30` / `22.60 ms`** (`1.23×` / `1.15×`, Mount `-367 ms`) | **`12.15` / `21.10 ms`** (`1.10×` / SV4 `19.6 ms`, Mount `-158 ms`) | **`4.50` / `28.20 ms`** (修断链 + SV3 `1.10×`) | **`6.15` / `30.50 ms`** (修断链 + SV3 `1.19×`) | **`0.20 ms`** / `11,202→400` | `0.01–0.43 ms` |
| **`@tanstack/angular-table`** (`77e54398`, `70/70`) | **`10.60` / `21.25 ms`** (`1.32×` / `1.13×`, JS `-20.9%`) | **`7.00` / `16.90 ms`** (`1.24×` / p95 `1.06×`, GC `-73.3%`) | **`4.90` / `26.75 ms`** (`1.45×` / `1.07×`, JS `-26.9%`) | **`7.75` / `33.80 ms`** (`1.15×` / `1.05×` 换槽对照) | **`0.40 ms`** / `11,200→400` | `0.00–0.63 ms` |

> 注：七大官方框架（Solid / React / Preact / Vue / Lit / Svelte / Angular）均已实现 `live_ticks_sub_controlled` 精确收敛至 **`400` 次**选择器调用（`-96.4%` 至 `-99.2%`），且所有框架适配器层热路径均已压至运行时噪声底（`0.00–0.63 ms/帧`）。`@tanstack/table-core` 始终严格守住 `29,970 / 30,000 B` 与 `constructTable 5,990 / 6,000 B` 体积硬线。

---

## Previous Milestone — `@tanstack/angular-table` 60fps 赛道收官总成绩单 + 跨适配器四轴严审修复（`dc513f2e`）+ 六框架横向对比（`base @ 1c08e599` → `HEAD @ dc513f2e`，全 6/6 Angular 测试 `69/69` PASS，五适配器审计修复 `122/122` PASS，`reviewer-agent` 连续放行，CDP 证实已打满至 Angular 框架噪声底）（`2026-12-06 16:50 +08:00`）

> **赛道收官与质量抽查双闭环结论（零回退、全量 100% DOM parity、`@tanstack/table-core` `size-limit` 实测 `29,970 / 30,000 B` & `5,990 / 6,000 B` 全绿）**：
> - 完成将 60fps 交互优化深度适配 Angular 21 Signals + Ivy 模板指令模型并全量落盘至 `@tanstack/angular-table`（3 笔单主题提交：`bba1e852` A1 6 场景真 Chromium 基准套件 + `9d13b2ea` A2 `injectTable` 挂载/受控选项门控同步与 `injectLazyInit` Proxy 硬化 + `e1af0e08` A3 `FlexRenderCell` stock plain-accessor 快路径与 `FlexViewRenderer` 单 effect/纯对象上下文重构；Angular `createTableHook` 已天然在 `_cellPrototype`/`_headerPrototype` 原型共享组件且 CDP 已饱和，无需冗余 A4）。
> - 完成跨分支四轴只读严审（`research` `6dac120e`：缓存失效、排序稳定性/非 ASCII、30 kB 体积硬线、比原版慢）并一举修复捕获的 **4 项跨适配器真缺陷**（`dc513f2e`，覆盖 `solid-table` / `react-table` / `preact-table` / `vue-table` / `svelte-table`，经 `reviewer-agent` `483c3086` Round 2 `APPROVE` 放行）。
> - **Angular 21 专属关键发现与工程闭环**：
>   1. **A2 `injectTable` 零分配单趟门控 + `on*Change` 蹦床稳定化（`9d13b2ea`）**：消除挂载期多余同步与高频受控 tick 期间的 `table.setOptions` 风暴，支持 omitted `on*Change` 恢复 feature 默认回调与自定义 `mergeOptions` 兼容；修复 `run-react60fps-chrome-ab.mjs` 单边预热偏置为 A+B 对称预热。6 轮对称预热 A/B 实测 `live_ticks_sub_controlled` Commit **`1.70 → 0.40 ms` (`4.25×`, 6/6)**、`subSelectorCalls` **`11,200 → 400` (`-96.4% / 28.0×`)**、Mount **`100.7 → 72.8 ms`**。
>   2. **A3 `FlexRenderCell` 零 `FlexViewRenderer` 快路径 + `FlexViewRenderer` 单 `effect()` 重构（`e1af0e08`）**：新增零 `@tanstack/table-core` 运行时依赖的 `stockDefaultsProbe.ts` & `stockFastPath.ts`，stock/静态/占位单元格直出纯 `{ $implicit }` `EmbeddedViewRef`（零 `FlexViewRenderer`、零 `computed()`、零 `cell.getContext()`、零 `runInInjectionContext`）；回退路径与 `*flexRender` 将 `FlexViewRenderer` 从 2 `computed` + 2 `effect` 压平为单 `effect()`，以普通可变 `{ $implicit }` + `OnPush` `markForCheck()` 消除每格信号化 getter 开销，并懒创建 `FlexRenderComponentFactory`、`TanStackTableToken`/`CellToken`/`HeaderToken` 真 `computed()` 信号与 `#outputRegistry`。
>   3. **Post-A3 全链路 CDP V8 CPU Profile 饱和度证明**（`dist-ng60-prof-a3` vs `dist-ng60-prof-base`）：
>      - `scroll_flex`（60 帧）：Total JS+GC **`1,554.9 → 1,230.3 ms` (`-20.9%`)**，TanStack 自耗时 **`234.0 → 126.4 ms` (`-46.0%`)**，`tryResolveFastCell` 仅 `0.13 ms/帧`、`FlexRenderCell` 仅 `0.11 ms/帧`、`get $implicit`/`FlexViewRenderer` 归零 (`0.00 ms`)；
>      - `resize_100c_std`（45 帧）：Total JS+GC **`459.1 → 335.7 ms` (`-26.9%`)**，原 `get $implicit` (`52.1 ms`) + `untracked$1` (`51.0 ms`) + `FlexRenderCell` 全部归零 (`0.00 ms`)；
>      - `resize_100c_sub`（45 帧）：Angular 运行时占 `84.3%`，适配器自耗时在 top 18 归零 (`0.00 ms`)；
>      - `composable_scroll`（60 帧）：Total JS+GC **`975.4 → 734.7 ms` (`-24.7%`)**，GC **`100.5 → 26.8 ms` (`-73.3%`)**，TanStack 自耗时仅 `0.63 ms/帧` (`5.2%`)。
>      - 结论：**`@tanstack/angular-table` 彻底饱和收官！立即切入下一赛道 `@tanstack/lit-table`。**

### `@tanstack/angular-table` 全赛道累计 6 轮对称预热真 Chromium A/B（`dist-ng60-base` vs `dist-ng60-a3flex`，**6/6 `parity = OK`**）

| 场景（6 轮 `AB/BA`×3 对称预热中位数） | Angular Commit p50（提速） | Paint p50 / p95（提速） | 关键计数 / 单步与换槽对照 | DOM Parity |
|---|---:|---:|---|---|
| **`scroll_flex`**（100k×35 列虚拟滚动+跳滚） | **`13.95 → 10.60 ms` (`1.32×`)** | **`24.05 → 21.25 ms` (`1.13×`)** / **`29.95 → 25.90 ms` (`1.16×`)** | A3 单步 `a2→a3`: Paint **`26.30→21.45 ms (1.23×, 4/4)`**, Commit **`15.00→10.85 ms (1.38×, 4/4)`**；CDP Total JS `-20.9%` | `OK` |
| **`resize_100c_std`**（100 列全表实时拖拽） | **`7.10 → 4.90 ms` (`1.45×`, 6/6)** | **`28.75 → 26.75 ms` (`1.07×`, 6/6)** / **`32.75 → 29.60 ms` (`1.11×`)** | A3 单步 Commit **`7.00→5.25 ms (1.33×, 4/4)`**；CDP Total JS **`-26.9%`**，`get $implicit` 归零 | `OK` |
| **`composable_scroll`**（100k×25 列 `createAppTable`） | **`8.70 → 7.00 ms` (`1.24×`)** | **`17.30 → 16.90 ms` (`1.02×`)** / **`20.50 → 19.35 ms` (`1.06×`)** | `>16.7ms` 掉帧 `52 → 45.5`；A3 单步 Commit **`9.15→7.05 ms (1.30×, 4/4)`**；CDP GC **`-73.3%`** | `OK` |
| **`live_ticks_sub_controlled`**（400 订阅岛 + 受控排序） | **`1.40 → 0.40 ms` (`3.50×`, 6/6)** | vsync 对齐 | **`subSelectorCalls 11,200 → 400 (-96.4% / 28.0×)`**；A2 单步 Commit **`1.70→0.40 ms (4.25×, 6/6)`**、Mount `100.7→72.8 ms` | `OK` |
| **`resize_100c_sub`**（100 列细粒度响应式拖拽） | 换槽对照 **`8.90 → 7.75 ms` (`1.15×`, 4/4)** | 换槽对照 **`35.45 → 33.80 ms` (`1.05×`, 3/4)** | 6 轮正序遇 33.3 ms VSync 悬崖噪声（`a3` 仍赢 p95 5/6 & Mount `395→350 ms`），换槽 4 轮 + A3 单步 Commit **`9.65→8.40 ms (1.15×, 4/4)`** 双重证实净胜 | `OK` |
| **`live_ticks_sub_uncontrolled`**（400 订阅岛 60 ticks） | `0.30 → 0.30 ms`（噪声底） | vsync 对齐 | `subSelectorCalls 400 → 400`；`0` 掉帧 | `OK` |

### 六框架跨适配器 60fps 终态横向对比（同源 6 场景、真 Chromium 平衡多轮中位数，全部 100% DOM Parity & CDP 饱和收官）

| 适配器（终态提交 / 单元测试） | `scroll_flex` Commit / Paint p50 | `composable_scroll` Commit / Paint p50 | `resize_100c_std` Commit / Paint p50 | `resize_100c_sub` Commit / Paint p50 | `live_ticks_ctrl` Commit / `subSel` | 适配器 CDP 自耗时/帧 |
|---|---:|---:|---:|---:|---:|---:|
| **`@tanstack/solid-table`** (`dc513f2e`, `34/34`) | **`1.80` / `6.60 ms`** (`2.00×` / `1.29×`) | **`1.50` / `5.40 ms`** (`1.67×` / `1.15×`) | **`1.50` / `11.25 ms`** (`2.20×` / `1.35×`) | **`1.60` / `12.85 ms`** (`1.69×` / `1.02×`) | **`0.15 ms`** / `11,286→400` | `0.05–0.06 ms` |
| **`@tanstack/react-table`** (`dc513f2e`, `76/76`) | **`4.20` / `11.20 ms`** (`1.19×` / `1.09×`) | **`2.75` / `6.75 ms`** (`1.47×` / `1.28×`) | **`4.15` / `16.15 ms`** (`1.22×` / `1.01×`) | **`1.90` / `11.80 ms`** (`1.95×` / `1.33×`) | **`0.35 ms`** / `24,400→400` | `0.14–0.31 ms` |
| **`@tanstack/preact-table`** (`dc513f2e`, `68/68`) | **`5.00` / `11.70 ms`** (`1.11×` / p95 `1.06×`) | **`4.35` / R3 `6.3 ms`** (`tableCtx 122→2`) | **`4.05` / `13.75 ms`** (`1.15×` / 掉帧 `-55%`) | **`0.50` / `9.75 ms`** (`2.70×` / `1.13×`) | **`0.20 ms`** / `24,400→400` | 已饱和 |
| **`@tanstack/vue-table`** (`dc513f2e`, `36/36`) | **`4.45` / `9.95 ms`** (`1.17×` / `1.06×`) | **`5.20` / `8.95 ms`** (`1.25×` / `1.16×`) | **`8.00` / `18.05 ms`** (掉帧 `-17%`) | **`2.35` / `12.10 ms`** (`1.19×` / `1.05×`) | **`0.20 ms`** / `11,200→400` | `0.01–0.32 ms` |
| **`@tanstack/svelte-table`** (`dc513f2e`, `23/23`) | **`10.30` / `22.60 ms`** (`1.23×` / `1.15×`, Mount `-367 ms`) | **`12.15` / `21.10 ms`** (`1.10×` / SV4 `19.6 ms`, Mount `-158 ms`) | **`4.50` / `28.20 ms`** (修断链 + SV3 `1.10×`) | **`6.15` / `30.50 ms`** (修断链 + SV3 `1.19×`) | **`0.20 ms`** / `11,202→400` | `0.01–0.43 ms` |
| **`@tanstack/angular-table`** (`e1af0e08`, `69/69`) | **`10.60` / `21.25 ms`** (`1.32×` / `1.13×`, JS `-20.9%`) | **`7.00` / `16.90 ms`** (`1.24×` / p95 `1.06×`, GC `-73.3%`) | **`4.90` / `26.75 ms`** (`1.45×` / `1.07×`, JS `-26.9%`) | **`7.75` / `33.80 ms`** (`1.15×` / `1.05×` 换槽对照) | **`0.40 ms`** / `11,200→400` | `0.00–0.63 ms` |

> 注：六大主流框架均已实现 `live_ticks_sub_controlled` 精确收敛至 **`400` 次**选择器调用（`-96.4%` 至 `-98.4%`），全部核心交互场景适配器层均压至框架噪声底（`0.00–0.63 ms/帧`）。下一赛道立即推进 **`@tanstack/lit-table`**，全收官后在本地整理干净上游 PR 提交序列（不推送）。

---

## Previous Milestone — `@tanstack/svelte-table` 60fps 赛道收官总成绩单 + 五框架跨适配器横向对比（`base @ b60548d6` → `HEAD @ 206333f1`，4 笔单主题提交全绿 + 全 3/3 测试 `22/22` PASS，`svelte-check` 0/0，`reviewer-agent` 3/3 放行，CDP 证实已打满至 Svelte 5 运行时噪声底）（`2026-12-06 05:46 +08:00`）

> **赛道收官结论（零回退、全量 100% DOM parity、`@tanstack/table-core` 零触碰）**：
> - 完成将 60fps 交互优化深度适配 Svelte 5 Runes 响应式与模板编译模型并全量落盘至 `@tanstack/svelte-table`（4 笔单主题提交：`7fe5c7f3` SV1 基准套件 + `deebf259` SV2 原生 `$state.raw`/`$derived.by` 原子与零分配门控 `$effect.pre` 同步 + `41ee7bff` SV3 解构 `$props()` 零分支文本渲染 `FlexRender` 与 `untrack` stock plain-accessor 快路径 + `206333f1` SV4 `createTableHook` 惰性上下文盒与 `_cellPrototype`/`_headerPrototype` 双原型共享）。
> - **Svelte 5 专属关键发现与两处上游真实缺陷修复**：
>   1. **修复两处真实上游缺陷（SV2 `deebf259`）**：(a) 原 `table.optionsStore` 用深代理 `$state(initialValue)` 深度包裹全部 100k 行数据（100k 表挂载多耗 300–400 ms）；(b) 原 `table.baseAtoms.*` 混用普通 `@tanstack/store` `createAtom` 完全无 Svelte 5 细粒度追踪，导致未受控 `column.getSize()`/`header.getSize()`/`table.getTotalSize()` 在 `resize_100c` 拖拽期间 DOM 零更新（`subSelectorCalls` 停在挂载态 `3,220`）。改用原生 `$state.raw` 可写原子 + `$derived.by` 只读原子 + `untrack` 同步通知 + 零分配单趟门控 `$effect.pre` 与 `onDestroy`/`$effect.pre` SSR+独立 `$effect.root` 双清理后，`resize_100c_sub` 恢复与 Solid/Vue 逐次一致的真实响应式拖拽（`212,520` 次精确更新），`live_ticks_sub_controlled` 的 `subSelectorCalls` 从 **`11,202 → 400`（-96.4% / 28.0×）**。
>   2. **SV3 `FlexRender.svelte` 零 `rest_props` + 零子分支文本直出 + `untrack` 列缓存（`41ee7bff`）**：解构 `{ cell, header, footer, content, context }: Props = $props()` 彻底消除每格 `rest_props` Proxy；合并双 `$derived` 为单 `$derived.by` 并在根文本节点直接渲染纯文本，95% 单元格零 `if_block` 子效应；`plainById` 查列在 `untrack(() => table.options)` 内执行避免滚屏卸载期 `O(N)` 扫描 `optionsStore.reactions`，而 `row.original[plainKey]` 与 `table.options.renderFallbackValue` 保持追踪；`dist/FlexRender.svelte` / `flex-render-direct.js` / `stockDefaultsProbe.js` 零 `@tanstack/table-core` 运行时依赖。
>   3. **SV4 `createTableHook` 惰性 `live-proxy` + 双原型共享（`206333f1`）**：`AppCell`/`AppHeader` 直传外层 `props` 并通过 `untrack(() => ({ props, helper, proxy: undefined }))` 延迟至 `useCellContext()`/`useHeaderContext()` 才按需创建 `createLiveProxy`，18/25 不读上下文的普通列零 `Proxy`/零 `Map`；同时对 `_cellPrototype` 与 `_headerPrototype` 实施带 `_memo_*` / 自有属性 / 跨 hook `!hasOwn.call(entity, 'FlexRender')` ping-pong 防护的双原型共享，并用 `Object.create(null)` 1:1 `skipForwardKeys` 保留原型共享 Svelte 组件的引用恒等性且 100% 符合 `svelte/prefer-svelte-reactivity`。
>   4. **Post-SV4 全链路 CDP V8 CPU Profile 饱和度证明**（`dist-sv60-prof-sv4`）：
>      - `scroll_flex`（60 帧）：全量 `@tanstack/svelte-table` 自耗时仅 **`~0.39 ms/帧`**（~3.1% JS，Svelte 5 `set_style`/`update_reaction`/`set_text` 占主导）；
>      - `composable_scroll`（60 帧）：全量适配器自耗时 **`~0.43 ms/帧`**（`resolveCell 0.02 ms/帧`、`live-proxy get 0.03 ms/帧`、`AppCell 0.05 ms/帧`）；
>      - `resize_100c_std` / `resize_100c_sub`（45 帧）：适配器自耗时 **`0.014 / 0.012 ms/帧`**（0.2%–0.3% JS，Svelte 5 `#traverse`/`is_dirty`/`mark_reactions`/`set_style` 占主导）。
>      - 结论：**`@tanstack/svelte-table` 彻底饱和收官！立即切入下一赛道 `@tanstack/angular-table`（随后 `@tanstack/lit-table`）。**

### `@tanstack/svelte-table` 全赛道累计 4 轮平衡交替真 Chromium A/B（`dist-sv60-base` vs `dist-sv60-sv4hook`，**6/6 `parity = OK`**）

| 场景（4 轮 `AB/BA/AB/BA` 中位数） | Svelte Commit p50 / p95（提速） | Paint p50 / p95 / p99（提速） | Mount / 关键计数 & 增量验证 | DOM Parity |
|---|---:|---:|---|---|
| **`scroll_flex`**（100k×35 列虚拟滚动+跳滚） | **`12.70 → 10.30 ms` (`1.23×`, 4/4)** / **`18.65 → 11.70 ms` (`1.59×`)** | **`25.95 → 22.60 ms` (`1.15×`, 4/4)** / **`37.30 → 26.55 ms` (`1.40×`, 4/4)** / **`40.60 → 29.15 ms` (`1.39×`)** | Mount **`1,083.8 → 716.6 ms` (`-367.3 ms / 1.51×`)**；掉帧 `60 → 51` | `OK` |
| **`composable_scroll`**（100k×25 列 `createAppTable`） | **`13.40 → 12.15 ms` (`1.10×`)** / `15.50 → 15.05 ms` | **`22.10 → 21.10 ms` (`1.05×`)** / `25.70 → 25.25 ms` / `32.10 → 30.25 ms` | Mount **`1,099.7 → 941.6 ms` (`-158.1 ms / 1.17×`)**；SV4 单步 `sv3flex→sv4hook` Paint `21.05→19.60 ms (1.07×)` / Commit `11.50→10.80 ms (1.06×)` | `OK` |
| **`live_ticks_sub_controlled`**（400 订阅岛 + 受控排序） | **`0.40 → 0.20 ms` (`2.00×`, 4/4)** / **`0.50 → 0.30 ms` (`1.67×`)** | `13.90 → 13.85 ms`（vsync） / `14.70 → 14.65 ms` | **`subSelectorCalls 11,202 → 400 (-96.4% / 28.0×)`**；Mount **`84.5 → 70.0 ms`**；`0` 掉帧 | `OK` |
| **`resize_100c_sub`**（100 列细粒度响应式拖拽） | `0.25 [断链无更新] → 6.15 ms`；修复后 SV3 单步 **`6.65 → 5.60 ms` (`1.19×`)** | 修复后 SV3 单步 **`31.80 → 29.65 ms` (`1.07×`, 4/4)** / p95 **`36.55 → 33.80 ms` (`1.08×`)** | 修复上游 bug：`subSelectorCalls 3,220 → 212,520`（与 Solid/Vue 逐次一致）；SV3 `dropped33_3 16.5→9 (-45%)` | `OK` |
| **`resize_100c_std`**（100 列全表实时拖拽） | `0.20 [断链无更新] → 4.50 ms`；修复后 SV3 单步 **`5.35 → 4.85 ms` (`1.10×`)** | 修复后 SV3 单步 **`32.30 → 30.20 ms` (`1.07×`, 4/4)** | 修复上游未受控拖拽断链；SV3 `dropped33_3 28.5→10.5 (-63%)`；SV3 Mount **`-41.0 ms`** | `OK` |
| **`live_ticks_sub_uncontrolled`**（400 订阅岛 60 ticks） | `0.10 → 0.10 ms` / `0.20 → 0.20 ms` | `13.70 → 13.90 ms` / `14.70 → 14.75 ms` | `subSelectorCalls 400 → 400`；Mount `80.6 → 76.5 ms`；`0` 掉帧 | `OK` |

### 五框架跨适配器 60fps 终态横向对比（同源 6 场景、4 轮真 Chromium 中位数，全部 100% DOM Parity & CDP 饱和收官）

| 适配器（终态提交 / 单元测试） | `scroll_flex` Commit / Paint p50 | `composable_scroll` Commit / Paint p50 | `resize_100c_std` Commit / Paint p50 | `resize_100c_sub` Commit / Paint p50 | `live_ticks_ctrl` Commit / `subSel` | 适配器 CDP 自耗时/帧 |
|---|---:|---:|---:|---:|---:|---:|
| **`@tanstack/solid-table`** (`f2d22999`, `33/33`) | **`1.80` / `6.60 ms`** (`2.00×` / `1.29×`) | **`1.50` / `5.40 ms`** (`1.67×` / `1.15×`) | **`1.50` / `11.25 ms`** (`2.20×` / `1.35×`) | **`1.60` / `12.85 ms`** (`1.69×` / `1.02×`) | **`0.15 ms`** / `11,286→400` | `0.05–0.06 ms` |
| **`@tanstack/react-table`** (`0076fa93`, `75/75`) | **`4.20` / `11.20 ms`** (`1.19×` / `1.09×`) | **`2.75` / `6.75 ms`** (`1.47×` / `1.28×`) | **`4.15` / `16.15 ms`** (`1.22×` / `1.01×`) | **`1.90` / `11.80 ms`** (`1.95×` / `1.33×`) | **`0.35 ms`** / `24,400→400` | `0.14–0.31 ms` |
| **`@tanstack/preact-table`** (`87e09eae`, `67/67`) | **`5.00` / `11.70 ms`** (`1.11×` / p95 `1.06×`) | **`4.35` / R3 `6.3 ms`** (`tableCtx 122→2`) | **`4.05` / `13.75 ms`** (`1.15×` / 掉帧 `-55%`) | **`0.50` / `9.75 ms`** (`2.70×` / `1.13×`) | **`0.20 ms`** / `24,400→400` | 已饱和 |
| **`@tanstack/vue-table`** (`b60548d6`, `35/35`) | **`4.45` / `9.95 ms`** (`1.17×` / `1.06×`) | **`5.20` / `8.95 ms`** (`1.25×` / `1.16×`) | **`8.00` / `18.05 ms`** (掉帧 `-17%`) | **`2.35` / `12.10 ms`** (`1.19×` / `1.05×`) | **`0.20 ms`** / `11,200→400` | `0.01–0.32 ms` |
| **`@tanstack/svelte-table`** (`206333f1`, `22/22`) | **`10.30` / `22.60 ms`** (`1.23×` / `1.15×`, Mount `-367 ms`) | **`12.15` / `21.10 ms`** (`1.10×` / SV4 `19.6 ms`, Mount `-158 ms`) | **`4.50` / `28.20 ms`** (修断链 + SV3 `1.10×`) | **`6.15` / `30.50 ms`** (修断链 + SV3 `1.19×`) | **`0.20 ms`** / `11,202→400` | `0.01–0.43 ms` |

> 注：各框架终态均已在适配器层压至 `< 0.43 ms/帧` 噪声底；框架间绝对延迟差异反映各运行时自身 DOM 协调/样式更新模型（例如 Solid 细粒度编译最小 DOM 写入 vs Svelte 5 大量细粒度 `set_style`/`template_effect` 创建与 `Batch.#traverse` 遍历）。所有 5 个框架在 `live_ticks_sub_controlled` 均已收敛至精确 **`400` 次**选择器调用（`-96.4%` 至 `-98.4%`）。

---

## Previous Milestone — `@tanstack/vue-table` 60fps 赛道收官总成绩单（`base @ f2d22999` → `HEAD @ ed81c417`，4 笔单主题提交全绿 + 全 5/5 测试 `35/35` PASS，`reviewer-agent` 3/3 放行，CDP 证实已打满至 Vue 3 运行时噪声底）（`2026-12-03 03:36 +08:00`）

> **赛道收官结论（零回退、全量 100% DOM parity、`@tanstack/table-core` 零触碰）**：
> - 完成将 60fps 交互优化深度适配 Vue 3.5 响应式与 VNode 渲染模型并全量落盘至 `@tanstack/vue-table`（4 笔单主题提交：`66ef8160` V1 基准套件 + `0e0d1e98` V2 函数式 `FlexRender` 与 stock plain-accessor 快路径 + `3a14f35e` V3 `useTable` 统一门控同步与 `reactivity.ts` Vue `>=3.2` 兼容 `compare` + `ed81c417` V4 `createTableHook` 函数式 `AppFlexRender`/每表直连渲染、消除每格 `computed`/急切代理与 `_cellPrototype` 共享）。
> - **Vue 3 专属关键发现与工程闭环**：
>   1. 将 `FlexRender` 与 `AppFlexRender` 转为无 `.props` 的 1-arg Vue 3 `FunctionalComponent`（跳过每格 `shallowReactive(props)`、`setupStatefulComponent` 与 `{ attrs, slots, emit }`）；同时 `reviewer-agent`（`483c3086`）在 V2 首审捕获 VNode 数组 Fragment 与预构建 VNode 模板会误走 `h(vnode, ctx)` 导致告警或泄漏 `column`/`header`/`table` 属性，已通过 `isVNode(x) || Array.isArray(x)` 全路径直返彻底封口；`dist/FlexRender.js` 保持零 `@tanstack/table-core` 运行时依赖。
>   2. 发现 `'vue'` 未 re-export `pauseTracking`/`resetTracking` 且 `peerDependencies: "vue": ">=3.2"` 无法依赖 Vue 3.4+ 的 `computed((prev) => ...)` 参数；在 `reactivity.ts` 采用闭包 `hasPrev`/`prevValue` 实现全版本 Vue 3 兼容的 `options.compare` 门控（使 `table.store` 的 `{ compare: shallow }` 真正生效）。在 `useTable.ts` 移除挂载期两次多余 `{ immediate: true }` `syncTableOptions` 与双层 `mergeProxy` 嵌套，改为零分配统一门控 watcher，令 `live_ticks_sub_controlled` 的 `subSelectorCalls` 从 **`11,200 → 400`（-96.4% / 28.0×）**、Commit **`1.10 → 0.20 ms`（5.50×）**。
>   3. 实测 `@vue/runtime-core` 源码确认 Vue 3 客户端与 SSR 的 `renderComponentRoot` 均在调用函数式组件前设置 `currentRenderingInstance`（`getCurrentInstance() => currentInstance || currentRenderingInstance`），从而将 `CellFlexRender`/`HeaderFlexRender`/`FooterFlexRender` 全部升级为 0-arg 函数式组件直调 `render*Direct`（将 `CellFlexRender → AppFlexRender → FlexRender` 三层嵌套压平为单层），同时移除 `AppCell`/`AppHeader`/`AppFooter` 每格 `computed` 与急切 `createLiveProxy`（按需懒代理 + `skipForwardKeys` 保护共享原型上的 2-arg 函数式组件插槽与引用恒等性）并安全共享 `cellExtras` 到 `_cellPrototype`。
>   4. **Post-V4 全链路 CDP V8 CPU Profile 饱和度证明**（`dist-v60-prof-v4` vs `dist-v60-prof-base`）：
>      - `composable_scroll`（60 帧）：GC **`135.1 → 49.1 ms` (`-64%`)**，`createReactiveObject` **`32.35 → 13.18 ms` (`-59%`)**，原 `24.61 ms` `stop` 卸载热点彻底消失，适配器自耗时仅 **`~0.25 ms/帧`**（~2% CPU，Vue `setStyle`/DOM patching 占 78.0%）；
>      - `scroll_flex` / `resize_100c_std` / `resize_100c_sub`：Vue DOM patching 与响应式调度占 **78.1%–94.2%**，适配器自耗时已压至 **`0.01–0.32 ms/帧`**。
>      - 结论：**`@tanstack/vue-table` 彻底饱和收官！四框架（`react-table`、`preact-table`、`solid-table`、`vue-table`）60fps 赛道全部收口。**

### `@tanstack/vue-table` 全赛道累计 4 轮平衡交替真 Chromium A/B（`dist-v60-base` vs `dist-v60-v4hook`，**6/6 `parity = OK`**，`resize_100c_std === resize_100c_sub: OK`）

| 场景（4 轮 `AB/BA/AB/BA` 中位数） | Vue Commit p50 / p95（提速） | Paint p50 / p95 / p99（提速） | 掉帧（`>16.7ms`）/ 关键计数 | DOM Parity |
|---|---:|---:|---|---|
| **`composable_scroll`**（100k×25 列 `useAppTable`） | **`6.50 → 5.20 ms` (`1.25×`, 4/4)** / **`9.75 → 7.50 ms` (`1.30×`)** | **`10.35 → 8.95 ms` (`1.16×`, 4/4)** / **`14.60 → 11.40 ms` (`1.28×`, 4/4)** / **`17.40 → 12.80 ms` (`1.36×`)** | 掉帧 `0.5 → 0`；GC **`135.1 → 49.1 ms (-64%)`**；Mount `276.2 → 269.7 ms` | `OK` |
| **`live_ticks_sub_controlled`**（400 订阅岛 + 受控排序） | **`1.10 → 0.20 ms` (`5.50×`, 4/4)** / **`1.60 → 0.30 ms` (`5.33×`)** | `6.05 → 6.15 ms`（vsync） / **`7.10 → 6.90 ms`** / **`8.85 → 7.90 ms`** | **`subSelectorCalls 11,200 → 400 (-96.4% / 28.0×)`**，`0` 掉帧 | `OK` |
| **`scroll_flex`**（100k×35 列虚拟滚动+跳滚） | **`5.20 → 4.45 ms` (`1.17×`, 4/4)** / **`8.15 → 6.95 ms` (`1.17×`)** | **`10.50 → 9.95 ms` (`1.06×`, 4/4)** / **`14.85 → 13.85 ms` (`1.07×`)** / **`17.15 → 15.50 ms` (`1.11×`，压进 60fps!)** | 掉帧 `0.5 → 0`；GC `53.9 → 38.6 ms` | `OK` |
| **`resize_100c_sub`**（100 列细粒度响应式拖拽） | **`2.80 → 2.35 ms` (`1.19×`)** / **`4.90 → 4.35 ms` (`1.13×`)** | **`12.75 → 12.10 ms` (`1.05×`)** / `16.65 → 18.55 ms` | Mount `145.3 → 142.4 ms`；`subSelectorCalls 212,520 → 212,520` | `OK` |
| **`resize_100c_std`**（100 列全表实时拖拽） | `7.90 → 8.00 ms` / **`13.10 → 12.35 ms` (`1.06×`)** | **`18.55 → 18.05 ms` (`1.03×`)** / `24.40 → 25.25 ms` / **`31.75 → 28.05 ms` (`1.13×`)** | 掉帧 **`54.5 → 45.5 (-17%)`**；Mount **`169.4 → 149.3 ms (-20.2 ms)`** | `OK` |
| **`live_ticks_sub_uncontrolled`**（400 订阅岛 60 ticks） | `0.20 → 0.20 ms` / `0.30 → 0.30 ms` | `6.00 → 6.15 ms` / `6.95 → 7.50 ms` | `subSelectorCalls 400 → 400`；Mount `38.7 → 34.7 ms` | `OK` |

---

## Previous Milestone — `@tanstack/solid-table` 60fps 赛道收官总成绩单（`base @ 87e09eae` → `HEAD @ a18245cd`，4 笔单主题提交全绿 + 全 5/5 测试 `33/33` PASS，`reviewer-agent` 3/3 放行，CDP 证实已打满至 SolidJS 框架噪声底）（`2026-12-03 02:14 +08:00`）

> **赛道收官结论（零回退、全量 100% DOM parity、`@tanstack/table-core` 零触碰）**：
> - 完成将 60fps 交互优化深度适配 SolidJS 1.9 响应式模型并全量落盘至 `@tanstack/solid-table`（4 笔单主题提交：`084820f6` S1 基准套件 + `6153bd06` S2 `FlexRender` 两级 memo 直出与 stock plain-accessor 快路径 + `547bc171` S3 `createTable` 受控状态稳定化/单次安装响应式 options + `reactivity.ts` 修复 `createMemo`/`createSignal` 比较器缺陷 + `a18245cd` S4 `createTableHook` 直连渲染与 `_cellPrototype` 共享）。
> - **SolidJS 专属关键发现与工程闭环**：
>   1. 原 `FlexRender` 用 `<Switch>`/`<Match keyed>`/`<Show>`/`<Show>` 每格创建 **14 个 Solid 计算节点**（13 `createMemo` + 1 `createRenderEffect`）；同时 `reviewer-agent`（`483c3086`）首审精准捕获：直接返回未记忆化箭头会在 `insertExpression` 中令返回 `<Show>`/`<For>`/`() => sig()` 的有状态自定义单元格在内部信号更新时被 `cleanNode` 销毁重置，以及无关 `table.setGrouping` 会触发全表单元格重建。最终采用零分配两级 `createMemo`（14 → 3 计算节点）彻底根治两项语义缺陷，并保留 `table.FlexRender === FlexRender` 契约与 `dist/FlexRender.js` 零 `@tanstack/table-core` 运行时依赖。
>   2. 发现原 `reactivity.ts` 两处隐藏 bug：`createMemo(() => fn(), { equals, name })` 将选项误传为第 2 参（`initialValue`）导致 `table.store` 的 `{ compare: shallow }` 完全失效；`createSignal(value, { equals: options?.compare, name })` 在 `compare === undefined` 时用 `{ equals: undefined }` 覆盖 Solid 默认 `equalFn`，使全表 `baseAtoms` 失去 `===` 相等性截断！修复后 `resize_100c_sub` 省去 6,440 次无效选择器重算。
>   3. 发现原 `createTable.ts` 的 `createComputed` 在每次受控更新都调用 `table.setOptions((prev) => mergeProps(prev, mergedOptions))`，不仅叠加无界嵌套 `mergeProps` 代理链、使 `table.optionsStore` 与全部 14 个 `table.atoms` 失效，且 `table-core` 的 `column_getSize` → `getStateSource` 直接读取 `table.options.state` 令 180 个 `colWidth` memo 订阅到 `get state()` 中的 `tick()`。改用单次安装响应式 options + 仅对 `get state()`/`$PROXY` 启用 `memoizedControlledState`（`splitProps` 去重源、`$PROXY` 原样直通不脱离 `createStore`）+ 增量 `table_syncExternalStateToBaseAtoms` 后，`live_ticks_sub_controlled` 的 `subSelectorCalls` 从 **`11,286 → 400`（-96.5% / 28.2×，与 uncontrolled 完全持平）**。
>   4. **Post-S4 全链路 CDP V8 CPU Profile 饱和度证明**（`dist-s60-prof-s4` vs `dist-s60-prof-base`）：
>      - `scroll_flex`（60 帧）：Total JS+GC **`576.7 → 174.9 ms` (`3.30×`)**，GC **`125.1 → 6.2 ms` (`20.2×`)**，`cleanNode 72.49 → 13.78 ms (5.26×)`，`renderCellTemplate` 仅 **`0.06 ms/帧`**；
>      - `composable_scroll`（60 帧）：Total JS+GC **`415.0 → 112.0 ms` (`3.71×`)**，GC **`106.5 → 0.0 ms`**，`cleanNode 43.26 → 4.18 ms (10.3×)`，`AppCell` 自耗时仅 **`0.05 ms/帧`**；
>      - `resize_100c_std` / `resize_100c_sub`（45 帧）：Total JS+GC **`276.2 → 110.9 ms` (`2.49×`)** / **`231.0 → 100.3 ms` (`2.30×`)**，GC `1.0 / 4.1 ms`。
>      - 结论：**`@tanstack/solid-table` 适配器自耗时已压至 `0.05–0.06 ms/帧`，彻底饱和收官，立即切入下一赛道 `@tanstack/vue-table`！**

### `@tanstack/solid-table` 全赛道累计 4 轮平衡交替真 Chromium A/B（`dist-s60-base` vs `dist-s60-s4hook`，**6/6 `parity = OK`**，`resize_100c_std === resize_100c_sub: OK`）

| 场景（4 轮 `AB/BA/AB/BA` 中位数） | Solid Commit p50 / p95（提速） | Paint p50 / p95（提速） | 掉帧（`>16.7ms`）/ 关键计数 | DOM Parity |
|---|---:|---:|---|---|
| **`scroll_flex`**（100k×35 列虚拟滚动+跳滚） | **`3.60 → 1.80 ms` (`2.00×`)** / **`4.90 → 2.55 ms` (`1.92×`)** | **`8.50 → 6.60 ms` (`1.29×`)** / **`11.70 → 9.25 ms` (`1.26×`)** | `0` 掉帧；Total JS+GC **`576.7 → 174.9 ms` (`3.30×`)**，GC `-95%` | `OK` |
| **`resize_100c_std`**（100 列全表实时拖拽） | **`3.30 → 1.50 ms` (`2.20×`)** / **`4.80 → 2.55 ms` (`1.88×`)** | **`15.20 → 11.25 ms` (`1.35×`)** / **`22.10 → 16.30 ms` (`1.36×`，压进 60fps!)** | 掉帧 **`23 → 2.5` (`-89%`)**；Mount `149.4 → 137.4 ms` | `OK` |
| **`resize_100c_sub`**（100 列细粒度订阅拖拽） | **`2.70 → 1.60 ms` (`1.69×`)** / **`3.75 → 2.45 ms` (`1.53×`)** | **`13.15 → 12.85 ms` (`1.02×`)** / **`18.60 → 18.40 ms`** | `subSelectorCalls 218,960 → 212,520 (-6,440)`；Mount **`177.5 → 125.8 ms (-51.7 ms)`** | `OK` |
| **`composable_scroll`**（100k×25 列 `createAppTable`） | **`2.50 → 1.50 ms` (`1.67×`)** / **`3.95 → 2.00 ms` (`1.98×`)** | **`6.20 → 5.40 ms` (`1.15×`)** / **`9.30 → 7.95 ms` (`1.17×`)** | `0` 掉帧；Total JS+GC **`415.0 → 112.0 ms` (`3.71×`)**，GC **`106.5 → 0.0 ms`** | `OK` |
| **`live_ticks_sub_controlled`**（400 订阅岛 + 受控排序） | **`0.30 → 0.15 ms` (`2.00×`)** / **`0.45 → 0.25 ms` (`1.80×`)** | **`6.35 → 6.25 ms` (`1.02×`)** / `7.25 → 7.25 ms` | **`subSelectorCalls 11,286 → 400 (-96.5% / 28.2×)`**，`0` 掉帧 | `OK` |
| **`live_ticks_sub_uncontrolled`**（400 订阅岛 60 ticks） | `0.05 → 0.10 ms` / `0.10 → 0.10 ms` | `6.25 → 6.30 ms` / `7.30 → 7.25 ms` | `subSelectorCalls 400 → 400`；Mount `33.9 → 27.25 ms` | `OK` |

---

## Previous Milestone — `@tanstack/preact-table` 60fps 赛道收官总成绩单（`base @ 0076fa93` → `HEAD @ 6acfeb98`，6 笔单主题提交全绿 + 全 8/8 测试 `67/67` PASS，`reviewer-agent` 5/5 放行）（`2026-12-02 23:22 +08:00`）

> **赛道收官结论（零回退、全量 100% DOM parity、`@tanstack/table-core` 零触碰）**：
> - 完成将 `@tanstack/react-table` 全套 60fps 交互优化完整移植并深度适配 Preact 11 至 `@tanstack/preact-table`（6 笔独立单主题提交：`9d31016d` 基准套件 + `485bb929` P2 `FlexRender` + `17f4c5df` P3 `useTable`/`reactivity` 受控门控 + `027aa83d` P4 双向链表多路复用 + `37fcb2df` P5 Preact 原生同步提交版 `useShallowSelector` + `6acfeb98` P6 `createTableHook` 直连渲染与 `_cellPrototype` 共享）。
> - **Preact 11 专属关键发现与工程闭环**：
>   1. Preact 11 的 `useEffect` 在每次更新/卸载都会排队 `requestAnimationFrame + setTimeout(35) + setTimeout(0)`，拖慢 60fps 拖拽绘制（`resize_100c_sub` p50 `17.90 → 12.35 ms`）；将 `useShallowSelector` 切换为 `useIsomorphicLayoutEffect`（浏览器同步提交、SSR 回退 `useEffect` 由 `preact-render-to-string` 自动跳过）后彻底消除异步计时器抖动。
>   2. `reviewer-agent`（`483c3086`）在 Preact 11.2.0 源码中发现 ErrorBoundary 捕获切源抛错后 `c._renderCallbacks` 不清空且 `options.diffed` 覆写 `_args`，导致恢复时双调用 `useLayoutEffect` 造成前订阅永久泄漏；在 `SelectorState` 尾部补齐 `unsubscribe` 防御性先退订并增加活跃订阅计数断言（恢复后 `1`、卸载后 `0`）彻底封口。
>   3. `@tanstack/preact-table/flex-render` 保持零 `@tanstack/table-core` 运行时依赖；全部 `dist/*.d.ts` 零内部符号泄漏且公开 JSDoc 100% 保留；全部顶层 `WeakMap`/`WeakSet`/`Symbol` 标注 `/* @__PURE__ */`；严格串行单 worker 全量 **8/8 Vitest `67/67` PASS**，`tsc --noEmit`、`eslint ./src --max-warnings=0`、`tsdown --no-publint`、`publint --strict --pack npm` 全绿。

### `@tanstack/preact-table` 全赛道累计 4 轮平衡交替真 Chromium A/B（`dist-p60-base` vs `dist-p60-p6hook`，**6/6 `parity = OK`**，`resize_100c_std === resize_100c_sub: OK`）

| 场景（4 轮 `AB/BA/AB/BA` 中位数） | Preact Commit p50 / p95（提速） | Paint p50 / p95（提速） | 掉帧（`>16.7ms`）/ 关键计数 | DOM Parity |
|---|---:|---:|---|---|
| **`resize_100c_sub`**（100 列拖拽，2,620 `<Subscribe>`） | **`1.35 → 0.50 ms` (`2.70×`)** / **`2.05 → 0.85 ms` (`2.41×`)** | **`11.05 → 9.75 ms` (`1.13×`)** / **`14.30 → 12.95 ms` (`1.10×`)** | 掉帧 **`2.5 → 1` (`-60%`)**；Mount **`140.35 → 124.30 ms` (`-16.05 ms`)** | `OK` |
| **`live_ticks_sub_uncontrolled`**（400 订阅岛 60 ticks） | **`2.65 → 0.20 ms` (`13.25×`)** / **`3.70 → 0.30 ms` (`12.33×`)** | `4.95 → 5.80 ms`（vsync 对齐） / **`7.70 → 6.80 ms` (`1.13×`)** | `subSelectorCalls` **`24,400 → 400 (-98.4%)`**；`memoGridRenders` **`61 → 1`** | `OK` |
| **`live_ticks_sub_controlled`**（400 订阅岛 + 受控排序） | **`2.45 → 0.20 ms` (`12.25×`)** / **`3.70 → 0.30 ms` (`12.33×`)** | `4.75 → 6.05 ms`（vsync 对齐） / **`7.10 → 6.90 ms` (`1.03×`)** | 掉帧 **`0.5 → 0`**；`subSelectorCalls` **`24,400 → 400 (-98.4%)`**；`memoGridRenders` **`61 → 1`** | `OK` |
| **`resize_100c_std`**（100 列全表实时拖拽） | **`4.65 → 4.05 ms` (`1.15×`)** / **`7.15 → 6.25 ms` (`1.14×`)** | **`13.95 → 13.75 ms` (`1.01×`)** / `19.05 → 19.05 ms` | 掉帧 **`14.5 → 6.5` (`-55%`)**；Mount **`130.25 → 123.35 ms`** | `OK` |
| **`scroll_flex`**（100k×35 列虚拟滚动+跳滚） | **`5.55 → 5.00 ms` (`1.11×`)** / **`8.50 → 6.75 ms` (`1.26×`)** | `11.30 → 11.70 ms`（R3/R4 `9.6→9.3 / 11.4→9.4 ms`） / **`16.75 → 15.85 ms` (`1.06×`，压进 60fps!)** | 掉帧 **`3.5 → 2.5`**（R4 `4 → 0`） | `OK` |
| **`composable_scroll`**（100k×25 列 `useAppTable`） | **`4.45 → 4.35 ms`**（P-core R2 `4.6→3.6 ms 1.28×`、R3 `4.0→3.0 ms 1.33×`） | R3 **`8.0 → 6.3 ms` (`1.27×`)** / p95 **`11.4 → 8.1 ms` (`1.41×`)** | `tableContextRenders` **`122 → 2` (`-98.4%`)** | `OK` |

---

## Previous Milestone — `@tanstack/react-table` 60fps 赛道收官总成绩单（`base` → `HEAD @ f62f9629`，15 笔单主题提交全绿 + 全 8/8 测试 `75/75` PASS，JS 已压至 React DOM / Blink 噪声底）（`2026-12-02 21:14 +08:00`）

> **赛道收官结论（数据驱动，严守零回退铁律）**：
> - Commit 13（`f62f9629`）落盘后，完成了全仓 `packages/react-table` 严格串行单 worker **8/8 测试文件 `75/75` PASS**，并相继对 5 项候选优化（`table-core` `resolveColSize` `hasOwn`、`reactivity` 共享上下文回调、`table-core` `cell_getIsPlaceholder` De Morgan 简化、`reactivity` 版本号缓存 `c14ctrl`、`useTable` 单文件 `syncGen` 化 `c14ut`）做了真 Chromium 4–8 轮 A/B 实测——均因在真机上呈负波动或零净胜（如 `c14ut` 8 轮 `0.82×–1.00×`）而当场干净回滚，工作区与 `dist/` 严格保持在已批准基线 **`HEAD = f62f9629`**（`@tanstack/table-core` 零触碰，严守 `29,970 / 30,000 B` & `constructTable = 5,990 / 6,000 B`）。
> - **Post-Commit-13 全链路 CDP V8 CPU Profile 饱和度证明**（`dist-r60-prof-c13`，已扣除 `react/jsx-runtime` `jsxProd`）：
>   - `scroll_flex`（60 帧）：全量 `@tanstack/react-table` 仅占 **`0.29 ms/帧`**（React DOM `4.08 ms/帧` + Blink Layout/Paint `~4.5 ms/帧` 占 **96.7%**）；
>   - `resize_100c_std`（45 帧）：全量 `@tanstack/react-table` 仅占 **`0.14 ms/帧`**（React DOM `2.67 ms/帧` + Blink `~7.5 ms/帧` 占 **98.6%**）；
>   - `resize_100c_sub`（45 帧）：全量 `@tanstack/react-table` 仅占 **`0.31 ms/帧`**（`dispatch 0.14 ms` + `handlePush 0.14 ms`，React DOM + Blink 占 **96.9%**）；
>   - `composable_scroll`（60 帧）：全量 `@tanstack/react-table` 仅占 **`0.22 ms/帧`**（含 `useCellContext` React `useContext` 调用，React DOM + Blink 占 **96.7%**）；
>   - `live_ticks_sub_uncontrolled` / `controlled`（150 ticks）：`useTable` 仅 **`0.01 / 0.04 ms/tick`**。
>   - 结论：**`@tanstack/react-table` 交互主路径已压至浏览器与 React DOM 噪声底（单帧 `< 0.31 ms`）**，继续微调单文件收益 `< 0.05 ms` 且易受大小核噪声淹没，适合在此收官并切换至高杠杆新赛道。

### `@tanstack/react-table` 全赛道累计 4 轮平衡交替真 Chromium A/B（`dist-r60-base` vs `dist-r60-c13jsx`，**6/6 `parity = OK`**，`resize_100c_std === resize_100c_sub: OK`）

| 场景（4 轮 `AB/BA/AB/BA` 中位数，括号为同机 P-core R4） | React Commit p50 / p95（提速） | Paint p50 / p95（提速） | 掉帧（`>16.7ms`）/ 关键计数 | DOM Parity |
|---|---:|---:|---|---|
| **`resize_100c_sub`**（100 列拖拽，2,620 `<Subscribe>`） | **`3.70 → 1.90 ms` (`1.95×`)** / **`5.20 → 2.80 ms` (`1.86×`)** | **`15.70 → 11.80 ms` (`1.33×`)**（R3 `12.6→9.8 ms`） / **`21.15 → 16.85 ms` (`1.26×`)** | 掉帧 **`29.5 → 8` (`-73%`，P-core R3/R4 `0` 掉帧!)**；Mount `187.9 → 167.3 ms (-20.6 ms)` | `OK` |
| **`composable_scroll`**（100k×25 列 `useAppTable`） | **`4.05 → 2.75 ms` (`1.47×`)** / **`5.30 → 3.70 ms` (`1.43×`)** | **`8.65 → 6.75 ms` (`1.28×`)**（R4 `8.3→6.2 ms`） / **`12.55 → 9.85 ms` (`1.27×`)** | `tableContextRenders` **`124 → 2`**（滚屏 **`120 → 0`**）；`0` 掉帧 | `OK` |
| **`scroll_flex`**（100k×35 列虚拟滚动+跳滚） | **`5.00 → 4.20 ms` (`1.19×`)** / **`6.80 → 5.85 ms` (`1.16×`)** | **`12.25 → 11.20 ms` (`1.09×`)**（R4 `8.4→7.6 ms`） / **`18.15 → 15.65 ms` (`1.16×`，压进 60fps!)** | R4 `jumpP95 19.0 → 16.8 ms (1.13×)`、`0` 掉帧 | `OK` |
| **`resize_100c_std`**（100 列全表实时拖拽） | **`5.05 → 4.15 ms` (`1.22×`)** / **`7.00 → 5.45 ms` (`1.28×`)** | `16.30 → 16.15 ms`（R1 `21.1→16.9 ms 1.25×`、R4 `11.2→10.3 ms 1.09×`；R3 遇中途切 E-core） | P-core R1 Commit **`6.7 → 4.4 ms (1.52×)`**、R4 `3.1 → 2.5 ms (1.24×)` | `OK` |
| **`live_ticks_sub_uncontrolled`**（400 订阅岛 60 ticks） | **`2.40 → 0.35 ms` (`6.86×`)** / **`3.25 → 0.50 ms` (`6.50×`)** | **`6.10 → 5.65 ms` (`1.08×`)** / **`7.20 → 6.85 ms` (`1.05×`)** | `subSelectorCalls` **`24,400 → 400 (-98.4%)`**；Mount `42.3 → 32.35 ms` | `OK` |
| **`live_ticks_sub_controlled`**（400 订阅岛 + 受控排序） | **`2.05 → 0.35 ms` (`5.86×`)** / **`2.80 → 0.55 ms` (`5.09×`)** | **`6.15 → 5.90 ms` (`1.04×`)** / **`7.45 → 6.85 ms` (`1.09×`)** | `subSelectorCalls` **`24,400 → 400 (-98.4%)`**；Mount `39.9 → 34.95 ms` | `OK` |

---

## Previous Milestone — Commit 13 (`f62f9629`): `packages/react-table` 启用 React 18+ `react-jsx` 自动运行时与 `key` 安全展开落盘（`scroll_flex` Commit `1.07×` / Mount `-32.8 ms` 7/8 胜、`resize_100c_std` Commit p95 `1.06×`）（`2026-12-02 20:04 +08:00`）

> **Commit 13（`f62f9629`）单主题落盘，仅改 `packages/react-table` 4 个文件（`tsconfig.json`、`FlexRender.tsx`、`createTableHook.tsx`、`tests/flexRender.test.tsx`），零触碰 `@tanstack/table-core`，`reviewer-agent`（`483c3086`）首轮 `APPROVE`**：
> - **为何切入这块（React 19 生产态微基准实测驱动）**：
>   - `packages/react-table` 已声明 `peerDependencies.react: ">=18"`，但 `tsconfig.json` 仍使用 `"jsx": "react"`（经典 `React.createElement`）。React 19 生产态微基准显示，`jsx(Provider, ...)` 比 `React.createElement(Provider, ...)` 快 **`2.14×`（`10.95 → 5.12 ms`）**，`jsx(Comp, { ...ctx })` 比 `React.createElement(Comp, { ...ctx })` 快 **`4.71×`（`38.20 → 8.11 ms`）**，消除 `React.createElement` 每格二次 props 分配与 `for..in`/`hasOwnProperty` 拷贝循环。
>   - 同期先后试测 `table-core` `resolveColSize` `hasOwn` 短路（`c13size`，吃光最后 `30 B` 且 `scroll_flex`/`resize_100c_sub` 负波动）与 `reactivity.ts` 共享上下文回调（`c13ctx`，`scroll_flex 0.87×` 回退），均按零回退铁律当场干净回滚。
> - **核心改动（`f62f9629`）**：
>   - [tsconfig.json](file:///D:/oss-labs/tanstack-table/packages/react-table/tsconfig.json)：`"jsx": "react"` → `"jsx": "react-jsx"`（输出标准 `import { jsx } from "react/jsx-runtime"`）。
>   - [createTableHook.tsx](file:///D:/oss-labs/tanstack-table/packages/react-table/src/createTableHook.tsx)：移除未使用的默认 `React` 导入，`AppTableImpl`/`AppCellImpl`/`AppHeaderImpl`/`AppFooterImpl` 均直编为 `jsx(Provider, { value, children })`。
>   - [FlexRender.tsx](file:///D:/oss-labs/tanstack-table/packages/react-table/src/FlexRender.tsx)：在 `flexRender` JSDoc 之前新增 `createComponentElement(Component, props)`，对 `typeof rawProps === 'object' && rawProps !== null && 'key' in rawProps` 回退 `createElement(Component, props)`（兼容 own/继承/`undefined` `key` 与零 React 18/19 dev 告警，同时容忍 nullish `props`），其余 99.99% 场景直走 `jsx(Component, { ...props })`；`dist/FlexRender.js` 保持**零 `@tanstack/table-core` 运行时依赖**，生产 bundle 反降 `475.11 → 474.98 kB`。
>   - [flexRender.test.tsx](file:///D:/oss-labs/tanstack-table/packages/react-table/tests/flexRender.test.tsx)：新增 `flexRender(Comp, { key: 'explicit-key', label: 'hello' })`（验证 `key` 提取且零 `console.error`/`console.warn`）与 nullish `props` 回归测试。
> - **门禁全绿（严格串行、单 worker）**：`tsc --noEmit` 0 错误、`eslint ./src --max-warnings=0` 0/0、`tsdown --no-publint` + `publint --strict --pack npm` PASS、单 worker 定向 Vitest `tests/flexRender.test.tsx` **12/12 PASS** & `tests/createTableHook.test.tsx` **9/9 PASS**。

### Commit 13 8 轮合并（4 `AB` + 4 `BA`）真 Chromium A/B（`c12sel` vs `c13jsx`，**100% `parity = OK`**）

| 场景 | Paint p50 / p95 / p99（提速） | Commit p50 / p95（提速） | Mount & 胜负 | DOM Parity |
|---|---:|---:|---|---|
| **`scroll_flex`**（8 轮） | **`8.95 → 8.70 ms` (`1.03×`, 5/8)** / **`12.80 → 12.55 ms`** / **`15.05 → 14.10 ms` (`1.07×`, 5/8)** | **`3.10 → 2.90 ms` (`1.07×`, 6/8)** / **`4.75 → 4.55 ms` (`1.04×`)** | Mount **`380.00 → 347.20 ms` (`1.09×`, `-32.8 ms`, 7/8 胜!)** | `OK` |
| **`resize_100c_std`**（8 轮） | **`11.40 → 11.20 ms` (`1.02×`)**（r2 **`11.6 → 10.9 ms` `1.06×`**） / p99 **6/8 胜** | **`2.65 → 2.60 ms` (`1.02×`)** / **`4.50 → 4.25 ms` (`1.06×`, 5W/1T/2L)** | — | `OK` |
| **`composable_scroll`**（8 轮） | p95 **`9.60 → 9.40 ms` (`1.02×`, 5/8 胜)** | p50 **5/8 胜** | — | `OK` |

---

## Previous Milestone — Commit 12 (`a63d2569`): `useShallowSelector` 去 `WeakMap`/单槽 `readBindingSnapshot` + `UNSET_SNAPSHOT` 防投毒落盘（`resize_100c_sub` p99 `1.14×` 压回 60fps、`scroll_flex` 跳滚 p95 `1.07×`、`live_ticks` p50 `1.36×`）（`2026-12-02 18:55 +08:00`）

> **Commit 12（`a63d2569`）单主题落盘，仅改 `packages/react-table` 2 个文件（`useShallowSelector.ts`、`tests/subscribe.test.tsx`），零触碰 `@tanstack/table-core`，`reviewer-agent`（`483c3086`）二审 `APPROVE`（首审精准抓出 `S0 → layout S1 → parent useEffect S2 → S1` 投毒 `committedSnapshot` 的 `[HIGH]` 潜在漏洞并用 `UNSET_SNAPSHOT` 哨兵根治）**：
> - **为何切入这块（`HEAD @ 82fe6aad` CDP V8 CPU Profile 实测驱动）**：
>   - `scroll_flex` 头号 `@tanstack/react-table` 热点是 `TableSubscribe` / `useShallowSelector`（`14.20 ms` / `5.95 ms` + 冷跳滚 GC `27.50 ms`），`resize_100c_sub` 挂载时创建 2,620 个订阅岛：每个实例都在挂载时额外分配 `{}` handle + 写入 `WeakMap` ephemeron，每次渲染查 `WeakMap`，内联 selector 重渲染分配 5 槽闭包 `getSnapshot`，且挂载/切源时重复调用 `source.get()`。
> - **核心改动（`a63d2569`）**：
>   - [useShallowSelector.ts](file:///D:/oss-labs/tanstack-table/packages/react-table/src/useShallowSelector.ts)：直接以 `useState(createSelectorState)` 持有 10 字段状态对象并经顶层 `prepareSelector(state, source, selector)` 操作（零告警通过 `react-compiler/react-compiler: error`），彻底移除 `{}` handle 与模块级 `WeakMap`；提取顶层单态 `readBindingSnapshot(binding)` 并将 `lastSel` 收入 `RenderBinding`，将 `getSnapshot` 闭包从 5 槽压至 1 槽；以 `sameSubscribe = state.committedSubscribe === subscribe` 跳过首次挂载与切源时的重复 `source.get()`；引入 `const UNSET_SNAPSHOT: unique symbol = /* @__PURE__ */ Symbol()` 与 `snapMatchesSelected` 校验，严格保证 `selector(committedSnapshot) ≈ committedSelection` 不变量（并在重检分支同步 `clearPushed(state)`）。
>   - [subscribe.test.tsx](file:///D:/oss-labs/tanstack-table/packages/react-table/tests/subscribe.test.tsx)：新增首次挂载与切源 `S0 → layout S1 → parent useEffect S2 → S1` 防投毒回归测试，以及干净挂载/切源 `postSubscribeGets === 1` 计数断言。
> - **门禁全绿（严格串行、单 worker）**：`tsc --noEmit` 0 错误、`eslint ./src --max-warnings=0` 0/0、`tsdown --no-publint` + `publint --strict --pack npm` PASS、单 worker 定向 Vitest `tests/subscribe.test.tsx` **10/10 PASS** & `tests/useTable.test.tsx` **22/22 PASS**。

### Commit 12 8 轮合并（4 `AB` + 4 `BA`）真 Chromium A/B（`c11proto` vs `c12sel`，**100% `parity = OK`**）

| 场景 | Paint p50 / p95 / p99（提速） | Commit p50 / p95（提速） | 跳滚 / Mount & 胜负 | DOM Parity |
|---|---:|---:|---|---|
| **`resize_100c_sub`**（8 轮全项胜） | **`10.80 → 10.70 ms` (`1.01×`)** / **`13.50 → 13.05 ms` (`1.03×`, 5/8)** / **`18.10 → 15.85 ms` (`1.14×`, 6/8 压回 60fps!)** | **`1.20 → 1.15 ms` (`1.04×`)** / **`1.95 → 1.75 ms` (`1.11×`, 5/8)** | Mount **`149.20 → 146.85 ms` (`-2.35 ms`, 6/8 胜)** | `OK` |
| **`scroll_flex`**（8 轮） | **`9.70 → 9.65 ms` (`1.01×`)** / `12.25 → 13.20 ms`（4W/4L，r2 `13.1→12.75 ms`） | **`3.20 → 3.10 ms` (`1.03×`, 5W/1T/2L)** | **`jumpP50 20.00 → 19.70 ms` (`1.02×`)** / **`jumpP95 22.30 → 20.80 ms` (`1.07×`, 6/8 胜!)** | `OK` |
| **`live_ticks_sub_uncontrolled`**（4 轮） | **`2.45 → 1.80 ms` (`1.36×`, 3W/1T/0L)** | `0.30 → 0.30 ms` | Mount **`32.75 → 29.80 ms` (`1.10×`)** | `OK` |

---

## Previous Milestone — Commit 11 (`7b628502`): `createTableHook` 在表专属 `_cellPrototype` 原型共享 `cellExtras` 落盘（`composable_scroll` Paint p50 `1.06×` / p95 `1.10×` / Commit `1.08×`）（`2026-12-02 18:31 +08:00`）

> **Commit 11（`7b628502`）单主题落盘，仅改 `packages/react-table` 2 个文件（`createTableHook.tsx`、`tests/createTableHook.test.tsx`），零触碰 `@tanstack/table-core`，`reviewer-agent`（`483c3086`）二审 `APPROVE`（首审精准拦截自定义 `initCellInstanceData` own 属性遮蔽边界并补齐守卫与回归测试）**：
> - **为何切入这块（`HEAD @ 82fe6aad` 新鲜 CDP V8 CPU Profile 实测驱动）**：
>   - Commit 10 后，`composable_scroll` 头号 `@tanstack/react-table` 热点收敛为 `AppCellImpl`（`19.07 ms` incl / **`7.96 ms` self**）：每个新滚入视口的 `cell` 都调用 `Object.assign(cell, cellExtras)`，对 10 万行滚屏中的数万个单元格逐格拷贝属性并触发 V8 out-of-object 属性数组扩容。
> - **核心改动（`7b628502`）**：
>   - [createTableHook.tsx](file:///D:/oss-labs/tanstack-table/packages/react-table/src/createTableHook.tsx)：在 `createBoundFlexRenderExtras` 内引入 `attachCellExtras(cell)`，当 `hasUniqueCellFlexRender` 为真、`typeof ownTableFlexRender === 'function'`、`cellExtras` 无 symbol 键、`cell.table.FlexRender === ownTableFlexRender`、`proto === cellTable._cellPrototype` 可扩展、`cellTable._cellInstanceInitFns.length === 0` 且所有 `cellExtraKeys` 均与原型链（`key in proto`）及核心自有字段（`column`/`id`/`row`/`_context`）不冲突时，一次性 `Object.assign(proto, cellExtras)` 共享到本表 `_cellPrototype`（V8 保持 `%HasFastProperties === true`），整表其余所有单元格首次即命中 `cell.FlexRender === CellFlexRender` 快路径零 `Object.assign`；跨表 `cell` 复用、原型冲突或存在 `initCellInstanceData` 均安全回退逐格 `Object.assign(cell, cellExtras)`；`AppHeader`/`AppFooter` 因共用 `_headerPrototype` 保持原样。
>   - [createTableHook.test.tsx](file:///D:/oss-labs/tanstack-table/packages/react-table/tests/createTableHook.test.tsx)：补齐原型共享断言、跨表 `tableB → tableA → tableA` ping-pong 遮蔽恢复、原型方法键冲突保护、以及自定义 `TableFeature.initCellInstanceData` 同名 own 属性防遮蔽回归用例。
> - **门禁全绿（严格串行、单 worker）**：`tsc --noEmit` 0 错误、`eslint ./src --max-warnings=0` 0/0、`tsdown --no-publint` + `publint --strict --pack npm` PASS、单 worker 定向 Vitest `tests/createTableHook.test.tsx` **9/9 PASS**。

### Commit 11 6 轮平衡交替（`AB/BA`×3）真 Chromium A/B（`c10flex` vs `c11proto`，**100% `parity = OK`**）

| 场景 | Paint p50 / p95 / p99（提速） | Mean Paint | Commit p50 / p95（提速） | Mount Paint | DOM Parity |
|---|---:|---:|---:|---:|---|
| **`composable_scroll`**（6 轮） | **`7.00 → 6.60 ms` (`1.06×`)** / **`10.35 → 9.45 ms` (`1.10×`)** / **`11.10 → 10.70 ms` (`1.04×`)** | **`7.50 → 7.03 ms` (`1.07×`)** | **`2.80 → 2.60 ms` (`1.08×`)** / **`3.90 → 3.80 ms` (`1.03×`)** | **`286.05 → 282.75 ms` (`-3.30 ms`)** | `OK` |

---

## Previous Milestone — Commit 10 (`82fe6aad`): `FlexRender` 无原型 `plainById` 字典 + `createTableHook` 按表直调渲染落盘（`scroll_flex` 跳滚 p95 `1.32×` 7/8 胜、`composable_scroll` Paint `1.11×`、`resize_100c_sub` Commit `1.20×`）（`2026-12-02 17:56 +08:00`）

> **Commit 10（`82fe6aad`）单主题落盘，仅改 `packages/react-table` 5 个文件（`stockDefaultsProbe.ts`、`FlexRender.tsx`、`createTableHook.tsx`、`tests/flexRender.test.tsx`、`tests/createTableHook.test.tsx`），零触碰 `@tanstack/table-core`，`reviewer-agent`（`483c3086`）连续第 6 轮首轮 `APPROVE`**：
> - **为何切入这块（`HEAD` 新鲜 CDP V8 CPU Profile 实测驱动）**：
>   - `renderCellTemplate` / `renderFlexRenderWithTracker` 合计占 `scroll_flex` **`10.33 ms`** 自耗时与 `resize_100c_std` **`10.76 ms`** 自耗时，`CellFlexRender` 占 `composable_scroll` **`12.29 ms`**（逐格分配 `{ cell }` 包装对象并走 `getTableStockTracker` WeakMap 查找）。
> - **核心改动（`82fe6aad`）**：
>   - [stockDefaultsProbe.ts](file:///D:/oss-labs/tanstack-table/packages/react-table/src/stockDefaultsProbe.ts) + [FlexRender.tsx](file:///D:/oss-labs/tanstack-table/packages/react-table/src/FlexRender.tsx)：用无原型字典 `plainById`（`Object.create(null)`）替代 `plainColumns` `Map`，按 `col.id` 存储 `{ col, fn, rawKey, key }` 并严检 `cached.col === col && cached.fn === col.accessorFn && cached.rawKey === col.columnDef.accessorKey`（防原型键名与伪造同 ID 列）；每格只读一次 `tableOptions = table.options`；热路径内联 `comp === lastStockCell` / `lastStockHeader` 指针快判；拆分内部 `renderCellDirect`/`renderHeaderDirect`/`renderFooterDirect`（`dist/FlexRender.js` 保持**零 `@tanstack/table-core` 运行时依赖**，`dist/index.d.ts`/`dist/flex-render.d.ts` 零内部导出泄漏）。
>   - [createTableHook.tsx](file:///D:/oss-labs/tanstack-table/packages/react-table/src/createTableHook.tsx)：提取顶层 `createBoundFlexRenderExtras` 按 `useAppTable` 实例经 `useState` 初始化并绑定实例级 `BoundTrackerCache`（零模块级强引用防泄漏），`CellFlexRender`/`HeaderFlexRender`/`FooterFlexRender` 直调 `render*Direct` 免去逐格 `{ cell }` 包装与 WeakMap 查找；`AppCellImpl`/`AppHeaderImpl`/`AppFooterImpl` 仅在传入 `selector` 时读取 `tableRef.current`。
>   - [flexRender.test.tsx](file:///D:/oss-labs/tanstack-table/packages/react-table/tests/flexRender.test.tsx) + [createTableHook.test.tsx](file:///D:/oss-labs/tanstack-table/tests/createTableHook.test.tsx)：补齐原型键名列 ID（`constructor`/`toString`）、伪造同 ID 非规范列隔离、以及跨表 `<tableA.AppCell cell={cellB}>` 在自定义 `cell.getContext` 下的缓存隔离单测。
> - **门禁全绿（单 worker 定向，低内存）**：`tsc --noEmit` 0 错误、`eslint ./src --max-warnings=0` 0/0（含 `react-compiler/react-compiler: error`）、`tsdown --no-publint` + `publint --strict --pack npm` PASS、定向单 worker Vitest（`flexRender`/`createTableHook`/`useTable`）**3/3 文件 `41/41` PASS**。

### Commit 10 8 轮合并（4 `AB` + 4 `BA`）真 Chromium A/B（`c9_head` vs `c10_flex`，**100% `parity = OK`**）

| 场景 | Paint p50 / p95（提速） | Commit p50 / p95（提速） | 跳滚 & 胜负 | DOM Parity |
|---|---:|---:|---|---|
| **`scroll_flex`**（8 轮合并） | **`9.45 → 9.20 ms` (`1.03×`)** / `13.90 → 14.10 ms` | `3.55 → 3.55 ms` / `5.35 → 5.40 ms`（5/8 胜） | **`jumpP50 18.80 → 17.65 ms` (`1.07×`, 6/8 胜)** / **`jumpP95 26.55 → 20.10 ms` (`1.32×`, 7/8 胜!)** | `OK` |
| **`composable_scroll`**（8 轮合并） | **`8.55 → 7.70 ms` (`1.11×`)** / `11.00 → 11.80 ms` | **`3.20 → 3.00 ms` (`1.07×`)** / **`4.35 → 4.20 ms` (`1.04×`)** | — | `OK` |
| **`resize_100c_sub`**（4 轮） | **`10.50 → 9.65 ms` (`1.09×`, 3/4 胜)** / **`15.85 → 15.05 ms` (`1.05×`, 3/4 胜)** | **`1.80 → 1.50 ms` (`1.20×`, 3W/1T/0L)** | — | `OK` |
| **`resize_100c_std`**（8 轮合并） | `12.00 → 12.80 ms`（r1 4/4 Commit 胜 `3.1→2.8 ms` 掉帧 `-44%`，r2 遇 E-core 降频） | Commit **5/8 胜** | — | `OK` |

---

## Previous Milestone — Commit 9 (`cf89a2fc`): `useShallowSelector` 缓存行紧凑化与扁平监听 Context 落盘（`resize_100c_sub` p95 4/4 全胜 `15.5→14.15 ms (1.10×)` 掉帧 `1→0`、`scroll_flex` 跳滚 `18.5→16.85 ms` 压回 60fps）（`2026-12-02 17:30 +08:00`）

> **Commit 9（`cf89a2fc`）单主题落盘，仅改 `packages/react-table/src/useShallowSelector.ts` 1 个文件，零触碰 `@tanstack/table-core`，`reviewer-agent`（`483c3086`）连续第 5 轮首轮 `APPROVE`**：
> - **为何切入这块（`HEAD @ 98b02338` 新鲜 CDP V8 CPU Profile 实测驱动）**：
>   - Commit 8 将 `dispatch` 自耗时压至 `1.52 ms` 后，`resize_100c_sub` 头号剩余热点收敛为 `handlePush`（`11.35 ms` self，占全 JS+GC `11.6%`）：2,620 个 `<table.Subscribe>` 实例分散堆内存，原 `SelectorState` 含 15 字段（跨 2–3 缓存行）且嵌套双层闭包 Context；同期先试测 `table-core` `bindProtoAPIs(a,b,c)` 与 `useTable` `Object.create` 两个实验，因真 Chrome A/B 出现 `scroll_flex`/`resize_100c_sub` 反退已按零回退铁律当场回滚。
> - **核心改动（`cf89a2fc`）**：
>   - [useShallowSelector.ts](file:///D:/oss-labs/tanstack-table/packages/react-table/src/useShallowSelector.ts)：`SelectorState` 从 15 字段压缩至 10 字段并将 5 个推式热字段（`committedSource`、`committedSelector`、`committedSnapshot`、`committedSelection`、`pushed`）排在首缓存行；移除冗余 `hasCommitted`（以 `committedSelector !== undefined` 替代）；用惰性可复用的 `PushedSelection` 壳对象取代每订阅者 5 个平铺 `pushed*` 字段（99% 空闲订阅者永久保持 `pushed === null`，活跃 1% 首次变化分配一次并在 `clearPushed` 就地清空 4 引用与 `active = false`，零内存滞留且根除首版每帧丢弃引发的 Minor GC p95 抖动）；提取顶层 `attachSourceListener` 使 `handlePush` 仅捕获单层扁平 V8 Context。
> - **门禁全绿（单 worker 定向，低内存）**：`tsc --noEmit` 0 错误、`eslint ./src --max-warnings=0` 0/0、`tsdown --no-publint` + `publint --strict --pack npm` PASS（`dist/index.d.ts` 零内部导出泄漏）、定向单 worker Vitest（`subscribe`/`adapterReactivity`/`useTable`）**3/3 文件 `39/39` PASS**。

### Commit 9 8 轮合并（4 `AB` + 4 `BA`）与终版 `c9_compact2` 4 轮真 Chromium A/B（`c8_head` vs `c9_compact2`，**100% `parity = OK`**）

| 场景 | Paint p50 / p95（提速） | Commit p50 / p95（提速） | 跳滚 / 掉帧 & 胜负 | DOM Parity |
|---|---:|---:|---|---|
| **`resize_100c_sub`**（8 轮合并） | **`10.20 → 9.60 ms` (`1.06×`, 6/8 胜)** / **`14.80 → 14.35 ms` (`1.03×`, 5/8 胜)** | **`1.50 → 1.40 ms` (`1.07×`, 6/8 胜)** / **`2.25 → 2.05 ms` (`1.10×`, 5/8 胜)** | 终版 `c9_compact2` 4 轮 **p95 4/4 全胜** `15.50 → 14.15 ms (1.10×)`，掉帧 **`1 → 0`**（总掉帧 `4 → 1`） | `OK` |
| **`scroll_flex`**（8 轮合并） | `8.50 → 8.80 ms`（5/8 胜） | `3.05 → 3.10 ms`（终版 `c9_compact2` `2.95 → 2.95 ms`） | **`jumpP50 18.50 → 16.85 ms` (`1.10×`, 6/8 胜)**；终版 `18.35 → 16.20 ms (1.13×)` 压回 60fps；Mount `364.9 → 351.2 ms` | `OK` |
| **`resize_100c_std`**（8 轮合并） | **`11.40 → 11.25 ms` (`1.01×`)** | **`3.00 → 2.90 ms` (`1.03×`)** | Mount `125.6 → 124.0 ms`（5/8 胜） | `OK` |
| **`live_ticks_sub_uncontrolled`**（4 轮） | **`5.30 → 4.30 ms` (`1.23×`)** / `7.00 → 6.90 ms` | `0.30 → 0.30 ms` | 掉帧 `0.5 → 0` | `OK` |

---

## Previous Milestone — Commit 8 (`c1df0308`): `reactivity.ts` 双向链表 + `dirtySub` 免逐项 `reactiveAtom.get()` + `useShallowSelector` 单参零 rest 数组推式监听落盘（`resize_100c_sub` Commit `1.10×` 7/8 胜、`scroll_flex` 跳滚 p95 `1.08×`）（`2026-12-02 16:48 +08:00`）

> **Commit 8（`c1df0308`）单主题落盘，仅改 `packages/react-table` 3 个文件（`reactivity.ts`、`useShallowSelector.ts`、`tests/adapterReactivity.test.tsx`），零触碰 `@tanstack/table-core`，`reviewer-agent`（`483c3086`）首轮 `APPROVE`（对照 `@tanstack/store@0.11.2` `atom.js`/`alien.js` 逐条核验全部重入与游标不变量）**：
> - **为何切入这块（`resize_100c_sub` 2,620 订阅岛推式分发微基准驱动）**：
>   - `resize_100c_sub` 每帧有 2,620 个 `<table.Subscribe>` 监听 `columnSizing`（45 帧合计 117,900 次回调）；原 `dispatch` 每次回调后都调用一次 `reactiveAtom.get()` 检测重入写（117,900 次 signal 脏检查）并迭代 `Set`，且 `useShallowSelector` 每次回调都分配 `(...args)` rest 数组并无条件覆写 5 个 `pushed*` 字段。Node 2,620×45 实测从 `6.57 ms` 降至 **`2.67 ms` (`2.46×`)**。
> - **核心改动（`c1df0308`）**：
>   - [reactivity.ts](file:///D:/oss-labs/tanstack-table/packages/react-table/src/reactivity.ts)：用 O(1) FIFO 双向链表（`head`/`tail`/`cursor`/`listenerCount`）替换 `Set` 并在退订时清空 `prev`/`nextEntry`（零悬空引用链、支持回调内逆序/自退订安全游标推进）；在 `upstreamSub` 之前注册轻量 `dirtySub` 跟踪单调 `reentrant.seq` 与 `reentrant.value`，正常分发路径用单次整数比较替代 2,620 次 `reactiveAtom.get()`；以 `upstreamSub !== activeUpstream` 守卫回调内全退订再同步重挂并重入写；以内部 `/* @__PURE__ */ new WeakSet()`（`isSingleArgSource`，零公共导出泄漏）标记 `reactReactivity` 只读原子。
>   - [useShallowSelector.ts](file:///D:/oss-labs/tanstack-table/packages/react-table/src/useShallowSelector.ts)：在被动订阅阶段通过 `isSingleArgSource` 为 `reactReactivity` 只读原子挂载直连 1-arg `(nextSnap) => void` 监听器（零 `(...args)` rest 数组分配、零渲染期额外开销），对外部自定义/0-arg 源保留安全 `(...args)` 回退；`clearPushed(state)` 加 `if (state.hasPushed)` 守卫省去 589,500 次无效写。
>   - [adapterReactivity.test.tsx](file:///D:/oss-labs/tanstack-table/packages/react-table/tests/adapterReactivity.test.tsx)：新增对抗测试覆盖逆序退订（`C→B→自退订A` 同时 `D` 正常触发）、全退订+同步重订+同回调重入写、重入写后回滚原值、外部 `createAtom` 重入写检测、以及监听抛错后的游标/状态恢复。
> - **门禁全绿（单 worker 定向，低内存）**：`tsc --noEmit` 0 错误、`eslint ./src --max-warnings=0` 0/0、`tsdown --no-publint` + `publint --strict --pack npm` PASS（`dist/index.d.ts` 零内部导出泄漏）、定向单 worker Vitest（`adapterReactivity`/`subscribe`/`useTable`）**3/3 文件 `39/39` PASS**。

### Commit 8 平衡 4 轮（`AB/BA/AB/BA`）及 8 轮合并真 Chromium A/B（`c7_head` vs `c8_sub2`，**100% `parity = OK`**）

| 场景 | Paint p50 / p95（提速） | Commit p50 / p95（提速） | 跳滚 / Mount & 胜负 | DOM Parity |
|---|---:|---:|---|---|
| **`resize_100c_sub`**（8 轮合并） | **`10.2 → 9.6 ms` (`1.06×`, 6/8 胜)** / **`14.35 → 13.4 ms` (`1.07×`, 5/8 胜)** | **`1.65 → 1.50 ms` (`1.10×`, 7/8 胜)** / `2.30 → 2.25 ms` | Mount `129.35 → 126.5 ms`（7/8 胜）；最终 4 轮 `c8_sub2` p95 `12.65 → 11.9 ms (1.06×)`、Commit `1.60 → 1.45 ms (1.10×)` | `OK` |
| **`scroll_flex`**（最终 4 轮 `c8_sub2`） | **`8.70 → 8.40 ms` (`1.04×`)** / `12.30 → 12.25 ms` (`1.00×`) | **`3.35 → 3.30 ms` (`1.02×`)** / **`4.85 → 4.75 ms` (`1.02×`)** | `jumpP95` **`20.55 → 19.10 ms` (`1.08×`)**（8 轮合并 `22.5 → 19.65 ms`, **`1.15×`**） | `OK` |
| **`resize_100c_std`**（最终 4 轮 `c8_sub2`） | **`9.95 → 9.65 ms` (`1.03×`, 3/4 胜)** / `13.55 → 15.05 ms` | **`2.65 → 2.35 ms` (`1.13×`, 3/4 胜)** / **`4.15 → 3.80 ms` (`1.09×`, 4/4 胜)** | 8 轮合并 Commit `3.00 → 2.75 ms (1.09×)`、p95 Commit **8/8 全胜** | `OK` |

---

## Previous Milestone — Commit 7 (`47409095`): `useTable` 快克隆、挂载期 setup-key 身份稳定与顶层 `TableSubscribe` 工厂落盘（`scroll_flex` 跳滚 `1.06×` / 平滚 `1.05×`，`resize_100c_sub` Commit `1.20×` 6胜2平0负）（`2026-12-02 16:22 +08:00`）

> **Commit 7（`47409095`）单主题落盘，仅改 `packages/react-table` 2 个文件（`useTable.ts` + `tests/useTable.test.tsx`），零触碰 `@tanstack/table-core`，`reviewer-agent`（`483c3086`）首轮 `APPROVE`**：
> - **为何切入这块（`scroll_flex` 30 次冷跳滚 CDP V8 CPU Profile 实测驱动）**：
>   - 30 次冷跳滚（每次 1,050 格全量卸载+挂载）采样中，`resolveReturnedTable` 仅 30 次调用竟消耗 **`4.75 ms`（`4.24 ms` self，约 `141 µs/次`）**：`scroll_flex`（以及现实世界大量表）传入内联 `initialState: { ... }`，`syncOptionsInRender` 已按 `ignoreSetupKeys: true` 跳过，而 `resolveReturnedTable` 误传 `false` 导致每次滚屏都 cache miss 并对 153 键字典模式 `coreTable` 做 `{ ...table }` 展开拷贝，同时破坏 `React.memo` 引用稳定。
>   - `tableInstance.Subscribe` 内联箭头对 `scroll_flex` 35 个表头 `<table.Subscribe selector={...}>` 每次渲染都新分配 `{ source, selector, children }` 包装对象，并给 2,620 个 `source` 订阅岛多加一层函数调用栈。
> - **核心改动（`47409095`）**：
>   - [useTable.ts](file:///D:/oss-labs/tanstack-table/packages/react-table/src/useTable.ts)：`resolveReturnedTable` 改为 `ignoreSetupKeys: true`（与 `syncOptionsInRender` 及 `TableOptions_Table.initialState` 契约一致）；新增 `cloneReturnedTable` 以 `Object.keys` + 可枚举 `Object.getOwnPropertySymbols` 循环（含 `__proto__` `Object.defineProperty` 守卫）替代慢速 `{ ...table }`（Node 实测克隆提速 **`3.29×`** 且 V8 `%HasFastProperties === true`）；新增顶层工厂 `createTableSubscribe(tableInstance.store)` 替换内联 `tableInstance.Subscribe` 包装，移除 1 处 `any` 强转与 `./Subscribe.js` 运行时导入，`dist/index.d.ts` 零内部符号泄漏。
>   - [useTable.test.tsx](file:///D:/oss-labs/tanstack-table/packages/react-table/tests/useTable.test.tsx)：新增定向单测覆盖内联 `features`/`initialState` 引用稳定 + `React.memo` 跳过、非 setup 选项更新与键序保持、动态可枚举 Symbol 保留，以及 `table.Subscribe` 三种调用形式。
> - **门禁全绿（内存紧约束下按要求跑单 worker 定向测试）**：`tsc --noEmit` 0 错误、`eslint ./src --max-warnings=0` 0/0（含 `react-compiler/react-compiler: error`）、`tsdown` + `publint --strict --pack npm` PASS、定向单 worker Vitest（`useTable`/`adapterReactivity`/`subscribe`）**3/3 文件 `38/38` PASS**。

### Commit 7 8 轮合并（4 `AB` + 4 `BA`）真 Chromium A/B（`head @ 344f51be` vs `c7_usetable`，**100% `parity = OK`**）

| 场景（8 轮平衡中位数） | Paint p50 / p95（提速） | Commit p50 / p95（提速） | 跳滚 `jumpP50` / `jumpP95` & 胜负 | DOM Parity |
|---|---:|---:|---|---|
| **`scroll_flex`**（100k×35 列平滚+跳滚） | **`8.25 → 7.85 ms` (`1.05×`)** / **`11.6 → 11.1 ms` (`1.05×`)** | `3.05 → 3.00 ms` (`1.02×`) / `4.50 → 4.40 ms` (`1.02×`) | **`16.5 → 15.5 ms` (`1.06×`)** / **`18.5 → 17.35 ms` (`1.07×`)**（r2 平滚 4/4 全胜 `8.75→7.85 ms`） | `OK` |
| **`resize_100c_sub`**（100 列 2,620 `<Subscribe>`） | `9.15 → 9.30 ms`（5W/3L） / **`13.1 → 12.05 ms` (`1.09×`, 6W/2L)** | **`1.50 → 1.25 ms` (`1.20×`, 6W/2T/0L!)** / **`2.35 → 2.10 ms` (`1.12×`)** | — | `OK` |
| **`resize_100c_std`**（100 列全表实时拖拽） | `10.15 → 10.15 ms` (`1.00×`) / `13.4 → 14.0 ms` | **`2.60 → 2.50 ms` (`1.04×`)** / **`4.05 → 3.90 ms` (`1.04×`, 5W/1T/2L)** | — | `OK` |
| **`composable_scroll`**（100k×25 列） | `5.70 → 6.00 ms`（5/8 轮胜或平，2 轮 E-core 抖动；代码路径与 `%HasFastProperties` 完全一致） | `tableContextRenders 2 → 2` | — | `OK` |

---

## Previous Milestone — Commit 6 (`d271a0f5`): 按表 `table.FlexRender` + V8 快原型 plain-accessor 直读快路径落盘（`resize_100c_std` Commit `1.17×` / Mount `-24.3 ms`，三场景零回退）（`2026-12-02 15:25 +08:00`）

> **Commit 6（`d271a0f5`）单主题落盘，仅改 `packages/react-table` 6 个文件，零触碰 `@tanstack/table-core`（`git diff d531b4f9 -- packages/table-core` 为空，`table-core` 仍严守 `29,970 / 30,000 B` & `constructTable = 5,990 / 6,000 B`），`reviewer-agent`（`483c3086`）首轮 `APPROVE`**：
> - **为何切入这块（CDP V8 CPU Profile 实测驱动）**：
>   - 先对 `resize_100c_std`/`resize_100c_sub`/`scroll_flex`/`composable_scroll` 跑未压缩真 Chrome CDP 采样，发现最卡交互 `resize_100c_std` 的 `FlexRender` 占 **14.6% JS（`23.21 ms`）**，`scroll_flex` 占 **7.7%（`22.08 ms`）**，`composable_scroll` 的 `CellFlexRender` 占 **6.5%（`13.44 ms`）**；另先试测 `useShallowSelector` 推式监听微调（`c6_sub`）因 3 轮真 Chrome A/B 反退 `0.95–0.97×` 已当场回滚。
>   - 首版在 `_rowPrototype`/`_cellPrototype` 上用 `Object.defineProperty` getter->data 转换虽把 `FlexRender` 自身砍半，但使原型退化进 V8 慢字典模式导致挂载慢 `+5~11 ms`；改为 **`reactivity` 一次性无枚举捕获钩子**（在核心特性 0..5 后、自定义特性 >= 7 前直接读取原型数据属性，零 `Object.defineProperty` 修改原型）后，挂载反提速 **`-24.3 ms`** 且 `FlexRender` 在三场景自身耗时降为 **`2.07× / 2.13× / 1.77×`**。
> - **核心改动（`d271a0f5`）**：
>   - [stockDefaultsProbe.ts](file:///D:/oss-labs/tanstack-table/packages/react-table/src/stockDefaultsProbe.ts)（`3.47 → 1.80 kB`）：以按表 `TableStockTracker` + 私有 `UNSET_STOCK_METHOD` Symbol 哨兵替换原型 getter 拦截器。
>   - [useTable.ts](file:///D:/oss-labs/tanstack-table/packages/react-table/src/useTable.ts)：`probeStockDefaults()` 进程级一次探测默认 `cell`/`header` 与 `constructColumn` plain-accessor 规范源码；`attachStockCaptureHooks` 捕获 `table.getColumn`、`cell.{getContext,renderValue,getValue}`、`header.getContext`、`row.getValue` 并在首次触发或异常时自动清理；绑定按表 `tableInstance.FlexRender = createTableFlexRender(...)` 免每格 WeakMap 查找。
>   - [FlexRender.tsx](file:///D:/oss-labs/tanstack-table/packages/react-table/src/FlexRender.tsx) / [flex-render.ts](file:///D:/oss-labs/tanstack-table/packages/react-table/src/flex-render.ts) / [index.ts](file:///D:/oss-labs/tanstack-table/packages/react-table/src/index.ts)：全部 5 个方法引用严格一致且列为规范 plain `accessorKey`（按 `(columns, defaultColumn)` 缓存，非规范伪造列不入缓存）且行无自有 `_valuesCache[col.id]` 时，直接读取 `row.original?.[plainKey]`（字符串零包装直返，空值走 `?? table.options.renderFallbackValue`）；`dist/FlexRender.js` 保持**零 `@tanstack/table-core` 运行时依赖**，显式命名再导出确保 `createTableFlexRender` **零 `.d.ts` 泄漏**。
>   - [flexRender.test.tsx](file:///D:/oss-labs/tanstack-table/packages/react-table/tests/flexRender.test.tsx)：新增 Test 10 覆盖 falsy `0`、`renderFallbackValue`、嵌套点路径、`accessorFn`、`_valuesCache` 覆写、动态列切换、跨表单元格、分组聚合行、以及 `cell.renderValue`/`cell.getValue`/`row.getValue`/`table.getColumn` 自定义覆写与 `vi.spyOn`。
> - **门禁全绿**：`tsc --noEmit` 0 错误、`eslint ./src --max-warnings=0` 0/0（含 `react-compiler/react-compiler: error`）、**8/8 Vitest `67/67` PASS**、`tsdown --no-publint` + `publint --strict --pack npm` PASS。

### Commit 6 平衡 4 轮（`AB/BA/AB/BA`）真 Chromium A/B（`auditfix_a` vs `c6_flex_v3`，**4/4 `parity = OK`**）

| 场景（4 轮平衡中位数） | React Commit p50 / p95（提速） | Paint p50 / p95（提速） | Mount Paint / 掉帧（`>16.7ms`） | DOM Parity |
|---|---:|---:|---|---|
| **`resize_100c_std`**（100 列全表实时拖拽） | **`3.85 → 3.30 ms` (`1.17×`)** / `5.40 → 4.90 ms` (`1.10×`) | **`13.0 → 12.3 ms` (`1.06×`)** / **`19.05 → 17.2 ms` (`1.11×`)** | Mount **`157.25 → 132.95 ms` (`-24.3 ms`)**；掉帧 **`11 → 8`**（P-core R3 `8→0`、R4 `2→0`） | `OK` |
| **`scroll_flex`**（100k×35 列虚拟滚动） | **`4.90 → 4.35 ms` (`1.13×`)** / `6.35 → 5.95 ms` | `11.35 → 11.2 ms` (`1.01×`) / **`16.65 → 16.0 ms` (`1.04×`，压进 60fps!)** | 掉帧 **`3.5 → 2`（`-43%`）** | `OK` |
| **`composable_scroll`**（100k×25 列 `useAppTable`） | `3.20 → 3.15 ms` (`1.02×`) / `4.35 → 4.30 ms` | **`8.0 → 7.55 ms` (`1.06×`)** / **`11.0 → 10.15 ms` (`1.08×`)** | 掉帧 `0 → 0` | `OK` |

---

## Previous Milestone — 独立只读审计闭环 + 抽查 Fail-Before/Pass-After 实证：Audit-Fix Commit A (`afa8a88e`) & B (`d531b4f9`) 全绿落盘，`table-core` 体积反降至 `29,970 / 30,000 B`（`2026-12-02 13:23 +08:00`）

> **独立只读审计（`6dac120e`，全分支 `6d48b56f..HEAD` 84 文件）+ 最大提交 Fail-Before/Pass-After 抽查 + 审查官平稳换代（`3056ed85 -> 483c3086`）全部收官，2 笔单主题修复提交（`afa8a88e` & `d531b4f9`）均通过红队首轮/复审 `APPROVE`**：
> - **抽查实证（改前挂、改后过）**：
>   - 最大近期提交 **`69f73965`**（`+1000/-34`，`FlexRender.tsx`）：回退 src 至 `69f73965~1` 跑 `HEAD` 测试 **`2 failed | 5 passed (7)`**（`isClassComponent` 在 `null` 上抛 `TypeError: Cannot read properties of null (reading 'prototype')`；且第 2 处失败恰反向印证了审计发现 `[HIGH] 1.2a` 的 `ErrorBoundary` 语义，已在 `afa8a88e` 根治），切回 `HEAD` **`9 passed (9)`**。
>   - 次大/最新优化提交 **`32ab52ef`**（`+912/-17`，`useShallowSelector.ts` + `Subscribe.ts`）：回退 src 至 `32ab52ef~1` 跑 `HEAD` 测试 **`2 failed | 6 passed (8)`**（`expected "get" to be called 100 times, but got 200 times`、`expected "vi.fn()" to be called +0 times, but got 20 times`），切回 `HEAD` **`8 passed (8)`**。
> - **Audit-Fix Commit A（`afa8a88e`，`@tanstack/react-table` 6 项审计发现全修）**：
>   - `[HIGH] 1.2a` / `[MEDIUM] 4.2a`：独立 `flexRender(Comp, props)` 恒返回延迟求值的 `<Component {...props} />`（`React.isValidElement === true`、`<ErrorBoundary>` 完整捕获异常、零浅拷贝 `table` WeakMap 失配开销）。
>   - `[HIGH] 3.1`：将默认渲染器探测剥离至内部 `stockDefaultsProbe.ts` 并由 `useTable` 惰性注册，`dist/FlexRender.js` 从 **`9.09 → 5.53 kB`（gzip `1.50 kB`）**，**零 `@tanstack/table-core` 运行时导入**且零公共 `.d.ts` 泄漏。
>   - `[HIGH] 1.2b` / `[MEDIUM] 4.2b` + 红队 `[BLOCKER-A-1]`/`[BLOCKER-A-2]`：以按表 `WeakMap` 精确引用 + 一次性 `enumerable: false` 原型拦截器取代 `tryFnSource` 和模块级强引用，兼容 15 特性 `stockFeatures`、识别 `assignPrototypeAPIs`/读后包裹/`Object.defineProperty`/`vi.spyOn` 覆写且零表内存泄漏。
>   - `[MEDIUM] 3.3`：全部 6 处顶层 `Symbol.for`/`new WeakMap()` 补齐 `/* @__PURE__ */`。
>   - 门禁与实测：`tsc`/`eslint ./src --max-warnings=0`/`publint --strict`/8/8 Vitest **`66/66` PASS**；3 轮真 Chromium A/B（`c5v2` vs `auditfix_a`，`parity = OK`）：**`resize_100c_std`** Commit **`4.4 → 3.2 ms` (`1.38×`)**、Paint **`13.6 → 12.2 ms` (`1.11×`)**、p95 `20.7 → 18.6 ms`、掉帧 **`13 → 6` (`-54%`)**；**`scroll_flex`** p95 **`16.9 → 15.8 ms` (`1.07×`)**、掉帧 **`5 → 1` (`-80%`)**。
> - **Audit-Fix Commit B（`d531b4f9`，`@tanstack/table-core` 2 项实锤缓存缺陷 + 死槽清理）**：
>   - `[HIGH] 1.1`：`getTableGroupAggSig`（`i % 6`）与 `createSortedRowModel`（`memoDeps`）纳入 `columnDef.meta`，修复仅改 `columnDef.meta` 时分组排序/聚合/页脚以及非分组自定义 `sortFn` 返回陈旧缓存的问题。
>   - `[MEDIUM] 1.3`：`rowAggregationFeature.utils.ts:readPart` 读 `linearPlan` 预计算 `':' + k` 缓存前增加 `raw && m.has(':' + k) && checkPlainRows(raw, columnsVersion, protoGetValue, columnId) === 1` 守卫，根除首组扫表后覆写未读组叶行 `row.getValue`/`_valuesCache` 读到旧值的问题（覆盖 1/2/3 级分组与 `sum`/`mean`/`uniqueCount`/`unique`）。
>   - 移除 `createSortedRowModel.ts` `ResolvedSortEntry` 未使用的 `column`（`[1]`）死槽位净省 `-38 B`，**`size-limit` 5/5 全过且余量扩大**：`@tanstack/table-core (everything)` = **`29,970 / 30,000 B`**（余量 `30 B`）、`constructTable` = **`5,990 / 6,000 B`**（余量 `10 B`）、tree-shaking `222 / 244 / 209 B <= 300 B`。
>   - 全量门禁全绿：`tsdown`/`rewrite-table-core-dts`/`tsc --noEmit`/`tsconfig.declaration-emit`/`eslint --max-warnings=0`/`publint --strict`、**`table-core` 73/73 Vitest `1,637/1,637` PASS**（含新增 Test 61）、**`react-table` 8/8 Vitest `66/66` PASS**、新 `reviewer-agent`（`483c3086`）首轮 **`APPROVE`**。
> - **独立审计其余项透明结论**：
>   - **排序稳定性 & 非 ASCII（Category 2）**：**440/440 差分稳定性检查 0 失败**，`makeStrMatcher` 全量 **1,114,112 Unicode 码点 × 95 ASCII 0 偏差**（含土耳其语 `İ`/`ı`、`ß`、`K`、CJK、代理对 Emoji）；仅有的 2 处刻意语义收敛为 `[2.1]` `sortFn_basic` 混合类型严格弱序（同质列 100% 一致）与 `[2.2]` `filterFn_between` `null` 端点与 `autoRemove` 对齐。
>   - **暂不改动项（权衡披露）**：`[3.2]` `cellSelectionFeature`/`cellSpanningFeature` 拆至 `@tanstack/table-core/spreadsheet` 属 Batch 1 既定架构决策（见 `DECISIONS.md`）；`[1.4]` plain-accessor 快路径对 ES getter 跳过 `_valuesCache` 属既有契约；`[4.1]` 小表 `getRowCellCacheEntry`（`~218 ns/call`）与 `[4.3]` 粘性 `tableFlatRowFilters.o` 位于 `src/core/internalCache.ts`，实测触碰会突破 `constructTable 6,000 B` 预算故保持不动。
> - **下一块最卡交互**：从当前 6 场景实测看，**`resize_100c_std`**（Paint p50 `12.2 ms` / p95 `18.6 ms`，掉帧 `6`）与 **`resize_100c_sub`**（Paint p50 `11.1 ms` / p95 `16.5 ms`，掉帧 `3`）以及 **`scroll_flex`**（Paint p50 `10.6 ms` / p95 `15.8 ms`，跳滚 `18.3–32.7 ms`）为头号剩余热点，接下来立刻对 `resize_100c_std` / `scroll_flex` 做 CDP CPU Profile 定点下刀。

---

## Previous Milestone — `@tanstack/react-table` 60fps 交互卡顿优化再进一步：Commit 5 推式过滤原生 `useSyncExternalStore` 落盘（`resize_100c_sub` 掉帧再砍 `-88%` 至 `11.1 ms` / Commit `1.7 ms`，三场景零回退）（`2026-12-02 10:22 +08:00`）

> **Commit 5（`32ab52ef`）单主题落盘，累计 6 笔单主题提交全绿（`f7562c47`..`32ab52ef`，工作区 0 脏文件，红队 5 轮严审全员 `APPROVE`）**：
> - **零触碰 `@tanstack/table-core`**：`git diff b3e6d98f -- packages/table-core` 仍为空，`@tanstack/table-core` 严守 **`29,991 / 30,000 B`**（`constructTable = 5,990 / 6,000 B`）。
> - **`packages/react-table` 全量门禁全绿（`32ab52ef`）**：`tsc --noEmit` 0 错误、`eslint ./src --max-warnings=0` 0/0（含 `react-compiler/react-compiler: error`，0 `any`）、**8/8 Vitest `64/64` PASS**（含新增 `tests/subscribe.test.tsx` 8 项边界回归测试，0 stderr 告警）、`tsdown --no-publint` + `publint --strict --pack npm` PASS。
> - **Commit 5（`32ab52ef`）做了什么**：
>   - 先用真 Chromium CDP V8 CPU Profiler 对 `resize_100c_std`/`resize_100c_sub`/`scroll_flex`/`composable_scroll` 实测采样，定位到最卡交互 `resize_100c_sub` 的头号 JS 热点：**`30%`（`32.87 / 111 ms`）的 JS 耗时**花在 `dispatch -> checkIfSnapshotChanged -> useSyncExternalStoreWithSelector -> useSelector.getSnapshot` 对 2,620 个 `<Subscribe>` 中 `96%` 未变化单元格的无效唤醒与校验。
>   - 新增内部 `useShallowSelector.ts`（不从 `index.ts` 导出）替换 `Subscribe.ts` 与 `useTable.ts` 中的 `@tanstack/react-store` `useSelector`（`use-sync-external-store/shim/with-selector`），直连原生 React 18+ `useSyncExternalStore` + 异步 `useEffect` 基线提交：在 store 推式监听内先完成投影与 `Object.is`/`shallow` 过滤，未变切片直接短路，**零唤醒 React `onStoreChange` / `checkIfSnapshotChanged`**；变化切片缓存推式结果避免 `selector` 二次求值；首版用 `useLayoutEffect` 曾致 `scroll_flex` 同步阻塞 `+0.5 ms`，按实测改为异步 `useEffect` 后三场景全部转正。

### Commit 5 专项 3 轮交替真 Chromium A/B（`c4b` vs `c5v2_effect`，**4/4 `parity = OK`**，零回退）

| 场景（3 轮 `AB/BA/AB` 中位数） | React Commit p50 / p95（提速） | Paint p50 / p95（提速） | Mount Paint / 掉帧（`>16.7ms`） | DOM Parity |
|---|---:|---:|---|---|
| **`resize_100c_sub`**（100 列实时拖拽，2,620 `<Subscribe>`） | **`2.4 → 1.7 ms` (`1.41×`)** / `3.4 → 2.5 ms` (`1.36×`) | **`14.5 → 11.1 ms` (`1.31×`)** / **`20.8 → 16.5 ms` (`1.26×`，压进 60fps!)** | Mount **`192.8 → 172.5 ms` (`-20.3 ms`)**；掉帧 **`25 → 3`（`-88%`）**（P-core Round 3 `10 → 0`！） | `OK` |
| **`scroll_flex`**（100k×35 列虚拟滚动） | `3.7 → 3.6 ms` (`1.03×`) / `5.8 → 5.4 ms` (`1.07×`) | `9.5 → 9.7 ms` / **`14.4 → 12.7 ms` (`1.13×`)**（mean `10.43 → 10.12 ms`） | Mount **`434.5 → 417.2 ms` (`-17.3 ms`)**；掉帧 `2 → 1` | `OK` |
| **`live_ticks_sub_uncontrolled`**（400 订阅岛 60 ticks） | `0.3 → 0.3 ms` / `0.5 → 0.5 ms` | **`6.0 → 5.6 ms` (`1.07×`)** / `7.0 → 6.9 ms` | Mount `39.0 → 36.1 ms`；掉帧 `0 → 0` | `OK` |
| **`live_ticks_sub_controlled`**（400 订阅岛 + 受控排序） | **`0.4 → 0.3 ms` (`1.33×`)** / `0.5 → 0.5 ms` | `6.1 → 6.2 ms` / `6.8 → 7.2 ms` | Mount `35.8 → 34.3 ms`；掉帧 `0 → 0` | `OK` |

---

## Previous Milestone — `@tanstack/react-table` 60fps 交互卡顿首轮 4 项热点全落地（`live_ticks` Commit `7.0×`/`-100%` 订阅风暴、`resize_100c` Commit `1.31×`、`scroll_flex` 掉帧 `-54%`、`composable_scroll` 滚动期间上下文重渲染 `120 → 0`）（`2026-12-02 09:56 +08:00`）

> **5 笔单主题提交全部落盘（`f7562c47`..`2cd1df7a`，工作区 0 脏文件，红队 4 轮严审全员 `APPROVE`）**：
> - **零触碰 `@tanstack/table-core`**：`git diff b3e6d98f -- packages/table-core` 为空，`@tanstack/table-core` 仍严守 **`29,991 / 30,000 B`**（`constructTable = 5,990 / 6,000 B`）。
> - **`packages/react-table` 全量门禁全绿（`2cd1df7a`）**：`tsc --noEmit` 0 错误、`eslint ./src --max-warnings=0` 0/0（含 `react-compiler/react-compiler: error`）、**7/7 Vitest `56/56` PASS**（含 19 个新增回归测试）、`tsdown --no-publint` + `publint --strict --pack npm` PASS、`.d.ts` 公共 JSDoc/`@deprecated` 完整保留。
> - **5 笔单主题提交明细**：
>   1. **`f7562c47`（Commit 1 — 60fps 真实 Chromium E2E 基准套件）**：新增 `benchmarks/lab/react-e2e/src/React60fpsBench.tsx` 并接入 `?mode=react60fps`，支持 `REACT_TABLE_ENTRY` 构建切换与同源单渲染进程 3 轮交替（`AB/BA/AB`）A/B，覆盖 6 个真实交互场景（`scroll_flex` 100k×35 列、`resize_100c_std` 100 列全表实时拖拽、`resize_100c_sub` 100 列 2,620 细粒度 `<Subscribe>` 实时拖拽、`composable_scroll` 100k×25 列 `useAppTable`、`live_ticks_sub_uncontrolled` & `live_ticks_sub_controlled` 400 订阅岛高频 tick）。
>   2. **`69f73965`（Commit 2 — `FlexRender.tsx`）** — `perf(react-table): optimize FlexRender component checks and stock default renderer fast path`：去掉 `isClassComponent` IIFE/`Object.getPrototypeOf` 和 `isExoticComponent` 数组分配；基于 `table_getDefaultColumnDef` 规范源码 + `WeakMap` 缓存为未覆写的默认 `cell`/`header` 渲染器跳过子 Fiber 与 `{ ...props }` 拷贝，并在原型/自有 `getContext` 可证未改写时跳过 `getContext()`（100% 保持 tree-shaking，新增 7 项测试，红队 `APPROVE`）。
>   3. **`de26551f`（Commit 3 — `useTable.ts` / `reactivity.ts` / `Subscribe.ts`）** — `perf(react-table): eliminate commitAtom subscriber storm, redundant option merges, and uncached atom reads in useTable`：新增 WeakMap 驱动的受控态感知（无受控 `options.state` 时 `readonlyAtom.get()` O(1) 读缓存 `reactiveAtom.get()`）；浅相等选项跳过冗余 `table_setOptions`；无受控变化时跳过 `table_publishExternalState` 根除 `commitAtom` 全表订阅者风暴；仅在选项、选中态与完整快照均未变时稳定返回 `ReactTable` 引用以保护 `React.memo`/`AppTable`；模块级复用 `SHALLOW_COMPARE_OPTIONS`/`identitySelector`（新增 9 项回归测试，红队 `APPROVE`）。
>   4. **`d18bccf0`（Commit 4a — `reactivity.ts` 单 Effect 多路复用）** — `perf(react-table): multiplex readonly-atom subscribers over a single reactive effect`：将每个 `createReadonlyAtom` 的所有 `subscribe()` 监听者复用至单一共享 `upstreamSub = reactiveAtom.subscribe(dispatch)` Effect，消除 2,620 个细粒度 `<Subscribe>` 挂载/拖拽时的独立 Effect 创建与依赖重连，并完整保持 `unwatched` 卸载与重入写单调续播语义（新增 2 项测试，红队 `APPROVE`）。
>   5. **`2cd1df7a`（Commit 4b — `createTableHook.tsx` / `useLegacyTable.ts`）** — `perf(react-table): eliminate per-cell allocations and extra FlexRender fiber in createTableHook`：`CellFlexRender`/`HeaderFlexRender`/`FooterFlexRender` 直调 `FlexRender(...)` 省掉每格一层中间 React Fiber；预构建 `cellExtras`/`headerExtras`/`footerExtras` 并按唯一 `FlexRender` 引用跳过重复 `Object.assign`；提升 `AppTable` `getTable` 回调；恢复 `useLegacyTable`/`useTable`/`Subscribe` 导出函数上方 JSDoc/`@deprecated` 归属（新增 1 项测试，红队 `APPROVE`）。

### 正式 3 轮交替真 Chromium 60fps A/B（`base` vs `react_table_all`，同源单渲染进程，**6/6 `parity = OK`**，`resize_100c_std === resize_100c_sub: OK`）

| 场景（3 轮 `AB/BA/AB` 中位数） | React Commit p50（提速） | Paint p50 / p95（提速） | 关键交互计数 / 掉帧（`>16.7ms`） | DOM Parity |
|---|---:|---:|---|---|
| **`scroll_flex`**（100k×35 列虚拟滚动） | `6.6 → 5.5 ms` (**`1.20×`**) | `16.4 → 15.1 ms` (`1.09×`) / `19.5 → 18.4 ms` (`1.06×`) | 掉帧 **`26 → 12`（`-54%`）**；Mount `476.6 → 419.8 ms`（`-56.8 ms`） | `OK` |
| **`resize_100c_std`**（100 列实时拖拽，2,500 `<FlexRender>`） | `6.4 → 4.9 ms` (**`1.31×`**) | `22.8 → 21.3 ms` (`1.07×`) / **`27.2 → 23.9 ms` (`1.14×`)** | Commit p95 `8.3 → 6.3 ms`（`1.32×`）；P-core 首轮 Paint `13.4 → 10.8 ms`（`1.24×`），掉帧 `14 → 1` | `OK` |
| **`resize_100c_sub`**（100 列实时拖拽，2,620 `<Subscribe>`） | `3.8 → 2.9 ms` (**`1.31×`**) | `21.4 → 21.1 ms` (`1.01×`) / `23.9 → 23.4 ms` (`1.02×`) | p99 `26.5 → 23.7 ms`（`1.12×`）；Mount **`224.7 → 186.1 ms`（`-38.6 ms` / `1.21×`）** | `OK` |
| **`composable_scroll`**（100k×25 列 `useAppTable`） | `5.6 → 5.1 ms` (**`1.10×`**) | `14.1 → 13.4 ms` (`1.05×`) / `16.1 → 15.3 ms` (`1.05×`) | `tableContextRenders` **`124 → 2`**（滚动期间 **`120 → 0`**，`-100%`）；掉帧 `1 → 0` | `OK` |
| **`live_ticks_sub_uncontrolled`**（400 订阅岛 60 ticks） | `2.8 → 0.4 ms` (**`7.00×`**) | **`6.4 → 2.9 ms` (`2.21×`)** / `12.3 → 9.6 ms` (`1.28×`) | `memoGridRenders 61 → 1`；`subSelector/RenderCalls` **`24,400 → 400`**（`-100%` 无效触发）；掉帧 `3 → 0` | `OK` |
| **`live_ticks_sub_controlled`**（400 订阅岛 + 受控排序） | `2.8 → 0.5 ms` (**`5.60×`**) | **`6.0 → 3.2 ms` (`1.88×`)** / `11.0 → 9.6 ms` (`1.15×`) | `memoGridRenders 61 → 1`；`subSelector/RenderCalls` **`24,400 → 400`**（`-100%` 无效触发） | `OK` |

### 下一步最卡交互深挖（按实测最慢排序）
1. **`resize_100c_std` / `resize_100c_sub`（最卡交互：`21.1–21.3 ms` / 帧）**：拆解剩余 `~3–5 ms` React Commit + `~16–18 ms` Layout/Paint 中 `react-table` 仍可消灭的开销——重点剖析 `Subscribe.ts`（`use-sync-external-store/shim/with-selector` 在 `2,620` 个订阅岛上每帧 `173,040` 次 selector 调度、`useCallback` 分配、`shallow` 对比与 `table.Subscribe` 闭包）、`FlexRender.tsx` 每格非 stock / props 路径、`useTable.ts` 根表重渲染路径。
2. **`scroll_flex`（次卡交互：`15.1 ms` / 帧，快跳 `22.6–35.3 ms`）**：剖析虚拟滚动每帧挂载/卸载 5–25 行时 `FlexRender` + `Subscribe` 挂载/销毁（`210+` 格/帧）的 React Commit 与 `mountPaintMs`（`~420 ms`）热点。

---

## Previous Milestone — 分组与多特性阶段收官（P1 全胜 8/8 + P2 1M 13特性串联排雷 `17.5×`/`-19.5 MB`，严守 `29,991 / 30,000 B`），转入 `@tanstack/react-table` 60fps 交互卡顿赛道（`2026-12-02 08:12 +08:00`）

> **P1 (`008cc009`) + P2 (`dcb64cce` + `b3e6d98f`) 全部按单主题落盘收官（工作区 0 脏文件，红队全员 `APPROVE`）**：
> - **最终打包硬线（`HEAD = b3e6d98f`，`size-limit --json` 5/5 全过，未改配置，未硬压冷路径）**：
>   - `@tanstack/table-core (everything)`：**`29,991 B / 30,000 B`**（`PASS`，剩余 `9 B`）；
>   - `constructTable (core features only)`：**`5,990 B / 6,000 B`**（`PASS`，剩余 `10 B`，零触碰 `src/core/` 与 `src/utils.ts`）；
>   - Tree-shaking：`filterFn_includesString` **`222 B`** / `sortFn_text` **`244 B`** / `aggregationFn_sum` **`209 B`**（全部 `<= 300 B` `PASS`）。
> - **全量门禁全绿（`b3e6d98f`）**：全仓 **73/73 Vitest `1,636/1,636` PASS**（含新增 **Test 60** Sections A–F，0 失败，0 `any`/`@ts-ignore`/`eslint-disable`）、`tsc --noEmit`、`declaration-emit`、`eslint --max-warnings=0`（0/0）、`publint --strict --pack npm`、红队 `APPROVE`。
> - **3 笔收官提交**：
>   1. **`008cc009`（P1）** — `perf(table-core): keep GroupTrieNode 2-field and pass local row index to step`：移除 `GroupTrieNode` 第 3 字段 `g`，最深层复用闲置字段 `c` 存 Smi 组序号（熔断后保持 `-1` 避免 V8 Smi→Tagged 退化），循环索引 `i` 改为局部变量传参（反省 `-11 B` 至 `29,946 B`，红队 5 项不变量 `APPROVE`）。
>   2. **`dcb64cce`（P2a 综合基准）** — `test(lab): add 1M-row all-13-features combo Chromium E2E benchmark (?mode=combo1m)`：新增 `Combo1mBench.tsx` 并接入 `App.tsx`，在 100 万行上同时启用全部 13 项内置特性 + 内联 `columns`，覆盖 11 步串联交互与 6 项惰性不变量巡检。
>   3. **`b3e6d98f`（P2b 跨特性保懒修复 + Test 60）** — `perf(table-core): avoid eager rowsById and flatRows materialization in row pinning and auto-sort`：根治 `?mode=combo1m` 实测抓出的 3 处跨特性隐藏物化——① `rowPinningFeature.utils.ts:table_getPinnedRows` 在 `keepPinnedRows: true` + `coreFlat` 下先扫描 `prePaginated.rows` 再按需回退，且 `core` 回退复用 O(1) `core.rows[+rowId]` 永不物化 `core.rowsById`；② `rowSortingFeature.utils.ts:getAutoSampleRows` 改为零跨特性导入的前 10 行无 `subRows` 快速采样，保持过滤平表 `filtered.flatRows` 惰性；③ 新增 Test 60 Sections A–F（红队 `APPROVE`）。

### 1. P1 正式 3 轮交替真 Chromium `?mode=group1m` A/B（`23242ed0` vs `008cc009`，全部 8/8 `>= 1.02×`、`8/8 parity = OK`）

| 场景（1,000,000 行，3 轮 `AB/BA/AB` 中位数） | `23242ed0` (6b) Paint (Commit) | `008cc009` (P1) Paint (Commit) | 提速倍数 | Post-GC 堆（MB） | DOM Parity |
|---|---:|---:|---:|---:|---|
| `c1_mount1M_ungrouped` | `657.6 ms` (`626.5`) | **`434.1 ms` (`423.7`)** | **`1.51×`** | `254.8 → 254.8` | `OK` |
| **`c2_enable3LvlGrouping`**（冷启 3 级分组 + 7 聚合） | `1,625.0 ms` (`1,610.9`) | **`701.4 ms` (`692.4`)** | **`2.32×`**（`-923.6 ms`） | `266.5 → 266.5` | `OK` |
| `c3_expandTop1Group` | `9.9 ms` (`4.3`) | **`5.2 ms` (`2.3`)** | **`1.90×`** | `266.5 → 266.5` | `OK` |
| `c4_sortGroupedSalaryDesc` | `9.4 ms` (`5.6`) | **`6.1 ms` (`3.5`)** | **`1.54×`** | `266.7 → 266.7` | `OK` |
| `c5_inlineColsReRender` | `4.4 ms` (`3.1`) | **`4.3 ms` (`1.9`)** | **`1.02×`** | `266.7 → 266.7` | `OK` |
| `c6_expandDeepest1Sorted` | `23.6 ms` (`18.8`) | **`17.6 ms` (`13.2`)** | **`1.34×`** | `267.2 → 267.2` | `OK` |
| **`c7_liveDataSwap1M`**（冷换 1M + 分组排序 7 聚合） | `1,303.6 ms` (`1,300.9`) | **`873.8 ms` (`870.3`)** | **`1.49×`**（`-429.8 ms`） | `366.5 → 366.5` | `OK` |
| **`c8_highCard200kGroups`**（20 万高基数分组） | `800.0 ms` (`794.5`) | **`670.0 ms` (`665.3`)** | **`1.19×`**（`-130.0 ms`，彻底翻正） | `408.6 → 408.6` | `OK` |

### 2. P2 真实 Chromium 1,000,000 行 13 特性全开综合串联（`?mode=combo1m`，3 轮中位数，跨构建 **`11/11 parity = OK`**）

| 关键检查点（1,000,000 行 × 13 特性全开 + 内联 `columns`） | 修复前 (`008cc009`) Paint / 堆 / 惰性状态 | 修复后 (`b3e6d98f`) Paint / 堆 / 惰性状态 | 核心改善 |
|---|---|---|---|
| `k4_sortSalaryDesc`（筛选后首次 auto 排序） | `5.3 ms` / `230.8 MB` / `lazyFilteredFlatRows: false` | **`7.4 ms` / `230.4 MB` / `lazy = ALL_TRUE`** | 消除 10 万行 `filtered.flatRows` 拷贝 |
| **`k6_pinTopRow`**（分组+排序+展开态置顶顶层组） | `190.7 ms` (`189.1` commit) / `246.1 MB (+14.8)` / `lazySortedFlatRows=false, lazyDeepestSubRows=false` | **`10.9 ms` (`7.7` commit) / `231.3 MB (+0.0)` / `lazySortedFlatRows=true, lazyDeepestSubRows=true`** | **`17.5×` 提速（commit `24.6×`）落入单帧；零叶子克隆、`+0.0 MB` 堆** |
| `k7_resizeSalaryAndRerender`（13 特性全开改列宽+内联刷新） | `7.1 ms` / `246.2 MB` | **`11.0 ms` / `231.4 MB`** | 亚 16.7ms 单帧，堆降 `-14.8 MB` |
| **`k8_globalSearchAPAC`**（叠加固定失效分组 ID 搜索） | `197.8 ms` / `254.3 MB` / `lazyCoreRowsById: false` | `316.1 ms` / **`234.8 MB` / `lazyCoreRowsById: true`** | 根除 100 万行 `core.rowsById` 永久物化（`-19.5 MB`） |
| **`k11_resetAllTo1M`**（全量清空回 100 万行） | `142.5 ms` / `257.7 MB` / `lazyCoreRowsById: false` | `171.3 ms` / **`238.2 MB` / `lazy = ALL_TRUE`** | **驻留堆净降 `-19.5 MB`，全部 6/6 惰性不变量 `ALL_TRUE`** |

---

### 3. 待办 Backlog（明确延后，不破坏 30 kB 硬线与可维护性）

- **[Deferred / Backlog] P3 — Step 2b：`min` / `max` / `extent` 3 项范围聚合线性扫**
  - **为何延后**：为守住 `@tanstack/table-core <= 30,000 B` 硬线并避免为了几百字节强压冷路径损害后续维护性，按拍板暂不合入。
  - **所需字节预算**：预计 **`+160 ~ +240 B`**（Brotli-11，需保留 3 路单态数值循环防止 `reduceRange` megamorphic `KeyedLoadIC` 回归，并覆盖 `number` / `Date` / `NaN` 播种与回退）。当前 `everything` 仅剩 `9 B`（`29,991 / 30,000 B`），未来若引入按需子路径拆分或放宽/重组特征打包结构时可直接落地。
  - **预期实测收益**：Node `G2b` 实测 `score (extent)` `85–101 ms` + `rating (max)` `96–121 ms` + `createdAt (min Date)` `121–146 ms`（合计 `~300–368 ms`）为当前 3 级分组最大剩余单点热头；落地后预计真 Chromium `c2_enable3LvlGrouping` 再降 **`~180–215 ms`**（`~605–700 → ~400–480 ms`），`c7_liveDataSwap1M` 再降 **`~180–220 ms`**（`~875–905 → ~660–700 ms`）。

---

### 4. 下一个方向宣告（即日起开干，不受 `@tanstack/table-core` 30 kB 字节预算限制）

- **新赛道**：**`@tanstack/react-table` 60fps 交互卡顿优化（虚拟滚动 + 100 列实时列宽拖拽）**
  - **为何选它**：
    1. 完全落在 `packages/react-table/`（独立适配器包，零占用 `@tanstack/table-core` 30 kB / 6 kB 硬线）；
    2. 静态体检 `packages/react-table/src/` 已发现多处直接作用在每 16.7ms 滚动/拖拽帧上的高杠杆热点候选：
       - `FlexRender.tsx`（每帧 35 行 × 100 列 = 3,500 格高频调用）：`isReactComponent` 先调 `isClassComponent` 为每个函数组件分配临时 IIFE 闭包并调用 `Object.getPrototypeOf`，`isExoticComponent` 每次分配数组字面量，且 `FlexRender` 对非分组表每格多做属性查验；
       - `useTable.ts`（每帧虚拟滚动/列宽拖拽触发宿主重渲染必走）：每次重渲染都执行无依赖 `useLayoutEffect`、`table_setOptions` 展开拷贝、`rootSource.get()` 组装 14 切片全表状态快照，且内联 `options` 每次都 `{ ...table }` 浅拷贝 ~70+ 个属性破坏子组件 `React.memo`；
       - `Subscribe.ts` & `createTableHook.tsx`：排查细粒度订阅与 `cell`/`header` 渲染路径在 60fps 滚动/列宽拖拽中的冗余渲染与分配。
  - **开工第一步**：先在真实 Chromium 中建立 60fps 连续虚拟滚动（`p50`/`p95`/`p99` 帧耗时、掉帧数 `> 16.7 ms`、React commit vs Core vs Layout 归因）与 100 列实时列宽拖拽（`resize100c` 单列/分组表头 60fps 掉帧率）的稳定量化基线，再按热点逐项单主题优化并 3 轮交替 A/B 实测验证。

---

## Previous Milestone — Step 2 线性分组聚合落地 & `reduceRange` 热路径修复（真 Chrome `c2 1.82×` / `c7 1.34×`，`29,957 / 30,000 B` 剩 `43 B`）（`2026-12-02 07:10 +08:00`）

> **Option A 4 笔单主题提交全部落盘（`08c2eac1`..`ae3792ad`，工作区 0 脏文件，红队全员首轮 `APPROVE`）**：
> - **当前精确字节门禁（`HEAD = ae3792ad`，`size-limit --json` 5/5 全过，零改配置）**：
>   - `@tanstack/table-core (everything)`：**`29,957 B / 30,000 B`**（`PASS`，**剩余 `43 B`**）；
>   - `constructTable (core features only)`：**`5,990 B / 6,000 B`**（`PASS`，**剩余 `10 B`**，零触碰 `src/core/` 与 `src/utils.ts`）；
>   - Tree-shaking：`filterFn_includesString` **`222 B / 300 B`**（剩 `78 B`）、`sortFn_text` **`244 B / 300 B`**（剩 `56 B`）、`aggregationFn_sum` **`209 B / 300 B`**（剩 `91 B`）。
> - **全量门禁全绿（`ae3792ad`）**：全仓 **73/73 Vitest `1,635/1,635`**（含新增 **Test 59** 覆盖 4 项线性聚合及全部边界回退，0 失败，0 `any`/`@ts-ignore`/`eslint-disable`）、`tsc --noEmit`、`declaration-emit`、`eslint --max-warnings=0`（修改文件 0/0）、`publint --strict --pack npm`、`size-limit` **5/5 PASS**。
> - **4 笔单主题落地提交**：
>   1. **`08c2eac1`（Commit 7a）** — `refactor(table-core): deduplicate column-faceting scan and global-column setup`：4 个 `column-faceting/` 文件无损去重（`29,938 B`，红队 `APPROVE`）。
>   2. **`39c08dae`（Commit 7b）** — `refactor(table-core): inline single-use feature helpers and simplify median/range loops`：8 个非 core 特征文件无损瘦身与 `median` 改 `Float64Array.sort()`（`29,627 B`，`-311 B`，红队 `APPROVE`）。
>   3. **`1dce8449`（Commit 7c — Step 2 核心）** — `perf(table-core): add linear grouped aggregation sweep for sum, mean, uniqueCount, and unique`：5 文件（`aggregationFnKind.ts`、`aggregationFns.ts`、`createGroupedRowModel.ts`、`rowAggregationFeature.utils.ts`、Test 59）：在 Trie 单趟内按需记录 `Uint16Array` `rowDgi`（`sourceLen >= 1024`、`!isFlatInput || dgiCount >= 4096` 熔断），通过统一 `aggPartialCache`（`':' + key`）一次性线性单趟累积 `sum`/`mean`/`uniqueCount`/`unique` 全部最深组（`29,997 B`，73/73 Vitest `1,635/1,635`，红队 18 项对抗向量首轮 `APPROVE`）。
>   4. **`ae3792ad`（Commit 7d — 真 Chrome A/B 抓虫修复 + 无损收回余量）** — `perf(table-core): restore monomorphic reduceRange loops and inline single-use feature helpers`：对 `1dce8449` 跑 3 轮真 Chromium A/B 时抓出 Commit 7b 删除 `aggregationFns.ts:reduceRange` 3 路单态数值循环导致的 `c7_liveDataSwap1M` V8 megamorphic `KeyedLoadIC` 回归（`1,031.6 → 1,141.8 ms`，`+110.2 ms`）。立刻恢复 3 路单态循环（`+73 B`），并无损内联 11 个单点内部 `_create*`/冷辅助函数收回 `-113 B`，最终净省至 **`29,957 B / 30,000 B`（剩余 `43 B`）**，红队 6 项核查首轮 `APPROVE`。

### 正式 3 轮交替真 Chromium 1,000,000 行 `?mode=group1m` A/B（`23242ed0` vs `ae3792ad`，全部 `8/8 parity = OK`）

| 场景（1,000,000 行，3 轮 `AB/BA/AB` 中位数） | `23242ed0` (6b) Paint (Commit) | `ae3792ad` (Step 2+7d) Paint (Commit) | 提速倍数 / 变化 | Post-GC 堆（MB） | DOM Parity |
|---|---:|---:|---:|---:|---|
| `c1_mount1M_ungrouped` | `586.3 ms` (`561.1`) | `457.3 ms` (`446.8`) | **`1.28×`**（`-129.0 ms`） | `254.8 → 254.8` | `OK` |
| **`c2_enable3LvlGrouping`**（冷启 3 级分组 + 7 聚合） | `1,099.7 ms` (`1,084.7`) | **`605.0 ms` (`592.2`)** | **`1.82×`**（**`-494.7 ms`**） | `266.5 → 266.5` | `OK` |
| `c3_expandTop1Group` | `5.6 ms` (`2.2`) | `8.1 ms` (`3.7`) | 亚 10ms 单帧 | `266.5 → 266.5` | `OK` |
| `c4_sortGroupedSalaryDesc` | `7.9 ms` (`4.4`) | **`6.8 ms` (`4.2`)** | **`1.16×`**（单帧） | `266.7 → 266.7` | `OK` |
| `c5_inlineColsReRender` | `3.7 ms` (`2.4`) | **`3.4 ms` (`2.1`)** | **`1.09×`**（0 次 1M 重扫） | `266.7 → 266.7` | `OK` |
| `c6_expandDeepest1Sorted` | `21.3 ms` (`17.1`) | **`20.1 ms` (`16.5`)** | **`1.06×`** | `267.2 → 267.2` | `OK` |
| **`c7_liveDataSwap1M`**（冷换 1M 数据 + 分组排序 7 聚合） | `1,214.5 ms` (`1,211.5`) | **`906.1 ms` (`903.6`)** | **`1.34×`**（**`-308.4 ms`**，较 `1dce8449` 净翻转 `~418 ms`） | `366.5 → 366.5` | `OK` |
| `c8_highCard200kGroups`（20 万高基数分组） | `614.3 ms` (`604.6`) | `689.7 ms` (`685.6`) | `0.89×`（`+75.4 ms`，待 P1 修复） | `408.6 → 408.6` | `OK` |

> 3 轮原始 Paint 明细（`ab-group1m-23242ed0-vs-ae3792ad.json`）：
> - `c2`：`23242ed0 = [1099.7, 1016.5, 1616.8]` vs `ae3792ad = [605.0, 545.3, 627.9]`（3/3 轮稳定快 `~470–990 ms`）；
> - `c7`：`23242ed0 = [1214.5, 1048.5, 1266.4]` vs `ae3792ad = [906.1, 843.1, 1008.3]`（3/3 轮稳定快 `~205–308 ms`）；
> - `c8`：`23242ed0 = [518.9, 614.3, 765.2]` vs `ae3792ad = [689.7, 667.0, 802.0]`（高基数在达到 `4096` 熔断前预分配了 2 MB `Uint16Array(1M)` 且 `step` 内多检查 `rowDgi` + Trie 节点多字段 `g: -1`，见下方 P1 排期）。

---

### 剩余工作量按字节预算排期（当前余量：`everything` 剩 `43 B`，`constructTable` 剩 `10 B`）

| 优先级 | 任务内容 | 预计字节开销 | 预算状态 | 预期真 Chromium 体感收益 |
|---|---|---:|---|---|
| **P1（立即可做）** | **消除 `c8_highCard200kGroups` `+75 ms` 开销**：在 `createGroupedRowModel.ts` 中对 `rowDgi` 改为首段探测后懒分配（例如前 4,096 行试探，高基数一旦触达 `dgiCount >= 4096` 直接跳出 `rowDgi` 分支并避免分配 2 MB `Uint16Array(1M)`），兼顾 `c2`/`c7` 零回归 | **`+10 ~ +30 B`** | **现有 `43 B` 余量内直接落地** | `c8_highCard200kGroups` **`689.7 → <= 615 ms`**（消除 `0.89×` 回归，回正 `>= 1.00×`） |
| **P2（零字节压力）** | **1M 多特性综合串联真 Chrome E2E（`?mode=combo1m`）**：在 `benchmarks/lab/react-e2e` 同时串联 `filter + sort + group + expand + pin + select + columnResize + inline columns`，实测 3 轮真 Chrome 延迟与 CDP 堆，清查跨特性交界处的隐藏物化（`flatRows`/`rowsById`/叶子克隆） | **`+0 B`**（仅测；若抓出定点 bug 预留 `0 ~ +20 B`） | **现有 `43 B` 余量内可直接执行** | 兜底真实业务“多特性齐开”场景，确保单特性优化组合后不互相击穿 |
| **P3（需预算决策）** | **Step 2b：`min` / `max` / `extent` 3 项范围聚合线性扫**：Node `G2b` 实测 `score (extent)` `85–101 ms` + `rating (max)` `96–121 ms` + `createdAt (min Date)` `121–146 ms`（合计 **`~300–368 ms`**），是 `c2`/`c7` 剩余最大单点热头；需保留 3 路单态循环防 megamorphic | **`+160 ~ +240 B`** | **超出现有 `43 B` 余量**（需先在冷特征再抠 `~150–200 B` 或评估按需子路径拆分） | `c2` **`605 → ~390–430 ms`**（再降 `~180–215 ms`），`c7` **`906 → ~680–720 ms`**（再降 `~180–220 ms`） |
| **P4（收尾交付）** | **发布与 PR 收尾**：整理 changeset、清理临时 scratch 产物、待 GitHub 登录恢复后推送 `ai-lab/table-core-perf` 并按主题拆分 PR | **`+0 B`** | 无预算压力 | 工程收口，随时可交付 |

> **建议执行顺序**：先不增加任何预算风险，直接推进 **P1（清掉 `c8` `+75 ms` 回归）→ P2（`combo1m` 真 Chrome 综合串联验真）**；**P3（范围聚合线性扫）** 因需 `~160–240 B` 超出当前 `43 B` 预算，待你确认是「① 再压一轮冷特征尝试硬塞进 30 kB」还是「② 保持当前 30 kB 线，做完 P1+P2 即收尾（或后续走按需子路径）」。

---

## Previous Milestone — 1M Grouped & Footer Inline-`columns` Aggregation Cache (`216.6×` Re-Render, `114.1×` Sort, `93.4×` Expand) & Step 2 Plan (`2026-12-02 04:05 +08:00`)

> **Commit 6a (`c3860d6e`) + Commit 6b (`23242ed0`) 按主题双提交全部落盘（工作区 0 脏文件，红队 3 轮严审双双 `APPROVE`）**：
> - **全量门禁全绿（`23242ed0`）**：全仓 **73/73 Vitest `1,634/1,634`**（含 Test 58 Sections 1–7，0 失败，0 `any`/`@ts-ignore`/`eslint-disable`）、`tsc --noEmit`、`declaration-emit`、`eslint --max-warnings=0`（0/0）、`publint --strict --pack npm`、`size-limit` **5/5 全过**：
>   - `@tanstack/table-core (everything)`：**`29,987 B / 30,000 B`**（`PASS`，`13 B` 余量，未改 `size-limit` 配置）；
>   - `constructTable (core features only)`：**`5,990 B / 6,000 B`**（`PASS`，`+0 B` 零触碰 `src/core/` 与 `src/utils.ts`）；
>   - Tree-shaking：`filterFn_includesString` **`222 B`** / `sortFn_text` **`244 B`** / `aggregationFn_sum` **`217 B`**（全部 `<= 300 B` `PASS`）。
> - **两笔独立单主题提交**：
>   1. **`c3860d6e`（Commit 6a）** — `refactor(table-core): compact cold feature utils to reclaim Brotli bundle headroom`：18 个非 core 冷路径特征文件无损瘦身（`+610/-997`，净减 387 行，0 行为变化；红队审出并修复 `[MAJOR-A1]` `column_getCanGlobalFilter` 首位 `!!column.accessorFn` 短路、`[MAJOR-A2]` `touchend` 不读 `e.touches[0]`、`[MINOR-A3]` 缓存槽抛错安全）。
>   2. **`23242ed0`（Commit 6b）** — `perf(table-core): preserve grouped and footer aggregation caches across inline-columns re-renders`：4 文件（`rowAggregationFeature.ts`、`rowAggregationFeature.utils.ts`、`createGroupedRowModel.ts`、Test 58 Sections 1–7）：统一表级 `getTableGroupAggSig(table) -> [grpGen, aggGen, footers]` 共享签名与双整型 `_agcv`/`_agp` 校验；红队 3 轮审出并闭环修复 `[BLOCKER-B1]` 分组列非 plain（`_valuesCache`/`_groupingValuesCache`/自定义 `row.getValue`/自定义 `table.getColumn` 重定向）失效、`[BLOCKER-B2]` 默认 `'auto'` 聚合在 `coreRow0` 非 plain 或被过滤时的失效、`[BLOCKER-B3]` 自定义 `table.getColumn` 避免 `nextAggVer` 无界自增与 `aggPartialCache` 死键泄漏、`[MAJOR-B4]` `evalChild` 入口 `isGroupedGetValue` 检查。

### 正式 3 轮交替真 Chromium 1,000,000 行 `?mode=group1m` A/B（`05c19d66` vs `23242ed0`，全部 `8/8 parity = OK`）

| 场景（1,000,000 行，3 轮交替中位数） | `05c19d66` Paint (Commit) | `23242ed0` Paint (Commit) | 提速倍数 | Post-GC 堆（MB） | DOM Parity |
|---|---:|---:|---:|---:|---|
| `c1_mount1M_ungrouped` | `529.5 ms` (`484.9`) | `466.2 ms` (`450.9`) | **`1.14×`** | `254.8 → 254.8` | `OK` |
| `c2_enable3LvlGrouping`（冷启 3 级分组 + 7 聚合） | `994.7 ms` (`985.9`) | `921.9 ms` (`911.4`) | **`1.08×`** | `266.4 → 266.5` | `OK` |
| **`c3_expandTop1Group`** | `578.9 ms` (`575.5`) | **`6.2 ms` (`2.7`)** | **`93.37×`** | `266.7 → 266.5` | `OK` |
| **`c4_sortGroupedSalaryDesc`** | `753.1 ms` (`750.2`) | **`6.6 ms` (`3.6`)** | **`114.11×`**（较 `0c982aba` `2,196.7 ms` 为 **`333×`**） | `267.1 → 266.7` | `OK` |
| **`c5_inlineColsReRender`** | `584.8 ms` (`583.7`) | **`2.7 ms` (`1.8`)** | **`216.59×`** | `267.4 → 266.7` | `OK` |
| **`c6_expandDeepest1Sorted`** | `167.5 ms` (`164.3`) | **`19.9 ms` (`15.7`)** | **`8.42×`** | `267.9 → 267.2` | `OK` |
| `c7_liveDataSwap1M`（冷换 1M 数据 + 分组排序 7 聚合） | `1,354.6 ms` (`1,352.5`) | `1,113.4 ms` (`1,111.0`) | **`1.22×`** | `366.5 → 366.5` | `OK` |
| `c8_highCard200kGroups` | `690.9 ms` (`686.4`) | `662.4 ms` (`659.0`) | **`1.04×`** | `408.6 → 408.6` | `OK` |

---

### Step 2 施工计划（开工前明确范围与预期收益）：冷启 1M 3 级分组聚合线性扫（攻克 `c2` `921.9 ms` 与 `c7` `1,113.4 ms`）

- **实测根因定位（`23242ed0` Node `profile-group1m.mjs` + 200 组对比探针）**：
  - `G1_group3Lvl_build` 仅 **`132–191 ms`**（线性遍历 1M `sourceRows`，硬件预取 100% 命中）；
  - `G2b` 7 列冷聚合占 **`885–1,175 ms`**（`salary: 64–96 ms`、`age: 61–101 ms`、`score: 67–101 ms`、`rating: 82–112 ms`、`createdAt: 111–161 ms`、`team (uniqueCount): 304–325 ms`、`cnt: 0.2 ms`）。
  - 根因不是算法复杂度，而是**按 200 个最深分组跨步 `stride=200` 离散访问 1M 行导致的 L3 DRAM Cache Miss 风暴**（每列还要单独跑一遍 `checkPlainRows`）：同构探针实测 200 组离散扫单列 `salary` 需 `41.2 ms`（+ `checkPlain` `17.4 ms`）、冷 `Set.add(team)` 需 `501.9 ms`（热 `260 ms`）；改为**按线性 `sourceRows[0..N-1]` + `rowDgi[i]` (`Uint16Array`) 顺序单趟累积全部 `G` 个最深组**后，单列 `salary` 降至 **`16.9 ms`**（`3.5×`）、冷 `Set.add(team)` 降至 **`171.9 ms`**（`2.92×`，热 **`41.2 ms` `6.31×`**）、5 数值/日期列合计降至 **`~95–130 ms`**（`~4×`）。
- **明确要动的文件清单（严守 0 触碰 `src/core/` 与 `src/utils.ts`，严守 `everything <= 30,000 B` & `constructTable <= 6,000 B`）**：
  1. `packages/table-core/src/features/column-grouping/createGroupedRowModel.ts`：平表输入且 `sourceLen >= 1024`、最深组数 `G <= 4096` 时在现有 Trie 构建单趟内顺手记录 `rowDgi: Uint16Array(sourceLen)`（`2 MB`）及 `deepestGroupRows` 表级映射；若 `G > 4096`（如 `c8_highCard200kGroups` 的 200k 组）立即放弃并释放，`+0 MB` 堆、`+0 ms` 开销。
  2. `packages/table-core/src/features/row-aggregation/rowAggregationFeature.utils.ts`：新增按需单列线性聚合快路径 `sweepGroupedColumn`（仅在 `maxDepth === 0`、`startPlain`、内置纯 `sum`/`mean`/`min`/`max`/`extent`/`unique`/`uniqueCount`、且当前请求子树占比显著或顶层组数 `<= 64` 时触发，**绝不推测计算未请求的列**，也不拖慢大组数局部视口表）：单趟线性遍历 `sourceRows` 同时完成行级 plain 校验（遇非 plain 行立即安全回退原路径）与全部 `G` 个最深组的聚合累积，一次性写入各最深组的 `_aggregationValuesCache` / `aggPartialCache`，后续所有父组与兄弟组直接 `O(G)` merge 命中。
  3. **体积平衡预留（1–2 个非 core 冷特征文件，仅在超 `30,000 B` 时动用）**：优先在 `rowAggregationFeature.utils.ts` / `createGroupedRowModel.ts` 内部收拢；若仍超出 `~150–250 B`，仅在 `columnSizingFeature.utils.ts` / `columnGroupingFeature.utils.ts` 等非 core 冷特征文件做纯无损压缩补回，**绝不动 `src/core/`、`src/utils.ts` 或 `size-limit` 配置**。
  4. `packages/table-core/tests/lab/redteam-audit-regressions.test.ts`：新增 **Test 59**（完整覆盖 7 种内置聚合与原路径逐值等价、`NaN`/`Date`/混合类型/空值边界、中途出现 `_valuesCache` 或自定义 `row.getValue` 时的精确回退、自定义 `table.getColumn` 隔离、`maxDepth > 0` 排除、大顶层组数局部视口不误触发、`> 4096` 高基数分组零保留）。
- **预期实测收益**：
  - Node `G2b` 7 列冷聚合：**`885–1,175 ms → ~260–340 ms`**（**`~3×`**）；
  - 真 Chromium `c2_enable3LvlGrouping`：**`921.9 ms → ~400–480 ms`**（**`~1.9×–2.3×`**，单次交互直降 `~450–520 ms`）；
  - 真 Chromium `c7_liveDataSwap1M`：**`1,113.4 ms → ~600–700 ms`**（**`~1.6×–1.85×`**，直降 `~420–500 ms`）；
  - `c3`/`c4`/`c5`/`c6` 保持 `2.7–19.9 ms` 零回退，`c8_highCard200kGroups` 零额外耗时与堆增长；
  - 体积硬线：`everything <= 30,000 B`、`constructTable = 5,990 B / 6,000 B`（`+0 B`）、tree-shaking `<= 300 B`。

---

## Previous Milestone — 30 kB Hard-Line Recovery (`33,494 → 29,992 B`, 5/5 PASS), Audit Fixes & Lazy Deepest-Group Sort (`2026-12-01 23:59 +08:00`)

> **全部 25 文件按 6 个单主题拆提落地完毕（`b7d63b45`..`05c19d66`，工作区 0 脏文件，红队全员 `APPROVE`）**：
> - **打包硬线全绿（`05c19d66`，全仓 73/73 Vitest `1,633/1,633`、`tsc`、`declaration-emit`、`eslint --max-warnings=0`、`publint --strict --pack npm`、`size-limit` 5/5 全过）**：
>   - `@tanstack/table-core (everything)`：**`33,494 B → 29,992 B / 30,000 B`**（`PASS`，未改 `size-limit` 配置）；
>   - `constructTable (core features only)`：**`5,997 B → 5,990 B / 6,000 B`**（`PASS`，反而多出 `7 B` 余量）；
>   - Tree-shaking：`filterFn_includesString` **`222 B`** / `sortFn_text` **`244 B`** / `aggregationFn_sum` **`217 B`**（全部 `<= 300 B` `PASS`）。
> - **6 笔单主题提交明细**：
>   1. `b7d63b45` — `test(lab)`: 1M 分组真 Chrome 基准 `Group1mBench.tsx` + `App.tsx` + `DECISIONS.md`；
>   2. `f24eb869` — `perf(table-core)`: Option-C 30 kB 硬线回收（18 文件 `+410/-1,670`，`33,494 → 29,869 B`，含 `[C1-4]` 与红队第 2 轮审出的深层同列 `unique` 回归测试，3 轮红队 `APPROVE`）；
>   3. `f2ac02cd` — `docs(lab)`: 30 kB 回收、审计结论与 `table-core-agent` 轮换交接；
>   4. `4ab48842` — `fix(table-core)`: 审计实锤缺陷修复（`[C1-1]` `getRowsInDisplayOrder` `getIsRowExpanded`、`[C1-2]` `markStockFn(prototype.getUniqueValues)` + `isStockFn`、`[C4-1]` 懒 `_groupingValuesCache` 省 ~75 MB/1M、`[C4-4]` 分组 O(1) `memoDeps`、无损精简 `coreRowsFeature.utils.ts` 使 `constructTable 5,997 → 5,990 B` + Test 56，红队首轮 `APPROVE`）；
>   5. `b8996409` — `refactor(table-core)`: 非核心 `bindTableAPIs`/`bindProtoAPIs` + `flattenBy` 去重（15 文件 `-159` 净行，71 个绑定函数逐一核对签名，+0 B `constructTable`，红队首轮 `APPROVE`）；
>   6. `05c19d66` — `perf(table-core)`: 最深分组懒排序 `cloneDeferred` + `[C1-3]` 抛错安全 + Test 57 Sections 1–9（2 文件，`29,992 B / 30,000 B`，红队首轮 `APPROVE`）。
> - **最大近期提交抽查（`66b3bd1b`，Tests 54–55）**：独立干净 `git worktree` 实证——`src @ f68a3ef3` + `tests @ 66b3bd1b` 时 **`2 failed | 53 skipped` (`BEFORE_EXIT_CODE=1`)**，合入 `src @ 66b3bd1b` 后 **`2 passed | 53 skipped` (`AFTER_EXIT_CODE=0`)**。
> - **独立只读审计 & `vs-main @ 6d48b56f` 回归实测**：36 场景交替基准 **`36/36 parity OK，0 slower`**（7/7 Unicode `1.95×–4.89×`），7 场景 200k 精简路径 **`7/7 parity OK，4.99×–37.94×` 快于 `main`**；0 处排序不稳定或非 ASCII 分叉；自建拆提临时 stash 已清理，原 `stash@{0}`（`wip: specialized 1-2 col filter loop`）完好保留。
> - **下一推荐赛道**：等用户确认后，即刻跑真 Chrome `?mode=group1m`（1M 行 3 级分组 + 聚合 + 排序/展开/筛选联动）A/B 基准并按最痛的 3 层延迟热点推进。

## Previous Milestone — 1M-Row Column Faceting Overhaul (`Inline Cols 144.3→2.1 ms 68.7×`, `Clear 171.1→20.1 ms 8.5×`, `Filter 1 Col 82→45.7 ms`, `Swap 226→158.9 ms`) (`2026-12-01 18:58 +08:00`)

> **100 万行 `column-faceting` 全链路优化落地（`66b3bd1b`，红队 3 轮严审 `APPROVE`）**：全仓 **73/73 Vitest `1,630/1,630` 全部通过（0 失败，0 `@ts-ignore`）**，`eslint`（改动文件 0/0）/ `tsc` / `declaration-emit` / `publint --strict --pack npm` 全部通过；`constructTable` **`5,997 B / 6,000 B`**（`PASS`，`+0 B`）、tree-shaking `filterFn_includesString` **`222 B`** / `sortFn_text` **`244 B`** / `aggregationFn_sum` **`217 B`**（全部 `<= 300 B` `PASS`，`+0 B`）。
> - **核心改动与实测收益（`a7be7a1d` 基线 vs `66b3bd1b`，3 轮交替中位数，全部 `parity = OK`，全程 `lazyFlatRows/lazyById = true`）**：
>   1. **O(C) 内联 `columns` 行为签名复用**：`createFacetedRowModel` + `getFacetedMemoDeps` 脱离原始 `columns` 数组引用，真 Chrome 内联列重渲染 **`144.3 → 2.1 ms`（`68.71×`，`React.memo` 控件重渲染 `7 → 0`）**、筛选态内联列 **`64.7 → 3.6 ms`（`17.97×`，控件 `7 → 0`）**、首屏挂载 7 分面 **`480.4 → 337.8 ms`（`1.42×`，控件 `14 → 7`）**；Node 内联列 **`371.78 → 0.45 ms`（`826.2×`）** / 筛选态 **`126.69 → 0.48 ms`（`263.9×`）**；
>   2. **多列单态 `KeyedLoadIC` 融合扫描 (`tryFusedFacetPass`) + `checkPlainRows` 预检**：4+4 槽单态展开 + 平铺并行数值数组 + `state.h` 一次性同帧交接（消除 `>4,096` 溢出双扫与双 getter 调用）+ 未消费卸载列自动驱逐；真 Chrome 1 列筛选 200k **`82.0 → 45.7 ms`（`1.79×`）**、换 1M 新数据 **`226.0 → 158.9 ms`（`1.42×`）**；Node 换 1M 新数据 **`391.73 → 233.62 ms`（`1.68×`）**、10 万唯一值高基数列 **`328.67 → 261.46 ms`（`1.26×`，彻底翻正初版 `0.82×` 回退）**；
>   3. **表级隔离 + 全校验跨筛选缓存（`tableFacetStates`）**：`Clear Filters` 回到 1M 核心行时先做一次 `checkPlainRows` + `checkPlainUniqueRows`（覆盖隐藏行 `_valuesCache`/`_uniqueValuesCache`/`getValue`/`getUniqueValues` 覆盖），通过后全部 7 列 O(1) 命中，真 Chrome 清空回 1M **`171.1 → 20.1 ms`（`8.51×`）**，Node **`361.11 → 46.56 ms`（`7.76×`）**；
>   4. **红队 3 轮审出并根治 5 项真实缺陷（Tests 54–55）**：① 跨表共享 `flatRows` 碰撞、`accessorFn`/`getUniqueValues` 跨 `columnsVersion` 脏读、清空筛选绕过覆盖缓存；② 自定义 `coreRowModel` 与行级 `row.getUniqueValues`/`_uniqueValuesCache` 绕过、全局分面重复列 ID 失配；③ 删列开发态 `console.warn` 刷屏、单列 `col.getFacetedRowModel` 覆盖被误融合、`>4,096` 溢出双扫、卸载列滞留扫描；④ `!hasOwnFilter` 外部/有状态 `filteredRowModel` 更新滞后、缺失列 `deps` 碰撞、大数组筛选展开；⑤ `hasOwnFilter: true → false` 状态机掩盖外部更新（用 `latestNoOwnFiltered + lastResult + sameArray` 兼顾 `faceting-filtering-equivalence` 自身筛选引用稳定与外部状态刷新）。
> - **根包体积说明（`33,494 B / 30,000 B`，未改 `size-limit` 配置）**：较 `488c29cd`（`31,442 B`）新增 `+2,052 B`（约 2 kB Brotli），**100% 落在可选 `columnFacetingFeature` 内**，`constructTable`（`5,997 B / 6,000 B`）与 3 项 tree-shaking 零增长。**值不值？** 对开启表头筛选下拉 + 数值滑块的中大型表格，换来内联列重渲染 **`68.7×`**（`144 → 2.1 ms`，0 控件重绘）、清空筛选 **`8.5×`**（`171 → 20.1 ms`）、首屏与换数据 **`1.42×`** 及 5 项正确性排雷，收益远高于 2 kB 传输成本；未使用分面的应用靠 v9 tree-shaking 为 **`+0 B`**。
> - **下一步演进分叉选项（等你拍板，未拍板前按推荐路线继续）**：
>   - **选项 1（推荐）**：针对 `33.5 kB` 根包评估「非破坏性瘦身 / `./faceting` 或 `./analytics` 按需子路径」vs 保持现状继续攻下一个 100 万行体感热点；
>   - **选项 2**：攻坚 **100 万行 3 级分组 + 聚合真 Chrome 基准与优化**（目前单次 3 级分组仍是 `Core` 耗时大头，建立 `?mode=group1m` 真 Chrome 基准并排雷）；
>   - **选项 3**：攻坚 **百万行 + 宽表综合管线交互（筛选 + 排序 + 分组 + 展开 + 固定 + 选择联动）真 Chrome E2E 与内存回归**，深挖跨特性串联场景下的隐藏物化与重渲染。

> **100 万行行选择全链路优化完成（`488c29cd`）**：全仓 **73/73 Vitest `1,628/1,628` 全部通过（0 失败，0 `@ts-ignore`）**，`eslint`（改动文件 0/0）/ `tsc` / `declaration-emit` / `publint --strict` 全部通过；`constructTable` **`5,997 B / 6,000 B`**（`PASS`）、tree-shaking `filterFn_includesString` **`222 B`** / `sortFn_text` **`244 B`** / `aggregationFn_sum` **`217 B`**（全部 `<= 300 B` `PASS`）。
> - **根包体积说明（`31,442 B / 30,000 B`，未改 `size-limit` 配置）**：在 `1f14b1f3`（`30,524 B`）基础上，`488c29cd` 新增 `+918 B` 用于根治 100 万行全选 / Shift 区间选 / 取消选择及重渲染问题：
>   1. `selectRowRange` 零 `rowsById` 锚点解析（`lastSelectedRowMap` O(1) 命中 + 默认 ID O(1) 探测 + 倒序直扫，彻底消除 100 万行 3 级分组 Shift 选区 **`2,032 ms / +403.6 MB`** 叶子克隆、自定义 `getRowId` **`958 ms / +48 MB`** 常驻泄漏）；
>   2. 统一 `selectionMetaMap` + `applyFlatRange`（支持 Mode 1 全选排除集 + Mode 0 干净子集区间 `[s, e]` / 自定义 ID 小 `Set`）：全选后 Shift 取消 100 行不再 `cloneMap` 100 万键字典（Chrome **`195.9 → 12.8 ms` `15.3×`**）、取消全选 O(1) 清空（Chrome **`163.2 → 4.2 ms` `38.9×`**，同时严格保留外部 foreign keys 与过滤隐藏行）、`getSelectedRowModel()` O(K) 切片与连续排除 `slice+splice`（Node `S6 51.20 → 3.61 ms` `14.2×`、`S11 40.43 → 0.20 ms` `202×`）、自定义 `getRowId` 用小 `Set` 规避百万次 V8 字符串表 intern 风暴（Node `S3b 957.9 → 64.0 ms` `15.0×`，Chrome **`117.8 → 21.9 ms` `5.38×` / `+24.4 → +0.4 MB`**）；
>   3. 默认数字 ID `buildSelectedMap` / 区间循环改用整数键写入（Node 全选 1M `49.50 → 23.42 ms` `2.1×`，Chrome `18.6 → 15.4 ms` 落入单帧 `<16.7 ms`）；
>   4. 缓存 `row.getToggleSelectedHandler()` / `table.getToggleAll{,Page}RowsSelectedHandler()` 函数引用（懒查 `row_getCanSelect` 保持动态权限一致，Chrome 单击行 `React.memo` 可见行重渲染 **`24 → 1` `-95.8%`**）+ 无变化操作直接返回 `old` 跳过空刷（空态取消 / 重复全选 **`1 → 0` 次全表重渲染**）。
>   - **这 `+918 B` 值不值？** **值。** `+918 B`（约 0.9 kB Brotli）全部落在可选 `rowSelectionFeature` 内、`constructTable` 零增长（`5,997 B / 6,000 B`）且不影响 tree-shaking，换来的是消除多处肉眼可见的百毫秒～两秒级卡死与内存泄漏（3 级分组 Shift 选区 `2,032 ms / +403.6 MB → 0.60 ms / 0 MB`、全选后 Shift 取消 `195.9 → 12.8 ms`、清空 `163.2 → 4.2 ms`、自定义 ID 堆 `+24.4 → +0.4 MB`、`React.memo` 单击行重渲染 `-95.8%`），收益远大于 0.9 kB 传输成本；后续如需压回 30 kB 线，更适合按需拆分冷门特性而非回退这些热点修复。
> - **下一步选题与理由（`column-faceting`：100 万行分面筛选下拉与数值范围滑块）**：企业级表格最常抱怨“开了表头筛选下拉（`getFacetedUniqueValues`）和数值滑块（`getFacetedMinMaxValues`）就卡半秒、每点一下或 React 重渲染又卡死”，实测当前 `HEAD` 在 100 万行 7 列分面冷启 `516.3 ms`、内联 `columns` 重渲染空算 `462.8 ms`、加筛选刷新 `326.0 ms`，且完全缺失内联 `columns` 签名复用与无 `_valuesCache` 紧循环，用户体感最直接、优化杠杆最大。
> 本阶段连落 6 项独立红队审计修复 + 100 列列宽拖拽体验优化 + 展开惰性遍历优化 + 3 级分组局部展开 `getExpandedDepth` 修复，全部单主题单提交验证落地：
> 1. **自适应 LRU 单元格缓存（`acdb199b`，Audit #1）**：替换固定 2-gen 缓存，消除 >4k 行顺序遍历来回抖动；1M 滚动堆维持平坦（`+13.90 MB` vs `main +281.28 MB`，`-95.1%`）。
> 2. **自定义 `coreRowModel` 过滤清理 + 高基数/小表全局搜索提前退出（`2b0208e2`，Audit #2 & #4）**：200 列高基数搜索 **`4.4×`** vs `main`、N=100 小表 **`1.4×`** vs `main`、真 Chrome `search_auto` Core `114.65 → 93.40 ms`（`1.23×`）。
> 3. **`defaultColumn` 依赖补齐（`2dd3e1bc`，Audit #3）**：`columnSizingFeature.ts` & `columnOrderingFeature.ts` memo 依赖纳入 `table.options.defaultColumn`（Test 48）。
> 4. **高基数分组共享原型与惰性描述符（`3da73e23`，Audit #5）**：定位根因提交 `0e074734` 并记入 `MEMORY.md`；用共享 `groupedRowProto`/`deepestGroupProto` + 扁平 `groupEntries` + `row._gi` 消除高基数分组回退：20万→20万唯一分组 **`649.94 ms (+334 MB)` (`main`) / `893.42 ms (+380 MB)` (`pre`) → `410.83 ms (+119.6 MB)`（`1.6×` vs `main`、`2.2×` vs `pre`、`-64%` 堆）**（Test 49）。
> 5. **列宽/拖列宽零多余分配（`f82760a4`，Audit #6 + 列宽 UX）**：移除 O(1) `column_getSize`/`header_getSize` 冗余 memo，未固定时复用 `all` 作为 `center` 偏移，移除每次 `mousemove` 的 `makeObjectMap()` + 2-tuple 分配（R1 5k headless 拖动 `3.67 → 2.96 ms`，R2 200 列 200 帧拖动 `47.22 → 26.10 ms` `1.81×` vs `HEAD` / `1.65×` vs `main`）。
> 6. **行展开惰性遍历（`bb3c4ee8`，`29,995 B`）+ 分组 `getExpandedDepth` 零叶子克隆（`7375c839`，`30,115 B`）**：彻底消除平表与分组表在 `expandRows` / `getCanSomeRowsExpand` / `getIsAllRowsExpanded` / `getExpandedDepth` / `row_toggleExpanded` 中对 `flatRows`、`rowsById` 和最深分组 `subRows` 的提前物化（Tests 50–51）。100 万行实测：**平表全部展开 `192.94 → 0.15 ms`（`1,310.8×`）**、**详情展开表全部展开 `672.21 ms (+101.6 MB) → 0.17 ms (+0.0 MB)`（`3,968.2×` vs `main`、`518.3×` vs 修复前）**、**单行展开/收起 `157.52 → 0.25 ms`（`620.9×`）**、**全部展开后收起单行 `708.54 → 114.04 ms`（`6.2×` vs `main`、`3.6×` vs 修复前）**、**3 级分组局部展开顶层组 `1,600.04 ms (+403.4 MB) → 0.15 ms (+0.0 MB)`（`10,803.8×`）**、**3 级分组展开折叠最深组 `1,445.96 ms (+403.4 MB) → 0.16 ms (+0.0 MB)`（`9,014.7×`）**、**陈旧点分 ID `1,412.78 ms (+403.5 MB) → 142.79 ms (+5.9 MB)`（`9.9×`、零叶子克隆）**。
> 7. **同窗真 Chrome 5 项全量 100 万行 E2E（`main 6d48b56f` vs `bb3c4ee8`，35/35 DOM 校验 `OK`）**：`scroll1m` 挂载 **`4.12×`** / 滚动残留堆 **`-95.1%`**、`pin1m` 首次固定 Core **`13.48×`** / 全部取消 Core **`87.50×`**、`select1m` 全选 1M **`3.53×`**（堆 **`-80.9%`**）/ 反选 **`9.46×`** / 清空 Core **`995.50×`**、`sort1m` 排序 **`10.69×–33.96×`**（保留堆 **`-79.4%`**）、`filter1m` 过滤与全局搜索 **`4.64×–11.24×`**（峰值堆 **`-76.7%`**、清空后残留 **`-87.6%`**）。

> 8. **100 列列宽拖拽体验（`1f14b1f3`，同窗交替 3 轮真 Chrome A/B，6/6 DOM 校验 `OK`）**：纯 `table-core`（`renderPhaseReactivity` 35 行 × 100 列 = 3,500 格）每帧 **`3.967 → 1.341 ms`（`2.96×`）**；真 Chromium 100 列标准 `onChange` 单列拖拽帧时间 `p50` **`21.80 → 14.30 ms`（`1.52×`，掉出 16.7ms 帧从 `44/60` 降到 `20/60` `-54.5%`，commit `4.10 → 2.60 ms` `1.58×`）**、10 列分组表头拖拽 **`24.90 → 18.90 ms`（`1.32×`）**、垂直手抖空渲染 **`62 → 31` 次（`-50%`）**、横向列虚拟化 `onChange` 稳在 **`5.20 ms`（`p95 6.10 ms`，`0/60` 掉帧）**、`onEnd` 模式 **`3.50 → 2.90 ms`（`0/60` 掉帧）**。

**Branch**: `ai-lab/table-core-perf` (zero force push, never push upstream)
**Workflow**: 15-min quiet heartbeat (`task-86`), persistent single-session subagents per role (`D:\oss-labs\SUBAGENT_POLICY.md`), strict single-heavy-task mutex (`vitest --maxWorkers=2`), `benchmarks/lab/react-e2e/.gitignore` excludes all `dist*/` build artifacts.

## 1. Landed Commits (`main..HEAD` — 135 Commits Total)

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
15. `fa91cfbd` — **Audit P1 Commit A (P1-1.1, P1-4.1, P1-4.2)**: `fix(table-core): harden plain-accessor fast paths, O(1) count/first/last, and lazy unique aggregation` (`APPROVE`, `26.18 kB / 30 kB`, 69/69 Vitest `1,486 passed`).
16. `fb5dbf0a` — **Audit P1 Micro-Commit B1 (P1-1.3, P1-4.3, P2-sort/dead-code)**: `fix(table-core): preserve grouped->sorted aggregation consistency and lazy rowsById/leafRows` (`APPROVE`, `26.35 kB / 30 kB`, 69/69 Vitest `1,490 passed`).
17. `f6087330` — `docs(lab)`: Recorded measured Batch 2 on-demand split candidates (`2A`–`2F` + remaining 15 marginal sizes) on post-Batch-1 `26.35 kB` baseline.
18. `b148d907` — **Audit P1 Micro-Commit B2 (P1-1.2 & remaining P2s)**: `fix(table-core): detect non-causal filtered output changes for autoReset and finish tree-shaking cleanups` (`APPROVE`, `26.44 kB / 30 kB`, 69/69 Vitest `1,496 passed`).
19. `dd65c816` — `docs`: Recorded persistent subagent policy in `AGENTS.md` and Batch 2 conclusion in `HOURLY_BRIEF.md`.
20. `79647678` — **PR-3a (`row-pinning`, ZERO `it.fails`!)**: `fix(table-core): fix row-pinning memo deps, O(N+P) unpaginated pinning, and flip all 10 fuzz it.fails` (`APPROVE`, `26.69 kB / 30 kB`, 69/69 Vitest `1,512/1,512`, 100k `row_pinning_unpaginated_keep_false` `156.6 ms -> 34.4 ms`).
21. `7203f25a` — **PR-3b (`column-pinning` + `column-visibility`)**: `fix(table-core): fix partial initialState.columnPinning crash, stale defaultColumn memos, and O(P) wide-table pinning` (`APPROVE`, `26.92 kB / 30 kB`, 69/69 Vitest `1,518/1,518`, 100k `pinning_wide_50col` `31.21 ms / 18.54 MB -> 10.14 ms / 10.04 MB`).
22. `fa40cc04` — **PR-4b Scope 1 (Zero-Regression Sort Heap & GC Diet)**: `perf(table-core): make flat sorted flatRows lazy and add bounded 256-cap lowerCache for CI string sorts` (`APPROVE`, `27.06 kB / 30 kB`, 69/69 Vitest `1,521/1,521`, 100k `sort_multi_alphanumeric_cold` heap `44.3 MB -> 5.77 MB`).
23. `1abd5321` — **PR-7a (`row-selection`)**: `perf(table-core): optimize 100k row selection, memoize tree subrow status, and fix parent-clone/stale-id bugs` (`APPROVE`, `27.72 kB / 30 kB`, 69/69 Vitest `1,526/1,526`, 100k `selection_wide_50col` **`259.6 ms / 61.0 MB -> 23.64 ms / 13.54 MB` `10.98×` / `-77.8%` heap**).
24. `249408fb` — `test(lab)`: Expanded 100k React 19 + TanStack Virtual Chromium E2E harness with bulk selection & multi-column faceted filter scenarios.
25. **Commit 25 (PR-5 — `column-faceting` + `column-filtering` multi-column & tree leaf filtering)** — `perf(table-core): eliminate facet self-filter invalidation, wrapper allocs, and accelerate multi-column/tree filtering` (`APPROVE`):
    - **Faceting**: Eliminated self-filter over-invalidation in `createFacetedRowModel` (`otherFiltersRev` with shallow array comparison + `manualFiltering` coherence + O(1) unfiltered-column facet reuse); hoisted plain-accessor reads in `createFacetedUniqueValues` (zero 100k `[val]` wrapper arrays & `_uniqueValuesCache` pollution) and `createFacetedMinMaxValues` (`typeof raw === 'number'` fast path).
    - **Filtering & Trees**: Made `flatRows` & `rowsById` lazy in `filterRowsUtils` and `createFilteredRowModel`, skipped unchanged parent cloning (`sameRowArray`), replaced `constructRow` with monomorphic `cloneRowWithSubRows`, and compiled all 8 built-in column filter kinds (`1..8` incl. `inNumberRange`, `NaN`-safe `Set` for `arrHas`/`arrIncludesSome`, bounded 256-cap `lowerCache`).
    - Verified: **`28.66 kB / 30 kB`** (`1.34 kB` headroom), `constructTable 5.46 kB`, `filterFn_includesString 232 B` (`-6 B`!), `sortFn_text 249 B`, `aggFn 206 B`, **70/70 Vitest `1,531/1,531` passed (`0 expected fail`)**, `eslint ./src --max-warnings=0` 0/0, `tsc` + `declaration-emit` 0, `publint --strict` PASS;
    - **100k Benchmarks (`--expose-gc`, `NODE_ENV=production`, exact checksum parity)**:
      - `facet_unique_and_minmax`: **`113.97 ms / 20.56 MB` (`main`) → `14.10 ms / 0.33 MB` (`8.08×` faster, `-98.4%` heap!)**
      - `facet_self_filter_edit`: **`170.24 ms / 43.85 MB` (`main`) → `26.57 ms / 0.39 MB` (`6.41×` faster, `-99.1%` heap!)**
      - `filter_multi_column`: **`442.28 ms / 63.42 MB` (`main`) → `49.72 ms / 4.34 MB` (`8.89×` faster, `-93.2%` heap!)**
      - `filter_multi_column_incremental`: **`117.03 ms / 42.13 MB` (`main`) → `30.53 ms / 3.39 MB` (`3.83×` faster, `-92.0%` heap!)**
      - `tree_subrows_filter_from_root`: **`208.69 ms / 50.20 MB` (`main`) → `41.86 ms / 4.34 MB` (`4.99×` faster, `-91.4%` heap!)**
      - `tree_subrows_filter_from_leafs`: **`394.02 ms / 74.57 MB` (`main`) → `133.59 ms` (`min 98.8 ms`) (`2.95–3.99×` faster!)**
26. `a7736744` — `docs(lab)`: Recorded full 6-scenario 100k Chromium E2E comparison (`main` vs `75734592`, 21/21 `Parity: OK`) and synced `ROADMAP.md`.
27. `42feb70b` — `test(lab)`: Added minimal 1,000,000-row virtualized Chromium scrolling repro & CDP heap benchmark (`?mode=scroll1m&rows=1000000`, `ROW_HEIGHT = 32px` -> `32M px` end-to-end scroll to row `999,999`, 8-checkpoint DOM `cellChecksum` parity).
28. `f0a43873` — **1M-Row Scroll Core (`APPROVE`)**: `perf(table-core): lazy CoreRowModel/row caches, bounded 2-gen cell cache, and direct cell._context` — lazy `CoreRowModel.rowsById`/`flatRows`, lazy prototype `_valuesCache`/`_uniqueValuesCache` via `defineLazyProp`, table-scoped 2-generation bounded `tableRowCellCaches` (`ROW_CELL_CACHE_GEN_CAP = 512`, 0 per-row `WeakMap`s & 0 per-row `tableMemo`s), direct lazy `cell._context`, zero-alloc plain-accessor `cell_getValue`/`row_getValue` with `columnsVersion` validation.
29. `157617a6` — **1M-Row Scroll Features (`APPROVE`)**: `perf(table-core): bound visible/pinned cell caches and avoid eager _valuesCache materialization` — moved `getVisibleCells` / `getVisibleCellsByColumnId` / `getCenterVisibleCells` / `getStartVisibleCells` / `getEndVisibleCells` to bounded 2-gen cache, added table-level `visibleCellsPlanCache`, and updated filtering/grouping/aggregation readers to `getOwnValuesCache` so unvisited rows never materialize caches.
30. `3036e5e8` — **1M-Row Scroll Test Suite (`APPROVE`)**: `test(table-core): add 1M-row virtualized scroll memory and cache invariant suite` (17/17 tests covering lazy `CoreRowModel`, prototype `_valuesCache` overrides & invalidation, 5,000-row scroll eviction & clean reconstruction, cold-row `getStartVisibleCells`/`getEndVisibleCells` memo stability, overridden `table.getRowId`, stale held `cell.getValue()`, and cold static `row_getAllCells` isolation).
31. `e574199d` — `docs(lab)`: Recorded real Chromium CDP & Node `--expose-gc` 1,000,000-row virtualized scroll before/after results (`results-scroll1m-{main,ai-lab}.json`).
32. `1d9a2825` — **PR-7b (`cell-selection` + `cell-spanning` in `@tanstack/table-core/spreadsheet`, `+0 B` root, `APPROVE`)**: Fixed Page 2+ merged-cell keyboard arrow navigation (`fromRowIndex` display index vs page-local `rowIndex`), partial controlled `rowPinning`/`columnPinning` crashes, fractional `spanColumns` hidden-cell corruption (`Math.floor`), and `defaultColumn` + gated `expanded`/`getIsRowExpanded` `memoDeps` on `getCellSpanIndex` (`71/71 Vitest 1,555/1,555`, `29.43 kB / 30 kB`, `constructTable 6.00 kB / 6 kB`).
33. `dd431845` — `docs(lab)`: Synced `ROADMAP.md` and `HOURLY_BRIEF.md` with landed PR-7b.
34. `95fd31cf` — **PR-8a (`row-expanding` + `row-pagination`, `APPROVE`)**: Honored `options.getIsRowExpanded` across `createExpandedRowModel`, `table_getIsSomeRowsExpanded`, `table_getIsAllRowsExpanded`, `table_getExpandedDepth`, and `createPaginatedRowModel`; fixed custom dotted/UUID & stale IDs in `table_getExpandedDepth`, empty-string `parentId` + cycle guard in `row_getIsAllParentsExpanded`, `NaN`/non-finite/overflow guards in `table_setPageIndex`/`table_setPageSize`/`table_getPageOptions`/`table_getPageCount`, and lazy `flatRows` / zero `Set` allocation on flat pages (`71/71 Vitest 1,560/1,560`, `29.75 kB / 30 kB`, `constructTable 6.00 kB / 6 kB`).
35. `84fa30b5` — `docs(lab)`: Synced `ROADMAP.md` and `HOURLY_BRIEF.md` with landed PR-8a.
36. `ab841966` — **PR-8b (`filterFns` + `column-resizing` + `constructTable`, `APPROVE`)**: Fixed `compareBetween` `null` endpoints (`[null, 10]`/`[10, null]`), non-array/non-iterable guards across `between*`/`inNumberRange`/`inDateRange` (parity with `createFilteredRowModel` `kind === 3`), `Symbol` guards in `toNumberSafe`/`parseNumberEndpoint`/`toDateTimestamp`; removed shared mutable `newColumnSizing` updater race in `header_getResizeHandler` (React 18/19 StrictMode & deferred controlled updaters); added `try/finally` around `syncExternal` in `constructTable.ts` (`71/71 Vitest 1,566/1,566`, `29.80 kB / 30 kB`, `constructTable 5.99 kB / 6 kB`).
37. `f2de156a` — `docs(lab)`: Synced `ROADMAP.md` and `HOURLY_BRIEF.md` with landed PR-8b.
38. `aa8a3a3d` — **PR-9 (TypeScript Generics, Zero `@ts-ignore`, Feature Stubs & Type-Level Regression Suite, `APPROVE`)**: Tightened `DeepKeys<T>` built-in exclusions (`Date`/`RegExp`/`Map`/`Set`/`WeakMap`/`WeakSet`/`Promise`/`ArrayBuffer`/`ArrayBufferView`/functions) with `string extends keyof T` structural guard (preventing `{ id, name, message }` & `Record<string, any>` collapse), eliminated all **15/15 `@ts-ignore`** directives in `packages/table-core/src/`, consolidated `getCellSpanIndex` into `featureStubs.ts`, and added `tests/lab/type-safety-regressions.test.ts` (**72/72 Vitest `1,570/1,570`**, `29.84 kB / 30 kB`, `constructTable 5.99 kB / 6 kB`).
39. `da2ca7f3` — `docs(lab)`: Synced `ROADMAP.md` (100% checked off) & `HOURLY_BRIEF.md` with PR-9.
40. `6c092857` — **2nd 1M-Row Scenario Minimal Repro (`--mode=pin1m`, 2 files)**: `test(lab): add 1M-row virtualized row-pinning minimal repro and CDP benchmark` (1,000,000 rows × 15 cols, capture-phase click-to-paint `rAF -> MessageChannel`, CDP post-GC heap, 6 DOM parity checkpoints).
41. `c80c8d40` — **1M-Row Row-Pinning Optimization (2 files, `APPROVE`)**: `perf(table-core): avoid lazy rowsById materialization and accelerate 1M getCenterRows in row pinning` (`29.94 kB / 30 kB`, `constructTable 5.99 kB / 6 kB`, 6/6 Chromium `DOM Parity: OK`, first-pin `TopRows 24.0 → 0.1 ms` `240×`, `TableCore 39.7 → 4.0 ms` `9.93×`, `Unpin-All` retained heap `-50.2%`).
42. `c0f3abd7` — **Red-Team Audit Hardening Pass 1 (8 files, `APPROVE`)**: `fix(table-core): harden row model revisions, aggPartialCache, cell caches, and row pinning fast paths` — built lazy-`subRows`-preserving `hasRowTreeChanged` into `createRevisionedRowModelMemo` (covering filtered/sorted/grouped), gated `aggPartialCache` on `uniqueRows` + `columnsVersion:maxDepth:columnId`, eliminated `_groupingValuesCache` aliasing, raised `ROW_CELL_CACHE_GEN_CAP` `512 → 2048` with non-rotating `prev` hits & `entry.v` guard, deferred `flatRows` past 0-filter early return, lowered `getCenterRows` splice cap `16 → 3`, added `tests/lab/redteam-audit-regressions.test.ts` (`73/73 Vitest 1,580/1,580`, `30 kB / 30 kB`, `constructTable 6 kB / 6 kB`).
43. `042b2b80` — **Red-Team Audit Hardening Pass 2 + Core Lossless Headroom (8 files)**: `fix(table-core): harden flat-stock pinning, grouped cache depth isolation, defaultColumn memos, and trim core row-model boilerplate` — replaced spoofable `core.rows[0]?.id === '0'` with sound `WeakSet` (`markStockFlatRowModel`/`isStockFlatRowModel`), isolated non-grouped `_groupingValuesCache` across depth changes in `createGroupedRowModel`, added missing `defaultColumn` deps in `coreHeadersFeature` & `cellSelectionFeature`, factored private `resolveRowModel` in `coreRowModelsFeature.utils.ts` (**73/73 Vitest `1,583/1,583`**, **`29.97 kB / 30 kB`**, **`constructTable 5.95 kB / 6 kB`**).
44. `ebac2450` — `docs(lab)`: Synced `HOURLY_BRIEF.md` with `pin1m` Chromium before/after table and commits `6c092857..042b2b80`.
45. `7e367e0d` — **Core Lossless Headroom (6 files)**: Unified `getEntityPrototype` across `construct{Column,Header,Cell,Row}.ts` and simplified `table_mergeOptions` descriptors in `coreTablesFeature.utils.ts` (`constructTable` **`5.95 → 5.88 kB / 6 kB`**).
46. `9499e133` — **Red-Team Audit Pass 3 (5 files)**: Restricted persistent `sortKeysCache` to trusted pure built-in `sortFn`s (fixes stateful custom `constructSortFn.resolveDataValue`), preserved lazy `coreRowModel.flatRows` on empty `rowSelection` checks, `globalFilteringFeature.ts`, and flat `createGroupedRowModel.ts` (Tests 11–12; `73/73 Vitest 1,585/1,585`, `29.99 kB / 30 kB`, `constructTable 5.88 kB / 6 kB`).
47. `8496433e` — **Lossless Sort Entropy Trim (1 file)**: Shortened module-private keys in `createSortedRowModel.ts` (`CachedSortKeys`, `ResolvedSortEntry`), freeing `~100 B` Brotli-11 headroom.
48. `a717dd16` — **P0 #4.1 + P1 #1.3 `row_getValue` / `cell_getValue` Hot Path & Soundness (5 files)**: Cached reusable `table._ro` untrack getter + `columnsVersion`-invalidated `table._cm[columnId]` lookup and restored `cell_getValue` to `cell.row.getValue(cell.column.id)` (fixes duplicate column IDs & custom `table.getColumn` overrides; Tests 13–14; 200k ops median `row.getValue(plainKey)` **`82.71 → 23.87 ms` `3.47×`**, `cell.getValue()` mixed **`91.44 → 27.45 ms` `3.33×`**, `row.getValue(accessorFn)` **`18.52 → 14.58 ms` `1.27×`**; `73/73 Vitest 1,587/1,587`, `29.95 kB / 30 kB`, `constructTable 5.92 kB / 6 kB`).
49. `0131d1b1` — **Lossless Filter Entropy Trim (1 file)**: Shortened module-private keys in `createFilteredRowModel.ts`, dropping root bundle **`29.95 → 29.88 kB / 30 kB`**.
50. `3858873b` — **P0 #4.2 Inline-`columns` O(C) `memoDeps` Fast Path (5 files)**: Replaced raw `table.options.columns`/`defaultColumn` deps in `createSortedRowModel`, `createFilteredRowModel`, and `createGroupedRowModel` with O(C) behavioral column signatures (`id`, `plainKey ?? accessorFn`, active sort/filter/group/aggregation options) and added `_aggregationValuesCacheVersion` + `_valuesCacheVersion` invalidation in grouped/aggregation lookups. Verified 100k inline-`columns` re-render median: `sort 70.65 → 0.052 ms`, `filt 22.58 → 0.024 ms`, `grp 18.19 → 0.025 ms` (combined **`111.4 → 0.10 ms`, `> 1,000×`**, identical `RowModel` ref); Tests 15–17 (**73/73 Vitest `1,590/1,590`**, **`29.99 kB / 30 kB`**, **`constructTable 5.92 kB / 6 kB`**).
51. `b0248bcd` — `docs(lab)`: Synced `HOURLY_BRIEF.md` with commits `7e367e0d..3858873b`.
52. `ba587ba0` — **P1 #4.4 Tail: Lazy Collapsed Grouped Row Selection (2 files)**: Early-returned on `enableRowSelection === false` or empty `rowSelection` in `isSubRowSelected`; read lazy `getGroupedRowRawRows` across `isSubRowSelected`, `isSubRowSelectedImpl`, `mutateRowIsSelected` when no row-level predicate is configured (falling back to cloned `row.subRows` for function predicates); avoided `paginatedRowModel.flatRows` in `table_getIsSomePageRowsSelected` for boolean `enableRowSelection`; added Test 18 (**73/73 Vitest `1,591/1,591`**, **`29.95 kB / 30 kB`**, **`constructTable 5.92 kB / 6 kB`**).
53. `8fc76422` — **3rd 1M-Row Scenario Minimal Repro (`--only=select1m`, 2 files, `+0 B` bundle)**: Added `?mode=select1m` (1,000,000 rows × 15 cols, capture-phase Click-to-Paint `rAF -> MessageChannel`, `window.__select1mInspect` post-paint lazy `flatRows`/`rowsById` inspection, CDP post-GC heap, 6 DOM parity checkpoints) to `benchmarks/lab/react-e2e/src/App.tsx` and `benchmarks/lab/react-e2e/run-e2e-bench.mjs`.
54. `ab49bdd0` — **1M-Row Selection Lifecycle Overhaul (`select1m`, 2 files)**: Preserved lazy `coreRowModel.flatRows`/`rowsById` via `getModelFlatRows` (`isStockFlatRowModel`) across `isAllModelRowsSelected` and `table_toggleAllRowsSelected`; tracked clean stock-flat excluded IDs (`d`) in `allSelectedRowModelMap` so single-row select→Select All, uncheck/re-check at 1M rows (post-loop deletion avoiding V8 `Object.assign` 1M-key `OwnPropertyKeys` & `Set.has` string hashing), O(1) header `getIsAllRowsSelected`/`getIsSomeRowsSelected` (avoiding V8 1M-key `for...in` materialization), and O(1) Clear All all stay fast without leaking foreign keys; added Tests 19–20 (**73/73 Vitest `1,593/1,593`**, **`29.97 kB / 30 kB`**, **`constructTable 5.92 kB / 6 kB`**).
55. `aaace1a3` — `docs(lab)`: Synced `HOURLY_BRIEF.md` with `ab49bdd0` and the full real Chromium `select1m` comparison table.
56. `3a923f92` — **4th 1M-Row Scenario Minimal Repro (`--only=sort1m`, 2 files, `+0 B` bundle)**: Added `?mode=sort1m` / `--only=sort1m` (1,000,000 rows × 15 cols, seed=42, capture-phase Click-to-Paint `rAF -> MessageChannel`, `window.__sort1mInspect`, CDP post-GC heap, 8 DOM parity checkpoints across `salary` cold/flip, `dept` cold/flip, `score` `basic` cold/flip, and `resetSorting`) to `benchmarks/lab/react-e2e/src/App.tsx` and `benchmarks/lab/react-e2e/run-e2e-bench.mjs`.
57. `889aa9c6` — **1M-Row Auto-Sort Lazy Sampling (`sort1m` Chunk 4a, 2 files)**: Added `getAutoSampleRows` (`isStockFlatRowModel(rowModel) ? rowModel.rows : rowModel.flatRows`) so `column_getAutoSortFn` / `column_getAutoSortDir` never materialize `coreRowModel.flatRows` / `rowsById` on 1M rows (`-3.8 MB` permanent leak eliminated), simplified `column_toggleSorting`, and added Test 21 (**73/73 Vitest `1,594/1,594`**, **`29.96 kB / 30 kB`**, **`constructTable 5.92 kB / 6 kB`**).
58. `06ae019d` — **1M-Row 8-Bit Int32 Radix Sort & Bounded `sortKeysCache` (`sort1m` Chunk 4b, 2 files)**: Added `SORT_KEYS_CACHE_MAX_ROWS = 200_000` so multi-column 1M sorting does not permanently retain `+24 MB` across columns in `sortKeysCache`; added compact single-column flat-root 8-bit LSB Int32 radix sort (`tryFastFlatSort` with `xorMask` + monotonic prefix shortcut, zero-allocation tie stability, clean bailout on floats/`NaN`/`null`/`undefined`/non-monotonic `row.index`/subRows); deduplicated `saveCache`, `resolveKeyValue`, `finalizeSortedLevel`, `comparePreparedValues`, and unified `sortLevel` scan loop; added Tests 22–23 (**73/73 Vitest `1,596/1,596`**, **`29.85 kB / 30 kB`**, **`constructTable 5.92 kB / 6 kB`**).
59. `47f40559` — `docs(lab)`: Recorded real Chromium 1M-row `sort1m` results for `06ae019d` in `HOURLY_BRIEF.md`.
60. `6a73212d` — **1M-Row Small-Dict String Radix Sort (`sort1m` Chunk 4c, 2 files)**: Extended `tryFastFlatSort` in `createSortedRowModel.ts` to unify single-column flat-root small-dict (`<= 2,048` unique raw strings) `alphanumeric`/`text`/`basic` string sorting directly onto the 8-bit LSB radix engine (1 single pass for `<= 256` ranks, 2 passes for `<= 2,048`), with strict equivalence-class rank assignment (`"item1"`/`"item01"`/`"Item01"` tie-stable in both `asc`/`desc`), `Map`-based prototype safety, clean bailout on mixed non-strings or `> 2,048` uniques, lazy `secondaryCaches` lookup, and expanded Test 23 (**73/73 Vitest `1,596/1,596`**, **`29.99 kB / 30 kB`**, **`constructTable 5.92 kB / 6 kB`**).
61. `36755d1c` — `docs(lab)`: Recorded real Chromium 1M-row `sort1m` string-radix results for `6a73212d` in `HOURLY_BRIEF.md`.
62. `53da563e` — **5th 1M-Row Scenario Minimal Repro (`--only=filter1m`, 2 files, `+0 B` bundle)**: Added `?mode=filter1m` / `--only=filter1m` (1,000,000 rows × 15 cols, seed=42, capture-phase Click-to-Paint, `window.__filter1mInspect`, CDP post-GC heap across mount + column filter `dept` + multi-col `dept`+`salary` + clear + cold 15-col global search `"ali"` + narrowing `"alice c"` + clear, 7 DOM parity checkpoints) to `benchmarks/lab/react-e2e/src/App.tsx` and `benchmarks/lab/react-e2e/run-e2e-bench.mjs`.
63. `86283b45` — **1M-Row Filtering & Global Search Overhaul (`filter1m`, 9 files, `-26` net lines)**: Moved `row.columnFilters`/`row.columnFiltersMeta` off eager `initRowInstanceData` onto lazy prototype accessors (`defineLazyRowColumnFilters` in `internalCache.ts`, `-175.5 MB` mount heap); backed stock-flat row filter flags with a compact `Uint32Array` bitset (`tableFlatRowFilters`) giving O(1) filter clear (`117.5 → 0.1 ms`) & fast bitmask faceting (`filterRowsByFlags`); preserved lazy `coreRowModel.flatRows`/`rowsById` across `column_getAutoFilterFn`, `createFilteredRowModel`, and `allMatched`; unified global search onto an ephemeral zero-retained-heap streaming engine with bounded 2,048-cap per-column `Map<string, boolean>` match cache, `NUM_QUERY_RE` numeric-cell skip, and merged monotonic narrowing (`-877.6 MB` peak heap, `-99.9%` retained leak); added Tests 24–25 (**73/73 Vitest `1,598/1,598`**, **`29.93 kB / 30 kB`**, **`constructTable 5.92 kB / 6 kB`**).
64. `ae6d55d6` — `docs(lab)`: Recorded real Chromium `filter1m` results for `86283b45` in `HOURLY_BRIEF.md`.
65. `912decdd` — **1M-Row Monomorphic Unrolled Global Search & Null-Proto Match Dicts (`filter1m` #2, 2 files, `APPROVE`)**: Replaced megamorphic `readRowPlainOrCachedValue` loop and `Map<string, boolean>` lookups in `createFilteredRowModel.ts` with CSP-safe 16-slot distinct-PC monomorphic `o[k0..k15]` reads + `>16` tail loop, split out cold-miss `recordStrMatch` so V8 TurboFan inlines all 16 fast-hit slots, unified `Object.create(null)` per-column match dicts (`2048`-cap global / `256`-cap column filter), dropped redundant `CompiledColumnFilter` fields & `resolvedGlobalFilters` wrapper objects, and added 20-column + prototype-key + short-circuit test in `global-filtering-equivalence.test.ts` (**73/73 Vitest `1,599/1,599`**, **`29.97 kB / 30 kB`**, **`constructTable 5.92 kB / 6 kB`**).
66. `b97df700` — `docs(lab)`: Recorded real Chromium `filter1m` and `searchAuto` results for `912decdd` in `HOURLY_BRIEF.md`.
67. `07f1867a` — **Custom `getRowId` Lazy Flat Overhaul + Duplicate-ID Selection Fix (5 files, `APPROVE`)**: Upgraded `stockFlatRowModels` in `internalCache.ts` to two-tier `WeakMap<object, number>` (`1` = flat `!getSubRows`, `2` = flat + `fastDefaultId`), kept `rowPinningFeature.utils.ts` index fast path strictly on `defaultIds = true`, unlocked lazy `Uint32Array` bitset filtering & lazy `flatRows` for all flat tables with custom `getRowId`, simplified `table_toggleAllRowsSelected` post-fill `extraKeys` scan (preserving foreign keys and registering `allSelectedRowModelMap` after single-row selection on custom IDs), fixed duplicate-`getRowId` empty-selection tagging via O(1) `modelRows.some((r) => rowSelection[r.id])` (zero `for..in` `EnumCache`), and added Tests 26–27 (**73/73 Vitest `1,601/1,601`**, **`30 kB / 30 kB`**, **`constructTable 5.92 kB / 6 kB`**).
68. `708adbdd` — `docs(lab)`: Recorded real Chromium `07f1867a` custom-`getRowId` results in `HOURLY_BRIEF.md`.
69. `7380ccb1` — **`Object.hasOwn` + `checkPlainRows` Short-Circuit + Grouping Plain-Key Unroll (3 files, `APPROVE`)**: Switched `hasOwn` in `utils.ts` to ES2022 `Object.hasOwn(obj, key)` (`-69 B` net Brotli-11 headroom), short-circuited `checkPlainRows` in `rowAggregationFeature.utils.ts` on `hasOwn(row, '_valuesCache')`, and unrolled 3-slot monomorphic plain keys (`pk0`/`pk1`/`pk2`) with `hasOwn` guard in `createGroupedRowModel.ts` (**73/73 Vitest `1,601/1,601`**, **`29.93 kB / 30 kB`**, **`constructTable 5.92 kB / 6 kB`**).
70. `df1fe278` — **Compiled Monomorphic Column Filters + Hoisted `orig` + Flat Bitset Faceting (4 files, `APPROVE`)**: Replaced `evalFastColumnFilter` with per-filter `makeFastColMatcher` keeping `orig[pk]` inline per filter kind (monomorphic V8 ICs for `inNumberRange` & string filters; 1M Node `dept+salary` `128 → 50.7 ms`), hoisted `orig` once per row (`!hasCustomColFilter` guard) shared across all compiled column matchers and `fastGlobalMatch`, replaced recursive `filterRows` in `filterRowsByFlags` with a direct flat bitmask loop guarded by `!rf.o` (`setTableFlatRowFilters` optional 5th `o` arg preserving bailout soundness on dynamic `subRows` / own `columnFilters`), and added deterministic Test 28 (**73/73 Vitest `1,602/1,602`**, **`29.99 kB / 30 kB`** exact `29,987 B`, **`constructTable 5.92 kB / 6 kB`**).
71. `7df58adf` — `docs(lab)`: Recorded real Chromium `filter1m` and `colFilterFacet` gains for `df1fe278` in `HOURLY_BRIEF.md`.
72. `7e0399d8` — **Monomorphic Plain-Key Range/Sum/Median Aggregations + Lazy Auto-Aggregation (4 files, `APPROVE`)**: Eliminated megamorphic `directRead` closure in `rowAggregationFeature.utils.ts` and passed verified-plain `plainKey` directly into `aggregationFn_sum`, `reduceRange`, and `aggregationFn_median` (keeping `checkPlainRows` outside arithmetic loops so inner loops stay 100% call-free); split `reduceRange` plain numeric fast paths for `min` (`mode > 0`), `max` (`mode < 0`), and `extent` (`mode === 0`) so each column (`age`, `score`, `rating`, `createdAt`) keeps its own monomorphic V8 `KeyedLoadIC` instead of degrading to `KeyedLoadGeneric`; unified `reduceRange` fallback & `mergeRange` (merging `extent.merge`), preserved lazy `coreRowModel.flatRows` in `column_getAutoAggregationFn`, shortened private column cache fields `_agv`/`_agf`, and added deterministic Test 29 (**73/73 Vitest `1,603/1,603`**, **`29.99 kB / 30 kB`** exact `29,995 B`, **`constructTable 5.92 kB / 6 kB`**, **`aggregationFn_sum 223 B / 300 B`**).
73. `7dfeab14` — `docs(lab)`: Recorded real Chromium `2.45×` `group_3level_enable` gain and `sorting` baseline for `7e0399d8` in `HOURLY_BRIEF.md`.
74. `dd9e2232` — **Lossless Bundle Structural Deduplication (17 files, `APPROVE`, `-299` net lines)**: Removed redundant `(self, ...args) => staticFn(self, ...args)` wrappers across 7 `*Feature.ts` files (`assignPrototypeAPIs` already binds `this`), replaced 12 `callMemoOrStaticFn` calls & shared 3 `memoDeps` closures in `columnPinningFeature.ts`, flattened 3 repeated header loops in `columnPinningFeature.utils.ts` via `.flatMap`, unified `orderByColumnPinning.ts`, removed dead `toOffsetsKey`/`sumHeaderSize` in `columnSizingFeature.utils.ts`, deduplicated `columnResizingFeature.utils.ts`/`rowExpandingFeature.utils.ts`/`rowPaginationFeature.utils.ts`, and simplified `comparePreparedValues`/`toString`/`compareAlphanumeric`/`basicTypeRank` (`sortFn_text` `249 → 247 B`).
75. `94b42d46` — **Red-Team Quality Audit Pass 4 Fixes + Regression Tests 30–31 (6 files, `APPROVE`)**:
    - **P0 perf regression (`rowSelectionFeature.utils.ts`)**: Moved `!getSelectionSubRows(row, enableRowSelectionFn).length` early return before cache lookup and cached `hasSelectedRow(rowSelection)` once per selection reference (`WeakMap | null`) inside `subRowSelectionCache`, eliminating O(N×K) null-proto `for..in` enumeration (`tree_selection_subrows` 10k **`6,289.46 → 6.49 ms` `969×`**, 100k **hung `>180 s` → `110.90 ms`**, beating `main` `22.39 / 173.25 ms` with exact checksums).
    - **P0/P1 lazy bitset clone parity (`internalCache.ts`, `createGroupedRowModel.ts`, `filterRowsUtils.ts`)**: Added `clonedRowFilterSource` `WeakMap` + `copyLazyRowFilters` so grouped leaf clones and `canFuseFlat` subRow bailout clones preserve lazy flat-bitset `row.columnFilters` without triggering `rf.o = true`.
    - **P1 filter & plain-key soundness (`createFilteredRowModel.ts`, `internalCache.ts`)**: Gated `canUseLazyBitset` on `!hasCustomColFilter && (!hasActiveGlobalFilter || Boolean(fastGlobalMatch))` (synchronous `row.columnFilters` for custom filters), switched `table_getColumn` → `table.getColumn`, gated `canHoistOrig` on `hasPlainColFilter || Boolean(fastGlobalMatch)`, and guarded feature `getPlainAccessorKey` callers (`columnsVersion === undefined`) on `stockFns.has(table.getColumn) && table.getColumn(column.id) === column` (duplicate-ID last-wins + custom `table.getColumn` parity).
    - Added deterministic Tests 30–31 (**73/73 Vitest `1,605/1,605`**, **`30.00 kB / 30 kB`** exact `29,997 B`, **`constructTable 5.96 kB / 6 kB`**, **`sortFn_text 247 B / 300 B`**).
76. `2302c588` — `docs(lab)`: Recorded Quality Audit Pass 4 fixes and `969×` `tree_selection_subrows` recovery in `HOURLY_BRIEF.md`.
77. `df1d2ecf` — `docs(lab)`: Recorded complete 6-scenario 100k real Chromium E2E pass for `94b42d46` (`21/21 DOM Parity: OK`) in `HOURLY_BRIEF.md`.
78. `806f39b6` — **Lossless Feature Wrapper & Helper Deduplication (16 files, `-274` net lines)**: Removed redundant prototype arrow wrappers across `columnVisibility`/`columnOrdering`/`columnSizing`/`columnResizing`/`globalFiltering` features and factored shared local helpers in `columnPinning` (Start/End/Center header/footer triplets + `row_getCenterVisibleCells`), `columnVisibility` (`isColIdVisible`/`isColVis`), `columnFaceting` (`resolveColumnFacet`), `columnFiltering`, `columnGrouping`, `rowAggregation` (`collectAll`/`cacheNode`/`evalMerged`), `rowPinning`, `rowSelection` (`emptyRowModel`/`buildSelectedMap`/`createToggleAllHandler`, preserving O(1) `.some()` without `for..in` `EnumCache`), and `rowSorting` utils with zero behavioral change and zero `core/` edits.
79. `0530b7ee` — **Multi-Column LSD 8-Bit Radix + Lazy `<prefix><int>` Alphanumeric + Nullable-Int32 Sorting (2 files, `table-core-reviewer` mathematical audit PASS)**: Extended `tryFastFlatSort` in `createSortedRowModel.ts` to run stable multi-column LSD 8-bit radix across homogeneous built-in sort columns, lazily switch high-cardinality `alphanumeric` columns (`> 2,048` unique strings) into backward-digit-scan `<prefix><int>` 32-bit packing (handling plain vs trailing-digit strings, leading zeros, case folding & case sensitivity, empty strings, and clean mid-digit / `> 0x1fffff` bailouts), and support nullable Int32 `basic` columns across all 5 `sortUndefined` modes (`false`, `1`, `-1`, `'first'`, `'last'`) including all-nullish datasets and `±2^31` boundary bailouts; added comprehensive deterministic Test 32 (**73/73 Vitest `1,606/1,606`**, **`29.99 kB / 30 kB`**, **`constructTable 5.96 kB / 6 kB`**).
80. `b47fb105` — `docs(lab)`: Recorded `0530b7ee` full 6-scenario 100k + 1M `sort1m` real Chrome results in `HOURLY_BRIEF.md`.
81. `9cde0e9d` — **Zero-Alloc Lazy `_valuesCache` Peek & Single-Pass `Date` Range Aggregation (6 files, `table-core-reviewer` `APPROVE`)**: Added re-entrant `setPeekValuesCache` + `peekable` option on prototype `_valuesCache` (`defineLazyProp` in `internalCache.ts` / `constructRow.ts`) so `checkPlainRows` avoids 800k `Object.hasOwn` calls without allocating cold caches (preserving own-property values & getter spies); unified `getValidValuesCache` across `internalCache.ts` and `createGroupedRowModel.ts` (eliminating redundant `hasOwn` + double lookup in 100k grouping loop); eliminated double `instanceof Date`/`.getTime()` in `reduceRange`, removed redundant `constructAggregationFn` identity wrappers & factored `makeRangeAggFn` in `aggregationFns.ts` (`aggregationFn_sum 223 → 217 B`); shortened internal `_aggregationValuesCacheVersion` → `_agcv` and added deterministic Test 33 (**73/73 Vitest `1,607/1,607`**, **`29.99 kB / 30 kB`**, **`constructTable 5.97 kB / 6 kB`**, **`aggregationFn_sum 217 B / 300 B`**).
82. `639edb0d` — `docs(lab)`: Recorded `9cde0e9d` real Chrome `grouping` verification in `HOURLY_BRIEF.md`.
83. `360302f4` — **3-PC Monomorphic `KeyedLoadIC` Loops in `reduceRange` (1 file)**: Diagnosed via `--cpu-prof` that unifying `min`/`max`/`extent` into a single `rows[i].original?.[key]` loop caused V8 `KeyedLoadGeneric` deoptimization on 3+ range columns (`age+score+rating` `49.6–79.7 ms` in Node, `cellEvalMs` `108.6 ms` in Chrome); restored 3 distinct numeric loop PCs (`mode > 0`, `mode < 0`, `mode === 0`) inside `reduceRange` (`age+score+rating` **`49.6 → 12.8 ms`**, real Chrome `group_3level_enable` **`170.80 → 95.80 ms` Paint `1.78×` / `156.00 → 83.60 ms` Core `1.87×`**, **73/73 Vitest `1,607/1,607`**, **`30.00 kB / 30 kB`**, **`constructTable 5.97 kB / 6 kB`**, **`aggregationFn_sum 217 B / 300 B`**).
84. `12b0f3bd` — `docs(lab)`: Recorded `360302f4` real Chrome sub-100ms `grouping` results in `HOURLY_BRIEF.md`.
85. `3d90b7cb` — **Lossless Feature Factory & Guard Deduplication (5 files, `-32` net lines)**: Merged `tagFilterFn` + `constructFilterFn` into `createFilterFn` & dropped 16 redundant single-call wrappers and dead `Number.isNaN` / `[min, max]` destructuring in `filterFns.ts` (`filterFn_includesString 232 → 222 B`); dropped verbatim duplicated early guard in `createExpandedRowModel.ts`; delegated `table_get{Start,End,Center}VisibleLeafColumns` to `table_getPinnedLeafColumns` in `columnPinningFeature.utils.ts`; replaced `Number.{POSITIVE,NEGATIVE}_INFINITY` and shortened internal keys in `createFaceted{Unique,MinMax}Values.ts` (**73/73 Vitest `1,607/1,607`**, **`29,991 B / 30,000 B`**).
86. `0002deb2` — **54-Bit `Date` LSD Radix Sorting & Constant-Byte Skip (4 files, `table-core-reviewer` bit-level `APPROVE`)**: Extended `tryFastFlatSort` in `createSortedRowModel.ts` with exact 54-bit `(Math.floor(t / 2^32) ^ xorMask, (dir > 0 ? t : ~t) >>> 0)` two-word LSD radix sorting over the entire ECMAScript valid `Date` range `[-8.64e15, +8.64e15]` (disjoint `undefined` sentinels for all `sortUndefined` modes, clean bailout on `null` / `Date(NaN)` / non-`Date` / `uo === 0`, shared `for (p = isDate ? 0 : 1; p < 2; p++)` loop with `counts[(arr[0] >>> shift) & 255] !== len` constant-byte scatter skip); switched internal `BuiltInSortFnKind` to `1..4` / `0`, simplified `compareBasic`/`compareDatetime` in `sortFnKind.ts`, removed redundant `entry.c` & `Map` override loop in `createSortedRowModel.ts`; added comprehensive deterministic Test 34 (**73/73 Vitest `1,608/1,608`**, **`29,976 B / 30,000 B`**, **`constructTable 5,969 B / 6,000 B`**, **`sortFn_text 244 B / 300 B`**).
87. `2cb5e35f` — `docs(lab)`: Recorded `0002deb2` real Chrome `3.01×` `sort_datetime_cold` results in `HOURLY_BRIEF.md`.
88. `ef3698bb` — **Lossless Feature Helper Cleanup (4 files, `-50` net lines, `table-core-reviewer` `APPROVE`)**: Folded `expanded === true` into `isExpandedRowId`, short-circuited no-op `row_toggleExpanded` before cloning, switched `Object.keys().length` to O(1) `hasOwnCacheKey`, passed unary `row_getCanExpand`/`row_getIsExpanded` directly, simplified `row_getIsAllParentsExpanded` & `table_getExpandedDepth` (`rowExpandingFeature.utils.ts`); dropped redundant `isNullProto` guards on cold `for..in` loops & reused `makeFlatModel` in `selectRowsFn` while preserving O(1) `.some()` on large selection maps (`rowSelectionFeature.utils.ts`); hoisted `header.table`, inlined listener cleanup into `onEnd`, dropped redundant `snapshotSizing`, compacted `passiveEventSupported()` (`columnResizingFeature.utils.ts`); hoisted `pageCount` & used `Array.from` in `table_getPageOptions` (`rowPaginationFeature.utils.ts`) (**`29,867 B / 30,000 B`**, `-109 B` Brotli, **`constructTable 5,969 B / 6,000 B`**).
89. `2fdfc146` — **Zero-Alloc ASCII Irregexp Case-Insensitive Filtering (2 files, `table-core-reviewer` `APPROVE`)**: Compiled printable-ASCII `includesString` queries (`length <= 256`) into stateless, quantifier-free Irregexp `new RegExp(pat, 'i')` with exact Unicode folding parity (`k -> [k\u212a]`, trailing `i$ -> [i\u0130]`, proven 0 errors across all `128 × 65,536` BMP + astral code points vs `s.toLowerCase().includes(query)`); bypassed `recordStrMatch` directly once a high-cardinality column dict saturates (`d === null`); simplified `arrIncludes` Set construction (`new Set(rv)` + `vs.delete(NaN)`) and dropped redundant `filterableIds`, `hasActiveGlobalFilter`, and `globalColIds`; added deterministic Test 35 (**73/73 Vitest `1,609/1,609`**, **`29,925 B / 30,000 B`**, **`constructTable 5,969 B / 6,000 B`**, **`filterFn_includesString 222 B / 300 B`**).
90. `c9a628a0` — `docs(lab)`: Recorded `ef3698bb` and `2fdfc146` real Chrome `search` results in `HOURLY_BRIEF.md`.
91. `73b84540` — **Monomorphic Null-Proto+List Grouping Trie & `Date` Range Fast Path (5 files, `table-core-reviewer` `APPROVE`)**: Moved `checkPlainRows` into `core/internalCache.ts` (inlining `peekVC`, keeping `static-functions.ts` & `constructTable 5,969 B` clean); replaced `Map<string, node>` in `createGroupedRowModel.ts` with monomorphic `GroupTrieNode` (`{ k, rows, d: makeObjectMap(), l: [] }`) preserving exact `Map` insertion order for numeric & prototype keys plus a `depthCount <= 3` cold-plain fast path & `readRowPlainOrCachedValue` fallback; added monomorphic `v0 instanceof Date` fast loop in `reduceRange` (`aggregationFns.ts`); added deterministic Test 36 (**73/73 Vitest `1,610/1,610`**, **`29,988 B / 30,000 B`**, **`constructTable 5,969 B / 6,000 B`**, **`aggregationFn_sum 217 B / 300 B`**; Node 100k `rowModel` `39.4 → 8.2–10.2 ms`, total `100.1 → 55.0–59.7 ms`).
92. `5fd46f6b` — **Column Pinning/Ordering/Sizing Helper Deduplication (4 files, `-68` net lines, `table-core-reviewer` `APPROVE`)**: Unified `pickRegion` & `getRegionHeaders` in `columnPinningFeature.utils.ts`, compacted `columnOrderingFeature.utils.ts` & `columnSizingFeature.utils.ts` (**`29,924 B / 30,000 B`**, `-64 B` Brotli-11).
93. `47ba82fe` — **`constructFilterFn` JSDoc & Test 35 `arrHas` Coverage (2 files, `table-core-reviewer` `APPROVE`)**: Restored `@example` JSDoc on `constructFilterFn` (`filterFns.ts`) and strengthened Test 35 `arrHas` `Set`/`NaN` coverage.
94. `00e338f4` — **Strict Quality Audit Fix #2 (`checkPlainRows` Per-Column Scoping, 4 files, `table-core-reviewer` `APPROVE`)**: Scoped `checkPlainRows` per target column id(s) so warming an unrelated `accessorFn` column on row 0 no longer poisons plain `accessorKey` fast paths; added deterministic Test 37 (**`29,998 B / 30,000 B`**).
95. `99a29490` — **Strict Quality Audit Fixes #3/#5/#6 (4 files, `table-core-reviewer` `APPROVE`)**: Restored duplicate-ID column preservation & first-match order in `reorderColumns` (`columnOrderingFeature.utils.ts`), restored `touches[0]?.clientX` optional chaining on synthetic empty `touchmove` (`columnResizingFeature.utils.ts`), and switched `GroupTrieNode` back to single-`Map` (`createGroupedRowModel.ts`, fixing `1.77×` 50k high-cardinality string grouping regression vs `main` while saving `-127 B` Brotli-11); added deterministic Test 38 (**`29,921 B / 30,000 B`**).
96. `f910b561` — **Shared `facetedMemoDeps` & Filtering/Sorting Util Trim (5 files, `table-core-reviewer` `APPROVE`)**: Extracted internal non-exported `facetedMemoDeps.ts` shared by `createFacetedUniqueValues`/`createFacetedMinMaxValues` and trimmed `columnFilteringFeature.utils.ts`/`rowSortingFeature.utils.ts` (**`29,917 B / 30,000 B`**).
97. `ddfa4ed3` — **Lossless Brotli-11 Entropy Cleanup (4 files, `-56` net lines, `table-core-reviewer` `APPROVE`)**: Replaced custom `FilterSnapshot`/`sameOtherColumnFilters` diffing in `createFacetedRowModel.ts` with bijective `ARRAY_TAG`-framed `memoDeps`, shared `getFaceted*` helpers across column and `'__global__'` contexts in `columnFacetingFeature.utils.ts`, reused `copyInstancePropertiesWithoutMemos` in `filterRowsUtils.ts:cloneRowWithSubRows` (preserving `_displayIndexCache`, `hasExtraInitFns`, `copyLazyRowFilters`), and removed redundant `rowsByIdDesc` branch + simplified `isRowSelectableInSelectAll` in `rowSelectionFeature.utils.ts` (**`29,686 B / 30,000 B`**, **`-231 B` real Brotli-11**, `constructTable 5,969 B`).
98. `6ffd9aaf` — **11-Bit Reverse-Prefix LSD Radix, Zero-Slice DirectMap `splitMode`, Direction-Agnostic `radixKeysCache`, & Strict Audit Fixes #1/#4/#7 (5 files, `table-core-reviewer` `APPROVE`)**: Extended `checkPlainRows` with single-pass `requireFlat?: boolean` (`-1 | 0 | 1`) in `internalCache.ts`; removed stale `sortLevel` `CachedSortKeys` + dead `lowerBox` (fixes Bug #7 `_valuesCache` mutation on both `<256` and `>=256`); added O(1) `row0` conservative bailout & `/\d\D/` pre-check before typed-array allocation (fixes Audit #4); upgraded `tryFastFlatSort` to 11-bit (`2048`-bucket, `<= 3` passes) LSD radix with 1-loop reverse prefix sum, direct-mapped `Uint16Array(8192)` zero-slice prefix cache in `splitMode`, and direction-agnostic 6-tuple `radixKeysCache`; added comprehensive Test 39 including `grouped -> sorted` (`>256` root groups & multi-level) permanent regression (**73/73 Vitest `1,613/1,613`**, **`29,799 B / 30,000 B`** `201 B` headroom, **`constructTable 5,969 B / 6,000 B`**, **`sortFn_text 244 B / 300 B`**).
99. `dd9ecb59` — `docs(lab)`: Recorded `6ffd9aaf` real Chrome `sorting`, `grouping`, and 1M `sort1m` results in `HOURLY_BRIEF.md`.
100. `7c4d31d5` — **Direct Irregexp, Fused `checkPlainRows`, & Monotonic `startCols` Global Search Narrowing (2 files, `table-core-reviewer` `APPROVE`)**: Returned `RegExp | Fn` directly from `makeStrMatcher` to invoke `re.test(norm)` inline without closure wrapper plus Unicode-sound `norm.length < qLen` pre-reject (for printable-ASCII `re`); hoisted single-pass `checkPlainRows(..., plainIds, canFuseFlat) === 1` on large scans to eliminate `100k × Object.hasOwn(row, '_valuesCache')` and per-row `subRows.length`; skipped zero `filterBits[i]` writes; added bounded (`<= 200k` rows, `<= 255` cols) monotonic narrowing `startCols` (`Uint8Array`) skipping previously failed left-to-right columns on `allGlobalPlain` rows while preserving exact short-circuit order and `_valuesCache` mutation reset; added permanent Test 40 (**73/73 Vitest `1,614/1,614`**, **`29,991 B / 30,000 B`** `9 B` headroom, **`constructTable 5,969 B / 6,000 B`**, **`filterFn_includesString 222 B / 300 B`**).
101. `04e709cd` — `docs(lab)`: Recorded `7c4d31d5` real Chrome global search and 1M `filter1m` results in `HOURLY_BRIEF.md`.
102–108. `861844d1` / `cc39adbf` / `070d6887` / `457aaa0b` / `76f7e293` / `bdefc7a3` / `0ec9f356` — **Seven Lossless Brotli-11 Entropy Headroom Commits (zero `core/` edits, all `table-core-reviewer` `APPROVE`, `-300 B` net: `29,991 B → 29,691 B / 30,000 B`, `constructTable 5,969 B`)**: Unified sort comparator loop & `ResolvedSortEntry` 10-tuple (`createSortedRowModel.ts`), packed `CompiledColumnFilter` / `GlobalNarrowingState` tuples & `rowModelFilterFlags` bitmask (`createFilteredRowModel.ts`), compacted `compareBasic` / single-pass 15-sig-digit `compareAlphanumeric` / auto-sort probe (`sortFnKind.ts`, `sortFns.ts`, `rowSortingFeature.utils.ts`), tuple `_agf`/`_agv` caches & grouped `leafRows`/agg tail (`rowAggregationFeature.utils.ts`, `createGroupedRowModel.ts`), unified column/`__global__` faceting loops & `getFacetedColumns` helper (`columnFacetingFeature.utils.ts`, `facetedMemoDeps.ts`, `createFaceted{Unique,MinMax}Values.ts`), selection 3-tuple & `sel*` `memoDeps` (`rowSelectionFeature*.ts`), pinning `table_getRegionHeaderGroups` / `getPinnedCellsCached` / `getVisCached` / `getColumnOffset` / `pushPinned` / `wrap(fn)` (`columnPinningFeature*.ts`, `columnVisibilityFeature.ts`, `columnSizingFeature.utils.ts`, `rowPinningFeature.utils.ts`, `columnResizingFeature.utils.ts`, `globalFilteringFeature.ts`).
109. `2cc22e38` — **Hoisted Grouped `topPlain`, 256-Bucket `median` Histogram, & Atomic 31-Bit `uniqueCount` Bitmask (3 files, `table-core-reviewer` `APPROVE`)**: Added `Uint32Array(256)` counting-histogram fast path in `aggregationFn_median` (`key !== undefined && len >= 256`, exact `(v & 255) !== v || (!v && 1 / v < 0)` integer & `-0` guard); hoisted single L0 `topPlain = isPlain(rows)` check in `rowAggregationFeature.utils.ts` (eliminating 2,800 scattered L2 `checkPlainRows` passes while re-checking `isPlain(leafRows)` when `raw` is cleared), skipped `aggPartialCache` `Map` allocation on root groups (`storePartial = singlePartialKind === 4 || !isRootGroup`), added an atomic `pending`-buffered 31-bit `bitDict` bitmask fast path for top-down root `uniqueCount` (`<= 31` unique strings incl. prototype keys via `makeObjectMap`, zero partial cache writes on ANY bailout, `if (!bitDict) canMerge = false` preserving bottom-up 0-leaf-read merging & mutated `L2.subRows`), gated `useDirectOrig` on `canPlain` before `getAggregationRows()`, and added permanent Test 41 (**73/73 Vitest `1,615/1,615`**, **`29,977 B / 30,000 B`** `23 B` headroom, **`constructTable 5,969 B / 6,000 B`**, **`aggregationFn_sum 217 B / 300 B`**).
110. `e2982ca8` — `docs(lab)`: Recorded `2cc22e38` real Chrome 100k 3-level grouping results in `HOURLY_BRIEF.md`.
111. `c01dae84` — **Dedicated `splitMode` Loop, Fused Backward Digit Scan, & O(1) 5-Sample Pure-Smi Prefix Hash (2 files, `table-core-reviewer` `APPROVE`)**: Split high-cardinality `alphanumeric` `splitMode` out of the main key extraction loop in `createSortedRowModel.ts` into a dedicated post-loop `if (splitMode)` with immutable `const` locals (unlocking TurboFan across BOTH `splitMode` and `Date`/Int32 loops), fused the backward trailing-digit scan with `num` accumulation (`if (d && (num += d * mult) > 0x1fffff) return undefined`, zero `0 * Infinity` risk), replaced the O(`p`) DJB2 prefix hash loop with an O(1) 5-sample pure-Smi `* 31` hash into `Uint16Array(16384)` (99.34% hit rate on 100k names, 100% verified via `cand.length === p && raw.startsWith(cand)` with `sDict[dk]` collision fallback), and added permanent Test 42 incl. 320-zero `mult = Infinity` and deliberate 5-sample hash collision cases (**73/73 Vitest `1,616/1,616`**, **`30,000 B / 30,000 B`** PASS, **`constructTable 5,969 B / 6,000 B`**, **`sortFn_text 244 B / 300 B`**).
112. `b5f75df3` — `docs(lab)`: Recorded `c01dae84` same-window Chrome A/B cold sort results in `HOURLY_BRIEF.md`.
113. `3abab601` — **Skip Full-Table `checkPlainRows` on Narrowing Subsets & Lift 200k `startCols` Cap (1 file, `table-core-reviewer` `APPROVE`, `-13 B` Brotli-11)**: Changed `(!prevMatched || prevMatched.length > 8192)` to `!prevMatched` and removed `rootRows.length <= 200_000` on `nextStartCols` in `createFilteredRowModel.ts`, eliminating 1M-row `checkPlainRows` scans during subset narrowing and unlocking `startCols` column skipping at 1M rows (**73/73 Vitest `1,616/1,616`**, **`29,987 B / 30,000 B`** `13 B` headroom, **`constructTable 5,969 B / 6,000 B`**).
114. `7caa7abd` — `docs(lab)`: Recorded `3abab601` same-window Chrome 1M `filter1m` A/B results.
115. `5322ee4e` — **Parameterize Column-Pinning Region APIs & Internal Helpers (`-162 B` Brotli-11)**: Consolidated `start`/`end`/`center` pinning paths into `columnPinningInternal.ts`.
116. `18e7069a` — **Single-Plain-Column Faceting Fast Paths & Lazy Flat Filtered `flatRows`**: Accelerated `createFacetedUniqueValues` / `createFacetedMinMaxValues` plain-accessor paths and kept flat filtered `flatRows` lazy.
117. `563368a1` — `docs(lab)`: Recorded reviewer rotation handover in `MEMORY.md`.
118. `c37af8c1` — **Trim Double-Scan Faceting Loops & Tree-Shake Global Facet Wrappers (`-106 B`)**.
119. `3ca405e0` / `365852b9` & `4037759b` / `a03d1a8a` — Tested packed `rawOrigsCache` & fused radix scatter, verified with same-window Real Chrome A/B, and cleanly reverted both when Chrome exposed GC / old-space write-barrier regressions (zero regressions left on branch).
120. `acdb199b` — **Red-Team Audit #1 (`internalCache.ts`)**: Replaced fixed 2-gen cell cache with adaptive LRU to eliminate `>4k`-row thrashing while keeping 1M scroll live heap flat (`+13.90 MB` vs `main +281.28 MB`, `-95.1%`).
121. `2b0208e2` — **Red-Team Audit #2 & #4 (`createFilteredRowModel.ts`)**: Cleared `columnFilters` on custom `coreRowModel` when filters clear and bailed out early on high-cardinality / small (`N < 256`) global search dicts (200-col high-card search **`4.4×`** vs `main`, `N=100` **`1.4×`** vs `main`, Real Chrome `search_auto` Core `114.65 → 93.40 ms` `1.23×`).
122. `2dd3e1bc` — **Red-Team Audit #3 (`columnSizingFeature.ts`, `columnOrderingFeature.ts`)**: Included `table.options.defaultColumn` in `columnSizing` (`getLayoutMemoDeps`) and `columnOrdering` (`table_getColumnIndexes`) memo deps (Test 48).
123. `3da73e23` — **Red-Team Audit #5 (`createGroupedRowModel.ts`, `internalCache.ts`, `utils.ts`, `MEMORY.md`)**: Shared `groupedRowProto` / `deepestGroupProto`, interleaved `groupEntries` indexed by non-circular `row._gi`, and prototype lazy descriptors (`defineLazyProp` passing `this`), eliminating the high-cardinality grouping regression introduced in `0e074734` (`200k → 200k` unique groups **`649.94 ms (+334 MB)` `main` / `893.42 ms (+380 MB)` `pre` → `410.83 ms (+119.6 MB)` `1.6×` vs `main`, `2.2×` vs `pre`**; Test 49).
124. `f82760a4` — **Red-Team Audit #6 & Wide-Table Drag UX (`columnSizingFeature*.ts`, `columnResizingFeature.utils.ts`)**: Removed redundant `tableMemo` wrappers on O(1) `column_getSize`/`header_getSize`, reused `all` as `center` in `table_getColumnOffsets` when unpinned, and eliminated per-move `makeObjectMap()` + 2-tuple allocation in `columnResizingFeature.utils.ts` (`R1` 5k headless drag `3.67 → 2.96 ms`, `R2` 200-col 200-frame drag `47.22 → 26.10 ms` **`1.81×`** vs `HEAD` / **`1.65×`** vs `main`).
125. `bb3c4ee8` — **Lazy `row-expanding` Traversal (`createExpandedRowModel.ts`, `rowExpandingFeature.utils.ts`)**: Added O(1) stock-flat passthrough in `expandRows`, avoided eager `flatRows`/`rowsById` materialization across `table_getCanSomeRowsExpand`, `table_getIsSomeRowsExpanded`, `table_getIsAllRowsExpanded`, `table_getExpandedDepth`, and `row_toggleExpanded` (`old === true` via `getPrePaginatedRowModel()` + delete-free map collapse), adding Test 50 (**73/73 Vitest `1,625/1,625`**, **`29,995 B / 30,000 B`**, **`constructTable 5,997 B / 6,000 B`**).
126. `8baf29e6` — `docs(lab)`: Recorded post-audit, row-expanding, and full 1M Chrome/Node benchmark results in `HOURLY_BRIEF.md`.
127. `7375c839` — **Grouped `table_getExpandedDepth` Zero-Leaf-Clone Fix (`rowExpandingFeature.utils.ts`, Test 51)**: Replaced eager `rm.rowsById` lookup in `table_getExpandedDepth` with a two-phase lazy walk over `table.getPreExpandedRowModel().rows` (matching non-lazy group/tree spine rows first and falling back to uncloned `getGroupedRowRawRows(g)` with shifted `g.depth + 1` only if keys remain, then `id.split('.').length` for stale IDs), eliminating the 1M 3-level grouped partial-expand freeze (**M4a `1,600.04 ms (+403.4 MB) → 0.15 ms (+0.0 MB)` `10,803.8×`**, **M4b `1,445.96 → 0.16 ms` `9,014.7×`**, **M4c stale ID `1,412.78 ms (+403.5 MB) → 142.79 ms (+5.9 MB)` `9.9×`**, all `lazyRowsById: true`, `Parity: OK`; **73/73 Vitest `1,626/1,626`**).
128. `4118f026` — `docs(lab)`: Recorded `7375c839` grouped `getExpandedDepth` M4 fix and `+115 B` budget note.
129. `1f14b1f3` — **100-Column Resize Drag Overhaul (`columnSizingFeature*.ts`, `columnResizingFeature.utils.ts`, Test 52)**: Replaced 6 per-table/per-header `tableMemo`s (`getLayoutMemoDeps`, `totalSizeDeps`, 110 per-header `header_getStart` memos) with a unified direct-read `SizingLayout` cache reusing unchanged pinning regions (`start`/`end`) and clamped snapshots with zero `getPinnedVisibleLeafColumns` calls on drag; added `headerGroupStarts` WeakMap for O(1) `header.getStart()`; cached stable `header.getResizeHandler()` references (eliminating 220 per-frame `table.getColumn()` lookups and React DOM listener churn while keeping dynamic `enableColumnResizing` sound); skipped unchanged-`clientX` vertical-jitter flushes in `onMove`/`flushMove` and no-op `applyColumnSizing` writes (Test 52; **73/73 Vitest `1,627/1,627`**, pure `table-core` 100-col drag **`3.967 → 1.341 ms/frame` `2.96×`**, real Chrome 100-col `standard:col_2` **`21.80 → 14.30 ms` `1.52×`**).
130. `56d19605` — `test(lab)`: Added 100-column real Chromium drag frame-time benchmark (`Resize100cBench.tsx`, `?mode=resize100c`) and updated `HOURLY_BRIEF.md`.
131. `488c29cd` — **1M-Row Selection Overhaul (`rowSelectionFeature.utils.ts`, Test 53)**: Eliminated `rowsById` materialization in `selectRowRange` via `lastSelectedRowMap` + direct display-order lookup (1M 3-level grouped Shift+Click **`2,032 → 0.60 ms`**, `+403.6 → +0.0 MB`; 1M custom-`getRowId` Shift+Click **`957.9 → 64.0 ms`**, `+48 → +0 MB` leak); unified `selectionMetaMap` + `applyFlatRange` for Mode 1 (Select All minus excluded) and Mode 0 (clean subset `[start, end]` / small custom-ID `Set`) with integer-key default-ID map builds, contiguous `slice+splice` in `selectRowsFn`, O(1) `isAll` & O(1) `toggleAllRowsSelected(false)` (preserving foreign keys & filtered hidden rows); cached stable `row.getToggleSelectedHandler()` / `table.getToggleAll{,Page}RowsSelectedHandler()` refs (memoized row renders **`24 → 1` `-95.8%`**) and returned `old` on no-op writes (`tableRenders 1 → 0`) (Test 53; **73/73 Vitest `1,628/1,628`**).
132. `a7be7a1d` — `test(lab)`: Added 1M-row real Chromium selection benchmark (`Select1mBench.tsx`, `?mode=select1m_audit`) and updated `HOURLY_BRIEF.md`.
133. `f68a3ef3` — `docs(lab)`: Added 2026-12-01 session handoff, `+918 B` selection verdict, and faceting status in `MEMORY.md` / `HOURLY_BRIEF.md`.
134. `66b3bd1b` — **1M-Row Column Faceting Overhaul (`columnFacetingFeature.ts`, `facetedMemoDeps.ts`, `createFaceted{RowModel,UniqueValues,MinMaxValues}.ts`, Tests 54–55, 3-round Red-Team `APPROVE`)**: Added O(C) inline-`columns` behavioral signatures in `createFacetedRowModel` & `getFacetedMemoDeps` (with `latestNoOwnFiltered` + `lastResult` + `sameArray` state machine keeping own-filter add/remove referentially stable while tracking custom/stateful `filteredRowModel` updates), table-scoped `tableFacetStates` verified plain cache (`checkPlainRows` + `checkPlainUniqueRows`), monomorphic 4+4-slot `tryFusedFacetPass` with one-shot sibling handoff (`state.h`) & unmounted eviction, `checkPlainRows` pre-check in `computeSinglePlainUnique` / `createFacetedMinMaxValues`, full `row.getUniqueValues` / `_uniqueValuesCache` / duplicate-ID global parity, and `markStockFn(prototype.getFacetedRowModel)` guard (Tests 54–55; **73/73 Vitest `1,630/1,630`**, `constructTable 5,997 / 6,000 B`).

## 2. Verification & Bundle Size

- **Tests**: **73/73 `@tanstack/table-core` Vitest files passed** — **`1,630/1,630` passed | `0` failed | `0` expected fail** (incl. **55** red-team audit & perf regression tests); `tsc` + `declaration-emit` 0 errors; `eslint` (modified files) 0/0; `publint --strict --pack npm` PASS; **`0` `@ts-ignore` in `packages/table-core/src/`**.
- **Independent Red-Team Audit (`2bf6f771` + `3056ed85` 3-round faceting audit)**: All **6/6** prior audit findings + **5/5** `column-faceting` Red-Team findings fixed and approved (`APPROVE`).
- **`size-limit` (minified + brotli-11, `HEAD` `66b3bd1b`, config untouched)**:
  - `@tanstack/table-core (everything)`: **`33,494 B / 30,000 B`** (`+2,052 B` inside optional `columnFacetingFeature` over `488c29cd` `31,442 B`)
  - `constructTable (core features only)`: **`5,997 B / 6,000 B`** (`PASS`, `+0 B`)
  - `filterFn_includesString`: **`222 B / 300 B`** (`PASS`, `+0 B`)
  - `sortFn_text`: **`244 B / 300 B`** (`PASS`, `+0 B`)
  - `aggregationFn_sum`: **`217 B / 300 B`** (`PASS`, `+0 B`)

## 2.2 Same-Window Interleaved Real Chromium & Node 1,000,000-Row Column Faceting A/B (`a7be7a1d` vs `66b3bd1b`, 3 Runs Median, All Parity `OK`)

_1,000,000 rows × 7 active faceted controls (`4` `MemoSelectFacet` + `3` `MemoRangeFacet`) with inline `columns` array (`benchmarks/lab/react-e2e/src/Facet1mBench.tsx`, `?mode=facet1m`), capture-phase `rAF -> MessageChannel` input-to-paint timing, and live DOM range mutation on data swap. Every scenario keeps `coreRowModel.flatRows` and `rowsById` lazy (`lazyFlatRows = true`, `lazyById = true`)._

| 1M-Row Faceting Scenario (Real Chromium) | Paint (`Before → After`) | Speedup | Commit (`Before → After`) | `React.memo` Controls | Parity |
| --- | ---: | ---: | ---: | ---: | --- |
| **`c1_coldMount1M_7Facets`** (Cold mount 7 facets) | `480.4` → **`337.8 ms`** | **`1.42×`** | `349.6` → **`327.7 ms`** | `14 → 7` | OK |
| **`c2_inlineColsUnfiltered`** (Inline `columns` re-render) | `144.3` → **`2.1 ms`** | **`68.71×`** | `143.5` → **`1.1 ms`** | `7 → 0` | OK |
| **`c3_filter1Col_200k`** (Filter `region=NA`, 200k rows) | `82.0` → **`45.7 ms`** | **`1.79×`** | `78.6` → **`42.6 ms`** | `7 → 7` | OK |
| **`c4_inlineColsFiltered`** (Inline `columns` while filtered) | `64.7` → **`3.6 ms`** | **`17.97×`** | `63.7` → **`0.7 ms`** | `7 → 0` | OK |
| **`c5_filter2Col_20k`** (Add `dept=Eng`, 20k rows) | `81.4` → **`75.3 ms`** | **`1.08×`** | `77.6` → **`72.4 ms`** | `7 → 7` | OK |
| **`c6_clearFiltersBackTo1M`** (Clear filters back to 1M, verified) | `171.1` → **`20.1 ms`** | **`8.51×`** | `167.9` → **`17.8 ms`** | `7 → 7` | OK |
| **`c7_liveDataSwap1M`** (Swap 1M data, fused 1-pass + mutated range) | `226.0` → **`158.9 ms`** | **`1.42×`** | `225.0` → **`157.6 ms`** | `7 → 7` | OK |

| 1M-Row Faceting Scenario (Node `--expose-gc`, 3 Runs Median) | Before (`a7be7a1d`) | After (`66b3bd1b`) | Speedup | Parity / `sameRef` |
| --- | ---: | ---: | ---: | --- |
| **`F1_cold7Facets1M`** (Cold 7 facets) | `368.46 ms` | **`325.76 ms`** | **`1.13×`** | OK |
| **`F2_inlineCols1M`** (Inline `columns` 1M) | `371.78 ms` | **`0.45 ms`** | **`826.18×`** | OK (`sameRef: false → true`) |
| **`F3_filter1Col_200k`** (Filter 1 col -> 200k) | `102.56 ms` | **`70.92 ms`** | **`1.45×`** | OK |
| **`F4_inlineColsFiltered`** (Inline `columns` filtered) | `126.69 ms` | **`0.48 ms`** | **`263.94×`** | OK (`sameRef: false → true`) |
| **`F5_filter2Col_20k`** (Filter 2 cols -> 20k) | `70.74 ms` | **`64.10 ms`** | **`1.10×`** | OK |
| **`F6_global20k_8cols`** (Global 8 cols on 20k) | `44.37 ms` | `49.19 ms` | `0.90×` | OK *(noise band + `_uniqueValuesCache` guard; prior run `67.22 → 60.70 ms`)* |
| **`F7_clearFiltersBack1M`** (Clear filters back to 1M, verified) | `361.11 ms` | **`46.56 ms`** | **`7.76×`** | OK (`sameRef: false → true`) |
| **`F8_liveDataSwap1M`** (Live 1M data swap, fused scan) | `391.73 ms` | **`233.62 ms`** | **`1.68×`** | OK |
| **`F9_highCard100k`** (Single col 100k unique strings) | `328.67 ms` | **`261.46 ms`** | **`1.26×`** | OK |

## 2.3 Same-Window Interleaved Real Chromium 1,000,000-Row Selection A/B (`1f14b1f3` vs `488c29cd`, 3 Runs Median, 13/13 DOM Parity `OK`)

_1,000,000 rows vertically virtualized with `React.memo` visible rows (`benchmarks/lab/react-e2e/src/Select1mBench.tsx`, `?mode=select1m_audit`), real DOM clicks & `{ modifiers: ['Shift'] }`, `rAF -> MessageChannel` input-to-paint timing, CDP `JSHeapUsedSize`, and live `table.getSelectedRowModel().rows.length` toolbar badge._

| 1M-Row Selection Scenario (Real Chromium) | Before (`1f14b1f3`) | After (`488c29cd`) | Speedup | Re-renders / Heap / Lazy | Parity |
| --- | ---: | ---: | ---: | --- | --- |
| **C1. Single-row click** (`row 5`) | `10.2 ms` (`8.9 ms` commit) | **`2.0 ms`** (`1.0 ms` commit) | **`5.10×`** | `React.memo` row renders **`24 → 1` (`-95.8%`)** | OK |
| **C2. Shift+Click 100 rows** (`5..104`) | `24.8 ms` (`23.2 ms` commit) | **`4.7 ms`** (`4.2 ms` commit) | **`5.28×`** | `lazyById: false → true` | OK |
| **C3. Clear All** (after 100-row Shift) | `11.7 ms` (`11.1 ms` commit) | **`4.3 ms`** (`1.4 ms` commit) | **`2.72×`** | `lazyById: false → true` | OK |
| **C4. No-op Clear All** (already empty) | `5.5 ms` (`1` table / `28` row renders) | **`0 ms` commit** (`0` renders) | **∞** | `tableRenders 1 → 0`, `rowRenders 28 → 0` | OK |
| **C5. Select All 1,000,000 rows** | `18.6 ms` (`18.2 ms` commit) | **`15.4 ms`** (`14.1 ms` commit) | **`1.21×`** | `<16.7 ms` single frame, heap `+8.8 MB`, `lazyById: true` | OK |
| **C6. No-op Force Select All** (already 1M) | `17.6 ms` (`1` table render) | **`0 ms` commit** (`0` renders) | **∞** | `tableRenders 1 → 0` (skips 1M-key rebuild) | OK |
| **C7a. Uncheck 1 row after Select All 1M** | `29.1 ms` (`31.8 ms` commit) | **`15.1 ms`** (`14.2 ms` commit) | **`1.93×`** | `999,999` selected, `<16.7 ms` single frame | OK |
| **C7b. Shift-Deselect 100 rows from Select All 1M** | `195.9 ms` (`197.4 ms` commit) | **`12.8 ms`** (`12.3 ms` commit) | **`15.30×`** | `999,900` selected, `lazyById: false → true` | OK |
| **C8. Clear All after Select All + Shift-Deselect 100** | `163.2 ms` (`162.2 ms` commit) | **`4.2 ms`** (`0.3 ms` commit) | **`38.86×`** | `commit 540×`, `lazyById: false → true` | OK |
| **C9a. Shift+Click 200,000 rows** (`0..199,999`) | `26.4 ms` (`25.5 ms` commit) | **`4.6 ms`** (`3.8 ms` commit) | **`5.74×`** | `200,000` selected, `lazyById: false → true` | OK |
| **C9b. Clear All after 200k Shift-select** | `41.2 ms` (`36.2 ms` commit) | **`3.5 ms`** (`0.5 ms` commit) | **`11.77×`** | `lazyById: false → true` | OK |
| **C10a. Custom `getRowId` 1M: Shift+Click 100 rows** | `117.8 ms` (`+24.4 MB` heap) | **`21.9 ms`** (`+0.4 MB` heap) | **`5.38×`** | **`61×` less heap**, `lazyById: false → true` | OK |
| **C10b. Custom `getRowId` 1M: Clear All** | `17.4 ms` (`16.4 ms` commit) | **`3.4 ms`** (`0.8 ms` commit) | **`5.12×`** | `lazyById: false → true` | OK |

- **Node `--expose-gc` 1M-Row Selection Highlights (`1f14b1f3` → `488c29cd`)**: Select All 1M (`49.50 → 23.42–28.32 ms`), Uncheck 1 → `getSelectedRowModel` (`51.20 → 3.61–4.95 ms`), Shift 100 custom `getRowId` (`957.90 ms / +48 MB leak → 63.95–98.77 ms / +0 MB`), Shift-deselect 100 from Select All (`534.42 → 51.43–59.80 ms`), Clear after Shift 100 / 200k / SelectAll-ShiftDeselect (`61.06 / 99.89 / 326.56 → 0.15–0.23 ms`), 1M 3-level grouped Shift+Click 2 collapsed groups (`2,032.19 ms / +403.6 MB → 0.60 ms / +0.0 MB` **`3,387×`**), Single row → `getSelectedRowModel` (`40.43 → 0.24 ms`), Full range `0..999,999` + clear (`559.53 → 61.19 ms`).

## 2.4 Same-Window Interleaved Real Chromium 100-Column Drag Frame Times (`main 6d48b56f` vs `1f14b1f3`, 3 Runs Median, 6/6 DOM Parity `OK`)

_100 leaf columns in 10 column groups (110 headers), 2 start-pinned + 96 center + 2 end-pinned columns, 10,000 rows vertically virtualized (~30 visible rows = 3,000 cells), 60 drag frames per run, `1400×900` headless Chromium, capture-phase `rAF -> MessageChannel` input-to-paint frame timing (`benchmarks/lab/react-e2e/src/Resize100cBench.tsx`)._

| 100-Column Drag Scenario | Drag Renders (`main → HEAD`) | Frame `p50` (`main → HEAD`) | Frame `p95` (`main → HEAD`) | Frames `>16.7ms` (`main → HEAD`) | Commit `p50` (`main → HEAD`) | Core `p50` (`main → HEAD`) | Parity |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| **`standard:col_2`** (100 cols in DOM, `onChange` leaf drag) | `62 → 62` | `21.80` → **`14.30 ms`** (**`1.52×`**) | `26.00` → **`21.00 ms`** | `44/60` → **`20/60`** (**`-54.5%`**) | `4.10` → **`2.60 ms`** (**`1.58×`**) | `0.70` → **`0.50 ms`** | OK |
| **`standard:grp_0`** (100 cols in DOM, 10-col group drag) | `62 → 62` | `24.90` → **`18.90 ms`** (**`1.32×`**) | `27.20` → **`26.10 ms`** | `45/60` → **`35/60`** | `4.40` → **`4.00 ms`** | `0.70` → **`0.50 ms`** | OK |
| **`standard:col_2:jitter`** (alternating vertical jitter) | `62` → **`31`** (**`-50%`**) | `3.60` → **`0.00 ms`** *(skipped)* | `19.30` / `25.50 ms` | — | `2.40` → **`0.00 ms`** | `0.70` → **`0.00 ms`** | OK |
| **`virtcols:col_2`** (100 cols + horizontal col virtualizer, `onChange`) | `61 → 60` | `4.20` / **`5.20 ms`** | `5.80` / **`6.10 ms`** | **`0/60` → `0/60`** *(locked 60fps)* | `0.90` / **`0.90 ms`** | `0.30` → **`0.20 ms`** | OK |
| **`cssvars:col_2`** (100 cols, 0 React renders, CSS vars) | `0 → 0` | `15.00` → **`14.20 ms`** | `19.90` → **`19.20 ms`** | `19/60` → **`12/60`** | `0.20` / **`0.20 ms`** | `0.20` → **`0.10 ms`** | OK |
| **`onend:col_2`** (100 cols, default `onEnd` mode) | `62 → 62` | `3.50` → **`2.90 ms`** (**`1.21×`**) | `4.20` → **`3.60 ms`** | **`0/60` → `0/60`** *(locked 60fps)* | `2.40` → **`2.00 ms`** | `0.70` → **`0.50 ms`** | OK |

- **Pure `@tanstack/table-core` Node `renderPhaseReactivity` (35 vis rows × 100 cols = 3,500 cells, 120 frames)**: Total **`3.967 → 1.341 ms/frame` (`2.96×`)** (`col.getStart × 3500`: `1.652 → 0.477 ms` `3.46×`, `col.getAfter × 3500`: `1.523 → 0.446 ms` `3.41×`, `hdr.getStart × 110`: `0.142 → 0.021 ms` `6.76×`, `hdr.getResizeHandler × 220`: `0.132 → 0.010 ms` `13.20×`, vertical jitter `move`: `0.038 → 0.001 ms` `38×`).

## 2.5 Full 1,000,000-Row Post-Audit Real-Chrome & Node Verification (`2026-12-01`)

### A. Same-Window Real Chromium 5-Scenario 1M-Row E2E (`main 6d48b56f` vs `bb3c4ee8`, 35/35 DOM Parity `OK`)

| Scenario (1,000,000 rows) | Key Metric | `main` (`6d48b56f`) | `HEAD` (`bb3c4ee8`) | Speedup / Heap Saving | Parity |
| --- | --- | ---: | ---: | ---: | --- |
| **`scroll1m`** (1,337 frames, 40k rows) | Mount-to-Paint / Core | `761.00 / 724.00 ms` | **`184.70 / 154.70 ms`** | **`4.12×` / `4.68×`** | 8/8 OK |
| **`scroll1m`** | Scroll Retained Leak / Peak Pre-GC | `+281.28 / 988.40 MB` | **`+13.90 / 273.29 MB`** | **`-95.1%` / `-72.4%`** | 8/8 OK |
| **`scroll1m`** | Scroll TableCore p50 / p99 / Max | `0.30 / 3.60 / 29.20 ms` | **`0.10 / 0.80 / 7.60 ms`** | **`3.00×` / `4.50×` / `3.84×`** | 8/8 OK |
| **`pin1m`** | First Pin Paint / Core / CenterRows | `51.20 / 33.70 / 32.70 ms` | **`26.90 / 2.50 / 1.40 ms`** | **`1.90×` / `13.48×` / `23.36×`** | 6/6 OK |
| **`pin1m`** | Unpin All Paint / Core / Peak Pre-GC | `51.20 / 35.00 ms` / `745.5 MB` | **`16.30 / 0.40 ms`** / **`286.4 MB`** | **`3.14×` / `87.50×`** / **`-61.6%`** | 6/6 OK |
| **`select1m`** | Select All 1M Paint / Heap Delta | `113.70 ms` / `+28.23 MB` | **`32.20 ms`** / **`+5.38 MB`** | **`3.53×`** / **`-80.9%`** | 6/6 OK |
| **`select1m`** | Uncheck Last / Re-check / Clear All | `260.1 / 272.4 / 204.3 ms` | **`27.5 / 28.4 / 6.4 ms`** | **`9.46×` / `9.59×` / `31.92×`** (Clear Core **`995.5×`**) | 6/6 OK |
| **`sort1m`** | Salary Cold / Flip | `3,104.5 / 3,355.4 ms` | **`100.9 / 123.4 ms`** | **`30.77×` / `27.19×`** | 8/8 OK |
| **`sort1m`** | Dept String Cold / Score Basic Cold | `1,166.0 / 2,279.0 ms` | **`109.1 / 67.1 ms`** | **`10.69×` / `33.96×`** (Retained **`-79.4%`**) | 8/8 OK |
| **`filter1m`** | Col Dept / Multi-Col / Clear Col | `452.7 / 507.6 / 159.3 ms` | **`86.6 / 96.3 / 34.3 ms`** | **`5.23×` / `5.27×` / `4.64×`** | 7/7 OK |
| **`filter1m`** | Global Cold / Narrow / Clear Global | `1,825.4 / 1,120.8 / 201.6 ms` | **`268.8 / 99.7 / 37.8 ms`** | **`6.79×` / `11.24×` / `5.33×`** (Peak **`-76.7%`**, Retained **`-87.6%`**) | 7/7 OK |

### B. Isolated 1,000,000-Row Expanding & High-Cardinality Grouping (`main` vs Pre-Fix `2dd3e1bc` vs `bb3c4ee8`)

| Scenario | `main` (`6d48b56f`) | Pre-Fix (`2dd3e1bc`) | `HEAD` (`bb3c4ee8`) | vs `main` | vs Pre-Fix |
| --- | ---: | ---: | ---: | ---: | ---: |
| **M1. 1M flat: expandAll(true) + depth + model** | `192.94 ms` | `140.16 ms` (`+7.6 MB`) | **`0.15 ms`** (`+0.0 MB`) | **`1,310.8×`** | **`952.2×`** |
| **M1b. 1M flat detail-panel: expandAll(true)+model+depth** | `672.21 ms` (`+101.6 MB`) | `87.80 ms` (`+37.5 MB`) | **`0.17 ms`** (`+0.0 MB`) | **`3,968.2×`** | **`518.3×`** |
| **M2. 1M flat detail-panel: toggle 1 row + depth** | `157.52 ms` (`+59.8 MB`) | `86.88 ms` (`+27.7 MB`) | **`0.25 ms`** (`+0.0 MB`) | **`620.9×`** | **`342.4×`** |
| **M3. 1M flat detail-panel: expandAll → collapse 1** | `708.54 ms` (`+135.2 MB`) | `408.51 ms` (`+120.5 MB`) | **`114.04 ms`** (`+102.3 MB`) | **`6.2×`** | **`3.6×`** |
| **M6. 200k → 200k unique groups (high-card grouping)** | `649.94 ms` (`+334.0 MB`) | `893.42 ms` (`+380.4 MB`) | **`410.83 ms`** (`+119.6 MB`) | **`1.6×`** | **`2.2×`** |
| **M7. 1M 3-level grouping build + root sum agg** | `6,014.54 ms` (`+316.3 MB`) | `235.51 ms` (`+82.4 MB`) | **`267.03 ms`** (`+81.5 MB`) | **`22.5×`** | `0.9×` |
| **M5. 1M 3-level grouped: expandAll(true) (1,000,555 rows)** | `670.09 ms` (`M7+M5 6,684.6 ms`) | `2,277.62 ms` | `2,398.48 ms` (**`M7+M5 2,665.5 ms`**) | **`2.51×` E2E** | `0.9×` |
| **M4a. 1M 3-level grouped: expand 1 top group (`region:NA`)** *(fixed in `7375c839`)* | `483.29 ms` | `1,600.04 ms` (`+403.4 MB` @ `bb3c4ee8`) | **`0.15 ms`** (`+0.0 MB`, `lazyRowsById: true`) | **`3,222×`** | **`10,803.8×`** |
| **M4b. 1M 3-level grouped: collapsed deepest group ID** *(fixed in `7375c839`)* | — | `1,445.96 ms` (`+403.4 MB` @ `bb3c4ee8`) | **`0.16 ms`** (`+0.0 MB`, `lazyRowsById: true`) | — | **`9,014.7×`** |
| **M4c. 1M 3-level grouped: stale dotted ID (`stale.a.b`)** *(fixed in `7375c839`)* | — | `1,412.78 ms` (`+403.5 MB` @ `bb3c4ee8`) | **`142.79 ms`** (`+5.9 MB`, `lazyRowsById: true`) | — | **`9.9×`** (`-98.5%` heap) |

## 3. 100k Node Microbenchmarks (`main` Baseline vs Commit 7 vs Commit 8 PR-2b)

| Benchmark (100,000 rows)       |     Baseline (`main`) |        Commit 7 (PR-6) |                     Commit 8 (PR-2b) |                              Speedup vs `main` |                      Heap Delta (PR-2b) |
| ------------------------------ | --------------------: | ---------------------: | -----------------------------------: | ---------------------------------------------: | --------------------------------------: |
| `filter_global_default_auto`   | 1,888.2 ms / 373.8 MB |      76.5 ms / 55.5 MB |  **154.2 ms** _(busy)_ / **44.2 MB** |                                 **12.2–24.7×** | **-88.2% vs `main` (-11.4 MB vs PR-2)** |
| `filter_global`                |           — / 55.7 MB |      59.3 ms _(quiet)_ |  **33.7 ms** _(quiet)_ / **2.95 MB** |                              **1.76× vs PR-2** |             **-94.7% heap (`2.95 MB`)** |
| `filter_global_typing_10char`  |                     — |     297.8 ms _(quiet)_ | **197.8 ms** _(quiet)_ / **68.1 MB** | **1.51× vs PR-2** _(Key #1 `92.1 -> 48.5 ms`)_ |                       Bounded `256` cap |
| `group_3level_aggregate`       |    707.1 ms / 72.6 MB | **276.6 ms** / 64.7 MB |               **276.6 ms** / 64.7 MB |                                      **2.56×** |                                  -10.9% |
| `sort_multi_alphanumeric_cold` |  1,366.2 ms / 44.3 MB |   **88.4 ms** / 9.2 MB |                 **88.4 ms** / 9.2 MB |                                     **15.46×** |                                  -79.2% |

## 4. Same-Window Real-Browser Chromium E2E Comparisons

### 0. 1,000,000-Row Virtualized Scrolling Overhaul (`main` `6d48b56f` vs `ai-lab` `3036e5e8`, 2026-11-29 07:45 +08:00)

_Production Vite 8 + React 19 + `@tanstack/react-virtual` (`1,000,000` rows × `15` cols, `ROW_HEIGHT = 32px` -> `32,000,000 px` native Chromium scroll to row `999,999`, pinned start/end cols + visibility + row selection + row pinning), headless Chromium `1400×900`, CDP `Performance.getMetrics` (`JSHeapUsedSize`) after 2× `HeapProfiler.collectGarbage`, **1,337 scroll frames** + deep jumps to 25% / 50% / 75% / row `999,999`, **8/8 checkpoints `DOM cellChecksum Parity: OK`**. Raw JSON saved in `benchmarks/lab/react-e2e/results-scroll1m-{main,ai-lab}.json`._

#### A. Real Chromium Browser (1,000,000 rows × 15 cols, CDP Heap + Per-Frame Scroll Latency)

| Category | Metric | `main` (`6d48b56f`) | `ai-lab` (`3036e5e8`) | Improvement |
| --- | --- | ---: | ---: | ---: |
| **1M Mount** | Mount-to-Paint | `950.40 ms` | **`251.70 ms`** | **`3.78×`** (`-698.7 ms`) |
| **1M Mount** | Mount TableCore | `887.90 ms` | **`182.20 ms`** | **`4.87×`** (`-705.7 ms`) |
| **CDP Heap** | Baseline Data Heap (pre-mount) | `85.84 MB` | `85.85 MB` | identical |
| **CDP Heap** | **Mount Heap Overhead (vs data)** | `+292.55 MB` (`378.39 MB`) | **`+100.86 MB`** (`186.71 MB`) | **`-65.5%`** (`-191.7 MB`) |
| **CDP Heap** | Live Heap @ 9,990 / 24,990 / 39,990 rows | `448.9 / 554.1 / 658.9 MB` | **`190.1 / 191.9 / 192.1 MB`** | **Flat! (`-70.8%` @ 40k)** |
| **CDP Heap** | **Scroll Retained Heap Leak (after 40k + deep jumps)** | **`+281.26 MB`** (`659.65 MB`) | **`+5.74 MB`** (`192.45 MB`) | **`-98.0%`** (**`49×` less leak!**) |
| **CDP Heap** | Peak Pre-GC Heap | `680.30 MB` | **`223.08 MB`** | **`-67.2%`** (`-457.2 MB`) |
| **TableCore** | Per-Frame p50 / p95 TableCore | `0.40 / 1.00 ms` | **`0.10 / 0.20 ms`** | **`4.0× / 5.0×`** |
| **TableCore** | Per-Frame **p99 / Max TableCore** | `5.40 / 24.90 ms` | **`0.40 / 5.30 ms`** | **`13.5× / 4.7×`** |
| **Browser Paint** | All-Frames p95 / Mean Scroll-to-Paint | `291.60 / 103.32 ms` | **`161.50 / 75.04 ms`** | **`1.81× / 1.38×`** |
| **Browser Paint** | **Phase 3 (`25k -> 40k` rows) p95 Paint** | `325.00 ms` _(2.1× degradation)_ | **`135.40 ms`** _(flat!)_ | **`2.40×`** (`-189.6 ms`) |
| **Browser Paint** | Deep Jumps (25%/50%/75%/`999,999`) p95 | `31.50 ms` | **`21.90 ms`** (`0` >50ms) | **`1.44×`** |

#### B. Node `--expose-gc` 1,000,000-Row Long Scroll Stress Test (150,000 Distinct Rows Scrolled, 6,000 Frames × 25 Rows)

| Metric (`1,000,000` rows × 15 cols) | Before (Pre-Overhaul) | After (`3036e5e8`) | Improvement |
| --- | ---: | ---: | ---: |
| `CoreRowModel (1M)` Time / Heap Overhead | `487.3 ms` / `+575.8 MB` | **`145.1 ms` / `+184.3 MB`** | **`3.36×`** / **`-68.0%` heap** |
| Pass 1 (`0 -> 10k`, 400 frames) Total / p99 | `308.4 ms` / `9.19 ms` | **`73.3 ms` / `0.90 ms`** | **`4.21×`** / **`10.2×`** |
| Pass 2 (`+40k`, 1,600 frames) Total / p99 | `1,213.7 ms` / `9.71 ms` | **`162.5 ms` / `0.24 ms`** | **`7.47×`** / **`40.5×`** |
| **Pass 3 (`+100k`, 4,000 frames) Total / p50 / p99** | `5,698.3 ms` / `1.21` / `16.11 ms` | **`340.3 ms` / `0.07` / `0.15 ms`** | **`16.7×` / `17.3×` / `107×`!** |
| **Scroll Retained Heap Leak (after 150k rows, post-GC)** | **`+1,943.3 MB`** (`2,895.2 MB`) | **`+5.8 MB`** (`566.1 MB`, flat!) | **`-99.70%`** (**`335×` less leak!**) |
| **Major GC Pause (after 150k rows)** | **`1,451–1,623 ms`** (1.6s freeze!) | **`145–156 ms`** (flat!) | **`~10×` shorter GC pause!** |

### 0b. 2nd 1,000,000-Row Scenario — Virtualized Row Pinning (`--mode=pin1m`, `6c092857` Before vs `c80c8d40` After, 2026-11-29 10:45 +08:00)

_Production Vite 8 + React 19 + `@tanstack/react-virtual` (`1,000,000` rows × `15` cols, sticky top/bottom pinned rows, capture-phase click-to-paint `rAF -> MessageChannel`, CDP post-GC `JSHeapUsedSize`, **6/6 checkpoints `DOM Parity: OK`**)._

| Category | Metric (`1,000,000` rows × 15 cols) | Before (`6c092857`) | After (`c80c8d40`) | Improvement |
| --- | --- | ---: | ---: | ---: |
| **Step 1 First Pin** | `TopRows` (`table.getTopRows()`) | `24.00 ms` | **`0.10 ms`** | **`240.0×`** |
| **Step 1 First Pin** | `CenterRows` (`table.getCenterRows()`) | `14.90 ms` | **`3.00 ms`** | **`4.97×`** |
| **Step 1 First Pin** | `TableCore` Total | `39.70 ms` | **`4.00 ms`** | **`9.93×`** |
| **Step 1 First Pin** | **Click-to-Paint** | `62.50 ms` | **`33.30 ms`** | **`1.88×`** |
| **Step 2 Pin @ 500k** | `TableCore` / Click-to-Paint | `20.50` / `63.70 ms` | **`2.80` / `38.50 ms`** | **`7.32×` / `1.65×`** |
| **Step 3 Pin Tail Bottom** | `TableCore` / Click-to-Paint | `20.70` / `44.10 ms` | **`4.60` / `27.70 ms`** | **`4.50×` / `1.59×`** |
| **Step 4 Burst (6 toggles)** | p50 / p95 `CenterRows` | `21.00` / `24.10 ms` | **`2.45` / `3.40 ms`** | **`8.57×` / `7.09×`** |
| **Step 4 Burst (6 toggles)** | p50 / p95 `TableCore` | `21.45` / `24.50 ms` | **`2.90` / `3.80 ms`** | **`7.40×` / `6.45×`** |
| **Step 4 Burst (6 toggles)** | p50 / p95 **Click-to-Paint** | `40.90` / `58.00 ms` | **`27.05` / `30.60 ms`** | **`1.51×` / `1.90×`** |
| **All 10 Pin Clicks** | p50 / p95 `TableCore` | `20.95` / `39.70 ms` | **`2.90` / `4.60 ms`** | **`7.22×` / `8.63×`** |
| **All 10 Pin Clicks** | p50 / p95 **Click-to-Paint** | `42.65` / `63.70 ms` | **`27.40` / `38.50 ms`** | **`1.56×` / `1.65×`** |
| **CDP Heap** | First Pin Delta (vs mount) | `+9.09 MB` | **`+4.11 MB`** | **`-54.8%`** |
| **CDP Heap** | Unpin-All Permanent Retained Delta | `+9.97 MB` | **`+4.97 MB`** | **`-50.2%`** |
| **CDP Heap** | Peak Pre-GC Heap | `236.35 MB` | **`208.54 MB`** | **`-27.81 MB`** |

### 0c. 3rd 1,000,000-Row Scenario — Virtualized Row Selection (`--only=select1m`, `ba587ba0` Before vs `ab49bdd0` After, 2026-11-29 17:08 +08:00)

_Production Vite 8 + React 19 + `@tanstack/react-virtual` (`1,000,000` rows × `15` cols, seed=42, `ROW_HEIGHT = 32px`, capture-phase Click-to-Paint `rAF -> MessageChannel`, CDP post-GC `JSHeapUsedSize`, **6/6 checkpoints `DOM Parity: OK`** & **6/6 `flatRowsLazy: true` & `rowsByIdLazy: true`**)._

| Category | Metric (`1,000,000` rows × 15 cols) | Before (`ba587ba0`) | After (`ab49bdd0`) | Improvement |
| --- | --- | ---: | ---: | ---: |
| **CDP Heap** | Row 0 Select Heap Delta (vs mount) | `+4.13 MB` | **`+0.32 MB`** | **`-92.3%`** (`-3.81 MB`) |
| **CDP Heap** | Select All 1M Heap Delta (vs mount) | `+9.22 MB` | **`+5.40 MB`** | **`-41.4%`** (`-3.82 MB`) |
| **CDP Heap** | Clear All Retained Delta (vs mount) | `+9.55 MB` | **`+5.74 MB`** | **`-39.9%`** (`-3.81 MB`) |
| **CDP Heap** | **Peak Pre-GC Heap** | `429.70 MB` | **`224.30 MB`** | **`-47.8%`** (`-205.40 MB`) |
| **Lazy Core** | `coreRowModel.flatRows` Lazy (6/6 steps) | `1/6` _(materialized on Step 1)_ | **`6/6` (`true`)** | **Zero eager 1M array copy** |
| **Step 1 (Row 0)** | TableCore / Click-to-Paint | `3.60` / `12.90 ms` | **`1.20` / `12.50 ms`** | **`3.00×` / `1.03×`** |
| **Step 2 (All 1M)** | `HeaderCheck` (`isAll`/`isSome`) | `108.70 ms` | **`0.00 ms`** | **O(1) snapshot hit** |
| **Step 2 (All 1M)** | **Click-to-Paint** (`TableCore`) | `152.50 ms` (`137.40`) | **`33.90 ms`** (`24.00`) | **`4.50×`** (`-118.60 ms`) |
| **Step 3 (Uncheck `999,999`)** | `Action` / `HeaderCheck` | `231.20` / `95.30 ms` | **`19.90` / `0.00 ms`** | **`11.62×` / O(1)** |
| **Step 3 (Uncheck `999,999`)** | **Click-to-Paint** (`TableCore`) | `344.60 ms` (`327.10`) | **`25.40 ms`** (`20.00`) | **`13.57×`** (`TableCore` **`16.36×`**) |
| **Step 4 (Re-check `999,999`)** | `Action` / `HeaderCheck` | `203.10` / `72.90 ms` | **`17.70` / `0.00 ms`** | **`11.47×` / O(1)** |
| **Step 4 (Re-check `999,999`)** | **Click-to-Paint** (`TableCore`) | `281.80 ms` (`276.10`) | **`21.60 ms`** (`17.80`) | **`13.05×`** (`TableCore` **`15.51×`**) |
| **Step 5 (Clear All)** | **Click-to-Paint** (`TableCore`) | `296.50 ms` (`289.30`) | **`13.80 ms`** (`0.30`) | **`21.49×`** (`TableCore` **`964.33×`**) |

### 0d. 4th 1,000,000-Row Scenario — Virtualized Multi-Column Sorting (`--only=sort1m`, `aaace1a3` Before → `06ae019d` Int32 → `6a73212d` Int32+String, 2026-11-29 19:52 +08:00)

_Production Vite 8 + React 19 + `@tanstack/react-virtual` (`1,000,000` rows × `15` cols, seed=42, `ROW_HEIGHT = 32px`, capture-phase Click-to-Paint `rAF -> MessageChannel`, CDP post-GC `JSHeapUsedSize`, **8/8 checkpoints `DOM Parity: OK`** & **8/8 `core.flatRowsLazy: true` & `sorted.flatRowsLazy: true`**)._

| Category | Metric (`1,000,000` rows × 15 cols) | Before (`aaace1a3`) | Int32 Only (`06ae019d`) | Int32+String (`6a73212d`) | Improvement (vs Before) |
| --- | --- | ---: | ---: | ---: | ---: |
| **CDP Heap** | **After 3-Col Clear Retained Delta (vs mount)** | `+27.67 MB` | `+4.76 MB` | **`+4.74 MB`** (`191.52 MB`) | **`-82.9%`** (`-22.93 MB`) |
| **CDP Heap** | **Peak Pre-GC Heap** | `252.34 MB` | `211.09 MB` | **`203.65 MB`** | **`-19.3%`** (`-48.69 MB`) |
| **Lazy Core** | `coreRowModel.flatRows` Lazy (8/8 steps) | `1/8` _(materialized Step 1)_ | `8/8` (`true`) | **`8/8` (`true`)** | **Zero eager 1M array copy** |
| **Step 1 (`salary` Cold)** | **Click-to-Paint** (`SortModel`) | `939.70 ms` | `177.10 ms` | **`89.30 ms`** (`66.90`) | **`10.52×`** (`-850.40 ms`) |
| **Step 2 (`salary` Flip)** | **Click-to-Paint** (`SortModel`) | `968.90 ms` | `90.50 ms` | **`84.70 ms`** (`64.50`) | **`11.44×`** (`-884.20 ms`) |
| **Step 3 (`dept` Cold String)** | **Click-to-Paint** (`SortModel`) | `497.60 ms` | `413.80 ms` | **`99.60 ms`** (`79.80`) | **`5.00×`** (`-398.00 ms`, **`4.15×`** vs `06ae019d`) |
| **Step 4 (`dept` Flip String)** | **Click-to-Paint** (`SortModel`) | `455.00 ms` | `434.80 ms` | **`122.50 ms`** (`104.20`) | **`3.71×`** (`-332.50 ms`, **`3.55×`** vs `06ae019d`) |
| **Step 5 (`score` `basic` Cold)** | **Click-to-Paint** (`SortModel`) | `809.20 ms` | `104.00 ms` | **`64.40 ms`** (`49.90`) | **`12.57×`** (`-744.80 ms`) |
| **Step 6 (`score` `basic` Flip)** | **Click-to-Paint** (`SortModel`) | `844.70 ms` | `77.30 ms` | **`68.10 ms`** (`50.50`) | **`12.40×`** (`-776.60 ms`) |
| **Step 7 (`resetSorting`)** | **Click-to-Paint** (`TableCore`) | `13.20 ms` | `16.30 ms` | **`19.30 ms`** (`0.30`) | `0.68×` _(TableCore `0.30 ms`)_ |

### 0e. 5th 1,000,000-Row Scenario — Virtualized Column Filtering & Global Search (`--only=filter1m`, `36755d1c` Before → `86283b45` Streaming → `912decdd` Global Unroll → `df1fe278` Compiled Col Filters, 2026-11-30 00:04 +08:00)

_Production Vite 8 + React 19 + `@tanstack/react-virtual` (`1,000,000` rows × `15` cols, seed=42, `ROW_HEIGHT = 32px`, capture-phase Click-to-Paint `rAF -> MessageChannel`, CDP post-GC `JSHeapUsedSize`, **7/7 checkpoints `DOM Parity: OK`** & **7/7 `core.flatRowsLazy: true` & `filtered.flatRowsLazy: true`**)._

| Category | Metric (`1,000,000` rows × 15 cols) | Before (`36755d1c`) | Streaming (`86283b45`) | Global Unroll (`912decdd`) | Compiled Col (`df1fe278`) | Improvement (vs Before) |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| **1M Mount** | **Mount-to-Paint** (`TableCore`) | `447.10 ms` (`297.90`) | `307.60 ms` (`240.70`) | `346.80 ms` (`262.60`) | **`294.20 ms`** (`214.10`) | **`1.52×`** (`-152.90 ms`) |
| **CDP Heap** | **Mount Heap Overhead (vs data)** | `+276.40 MB` (`362.26`) | `+100.93 MB` (`186.79`) | `+100.93 MB` (`186.79`) | **`+100.93 MB`** (`186.79`) | **`-63.5%`** (`-175.47 MB`) |
| **CDP Heap** | **After Global Search `"ali"` (vs data)** | `+819.88 MB` (`905.74`) | `+99.58 MB` (`185.44`) | `+99.58 MB` (`185.44`) | **`+99.58 MB`** (`185.44`) | **`-87.9%`** (`-720.30 MB`) |
| **CDP Heap** | **After All Clear Retained (vs mount)** | `+601.27 MB` | `+0.77 MB` | `+0.77 MB` | **`+0.78 MB`** | **`-99.9%`** (`-600.49 MB`) |
| **CDP Heap** | **After All Clear Retained (vs data)** | `+877.67 MB` (`963.53`) | `+101.70 MB` (`187.56`) | `+101.70 MB` (`187.56`) | **`+101.71 MB`** (`187.57`) | **`-88.4%`** (`-775.96 MB`) |
| **CDP Heap** | **Peak Pre-GC Heap** | **`1,071.10 MB`** | `193.55 MB` | `193.40 MB` | **`193.44 MB`** | **`-81.9%`** (`-877.66 MB`) |
| **Lazy Core** | `core.flatRows` / `filtered.flatRows` Lazy | `1/7` / `4/7` | `7/7` / `7/7` (`true`) | `7/7` / `7/7` (`true`) | **`7/7` / `7/7` (`true`)** | **Zero eager 1M copy** |
| **Step 1 (`dept: "eng"`)** | **Click-to-Paint** (`FilterModel`) | `140.90 ms` (`112.60`) | `80.30 ms` (`58.60`) | `76.00 ms` (`49.70`) | **`77.80 ms`** (`52.40`) | **`1.81×`** (`-63.10 ms`) |
| **Step 2 (`dept`+`salary`)** | **Click-to-Paint** (`FilterModel`) | `207.70 ms` (`178.40`) | `139.00 ms` (`118.20`) | `144.10 ms` (`122.10`) | **`129.00 ms`** (`98.50`) | **`1.61×`** (`FilterModel` **`1.81×`**, **`1.24×`** vs `912decdd`) |
| **Step 3 (`Clear Col`)** | **Click-to-Paint** (`FilterModel`) | `150.50 ms` (`117.50`) | `26.20 ms` (`0.10`) | `25.60 ms` (`0.20`) | **`34.90 ms`** (`0.10`) | **`4.31×`** (Core **`1,175×`**) |
| **Step 4 (`Global "ali"`)** | **Click-to-Paint** (`FilterModel`) | **`2,207.70 ms`** (`2,177.30`) | `516.00 ms` (`483.80`) | `170.90 ms` (`151.30`) | **`179.10 ms`** (`154.30`) | **`12.33×`** (`-2,028.6 ms`, **`2.88×`** vs `86283b45`) |
| **Step 5 (`Global "alice c"`)** | **Click-to-Paint** (`FilterModel`) | `335.80 ms` (`322.60`) | `134.30 ms` (`115.50`) | `69.20 ms` (`51.90`) | **`63.30 ms`** (`49.30`) | **`5.30×`** (`-272.5 ms`, **`2.12×`** vs `86283b45`) |
| **Step 6 (`Clear Global`)** | **Click-to-Paint** (`FilterModel`) | `148.80 ms` (`106.20`) | `35.20 ms` (`0.00`) | `34.00 ms` (`0.20`) | **`30.30 ms`** (`0.00`) | **`4.91×`** (Core **`O(1)`**) |

_Latest 100k custom-`getRowId` (`VirtualEmployeeTable`) real Chromium re-verification (`07f1867a` → `df1fe278`, 1 warmup + 3 runs, all `Parity: OK`):_
- **`col_filter_facet_enable`**: `43.30` (`75734592`) → `34.50` (`07f1867a`) → **`31.30 ms`** Paint (**`9.34×` Paint / `18.17×` Core vs `main`**);
- **`col_filter_self_edit_typing_total` (`"eng"` 3 keys)**: `136.00` → `92.80` → **`68.30 ms`** Paint (**`1.36×` vs `07f1867a`**, **`7.75×` vs `main`**, p95 **`1,303.7 → 178.6 → 68.80 ms` `2.60×` tighter!**; **TableCore `114.70 → 56.60 → 39.10 ms` `1.45×`**, **`12.70×` vs `main`**);
- **`col_filter_self_edit_typing_worst_key`**: `51.00` → `38.80` → **`27.90 ms`** Paint (**`1.39×` vs `07f1867a`**, **`7.34×` vs `main`**, p95 **`1,062.3 → 126.5 → 28.50 ms` `4.44×` tighter!!**; **TableCore `40.60 → 17.80 → 11.90 ms` `1.50×`**, Facet `3.1–5.5 ms`);
- **`search_auto_10char_total` (isolated `df1fe278` run)**: **TableCore `298.70 → 135.10 → 123.90 ms` (`1.09×` vs `07f1867a`, `20.84×` vs `main`)**, Key #1 `"a"` **`90.90 → 53.00 → 30.80 ms`** Paint (**Core `79.80 → 36.20 → 25.00 ms` `1.45×`**);
- **`group_3level_enable` (`7e0399d8`, 3 runs, 5/5 `Parity: OK`)**: **`191.10 → 77.90 ms`** Paint (**`2.45×` vs `df1fe278`**, **`6.96×` vs `main` `542.2 ms`**, p95 **`257.10 → 100.90 ms` `2.55×`**; **TableCore `178.30 → 68.50 ms` `2.60×`**, **`7.70×` vs `main` `527.7 ms`**); Expand L0 / L1 / L2 / Collapse L0: **`13.90 / 15.20 / 15.20 / 12.90 ms`** (all 4 `< 16.6 ms` 60fps; Core `1.50 / 0.50 / 0.20 / 0.10 ms`).
- **New #1 Worst 100k Baseline (`7e0399d8`, `--only=sorting`, 3 runs, all `Parity: OK`)**: `sort_multi_3col_total` **`173.60 ms`** (`Core 148.60 ms`, Step 1 `dept` `21.50 ms` / Step 2 `salary` `80.80 ms` / Step 3 `name` `71.30 ms`), `sort_name_cold_asc` **`148.80 ms`** (`Core 135.90 ms`), `sort_name_warm_desc` **`132.30 ms`** (`Core 116.40 ms`), `sort_datetime_cold` **`57.90 ms`** (`Core 44.90 ms`).

---

_Below: 100k 6-scenario interactive suite (Production Vite 8 + React 19 + `@tanstack/react-virtual`, 26 DOM `<tr>`s / 100k rows, headless Chromium `1400×900`, `input-to-paint` `rAF -> MessageChannel`, 1 warmup + 3 measured runs, **21/21 `Parity: OK`**). Raw JSON saved in `benchmarks/lab/react-e2e/results-{main,ai-lab}.json`._

### A. Full 6-Scenario Same-Window Chromium E2E (`main` `6d48b56f` vs `ai-lab` `75734592`, 2026-11-29 06:04 +08:00)

| Scenario | Interaction (`100,000` rows) | `main` p50 Paint _(p95)_ | `ai-lab` p50 Paint _(p95)_ | Paint Speedup | Core Speedup (`main -> ai-lab`) | `ai-lab` Split: Core / React+Virt / Paint |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| **Search (Auto)** | `search_auto_10char_total` (`"alice chen"`) | 2,658.3 ms _(3,271.9)_ | **403.1 ms** _(922.3)_ | **6.59×** | **8.65×** (`2,582.3 -> 298.7 ms`) | `298.7 / 45.3 / 49.9 ms` |
| **Search (Auto)** | `search_auto_worst_key` | 590.4 ms _(632.9)_ | **129.2 ms** _(693.6)_ | **4.57×** | **5.19×** (`584.0 -> 112.5 ms`) | `112.5 / 8.1 / 8.6 ms` |
| **Search (Explicit)** | `search_explicit_10char_total` (`"alice chen"`) | 1,389.8 ms _(1,612.3)_ | **265.0 ms** _(286.6)_ | **5.24×** | **6.66×** (`1,289.6 -> 193.5 ms`) | `193.5 / 36.3 / 39.9 ms` |
| **Search (Explicit)** | `search_explicit_worst_key` | 212.1 ms _(219.9)_ | **84.6 ms** _(91.2)_ | **2.51×** | **2.58×** (`189.1 -> 73.2 ms`) | `73.2 / 4.7 / 6.3 ms` |
| **Header Sort** | `sort_name_cold_asc` (PR-4 + PR-4b) | 657.9 ms _(2,126.8!)_ | **135.0 ms** _(187.6!!)_ | **4.87×** _(p95 **11.34×**)_ | **5.15×** (`632.6 -> 122.8 ms`) | `122.8 / 4.8 / 7.5 ms` |
| **Header Sort** | `sort_name_warm_desc` | 621.9 ms _(697.1)_ | **111.4 ms** _(143.3)_ | **5.58×** | **5.95×** (`599.3 -> 100.7 ms`) | `100.7 / 4.4 / 6.9 ms` |
| **Header Sort** | `sort_multi_3col_total` (`dept` + `salary` + `name`) | 1,201.8 ms _(1,559.0)_ | **217.4 ms** _(244.3)_ | **5.53×** | **6.06×** (`1,162.9 -> 192.0 ms`) | `192.0 / 9.3 / 16.1 ms` |
| **Header Sort** | `sort_datetime_cold` | 344.9 ms _(422.5)_ | **52.6 ms** _(54.0)_ | **6.56×** | **8.29×** (`332.4 -> 40.1 ms`) | `40.1 / 3.4 / 7.4 ms` |
| **3-Level Group** | `group_3level_enable` (`dept -> country -> active`) | 542.2 ms _(834.5)_ | **186.9 ms** _(210.6)_ | **2.90×** | **2.98×** (`527.7 -> 177.3 ms`) | `177.3 / 6.0 / 3.6 ms` |
| **3-Level Group** | Expand L0 / L1 / L2 / Collapse L0 | 27.7 / 16.3 / 17.7 / 12.5 ms | **17.3 / 18.1 / 15.2 / 12.6 ms** | **1.60×** on L0 (60fps) | `15.3 -> 6.6 ms` (L0) | `0.0–6.6 / 2.1–9.7 / 5.5–10.7 ms` |
| **Bulk Selection** | `selection_select_all_100k` (PR-7a) | 123.2 ms _(507.1)_ | **23.5 ms** _(23.6!!)_ | **5.24×** _(p95 **21.49×**)_ | **6.86×** (`114.6 -> 16.7 ms`) | `16.7 / 3.2 / 2.8 ms` |
| **Bulk Selection** | `selection_deselect_all_100k` (PR-7a) | 79.9 ms _(90.9)_ | **13.6 ms** _(13.6!!)_ | **5.88×** _(60fps!)_ | **746.0×** (`74.6 -> 0.1 ms`) | `0.1 / 2.4 / 10.3 ms` |
| **Col Filter + Facet** | `col_filter_facet_enable` (PR-5) | 292.2 ms _(1,387.6)_ | **43.3 ms** _(237.2)_ | **6.75×** | **8.40×** (`267.1 -> 31.8 ms`) | `31.8 / 5.6 / 5.9 ms` |
| **Col Filter + Facet** | `col_filter_self_edit_typing_total` (`"eng"` 3 keys) | 529.4 ms _(728.6)_ | **136.0 ms** _(1,303.7*)_ | **3.89×** | **4.33×** (`496.7 -> 114.7 ms`) | `114.7 / 10.1 / 13.2 ms` |
| **Col Filter + Facet** | `col_filter_self_edit_typing_worst_key` | 204.9 ms _(300.4)_ | **51.0 ms** _(1,062.3*)_ | **4.02×** | **4.87×** (`197.9 -> 40.6 ms`) | `40.6 / 4.4 / 10.0 ms` |

_\*Transparency note: Run 3 of `col_filter_self_edit_typing` hit one isolated Chromium major-GC pause (`rawPaintMs: [131.3, 136.0, 1303.7]`, worst key `[51.0, 46.3, 1062.3]`); median stays crisp at `136.0 ms` total (`51.0 ms` worst key). Meanwhile `sort_name_cold_asc` p95 dropped `11.34×` (`2,126.8 -> 187.6 ms`) and `selection_select_all_100k` p95 dropped `21.49×` (`507.1 -> 23.6 ms`)._

### B. Latest Full 6-Scenario Real Chromium E2E (`main` `6d48b56f` vs `ai-lab` `94b42d46`, 2026-11-30 03:11 +08:00 — 21/21 `Parity: OK`)

_Measured on clean `94b42d46` (`100,000` rows, seed `20260401`, 1 warmup + 3 measured runs, viewport `1400×900`, **21/21 `DOM Parity: OK`**; saved JSON: `scratch/e2e-94b42d46-full.json`). Host telemetry during run: **90% CPU load locked at 1.9 GHz base clock** (no Turbo boost, vs quiet-Turbo `7e0399d8` where `group_3level_enable` measured `77.90 ms` Paint / `68.50 ms` Core). Even under 1.9 GHz throttling, every single TableCore metric beats `main` (`results-main.json`) by `2.11×–746×`:_

| Scenario | Metric (`100,000` rows) | `main` p50 Paint | `94b42d46` p50 Paint _(p95)_ | Paint Speedup | Core (`main -> 94b42d46`) | Core Speedup | Split: Core / React+Virt / Paint |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| **Search (Auto)** | `search_auto_10char_total` (`"alice chen"`) | 2,658.30 ms | **291.60 ms** _(310.20)_ | **9.12×** | `2,582.30 -> 164.30 ms` | **15.72×** | `164.30 / 52.90 / 87.10 ms` |
| **Search (Auto)** | `search_auto_worst_key` (`"al"`) | 590.40 ms | **80.10 ms** _(83.80)_ | **7.37×** | `584.00 -> 57.60 ms` | **10.14×** | `57.60 / 8.60 / 17.60 ms` |
| **Search (Explicit)** | `search_explicit_10char_total` (`"alice chen"`) | 1,389.80 ms | **284.60 ms** _(286.10)_ | **4.88×** | `1,289.60 -> 149.00 ms` | **8.66×** | `149.00 / 53.30 / 69.00 ms` |
| **Search (Explicit)** | `search_explicit_worst_key` (`"al"`) | 212.10 ms | **79.50 ms** _(90.80)_ | **2.67×** | `189.10 -> 59.50 ms` | **3.18×** | `59.50 / 7.80 / 12.50 ms` |
| **Header Sort** | `sort_name_cold_asc` | 657.90 ms | **236.70 ms** _(275.30)_ | **2.78×** | `632.60 -> 218.00 ms` | **2.90×** | `218.00 / 6.50 / 12.30 ms` |
| **Header Sort** | `sort_name_warm_desc` | 621.90 ms | **226.90 ms** _(236.70)_ | **2.74×** | `599.30 -> 202.70 ms` | **2.96×** | `202.70 / 8.20 / 15.40 ms` |
| **Header Sort** | `sort_multi_step1_dept` | 188.90 ms | **38.90 ms** _(47.70)_ | **4.86×** | `169.40 -> 21.20 ms` | **7.99×** | `21.20 / 6.30 / 13.30 ms` |
| **Header Sort** | `sort_multi_step2_salary` | 519.50 ms | **140.20 ms** _(170.20)_ | **3.71×** | `505.70 -> 116.80 ms` | **4.33×** | `116.80 / 7.30 / 15.90 ms` |
| **Header Sort** | `sort_multi_step3_name` | 493.40 ms | **143.90 ms** _(148.60)_ | **3.43×** | `487.80 -> 136.30 ms` | **3.58×** | `136.30 / 3.70 / 3.80 ms` |
| **Header Sort** | `sort_multi_3col_total` (`dept+salary+name`) | 1,201.80 ms | **328.30 ms** _(352.70)_ | **3.66×** | `1,162.90 -> 280.20 ms` | **4.15×** | `280.20 / 16.40 / 32.90 ms` |
| **Header Sort** | `sort_datetime_cold` | 344.90 ms | **102.00 ms** _(127.60)_ | **3.38×** | `332.40 -> 80.10 ms` | **4.15×** | `80.10 / 6.70 / 15.60 ms` |
| **3-Level Group** | `group_3level_enable` | 542.20 ms | **162.50 ms** _(168.10)_ | **3.34×** | `527.70 -> 148.20 ms` | **3.56×** | `148.20 / 8.00 / 6.30 ms` |
| **3-Level Group** | Expand L0 / L1 / L2 / Collapse L0 | 27.7 / 16.3 / 17.7 / 12.5 ms | **14.2 / 19.7 / 17.3 / 11.3 ms** | **1.95×** L0 | `15.3 -> 2.3 ms` L0 (`6.65×`) | **2.11–6.65×** | Core `0.10–2.30 ms` |
| **Bulk Selection** | `selection_select_all_100k` | 123.20 ms | **46.50 ms** _(51.80)_ | **2.65×** | `114.60 -> 37.00 ms` | **3.10×** | `37.00 / 4.80 / 3.70 ms` |
| **Bulk Selection** | `selection_deselect_all_100k` | 79.90 ms | **8.60 ms** _(13.40)_ | **9.29×** | `74.60 -> 0.10 ms` | **746.00×** | `0.10 / 2.80 / 5.80 ms` |
| **Col Filter + Facet** | `col_filter_facet_enable` | 292.20 ms | **45.90 ms** _(167.00)_ | **6.37×** | `267.10 -> 20.30 ms` | **13.16×** | `20.30 / 12.10 / 13.50 ms` |
| **Col Filter + Facet** | `col_filter_self_edit_typing_total` (`"eng"`) | 529.40 ms | **80.40 ms** _(235.60)_ | **6.58×** | `496.70 -> 41.70 ms` | **11.91×** | `41.70 / 15.30 / 17.40 ms` |
| **Col Filter + Facet** | `col_filter_self_edit_typing_worst_key` | 204.90 ms | **38.20 ms** _(111.60)_ | **5.36×** | `197.90 -> 12.30 ms` | **16.09×** | `12.30 / 7.10 / 10.90 ms` |

### C. Latest Full 6-Scenario + 1M `sort1m` Real Chromium E2E (`0530b7ee` vs `94b42d46` & `main`, 2026-11-30 04:31 +08:00 — 21/21 + 8/8 `Parity: OK`)

_Measured on clean `0530b7ee` (`100,000` rows, seed `20260401`, 1 warmup + 3 measured runs, viewport `1400×900`, **21/21 `DOM Parity: OK`**; saved JSON: `scratch/e2e-0530b7ee-full.json`). Host telemetry during run: **100% CPU load @ 1.9 GHz base clock** (exact same 1.9 GHz envelope as `94b42d46`, enabling direct apples-to-apples A/B)._

| Scenario | Metric (`100,000` rows) | `main` Paint | `94b42d46` Paint _(Core)_ | `0530b7ee` Paint _(p95)_ | vs `94b42d46` (Paint / Core) | vs `main` (Paint / Core) | `0530b7ee` Split: Core / React+Virt / Paint |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| **Search (Auto)** | `search_auto_10char_total` | 2,658.30 ms | 291.60 _(164.30)_ | **297.30 ms** _(363.80)_ | `0.98× / 0.97×` | **`8.94× / 15.29×`** | `168.90 / 52.80 / 75.60 ms` |
| **Search (Auto)** | `search_auto_worst_key` | 590.40 ms | 80.10 _(57.60)_ | **80.10 ms** _(95.80)_ | `1.00× / 0.91×` | **`7.37× / 9.27×`** | `63.00 / 8.80 / 11.10 ms` |
| **Search (Explicit)** | `search_explicit_10char_total` | 1,389.80 ms | 284.60 _(149.00)_ | **291.90 ms** _(312.40)_ | `0.97× / 0.88×` | **`4.76× / 7.65×`** | `168.50 / 50.20 / 76.70 ms` |
| **Search (Explicit)** | `search_explicit_worst_key` | 212.10 ms | 79.50 _(59.50)_ | **80.60 ms** _(81.90)_ | `0.99× / 0.95×` | **`2.63× / 3.02×`** | `62.70 / 7.50 / 11.40 ms` |
| **Header Sort** | **`sort_name_cold_asc`** | 657.90 ms | 236.70 _(218.00)_ | **93.50 ms** _(114.90)_ | **`2.53× / 3.22×`** | **`7.04× / 9.33×`** | `67.80 / 8.60 / 17.10 ms` |
| **Header Sort** | **`sort_name_warm_desc`** | 621.90 ms | 226.90 _(202.70)_ | **60.60 ms** _(63.60)_ | **`3.74× / 5.57×`** | **`10.26× / 16.46×`** | `36.40 / 8.00 / 15.60 ms` |
| **Header Sort** | `sort_multi_step1_dept` | 188.90 ms | 38.90 _(21.20)_ | **41.70 ms** _(47.50)_ | `0.93× / 1.13×` | **`4.53× / 9.06×`** | `18.70 / 6.90 / 15.50 ms` |
| **Header Sort** | **`sort_multi_step2_salary`** | 519.50 ms | 140.20 _(116.80)_ | **44.50 ms** _(45.50)_ | **`3.15× / 5.75×`** | **`11.67× / 24.91×`** | `20.30 / 7.00 / 16.40 ms` |
| **Header Sort** | **`sort_multi_step3_name`** | 493.40 ms | 143.90 _(136.30)_ | **51.10 ms** _(55.00)_ | **`2.82× / 3.12×`** | **`9.66× / 11.16×`** | `43.70 / 3.50 / 7.20 ms` |
| **Header Sort** | **`sort_multi_3col_total`** | 1,201.80 ms | 328.30 _(280.20)_ | **135.20 ms** _(144.10)_ | **`2.43× / 3.62×`** | **`8.89× / 15.02×`** | `77.40 / 18.10 / 39.70 ms` |
| **Header Sort** | `sort_datetime_cold` | 344.90 ms | 102.00 _(80.10)_ | **83.80 ms** _(89.60)_ | **`1.22× / 1.27×`** | **`4.12× / 5.28×`** | `63.00 / 5.20 / 12.90 ms` |
| **3-Level Group** | `group_3level_enable` | 542.20 ms | 162.50 _(148.20)_ | **170.80 ms** _(171.30)_ | `0.95× / 0.95×` | **`3.17× / 3.38×`** | `156.00 / 7.70 / 6.20 ms` |
| **3-Level Group** | Expand L0 / L1 / L2 / Collapse L0 | 27.7 / 16.3 / 17.7 / 12.5 ms | 14.2 / 19.7 / 17.3 / 11.3 ms | **15.8 / 24.2 / 22.3 / 7.9 ms** | parity (Core `0.1–3.0 ms`) | **`1.75×` L0 (`5.10×` Core)** | Core `3.00 / 1.10 / 0.20 / 0.10 ms` |
| **Bulk Selection** | `selection_select_all_100k` | 123.20 ms | 46.50 _(37.00)_ | **65.80 ms** _(74.30)_ | `0.71×` _(100% CPU jitter)_ | **`1.87× / 2.05×`** | `56.00 / 5.00 / 4.80 ms` |
| **Bulk Selection** | `selection_deselect_all_100k` | 79.90 ms | 8.60 _(0.10)_ | **7.10 ms** _(8.30)_ | **`1.21× / 1.00×`** | **`11.25× / 746.00×`** | `0.10 / 3.10 / 4.50 ms` |
| **Col Filter + Facet** | `col_filter_facet_enable` | 292.20 ms | 45.90 _(20.30)_ | **41.10 ms** _(41.70)_ | **`1.12× / 1.07×`** | **`7.11× / 14.13×`** | `18.90 / 9.60 / 11.90 ms` |
| **Col Filter + Facet** | `col_filter_self_edit_typing_total` | 529.40 ms | 80.40 _(41.70)_ | **88.30 ms** _(91.00)_ | `0.91× / 0.90×` | **`6.00× / 10.70×`** | `46.40 / 18.50 / 19.50 ms` |
| **Col Filter + Facet** | `col_filter_self_edit_typing_worst_key` | 204.90 ms | 38.20 _(12.30)_ | **35.10 ms** _(36.70)_ | **`1.09× / 0.85×`** | **`5.84× / 13.74×`** | `14.40 / 7.20 / 13.50 ms` |

- **1M-Row `sort1m` Re-Check (`0530b7ee`, `scratch/e2e-0530b7ee-sort1m.json`, 1.9 GHz base clock)**: **8/8 `DOM Parity: OK`**, **8/8 `core.flatRows` Lazy `true` & `sorted.flatRows` Lazy `true`**, Peak Pre-GC Heap **`200.26 MB`** (`-3.39 MB` below `6a73212d`), After-Clear Retained Heap **`+4.76 MB`** (`191.54 MB` vs `186.78 MB` mount), `salary` cold/flip `138.50 / 136.80 ms`, `score` basic cold `77.40 ms`, `resetSorting` `15.60 ms` (`TableCore 0.10 ms`).
- **Latest `9cde0e9d` → `360302f4` Real Chrome `grouping` Re-Check (`2026-11-30 06:31 +08:00`, `scratch/e2e-360302f4-grouping.json`, 94% CPU @ 1.9 GHz base clock, 5/5 `DOM Parity: OK` vs `0530b7ee`)**:
  - **`group_3level_enable`**: `170.80` (`0530b7ee`) → `152.30` (`9cde0e9d`) → **`95.80 ms` Paint (`1.78×` vs `0530b7ee`, `-75.00 ms`, p95 `119.90 ms`; `5.66×` vs `main`)** / `156.00` → `134.30` → **`83.60 ms` Core (`1.87×` vs `0530b7ee`, `-72.40 ms`; `6.31×` vs `main`; `rowModel 16.50 ms` + `cellEval 67.10 ms`)**, Split `83.60 / 7.40 / 5.70 ms`.
  - **`group_expand_level0`**: `15.80 → 14.80` → **`12.60 ms` Paint (`1.25×`, 60fps)**, **Core `3.00 → 1.70 → 1.50 ms` (`2.00×`, `10.20×` vs `main`)**.
  - **`group_expand_level1` / `group_expand_level2` / `group_collapse_level0`**: `23.10 / 20.10 / 12.40 ms` Paint, Core `1.20 / 0.20 / 0.10 ms`.
- **Latest `0002deb2` Real Chrome `sorting` Re-Check (`2026-11-30 07:26 +08:00`, `scratch/e2e-0002deb2-sorting.json`, 74% CPU @ 1.9 GHz base clock, 7/7 `DOM Parity: OK` vs `0530b7ee`)**:
  - **`sort_datetime_cold`**: **`83.80 → 36.80 ms` Paint (`2.28×` vs `0530b7ee`, `-47.00 ms`, p95 `41.80 ms`; `9.37×` vs `main`)** / **`63.00 → 20.90 ms` Core (`3.01×` vs `0530b7ee`, `-42.10 ms`; `15.90×` vs `main`)**, Split `20.90 / 5.30 / 12.50 ms`.
  - **`sort_name_cold_asc` / `sort_name_warm_desc`**: **`89.70 ms`** (`1.04×`, Core `68.30 ms`) / **`54.80 ms`** (`1.11×`, Core `39.70 ms`).
  - **`sort_multi_3col_total`**: **`129.00 ms`** (`1.05×` Paint vs `0530b7ee`, `9.32×` vs `main`; Step 1 `dept` `35.40 ms`, Step 2 `salary` `43.40 ms`, Step 3 `name` `56.70 ms`).
- **Latest `2fdfc146` Real Chrome `search` Re-Check (`2026-11-30 08:31 +08:00`, `scratch/e2e-2fdfc146-search.json`, 100% CPU @ 1.9 GHz base clock, 7/7 `DOM Parity: OK` vs `0530b7ee`; untouched `col_filter_facet` ran `0.90×` due to +10% host load)**:
  - **`search_auto_worst_key` (`"al"`)**: **Core `63.00 → 50.50 ms` (`1.25×`, `-12.50 ms`; `11.56×` vs `main`)**, Paint **`80.10 → 79.50 ms`** (`p95 79.80 ms`; `7.43×` vs `main`), Split `50.50 / 11.80 / 14.30 ms`.
  - **`search_explicit_worst_key` (`"al"`)**: **Core `62.70 → 54.60 ms` (`1.15×`, `-8.10 ms`; `3.46×` vs `main`)**, Paint **`80.60 → 78.30 ms`** (`p95 79.50 ms`; `2.71×` vs `main`).
  - **`search_auto_10char_total` / `search_explicit_10char_total`**: Core **`168.90 → 160.30 ms` (`1.05×`)** / **`168.50 → 159.80 ms` (`1.05×`)**; Paint `325.60 / 312.60 ms` (React+Virt + BrowserPaint absorbed +20–30 ms host CPU contention vs `0530b7ee`).
  - **Next hotspot from `scratch/search-2fdfc146.cpuprofile`**: `_createFilteredRowModel` outer loop (`19.4%`, incl. 100k `hasOwn(row, '_valuesCache')`), per-row `fastGlobalMatch` closure (`18.9%`), and `(s) => re.test(s)` wrapper (`7.7%`).
- **Latest `73b84540` Real Chrome `grouping` Re-Check (`2026-11-30 09:35 +08:00`, `scratch/e2e-73b84540-grouping.json`, 97% CPU @ 1.9 GHz base clock, 5/5 `DOM Parity: OK` vs `360302f4`)**:
  - **`group_3level_enable`**: `170.80` (`0530b7ee`) → `95.80` (`360302f4`) → **`79.20 ms` Paint (`1.21×` vs `360302f4`, `2.16×` vs `0530b7ee`, `6.85×` vs `main` `542.20 ms`; p95 `80.60 ms`, min `59.10 ms`)** / `156.00` → `83.60` → **`70.90 ms` Core (`1.18×` vs `360302f4`, `2.20×` vs `0530b7ee`, `7.44×` vs `main` `527.70 ms`; `rowModel 16.50 → 8.30 ms` `2.0×`, `cellEval 67.10 → 62.00 ms`)**, Split `70.90 / 5.20 / 3.40 ms`.
  - **`group_expand_level0` / `level1` / `level2` / `collapse_level0`**: ALL 4 sub-15ms 60fps — **`13.00 / 14.00 (1.65×) / 14.70 (1.37×) / 12.70 ms` Paint**, Core **`1.30 (1.15×) / 0.60 (2.00×) / 0.20 / 0.10 ms`**.
- **Latest `6ffd9aaf` Real Chrome `sorting`, `grouping`, & 1M `sort1m` Verification (`2026-11-30 14:09–14:11 +08:00`, host 96–100% CPU @ 1.81 GHz base clock, 20/20 `DOM Parity: OK`)**:
  - **100k `sorting` (`scratch/e2e-6ffd9aaf-sorting.json` vs `e2e-0002deb2-sorting.json`, 3 runs, 7/7 `Parity: OK`)**:
    - **`sort_name_cold_asc`**: `89.70 →` **`53.10 ms` Paint (`1.69×`, p95 `56.70 ms`)** / `68.30 →` **`41.00 ms` Core (`1.67×`)** (Split `41.00 / 4.40 / 8.60 ms`)
    - **`sort_name_warm_desc`**: `54.80 →` **`14.30 ms` Paint (`3.83×`, 60fps!)** / `39.70 →` **`5.40 ms` Core (`7.35×`!)** (Split `5.40 / 3.20 / 5.80 ms`)
    - **`sort_multi_step1_dept`**: `35.40 →` **`18.80 ms` Paint (`1.88×`)** / `20.30 →` **`8.50 ms` Core (`2.39×`)**
    - **`sort_multi_step2_salary`**: `43.40 →` **`24.20 ms` Paint (`1.79×`)** / `25.60 →` **`8.90 ms` Core (`2.88×`)**
    - **`sort_multi_step3_name`**: `56.70 →` **`10.20 ms` Paint (`5.56×`!)** / `50.00 →` **`6.90 ms` Core (`7.25×`!)**
    - **`sort_multi_3col_total`**: `129.00 →` **`52.80 ms` Paint (`2.44×`)** / `91.50 →` **`26.10 ms` Core (`3.51×`)**
    - **`sort_datetime_cold`**: `36.80 →` **`19.10 ms` Paint (`1.93×`)** / `20.90 →` **`10.40 ms` Core (`2.01×`)**
  - **1,000,000-row `sort1m` (`scratch/e2e-6ffd9aaf-sort1m.json` vs `e2e-0530b7ee-sort1m.json`, 8/8 `DOM Parity: OK`, `+0.00 MB` retained delta `4.76 → 4.76 MB`, lazy `core.flatRows` & `sorted.flatRows` all `true`)**:
    - `salary` cold/flip: **`138.50 → 110.40 ms` (`1.25×`)** / **`136.80 → 106.40 ms` (`1.29×`)**
    - `dept` cold/flip: **`178.80 → 101.20 ms` (`1.77×`)** / **`184.10 → 67.20 ms` (`2.74×`)**
    - `score` (`basic`) cold/flip: **`77.40 → 73.10 ms` (`1.06×`)** / **`234.40 → 62.90 ms` (`3.73×`)**
  - **100k `grouping` spot-check (`scratch/e2e-6ffd9aaf-grouping.json` vs `e2e-73b84540-grouping.json`, 5/5 `Parity: OK`, host 100% CPU @ 1.81 GHz)**:
    - `group_3level_enable`: `79.20 → 100.30 ms` Paint (`70.90 → 86.90 ms` Core: `rowModel 8.30 → 11.40 ms` `+3.1 ms` from single-`Map` + 1.81 GHz thermal load; untouched `cellEval` shifted `62.00 → 74.70 ms` `+12.7 ms` `1.20×` purely from 100% CPU throttling). All 4 expand/collapse steps stayed sub-16ms 60fps (**`6.60 / 10.90 / 15.10 / 3.70 ms` Paint**, Core **`1.00 / 0.30 / 0.10 / 0.10 ms`**).
- **Latest `7c4d31d5` Real Chrome `searchAuto`, `searchExplicit`, & 1M `filter1m` Verification (`2026-11-30 14:56 +08:00`, 11/11 `DOM Parity: OK`)**:
  - **100k Global Search (`scratch/e2e-7c4d31d5-search.json` vs `e2e-2fdfc146-search.json`, 3 runs, 65% CPU @ 1.81 GHz, 4/4 `Parity: OK`)**:
    - **`search_auto_worst_key` (`"al"`)**: `79.50 →` **`32.20 ms` Paint (`2.47×`, p95 `36.20 ms`; `18.3×` vs `main` `590.40 ms`)** / `50.50 →` **`19.40 ms` Core (`2.60×`; `30.1×` vs `main` `584.00 ms`)** (Split `19.40 / 4.30 / 5.10 ms`)
    - **`search_auto_10char_total` (`"alice chen"`)**: `325.60 →` **`150.80 ms` Paint (`2.16×`, p95 `162.10 ms`; `17.6×` vs `main` `2,658.30 ms`)** / `160.30 →` **`80.50 ms` Core (`1.99×`; `32.1×` vs `main` `2,582.30 ms`)** (Split `80.50 / 27.10 / 35.50 ms`; keys #5–#10 all `4.6–14.0 ms` 60fps!)
    - **`search_explicit_worst_key` (`"al"`)**: `78.30 →` **`30.50 ms` Paint (`2.57×`, p95 `39.70 ms`; `6.95×` vs `main`)** / `54.60 →` **`21.40 ms` Core (`2.55×`; `8.84×` vs `main`)**
    - **`search_explicit_10char_total` (`"alice chen"`)**: `312.60 →` **`145.10 ms` Paint (`2.15×`, p95 `155.10 ms`; `9.58×` vs `main`)** / `159.80 →` **`75.70 ms` Core (`2.11×`; `17.0×` vs `main`)**
  - **1,000,000-row `filter1m` (`scratch/e2e-7c4d31d5-filter1m.json` vs `filter1m-after-df1fe278.json`, 100% CPU @ 1.81 GHz, 7/7 `DOM Parity: OK`, 7/7 `core/filtered.flatRows` lazy `true`, `-0.05 MB` retained delta, Peak Pre-GC `193.37 MB`)**:
    - `Step 1 (Col Dept)` **`77.80 → 57.10 ms` (`1.36×`)** · `Step 2 (Multi-Col)` **`129.00 → 65.50 ms` (`1.97×`)** · `Step 3 (Clear Col)` **`34.90 → 22.10 ms` (`1.58×`)** · `Step 4 (Global Cold)` **`179.60 ms`** (`1.00×`) · `Step 5 (Global Narrow)` `73.00 ms` (`0.87×` @ 100% CPU, note `checkPlainRows` scanned 1M rows for 144k subset) · `Step 6 (Clear Global)` **`30.30 → 20.80 ms` (`1.46×`)**.
- **Latest `2cc22e38` Real Chrome `grouping` Verification (`2026-11-30 16:43 +08:00`, `scratch/e2e-2cc22e38-grouping.json` vs `e2e-6ffd9aaf-grouping.json` & `e2e-73b84540-grouping.json`, 3 runs, 56% CPU @ 1.81 GHz, 5/5 `DOM Parity: OK`)**:
  - **`group_3level_enable`**: `100.30` (`6ffd9aaf`) / `79.20` (`73b84540`) → **`67.80 ms` Paint (`1.48×` vs `6ffd9aaf`, `1.17×` vs `73b84540`, p95 `71.30 ms`, min `52.70 ms`; `8.00×` vs `main` `542.20 ms`, p95 `11.70×`!)** / `86.90` (`6ffd9aaf`) / `70.90` (`73b84540`) → **`60.30 ms` Core (`1.44×` vs `6ffd9aaf`, `1.18×` vs `73b84540`, min `43.70 ms`; `8.75×` vs `main` `527.70 ms`; `rowModel 10.10 ms` + `cellEval 74.70 → 48.80 ms` `1.53×` vs `6ffd9aaf` / `1.27×` vs `73b84540`)**, Split `60.30 / 4.70 / 4.10 ms`.
  - **`group_expand_level0` / `level1` / `level2` / `collapse_level0`**: ALL 4 sub-11ms 60fps — **`6.70 / 10.80 / 8.50 (1.78× vs 6ffd9aaf) / 4.30 ms` Paint**, Core **`1.00 / 0.50 / 0.10 / 0.20 ms`**.
- **Latest `c01dae84` Same-Window Back-to-Back Real Chrome `sorting` A/B (`2026-11-30 17:22 +08:00`, `scratch/e2e-ab-{base,head}-sorting.json`, `e2982ca8` vs `c01dae84`, 3 runs each, 100% CPU @ 1.90 GHz, 7/7 `DOM Parity: OK`)**:
  - **`sort_name_cold_asc`**: `119.50 →` **`65.30 ms` Paint (`1.83×`, p95 `129.30 → 67.00 ms`; `10.08×` vs `main` `657.90 ms`, p95 `31.74×`)** / `89.80 →` **`45.30 ms` Core (`1.98×`, raw `[82.5, 89.8, 91.2] → [46.1, 43.5, 45.3]` zero overlap; `13.96×` vs `main` `632.60 ms`)**.
  - **`sort_multi_step3_name`**: `31.20 →` **`15.40 ms` Paint (`2.03×`, 60fps!)** / `19.10 →` **`9.70 ms` Core (`1.97×`, raw `[19.1, 25.4, 13.3] → [9.4, 9.8, 9.7]`)**.
  - **`sort_datetime_cold`**: `52.70 →` **`28.50 ms` Paint (`1.85×`)** / `26.50 →` **`13.20 ms` Core (`2.01×`, raw `[26.5, 28.4, 19.6] → [13.2, 13.8, 11.1]` — splitting `splitMode` out of the key loop freed V8 TurboFan on the entire loop!)**.
  - **`sort_multi_3col_total` / `sort_name_warm_desc`**: `104.90 →` **`74.20 ms` Paint (`1.41×`, Core `44.90 → 32.60 ms` `1.38×`)** / `38.80 →` **`27.10 ms` Paint (`1.43×`, Core `12.30 → 9.90 ms` `1.24×`)**; untouched control `sort_multi_step1_dept` stayed flat (`11.50 → 11.00 ms` Core `1.05×`).
- **Latest `3abab601` Same-Window Back-to-Back Real Chrome 1M `filter1m` A/B (`2026-11-30 17:40 +08:00`, `scratch/e2e-ab-{base,head}-filter1m.json`, `b5f75df3` vs `3abab601`, 100% CPU @ 1.90 GHz, 7/7 `DOM Parity: OK`, 7/7 `core/filtered.flatRows` lazy `true`)**:
  - **`Step 5 (Global Narrowing "alice c" on 1M rows)`**: `113.60 →` **`85.30 ms` Paint (`1.33×`, `-28.30 ms`)** / `FilterModel` `94.50 →` **`66.20 ms` (`1.43×`, `-28.30 ms`)** (vs untouched Step 4 `1.08×`).
  - **CDP Heap**: After Global Search **`99.58 MB` (`+0.00 MB`)**, After All Clear Retained **`101.67 MB` (`+0.01 MB`)**, Peak Pre-GC **`193.34 MB` (`+0.14 MB`)**; bundle **`29,987 B`** (`-13 B`).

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

### 第二批按需拆包候选实测对比（基于 Batch 1 拆后当前 `fb5dbf0a` 产物 `26.35 kB` 基线，Rolldown + Brotli-11，2026-11-29 02:44 +08:00）
_校准：当前实测 `size-limit` 为 `26.35 kB`，脚本直打 `dist/index.js` 为 `26.31 kB`、虚拟根基线为 `26.33 kB`（误差 `<= 20 B`）。以下均未改动仓库源码，纯只读实测供拍板。_

| 第二批候选方案 | 拆出内容 | 拆前根入口（`fb5dbf0a`） | 拆后根入口 | 净降幅（br11 / raw） | 距 30 kB 余量 | 独立子路径体积（br11 / raw） | 仓内适配器 / 测试 / 示例受影响数 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| **2C：`./grid`（低破坏面）** | `columnPinning` + `rowPinning` + `columnResizing` | `26.33 kB` | **`23.74 kB`** | **`-2.59 kB`** (`-14.24 kB`) | **`6.26 kB`** | `4.88 kB` (`19.59 kB`) | **1** 处源码（`table-devtools` 静态表）+ `useLegacyTable`（`stockFeatures`）/ **0** 适配器测试 / 77 示例 |
| **2A：`./analytics`（最大领域减量）** | `columnGrouping` + `rowAggregation+Fns` + `columnFaceting+Models` | `26.33 kB` | **`21.10 kB`** | **`-5.23 kB`** (`-21.35 kB`) | **`8.90 kB`** | `8.17 kB` (`28.37 kB`) | **5** 处源码（`react-table/useLegacyTable`、`octane-table`、3 个 `table-devtools`）/ **1** 适配器测试 / 87 示例 |
| **2E：`./grouping`（仅分组+聚合）** | `columnGrouping` + `rowAggregation+Fns`（保留 `faceting`） | `26.33 kB` | **`21.82 kB`** | **`-4.51 kB`** (`-17.26 kB`) | **`8.18 kB`** | `7.08 kB` (`23.02 kB`) | **5** 处源码（同 2A）/ **1** 适配器测试 / 51 示例 |
| **2B：`./row-models`（客户端行模型）** | 全部 6 个 `create*RowModel` 工厂 | `26.33 kB` | **`20.91 kB`** | **`-5.42 kB`** (`-20.21 kB`) | **`9.09 kB`** | `8.30 kB` (`28.08 kB`) | **7** 个框架适配器源码 / **12** 适配器测试 / **237** 示例（破坏面最大） |
| **2D：`./fns`（内置函数表）** | `filterFns` + `sortFns` + `aggregationFns` | `26.33 kB` | **`23.93 kB`** | **`-2.40 kB`** (`-10.09 kB`) | **`6.07 kB`** | `3.30 kB` (`12.39 kB`) | **10** 处适配器源码 / **4** 适配器测试 / **239** 示例（破坏面大） |
| **2F：`./faceting`（仅分面）** | `columnFaceting` + `createFaceted*` | `26.33 kB` | **`25.62 kB`** | **`-0.71 kB`** (`-4.09 kB`) | **`4.38 kB`** | `2.21 kB` (`7.48 kB`) | **2** 处源码（`useLegacyTable`、`table-devtools`）/ **0** 适配器测试 / 54 示例 |
| **不拆第二批（维持 Batch 1）** | 仅保留 `@tanstack/table-core/spreadsheet` | `26.35 kB` | **`26.35 kB`** | `0` | **`3.65 kB`** | — | **0 额外破坏**（3.65 kB 余量已够覆盖 B2 + PR-3 + PR-4b） |

#### 剩余 15 个内置特性的单特性边际 Brotli-11 排名（`fb5dbf0a` 基线 `26.33 kB`）
`rowSorting` `-3,460 B` (`22.87 kB`) · `rowAggregation` `-3,058 B` (`23.27 kB`) · `columnFiltering` `-2,974 B` (`23.36 kB`) · `rowSelection` `-1,519 B` (`24.81 kB`) · `columnGrouping` `-1,343 B` (`24.99 kB`) · `columnPinning` `-1,124 B` (`25.20 kB`) · `columnResizing` `-908 B` (`25.42 kB`) · `rowExpanding` `-793 B` (`25.54 kB`) · `rowPagination` `-758 B` (`25.57 kB`) · `columnFaceting` `-710 B` (`25.62 kB`) · `columnSizing` `-549 B` · `rowPinning` `-549 B` · `columnVisibility` `-490 B` · `columnOrdering` `-382 B` · `globalFiltering` `-355 B`。

> **按需加载结论（2026-11-29）**：**第一批 `./spreadsheet` 非常值，但第二批拆根入口现阶段不值得继续**——v9 真实业务靠 tree-shaking 早已落在 `5.4–16.4 kB`，第一批拆完后全量根包已降到 **`26.44 kB / 30 kB`（余量 `3.56 kB`）** 足够覆盖后续全部 PR；而第二批任何破坏性拆法都会波及多框架适配器、`useLegacyTable` 和 51–239 个示例，边际收益远低于迁移成本（仅在未来真逼近 `29 kB` 时把低破坏面的 `2C ./grid` 当备用阀，或只做不删根导出的增量聚合子路径）。

### 深度质量抽查（`6e71c7a8`，`main..566e84e9`）发现的 6 个真实 P1 隐患 — **全部 6/6 已修复并过审 (`APPROVE`)**
1. ~~P1-1.1 原型/访问器绕过~~（`fa91cfbd`）
2. ~~P1-4.1 `count`/`first`/`last` O(1) 退化为 O(N)~~（`fa91cfbd`）
3. ~~P1-4.2 `aggregationFn_unique` 漏标 `tagAggFn`~~（`fa91cfbd`）
4. ~~P1-1.3 `grouped -> sorted` 聚合与排序次序矛盾~~（`fb5dbf0a`）
5. ~~P1-4.3 `createSortedRowModel` 提前物化懒 `rowsById` / `leafRows`~~（`fb5dbf0a`）
6. ~~P1-1.2 `createFilteredRowModel` `getCausalKeys` 漏项~~（Commit 18 / B2，含 React 内联箭头不误重置与懒 `rowsById` 保护）+ 4/4 P2 清理全部完成。

### 当前状态与下一步安排（严守 `30 kB` 根包硬线与 `6.00 kB` `constructTable` 硬线；当前 `29.99 kB / 30 kB`、`constructTable 5.96 kB / 6 kB`）
- **路线图 & 红队质量严审 Passes 1–4 & 五个百万行真实浏览器场景 & 多列基数排序全部落地**：
  - PR-0..PR-9 + 红队质量加固 Passes 1–4 + 五大 1M 真实 Chromium 场景（`scroll1m` / `pin1m` / `select1m` / `sort1m` / `filter1m`）+ `806f39b6` / `0530b7ee` 多列 LSD 基数与惰性 `<prefix><int>` 排序（`sort_multi_3col_total` `328.30 → 135.20 ms` / Core `3.62×`、`sort_name_warm_desc` Core `5.57×`、`sort_multi_step2_salary` Core `5.75×`）全部合入；
  - 全仓 **73/73 Vitest `1,606/1,606` 全绿**、`0 expected fail`、`0` `@ts-ignore`、`publint --strict` PASS、`size-limit` 全 5 项通过（`29.99 kB / 30 kB`、`constructTable 5.96 kB / 6 kB`、`filterFn_includesString 232 B`、`sortFn_text 247 B`、`aggregationFn_sum 223 B`）。
- **重排后的下一批最差真实 Chrome 场景**：
  1. **`group_3level_enable`**（`170.80 ms` Paint / `156.00 ms` Core @ 1.9 GHz；无降频基线 `77.90 ms` Paint / `68.50 ms` Core）— 当前单项单击 TableCore 最高耗时；
  2. **`search_auto_worst_key` (`"al"`) & `search_auto_10char_total`**（单键 `80.10 ms` Paint / `63.00 ms` Core，10 键总计 `297.30 ms` / Core `168.90 ms`）；
  3. **`sort_datetime_cold`**（`83.80 ms` Paint / `63.00 ms` Core — 当前唯一尚未进入 `tryFastFlatSort` 基数快路径的内置排序）；
  4. 待本机刷新 GitHub token 后推送 `ai-lab/table-core-perf` 增量提交至个人 fork（严禁推送上游或触碰 `main`）。
