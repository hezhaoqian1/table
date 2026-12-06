# 会话状态与常驻注册表（2026-12-02 更新）

- **仓库 / 分支**：`D:\oss-labs\tanstack-table`，分支 `ai-lab/table-core-perf`（基于 `main @ 6d48b56f`；GitHub 登录未恢复前**暂不推送**）。**铁律**：不动 `main`、不 force-push、不推上游、不改 `size-limit` 配置、**绝对不动 `stash@{0}`**（旧实验暂存 `wip: specialized 1-2 col filter loop`）。
- **常驻子代理（`Model: inherit`，长期多轮复用，严禁按时间或里程碑轮换，见 `D:\oss-labs\SUBAGENT_POLICY.md` 2026-12-02 更新）**：
  - `reviewer-agent`（只读黑脸审查官）：`483c3086-dc75-4217-a63b-7b997d956ef2`（2026-12-02 13:12 接替运行 ~18h / transcript `2.08 MB` 的旧会话 `3056ed85`）
  - `table-bench-fuzz-agent`（仅改 `tests/lab/` 与 `benchmarks/lab/`）：`aba76338-6e54-4b2f-ab83-4b1814d867fd`
  - `table-core-agent`（仅改 `packages/table-core/src/`）：`26e647ca-6f0f-4b4f-8322-843e2ede4dc4`
- **心跳**：15 分钟静默常驻 cron（`*/15 * * * *`，`task-7910`）。

### `reviewer-agent` 轮换交接（`2026-12-06 19:16 +08:00`，会话 `483c3086` 已连续批准 `react-table` 9 轮 + `preact-table` 5 轮 + `solid-table` 3 轮 + `vue-table` 3 轮 + `svelte-table` 3 轮 + `angular-table` 2 轮 + `lit-table` 3 轮 + 跨适配器质量审计修复 2 轮）
- **当前已批准基线（`HEAD = e3815b1d`，全七大框架 `react` / `preact` / `solid` / `vue` / `svelte` / `angular` / `lit` 全部饱和收官 + 跨适配器质量严审全部归零）**：
  - `@tanstack/table-core`（至 `488732f6`，src 自 `d531b4f9` 零改动）：73/73 Vitest PASS，`size-limit` **5/5 全过**（`everything = 29,970 / 30,000 B`、`constructTable = 5,990 / 6,000 B`、`222 / 244 / 209 <= 300 B`）。
  - `@tanstack/react-table`（`f7562c47`..`0076fa93` + `dc513f2e`）：8/8 Vitest PASS，饱和收官。
  - `@tanstack/preact-table`（`9d31016d`..`87e09eae` + `dc513f2e`）：8/8 Vitest PASS，饱和收官。
  - `@tanstack/solid-table`（`084820f6`..`f2d22999` + `dc513f2e`）：5/5 Vitest PASS，饱和收官。
  - `@tanstack/vue-table`（`66ef8160`..`b60548d6` + `dc513f2e` + `77e54398`）：5/5 Vitest PASS，饱和收官。
  - `@tanstack/svelte-table`（`7fe5c7f3`..`1c08e599` + `dc513f2e` + `77e54398`）：3/3 Vitest PASS，`svelte-check` 0/0，饱和收官。
  - `@tanstack/angular-table`（`bba1e852`..`e315319a` + `77e54398`）：6/6 Vitest `70/70` PASS，饱和收官。
  - `@tanstack/lit-table`（`42c4cd6a`..`e3815b1d`，1 笔基准 L1 + 3 笔代码 L2–L4）：严格串行单 worker 全量 **5/5 Vitest `23/23` PASS**，`eslint ./src --max-warnings=0` 0/0，`tsc --noEmit` 0 错误，`tsdown` + `publint --strict --pack npm` PASS；`flex-render` 零 `@tanstack/table-core` 运行时依赖；6 轮对称预热真 Chromium A/B（`dist-lit60-base` vs `dist-lit60-l4hook`，6/6 `parity = OK`）：`scroll_flex` Commit `5.75→5.00 ms (1.15×, 6/6)` / Paint `16.65→15.85 ms (1.05×，压进 60fps)` / p95 `21.00→18.90 ms (1.11×)` / p99 `25.90→21.30 ms (1.22×)` / 掉帧 `-31%`、`resize_100c_sub` Commit `1.85→0.95 ms (1.95×, 6/6)` / Paint `20.30→19.60 ms (1.04×, 6/6)` / CDP JS `-32.5%` / GC `6.7→0.0 ms`、`resize_100c_std` Commit `2.40→2.10 ms (1.14×, 6/6)` / CDP JS `-18.8%`、`composable_scroll` Commit `3.80→3.40 ms (1.12×, 6/6)` / `AppCell 18.65→3.39 ms (5.50×)` / GC `14.3→0.0 ms` / `tableContextRenders 122→2`、`live_ticks_sub_uncontrolled`/`controlled` Commit `1.70/1.55→0.10 ms (17.0×/15.5×, 6/6)` / `subSel 48,800→400 (-99.2% / 122×)` / `memoGridRenders 61→1`；CDP 证实已饱和。
- **审查硬线**：
  1. 只读复审，不改文件；
  2. 严查缓存失效（`memoDeps`/WeakMap/版本号/`columnDef.meta`/行覆写）、排序稳定性与非 ASCII、Concurrent Mode / StrictMode / SSR / React Compiler / ErrorBoundary 语义、内存泄漏（禁止模块级强引用 `table` 或闭包含 `table` 的函数）、`.d.ts` 公共 JSDoc/`@deprecated` 归属、零新增 `any`/`@ts-ignore`/`eslint-disable`、`/* @__PURE__ */` 标注；
  3. 严守 `table-core` `everything <= 30,000 B` 与 `constructTable <= 6,000 B`（绝不修改 `size-limit` 配置）。
