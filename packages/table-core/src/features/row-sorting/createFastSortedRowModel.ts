import { hasOwn, makeObjectMap } from '../../utils'
import {
  checkPlainRows,
  getGroupedRowRawRows,
  isGroupedGetValue,
  readRowPlainOrCachedValue,
} from '../../core/internalCache'
import {
  createSortedRowModelWith,
  encodeFloat64Key,
} from './createSortedRowModelWith'
import type { ResolvedSortEntry } from './createSortedRowModelWith'
import type { TableFeatures } from '../../types/TableFeatures'
import type { RowModel } from '../../core/row-models/coreRowModelsFeature.types'
import type { Table } from '../../types/Table'
import type { Row } from '../../types/Row'
import type { RowData } from '../../types/type-utils'

function sortStringOrder(
  arr: ReadonlyArray<string>,
  cmp: (a: unknown, b: unknown) => number,
  mult: number,
): Array<number> {
  const k = arr.length
  const ord = new Array<number>(k)
  for (let i = 0; i < k; i++) ord[i] = i
  ord.sort((a, b) => (arr[a] === arr[b] ? 0 : cmp(arr[a], arr[b]) * mult))
  return ord
}

function shrinkAsciiLcp(
  s: string,
  s0: string,
  lcp: number,
  lc: boolean,
): number {
  if (s.length < lcp) lcp = s.length
  for (let k = 0; k < lcp; k++) {
    let c = s.charCodeAt(k)
    if (lc && c >= 65 && c <= 90) c += 32
    let c0 = s0.charCodeAt(k)
    if (lc && c0 >= 65 && c0 <= 90) c0 += 32
    if (c !== c0) return k
  }
  return lcp
}

/**
 * Encodes up to 8 order-preserving ASCII/numeric prefix bytes (starting after
 * the precomputed shared ASCII longest common prefix `lcp`) into two big-endian
 * `Uint32` words.
 *
 * Returns `undefined` as soon as any non-ASCII code unit (`>= 128`) is seen in
 * the scanned prefix, or if every row maps to the exact same 8-byte key (zero
 * radix distinguishing power), so sorting falls back cleanly without altering
 * order or wasting tie-break allocations.
 */
function encodeAsciiPrefix(
  strs: ReadonlyArray<string>,
  lcp: number,
  keys: Uint32Array<ArrayBuffer>,
  nKeys: Uint32Array<ArrayBuffer>,
  dv: DataView,
  isAlpha: boolean,
  lc: boolean,
): readonly [number, number, number, number] | undefined {
  const len = strs.length
  const buf = new Uint8Array(dv.buffer)
  const s0 = strs[0]!

  // In alphanumeric mode, a shared prefix may span complete leading numeric
  // chunks (e.g. `2024-01-15T`), provided we snap back out of any trailing
  // partial digit run so the next numeric chunk stays intact.
  if (isAlpha) {
    while (lcp > 0) {
      const prev = s0.charCodeAt(lcp - 1)
      if (prev < 48 || prev > 57) break
      lcp--
    }
  }

  let minU = 0xffffffff
  let maxU = 0
  let minN = 0xffffffff
  let maxN = 0

  for (let i = 0; i < len; i++) {
    const s = strs[i]!
    const sl = s.length
    buf.fill(0)
    let b = 0
    let p = lcp
    while (b < 8 && p < sl) {
      let c = s.charCodeAt(p)
      if (c >= 128) return undefined
      if (lc && c >= 65 && c <= 90) c += 32
      if (isAlpha && c >= 48 && c <= 57) {
        // In compareAlphanumeric: a leading number chunk sorts AFTER strings
        // (255 > max ASCII 129); an interior transition to digits ends the
        // current string chunk so it sorts BEFORE any longer string chunk
        // (1 < min char 2) and AFTER end-of-string (0).
        buf[b++] = p ? 1 : 255
        if (b < 8) {
          let num = c - 48
          while (++p < sl) {
            const d = s.charCodeAt(p)
            if (d < 48 || d > 57) break
            if (num < 16777215) num = Math.min(16777215, num * 10 + (d - 48))
          }
          // Order-preserving variable-width unsigned integer encoding:
          // 0..253 -> 1 B; 254..65535 -> 0xfe + 2 B; 65536..16777215 -> 0xff + 3 B.
          // Keeps compact fields (e.g. HH:MM:SS) in 2 B/chunk so 8 B spans full timestamps.
          const rem = 8 - b
          if (num < 254) {
            buf[b++] = num
            continue
          }
          if (rem < 3) {
            buf[b++] = 254
            break
          }
          if (num < 65536) {
            buf[b++] = 254
            buf[b++] = num >>> 8
            buf[b++] = num & 255
            continue
          }
          buf[b++] = 255
          if (rem < 4) break
          buf[b++] = (num >>> 16) & 255
          buf[b++] = (num >>> 8) & 255
          buf[b++] = num & 255
          if (num === 16777215) break
          continue
        }
        break
      }
      buf[b++] = c + 2
      p++
    }
    const w0 = dv.getUint32(0)
    const w1 = dv.getUint32(4)
    keys[i] = w0
    nKeys[i] = w1
    if (w0 < minU) minU = w0
    if (w0 > maxU) maxU = w0
    if (w1 < minN) minN = w1
    if (w1 > maxN) maxN = w1
  }

  if (minU === maxU && minN === maxN) return undefined
  return [minU, maxU, minN, maxN]
}

