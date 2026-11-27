# TanStack Table (`packages/table-core` v9.3.1) Evolution Roadmap

*Updated from Round 1 Deep Audit (`reviewer-agent`) & Engineer Verification (`table-core-agent`). Every PR is focused on one cohesive topic, obeys `eslint.config.js` feature isolation (`featureStubs.ts`) & `size-limit` budgets, and requires 100% test/type/lint/build/publint/size green + `reviewer-agent` `APPROVE`.*

## Phase 1: Untouched Baseline & Lab Harness
- [x] Branch `ai-lab/table-core-perf` created from `main` (`6d48b56f`)
- [x] Full native test suite verified (`64 files, 1,336 tests passed`, `eslint`, `tsc` + declaration emit, `size-limit`)
- [x] **PR-0 (Lab Harness Commit)**: Commit deterministic 10k/100k microbenchmark suite (`benchmarks/lab/`) + differential oracle fuzzer (`packages/table-core/tests/lab/`) + locked `BASELINE.md` / `HOURLY_BRIEF.md`

## Phase 2: P0 Correctness, Cache Consistency & Catastrophic Perf Fixes
- [ ] **PR-1 (`memo` & core row cache consistency + `rowsById`/grouping guards)**:
  - `utils.ts`: Fix `memo()` (`NaN` thrashing via `Object.is`, initial `deps = undefined` so `memoDeps: () => []` runs, throw-safe `deps = newDeps` after `fn` succeeds), `callMemoOrStaticFn` nullish fallthrough, and wire `tableMemo` `debugCache` + `logTime` cache label.
  - `core/rows/`: Column-generation cache invalidation (`_valuesCacheColumns`) for `_valuesCache` & `_uniqueValuesCache` when `options.columns` changes with stable `data`.
  - `row-sorting`: Copy-on-write `sortedRowsById` when nested `subRows` clone parents; add gated `options.columns` / `enableSorting` to `memoDeps` with `autoReset`-safe `onAfterUpdate`.
  - `column-grouping`: Guard missing column in grouped row `getValue()` & `row_getGroupingValue()`, fix undefined `_groupingValuesCache` dropping `getGroupingValue`, invalidate `_groupingValuesCache` on column changes.
  - `column-filtering`: Complete gated `memoDeps` (`columns`, `filterFromLeafRows`, `maxLeafRowFilterDepth`, `globalFilterFn`, `enableGlobalFilter`, `enableFilters`, `getColumnCanGlobalFilter`) with `autoReset`-safe `onAfterUpdate`.
- [ ] **PR-2 (`global-filtering` 2M-Cell allocation storm fix)**:
  - `globalFilteringFeature.ts`: Replace `row.getAllCellsByColumnId()[column.id]?.getValue()` in default `getColumnCanGlobalFilter` with `if (!column.accessorFn) return false` + direct `rows[i]!.getValue(column.id)` loop (1000x faster, eliminates >250 MB heap spike on 100k rows, shrinks bundle).
- [ ] **PR-3 (`column-pinning` P0 crash fix + O(1) pinning & visible cells speedup)**:
  - `columnPinningFeature.ts`: Fix `...initialState` spread order overwriting merged `columnPinning` default (`end: undefined` crash).
  - `orderByColumnPinning.ts`, `columnPinningFeature.utils.ts`, `columnVisibilityFeature.utils.ts`: Use `Set`-backed pinning membership (eliminating O(N*C*P) `.includes()` scans and double `allCells` walk in `row_getVisibleCells`).

## Phase 3: 100k-Row Core Pipeline Performance Acceleration
- [ ] **PR-4 (`row-sorting` Schwartzian Transform + `compareAlphanumeric` single-pass fast path)**:
  - `createSortedRowModel.ts` + `sortFns.ts`: Pre-extract `getValue` + `resolveDataValue` once per row (`O(N)` instead of `O(N log N)`), PACKED_SMI index array sort, lazy tie-breaker keys, specialized `basic`/`text` comparator fast path, flat root `flatRows` slice, and single-pass `compareAlphanumeric` early exit (preserving exact integer return semantics & `sortFn_text <= 300 B`).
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
