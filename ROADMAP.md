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
- [x] **PR-3 (`row-pinning` PR-3a `79647678` + `column-pinning` & `column-visibility` PR-3b `7203f25a`)**:
  - PR-3a (`79647678`): Fixed partial `initialState.rowPinning`, stale `row.getPinnedIndex` memo wrapper, `getTopRows`/`getBottomRows` `memoDeps`, O(1) WeakMap `getPinnedRowMap`, ref-reusing `getCenterRows`, O(N+P) `keepPinnedRows: false`, stack-safe `row_pin` (135k-leaf). **Flipped ALL 10/10 remaining `it.fails` -> `0 expected fail`**. 100k `row_pinning_unpaginated_keep_false`: `156.6 -> 34.4 ms` (`4.55×`).
  - PR-3b (`7203f25a`): Fixed partial `initialState.columnPinning` crash, group-column mixed-leaf priority (`start` > `end`), unregistered `columnVisibilityFeature` guard, empty-side `maxDepth`, stale `defaultColumn` across 8 column memos, WeakMap `getPinnedColumnMap` + single-pass `orderByColumnPinning`. 100k `pinning_wide_50col`: `31.21 ms / 18.54 MB -> 10.14 ms / 10.04 MB` (`3.08×`, `-45.8%` heap).

## Phase 3: 100k-Row Core Pipeline Performance Acceleration
- [x] **PR-4 (`row-sorting` Schwartzian Transform + `compareAlphanumeric` single-pass fast path + PR-4b `fa40cc04` GC diet)**:
  - `createSortedRowModel.ts`, `sortFnKind.ts`, `sortFns.ts`, `rowSortingFeature.utils.ts`, `core/internalCache.ts`: Pre-extracted O(N) `WeakMap<Row[], WeakMap<Column, CachedSortKeys>>` per-column key cache with exception-safe partial-cache promotion, PACKED_SMI `indices` sort, lazy secondary tie-keys, lockstep single-pass `compareAlphanumeric` (preserving exact integer chunk-count parity & 2-arg zero-`rows[i]` dispatch), dedicated `'text'` kind (`sortFn_text` `249 B / 300 B`), strict-weak-ordering `compareBasic` (`NaN`/`null`/`undefined`/`Symbol` safe), `Symbol`-safe `compareDatetime`, shared `readRowPlainOrCachedValue`, lazy flat `flatRows`, bounded 256-cap CI `lowerCache`.
  - Benchmarks (100k, exact checksum parity): `sort_multi_alphanumeric_cold` **1,366.0 ms / 44.3 MB → 88–102 ms / 5.77 MB (13.4–15.5× faster, -87.0% heap)**; Chromium E2E `sort_name_cold_asc` **`657.9 ms (p95 2,126.8 ms) -> 135.0 ms (p95 187.6 ms)` (`4.87×` p50, `11.34×` p95)**.
- [x] **PR-5 (`column-filtering` & `column-faceting` hot-loop & GC overhaul — `75734592`)**:
  - Eliminated self-filter over-invalidation in `createFacetedRowModel` (`otherFiltersRev` + `manualFiltering` coherence + O(1) unfiltered-column facet reuse); hoisted plain-accessor reads in `createFacetedUniqueValues` (zero 100k `[val]` wrappers & `_uniqueValuesCache` pollution) & `createFacetedMinMaxValues`; lazy `flatRows`/`rowsById`, `sameRowArray` skip, monomorphic `cloneRowWithSubRows` in `filterRowsUtils`; compiled all 8 built-in column filter kinds in `createFilteredRowModel`.
  - Benchmarks (100k): `facet_unique_and_minmax` **`113.97 -> 14.10 ms` (`8.08×`, `-98.4%` heap)**, `facet_self_filter_edit` **`170.24 -> 26.57 ms` (`6.41×`, `-99.1%` heap)**, `filter_multi_column` **`442.28 -> 49.72 ms` (`8.89×`, `-93.2%` heap)**, `tree_subrows_filter_from_leafs` **`394.02 -> 133.59 ms` (`2.95–3.99×`)**; Chromium E2E `col_filter_facet_enable` **`292.2 -> 43.3 ms` (`6.75×`)**.