function refineStringTieRuns(
  src: Uint32Array<ArrayBuffer>,
  keys: Uint32Array<ArrayBuffer>,
  nKeys: Uint32Array<ArrayBuffer>,
  strs: ReadonlyArray<string>,
  cmp: (a: unknown, b: unknown) => number,
  dir: 1 | -1,
  lc: boolean,
): void {
  const len = src.length
  for (let i = 0; i < len; ) {
    const first = src[i]!
    const h0 = keys[first]!
    const l0 = nKeys[first]!
    const firstStr = strs[first]!
    let diff = false
    let j = i + 1
    while (j < len) {
      const idx = src[j]!
      if (keys[idx]! !== h0 || nKeys[idx]! !== l0) break
      if (strs[idx]! !== firstStr) diff = true
      j++
    }
    const span = j - i
    if (diff) {
      if (span === 2) {
        const ia = first
        const ib = src[i + 1]!
        const sa = lc ? firstStr.toLowerCase() : firstStr
        const sb = lc ? strs[ib]!.toLowerCase() : strs[ib]!
        if (sa !== sb && cmp(sa, sb) * dir > 0) {
          src[i] = ib
          src[i + 1] = ia
        }
      } else {
        const sub = src.slice(i, j)
        const vals = new Array<string>(span)
        for (let t = 0; t < span; t++) {
          const s = strs[sub[t]!]!
          vals[t] = lc ? s.toLowerCase() : s
        }
        const ord = sortStringOrder(vals, cmp, dir)
        for (let t = 0; t < span; t++) src[i + t] = sub[ord[t]!]!
      }
    }
    i = j
  }
}