- **本赛道新踩坑**：
  - `@tanstack/store` 的 `shallow(a, b)` 对 `RegExp` / 自定义类实例 / 跨类型容器（`new Map(...)` vs `{}`、`new Date(...)` vs `{}`、`[]` vs `{}`）会退回比 own keys 数量导致 `0 === 0` 误判相等；Lit `shallowEqual` 用 `shallowKind` 标签精准限定同类型 `plain/Array/Map/Set/Date` 才委托 `shallow`，非普通实例按 `Object.is` 比较。
  - 命令式 `table.setOptions(...)` 对账：Angular/Vue/Svelte 若只对比 `prevOptions` vs `nextOptions`，会忽略外部命令式 `table.setOptions` 对已拥有键（`data`/`state`/`on*Change`）的覆盖；须用无追踪方式记录 `lastMergedCoreOptions`（Angular `untracked(() => table.options)`、Vue `peekWritableAtom(optionsAtom)`、Svelte `untrack(() => table.options)`），仅当 `liveOptions !== lastMergedCoreOptions` 时核对已拥有键是否漂移（保留无关命令式字段如 `debugTable: true` 不触发多余同步）。
  - Lit `TableController` `options` 对象常以同引用 getter 传入（如 `get data() { return host.data }`），绝不可按 `prevOptions === tableOptions` 短路；`AppHeader` 与 `AppFooter` 共用同一 `Header` 实例与 `_headerPrototype`，共享原型须配合 `hasUnique*FlexRender` + `AppHeader` 清理自有 `FlexRender` 以防多渲染退回 `Object.assign` 或覆盖自定义 `headerComponents.FlexRender`。
  - `run-react60fps-chrome-ab.mjs` 原只对 `baseUrlA` 做单边预热，会给槽位 A 带来 `~1.0–1.5 ms` V8 字节码缓存优势（已修复为 A+B 对称预热 + `srv.server.closeAllConnections?.()` + 关闭超时保护）。
  - Solid `FlexRender` 不可对外层 `renderCellByMode` 整体 `untrack()`（否则 `createStore` 行字段变更与响应式 `renderFallbackValue` 断链），只能把 `untrack()` 精准收窄到 `plainById` 查列与自定义组件 `cell/header/footer.getContext()`（否则 `header/footer.getContext()` 读 `table.optionsStore` 会在无关 `setOptions` 时卸载重建有状态表头/表尾）。
  - 跨适配器 `Object.getOwnPropertySymbols(rawOptions)` 必须以 `Object.prototype.propertyIsEnumerable.call(rawOptions, sym)` 过滤不可枚举 symbol；`_cellPrototype` 共享守卫须统一排除 `table` 与 `_memo_*`；`atoms` 遮蔽判断须统一做 `atoms != null && hasOwn(atoms, key) && atoms[key] !== undefined`（`table-core` `getEntityPrototype` 会把 `table` 放在 `_cellPrototype` 自有属性上）。
  - Angular `FlexRenderTemplateView` 若用普通可变 `{ $implicit }` 替代 signal getter，更新 `$implicit` 后必须对 `EmbeddedViewRef` 调 `markForCheck()` 才能在 `ChangeDetectionStrategy.OnPush` 下刷新自定义 `TemplateRef`；`TanStackTableToken`/`CellToken`/`HeaderToken` 必须通过懒 `useFactory` 暴露真实 Angular `computed()` 信号以通过 `isSignal()` 契约。
  - Svelte 5 `*.svelte.ts` 启用 `eslint-plugin-svelte` `svelte/prefer-svelte-reactivity`（禁 `new Set()`/`new Map()`，须用普通数组或 `Object.create(null)`）；非解构 `let box = $props()` 会生成只读 `rest_props` Proxy（抛 `props_rest_readonly`），解构 `$props()` 且顶层一次性上下文捕获用 `untrack(() => ...)` 可避免 `state_referenced_locally`；`onDestroy` 是 `svelte/server` SSR 下唯一执行的清理钩子（独立 `$effect.root` 无组件上下文须用同步 `$effect.pre` 回退）。
  - Svelte 5 原型共享 `cellExtras`/`headerExtras` 必须把 `key.startsWith('_memo_')` 纳入碰撞守卫（防止覆盖 `table-core` `assignPrototypeAPIs` 的懒 `_memo_getContext`/`_memo_getLeafHeaders` 槽位），且 `skipForwardKeys` 必须与 `Object.keys(*ComponentsWithFlexRender)` 1:1 同步构建，避免非可枚举键或 `createTableHook→createAppTable` 间变更漂移。
  - Vue 3 `'vue'` 公开入口不导出 `pauseTracking`/`resetTracking`，且 `peerDependencies: "vue": ">=3.2"` 不能依赖 Vue 3.4+ 的 `computed((prev) => ...)` 参数；`createReadonlyAtom` 的 `options.compare` 应以闭包 `hasPrev`/`prevValue` 实现以兼容全部 Vue `>=3.2`。
  - Vue 3 函数式组件在客户端与 SSR 下均由 `renderComponentRoot` 设置 `currentRenderingInstance`，可直接安全使用 `inject()`；但自定义渲染器返回 VNode 数组（Fragment）或预构建 VNode 时不得传给 `h(vnode, ctx)`（必须先判 `isVNode(x) || Array.isArray(x)` 直返，防止泄漏 `column`/`header`/`table` DOM 属性与 Vue warn）。
  - Vue 3 `createLiveProxy` 仅转发原型方法，若将函数式组件共享到 `_cellPrototype`，必须在 `createLiveProxy` 中通过 `skipForwardKeys` 跳过组件键，防止被 `forwarder(...args)` 包装导致 2-arg 函数式组件丢失 `fn.length === 2`（`{ slots, attrs, emit }`）与组件引用恒等性。
  - SolidJS `insertExpression` 在 `createRenderEffect` 内循环解包函数子节点（`while (typeof v === 'function') v = v()`）：若组件返回未记忆化箭头函数且子组件返回 `<Show>`/`<For>`/`() => sig()`，内部信号更新会直接 `cleanNode` 销毁重跑父组件工厂函数！必须用两级 `createMemo`（key memo 截断无关信号 + render memo 持有子树 `Owner`）或对静态无分组 `CellFlexRender` 直接同步返回。
  - SolidJS `createMemo(fn, initialValue, options)` 的 `options` 在第 3 参，且 `Object.assign({}, { equals: equalFn }, options)` 会在显式传入 `{ equals: undefined }` 时彻底关闭默认 `===` 比较器；构造 Solid 信号选项时 `compare === undefined` 必须省略 `equals` 键。
  - SolidJS `table.options` 若保留静态 `state: storeState` 或 `state: { get slice() }`，切勿浅拷贝替换，否则用户调用 `table.setOptions((prev) => ({ ...prev, ... }))` 会脱离原 store/getter；仅应对 `get state()` 访问器或 `$PROXY` options 做浅等 memo 化并对 `$PROXY` `rawState` 原样直通。
  - Preact 11 `useEffect` 在每次更新/卸载会排 `rAF + setTimeout(35) + setTimeout(0)` 拖慢 60fps 帧绘制；订阅类热 hook 应使用 `useIsomorphicLayoutEffect`。
  - Preact 11 ErrorBoundary 捕获渲染抛错后不会清空 `c._renderCallbacks` 且 `options.diffed` 会覆写 `_args`，恢复渲染时可能连续两次调用同一个 `useLayoutEffect` 覆盖 `_cleanup`；订阅型 layout effect 必须在状态中保存 `unsubscribe` 句柄并在入口先防御性退订。
  - 绝不要在共享实体原型（`_rowPrototype`/`_cellPrototype`/`_headerPrototype`）上挂 `Object.defineProperty` getter->data 转换陷阱，否则会把原型退化为 V8 慢字典模式，导致 10 万行表挂载退化 `+5~11 ms`；用 `reactivity` 无枚举一次性捕获钩子可保持纯 V8 快原型。
  - `run-react60fps-chrome-ab.mjs` 奇数轮（3 轮 `AB/BA/AB`）在 `scroll_flex` 10 万行堆切页时存在 `A` 先跑两次的顺序偏置；A/B 验证须用偶数平衡轮（4–6 轮）。

## 一、已完成并提交的工作（最新 `HEAD = e3815b1d`）

