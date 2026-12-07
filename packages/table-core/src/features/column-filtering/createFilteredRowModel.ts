import { hasOwn, makeObjectMap } from '../../utils'
import {
  autoResetPageIndex,
  getCanGlobalFilter,
  getGlobalFilterFn,
} from '../../core/featureStubs'
import {
  checkPlainRows,
  createRevisionedRowModelMemo,
  getColAccessorKey,
  getModelFlatRows,
  getPlainAccessorKey,
  getRowProtoGetValue,
  getTableColumnsVersion,
  getTableFlatRowFilters,
  isStockFlatRowModel,
  isStockFn,
  readRowPlainOrCachedValue,
  setTableFlatRowFilters,
} from '../../core/internalCache'
import { FILTER_FN_KIND } from './filterFnKind'
import {
  buildFilteredRowModel,
  filterRowsByFlags,
  sameArray,
} from './filterRowsUtils'
import { column_getFilterFn } from './columnFilteringFeature.utils'
import type { BuiltInFilterFnKind, BuiltInFilterMeta } from './filterFnKind'
import type { Column_Internal } from '../../types/Column'
import type { RowData } from '../../types/type-utils'
import type { TableFeatures } from '../../types/TableFeatures'
import type { RowModel } from '../../core/row-models/coreRowModelsFeature.types'
import type { Table, Table_Internal } from '../../types/Table'
import type { Row } from '../../types/Row'
import type {
  CreatedFilterFn,
  FilterFn,
  Row_ColumnFiltering,
} from './columnFilteringFeature.types'

/**
 * Module-private compiled column filter tuple: `[id, filterFn, resolvedValue, fastMatcher]`.
 */
type CompiledColumnFilter<
  TFeatures extends TableFeatures,
  TData extends RowData,
> = readonly [
  string,
  FilterFn<TFeatures, TData>,
  unknown,
  (
    | ((
        row: Row<TFeatures, TData>,
        orig: Record<string, unknown> | null | undefined,
      ) => boolean)
    | undefined
  ),
]

/** Module-private cached prefix match entry: `[query, matchedIndices]`. */
type NarrowEntry = readonly [string, Array<number> | undefined]

/** Module-private narrowing cache tuple: `[contextKey, entries]`. */
type NarrowCache = readonly [ReadonlyArray<unknown>, Array<NarrowEntry>]

const NUM_QUERY_RE = /^[\d.+e-]+$/i

function makeDictStrChecker(
  cs: boolean,
  eq: boolean,
  query: string,
  colCount: number,
  useDict: boolean,
): (raw: unknown, c: number) => boolean {
  const skipNum = (eq || query.length > 0) && !NUM_QUERY_RE.test(query)
  if (cs && eq) {
    return (raw: unknown): boolean =>
      raw != null &&
      !(skipNum && typeof raw === 'number' && raw - raw === 0) &&
      (typeof raw === 'string' ? raw : String(raw)) === query
  }
  const dicts = useDict
    ? new Array<Record<string, boolean> | null | undefined>(colCount)
    : undefined
  const sizes = useDict ? new Uint32Array(colCount) : undefined
  const hits = useDict ? new Uint32Array(colCount) : undefined
  let re: RegExp | undefined
  let fn: ((s: string) => boolean) | undefined
  if (cs) fn = (s) => s.includes(query)
  else if (eq) fn = (s) => s.toLowerCase() === query
  else if (query.length > 256 || /[^ -~]/.test(query))
    fn = (s) => s.toLowerCase().includes(query)
  else
    re = new RegExp(
      query.replace(/[.*+?^${}()|[\]\\k]|i$/g, (m) =>
        m === 'k' ? '[k\u212a]' : m === 'i' ? '[i\u0130]' : '\\' + m,
      ),
      'i',
    )
  const qLen = re ? query.length : 0

  // Keep fast hit path tiny so V8 TurboFan inlines all 4 unrolled column slots
  return (raw: unknown, c: number): boolean => {
    if (
      raw == null ||
      (skipNum && typeof raw === 'number' && raw - raw === 0)
    ) {
      return false
    }
    const norm = typeof raw === 'string' ? raw : String(raw)
    if (norm.length < qLen) return false
    const d = dicts?.[c]
    if (d) {
      const hit = d[norm]
      if (hit !== undefined) {
        hits![c]!++
        return hit
      }
    }
    const hit = re ? re.test(norm) : fn!(norm)
    if (dicts && d !== null) {
      const m = d || (dicts[c] = makeObjectMap())
      const s = sizes![c]!
      const h = hits![c]!
      if (s < 2048 && (s !== 64 || h > 0) && (s !== 256 || h >= 16)) {
        m[norm] = hit
        sizes![c] = s + 1
      } else dicts[c] = null
    }
    return hit
  }
}

