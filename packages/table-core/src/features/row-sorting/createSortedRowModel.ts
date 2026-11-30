import {
  copyInstancePropertiesWithoutMemos,
  makeObjectMap,
} from '../../utils'
import { autoResetPageIndex } from '../../core/featureStubs'
import {
  checkPlainRows,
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

/** Module-private ascending radix key tuple: `[colsVer, len, (bk<<1)|lc, ascKeys, lo, hi]`. */
type CachedRadixKeys = [
  number,
  number,
  number,
  Uint32Array<ArrayBuffer>,
  number,
  number,
]

const radixKeysCache = /* @__PURE__ */ new WeakMap<
  object,
  WeakMap<object, CachedRadixKeys>
>()

const SORT_KEYS_CACHE_MAX_ROWS = 200_000

function resolveKeyValue<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  row: Row<TFeatures, TData>,
  entry: ResolvedSortEntry<TFeatures, TData>,
  columnsVersion: number,
  protoGetValue: unknown,
): unknown {
  const raw = readRowPlainOrCachedValue(
    row,
    entry.id,
    entry.pk,
    columnsVersion,
    protoGetValue,
  )
  if (entry.uo !== 0 && raw === undefined) return UNDEFINED_KEY
  if (!entry.s) return 0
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
  const row0 = rows[0]!
  if (row0.subRows.length) return undefined

  const plainIds: Array<string> = []
  const orig0 = row0.original as Record<string, unknown> | null | undefined
  for (let s = 0; s < sortCount; s++) {
    const col = resolvedSorting[s]!
    const bk = col.bk
    if (!bk) return undefined
    if (col.pk !== undefined) {
      plainIds.push(col.id)
      // Conservative O(1) first-row bailout before any O(N) scan or typed-array allocation
      const v0 = orig0?.[col.pk]
      if (
        bk < 3
          ? typeof v0 !== 'string'
          : v0 !== undefined &&
            (bk === 3
              ? typeof v0 === 'number' && (v0 | 0) !== v0
              : !(v0 instanceof Date))
      ) {
        return undefined
      }
    }
  }

  const len = rows.length
  const flatState = checkPlainRows(
    rows,
    columnsVersion,
    protoGetValue,
    plainIds.length === 1 ? plainIds[0]! : plainIds,
    true,
  )
  if (flatState < 0) return undefined

  const allPlain = flatState === 1
  const canCacheRadix = allPlain && len <= SORT_KEYS_CACHE_MAX_ROWS
  const counts = new Uint32Array(2048)
  let rowRadixMap = canCacheRadix ? radixKeysCache.get(rows) : undefined
  let scratchKeys: Uint32Array<ArrayBuffer> | undefined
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
    const pk = allPlain ? col.pk : undefined
    const mode = (bk << 1) | (col.lc ? 1 : 0)
    const cached =
      canCacheRadix && pk !== undefined && !isDate
        ? rowRadixMap?.get(col.col)
        : undefined
    let radixArr: Uint32Array<ArrayBuffer>
    let minU = 0xffffffff
    let maxU = 0

    if (
      cached &&
      cached[0] === columnsVersion &&
      cached[1] === len &&
      cached[2] === mode
    ) {
      radixArr = cached[3]
      minU = cached[4]
      maxU = cached[5]
    } else {
      const keys = scratchKeys ?? new Uint32Array(len)
      let dict: Record<string, number> | undefined
      let hashSlots: Uint16Array | undefined
      let prefRaw: Array<string> | undefined
      const unique: Array<string> = []
      let splitMode = false
      let maxN = 0
      let hasNullish = false
      if (isDate) nKeys ??= new Uint32Array(len)

      for (let i = 0; i < len; i++) {
        const row = rows[i]!
        const raw =
          pk !== undefined
            ? (row.original as Record<string, unknown> | null | undefined)?.[pk]
            : readRowPlainOrCachedValue(
                row,
                col.id,
                col.pk,
                columnsVersion,
                protoGetValue,
              )
        if (i === 0 && !dict && !isDate && typeof raw === 'string') {
          dict = makeObjectMap()
        }
        if (dict) {
          if (typeof raw !== 'string') return undefined
          if (splitMode) {
            const rLen = raw.length
            let p = rLen
            while (p > 0) {
              const c = raw.charCodeAt(p - 1)
              if (c < 48 || c > 57) break
              p--
            }
            const hasNum = p < rLen ? 1 : 0
            let num = 0
            if (hasNum) {
              for (let k = p; k < rLen; k++) {
                num = num * 10 + (raw.charCodeAt(k) - 48)
                if (num > 0x1fffff) return undefined
              }
              if (num > maxN) maxN = num
            }
            let h = p + (hasNum << 10)
            for (let k = 0; k < p; k++) {
              h = ((h << 5) - h + raw.charCodeAt(k)) | 0
            }
            const slot = h & 8191
            const e = hashSlots![slot]!
            let id: number | undefined
            if (e && e >>> 15 === hasNum) {
              const cand = prefRaw![(e & 0x7fff) - 1]!
              if (cand.length === p && raw.startsWith(cand)) {
                id = (e & 0x7fff) - 1
              }
            }
            if (id === undefined) {
              const pref = hasNum ? raw.slice(0, p) : raw
              const dk = hasNum ? pref + '0' : pref
              id = dict[dk]
              if (id === undefined) {
                id = unique.length
                if (id === 2048 || /\d/.test(pref)) return undefined
                dict[dk] = id
                prefRaw!.push(pref)
                unique.push(col.lc ? dk.toLowerCase() : dk)
              }
              hashSlots![slot] = (id + 1) | (hasNum << 15)
            }
            keys[i] = id
            nKeys![i] = num
          } else {
            let id = dict[raw]
            if (id === undefined) {
              id = unique.length
              if (id === 2048) {
                if (
                  bk !== 1 ||
                  /\d\D/.test(raw) ||
                  /\d\D/.test(unique[0]!)
                ) {
                  return undefined
                }
                splitMode = true
                nKeys ??= new Uint32Array(len)
                dict = makeObjectMap()
                hashSlots = new Uint16Array(8192)
                prefRaw = []
                unique.length = 0
                i = -1
                continue
              }
              dict[raw] = id
              unique.push(col.lc ? raw.toLowerCase() : raw)
            }
            keys[i] = id
          }
        } else {
          if (bk < 3) return undefined
          let u: number
          if (raw == null) {
            const asNull = raw === null || uo === 0
            if (isDate && asNull) return undefined
            hasNullish = true
            u = asNull ? 1 : uo * dir < 0 ? 0 : 0xffffffff
            if (isDate) nKeys![i] = 0
          } else {
            if (isDate) {
              const t = raw instanceof Date ? raw.getTime() : NaN
              if (Number.isNaN(t)) return undefined
              nKeys![i] = t >>> 0
              u = (Math.floor(t / 4294967296) ^ 0x80000000) >>> 0
            } else if (typeof raw === 'number' && (raw | 0) === raw) {
              u = (raw ^ 0x80000000) >>> 0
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
        const cmpAsc = (a: number, b: number) =>
          comparePreparedValues(col, unique[a], unique[b], rows, 0, 0) * dir
        order.sort(cmpAsc)
        const rank = new Uint32Array(k)
        let r = 0
        for (let i = 0; i < k; i++) {
          if (i > 0 && cmpAsc(order[i - 1]!, order[i]!) !== 0) r++
          rank[order[i]!] = r
        }
        minU = 0
        if (maxN > 0) {
          const numBits = 32 - Math.clz32(maxN)
          const numMask = (1 << numBits) - 1
          for (let i = 0; i < len; i++) {
            keys[i] = ((rank[keys[i]!]! << numBits) | nKeys![i]!) >>> 0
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

      radixArr = keys
      if (canCacheRadix && pk !== undefined && !isDate && !hasNullish) {
        if (!rowRadixMap) radixKeysCache.set(rows, (rowRadixMap = new WeakMap()))
        rowRadixMap.set(col.col, [columnsVersion, len, mode, keys, minU, maxU])
        scratchKeys = undefined
      } else {
        scratchKeys = keys
      }
    }

    for (let p = isDate ? 0 : 1; p < 2; p++) {
      const arr = p ? radixArr : nKeys!
      const loB = p ? minU : 0
      const hiB = p ? maxU : 0xffffffff
      if (loB >= hiB) continue
      for (let shift = 0; shift < 32; shift += 11) {
        const hiS = hiB >>> shift
        const bEnd = hiS < 2048 ? hiS + 1 : 2048
        counts.fill(0, 0, bEnd)
        for (let i = 0; i < len; i++) {
          counts[(arr[i]! >>> shift) & 2047]!++
        }
        if (counts[(arr[0]! >>> shift) & 2047] !== len) {
          dst ??= new Uint32Array(len)
          let sum = 0
          for (let i = dir > 0 ? 0 : bEnd - 1; (i >>> 0) < bEnd; i += dir) {
            const c = counts[i]!
            counts[i] = sum
            sum += c
          }
          for (let i = 0; i < len; i++) {
            const idx = src ? src[i]! : i
            dst[counts[(arr[idx]! >>> shift) & 2047]!++] = idx
          }
          const tmp = src
          src = dst
          dst = tmp
        }
        if (shift === 22 || loB >>> (shift + 11) === hiB >>> (shift + 11)) break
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
      !!sortEntry.desc !== !!column.columnDef.invertSorting ? -1 : 1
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
    const isLowerString = !!(builtInKind && meta!.lowerCase)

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
    const keys0 = col0NeedsKeys ? new Array<unknown>(len) : undefined
    let hasPrimaryUndefined = false

    for (let i = 0; i < len; i++) {
      const row = rows[i]!
      indices[i] = i
      const idx = row.index
      if (!(idx > prevIndex)) strictlyIncreasingIndex = false
      prevIndex = idx
      if (row.subRows.length) hasSubRows = true

      if (keys0) {
        const val = resolveKeyValue(row, col0, columnsVersion, protoGetValue)
        keys0[i] = val
        if (val === UNDEFINED_KEY) hasPrimaryUndefined = true
      }
    }

    const tieBreak = strictlyIncreasingIndex
      ? (ia: number, ib: number) => ia - ib
      : (ia: number, ib: number) => rows[ia]!.index - rows[ib]!.index
    let onTie = tieBreak
    if (sortCount > 1) {
      const secondaryKeys: Array<Array<unknown> | undefined> = []

      const getSecondaryKey = (
        k: number,
        entry: ResolvedSortEntry<TFeatures, TData>,
        rowIdx: number,
      ): unknown => {
        const arr =
          secondaryKeys[k] ??
          (secondaryKeys[k] = new Array<unknown>(len).fill(UNRESOLVED_KEY))
        let val = arr[rowIdx]
        if (val === UNRESOLVED_KEY) {
          val = arr[rowIdx] = resolveKeyValue(
            rows[rowIdx]!,
            entry,
            columnsVersion,
            protoGetValue,
          )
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