function tryFastFlatSortWithAsciiPrefix<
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

  if (resolvedSorting.some((col) => !col[5])) return undefined

  const plainIds: Array<string> = []
  const v0s = new Array<unknown>(sortCount)
  const row0Plain =
    protoGetValue !== undefined &&
    row0.getValue === protoGetValue &&
    !hasOwn(row0, '_valuesCache')
  const orig0 = row0.original as Record<string, unknown> | null | undefined
  for (let s = 0; s < sortCount; s++) {
    const col = resolvedSorting[s]!
    const bk = col[5]!
    if (col[1] !== undefined) {
      plainIds.push(col[0])
      if (row0Plain) {
        // Conservative O(1) first-row bailout before any O(N) scan or typed-array allocation
        const v0 = orig0?.[col[1]]
        v0s[s] = v0
        if (
          bk < 3
            ? typeof v0 !== 'string'
            : bk === 4
              ? v0 !== undefined && !(v0 instanceof Date)
              : v0 != null &&
                typeof v0 !== 'string' &&
                !(typeof v0 === 'number' && v0 === v0)
        ) {
          return undefined
        }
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
    const lc = col[6]
    const pk = allPlain ? col[1] : undefined
    keys ??= new Uint32Array(len)
    let minU = 0xffffffff
    let maxU = 0
    let minN = 0
    let maxN = 0xffffffff
    let dict: Record<string, number> | undefined
    const unique: Array<string> = []
    let strs: Array<string> | undefined
    let lcp = 0
    let s0 = ''
    let hasNullish = false
    let twoWords = false

    for (let i = 0; i < len; i++) {
      const row = rows[i]!
      const raw =
        i === 0 && row0Plain && col[1] !== undefined
          ? v0s[s]
          : pk !== undefined
            ? (row.original as Record<string, unknown> | null | undefined)?.[pk]
            : readRowPlainOrCachedValue(
                row,
                col[0],
                col[1],
                columnsVersion,
                protoGetValue,
              )
      if (
        i === 0 &&
        !dict &&
        !strs &&
        !isDate &&
        !twoWords &&
        typeof raw === 'string'
      ) {
        dict = makeObjectMap()
      }
      if (strs || dict) {
        if (typeof raw !== 'string') return undefined
        if (strs) {
          if (lcp) lcp = shrinkAsciiLcp(raw, s0, lcp, lc)
          if (raw.length > lcp && raw.charCodeAt(lcp) >= 128) return undefined
          strs[i] = raw
        } else {
          let id = dict![raw]
          if (id === undefined) {
            id = unique.length
            if (id === 2048) {
              // Compute shared ASCII LCP over the first 2,048 distinct values
              // before allocating `strs`, bailing immediately on non-ASCII prefixes.
              s0 = unique[0]!
              lcp = s0.length
              for (let k = 0; k < lcp; k++) {
                if (s0.charCodeAt(k) >= 128) {
                  lcp = k
                  break
                }
              }
              for (let u = 1; u < 2048 && lcp; u++) {
                lcp = shrinkAsciiLcp(unique[u]!, s0, lcp, lc)
              }
              if (lcp) lcp = shrinkAsciiLcp(raw, s0, lcp, lc)
              for (let u = 0; u < 2048; u++) {
                const us = unique[u]!
                if (us.length > lcp && us.charCodeAt(lcp) >= 128) {
                  return undefined
                }
              }
              if (raw.length > lcp && raw.charCodeAt(lcp) >= 128) {
                return undefined
              }
              // Overflow from low-cardinality dictionary into ASCII prefix radix
              // without re-reading rows (preserves stateful getter semantics).
              strs = new Array<string>(len)
              for (let j = 0; j < i; j++) strs[j] = unique[keys[j]!]!
              strs[i] = raw
              dict = undefined
              continue
            }
            dict![raw] = id
            unique.push(raw)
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
                if (
                  hasNullish &&
                  minU <= maxU &&
                  (minU < 2 || maxU > 0xfffffffd)
                ) {
                  return undefined
                }
                for (let j = 0; j < i; j++) {
                  const kj = keys[j]!
                  if (hasNullish && (kj < 2 || kj === 0xffffffff)) nKeys[j] = 0
                  else
                    keys[j] = encodeFloat64Key(
                      dv,
                      (kj ^ 0x80000000) | 0,
                      nKeys,
                      j,
                    )
                }
                minU = 2
                maxU = 0xfffffffd
              }
            }
            u = encodeFloat64Key(dv!, num, nKeys!, i)
          }
          if (u < minU) minU = u
          if (u > maxU) maxU = u
        }
        keys[i] = u
      }
    }

    const cmp = col[7] as (a: unknown, b: unknown) => number

    if (strs) {
      twoWords = true
      nKeys ??= new Uint32Array(len)
      dv ??= new DataView(new ArrayBuffer(8))
      const bounds = encodeAsciiPrefix(strs, lcp, keys, nKeys, dv, bk === 1, lc)
      if (!bounds) return undefined
      ;[minU, maxU, minN, maxN] = bounds
    } else if (dict) {
      const k = unique.length
      if (lc) for (let i = 0; i < k; i++) unique[i] = unique[i]!.toLowerCase()
      const order = sortStringOrder(unique, cmp, 1)
      const rank = new Uint32Array(k)
      let r = 0
      for (let i = 0; i < k; i++) {
        if (
          i > 0 &&
          unique[order[i - 1]!] !== unique[order[i]!] &&
          cmp(unique[order[i - 1]!], unique[order[i]!]) !== 0
        ) {
          r++
        }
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
      const loB = p ? minU : minN
      const hiB = p ? maxU : maxN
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

    if (strs) {
      if (!src) {
        src = new Uint32Array(len)
        for (let i = 0; i < len; i++) src[i] = i
      }
      refineStringTieRuns(src, keys, nKeys!, strs, cmp, dir, lc)
    }
  }

  if (!src) return rows.slice()
  const out = new Array<Row<TFeatures, TData>>(len)
  for (let i = 0; i < len; i++) out[i] = rows[src[i]!]!
  return out
}

/**
 * Creates a memoized sorted row model factory with an opt-in high-cardinality
 * ASCII prefix radix fast path (`@tanstack/table-core/fast-sort`).
 *
 * Drop-in replacement for `createSortedRowModel()` that keeps the default
 * `@tanstack/table-core` entry point free of extra bundle bytes while
 * accelerating large (`> 2,048` unique values) ASCII string sorts for built-in
 * `alphanumeric`, `alphanumericCaseSensitive`, `text`, `textCaseSensitive`,
 * and `basic` sorting functions. Non-ASCII prefixes, custom `sortFn`s, grouped
 * rows, and sub-rows fall back automatically with exact order parity.
 */
export function createFastSortedRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData = any,
>(): (table: Table<TFeatures, TData>) => () => RowModel<TFeatures, TData> {
  return createSortedRowModelWith(tryFastFlatSortWithAsciiPrefix)
}