- [x] **PR-6 (`column-grouping` & `row-aggregation` single-pass Trie — `0e074734` + Audit P1 `fa91cfbd`/`fb5dbf0a`)**:
  - Single-pass N-level Trie grouping + lazy leaf cloning + lazy `flatRows`/`rowsById` + monomorphic `evalSubtree` + O(1) `count`/`first`/`last` + lazy hierarchical `unique` + `grouped -> sorted` aggregation consistency + all 6 Surprise Audit #3 fixes.
  - Benchmarks (100k): `group_3level_aggregate` **`707.1 -> 276.6 ms` (`2.56×`)**; Chromium E2E `group_3level_enable` **`542.2 -> 186.9 ms` (`2.90×`)**, expand/collapse `12.6–18.1 ms` (60fps).

## Phase 4: Extreme Tree, Selection, Pagination, Spanning & TypeScript Hardening
- [x] **PR-7a (`row-selection` 100k perf & correctness — `1abd5321`)**:
  - Fixed `selectRowsRecursively` cloned-parent `rows`/`flatRows`/`rowsById` desync, stale-ID & `{ '0': false }` `getIsAllRowsSelected` false positives, direct `row` in `mutateRowIsSelected`; table-scoped `subRowSelectionCache` WeakMap, hoisted `isNullProto`, eliminated V8 100k `for..in` `EnumCache` triggers, `allSelectedRowModelMap` + lazy `flatRows`/`rowsById`.
  - Benchmarks (100k): `selection_wide_50col` **`259.58 ms / 61.04 MB -> 23.64 ms / 13.54 MB` (`10.98×`, `-77.8%` heap)**; Chromium E2E `selection_select_all_100k` **`123.2 -> 23.5 ms` (`p95 23.6 ms`, `5.24×`)**, `selection_deselect_all_100k` **`79.9 -> 13.6 ms` (`746×` core)**.
- [x] **PR-7b (`cell-selection` + `cell-spanning` in `@tanstack/table-core/spreadsheet` — `+0 B` root)**:
  - `cellSelectionFeature.utils.ts`: Fixed Page 2+ merged-cell arrow navigation (`fromRowIndex = rows[rowIndex]!.getDisplayIndex()` instead of page-local `rowIndex`).
  - `cellSpanningFeature.ts` & `.utils.ts`: Guarded partial controlled `rowPinning`/`columnPinning`, added `defaultColumn` & gated `expanded`/`getIsRowExpanded` to `getCellSpanIndex.memoDeps`, and `Math.floor(requested)` in `spanColumns`.
- [ ] **PR-8a (`row-expanding` & `row-pagination` edge hardening & perf)**:
  - `createExpandedRowModel.ts` & `rowExpandingFeature.utils.ts`: Respect `options.getIsRowExpanded` when `expanded: {}`, hoist `expanded` in `expandRows`, fix `getExpandedDepth` for custom IDs, add cycle guard / `parentId === ""` safety in parent walks, lazy `rowsById`.
  - `createPaginatedRowModel.ts` & `rowPaginationFeature.utils.ts`: Clamp negative `pageIndex`, guard `pageSize <= 0` / `NaN` / `Infinity` / float `pageCount` `RangeError`, avoid 100k `Set` allocation on unpaginated fast path.
- [ ] **PR-8b (`filterFns`, `column-resizing`, `constructTable` boundary hardening)**:
  - `filterFns.ts`: Fix `between([null, 10])`, non-iterable range / `Symbol` crashes.
  - `columnResizingFeature.utils.ts` & `constructTable.ts`: Fix shared mutable `newColumnSizing` updater race and `try/finally` around `syncExternal`.
- [ ] **PR-9 (TypeScript Generics, Feature Stubs & Type-Level Regression Suite)**:
  - Tighten `DeepKeys<T>` built-in exclusions (`RegExp`, `Map`, `Set`, `WeakMap`, `WeakSet`, typed arrays, functions), replace `@ts-ignore` internal slots (`_lastSelectedRowId`, `_isSelectingCells`) with proper internal types, consolidate `cellSpanning`/`cellSelection` probes into `featureStubs.ts`, and expand `expectTypeOf` regression tests in `packages/table-core/tests/lab/`.