- **`@tanstack/lit-table` 60fps 交互卡顿赛道（`42c4cd6a`..`e3815b1d`，4 笔单主题提交全绿 + 红队 3 轮 `APPROVE`，全七大官方框架全部饱和收官！）**：
  - 61. `42c4cd6a`（Commit L1）：`test(lab): add 60fps real-Chromium lit-table benchmark suite`（`benchmarks/lab/lit-e2e/` 6 场景镜像套件，兼容 `run-react60fps-chrome-ab.mjs`）。
  - 62. `e23eb765`（Commit L2）：`perf(lit-table): add stock plain-accessor fast path and skip getContext for static templates in FlexRender`（`stockDefaultsProbe.ts` + `flexRenderDirect.ts` + `flexRender.ts` + `TableController.ts` + tests；零 `@tanstack/table-core` 运行时依赖，`scroll_flex` Paint `17.05→15.70 ms (1.09×, 4/4)` 压进 60fps、`resize_100c_std` Commit `1.14× (4/4)`）。
  - 63. `825719c0`（Commit L3）：`perf(lit-table): multiplex reactivity listeners, optimize SubscribeDirective, and gate TableController option syncs`（`reactivity.ts` + `subscribe-directive.ts` + `TableController.ts` + `flexRenderDirect.ts` + tests；修复 `mergeOptions` 覆盖与 `??` 吞 `null` 缺陷，消除内联 selector 销毁重建风暴与 `commitAtom` 惊群，`live_ticks` Commit `1.70/1.55→0.10 ms (17.0×/15.5×)`、`subSel 48,800→400 (-99.2%)`、`resize_100c_sub` Commit `1.95×`）。
  - 64. `77e54398`（Audit-Fix）：`fix(adapters): reconcile owned options after imperative table.setOptions across Angular, Vue, and Svelte`（四轴只读严审先补复现测试再修：Angular `injectTable.ts` + Vue `reactivity.ts`/`useTable.ts` + Svelte `createTable.svelte.ts`，无追踪 `lastMergedCoreOptions` 精确对账已拥有键且保留无关命令式覆写）。
  - 65. `e3815b1d`（Commit L4）：`perf(lit-table): hoist table hook wrappers, share cell and header prototypes, and gate context updates in createTableHook`（`createTableHook.ts` + tests；`composable_scroll` `AppCell` 自耗时 `18.65→3.39 ms (5.50×)`、GC `14.3→0.0 ms`、`tableContextRenders 122→2`；全赛道 6 轮真 Chromium A/B 全线正收益且 CDP 饱和）。
  - **下一阶段（收尾，严格本地不推送）**：按 `CONTRIBUTING.md` 在本地按适配器/主题整理干净的上游 PR 提交序列与 changeset（排除 `benchmarks/lab/`）。

- **跨适配器四轴严审修复（`dc513f2e`，`research` `6dac120e` 审计 + `reviewer-agent` `483c3086` 二审 `APPROVE`）**：
  - 59. `dc513f2e`：`fix(adapters): restore Solid stock cell reactivity and harden prototype collision, Symbol option, and hasOwn guards across adapters`（19 文件 `+848/-65`：恢复 Solid `createStore`/响应式 `renderFallbackValue` 追踪并给 `header`/`footer.getContext()` 加 `untrack` 防 remount；补齐 React/Preact/Solid/Vue `_cellPrototype` `table` & `_memo_*` 碰撞守卫；补齐 React/Preact/Vue/Svelte 可枚举 Symbol 选项同步；补齐 Vue `isShadowedByAtom` `hasOwn` 守卫与 `merge-proxy.ts` `/* @__PURE__ */`）。

- **`@tanstack/angular-table` 60fps 交互卡顿赛道（`bba1e852`..`e1af0e08`，3 笔单主题提交全绿 + 红队 2 轮 `APPROVE`）**：
  - 55. `bba1e852`（Commit A1）：`test(lab): add 60fps real-Chromium angular-table benchmark suite`（`benchmarks/lab/angular-e2e/` 6 场景镜像套件，兼容 `run-react60fps-chrome-ab.mjs`）。
  - 56. `488732f6`：`test(table-core): add non-monotonic row.index tie-breaking parity regression test`（补齐非单调 `row.index` 稳定排序回归验证）。
  - 57. `9d13b2ea`（Commit A2）：`perf(angular-table): gate redundant mount and controlled option syncs in injectTable and harden injectLazyInit proxy`（`injectTable.ts` + `injectLazyInit.ts` + `reactivity.ts` + tests；6 轮对称预热 A/B `live_ticks_sub_controlled` Commit `1.70→0.40 ms (4.25×, 6/6)`、`subSel 11,200→400 (-96.4% / 28.0×)`、Mount `100.7→72.8 ms`）。
  - 58. `e1af0e08`（Commit A3）：`perf(angular-table): optimize FlexRenderCell with stock plain-accessor fast path and collapse FlexViewRenderer to single effect with plain template context`（11 文件；6 轮对称预热 A/B `scroll_flex` Commit `1.32×` / Paint `1.13×` / CDP JS `-20.9%`、`resize_100c_std` Commit `1.45×` / Paint `1.07×` / CDP JS `-26.9%`、`composable_scroll` Commit `1.24×` / CDP GC `-73.3%`、`resize_100c_sub` 换槽 Commit `1.15× (4/4)` / Paint `1.05×`；CDP 饱和收官）。
  - **下一赛道**：立即切入 **`@tanstack/lit-table`**（依赖安装/链接、基线门禁、60fps 真 Chromium 基准 + CDP 画像、L2–L4 优化与收官），全收官后在本地整理干净上游 PR 序列（不推送）。

- **`@tanstack/svelte-table` 60fps 交互卡顿赛道（`7fe5c7f3`..`1c08e599`，4 笔单主题提交 + 收官记录全绿 + 红队 3 轮 `APPROVE`）**：
  - 51. `7fe5c7f3`（Commit SV1）：`test(lab): add 60fps real-Chromium svelte-table benchmark suite`（`benchmarks/lab/svelte-e2e/` 6 场景镜像套件，兼容 `run-react60fps-chrome-ab.mjs`）。
  - 52. `deebf259`（Commit SV2）：`perf(svelte-table): use native raw Svelte 5 runes for atoms and gate redundant option and controlled state syncs`（`reactivity.svelte.ts` + `createTable.svelte.ts` + tests；修复深代理 100k 行与 `baseAtoms` 未受控断链两处上游真实缺陷，`live_ticks_sub_controlled` `subSel 11,202→400 (-96.4% / 28.0×)` / Commit `2.00×`、`scroll_flex` Mount `-257.6 ms`）。
  - 53. `41ee7bff`（Commit SV3）：`perf(svelte-table): optimize FlexRender with destructured props, zero-branch text rendering, and untracked stock plain-accessor fast path`（`FlexRender.svelte` + `flex-render-direct.ts` + `stockDefaultsProbe.ts` + `createTable.svelte.ts` + tests；`resize_100c_sub`/`std` Commit `1.19×`/`1.10×`、Paint `1.07×` 4/4、`dropped33_3 -45%/-63%`、`scroll_flex` 4/4 胜）。
  - 54. `206333f1`（Commit SV4）：`perf(svelte-table): defer live-proxy creation and share cell/header extras on prototypes in createTableHook`（`createTableHook.svelte.ts` + `AppCell.svelte` + `AppHeader.svelte` + `live-proxy.ts` + tests；`composable_scroll` Paint `21.05→19.60 ms (1.07×)` / Commit `11.50→10.80 ms (1.06×)` / Mount `-39.4 ms`；累计 `scroll_flex` Paint `1.15×` / p95 `1.40×` / Commit `1.23×` / Mount `-367 ms`）。
  - **下一赛道**：立即切入 **`@tanstack/angular-table`**（离线链接依赖、基线门禁、60fps 真 Chromium 基准 + CDP 画像、逐主题优化 + A/B + 红队审查收官），随后 **`@tanstack/lit-table`**，全收官后在本地整理干净上游 PR 序列。