function getTrustedFilterKind<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(fn: FilterFn<TFeatures, TData>): 0 | BuiltInFilterFnKind {
  const meta = (
    fn as FilterFn<TFeatures, TData> & { [FILTER_FN_KIND]?: BuiltInFilterMeta }
  )[FILTER_FN_KIND]
  const created = fn as Partial<CreatedFilterFn<TFeatures, TData>>
  return meta &&
    created.filter === meta.filter &&
    created.resolveDataValue === meta.resolveDataValue &&
    created.resolveFilterValue === meta.resolveFilterValue
    ? meta.kind
    : 0
}

// Bit 1: hadFilters, Bit 2: hadMeta, Bit 4: hadOwnFilters
const rowModelFilterFlags = /* @__PURE__ */ new WeakMap<object, number>()

/**
 * Creates a memoized filtered row model factory.
 *
 * The factory reads the relevant table state atoms and options, then returns a row model function used by the table row-model pipeline.
 *
 * Register the filter functions you use with the `filterFns` slot on the
 * `features` option:
 * `tableFeatures({ columnFilteringFeature, filteredRowModel: createFilteredRowModel(), filterFns: { includesString: filterFn_includesString } })`.
 * Importing individual `filterFn_*` functions keeps unused built-ins out of
 * your bundle; filter functions passed directly to the `filterFn` column
 * option need no registration at all.
 */
