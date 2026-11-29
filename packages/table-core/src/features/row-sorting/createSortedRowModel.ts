import {
  copyInstancePropertiesWithoutMemos,
  makeObjectMap,
} from '../../utils'
import { autoResetPageIndex } from '../../core/featureStubs'
import {
  createRevisionedRowModelMemo,
  defineLazyProp,
  getPlainAccessorKey,
  getRowProtoGetValue,
  getTableColumnsVersion,
  readRowPlainOrCachedValue,
} from '../../core/internalCache'
import { SORT_FN_KIND, compareBasic, compareDatetime } from './sortFnKind'
import { column_getCanSort, column_getSortFn } from './rowSortingFeature.utils'
import type { BuiltInSortFnKind, CreatedSortFnMeta } from './sortFnKind'
import type { Column_Internal } from '../../types/Column'
import type { TableFeatures } from '../../types/TableFeatures'
import type { RowModel } from '../../core/row-models/coreRowModelsFeature.types'
import type { Table, Table_Internal } from '../../types/Table'
import type { Row } from '../../types/Row'
import type { SortFn, SortFnDef } from './rowSortingFeature.types'
import type { RowData, TransformDataValueFn } from '../../types/type-utils'

const UNDEFINED_KEY = /* @__PURE__ */ Symbol()
const UNRESOLVED_KEY = /* @__PURE__ */ Symbol()
const DEFINED_KEY = /* @__PURE__ */ Symbol()

/**
 * Module-private Schwartzian key cache entry (short keys avoid unmangled ASCII
 * bloat): `v` columnsVersion, `n` length, `c` isCreated, `r` resolveDataValue,
 * `t` trackUndefined, `k` keys, `u` hasUndefined, `d` complete.
 */
interface CachedSortKeys {
  readonly v: number
  readonly n: number
  readonly c: boolean
  readonly r: unknown
  readonly t: boolean
  readonly k: Array<unknown>
  u: boolean
  d: boolean
}

/**
 * Module-private resolved sort spec: `id`, `col` column, `pk` plainKey,
 * `dir` direction, `uo` undefOrder, `fn` sortFn, `c` isCreated,
 * `bk` builtInKind, `lc` isLowerString, `s` sort, `r` resolveDataValue.
 */
interface ResolvedSortEntry<
  TFeatures extends TableFeatures,
  TData extends RowData,
> {
  readonly id: string
  readonly col: Column_Internal<TFeatures, TData>
  readonly pk: string | undefined
  readonly dir: 1 | -1
  readonly uo: number
  readonly fn: SortFn<TFeatures, TData>
  readonly c: boolean
  readonly bk: BuiltInSortFnKind | undefined
  readonly lc: boolean
  readonly s: SortFnDef<TFeatures, TData>['sort'] | undefined
  readonly r: TransformDataValueFn | undefined
}

const sortKeysCache = /* @__PURE__ */ new WeakMap<
  object,
  WeakMap<object, CachedSortKeys>
>()

const SORT_KEYS_CACHE_MAX_ROWS = 200_000

function isValidSortCache<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  cached: CachedSortKeys | undefined,
  columnsVersion: number,
  len: number,
  entry: ResolvedSortEntry<TFeatures, TData>,
): cached is CachedSortKeys {
  return (
    cached !== undefined &&
    cached.v === columnsVersion &&
    cached.n === len &&
    cached.c === entry.c &&
    cached.r === entry.r &&
    cached.t === (entry.uo !== 0)
  )
}

function resolveKeyValue<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  row: Row<TFeatures, TData>,
  entry: ResolvedSortEntry<TFeatures, TData>,
  columnsVersion: number,
  protoGetValue: unknown,
  lowerBox: Array<Map<string, string> | null | undefined>,
  boxIdx: number,
): unknown {
  const raw = readRowPlainOrCachedValue(
    row,
    entry.id,
    entry.pk,
    columnsVersion,
    protoGetValue,
  )
  if (entry.uo !== 0 && raw === undefined) return UNDEFINED_KEY
  if (!entry.c) return DEFINED_KEY
  if (entry.lc && typeof raw === 'string') {
    let lCache = lowerBox[boxIdx]
    if (lCache === undefined) lCache = lowerBox[boxIdx] = new Map()
    if (lCache) {
      let lower = lCache.get(raw)
      if (lower === undefined) {
        lower = raw.toLowerCase()
        if (lCache.size < 256) lCache.set(raw, lower)
        else lowerBox[boxIdx] = null
      }
      return lower
    }
    return raw.toLowerCase()
  }
  return entry.r ? entry.r(raw) : raw
}