- **`@tanstack/vue-table` 60fps 交互卡顿赛道（`66ef8160`..`b60548d6`，4 笔单主题提交 + 收官记录全绿 + 红队 3 轮 `APPROVE`）**：
  - 46. `66ef8160`（Commit V1）：`test(lab): add 60fps real-Chromium vue-table benchmark suite`（`benchmarks/lab/vue-e2e/` 6 场景镜像套件，纯 TS `h(...)` 渲染，直接兼容 `run-react60fps-chrome-ab.mjs`）。
  - 47. `0e0d1e98`（Commit V2）：`perf(vue-table): convert FlexRender to functional component with stock plain-accessor fast path`（`FlexRender.ts` + `stockDefaultsProbe.ts` + `useTable.ts` + `index.ts` + `flex-render.ts` + 4 tests；`resize_100c_sub` Commit `1.51×`、`scroll_flex` 掉帧 `-56%`、`composable_scroll` 掉帧 `-76%`；二审放行并补齐 Fragment/VNode 防泄漏守卫）。
  - 48. `3a14f35e`（Commit V3）：`perf(vue-table): gate redundant mount and controlled option syncs in useTable and honor atom compare in reactivity`（`reactivity.ts` + `useTable.ts` + 4 tests；`live_ticks_sub_controlled` `subSel 11,200→400 (-96.4% / 28.0×)` / Commit `0.85→0.20 ms (4.25×)`；首轮放行）。
  - 49. `ed81c417`（Commit V4）：`perf(vue-table): convert AppFlexRender and bound renderers to functional components, remove per-cell computed/proxy overhead, and share cellExtras on _cellPrototype in createTableHook`（`createTableHook.ts` + `live-proxy.ts` + 2 tests；`composable_scroll` Commit `11.80→10.00 ms (1.18×; R2-4 1.23-1.24×)` / 累计 `6.50→5.20 ms (1.25×)` / p95 Paint `14.60→11.40 ms (1.28×)` / GC `-64%`；首轮放行）。
  - **四框架全部收官**（`react-table`、`preact-table`、`solid-table`、`vue-table`）：待用户确认下一方向（如 `@tanstack/svelte-table`、`@tanstack/angular-table`，或重评估 `table-core` P3 / PR 整理）。

- **`@tanstack/solid-table` 60fps 交互卡顿赛道（`084820f6`..`f2d22999`，4 笔代码 + 收官记录全绿 + 红队 3 轮 `APPROVE`）**：
  - 41. `084820f6`（Commit S1）：`test(lab): add 60fps real-Chromium solid-table benchmark suite`（`benchmarks/lab/solid-e2e/` 6 场景镜像套件，兼容 `run-react60fps-chrome-ab.mjs`）。
  - 42. `6153bd06`（Commit S2）：`perf(solid-table): replace Switch/Match/Show in FlexRender with two-memo renderer and stock plain-accessor fast path`（`FlexRender.tsx` + `stockDefaultsProbe.ts` + `createTable.ts` + `index.tsx` + `flex-render.tsx` + 5 tests；14→3 计算节点；`scroll_flex` Commit `2.06×` / Paint `1.30×`，`resize_100c_std` Commit `1.46×` / Paint p95 `1.25×`，`composable_scroll` Commit `1.52×`）。
  - 43. `547bc171`（Commit S3）：`perf(solid-table): stabilize controlled state reads, avoid repeated mergeProps wrapping, and fix reactivity atom equality options`（`createTable.ts` + `reactivity.ts` + 4 tests；`live_ticks_sub_controlled` `subSel 11,286→400 (-96.5% / 28.2×)` / Commit `1.75×`，`resize_100c_sub` `subSel -6,440` / Mount `-18.65 ms`）。
  - 44. `a18245cd`（Commit S4）：`perf(solid-table): bypass FlexRender wrapper and share cellExtras on _cellPrototype in createTableHook`（`createTableHook.tsx` + 3 tests；`composable_scroll` Commit `1.65→1.45 ms (1.14×)` / p95 `2.30→2.10 ms`）。
  - **下一赛道**：按既定顺序无缝切入 **`@tanstack/vue-table`**（离线链接依赖、审计 `packages/vue-table/src/`、建立 `benchmarks/lab/vue-e2e/` 60fps 基准、逐块优化并严格 A/B + 红队审查提交）。

- **`@tanstack/preact-table` 60fps 交互卡顿赛道（`9d31016d`..`87e09eae`，6 笔代码 + 收官记录全绿 + 红队 5 轮 `APPROVE`）**：
  - 34. `9d31016d`（Commit P1）：`test(lab): add 60fps real-Chromium preact-table benchmark suite`（`benchmarks/lab/preact-e2e/` 6 场景镜像套件，兼容 `run-react60fps-chrome-ab.mjs`）。
  - 35. `485bb929`（Commit P2）：`perf(preact-table): bind per-table FlexRender with fast-prototype plain-accessor path and null-proto plainById lookup`（`FlexRender.tsx` + `stockDefaultsProbe.ts` + `useTable.ts` + 12 tests；4/4 场景 Paint & Commit 全线提速）。
  - 36. `17f4c5df`（Commit P3）：`perf(preact-table): gate controlled publishes, cache options sync, and enable O(1) uncontrolled atom reads`（`reactivity.ts` + `useTable.ts` + 10 tests；`live_ticks` Commit `10.0×/10.5×`，`subSelectorCalls 24,400→400`，`tableContextRenders 122→2`）。
  - 37. `027aa83d`（Commit P4）：`perf(preact-table): multiplex readonly-atom subscriptions over single-effect linked list`（`reactivity.ts` + 3 tests；`resize_100c_sub` Commit `1.45→0.75 ms (1.93×)` 4r / `1.05→0.75 ms (1.40×)` 6r）。
  - 38. `37fcb2df`（Commit P5）：`perf(preact-table): add Preact-native push-filtered useShallowSelector`（`useShallowSelector.ts` + `Subscribe.ts` + `useTable.ts` + 10 tests；4-hook `useIsomorphicLayoutEffect` + 防 Preact 11 ErrorBoundary 双调泄漏守卫；`resize_100c_sub` Mount `-23.2 ms` / Commit p95 `1.19×`、`live_ticks` p95 `1.62×/1.42×`）。
  - 39. `6acfeb98`（Commit P6）：`perf(preact-table): bypass FlexRender wrapper and share cellExtras on _cellPrototype in createTableHook`（`createTableHook.tsx` + 3 tests；`composable_scroll` Commit `5.85→5.60 ms`、掉帧 `2→1`）。
  - **下一赛道**：按用户指令转向 **`@tanstack/solid-table`**（先链接依赖、建立 Solid 60fps 真 Chromium 基准，重点攻克 `FlexRender.tsx` 四层 `<Switch>/<Match>/<Show>` 等热点），之后再看 **`@tanstack/vue-table`**。

