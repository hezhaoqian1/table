import { hasOwn, makeObjectMap } from '../../utils'
import {
  autoResetPageIndex,
  getCanGlobalFilter,
  getGlobalFilterFn,
} from '../../core/featureStubs'
import {
  checkPlainRows,
  createRevisionedRowModelMemo,
  getPlainAccessorKey,
  getRowProtoGetValue,
  getTableColumnsVersion,
  getTableFlatRowFilters,
  isStockFlatRowModel,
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

/** Module-private narrowing state tuple: `[rows, columnsVersion, cols, globalFilterFn, query, usedBitset, matchedIndices]`. */
type GlobalNarrowingState = readonly [
  ReadonlyArray<unknown>,
  number,
  ReadonlyArray<unknown>,
  unknown,
  string,
  boolean,
  Array<number> | undefined,
]

const NUM_QUERY_RE = /^[\d.+einafty-]+$/i

function makeStrMatcher(
  cs: boolean,
  eq: boolean,
  query: string,
): RegExp | ((s: string) => boolean) {
  if (cs) return eq ? (s) => s === query : (s) => s.includes(query)
  if (eq) return (s) => s.toLowerCase() === query
  if (query.length > 256 || /[^ -~]/.test(query))
    return (s) => s.toLowerCase().includes(query)
  return new RegExp(
    query.replace(/[.*+?^${}()|[\]\\k]|i$/g, (m) =>
      m === 'k' ? '[k\u212a]' : m === 'i' ? '[i\u0130]' : '\\' + m,
    ),
    'i',
  )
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
    let narrowing: GlobalNarrowingState | undefined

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
                getPlainAccessorKey(col) ?? col.accessorFn,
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
                deps.push(col.id, getPlainAccessorKey(col) ?? col.accessorFn)
              }
            }
          }
        }
        return deps
      },
      (deps) => deps[0] as RowModel<TFeatures, TData>,
      (deps) => deps.slice(1, 7),
      (): RowModel<TFeatures, TData> => {
        const prevNarrowing = narrowing
        narrowing = undefined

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
            const flatRows = (
              isStockFlat ? rowModel.rows : rowModel.flatRows
            ) as Array<
              Row<TFeatures, TData> &
                Partial<Row_ColumnFiltering<TFeatures, TData>>
            >
            for (let i = 0; i < flatRows.length; i++) {
              const row = flatRows[i]!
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

        const flatRows = (
          isStockFlat ? rowModel.rows : rowModel.flatRows
        ) as Array<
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

        if (columnFilters) {
          for (const cf of columnFilters) {
            const column = table.getColumn(cf.id)
            const filterFn = column && column_getFilterFn(column)

            // A dev warning has already fired in column_getFilterFn; ignore the
            // filter instead of crashing when its filter fn is not registered.
            if (!filterFn) continue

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
                const matcher = makeStrMatcher(
                  kind === 2 || kind === 7,
                  kind > 2,
                  resolvedValue,
                )
                const re = matcher instanceof RegExp ? matcher : undefined
                fastMatcher = (row, orig) => {
                  const raw = read(row, orig)
                  if (raw == null) return false
                  const str = typeof raw === 'string' ? raw : String(raw)
                  return re
                    ? re.test(str)
                    : (matcher as (s: string) => boolean)(str)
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

        let activeGlobalFilterFn: FilterFn<TFeatures, TData> | undefined
        let resolvedGlobalValue: unknown
        let fastGlobalQuery = ''
        let globalCols: Array<{ id: string }> | undefined
        let allGlobalPlain = false
        let fastGlobalMatch:
          | ((
              row: Row<TFeatures, TData>,
              orig: Record<string, unknown> | null | undefined,
            ) => boolean)
          | undefined

        // A global filter value only exists when globalFilteringFeature is
        // registered, so its global filter fn is resolved only when one is set
        if (hasGlobalFilter) {
          const globalFilterFn = getGlobalFilterFn(table)
          const globallyFilterableColumns =
            globalFilterFn &&
            table.getAllLeafColumns().filter(getCanGlobalFilter)
          if (globallyFilterableColumns?.length) {
            activeGlobalFilterFn = globalFilterFn!
            globalCols = globallyFilterableColumns
            activeFilterKeys.push('__global__')

            resolvedGlobalValue =
              globalFilterFn!.resolveFilterValue?.(globalFilter) ?? globalFilter
            const globalKind = getTrustedFilterKind(globalFilterFn!)

            if (
              (globalKind === 1 || globalKind === 2) &&
              typeof resolvedGlobalValue === 'string' &&
              resolvedGlobalValue.length > 0
            ) {
              fastGlobalQuery = resolvedGlobalValue
              allGlobalPlain = true
              const globalPlainKeys = globallyFilterableColumns.map((col) => {
                const pk = getPlainAccessorKey(col)
                if (pk !== undefined) plainIds.push(col.id)
                else allGlobalPlain = false
                return pk
              })
              const n = globallyFilterableColumns.length
              const useDict = flatRows.length >= 256
              const dicts = useDict
                ? new Array<Record<string, boolean> | null | undefined>(n)
                : undefined
              const sizes = useDict ? new Uint32Array(n) : undefined
              const hits = useDict ? new Uint32Array(n) : undefined
              const [k0, k1, k2, k3] = globalPlainKeys
              const canMatchNum = NUM_QUERY_RE.test(fastGlobalQuery)
              const matcher = makeStrMatcher(
                globalKind === 2,
                false,
                fastGlobalQuery,
              )
              const re = matcher instanceof RegExp ? matcher : undefined
              const qLen = re ? fastGlobalQuery.length : 0
              // Keep fast hit path tiny so V8 TurboFan inlines all 4 unrolled column slots
              const chk = (raw: unknown, c: number): boolean => {
                if (raw == null || (typeof raw === 'number' && !canMatchNum))
                  return false
                const norm = typeof raw === 'string' ? raw : String(raw)
                if (norm.length < qLen) return false
                const d = dicts?.[c]
                if (dicts && d !== null) {
                  const hit = d?.[norm]
                  if (hit !== undefined) {
                    hits![c]!++
                    return hit
                  }
                }
                const hit = re
                  ? re.test(norm)
                  : (matcher as (s: string) => boolean)(norm)
                if (dicts && d !== null) {
                  const m = d || (dicts[c] = makeObjectMap())
                  const s = sizes![c]!
                  const h = hits![c]!
                  if (
                    s < 2048 &&
                    (s !== 64 || h > 0) &&
                    (s !== 256 || h >= 16)
                  ) {
                    m[norm] = hit
                    sizes![c] = s + 1
                  } else dicts[c] = null
                }
                return hit
              }
              fastGlobalMatch = (row, orig) => {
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
            }
          }
        }

        const isFlat = flatRows.length === rowModel.rows.length
        const isGlobalOnly = !columnFilters?.length
        const rootRows = rowModel.rows
        const activeCount = activeFilterKeys.length
        const canUseLazyBitset =
          isStockFlat &&
          activeCount > 0 &&
          activeCount <= 32 &&
          !hasOwnFilters &&
          !hasCustomColFilter &&
          (!activeGlobalFilterFn || !!fastGlobalMatch) &&
          hasOwn(Object.getPrototypeOf(rootRows[0]!), 'columnFilters') &&
          !hasOwn(rootRows[0]!, 'columnFilters')

        const isNarrowing = !!(
          isFlat &&
          isGlobalOnly &&
          fastGlobalMatch &&
          prevNarrowing &&
          prevNarrowing[0] === rootRows &&
          prevNarrowing[1] === columnsVersion &&
          prevNarrowing[3] === activeGlobalFilterFn &&
          prevNarrowing[5] === canUseLazyBitset &&
          fastGlobalQuery.includes(prevNarrowing[4]) &&
          sameArray(prevNarrowing[2], globalCols!) &&
          (flags & 3) === 1
        )

        const canReuseColumnFiltersMeta = !(flags & 2)

        // Conservatively mark dirty & invalidate previous lazy bitset before mutating
        // rows so an exception inside a custom filterFn leaves zero stale keys.
        setTableFlatRowFilters(table)
        rowModelFilterFlags.set(rowModel, 7)

        let canFuseFlat =
          isFlat &&
          activeCount > 0 &&
          resolvedColumnFilters.every(
            (f, idx) =>
              f[0] !== '__global__' &&
              resolvedColumnFilters.findIndex((g) => g[0] === f[0]) === idx,
          )

        const trackNarrowing = !!(
          canFuseFlat &&
          isGlobalOnly &&
          fastGlobalMatch
        )
        const prevMatched = isNarrowing ? prevNarrowing[6] : undefined
        let fusedRows: Array<Row<TFeatures, TData>> | undefined = prevMatched
          ? []
          : undefined
        let matchedIndices: Array<number> | undefined = prevMatched
          ? []
          : undefined

        const useBitset = canFuseFlat && canUseLazyBitset
        const filterBits = useBitset
          ? new Uint32Array(flatRows.length)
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

        const colFilterCount = resolvedColumnFilters.length
        const canHoistOrig =
          protoGetValue !== undefined &&
          !hasCustomColFilter &&
          plainIds.length > 0
        const loopCount = prevMatched ? prevMatched.length : flatRows.length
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

          const orig =
            allRowsPlain ||
            (canHoistOrig &&
              row.getValue === protoGetValue &&
              !hasOwn(row, '_valuesCache'))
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

          if (activeGlobalFilterFn) {
            let matched = false
            if (fastGlobalMatch) {
              matched = fastGlobalMatch(row, orig)
            } else {
              activeRow = row
              for (let j = 0; j < globalCols!.length; j++) {
                const id = globalCols![j]!.id
                activeFilterId = id
                if (
                  activeGlobalFilterFn(row, id, resolvedGlobalValue, addMeta)
                ) {
                  matched = true
                  break
                }
              }
            }
            if (rowColumnFilters) rowColumnFilters.__global__ = matched
            if (!matched) rowPasses = false
            else if (!rowColumnFilters) rowBits |= 1 << colFilterCount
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
          if (trackNarrowing) {
            narrowing = [
              rootRows,
              columnsVersion,
              globalCols!.slice(),
              activeGlobalFilterFn,
              fastGlobalQuery,
              !!filterBits,
              matchedIndices,
            ]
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
