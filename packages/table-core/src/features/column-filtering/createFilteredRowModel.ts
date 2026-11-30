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

/** Module-private narrowing state tuple: `[rows, columnsVersion, cols, globalFilterFn, query, usedBitset, allMatched, matchedIndices, startCols]`. */
type GlobalNarrowingState = readonly [
  ReadonlyArray<unknown>,
  number,
  ReadonlyArray<unknown>,
  unknown,
  string,
  boolean,
  boolean | undefined,
  Array<number> | undefined,
  Uint8Array | undefined,
]

type GlobalNarrowingRef = [GlobalNarrowingState | undefined]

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

function recordStrMatch(
  dicts: Array<Record<string, boolean> | null | undefined>,
  sizes: Uint32Array,
  c: number,
  str: string,
  hit: boolean,
  cap: number,
  hits?: Uint32Array,
): boolean {
  const d = dicts[c] || (dicts[c] = makeObjectMap())
  const s = sizes[c]!
  const h = hits ? hits[c]! : 1
  if (s < cap && (s !== 64 || h > 0) && (s !== 256 || h >= 16)) {
    d[str] = hit
    sizes[c] = s + 1
  } else dicts[c] = null
  return hit
}

function makeFastColMatcher<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  id: string,
  kind: 0 | BuiltInFilterFnKind,
  rv: unknown,
  pk: string | undefined,
  columnsVersion: number,
  protoGetValue: unknown,
  useDict: boolean,
):
  | ((
      row: Row<TFeatures, TData>,
      orig: Record<string, unknown> | null | undefined,
    ) => boolean)
  | undefined {
  if (!kind) return undefined
  const readSlow = (row: Row<TFeatures, TData>) =>
    readRowPlainOrCachedValue(row, id, pk, columnsVersion, protoGetValue)

  if (kind === 3) {
    if (!Array.isArray(rv)) return undefined
    const [lo, hi] = rv as [number, number]
    return (row, orig) => {
      const raw = pk !== undefined && orig != null ? orig[pk] : readSlow(row)
      return typeof raw === 'number' && raw >= lo && raw <= hi
    }
  }

  if (kind === 1 || kind === 2 || kind === 6 || kind === 7) {
    if (typeof rv !== 'string') return undefined
    const cs = kind === 2 || kind === 7
    const matcher = makeStrMatcher(cs, kind === 6 || kind === 7, rv)
    const test =
      matcher instanceof RegExp ? (s: string) => matcher.test(s) : matcher
    const dicts: Array<Record<string, boolean> | null | undefined> = [
      cs || !useDict ? null : undefined,
    ]
    const sizes = new Uint32Array(1)
    return (row, orig) => {
      const raw = pk !== undefined && orig != null ? orig[pk] : readSlow(row)
      if (raw == null) return false
      const str = typeof raw === 'string' ? raw : String(raw)
      const d = dicts[0]
      if (d === null) return test(str)
      const hit = d?.[str]
      return hit !== undefined
        ? hit
        : recordStrMatch(dicts, sizes, 0, str, test(str), 256)
    }
  }

  if (kind === 5) {
    return (row, orig) =>
      (pk !== undefined && orig != null ? orig[pk] : readSlow(row)) === rv
  }

  if (!Array.isArray(rv)) return undefined
  // arrHas uses strict `===` (NaN never matches); arrIncludesSome uses SameValueZero.
  const vs = rv.length >= 4 ? new Set<unknown>(rv) : undefined
  if (vs && kind === 4) vs.delete(NaN)

  return (row, orig) => {
    const raw = pk !== undefined && orig != null ? orig[pk] : readSlow(row)
    if (kind === 4) {
      if (vs) return vs.has(raw)
      for (let k = 0; k < rv.length; k++) if (raw === rv[k]) return true
      return false
    }
    // kind === 8: arrIncludesSome
    if (!Array.isArray(raw)) return false
    if (vs) {
      for (let k = 0; k < raw.length; k++) if (vs.has(raw[k])) return true
      return false
    }
    for (let k = 0; k < rv.length; k++) if (raw.includes(rv[k])) return true
    return false
  }
}