- **`@tanstack/table-core`**（至 `d531b4f9`）：全仓 **73/73 Vitest `1,637/1,637` PASS**，`size-limit` **5/5 全过**（`@tanstack/table-core (everything)` = **`29,970 B / 30,000 B`**，`constructTable` = **`5,990 B / 6,000 B`**，tree-shaking `222 / 244 / 209 B <= 300 B`）。
  - 24. `d531b4f9`（Audit-Fix Commit B）：`fix(table-core): invalidate grouped sort on columnDef.meta and guard linearPlan partial cache`（修复独立审计 `[HIGH] 1.1` 与 `[MEDIUM] 1.3`，清理 `ResolvedSortEntry[1]` 死槽省 `-38 B`，新增 Test 61，新 `reviewer-agent` `483c3086` 首轮 `APPROVE`）。
- **`@tanstack/react-table` 60fps 交互卡顿赛道（`f7562c47`..`f62f9629`，15 笔单主题提交全绿 + 红队 14 轮 `APPROVE`）**：`tsc --noEmit` 0 错误、`eslint ./src --max-warnings=0` 0/0（含 `react-compiler/react-compiler: error`）、严格串行单 worker 定向 Vitest 全过、`tsdown` + `publint --strict --pack npm` PASS、真 Chromium A/B 全线正收益且 `parity = OK`：
  - 32. `f62f9629`（Commit 13）：`perf(react-table): emit react-jsx automatic runtime with key-safe FlexRender spread`（仅改 `tsconfig.json`/`FlexRender.tsx`/`createTableHook.tsx`/`flexRender.test.tsx` 4 文件，零触碰 `table-core`；启用 React 18+ 原生 `"jsx": "react-jsx"` 消除 `React.createElement` 二次 props 拷贝与 `for..in`/`hasOwnProperty`，`createComponentElement` 对含 `key` 展开回退 `createElement` 零 dev 告警，bundle 反降 `475.11→474.98 kB`；8 轮合并真 Chrome A/B：`scroll_flex` Paint p50 `8.95→8.70 ms (1.03×)` / p99 `15.05→14.10 ms (1.07×)` / Commit `3.10→2.90 ms (1.07×, 6/8)` / Mount `380.0→347.2 ms (1.09×, -32.8 ms, 7/8)`、`resize_100c_std` Paint p50 `11.40→11.20 ms`（r2 `1.06×`） / Commit p95 `4.50→4.25 ms (1.06×)`、`composable_scroll` Paint p95 `9.60→9.40 ms (5/8)` / Commit 5/8 胜，100% `parity = OK`，`reviewer-agent` `483c3086` 首轮 `APPROVE`）。
  - 31. `a63d2569`（Commit 12）：`perf(react-table): drop WeakMap handle, flatten snapshot binding, and guard committedSnapshot in useShallowSelector`（仅改 `useShallowSelector.ts` + `subscribe.test.tsx` 2 文件，零触碰 `table-core`；直接 `useState(createSelectorState)` 去 `{}` handle 与模块级 WeakMap + 顶层单态 `readBindingSnapshot` 5→1 闭包槽 + `sameSubscribe` 跳过首次挂载/切源重复 `source.get()` + `UNSET_SNAPSHOT` 哨兵与 `snapMatchesSelected` 根除 `S0→layout S1→parent useEffect S2→S1` 投毒漏洞；8 轮合并真 Chrome A/B：`resize_100c_sub` 全项胜出 p99 `18.10→15.85 ms (1.14×, 6/8)` 压回 60fps / p95 `13.50→13.05 ms` / Commit p95 `1.95→1.75 ms (1.11×)` / Mount `-2.35 ms (6/8)`、`scroll_flex` Commit `3.20→3.10 ms (5W/1T/2L)` / `jumpP95 22.30→20.80 ms (1.07×, 6/8)`、`live_ticks_sub_uncontrolled` p50 `2.45→1.80 ms (1.36×)`，100% `parity = OK`，`reviewer-agent` `483c3086` 二审 `APPROVE`）。
  - 30. `7b628502`（Commit 11）：`perf(react-table): share cellExtras on table _cellPrototype in createTableHook`（仅改 `createTableHook.tsx` + `createTableHook.test.tsx` 2 文件，零触碰 `table-core`；在 `hasUniqueCellFlexRender`、`typeof ownTableFlexRender === 'function'`、零 symbol 键、`_cellInstanceInitFns.length === 0` 且无原型/自有键冲突时将 `cellExtras` 一次性共享到本表 `_cellPrototype`，消除滚屏逐格 `Object.assign` 与属性数组扩容，跨表复用/冲突/自定义 `initCellInstanceData` 安全回退；6 轮平衡真 Chrome A/B：`composable_scroll` Paint p50 `7.00→6.60 ms (1.06×)` / p95 `10.35→9.45 ms (1.10×)` / mean `7.50→7.03 ms (1.07×)` / Commit `2.80→2.60 ms (1.08×)` / Mount `-3.30 ms`，100% `parity = OK`，`reviewer-agent` `483c3086` 二审 `APPROVE`）。
  - 29. `82fe6aad`（Commit 10）：`perf(react-table): use null-proto plainById lookup in FlexRender and direct bound rendering in createTableHook`（仅改 `packages/react-table` 5 文件：`stockDefaultsProbe.ts`、`FlexRender.tsx`、`createTableHook.tsx`、`flexRender.test.tsx`、`createTableHook.test.tsx`，零触碰 `table-core`；无原型 `plainById` 字典 + 单次 `table.options` 读取 + 内联 `lastStockCell/Header` 快判 + 内部 `renderCellDirect/HeaderDirect/FooterDirect` + `createBoundFlexRenderExtras` 按表实例绑定缓存零 `{ cell }` 包装与零逐格 WeakMap；8 轮合并真 Chrome A/B：`scroll_flex` 跳滚 `jumpP50 18.8→17.65 ms (1.07×, 6/8)` / `jumpP95 26.55→20.10 ms (1.32×, 7/8)` / 平滚 `9.45→9.20 ms`、`composable_scroll` Paint `8.55→7.70 ms (1.11×)` / Commit `3.20→3.00 ms`、`resize_100c_sub` 4 轮 Paint `10.5→9.65 ms (1.09×)` / Commit `1.8→1.5 ms (1.20×)`，100% `parity = OK`，`reviewer-agent` `483c3086` 首轮 `APPROVE`）。
  - 28. `cf89a2fc`（Commit 9）：`perf(react-table): compact SelectorState layout and flatten push listener context`（仅改 `useShallowSelector.ts` 1 文件，零触碰 `table-core`；15→10 字段单缓存行布局 + 移除冗余 `hasCommitted` + 惰性可复用 `PushedSelection` 壳对象零每帧分配/零滞留 + 顶层 `attachSourceListener` 单层扁平 V8 Context；8 轮合并真 Chrome A/B：`resize_100c_sub` p50 `10.2→9.6 ms (1.06×, 6/8)` / 终版 p95 4/4 全胜 `15.5→14.15 ms (1.10×)` 掉帧 `1→0` / Commit `1.50→1.40 ms (1.07×, 6/8)`，`scroll_flex` 跳滚 `18.5→16.85 ms (1.10×, 6/8)` 终版 `16.20 ms` 压回 60fps，`live_ticks_sub_uncontrolled` p50 `5.3→4.3 ms (1.23×)`，100% `parity = OK`，`reviewer-agent` `483c3086` 首轮 `APPROVE`）。
  - 27. `c1df0308`（Commit 8）：`perf(react-table): use linked-list dispatch with dirty-seq re-entrancy and 1-arg push listener`（仅改 `packages/react-table` 3 文件：`reactivity.ts`、`useShallowSelector.ts`、`adapterReactivity.test.tsx`，零触碰 `table-core`；O(1) FIFO 双向链表游标 + `dirtySub`/`reentrant.seq` 免除每帧 2,620 次 `reactiveAtom.get()` + 内部 `isSingleArgSource` WeakSet 单参零 rest 数组推式监听 + `hasPushed` 守卫；Node 2,620×45 微基准 `6.57→2.67 ms (2.46×)`；真 Chrome 平衡 4 轮 `c8_sub2`：`scroll_flex` p50 `8.7→8.4 ms (1.04×)` / `jumpP95 20.55→19.1 ms (1.08×)`、`resize_100c_std` Commit `2.65→2.35 ms (1.13×)`、`resize_100c_sub` 8 轮合并 p50 `10.2→9.6 ms (1.06×)` / p95 `14.35→13.4 ms (1.07×)` / Commit `1.65→1.50 ms (1.10×, 7/8 胜)` / Mount 7/8 胜，100% `parity = OK`，`reviewer-agent` `483c3086` 首轮 `APPROVE`）。
  - 26. `47409095`（Commit 7）：`perf(react-table): fast-clone returned table and bind TableSubscribe in useTable`（仅改 `packages/react-table` 2 文件，`useTable.ts` + `useTable.test.tsx`，零触碰 `table-core`；`resolveReturnedTable` 启用 `ignoreSetupKeys: true`、`cloneReturnedTable` 3.29× 快克隆保持 `%HasFastProperties === true`、顶层 `createTableSubscribe` 消除每渲染包装对象；8 轮合并真 Chrome A/B：`scroll_flex` 跳滚 `16.5 → 15.5 ms (1.06×)` / p95 `18.5 → 17.35 ms (1.07×)` / 平滚 `8.25 → 7.85 ms (1.05×)`、`resize_100c_sub` Commit `1.50 → 1.25 ms (1.20×, 6W/2T/0L)` / p95 `13.1 → 12.05 ms (1.09×)`、`resize_100c_std` Commit `2.60 → 2.50 ms`，100% `parity = OK`，`reviewer-agent` `483c3086` 首轮 `APPROVE`）。
  - 25. `d271a0f5`（Commit 6）：`perf(react-table): bind per-table FlexRender with fast-prototype plain-accessor path`（仅改 `packages/react-table` 6 文件，零触碰 `table-core`；按表 `table.FlexRender` + `reactivity` 无枚举快原型捕获钩子 + plain-accessor 直读快路径 + `flexRender.test.tsx` Test 10；平衡 4 轮真 Chrome A/B：`resize_100c_std` Commit `3.85 → 3.30 ms (1.17×)` / Paint `13.0 → 12.3 ms (1.06×)` / p95 `19.05 → 17.2 ms (1.11×)` / Mount `157.25 → 132.95 ms (-24.3 ms)` / 掉帧 `11 → 8`、`scroll_flex` Commit `4.90 → 4.35 ms (1.13×)` / p95 `16.65 → 16.0 ms` / 掉帧 `3.5 → 2`、`composable_scroll` Paint `8.0 → 7.55 ms (1.06×)` / p95 `11.0 → 10.15 ms (1.08×)`，4/4 `parity = OK`，`reviewer-agent` `483c3086` 首轮 `APPROVE`）。
  - 23. `afa8a88e`（Audit-Fix Commit A）：`fix(react-table): restore flexRender element semantics, remove table-core import, and fix getContext tracking`（修复独立审计全部 6 项 `react-table` 发现；`FlexRender.js 9.09 → 5.53 kB` 零 `table-core` 运行时依赖；3 轮 Chrome A/B `resize_100c_std` Commit `4.4 → 3.2 ms (1.38×)` / Paint `13.6 → 12.2 ms (1.11×)` / 掉帧 `13 → 6`、`scroll_flex` p95 `16.9 → 15.8 ms` / 掉帧 `5 → 1`）。
  17. `f7562c47`：`test(lab): add 60fps real-Chromium react-table benchmark (?mode=react60fps)`（`React60fpsBench.tsx`、`App.tsx`、`vite.config.mjs` `REACT_TABLE_ENTRY`）。
  18. `69f73965`：`perf(react-table): optimize FlexRender component checks and stock default renderer fast path`（`FlexRender.tsx` + `tests/flexRender.test.tsx` 7 tests；`resize_100c_std` Commit `1.70×` / Paint `1.20×`）。
  19. `de26551f`：`perf(react-table): eliminate commitAtom subscriber storm, redundant option merges, and uncached atom reads in useTable`（`useTable.ts`、`reactivity.ts`、`Subscribe.ts` + 9 tests；`live_ticks` Commit `5.6×–7.0×` / Paint `1.88×–2.21×`，`subSelectorCalls 24,400 → 400`，`composable_scroll` `tableContextRenders 124 → 2`）。
  20. `d18bccf0`：`perf(react-table): multiplex readonly-atom subscribers over a single reactive effect`（`reactivity.ts` + 2 tests；`resize_100c_sub` p95 Commit `1.38×`、mount `-30.8 ms`）。
  21. `2cd1df7a`：`perf(react-table): eliminate per-cell allocations and extra FlexRender fiber in createTableHook`（`createTableHook.tsx`、`useLegacyTable.ts`、`useTable.ts`、`Subscribe.ts` + 1 test；同时恢复 `.d.ts` 公共 JSDoc/`@deprecated` 归属）。
  22. `32ab52ef`（Commit 5）：`perf(react-table): replace useSelector shim with push-filtered native useSyncExternalStore`（新增内部 `useShallowSelector.ts` + 改造 `Subscribe.ts`/`useTable.ts` + `tests/subscribe.test.tsx` 8 tests；3 轮真 Chromium A/B `c4b` vs `c5v2_effect`：`resize_100c_sub` Paint **`14.5 → 11.1 ms` (`1.31×`)** / p95 **`20.8 → 16.5 ms` (`1.26×`)** / Commit **`2.4 → 1.7 ms` (`1.41×`)** / 掉帧 **`25 → 3` (`-88%`)** / Mount `-20.3 ms`；`scroll_flex` p95 **`14.4 → 12.7 ms` (`1.13×`)** / Commit `3.7 → 3.6 ms` / Mount `-17.3 ms`；`live_ticks` Commit `0.4 → 0.3 ms` / Paint `6.0 → 5.6 ms`；4/4 `parity = OK`）。
