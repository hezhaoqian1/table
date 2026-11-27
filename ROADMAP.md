# TanStack Table (`packages/table-core` v9.3.1) Evolution Roadmap

*Updated from Round 1 Deep Audit (`reviewer-agent`) & Engineer Verification (`table-core-agent`). Every PR is focused on one cohesive topic, obeys `eslint.config.js` feature isolation (`featureStubs.ts`) & `size-limit` budgets, and requires 100% test/type/lint/build/publint/size green + `reviewer-agent` `APPROVE`.*

## Phase 1: Untouched Baseline & Lab Harness
- [x] Branch `ai-lab/table-core-perf` created from `main` (`6d48b56f`)
- [x] Full native test suite verified (`64 files, 1,336 tests passed`, `eslint`, `tsc` + declaration emit, `size-limit`)
- [x] **PR-0 (Lab Harness Commit)**: Commit deterministic 10k/100k microbenchmark suite (`benchmarks/lab/`) + differential oracle fuzzer (`packages/table-core/tests/lab/`) + locked `BASELINE.md` / `HOURLY_BRIEF.md`

## Phase 2: P0 Correctness, Cache Consistency & Catastrophic Perf Fixes
- [x] **PR-1 (`memo` & core row cache consistency + `rowsById`/grouping immutability + 5 surprise red-team fixes)**:
  - `utils.ts`: Fixed `memo()` (`NaN` via `Object.is`, initial `deps = undefined` for 0-dep `[]`, throw-safe & re-entrancy-safe assignment order), `callMemoOrStaticFn` nullish fallthrough with `this` binding, `tableMemo` `debugCache` + `runCount`, and `copyInstancePropertiesWithoutMemos` omitting `_aggregationValuesCache`.
  - `core/internalCache.ts` (internal-only, zero public export creep): WeakMap causal row-model revisions (fixing same-tick microtask `autoReset` race & chained inline-`columns` cascade) + `untrack`-backed `getTableColumnsVersion` (tracking `columns` + `defaultColumn` with 0 `optionsStore` subscriptions).
  - `core/rows/` & `core/columns/`: Column-generation cache invalidation (`_valuesCacheVersion`) for `_valuesCache` & `_uniqueValuesCache`; `defaultColumn` added to `coreColumnsFeature`.
  - `row-sorting`: Copy-on-write `sortedRowsById` when nested `subRows` clone parents; synchronous causal `autoReset` + gated `columns`/`defaultColumn`/`enableSorting`; `TData extends RowData = any`.
  - `column-grouping`: Eliminated in-place core/filtered row mutation (fixes Bug #7 crash + `seed=3001`/`seed=6001`); `this`-bound grouped `getValue` + missing-column guard; `_groupingValuesCacheVersion` sync & undefined-cache fallback.
  - `column-filtering` & `column-faceting`: Gated `memoDeps` incl. `groupedColumnMode: 'remove'` (`getAllLeafColumns()`), `filterFromLeafRows`/`maxLeafRowFilterDepth` on `createFacetedRowModel`, `Symbol` guard in `createFacetedMinMaxValues`.
- [x] **PR-2 (`global-filtering` 2M-cell storm + progressive per-row text cache + incremental subset narrowing)**:
  - `globalFilteringFeature.ts`: Eliminated 2M-cell allocation storm (`row.getAllCellsByColumnId()` -> O(1) display-col guard + plain `accessorKey` fast read + `WeakMap<RowModel, WeakMap<Column, boolean>>` cache).
  - `filterFnKind.ts` & `filterFns.ts`: Pure non-enumerable `FILTER_FN_KIND` symbol with 3-fn mutation guard (zero public export creep, `filterFn_includesString` `238 B / 300 B`).
  - `createFilteredRowModel.ts` & `filterRowsUtils.ts`: Progressive `'\0'`-delimited per-row searchable-text cache (`WeakMap<RowModel, ...>`), incremental monotonic subset narrowing (`nextQ.includes(prevQ)` scanning only `prevMatchedIndices` — 100k keystroke #10 down to **0.103 ms**!), hoisted `addMeta` & lazy fresh `columnFiltersMeta`, fused flat single-pass path, lazy `constructRow` in `filterRowModelFromLeafs`.
  - Benchmarks (100k): `filter_global_default_auto` **1,888.2 ms → 90.0–140.2 ms (13.5–21x, heap -85%)**, `filter_global` **176.4 ms → 38.3–63.7 ms (2.8–4.6x, heap -89–92%)**, `filter_global_keystrokes` **1,217.9 ms → 303–382 ms (3.2–4.0x, heap -80–89%)**, `filter_global_typing_10char` **619.8 ms → 361.8 ms** (keys #8–#10: `0.47 / 0.23 / 0.10 ms`).
- [ ] **PR-3 (`column-pinning` P0 crash fix + O(1) pinning & visible cells speedup)**:
  - `columnPinningFeature.ts`: Fix `...initialState` spread order overwriting merged `columnPinning` default (`end: undefined` crash).
  - `orderByColumnPinning.ts`, `columnPinningFeature.utils.ts`, `columnVisibilityFeature.utils.ts`: Use `Set`-backed pinning membership (eliminating O(N*C*P) `.includes()` scans and double `allCells` walk in `row_getVisibleCells`).

## Phase 3: 100k-Row Core Pipeline Performance Acceleration
- [x] **PR-4 (`row-sorting` Schwartzian Transform + `compareAlphanumeric` single-pass fast path + 5 Surprise Audit #2 fixes)**:
  - `createSortedRowModel.ts`, `sortFnKind.ts`, `sortFns.ts`, `rowSortingFeature.utils.ts`, `core/internalCache.ts`: Pre-extracted O(N) `WeakMap<Row[], WeakMap<Column, CachedSortKeys>>` per-column key cache with exception-safe partial-cache promotion, PACKED_SMI `indices` sort, lazy secondary tie-keys, lockstep single-pass `compareAlphanumeric` (preserving exact integer chunk-count parity & 2-arg zero-`rows[i]` dispatch), dedicated `'text'` kind (`sortFn_text` `236 B / 300 B`), strict-weak-ordering `compareBasic` (`NaN`/`null`/`undefined`/`Symbol` safe), `Symbol`-safe `compareDatetime`, shared `readRowPlainOrCachedValue` (`_valuesCacheVersion === undefined` parity across PR-2 & PR-4), zero `as any` casts, and flat-root `sortedData.slice()`.
  - Benchmarks (100k, exact checksum parity): `sort_multi_alphanumeric_cold` **1,366.0 ms → 102.3 ms (13.36× faster, heap 44.1 → 9.24 MB -79.0%)**, `sort_multi_alphanumeric_warm_toggle` **1,142.4 ms → 119.5 ms (9.56× faster, heap 23.8 → 3.91 MB -83.6%)**, `sort_text_and_datetime` **889.9 ms → 93.0 ms (9.57× faster, heap 54.0 → 9.07 MB -83.2%)**.
- [ ] **PR-5 (`column-filtering` & `column-faceting` hot-loop & GC overhaul)**:
  - `createFilteredRowModel.ts`: Skip no-filter 2N `makeObjectMap()` wipe when untouched; hoist `addMeta` callback & lazily allocate `columnFiltersMeta`; hoist `globalFilterFn.resolveFilterValue`; hoist `column.accessorFn` lookups.
  - `filterRowsUtils.ts`: Eliminate premature `constructRow` on rejected rows in `filterRowModelFromLeafs`, preserve `_valuesCache` on cloned parents.
  - `createFacetedUniqueValues.ts` & `createFacetedRowModel.ts`: Avoid `[val]` wrapper churn when `getUniqueValues` is absent; prevent self-filter over-invalidation when a column's own filter changes.
- [ ] **PR-6 (`column-grouping`, `row-aggregation` & `row-pinning` scaling)**:
  - `createGroupedRowModel.ts` & `rowAggregationFeature.utils.ts` & `aggregationFns.ts`: Eliminate intermediate `Array.from(entries()).map()` allocations, hoist column accessor lookups, fix `aggregationFn_median` `NaN`/ordering & `extent.merge` nullish guard & `mean` `Symbol` guard, fix shared core-row corruption when `existingGrouping.length === 0` or ungrouping.
  - `rowPinningFeature.ts` & `.utils.ts`: Replace O(N*P) `visibleRows.find` with Map/lookup, fast-path unpinned `getCenterRows`, add `keepPinnedRows`/`expanded` to `memoDeps`, optimize `row_getPinnedIndex`.

## Phase 4: Extreme Tree, Selection, Pagination, Spanning & TypeScript Hardening
- [ ] **PR-7 (`row-selection` & `cell-selection` correctness + tree scaling)**:
  - `rowSelectionFeature.utils.ts`: Fix `selectRowsRecursively` `flatRows`/`rowsById` desync on cloned parents; fix `isSubRowSelected` unselectable-subtree trap & eliminate O(N*D) unmemoized recursion; fix `getIsAllRowsSelected` stale-id false-positive; avoid `table.getRow` lookup inside `mutateRowIsSelected`.
  - `cellSelectionFeature.utils.ts`: Fix Page 2+ merged-cell arrow navigation (`fromRowIndex` instead of page-local `rowIndex`).
- [ ] **PR-8 (`row-expanding`, `row-pagination`, `filterFns` & `column-faceting` edge hardening)**:
  - `createExpandedRowModel.ts` & `rowExpandingFeature.utils.ts`: Respect `options.getIsRowExpanded` when `expanded: {}`, hoist `expanded` in `expandRows`, fix `getExpandedDepth` for custom IDs, add cycle guard / `parentId === ""` safety in parent walks.
  - `createPaginatedRowModel.ts` & `rowPaginationFeature.utils.ts`: Clamp negative `pageIndex`, guard `pageSize <= 0` / `NaN` / `Infinity` / float `pageCount` `RangeError`, avoid 100k `Set` allocation on unpaginated fast path.
  - `filterFns.ts` & `createFacetedMinMaxValues.ts` & `sortFns.ts`: Fix `compareBasic` `NaN` strict-weak-ordering violation, `between([null, 10])`, non-iterable range / `Symbol` crashes, and `Number(null/'') === 0` in `createFacetedMinMaxValues` (verified against existing test contracts).
  - `columnResizingFeature.utils.ts` & `constructTable.ts` & `cellSpanningFeature.utils.ts`: Fix shared mutable `newColumnSizing` updater race, `try/finally` around `syncExternal`, and `Math.floor(requested)` in `spanColumns`.
- [ ] **PR-9 (TypeScript Generics, Feature Stubs & Type-Level Regression Suite)**:
  - Tighten `DeepKeys<T>` built-in exclusions (`RegExp`, `Map`, `Set`, `WeakMap`, `WeakSet`, typed arrays, functions), replace `@ts-ignore` internal slots (`_lastSelectedRowId`, `_isSelectingCells`) with proper internal types, consolidate `cellSpanning`/`cellSelection` probes into `featureStubs.ts`, and expand `expectTypeOf` regression tests in `packages/table-core/tests/lab/`.