function makeFastGlobalMatcher<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  caseSensitive: boolean,
  canMatchNum: boolean,
  cols: ReadonlyArray<{ id: string; accessorFn?: unknown; columnDef?: unknown }>,
  globalPlainKeys: ReadonlyArray<string | undefined>,
  allPlain: boolean,
  query: string,
  columnsVersion: number,
  protoGetValue: unknown,
  useDict: boolean,
): (
  row: Row<TFeatures, TData>,
  orig: Record<string, unknown> | null | undefined,
  startCol: number,
) => number {
  const n = cols.length
  const dicts = useDict
    ? new Array<Record<string, boolean> | null | undefined>(n)
    : undefined
  const sizes = useDict ? new Uint32Array(n) : undefined
  const hits = useDict ? new Uint32Array(n) : undefined
  const [
    k0,
    k1,
    k2,
    k3,
    k4,
    k5,
    k6,
    k7,
    k8,
    k9,
    k10,
    k11,
    k12,
    k13,
    k14,
    k15,
  ] = globalPlainKeys

  const matcher = makeStrMatcher(caseSensitive, false, query)
  const re = matcher instanceof RegExp ? matcher : undefined
  const qLen = re ? query.length : 0

  // Keep fast hit path tiny so V8 TurboFan inlines all 16 unrolled column slots
  const chk = (raw: unknown, c: number): boolean => {
    if (raw == null || (typeof raw === 'number' && !canMatchNum)) return false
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
    const hit = re ? re.test(norm) : (matcher as (s: string) => boolean)(norm)
    return !dicts || d === null
      ? hit
      : recordStrMatch(dicts, sizes!, c, norm, hit, 2048, hits)
  }

  return (row, orig, sc) => {
    if (allPlain && orig != null) {
      // Unrolled distinct-PC keyed loads keep V8 ICs monomorphic per column (CSP-safe)
      let c = 0
      if (
        (c >= sc && chk(orig[k0!], c)) ||
        (++c < n && c >= sc && chk(orig[k1!], c)) ||
        (++c < n && c >= sc && chk(orig[k2!], c)) ||
        (++c < n && c >= sc && chk(orig[k3!], c)) ||
        (++c < n && c >= sc && chk(orig[k4!], c)) ||
        (++c < n && c >= sc && chk(orig[k5!], c)) ||
        (++c < n && c >= sc && chk(orig[k6!], c)) ||
        (++c < n && c >= sc && chk(orig[k7!], c)) ||
        (++c < n && c >= sc && chk(orig[k8!], c)) ||
        (++c < n && c >= sc && chk(orig[k9!], c)) ||
        (++c < n && c >= sc && chk(orig[k10!], c)) ||
        (++c < n && c >= sc && chk(orig[k11!], c)) ||
        (++c < n && c >= sc && chk(orig[k12!], c)) ||
        (++c < n && c >= sc && chk(orig[k13!], c)) ||
        (++c < n && c >= sc && chk(orig[k14!], c)) ||
        (++c < n && c >= sc && chk(orig[k15!], c))
      ) {
        return c
      }
      for (c = sc > 16 ? sc : 16; c < n; c++) {
        if (chk(orig[globalPlainKeys[c]!], c)) return c
      }
      return -1
    }
    for (let c = sc; c < n; c++) {
      if (
        chk(
          readRowPlainOrCachedValue(
            row,
            cols[c]!.id,
            globalPlainKeys[c],
            columnsVersion,
            protoGetValue,
          ),
          c,
        )
      ) {
        return c
      }
    }
    return -1
  }
}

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
    const narrowingRef: GlobalNarrowingRef = [undefined]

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
        const deps: Array<unknown> = [
          pre,
          columnFilters,
          globalFilter,
          table.options.filterFromLeafRows,
          table.options.maxLeafRowFilterDepth,
          hasGlobalFilter ? table.options.enableGlobalFilter : undefined,
          hasGlobalFilter ? table.options.enableFilters : undefined,
        ]
        if (columnFilters) {
          for (let i = 0; i < columnFilters.length; i++) {
            const col = table.getColumn(columnFilters[i]!.id)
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
            const cols = table.getAllLeafColumns()
            for (let i = 0; i < cols.length; i++) {
              const col = cols[i]!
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
      () => _createFilteredRowModel(table, narrowingRef),
      () => autoResetPageIndex(table),
    )
  }
}