- **本赛道踩坑经验**：
  - `packages/react-table` 启用 `react-compiler/react-compiler: error`，不得在 hook 渲染体内直接写 ref/`useState` 对象；用 WeakMap 模块级状态表可零告警通过。
  - Windows 混合大小核（P-core/E-core）下不同端口的 Chromium 渲染进程会被调度到不同核心导致 ±50% 噪声；同源 `/a/` vs `/b/` 单进程 + 禁用后台节流可将 A/B 方差收敛至 ±2%。
  - 严禁把辅助函数/常量插在导出函数与其 `/** ... @deprecated ... */` JSDoc 之间，否则 `.d.ts` 与 TypeDoc 会丢失 JSDoc/`@deprecated`。
  - `alien-signals` 共享 effect 内部重入写触发 `RECURSED_CHECK`，复用单 effect 须用 `while (updated)` + `Object.is(value, reactiveAtom.get())` + `skipEntry` 续播。

之前完成的 `table-core` 16 笔单主题落地提交（至 `b3e6d98f`）：
1. `b7d63b45`：`test(lab): add 1M grouped React Chromium benchmark and record 30kB decisions`（`Group1mBench.tsx`、`App.tsx`、`DECISIONS.md`）。
2. `f24eb869`：`perf(table-core): prune low-ROI fast paths to restore 30 kB bundle hard line`（18 文件 `+410/-1,670`，`33,494 B → 29,869 B`，3 轮红队 `APPROVE`）。
3. `f2ac02cd`：`docs(lab): record 30kB recovery, audit results, and table-core-agent handover`。
4. `4ab48842`：`fix(table-core): fix audit regressions C1-1/C1-2, lazy _groupingValuesCache C4-1, and grouping memoDeps C4-4`（7 文件，含 Test 56；`constructTable 5,997 → 5,990 B`，`everything = 29,974 B`，红队首轮 `APPROVE`）。
5. `b8996409`：`refactor(table-core): deduplicate non-memoized feature API bindings via bindTableAPIs/bindProtoAPIs`（15 文件 `+279/-438`，红队首轮 `APPROVE`）。
6. `05c19d66`：`perf(table-core): defer deepest-group leaf sorting in createSortedRowModel with throw-safe cleanup`（2 文件，含 `[C1-3]` 与 Test 57 Sections 1–9，`everything = 29,992 B / 30,000 B`，红队首轮 `APPROVE`）。
7. `bfa2e02d`：`docs(lab): sync milestone brief and active registry after landing audit fixes and lazy grouped sort`。
8. `c3860d6e`（Commit 6a）：`refactor(table-core): compact cold feature utils to reclaim Brotli bundle headroom`（18 文件 `+610/-997`，纯非 core 冷路径无损瘦身，红队 `APPROVE`）。
9. `23242ed0`（Commit 6b）：`perf(table-core): preserve grouped and footer aggregation caches across inline-columns re-renders`（4 文件，含 Test 58 Sections 1–7，`everything = 29,987 B / 30,000 B`，红队 3 轮 `APPROVE`）。
10. `08c2eac1`（Commit 7a）：`refactor(table-core): deduplicate column-faceting scan and global-column setup`（4 `column-faceting/` 文件无损去重，`29,938 B`，红队 `APPROVE`）。
11. `39c08dae`（Commit 7b）：`refactor(table-core): inline single-use feature helpers and simplify median/range loops`（8 文件无损瘦身与 `median` `Float64Array.sort()`，`29,627 B`，红队 `APPROVE`）。
12. `1dce8449`（Commit 7c — Step 2）：`perf(table-core): add linear grouped aggregation sweep for sum, mean, uniqueCount, and unique`（5 文件，含 Test 59，`29,997 B`，73/73 Vitest `1,635/1,635`，红队首轮 `APPROVE`）。
13. `ae3792ad`（Commit 7d）：`perf(table-core): restore monomorphic reduceRange loops and inline single-use feature helpers`（12 文件：恢复 `reduceRange` 3 路单态数值循环根治真 Chrome `c7` megamorphic 回归，`29,957 B`，红队首轮 `APPROVE`）。
14. `008cc009`（P1）：`perf(table-core): keep GroupTrieNode 2-field and pass local row index to step`（1 文件：最深层复用 `c` 存 Smi 组序号，反省 `-11 B` 至 `29,946 B`，红队首轮 `APPROVE`；3 轮真 Chromium `group1m` A/B `23242ed0` vs `008cc009` 全胜 8/8：`c2 2.32×`、`c7 1.49×`、`c8 1.19×`、`c3`–`c6 4.3–17.6 ms`，8/8 `parity = OK`，`+0.0 MB` 堆）。
15. `dcb64cce`（P2a）：`test(lab): add 1M-row all-13-features combo Chromium E2E benchmark (?mode=combo1m)`（`Combo1mBench.tsx` + `App.tsx`）。
16. `b3e6d98f`（P2b）：`perf(table-core): avoid eager rowsById and flatRows materialization in row pinning and auto-sort`（3 文件含 Test 60 Sections A–F，`29,991 B / 30,000 B`，73/73 Vitest `1,636/1,636`，红队 `APPROVE`；真 Chrome `combo1m` `k6_pinTopRow 190.7→10.9 ms (17.5×), +14.8→+0.0 MB`，`k8`/`k11` 根除 `core.rowsById` 永久物化 `-19.5 MB`，`11/11 cross-build parity = OK`，收尾 `lazy = ALL_TRUE`）。

