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
import { SORT_FN_KIND } from './sortFnKind'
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
 * `dir` direction, `uo` undefOrder, `fn` sortFn, `bk` builtInKind,
 * `lc` isLowerString, `s` sort, `r` resolveDataValue.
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

function getValidSortCache<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  rowCache: WeakMap<object, CachedSortKeys> | undefined,
  columnsVersion: number,
  len: number,
  entry: ResolvedSortEntry<TFeatures, TData>,
): CachedSortKeys | undefined {
  const cached = entry.bk ? rowCache?.get(entry.col) : undefined
  return cached &&
    cached.v === columnsVersion &&
    cached.n === len &&
    cached.c === Boolean(entry.s) &&
    cached.r === entry.r &&
    cached.t === (entry.uo !== 0)
    ? cached
    : undefined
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
  if (!entry.s) return DEFINED_KEY
  if (entry.lc && typeof raw === 'string') {
    let lCache = lowerBox[boxIdx]
    if (lCache === undefined) lCache = lowerBox[boxIdx] = new Map()
    let lower = lCache?.get(raw)
    if (lower === undefined) {
      lower = raw.toLowerCase()
      if (lCache) {
        if (lCache.size < 256) lCache.set(raw, lower)
        else lowerBox[boxIdx] = null
      }
    }
    return lower
  }
  return entry.r ? entry.r(raw) : raw
}