export function createFilteredRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData = any,
>(): (table: Table<TFeatures, TData>) => () => RowModel<TFeatures, TData> {
  return (_table) => {
    const table = _table as unknown as Table_Internal<TFeatures, TData>
    let narrowCache: NarrowCache | undefined

    return createRevisionedRowModelMemo(
      table,
      'columnFilteringFeature',
      'table.getFilteredRowModel',
      () => {
        const pre = table.getPreFilteredRowModel()
        const columnFilters = table.atoms.columnFilters?.get()
        const globalFilter = table.atoms.globalFilter?.get()
        const hasGlobalFilter = globalFilter != null && globalFilter !== ''
        if (!columnFilters?.length && !hasGlobalFilter) {
          return [pre, columnFilters, globalFilter]
        }
        const o = table.options
        const deps: Array<unknown> = [
          pre,
          columnFilters,
          globalFilter,
          o.filterFromLeafRows,
          o.maxLeafRowFilterDepth,
          hasGlobalFilter ? o.enableGlobalFilter : undefined,
          hasGlobalFilter ? o.enableFilters : undefined,
        ]
        if (columnFilters) {
          for (const f of columnFilters) {
            const col = table.getColumn(f.id)
            if (col) {
              deps.push(
                col.id,
                getColAccessorKey(col),
                (col.columnDef as { filterFn?: unknown }).filterFn,
              )
            }
          }
        }
        if (hasGlobalFilter) {
          const gFn = getGlobalFilterFn(table)
          deps.push(-1, gFn)
          if (gFn) {
            for (const col of table.getAllLeafColumns()) {
              if (getCanGlobalFilter(col)) {
                deps.push(col.id, getColAccessorKey(col))
              }
            }
          }
        }
        return deps
      },
      (deps) => deps[0] as RowModel<TFeatures, TData>,
      (deps) => deps.slice(1, 7),
      (): RowModel<TFeatures, TData> => {
        const prevCache = narrowCache
        narrowCache = undefined

        const rowModel = table.getPreFilteredRowModel()
        const columnFilters = table.atoms.columnFilters?.get()
        const globalFilter = table.atoms.globalFilter?.get()
        const hasGlobalFilter = globalFilter != null && globalFilter !== ''

        const flags = rowModelFilterFlags.get(rowModel) ?? 0
        const hasOwnFilters = !!getTableFlatRowFilters(table)?.o
        const isStockFlat = isStockFlatRowModel(rowModel)

        if (
          !rowModel.rows.length ||
          (!columnFilters?.length && !hasGlobalFilter)
        ) {
          setTableFlatRowFilters(table)
          const resetFilters = !!(flags & 4 || (flags & 1 && hasOwnFilters))
          const resetMeta = !!(flags & 2)
          if (resetFilters || resetMeta) {
            for (const row of getModelFlatRows(rowModel) as ReadonlyArray<
              Row<TFeatures, TData> &
                Partial<Row_ColumnFiltering<TFeatures, TData>>
            >) {
              if (resetFilters && hasOwn(row, 'columnFilters')) {
                row.columnFilters = makeObjectMap()
              }
              if (resetMeta && hasOwn(row, 'columnFiltersMeta')) {
                row.columnFiltersMeta = makeObjectMap()
              }
            }
            rowModelFilterFlags.set(rowModel, 0)
          }
          return rowModel
        }

        const flatRows = getModelFlatRows(rowModel) as Array<
          Row<TFeatures, TData> & Partial<Row_ColumnFiltering<TFeatures, TData>>
        >

        const columnsVersion = getTableColumnsVersion(table)
        const protoGetValue: unknown = getRowProtoGetValue(table)

        const resolvedColumnFilters: Array<
          CompiledColumnFilter<TFeatures, TData>
        > = []
        const activeFilterKeys: Array<string> = []
        const plainIds: Array<string> = []
        let hasCustomColFilter = false
        let hasCustomGlobal = false
        let canFuseCols = true
        let narrowSpec:
          | readonly [
              string,
              ReadonlyArray<Column_Internal<TFeatures, TData>>,
              unknown,
              string,
            ]
          | undefined
        const deferredInits: Array<(useDict: boolean) => void> = []

        if (columnFilters) {
          for (const cf of columnFilters) {
            const column = table.getColumn(cf.id)
            const filterFn = column && column_getFilterFn(column)

            // A dev warning has already fired in column_getFilterFn; ignore the
            // filter instead of crashing when its filter fn is not registered.
            if (!filterFn) continue
            if (cf.id === '__global__' || activeFilterKeys.includes(cf.id)) {
              canFuseCols = false
            }

            const resolvedValue: unknown =
              filterFn.resolveFilterValue?.(cf.value) ?? cf.value
            const plainKey = getPlainAccessorKey(column)
            if (plainKey !== undefined) plainIds.push(cf.id)
            const kind = getTrustedFilterKind(filterFn)
            let fastMatcher:
              | ((
                  row: Row<TFeatures, TData>,
                  orig: Record<string, unknown> | null | undefined,
                ) => boolean)
              | undefined
            if (kind) {
              const read = (
                row: Row<TFeatures, TData>,
                orig: Record<string, unknown> | null | undefined,
              ) =>
                plainKey !== undefined && orig != null
                  ? orig[plainKey]
                  : readRowPlainOrCachedValue(
                      row,
                      cf.id,
                      plainKey,
                      columnsVersion,
                      protoGetValue,
                    )
              if (kind === 3) {
                if (Array.isArray(resolvedValue)) {
                  const [lo, hi] = resolvedValue as [number, number]
                  fastMatcher = (row, orig) => {
                    const raw = read(row, orig)
                    return typeof raw === 'number' && raw >= lo && raw <= hi
                  }
                }
              } else if (kind === 5) {
                fastMatcher = (row, orig) => read(row, orig) === resolvedValue
              } else if (kind === 4 || kind === 8) {
                if (Array.isArray(resolvedValue)) {
                  // arrHas uses strict `===` (NaN never matches); arrIncludesSome uses SameValueZero.
                  const vs = new Set<unknown>(resolvedValue)
                  if (kind === 4) vs.delete(NaN)
                  fastMatcher = (row, orig) => {
                    const raw = read(row, orig)
                    if (kind === 4) return vs.has(raw)
                    if (!Array.isArray(raw)) return false
                    for (const v of raw) if (vs.has(v)) return true
                    return false
                  }
                }
              } else if (typeof resolvedValue === 'string') {
                let chk!: (raw: unknown, c: number) => boolean
                deferredInits.push((useDict) => {
                  chk = makeDictStrChecker(
                    kind === 2 || kind === 7,
                    kind > 2,
                    resolvedValue,
                    1,
                    useDict,
                  )
                })
                fastMatcher = (row, orig) => chk(read(row, orig), 0)
                if ((kind === 1 || kind === 2) && resolvedValue.length > 0) {
                  narrowSpec = [cf.id, [column], filterFn, resolvedValue]
                }
              }
            }
            if (!fastMatcher) hasCustomColFilter = true

            resolvedColumnFilters.push([
              cf.id,
              filterFn,
              resolvedValue,
              fastMatcher,
            ])
            activeFilterKeys.push(cf.id)
          }
        }

        // A global filter value only exists when globalFilteringFeature is
        // registered, so its global filter fn is resolved only when one is set
        if (hasGlobalFilter) {
          const globalFilterFn = getGlobalFilterFn(table)
          const globallyFilterableColumns =
            globalFilterFn &&
            table.getAllLeafColumns().filter(getCanGlobalFilter)
          if (globallyFilterableColumns?.length) {
            const resolvedGlobalValue =
              globalFilterFn!.resolveFilterValue?.(globalFilter) ?? globalFilter
            const globalKind = getTrustedFilterKind(globalFilterFn!)
            let globalMatcher:
              | ((
                  row: Row<TFeatures, TData>,
                  orig: Record<string, unknown> | null | undefined,
                ) => boolean)
              | undefined

            if (
              (globalKind === 1 || globalKind === 2) &&
              typeof resolvedGlobalValue === 'string' &&
              resolvedGlobalValue.length > 0
            ) {
              narrowSpec = [
                '__global__',
                globallyFilterableColumns,
                globalFilterFn,
                resolvedGlobalValue,
              ]
              let allGlobalPlain = true
              const globalPlainKeys = globallyFilterableColumns.map((col) => {
                const pk = getPlainAccessorKey(col)
                if (pk !== undefined) plainIds.push(col.id)
                else allGlobalPlain = false
                return pk
              })
              const n = globallyFilterableColumns.length
              const [k0, k1, k2, k3] = globalPlainKeys
              let chk!: (raw: unknown, c: number) => boolean
              deferredInits.push((useDict) => {
                chk = makeDictStrChecker(
                  globalKind === 2,
                  false,
                  resolvedGlobalValue,
                  n,
                  useDict,
                )
              })
              globalMatcher = (row, orig) => {
                if (allGlobalPlain && orig != null) {
                  // Unrolled distinct-PC keyed loads keep V8 ICs monomorphic per column (CSP-safe)
                  if (
                    chk(orig[k0!], 0) ||
                    (1 < n && chk(orig[k1!], 1)) ||
                    (2 < n && chk(orig[k2!], 2)) ||
                    (3 < n && chk(orig[k3!], 3))
                  ) {
                    return true
                  }
                  for (let c = 4; c < n; c++) {
                    if (chk(orig[globalPlainKeys[c]!], c)) return true
                  }
                  return false
                }
                for (let c = 0; c < n; c++) {
                  if (
                    chk(
                      readRowPlainOrCachedValue(
                        row,
                        globallyFilterableColumns[c]!.id,
                        globalPlainKeys[c],
                        columnsVersion,
                        protoGetValue,
                      ),
                      c,
                    )
                  ) {
                    return true
                  }
                }
                return false
              }
            } else {
              hasCustomGlobal = true
              globalMatcher = (row) => {
                activeRow = row
                for (let j = 0; j < globallyFilterableColumns.length; j++) {
                  activeFilterId = globallyFilterableColumns[j]!.id
                  if (
                    globalFilterFn!(
                      row,
                      activeFilterId,
                      resolvedGlobalValue,
                      addMeta,
                    )
                  ) {
                    return true
                  }
                }
                return false
              }
            }
            resolvedColumnFilters.push([
              '__global__',
              globalFilterFn!,
              resolvedGlobalValue,
              globalMatcher,
            ])
            activeFilterKeys.push('__global__')
          }
        }

        const isFlat = flatRows.length === rowModel.rows.length
        const rootRows = rowModel.rows
        const activeCount = activeFilterKeys.length
        if (activeCount !== 1 || !canFuseCols) narrowSpec = undefined
        const canUseLazyBitset =
          isStockFlat &&
          activeCount > 0 &&
          activeCount <= 32 &&
          !hasOwnFilters &&
          !hasCustomColFilter &&
          !hasCustomGlobal &&
          hasOwn(Object.getPrototypeOf(rootRows[0]!), 'columnFilters') &&
          !hasOwn(rootRows[0]!, 'columnFilters')

        // Prefix narrowing & backspace cache is sound only when exactly one
        // monotonic substring filter (global or single column) is active.
        const narrowKey =
          isFlat &&
          narrowSpec &&
          protoGetValue !== undefined &&
          isStockFn(table.getColumn)
            ? [
                rootRows,
                columnsVersion,
                protoGetValue,
                narrowSpec[0],
                narrowSpec[2],
                canUseLazyBitset,
                ...narrowSpec[1],
                ...narrowSpec[1].map(getColAccessorKey),
              ]
            : undefined
        const sameNarrowCtx = !!(
          narrowKey &&
          prevCache &&
          (flags & 3) === 1 &&
          sameArray(prevCache[0], narrowKey)
        )

        let bestPrev: NarrowEntry | undefined
        let bestLen = flatRows.length + 1
        if (sameNarrowCtx) {
          const narrowQuery = narrowSpec![3]
          for (const entry of prevCache[1]) {
            const q = entry[0]
            if (canUseLazyBitset && q === narrowQuery) {
              bestPrev = entry
              break
            }
            const len = entry[1]?.length ?? flatRows.length
            if (narrowQuery.includes(q) && len < bestLen) {
              bestPrev = entry
              bestLen = len
            }
          }
        }
        const isNarrowing = !!bestPrev

        const canReuseColumnFiltersMeta = !(flags & 2)

        // Conservatively mark dirty & invalidate previous lazy bitset before mutating
        // rows so an exception inside a custom filterFn leaves zero stale keys.
        setTableFlatRowFilters(table)
        rowModelFilterFlags.set(rowModel, 7)

        let canFuseFlat = isFlat && activeCount > 0 && canFuseCols

        const trackNarrowing = !!(canFuseFlat && narrowKey)
        const useBitset = canFuseFlat && canUseLazyBitset
        const filterBits = useBitset
          ? new Uint32Array(flatRows.length)
          : undefined
        const isExactHit = !!(
          useBitset &&
          bestPrev &&
          bestPrev[0] === narrowSpec![3]
        )

        const prevMatched = bestPrev?.[1]
        let fusedRows: Array<Row<TFeatures, TData>> | undefined = prevMatched
          ? []
          : undefined
        let matchedIndices: Array<number> | undefined = prevMatched
          ? []
          : undefined

        let activeRow:
          | (Row<TFeatures, TData> &
              Partial<Row_ColumnFiltering<TFeatures, TData>>)
          | undefined
        let activeFilterId = ''
        let activeRowHasFreshMeta = false
        let metaBit = 0
        const addMeta = (filterMeta: unknown) => {
          metaBit = 2
          const target = activeRow as unknown as {
            columnFiltersMeta?: Record<string, unknown>
          }
          if (!activeRowHasFreshMeta || !hasOwn(target, 'columnFiltersMeta')) {
            target.columnFiltersMeta = makeObjectMap()
            activeRowHasFreshMeta = true
          }
          target.columnFiltersMeta![activeFilterId] = filterMeta
        }

        let allStockGetValue = true
        if (isExactHit) {
          if (!prevMatched) {
            filterBits!.fill(1)
          } else {
            fusedRows = new Array<Row<TFeatures, TData>>(prevMatched.length)
            for (let k = 0; k < prevMatched.length; k++) {
              const idx = prevMatched[k]!
              filterBits![idx] = 1
              fusedRows[k] = rootRows[idx]!
            }
          }
        } else {
          const colFilterCount = resolvedColumnFilters.length
          const canHoistOrig =
            protoGetValue !== undefined &&
            !hasCustomColFilter &&
            plainIds.length > 0
          const loopCount = prevMatched ? prevMatched.length : flatRows.length
          const useDict = loopCount >= 256
          for (const init of deferredInits) init(useDict)
          const allRowsPlain =
            canHoistOrig &&
            !prevMatched &&
            checkPlainRows(
              flatRows,
              columnsVersion,
              protoGetValue,
              plainIds,
              canFuseFlat,
            ) === 1

          // Flag the pre-filtered row model with each filter state
          for (let k = 0; k < loopCount; k++) {
            const i = prevMatched ? prevMatched[k]! : k
            const row = flatRows[i]!
            const rowColumnFilters = useBitset
              ? undefined
              : isNarrowing && hasOwn(row, 'columnFilters')
                ? row.columnFilters!
                : (row.columnFilters = makeObjectMap())
            if (!canReuseColumnFiltersMeta && hasOwn(row, 'columnFiltersMeta')) {
              row.columnFiltersMeta = makeObjectMap()
              activeRowHasFreshMeta = true
            } else {
              activeRowHasFreshMeta = canReuseColumnFiltersMeta
            }

            const stockGetValue = allRowsPlain || row.getValue === protoGetValue
            if (!stockGetValue) allStockGetValue = false
            const orig =
              allRowsPlain ||
              (canHoistOrig && stockGetValue && !hasOwn(row, '_valuesCache'))
                ? (row.original as Record<string, unknown> | null | undefined)
                : undefined
            let rowPasses = true
            let rowBits = 0

            for (let j = 0; j < colFilterCount; j++) {
              const currentColumnFilter = resolvedColumnFilters[j]!
              const id = currentColumnFilter[0]

              // Tag the row with the column filter state
              let passed: boolean
              if (currentColumnFilter[3]) {
                passed = currentColumnFilter[3](row, orig)
              } else {
                activeRow = row
                activeFilterId = id
                passed = currentColumnFilter[1](
                  row,
                  id,
                  currentColumnFilter[2],
                  addMeta,
                )
              }
              if (rowColumnFilters) rowColumnFilters[id] = passed
              if (passed === false) rowPasses = false
              else if (!rowColumnFilters) rowBits |= 1 << j
            }

            if (filterBits && rowBits) {
              filterBits[i] = rowBits
            }

            if (canFuseFlat) {
              if (
                row !== rootRows[i] ||
                (!allRowsPlain && row.subRows.length > 0)
              ) {
                canFuseFlat = false
              } else if (rowPasses) {
                if (fusedRows) {
                  fusedRows.push(row)
                  matchedIndices?.push(i)
                }
              } else if (!fusedRows) {
                fusedRows = rootRows.slice(0, i)
                if (trackNarrowing) {
                  matchedIndices = []
                  for (let m = 0; m < i; m++) matchedIndices.push(m)
                }
              }
            }
          }
        }

        activeRow = undefined
        rowModelFilterFlags.set(
          rowModel,
          (activeCount > 0 ? (filterBits ? 1 : 5) : 0) | metaBit,
        )
        if (filterBits) {
          setTableFlatRowFilters(
            table,
            rootRows,
            activeFilterKeys,
            filterBits,
            !canFuseFlat,
          )
        }

        if (canFuseFlat) {
          if (trackNarrowing && allStockGetValue) {
            const nextEntries: Array<NarrowEntry> =
              sameNarrowCtx && filterBits ? prevCache[1] : []
            if (!isExactHit) {
              nextEntries.push([narrowSpec![3], matchedIndices])
              if (nextEntries.length > 8) {
                nextEntries.splice(nextEntries[0]![1]?.length === 0 ? 0 : 1, 1)
              }
            }
            narrowCache = [narrowKey, nextEntries]
          }
          return buildFilteredRowModel(
            fusedRows ?? rootRows.slice(),
            true,
            fusedRows ? undefined : rowModel,
          )
        }

        // Filter final rows using all of the active filters
        return filterRowsByFlags(table, rowModel.rows, activeFilterKeys)
      },
      () => autoResetPageIndex(table),
    )
  }
}