- **已延后待办（不硬塞进 30 kB）**：**P3（Step 2b `min`/`max`/`extent` 范围线性扫）** — 需 `+160 ~ +240 B` Brotli，预计 `c2`/`c7` 各再降 `~180–220 ms`，已记入 `HOURLY_BRIEF.md` 待办。
- **新开赛道（不受 `@tanstack/table-core` 30 kB 字节预算限制）**：**`@tanstack/react-table` 60fps 交互卡顿优化（虚拟滚动 + 100 列实时列宽拖拽）**——聚焦 `packages/react-table/src/`（`FlexRender.tsx`、`useTable.ts`、`Subscribe.ts`、`createTableHook.tsx`），先建立真实 Chromium 60fps 帧时间基线（`p50`/`p95`/`p99` & 掉帧数 `> 16.7 ms`），再按热点逐项优化验证。

## 二、`table-core-agent` 轮换交接（仅此一次，供新 `table-core-agent` 首轮必读）

- **角色与硬边界**：只编辑 `packages/table-core/src/`；**严禁**运行 `vitest`/`tsc`/`eslint`/`tsdown`/`size-limit`/benchmark/Playwright 等重命令（由主协调者串行执行）；**严禁**执行 `git commit`/`git push`/`git stash drop`；**严禁**修改 `size-limit` 配置；**严禁**新增 `any` / `@ts-ignore` / `eslint-disable`。
- **已完成（勿重做）**：
  - Option-C 30 kB 精简全集 + `[C1-4]`（`rowSelectionFeature.utils.ts` `enableMultiRowSelection === false`）+ `/* @__PURE__ */`（`columnSizingFeature.utils.ts`、`columnResizingFeature.utils.ts`）+ `evalChild` 深层同列守卫（`rowAggregationFeature.utils.ts`）均已合并到 **`f24eb869`**。