function _createFilteredRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData = any,
>(
  table: Table_Internal<TFeatures, TData>,
  narrowingRef: GlobalNarrowingRef,
): RowModel<TFeatures, TData> {
  const prevNarrowing = narrowingRef[0]
  narrowingRef[0] = undefined

  const rowModel = table.getPreFilteredRowModel()
  const columnFilters = table.atoms.columnFilters?.get()
  const globalFilter = table.atoms.globalFilter?.get()
  const hasGlobalFilter = globalFilter != null && globalFilter !== ''

  const flags = rowModelFilterFlags.get(rowModel) ?? 0
  const hasOwnFilters = !!getTableFlatRowFilters(table)?.o
  const isStockFlat = isStockFlatRowModel(rowModel)

  if (!rowModel.rows.length || (!columnFilters?.length && !hasGlobalFilter)) {
    setTableFlatRowFilters(table)
    const resetFilters = !!((flags & 4) || ((flags & 1) && hasOwnFilters))
    const resetMeta = !!(flags & 2)
    if (resetFilters || resetMeta) {
      const flatRows = (
        isStockFlat ? rowModel.rows : rowModel.flatRows
      ) as Array<
        Row<TFeatures, TData> & Partial<Row_ColumnFiltering<TFeatures, TData>>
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

  const flatRows = (isStockFlat ? rowModel.rows : rowModel.flatRows) as Array<
    Row<TFeatures, TData> & Partial<Row_ColumnFiltering<TFeatures, TData>>
  >

  const columnsVersion = getTableColumnsVersion(table)
  const protoGetValue: unknown = getRowProtoGetValue(table)

  const resolvedColumnFilters: Array<CompiledColumnFilter<TFeatures, TData>> =
    []
  const activeFilterKeys: Array<string> = []
  const plainIds: Array<string> = []
  let hasCustomColFilter = false

  if (columnFilters) {
    for (let i = 0; i < columnFilters.length; i++) {
      const columnFilter = columnFilters[i]!
      const column = table.getColumn(columnFilter.id)

      if (!column) {
        continue
      }

      const filterFn = column_getFilterFn(column)

      // A dev warning has already fired in column_getFilterFn; ignore the
      // filter instead of crashing when its filter fn is not registered.
      if (!filterFn) {
        continue
      }

      const resolvedValue: unknown =
        filterFn.resolveFilterValue?.(columnFilter.value) ?? columnFilter.value
      const plainKey = getPlainAccessorKey(column)
      if (plainKey !== undefined) plainIds.push(columnFilter.id)
      const fastMatcher = makeFastColMatcher<TFeatures, TData>(
        columnFilter.id,
        getTrustedFilterKind(filterFn),
        resolvedValue,
        plainKey,
        columnsVersion,
        protoGetValue,
        flatRows.length >= 256,
      )
      if (!fastMatcher) hasCustomColFilter = true

      resolvedColumnFilters.push([
        columnFilter.id,
        filterFn,
        resolvedValue,
        fastMatcher,
      ])
      activeFilterKeys.push(columnFilter.id)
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
        startCol: number,
      ) => number)
    | undefined

  // A global filter value only exists when globalFilteringFeature is
  // registered, so its global filter fn is resolved only when one is set
  if (hasGlobalFilter) {
    const globalFilterFn = getGlobalFilterFn(table)
    if (globalFilterFn) {
      const globallyFilterableColumns = table
        .getAllLeafColumns()
        .filter(getCanGlobalFilter)
      if (globallyFilterableColumns.length) {
        activeGlobalFilterFn = globalFilterFn
        globalCols = globallyFilterableColumns
        activeFilterKeys.push('__global__')

        resolvedGlobalValue =
          globalFilterFn.resolveFilterValue?.(globalFilter) ?? globalFilter
        const globalKind = getTrustedFilterKind(globalFilterFn)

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
          fastGlobalMatch = makeFastGlobalMatcher<TFeatures, TData>(
            globalKind === 2,
            NUM_QUERY_RE.test(fastGlobalQuery),
            globallyFilterableColumns,
            globalPlainKeys,
            allGlobalPlain,
            fastGlobalQuery,
            columnsVersion,
            protoGetValue,
            flatRows.length >= 256,
          )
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

  const trackNarrowing = !!(canFuseFlat && isGlobalOnly && fastGlobalMatch)
  const prevMatched =
    isNarrowing && !prevNarrowing[6] ? prevNarrowing[7] : undefined
  const prevStartCols =
    isNarrowing && allGlobalPlain ? prevNarrowing[8] : undefined
  const nextStartCols =
    trackNarrowing && allGlobalPlain && globalCols!.length <= 255
      ? (prevStartCols ?? new Uint8Array(rootRows.length))
      : undefined
  let fusedRows: Array<Row<TFeatures, TData>> | undefined = prevMatched
    ? []
    : undefined
  let matchedIndices: Array<number> | undefined = prevMatched ? [] : undefined

  const useBitset = canFuseFlat && canUseLazyBitset
  const filterBits = useBitset ? new Uint32Array(flatRows.length) : undefined

  let activeRow:
    | (Row<TFeatures, TData> & Partial<Row_ColumnFiltering<TFeatures, TData>>)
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
    protoGetValue !== undefined && !hasCustomColFilter && plainIds.length > 0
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
        const hasOrig = orig != null
        const hitCol = fastGlobalMatch(
          row,
          orig,
          hasOrig && prevStartCols ? prevStartCols[i]! : 0,
        )
        matched = hitCol >= 0
        if (matched && nextStartCols) nextStartCols[i] = hasOrig ? hitCol : 0
      } else {
        activeRow = row
        for (let j = 0; j < globalCols!.length; j++) {
          const id = globalCols![j]!.id
          activeFilterId = id
          if (activeGlobalFilterFn(row, id, resolvedGlobalValue, addMeta)) {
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
      if (row !== rootRows[i] || (!allRowsPlain && row.subRows.length > 0)) {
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
      narrowingRef[0] = [
        rootRows,
        columnsVersion,
        globalCols!.slice(),
        activeGlobalFilterFn,
        fastGlobalQuery,
        !!filterBits,
        !matchedIndices,
        matchedIndices,
        nextStartCols,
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
}