function tryFastFlatSort<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  rows: Array<Row<TFeatures, TData>>,
  col0: ResolvedSortEntry<TFeatures, TData>,
  columnsVersion: number,
  protoGetValue: unknown,
): Array<Row<TFeatures, TData>> | undefined {
  const bk = col0.bk
  if (!bk || bk === 'datetime') return undefined

  const len = rows.length
  const keys = new Uint32Array(len)
  const xorMask = col0.dir > 0 ? 0x80000000 : 0x7fffffff
  let minU = 0xffffffff
  let maxU = 0
  let prevIndex = -Infinity
  let dict: Map<string, number> | undefined
  const unique: Array<string> = []

  for (let i = 0; i < len; i++) {
    const row = rows[i]!
    const idx = row.index
    if (!(idx > prevIndex) || row.subRows.length) return undefined
    prevIndex = idx
    const raw = readRowPlainOrCachedValue(
      row,
      col0.id,
      col0.pk,
      columnsVersion,
      protoGetValue,
    )
    if (i === 0 && typeof raw === 'string') dict = new Map()
    if (dict) {
      if (typeof raw !== 'string') return undefined
      let id = dict.get(raw)
      if (id === undefined) {
        id = unique.length
        if (id === 2048) return undefined
        dict.set(raw, id)
        unique.push(col0.lc ? raw.toLowerCase() : raw)
      }
      keys[i] = id
    } else {
      if (bk !== 'basic' || typeof raw !== 'number' || (raw | 0) !== raw) {
        return undefined
      }
      const u = (raw ^ xorMask) >>> 0
      keys[i] = u
      if (u < minU) minU = u
      if (u > maxU) maxU = u
    }
  }

  if (dict) {
    const k = unique.length
    const order = new Array<number>(k)
    for (let i = 0; i < k; i++) order[i] = i
    const cmp = (a: number, b: number) =>
      comparePreparedValues(col0, unique[a], unique[b], rows, 0, 0)
    order.sort(cmp)
    const rank = new Uint32Array(k)
    let r = 0
    for (let i = 0; i < k; i++) {
      if (i > 0 && cmp(order[i - 1]!, order[i]!) !== 0) r++
      rank[order[i]!] = r
    }
    minU = 0
    maxU = r
    if (r > 0) {
      for (let i = 0; i < len; i++) keys[i] = rank[keys[i]!]!
    }
  }

  if (minU === maxU) return rows.slice()

  const counts = new Uint32Array(256)
  let src: Uint32Array<ArrayBuffer> | undefined
  let dst = new Uint32Array(len)
  for (let shift = 0; shift < 32; shift += 8) {
    counts.fill(0)
    for (let i = 0; i < len; i++) {
      const b = (keys[i]! >>> shift) & 255
      counts[b] = counts[b]! + 1
    }
    let sum = 0
    for (let i = 0; i < 256; i++) {
      const c = counts[i]!
      counts[i] = sum
      sum += c
    }
    for (let i = 0; i < len; i++) {
      const idx = src ? src[i]! : i
      const b = (keys[idx]! >>> shift) & 255
      const p = counts[b]!
      counts[b] = p + 1
      dst[p] = idx
    }
    const tmp = src
    src = dst
    if (shift === 24 || minU >>> (shift + 8) === maxU >>> (shift + 8)) break
    dst = tmp ?? new Uint32Array(len)
  }

  const out = new Array<Row<TFeatures, TData>>(len)
  for (let i = 0; i < len; i++) out[i] = rows[src![i]!]!
  return out
}

function comparePreparedValues<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  entry: ResolvedSortEntry<TFeatures, TData>,
  va: unknown,
  vb: unknown,
  rows: Array<Row<TFeatures, TData>>,
  ia: number,
  ib: number,
): number {
  const bk = entry.bk
  const r =
    bk === 'text'
      ? va === vb
        ? 0
        : (va as string) > (vb as string)
          ? 1
          : -1
      : bk === 'basic'
        ? compareBasic(va, vb)
        : bk === 'datetime'
          ? compareDatetime(va, vb)
          : bk === 'alphanumeric'
            ? va === vb
              ? 0
              : (entry.s as (a: unknown, b: unknown) => number)(va, vb)
            : entry.c
              ? entry.s!(va, vb, rows[ia]!, rows[ib]!, entry.id)
              : entry.fn(rows[ia]!, rows[ib]!, entry.id)
  return r !== 0 ? r * entry.dir : 0
}