- **未完成（保留在 `stash@{0}`：`wip: audit fixes C1-1..C4-4 + Commit A lazy deepest-group sort`）**：
  1. **下一单主题提交（Commit 4 — 独立只读审计确认缺陷修复，严守 `constructTable <= 6,000 B` & `everything <= 30,000 B`）**：
     - `[C1-1]` `packages/table-core/src/core/rows/coreRowsFeature.ts`：`table_getRowsInDisplayOrder` 的 `memoDeps` 在 `paginateExpandedRows === false` 时纳入 `o.getIsRowExpanded`。
     - `[C1-2]` `packages/table-core/src/core/rows/coreRowsFeature.ts` + `packages/table-core/src/features/column-faceting/facetedMemoDeps.ts`：`markStockFn(prototype.getUniqueValues)` + `getRowProtoGetUniqueValues` 用 `isStockFn(fn)` 校验，防止自定义 `row.getUniqueValues` 原型覆盖绕过缓存。
     - **注意 `constructTable` 只剩 3 B 余量（`5,997 / 6,000 B`）**：`stash@{0}` 里对 `coreRowsFeature.utils.ts` 加的 tuple 缓存（`+80 B`）会导致 `constructTable = 6,095 B` FAIL，**不要合入那个 tuple 缓存**；只需采用 `row_getUniqueValues` 无损精简（`-25 B`）来抵消 `[C1-1]`/`[C1-2]`（`+15 B`），保证 `constructTable <= 6,000 B`！
     - `[C4-1]` `packages/table-core/src/core/internalCache.ts` + `packages/table-core/src/features/column-grouping/columnGroupingFeature.ts` + `packages/table-core/src/features/column-grouping/createGroupedRowModel.ts`：把 `_groupingValuesCache` 从 `initRowInstanceData` 逐行预分配改为原型懒初始化 `defineLazyProp(prototype, '_groupingValuesCache', makeObjectMap)` + `hasOwn` 守卫 + `isFlatInput` 内联循环（100 万行省 ~75 MB，100k core 创建提速 `7.35×`）。
     - `[C4-4]` 宽表（100 列 × 500 次无关 `setColumnSizing` tick）`memoDeps` O(1) 优化：仅在 **完全健全且 `everything <= 30,000 B`** 前提下合入；**切记避坑**——不能仅以 `[o.columns, o.defaultColumn]` 缓存全局筛选/分面签名（会漏掉 `grouping`/`groupedColumnMode`/`coreRowModel`/`isStockFn(table.getColumn)`/`isStockFn(table.getAllLeafColumns)`/`isStockFn(o.getColumnCanGlobalFilter)` 导致 3 个单测和红队阻塞）；若要做，必须以 `table.getAllLeafColumns()` + `table.getCoreRowModel()` + 对应 `isStockFn` 守卫为键，或先只修分组 `createGroupedRowModel` 的 `[o.columns, o.defaultColumn]`（加 `isStockFn(table.getAllFlatColumns)` + `isStockFn(table.getColumn)` 守卫）。
     - 测试由主协调者从 `stash@{0}` 迁入 `Test 57`（`packages/table-core/tests/lab/redteam-audit-regressions.test.ts`）。
  2. **再下一单主题提交（Commit 5 — Commit A：分组最深层懒排序 + `[C1-3]` 异常安全）**：
     - `packages/table-core/src/features/row-sorting/createSortedRowModel.ts`：从 `stash@{0}` 迁入 `cloneDeferredDeepest` 最深分组懒排序，并确保 `[C1-3]`（`setGroupedRowRawRows`/`deferredSource.delete` 放在 `sortLevel` 成功之后，抛错的 `sortFn` 不破坏懒状态）；要求 `everything <= 30,000 B`（必要时做零回退无损压缩）；配套 `Test 56`（Sections 1–9）。
- **踩过的坑（务必避开）**：
  1. **30 kB & 6 kB 双硬线**：`everything` 目前 **`29,869 B / 30,000 B`**（余量 `131 B`），`constructTable` **`5,997 B / 6,000 B`**（余量 `3 B`）。绝不碰 `size-limit` 配置；非必要不改 `src/core/` 与 `src/utils.ts`。
  2. **V8 性能红线**：
     - `aggregationFns.ts:reduceRange` 里 3 个独立数值循环 PC（`mode > 0` / `mode < 0` / `mode === 0`）**严禁合并**，否则 `KeyedLoadIC` 退化为 megamorphic；
     - `makeFastColMatcher` 保持 `orig[pk]` 内联；
     - 不要把混合类型塞进 JS 数组 tuple 或抽小辅助读单元格函数，否则破坏 `PACKED_DOUBLE_ELEMENTS` 与单态 IC；
     - 100 万自定义字符串 ID 写普通对象 `obj[id]` 会触发 V8 全局字符串 intern 风暴，小集合用 `Set<string>`；
     - 不要在按 `O(N)` 规模创建的每行实例上调用 `Object.defineProperty`（必须放在共享原型上）。
  3. **已验证不能踩的 `memoDeps` 缓存坑**：`createFilteredRowModel.ts` 的 `gSigGen`/`cfSigGen` 和 `facetedMemoDeps.ts` 的 `getGlobalFacetSigGen` 若只跟踪 `[o.columns, o.defaultColumn]` 会在 `groupedColumnMode`、自定义 `coreRowModel`、覆盖 `table.getColumn`/`getAllLeafColumns`/`getColumnCanGlobalFilter` 时返回陈旧依赖（已在 `f24eb869` 按红队 Option A 移除）。
  4. **Windows 工具链**：PowerShell 5.1 无 `&&`（用 `;`）；禁止调 `pnpm.ps1` 和 `nx build`；`stash@{0}` 在 PowerShell 中必须加引号 `'stash@{0}'`；不要用 `Set-Content` 写含非 ASCII 文件；构建后须跑 `scripts/rewrite-table-core-dts.mjs`；`src/core/headers/buildHeaderGroups.ts:138` 有上游既有 lint 项，只对修改过的 `src/` 跑 `eslint --max-warnings=0`。

## 三、常用验证与复现命令（主协调者串行执行，工作目录 `D:\oss-labs\tanstack-table`）

```powershell
# 1. 构建 + dts 路径重写 + 类型 + 声明发射 + publint + 精确体积
cd D:\oss-labs\tanstack-table\packages\table-core
node ../../node_modules/tsdown/dist/run.mjs --no-publint; node ../../scripts/rewrite-table-core-dts.mjs
node ../../node_modules/typescript/bin/tsc --noEmit; node ../../node_modules/typescript/bin/tsc -p tests/tsconfig.declaration-emit.json --noEmit
& "..\..\node_modules\.bin\publint.cmd" --strict --pack npm
node ../../node_modules/size-limit/bin.js --json

# 2. 定向 & 全量 Vitest（严格单重任务，全量务必 --maxWorkers=2）
& "..\..\node_modules\.bin\vitest.cmd" run tests/lab/redteam-audit-regressions.test.ts --maxWorkers=1
& "..\..\node_modules\.bin\vitest.cmd" run --maxWorkers=2

# 3. 修改文件 ESLint 0 warning
node ../../node_modules/eslint/bin/eslint.js <modified-src-files...> --max-warnings=0

# 4. 查看 stash@{0} 里尚未合入的差异（切勿 touch stash@{1}）
git diff --stat f24eb869 'stash@{0}'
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
