import { makeObjectMap } from '../../utils'
import {
  checkPlainRows,
  getGroupedRowRawRows,
  isGroupedGetValue,
  readRowPlainOrCachedValue,
} from '../../core/internalCache'
import { createSortedRowModelWith } from './createSortedRowModelWith'
import type { ResolvedSortEntry } from './createSortedRowModelWith'
import type { TableFeatures } from '../../types/TableFeatures'
import type { RowModel } from '../../core/row-models/coreRowModelsFeature.types'
import type { Table } from '../../types/Table'
import type { Row } from '../../types/Row'
import type { RowData } from '../../types/type-utils'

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
  if (
    isGroupedGetValue(row0.getValue) ||
    getGroupedRowRawRows(row0) ||
    row0.subRows.length
  ) {
    return undefined
  }

  const plainIds: Array<string> = []
  const orig0 = row0.original as Record<string, unknown> | null | undefined
  for (let s = 0; s < sortCount; s++) {
    const col = resolvedSorting[s]!
    const bk = col[5]
    if (!bk) return undefined
    if (col[1] !== undefined) {
      plainIds.push(col[0])
      // Conservative O(1) first-row bailout before any O(N) scan or typed-array allocation
      const v0 = orig0?.[col[1]]
      if (
        bk < 3
          ? typeof v0 !== 'string'
          : (bk === 4 ? v0 !== undefined : v0 != null) &&
            (bk === 3
              ? typeof v0 !== 'string' && !(typeof v0 === 'number' && v0 === v0)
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
  const counts = new Uint32Array(2048)
  let keys: Uint32Array<ArrayBuffer> | undefined
  let src: Uint32Array<ArrayBuffer> | undefined
  let dst: Uint32Array<ArrayBuffer> | undefined
  let nKeys: Uint32Array<ArrayBuffer> | undefined
  let dv: DataView | undefined

  // LSD radix from least-significant sort column to primary so ties stay stable
  for (let s = sortCount - 1; s >= 0; s--) {
    const col = resolvedSorting[s]!
    const bk = col[5]!
    const isDate = bk === 4
    const dir = col[2]
    const uo = col[3]
    const pk = allPlain ? col[1] : undefined
    keys ??= new Uint32Array(len)
    let minU = 0xffffffff
    let maxU = 0
    let dict: Record<string, number> | undefined
    const unique: Array<string> = []
    let hasNullish = false
    let twoWords = false

    for (let i = 0; i < len; i++) {
      const row = rows[i]!
      const raw =
        pk !== undefined
          ? (row.original as Record<string, unknown> | null | undefined)?.[pk]
          : readRowPlainOrCachedValue(
              row,
              col[0],
              col[1],
              columnsVersion,
              protoGetValue,
            )
      if (i === 0 && !dict && !isDate && !twoWords && typeof raw === 'string') {
        dict = makeObjectMap()
      }
      if (dict) {
        if (typeof raw !== 'string') return undefined
        let id = dict[raw]
        if (id === undefined) {
          id = unique.length
          if (id === 2048) return undefined
          dict[raw] = id
          unique.push(col[6] ? raw.toLowerCase() : raw)
        }
        keys[i] = id
      } else {
        if (bk < 3) return undefined
        let u: number
        if (raw == null) {
          const asNull = raw === null || uo === 0
          if (isDate && asNull) return undefined
          hasNullish = true
          u = asNull ? 1 : uo * dir < 0 ? 0 : 0xffffffff
          if (twoWords) nKeys![i] = 0
        } else {
          const num = isDate
            ? raw instanceof Date
              ? raw.getTime()
              : NaN
            : typeof raw === 'number'
              ? raw
              : NaN
          if (num !== num) return undefined
          if (!twoWords && !isDate && (num | 0) === num) {
            u = (num ^ 0x80000000) >>> 0
          } else {
            if (!twoWords) {
              twoWords = true
              nKeys ??= new Uint32Array(len)
              dv ??= new DataView(new ArrayBuffer(8))
              if (i > 0) {
                i = -1
                minU = 0xffffffff
                maxU = 0
                hasNullish = false
                continue
              }
            }
            dv!.setFloat64(0, num || 0)
            const hi = dv!.getUint32(0)
            const mask = hi >> 31
            nKeys![i] = (dv!.getUint32(4) ^ mask) >>> 0
            u = (hi ^ (mask | 0x80000000)) >>> 0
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
        unique[a] === unique[b]
          ? 0
          : (col[7] as (x: unknown, y: unknown) => number)(unique[a], unique[b])
      order.sort(cmpAsc)
      const rank = new Uint32Array(k)
      let r = 0
      for (let i = 0; i < k; i++) {
        if (i > 0 && cmpAsc(order[i - 1]!, order[i]!) !== 0) r++
        rank[order[i]!] = r
      }
      minU = 0
      maxU = r
      if (r > 0) {
        for (let i = 0; i < len; i++) keys[i] = rank[keys[i]!]!
      }
    } else if (hasNullish) {
      if (minU <= maxU && (minU < 2 || maxU > 0xfffffffd)) return undefined
      minU = 0
      maxU = 0xffffffff
    }

    for (let p = twoWords ? 0 : 1; p < 2; p++) {
      const arr = p ? keys : nKeys!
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
          for (let i = dir > 0 ? 0 : bEnd - 1; i >>> 0 < bEnd; i += dir) {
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
  return createSortedRowModelWith(tryFastFlatSort)
}