/**
 * Creates a memoized sorted row model factory.
 *
 * The factory reads the relevant table state atoms and options, then returns a row model function used by the table row-model pipeline.
 *
 * Register the sorting functions you use with the `sortFns` slot on the
 * `features` option:
 * `tableFeatures({ rowSortingFeature, sortedRowModel: createSortedRowModel(), sortFns: { alphanumeric: sortFn_alphanumeric } })`.
 * Importing individual `sortFn_*` functions keeps unused built-ins out of
 * your bundle; sorting functions passed directly to the `sortFn` column
 * option need no registration at all.
 */
export function createSortedRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData = any,
>(): (table: Table<TFeatures, TData>) => () => RowModel<TFeatures, TData> {
  return (_table) => {
    const table = _table as unknown as Table_Internal<TFeatures, TData>
    return createRevisionedRowModelMemo(
      table,
      'rowSortingFeature',
      'table.getSortedRowModel',
      () => {
        const sorting = table.atoms.sorting?.get()
        const pre = table.getPreSortedRowModel()
        if (!sorting?.length) return [sorting, pre]
        const deps: Array<unknown> = [sorting, pre, table.options.enableSorting]
        for (let i = 0; i < sorting.length; i++) {
          const col = table.getColumn(sorting[i]!.id)
          if (col && column_getCanSort(col)) {
            const def = col.columnDef as {
              invertSorting?: unknown
              sortUndefined?: unknown
              sortFn?: unknown
            }
            deps.push(
              col.id,
              getPlainAccessorKey(col) ?? col.accessorFn,
              def.invertSorting,
              def.sortUndefined,
              def.sortFn,
            )
          }
        }
        return deps
      },
      (deps) => deps[1] as RowModel<TFeatures, TData>,
      (deps) => [deps[0], deps[2]],
      () => _createSortedRowModel(table),
      () => autoResetPageIndex(table),
    )
  }
}