function tryFastFlatSort<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  rows: Array<Row<TFeatures, TData>>,
  resolvedSorting: ReadonlyArray<ResolvedSortEntry<TFeatures, TData>>,
  columnsVersion: number,
  protoGetValue: unknown,
): Array<Row<TFeatures, TData>> | undefined {
  const sortCount = resolvedSorting.length
  if (resolvedSorting.some((e) => !e.bk)) {
    return undefined
  }

  const len = rows.length
  const keys = new Uint32Array(len)
  const counts = new Uint32Array(256)
  let src: Uint32Array<ArrayBuffer> | undefined
  let dst: Uint32Array<ArrayBuffer> | undefined
  let nKeys: Uint32Array<ArrayBuffer> | undefined

  // LSD radix from least-significant sort column to primary so ties stay stable
  for (let s = sortCount - 1; s >= 0; s--) {
    const col = resolvedSorting[s]!
    const bk = col.bk!
    const isDate = bk === 4
    const dir = col.dir
    const uo = col.uo
    const xorMask = dir > 0 ? 0x80000000 : 0x7fffffff
    let minU = 0xffffffff
    let maxU = 0
    let prevIndex = -Infinity
    let dict: Map<string, number> | undefined
    let plainDict: Map<string, number> | undefined
    const unique: Array<string> = []
    let splitMode = false
    let maxN = 0
    let hasNullish = false
    if (isDate) nKeys ??= new Uint32Array(len)

    for (let i = 0; i < len; i++) {
      const row = rows[i]!
      if (s === sortCount - 1) {
        const idx = row.index
        if (!(idx > prevIndex) || row.subRows.length) return undefined
        prevIndex = idx
      }
      const raw = readRowPlainOrCachedValue(
        row,
        col.id,
        col.pk,
        columnsVersion,
        protoGetValue,
      )
      if (i === 0 && !dict && !isDate && typeof raw === 'string') {
        dict = new Map()
      }
      if (dict) {
        if (typeof raw !== 'string') return undefined
        let targetDict = dict
        let pref = raw
        let num = 0
        if (splitMode) {
          const rLen = raw.length
          let p = rLen
          while (p > 0) {
            const c = raw.charCodeAt(p - 1)
            if (c < 48 || c > 57) break
            p--
          }
          if (p < rLen) {
            for (let k = p; k < rLen; k++) {
              num = num * 10 + (raw.charCodeAt(k) - 48)
              if (num > 0x1fffff) return undefined
            }
            if (num > maxN) maxN = num
            pref = raw.slice(0, p)
          } else {
            targetDict = plainDict ??= new Map()
          }
        }
        let id = targetDict.get(pref)
        if (id === undefined) {
          id = unique.length
          if (id === 2048) {
            if (bk !== 1 || splitMode) return undefined
            splitMode = true
            nKeys ??= new Uint32Array(len)
            dict.clear()
            unique.length = 0
            prevIndex = -Infinity
            i = -1
            continue
          }
          if (splitMode && /\d/.test(pref)) return undefined
          targetDict.set(pref, id)
          const norm = col.lc ? pref.toLowerCase() : pref
          unique.push(splitMode && targetDict === dict ? norm + '0' : norm)
        }
        keys[i] = id
        if (splitMode) nKeys![i] = num
      } else {
        if (bk < 3) return undefined
        let u: number
        if (raw == null) {
          const asNull = raw === null || uo === 0
          if (isDate && asNull) return undefined
          hasNullish = true
          u = asNull ? (dir > 0 ? 1 : 0xfffffffe) : uo < 0 ? 0 : 0xffffffff
          if (isDate) nKeys![i] = 0
        } else {
          if (isDate) {
            const t = raw instanceof Date ? raw.getTime() : NaN
            if (Number.isNaN(t)) return undefined
            nKeys![i] = (dir > 0 ? t : ~t) >>> 0
            u = (Math.floor(t / 4294967296) ^ xorMask) >>> 0
          } else if (typeof raw === 'number' && (raw | 0) === raw) {
            u = (raw ^ xorMask) >>> 0
          } else {
            return undefined
          }
          if (u < minU) minU = u
          if (u > maxU) maxU = u
        }
        keys[i] = u
      }
    }

    if (dict) {
      const k = unique.length
      const order = new Array<number>(k)
      for (let i = 0; i < k; i++) order[i] = i
      const cmp = (a: number, b: number) =>
        comparePreparedValues(col, unique[a], unique[b], rows, 0, 0)
      order.sort(cmp)
      const rank = new Uint32Array(k)
      let r = 0
      for (let i = 0; i < k; i++) {
        if (i > 0 && cmp(order[i - 1]!, order[i]!) !== 0) r++
        rank[order[i]!] = r
      }
      minU = 0
      if (maxN > 0) {
        const numBits = 32 - Math.clz32(maxN)
        const numMask = (1 << numBits) - 1
        for (let i = 0; i < len; i++) {
          const n = nKeys![i]!
          keys[i] =
            ((rank[keys[i]!]! << numBits) | (dir > 0 ? n : numMask - n)) >>> 0
        }
        maxU = ((r << numBits) | numMask) >>> 0
      } else {
        maxU = r
        if (r > 0) {
          for (let i = 0; i < len; i++) keys[i] = rank[keys[i]!]!
        }
      }
    } else if (hasNullish) {
      if (minU <= maxU && (minU < 2 || maxU > 0xfffffffd)) return undefined
      minU = 0
      maxU = 0xffffffff
    }

    for (let p = isDate ? 0 : 1; p < 2; p++) {
      const arr = p ? keys : nKeys!
      const loB = p ? minU : 0
      const hiB = p ? maxU : 0xffffffff
      if (loB >= hiB) continue
      for (let shift = 0; shift < 32; shift += 8) {
        counts.fill(0)
        for (let i = 0; i < len; i++) {
          counts[(arr[i]! >>> shift) & 255]!++
        }
        if (counts[(arr[0]! >>> shift) & 255] !== len) {
          dst ??= new Uint32Array(len)
          let sum = 0
          for (let i = 0; i < 256; i++) {
            const c = counts[i]!
            counts[i] = sum
            sum += c
          }
          for (let i = 0; i < len; i++) {
            const idx = src ? src[i]! : i
            dst[counts[(arr[idx]! >>> shift) & 255]!++] = idx
          }
          const tmp = src
          src = dst
          dst = tmp
        }
        if (shift === 24 || loB >>> (shift + 8) === hiB >>> (shift + 8)) break
      }
    }
  }

  if (!src) return rows.slice()
  const out = new Array<Row<TFeatures, TData>>(len)
  for (let i = 0; i < len; i++) out[i] = rows[src[i]!]!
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
  const r = entry.s
    ? entry.bk
      ? va === vb
        ? 0
        : (entry.s as (a: unknown, b: unknown) => number)(va, vb)
      : entry.s(va, vb, rows[ia]!, rows[ib]!, entry.id)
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
    const resolveDataValue = sort ? createdSortFn.resolveDataValue : undefined
    const builtInKind: BuiltInSortFnKind | undefined =
      sort &&
      meta!.kind &&
      sort === meta!.sort &&
      resolveDataValue === meta!.resolveDataValue
        ? meta!.kind
        : undefined
    const isLowerString = Boolean(builtInKind && meta!.lowerCase)

    resolvedSorting.push({
      id: sortEntry.id,
      col: column,
      pk: getPlainAccessorKey(column),
      dir: direction,
      uo: undefOrder,
      fn: sortFn,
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
  const col0NeedsKeys = Boolean(col0.s || col0.uo !== 0)

  const sortedFlatRows: Array<Row<TFeatures, TData>> = []
  let clonedOverrides: Record<string, Row<TFeatures, TData>> | undefined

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
          ;(clonedOverrides ??= makeObjectMap())[cloned.id] = cloned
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

    if (len === 1) {
      return finalizeSortedLevel(
        rows,
        rows.slice(),
        isRoot,
        rows[0]!.subRows.length > 0,
      )
    }

    if (isRoot && len >= 256) {
      const fastSorted = tryFastFlatSort(
        rows,
        resolvedSorting,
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
        c: Boolean(entry.s),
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

    const validCached = col0NeedsKeys
      ? getValidSortCache(rowCache, columnsVersion, len, col0)
      : undefined
    const lowerCaches: Array<Map<string, string> | null | undefined> = []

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
      const secondaryCaches: Array<CachedSortKeys | undefined> = []

      const getSecondaryKey = (
        k: number,
        entry: ResolvedSortEntry<TFeatures, TData>,
        rowIdx: number,
      ): unknown => {
        let cache = secondaryCaches[k]
        if (!cache) {
          cache = secondaryCaches[k] =
            getValidSortCache(rowCache, columnsVersion, len, entry) ??
            saveCache(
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
          let va: unknown
          let vb: unknown

          if (entry.s || undefOrder !== 0) {
            va = getSecondaryKey(k, entry, ia)
            vb = getSecondaryKey(k, entry, ib)

            if (
              undefOrder !== 0 &&
              (va === UNDEFINED_KEY || vb === UNDEFINED_KEY)
            ) {
              if (va === vb) continue
              return va === UNDEFINED_KEY ? undefOrder : -undefOrder
            }
          }

          const r = comparePreparedValues(entry, va, vb, rows, ia, ib)
          if (r !== 0) return r
        }

        return tieBreak(ia, ib)
      }
    }

    const undefOrder0 = col0.uo
    indices.sort((ia, ib) => {
      const va = keys0?.[ia]
      const vb = keys0?.[ib]
      if (
        hasPrimaryUndefined &&
        (va === UNDEFINED_KEY || vb === UNDEFINED_KEY)
      ) {
        return va === vb
          ? onTie(ia, ib)
          : va === UNDEFINED_KEY
            ? undefOrder0
            : -undefOrder0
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
    return clonedOverrides
      ? Object.assign(makeObjectMap<Row<TFeatures, TData>>(), base, clonedOverrides)
      : base
  })

  return out
}