function _createSortedRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData = any,
>(table: Table_Internal<TFeatures, TData>): RowModel<TFeatures, TData> {
  const preSortedRowModel = table.getPreSortedRowModel()
  const sorting = table.atoms.sorting?.get()

  if (!preSortedRowModel.rows.length || !sorting?.length) {
    return preSortedRowModel
  }

  // Resolve valid sortable columns and precompute sort metadata in one pass
  const resolvedSorting: Array<ResolvedSortEntry<TFeatures, TData>> = []

  for (let i = 0; i < sorting.length; i++) {
    const sortEntry = sorting[i]!
    const column: Column_Internal<TFeatures, TData> | undefined =
      table.getColumn(sortEntry.id)
    if (!column || !column_getCanSort(column)) {
      continue
    }

    const direction: 1 | -1 =
      Boolean(sortEntry.desc) !== Boolean(column.columnDef.invertSorting)
        ? -1
        : 1
    const sortUndefined = column.columnDef.sortUndefined
    const undefOrder = !sortUndefined
      ? 0
      : sortUndefined === 'first'
        ? -1
        : sortUndefined === 'last'
          ? 1
          : sortUndefined * direction

    const sortFn = column_getSortFn(column)
    const createdSortFn = sortFn as SortFn<TFeatures, TData> &
      Partial<SortFnDef<TFeatures, TData>> & {
        [SORT_FN_KIND]?: CreatedSortFnMeta
      }
    const meta = createdSortFn[SORT_FN_KIND]
    const sort =
      meta && typeof createdSortFn.sort === 'function'
        ? createdSortFn.sort
        : undefined
    const isCreated = sort !== undefined
    const resolveDataValue = isCreated
      ? createdSortFn.resolveDataValue
      : undefined
    const builtInKind: BuiltInSortFnKind | undefined =
      meta &&
      isCreated &&
      meta.kind !== 'custom' &&
      sort === meta.sort &&
      resolveDataValue === meta.resolveDataValue
        ? meta.kind
        : undefined
    const isLowerString = Boolean(builtInKind && meta?.lowerCase)

    const plainKey = getPlainAccessorKey(column)

    resolvedSorting.push({
      id: sortEntry.id,
      col: column,
      pk: plainKey,
      dir: direction,
      uo: undefOrder,
      fn: sortFn,
      c: isCreated,
      bk: builtInKind,
      lc: isLowerString,
      s: sort,
      r: resolveDataValue,
    })
  }

  if (!resolvedSorting.length) {
    return preSortedRowModel
  }

  const columnsVersion = getTableColumnsVersion(table)
  const protoGetValue = getRowProtoGetValue(table)
  const sortCount = resolvedSorting.length
  const col0 = resolvedSorting[0]!
  const col0NeedsKeys = col0.c || col0.uo !== 0

  const sortedFlatRows: Array<Row<TFeatures, TData>> = []
  let clonedOverrides: Map<string, Row<TFeatures, TData>> | undefined

  const finalizeSortedLevel = (
    rows: Array<Row<TFeatures, TData>>,
    sortedData: Array<Row<TFeatures, TData>>,
    isRoot: boolean,
    hasSubRows: boolean,
  ): [Array<Row<TFeatures, TData>>, boolean, boolean?] => {
    if (isRoot && !hasSubRows) {
      return [sortedData, false, true]
    }
    let changed = false
    for (let i = 0; i < sortedData.length; i++) {
      const row = sortedData[i]!
      if (row !== rows[i]) changed = true
      const flatIndex = sortedFlatRows.length
      sortedFlatRows.push(row)
      if (hasSubRows && row.subRows.length) {
        const [subRows, subChanged] = sortLevel(row.subRows, false)
        if (subChanged) {
          const cloned = Object.create(Object.getPrototypeOf(row)) as Row<
            TFeatures,
            TData
          >
          copyInstancePropertiesWithoutMemos(cloned, row)
          cloned.subRows = subRows
          ;(clonedOverrides ??= new Map()).set(cloned.id, cloned)
          sortedData[i] = cloned
          sortedFlatRows[flatIndex] = cloned
          changed = true
        }
      }
    }
    return [sortedData, changed]
  }

  const sortLevel = (
    rows: Array<Row<TFeatures, TData>>,
    isRoot: boolean,
  ): [Array<Row<TFeatures, TData>>, boolean, boolean?] => {
    const len = rows.length

    if (len === 0) {
      return [[], false, isRoot]
    }
    if (len === 1) {
      return finalizeSortedLevel(
        rows,
        rows.slice(),
        isRoot,
        rows[0]!.subRows.length > 0,
      )
    }

    if (sortCount === 1 && isRoot && len >= 256) {
      const fastSorted = tryFastFlatSort(
        rows,
        col0,
        columnsVersion,
        protoGetValue,
      )
      if (fastSorted) {
        return [fastSorted, false, true]
      }
    }

    const indices = new Array<number>(len)
    let hasSubRows = false
    let strictlyIncreasingIndex = true
    let prevIndex = -Infinity

    let rowCache = sortKeysCache.get(rows)
    const saveCache = (
      entry: ResolvedSortEntry<TFeatures, TData>,
      k: Array<unknown>,
      u: boolean,
      d: boolean,
    ): CachedSortKeys => {
      const cache: CachedSortKeys = {
        v: columnsVersion,
        n: len,
        c: entry.c,
        r: entry.r,
        t: entry.uo !== 0,
        k,
        u,
        d,
      }
      if (entry.bk && len <= SORT_KEYS_CACHE_MAX_ROWS) {
        if (!rowCache) sortKeysCache.set(rows, (rowCache = new WeakMap()))
        rowCache.set(entry.col, cache)
      }
      return cache
    }

    const cached0 =
      col0NeedsKeys && col0.bk ? rowCache?.get(col0.col) : undefined
    const validCached = isValidSortCache(cached0, columnsVersion, len, col0)
      ? cached0
      : undefined
    const lowerCaches = new Array<Map<string, string> | null | undefined>(
      sortCount,
    )

    const needResolve0 = col0NeedsKeys && !validCached?.d
    const keys0 = validCached
      ? validCached.k
      : needResolve0
        ? new Array<unknown>(len)
        : undefined
    let hasPrimaryUndefined = validCached ? validCached.u : false

    for (let i = 0; i < len; i++) {
      const row = rows[i]!
      indices[i] = i
      const idx = row.index
      if (!(idx > prevIndex)) strictlyIncreasingIndex = false
      prevIndex = idx
      if (row.subRows.length) hasSubRows = true

      if (needResolve0) {
        let val = validCached ? keys0![i] : UNRESOLVED_KEY
        if (val === UNRESOLVED_KEY) {
          val = resolveKeyValue(
            row,
            col0,
            columnsVersion,
            protoGetValue,
            lowerCaches,
            0,
          )
          keys0![i] = val
        }
        if (val === UNDEFINED_KEY) {
          hasPrimaryUndefined = true
          if (validCached) validCached.u = true
        }
      }
    }

    if (needResolve0) {
      if (validCached) {
        validCached.u = hasPrimaryUndefined
        validCached.d = true
      } else {
        saveCache(col0, keys0!, hasPrimaryUndefined, true)
      }
    }

    const tieBreak = strictlyIncreasingIndex
      ? (ia: number, ib: number) => ia - ib
      : (ia: number, ib: number) => rows[ia]!.index - rows[ib]!.index
    let onTie = tieBreak
    if (sortCount > 1) {
      const secondaryCaches = new Array<CachedSortKeys | undefined>(sortCount)

      const getSecondaryKey = (
        k: number,
        entry: ResolvedSortEntry<TFeatures, TData>,
        rowIdx: number,
      ): unknown => {
        let cache = secondaryCaches[k]
        if (!cache) {
          const cached = entry.bk ? rowCache?.get(entry.col) : undefined
          cache = secondaryCaches[k] = isValidSortCache(
            cached,
            columnsVersion,
            len,
            entry,
          )
            ? cached
            : saveCache(
                entry,
                new Array<unknown>(len).fill(UNRESOLVED_KEY),
                false,
                false,
              )
        }
        let val = cache.k[rowIdx]
        if (val === UNRESOLVED_KEY) {
          val = resolveKeyValue(
            rows[rowIdx]!,
            entry,
            columnsVersion,
            protoGetValue,
            lowerCaches,
            k,
          )
          if (val === UNDEFINED_KEY) cache.u = true
          cache.k[rowIdx] = val
        }
        return val
      }

      onTie = (ia, ib) => {
        for (let k = 1; k < sortCount; k++) {
          const entry = resolvedSorting[k]!
          const undefOrder = entry.uo

          if (entry.c || undefOrder !== 0) {
            const va = getSecondaryKey(k, entry, ia)
            const vb = getSecondaryKey(k, entry, ib)

            if (undefOrder !== 0) {
              const aUndef = va === UNDEFINED_KEY
              const bUndef = vb === UNDEFINED_KEY
              if (aUndef && bUndef) continue
              if (aUndef || bUndef) {
                return aUndef ? undefOrder : -undefOrder
              }
            }

            const r = comparePreparedValues(entry, va, vb, rows, ia, ib)
            if (r !== 0) return r
          } else {
            const r = entry.fn(rows[ia]!, rows[ib]!, entry.id)
            if (r !== 0) return r * entry.dir
          }
        }

        return tieBreak(ia, ib)
      }
    }

    const undefOrder0 = col0.uo
    indices.sort((ia, ib) => {
      const va = keys0?.[ia]
      const vb = keys0?.[ib]
      if (hasPrimaryUndefined) {
        const aUndef = va === UNDEFINED_KEY
        const bUndef = vb === UNDEFINED_KEY
        if (aUndef || bUndef) {
          return aUndef && bUndef
            ? onTie(ia, ib)
            : aUndef
              ? undefOrder0
              : -undefOrder0
        }
      }
      const r = comparePreparedValues(col0, va, vb, rows, ia, ib)
      return r !== 0 ? r : onTie(ia, ib)
    })

    const sortedData = new Array<Row<TFeatures, TData>>(len)
    for (let i = 0; i < len; i++) {
      sortedData[i] = rows[indices[i]!]!
    }
    return finalizeSortedLevel(rows, sortedData, isRoot, hasSubRows)
  }

  const [rootRows, , isFlatFast] = sortLevel(preSortedRowModel.rows, true)
  const out = {
    rows: rootRows,
  } as RowModel<TFeatures, TData>

  if (isFlatFast) {
    defineLazyProp(out, 'flatRows', () => rootRows.slice())
  } else {
    out.flatRows = sortedFlatRows
  }

  defineLazyProp(out, 'rowsById', () => {
    const base = preSortedRowModel.rowsById
    if (!clonedOverrides) {
      return base
    }
    const map = Object.assign(makeObjectMap<Row<TFeatures, TData>>(), base)
    for (const [id, row] of clonedOverrides) {
      map[id] = row
    }
    return map
  })

  return out
}
