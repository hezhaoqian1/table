import { AGG_FN_KIND, toMeanNumber } from './aggregationFnKind'
import type { BuiltInAggFnKind, BuiltInAggFnMeta } from './aggregationFnKind'
import type {
  AggregationContext,
  AggregationFnDef,
} from './rowAggregationFeature.types'
import type { RowData } from '../../types/type-utils'
import type { TableFeatures } from '../../types/TableFeatures'

/* @__NO_SIDE_EFFECTS__ */
function tagAggFn<
  TDef extends AggregationFnDef<any, any, any, any>,
>(definition: TDef, kind: BuiltInAggFnKind): TDef {
  Object.defineProperty(definition, AGG_FN_KIND, {
    value: {
      kind,
      aggregate: definition.aggregate,
      merge: definition.merge,
    } satisfies BuiltInAggFnMeta,
  })
  return definition
}

/**
 * Creates a typed context-based aggregation definition for a column or
 * aggregation-function registry.
 */
/* @__NO_SIDE_EFFECTS__ */
export function constructAggregationFn<
  TFeatures extends TableFeatures = any,
  TData extends RowData = any,
  TValue = unknown,
  TResult = unknown,
>(
  definition: AggregationFnDef<TFeatures, TData, TValue, TResult>,
): AggregationFnDef<TFeatures, TData, TValue, TResult> {
  return definition
}

type RangeValue = Date | number

function getRangeKind(value: unknown): 0 | 1 | 2 {
  return typeof value === 'number'
    ? 1
    : value instanceof Date && !Number.isNaN(value.getTime())
      ? 2
      : 0
}

/** Comparable representation of a range value; `Date`s compare by time. */
function toRangeNumber(value: RangeValue): number {
  return value instanceof Date ? value.getTime() : value
}

function reduceRange(
  context: AggregationContext<any, any, unknown>,
  mode: -1 | 0 | 1,
  key?: string,
  origs?: ReadonlyArray<unknown>,
): RangeValue | [RangeValue | undefined, RangeValue | undefined] | undefined {
  const rows = context.rows
  let min: RangeValue | undefined
  let max: RangeValue | undefined
  let minNumber = 0
  let maxNumber = 0
  if (key !== undefined && origs && origs.length) {
    const v0 = (origs[0] as Record<string, unknown> | null | undefined)?.[key]
    if (typeof v0 === 'number') {
      let lo = v0
      let hi = v0
      if (mode > 0) {
        for (let i = 1; i < origs.length; i++) {
          const v = (origs[i] as Record<string, unknown> | null | undefined)?.[
            key
          ]
          if (typeof v === 'number' && v < lo) lo = v
        }
        return lo
      }
      if (mode < 0) {
        for (let i = 1; i < origs.length; i++) {
          const v = (origs[i] as Record<string, unknown> | null | undefined)?.[
            key
          ]
          if (typeof v === 'number' && v > hi) hi = v
        }
        return hi
      }
      for (let i = 1; i < origs.length; i++) {
        const v = (origs[i] as Record<string, unknown> | null | undefined)?.[key]
        if (typeof v === 'number') {
          if (v < lo) lo = v
          if (v > hi) hi = v
        }
      }
      return [lo, hi]
    }
    if (v0 instanceof Date) {
      const t0 = v0.getTime()
      if (!Number.isNaN(t0)) {
        min = max = v0
        minNumber = maxNumber = t0
        for (let i = 1; i < origs.length; i++) {
          const v = (origs[i] as Record<string, unknown> | null | undefined)?.[
            key
          ]
          if (v instanceof Date) {
            const t = v.getTime()
            if (t < minNumber) {
              min = v
              minNumber = t
            }
            if (t > maxNumber) {
              max = v
              maxNumber = t
            }
          }
        }
        return mode === 0 ? [min, max] : mode > 0 ? min : max
      }
    }
  }
  // 0=none, 1=number, 2=date
  let kind: 0 | 1 | 2 = 0
  for (let i = 0; i < rows.length; i++) {
    const value =
      key !== undefined && origs
        ? (origs[i] as Record<string, unknown> | null | undefined)?.[key]
        : context.getValue(rows[i]!)
    let vk: 0 | 1 | 2 = 0
    let vn = 0
    if (typeof value === 'number') {
      vk = 1
      vn = value
    } else if (kind !== 1 && value instanceof Date) {
      vn = value.getTime()
      if (Number.isNaN(vn)) continue
      vk = 2
    } else {
      continue
    }
    if (kind === 0) {
      kind = vk
      min = max = value
      minNumber = maxNumber = vn
    } else if (kind === vk) {
      if (vn < minNumber) {
        min = value
        minNumber = vn
      }
      if (vn > maxNumber) {
        max = value
        maxNumber = vn
      }
    }
  }
  return mode === 0 ? [min, max] : mode > 0 ? min : max
}

function mergeRange(
  subRowResults: ReadonlyArray<unknown>,
  mode: -1 | 0 | 1,
): RangeValue | [RangeValue | undefined, RangeValue | undefined] | undefined {
  let lo: RangeValue | undefined
  let hi: RangeValue | undefined
  let kind: 0 | 1 | 2 = 0
  for (let i = 0; i < subRowResults.length; i++) {
    const item = subRowResults[i]
    let a: unknown = item
    let b: unknown = item
    if (mode === 0) {
      if (!Array.isArray(item)) continue
      a = item[0]
      b = item[1]
    }
    const vk = getRangeKind(a)
    if (!vk || (mode === 0 && getRangeKind(b) !== vk)) continue
    kind ||= vk
    if (kind !== vk) continue
    if (lo === undefined) {
      lo = a as RangeValue
      hi = b as RangeValue
    } else {
      if (toRangeNumber(a as RangeValue) < toRangeNumber(lo)) {
        lo = a as RangeValue
      }
      if (toRangeNumber(b as RangeValue) > toRangeNumber(hi!)) {
        hi = b as RangeValue
      }
    }
  }
  return mode === 0 ? [lo, hi] : mode > 0 ? lo : hi
}

/* @__NO_SIDE_EFFECTS__ */
function makeRangeAggFn<TResult>(
  mode: -1 | 0 | 1,
): AggregationFnDef<any, any, unknown, TResult> {
  return tagAggFn<AggregationFnDef<any, any, unknown, TResult>>(
    {
      aggregate: (
        context: AggregationContext<any, any, unknown>,
        key?: string,
        origs?: ReadonlyArray<unknown>,
      ) => reduceRange(context, mode, key, origs) as TResult,
      merge: ({ subRowResults }) => mergeRange(subRowResults, mode) as TResult,
    },
    0,
  )
}

function mergeSum(subRowResults: ReadonlyArray<unknown>): number {
  let sum = 0
  for (let i = 0; i < subRowResults.length; i++) {
    const value = subRowResults[i]
    if (typeof value === 'number') sum += value
  }
  return sum
}

function collectUnique(
  context: AggregationContext<any, any, unknown>,
): Set<unknown> {
  const rows = context.rows
  const values = new Set<unknown>()
  for (let i = 0; i < rows.length; i++) {
    values.add(context.getValue(rows[i]!))
  }
  return values
}

/**
 * Sums numeric selected-row values. Non-number values contribute zero. As in
 * the previous API, `NaN` is a number and therefore propagates through the sum.
 */
export const aggregationFn_sum = /* @__PURE__ */ tagAggFn<
  AggregationFnDef<any, any, unknown, number>
>(
  {
    aggregate: (
      context: AggregationContext<any, any, unknown>,
      key?: string,
      origs?: ReadonlyArray<unknown>,
    ) => {
      const rows = context.rows
      let sum = 0
      for (let i = 0; i < rows.length; i++) {
        const value =
          key !== undefined && origs
            ? (origs[i] as Record<string, unknown> | null | undefined)?.[key]
            : context.getValue(rows[i]!)
        sum += typeof value === 'number' ? value : 0
      }
      return sum
    },
    merge: ({ subRowResults }) => mergeSum(subRowResults),
  },
  0,
)

/**
 * Finds the minimum numeric or Date value from the selected rows. Invalid value
 * types are ignored; `NaN` preserves the legacy numeric seeding behavior.
 */
export const aggregationFn_min = /* @__PURE__ */ makeRangeAggFn<
  RangeValue | undefined
>(1)

/**
 * Finds the maximum numeric or Date value from the selected rows. Invalid value
 * types are ignored; `NaN` preserves the legacy numeric seeding behavior.
 */
export const aggregationFn_max = /* @__PURE__ */ makeRangeAggFn<
  RangeValue | undefined
>(-1)

/**
 * Finds the minimum and maximum numeric or Date values from the selected rows.
 * Empty inputs return
 * `[undefined, undefined]`, preserving the previous built-in result shape.
 */
export const aggregationFn_extent = /* @__PURE__ */ makeRangeAggFn<
  [RangeValue | undefined, RangeValue | undefined]
>(0)

/**
 * Averages number and number-like row values. Nullish and non-numeric values
 * are ignored; other values retain the legacy unary-plus coercion behavior.
 */
export const aggregationFn_mean = /* @__PURE__ */ tagAggFn<
  AggregationFnDef<any, any, unknown, number | undefined>
>(
  {
    aggregate: (context) => {
      const rows = context.rows
      let count = 0
      let sum = 0
      for (let i = 0; i < rows.length; i++) {
        const numberValue = toMeanNumber(context.getValue(rows[i]!))
        if (!Number.isNaN(numberValue)) {
          count++
          sum += numberValue
        }
      }
      return count ? sum / count : undefined
    },
  },
  1,
)

function quickselect(arr: Float64Array, right: number, k: number): void {
  let lo = 0
  let hi = right
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    const a = arr[lo]!
    const b = arr[mid]!
    const c = arr[hi]!
    const pivot =
      a < b ? (b < c ? b : a < c ? c : a) : a < c ? a : b < c ? c : b
    let lt = lo
    let i = lo
    let gt = hi
    while (i <= gt) {
      const v = arr[i]!
      if (v < pivot) {
        arr[i++] = arr[lt]!
        arr[lt++] = v
      } else if (v > pivot) {
        arr[i] = arr[gt]!
        arr[gt--] = v
      } else {
        i++
      }
    }
    if (k < lt) hi = lt - 1
    else if (k > gt) lo = gt + 1
    else return
  }
}

/**
 * Computes the median of the numeric row values. Non-numeric values are
 * ignored, matching the `sum`/`min`/`max`/`mean` aggregations. Returns
 * `undefined` when no numeric values remain.
 */
export const aggregationFn_median = /* @__PURE__ */ tagAggFn<
  AggregationFnDef<any, any, unknown, number | undefined>
>(
  {
    aggregate: (
      context: AggregationContext<any, any, unknown>,
      key?: string,
      origs?: ReadonlyArray<unknown>,
    ) => {
      const rows = context.rows
      const len = rows.length
      if (!len) return undefined
      if (key !== undefined && origs && len >= 256) {
        const hist = new Uint32Array(256)
        let count = 0
        let i = 0
        for (; i < len; i++) {
          const v = (origs[i] as Record<string, unknown> | null | undefined)?.[
            key
          ]
          if (typeof v === 'number' && !Number.isNaN(v)) {
            if ((v & 255) !== v || (!v && 1 / v < 0)) break
            hist[v]!++
            count++
          }
        }
        if (i === len) {
          if (!count) return undefined
          const mid = count >> 1
          const even = !(count & 1)
          let acc = 0
          let prev = 0
          for (let b = 0; b < 256; b++) {
            const next = acc + hist[b]!
            if (even && acc < mid && next >= mid) prev = b
            acc = next
            if (acc > mid) return even ? (prev + b) / 2 : b
          }
        }
      }
      const values = new Float64Array(len)
      let count = 0
      for (let i = 0; i < len; i++) {
        const value =
          key !== undefined && origs
            ? (origs[i] as Record<string, unknown> | null | undefined)?.[key]
            : context.getValue(rows[i]!)
        if (typeof value === 'number' && !Number.isNaN(value)) {
          values[count++] = value
        }
      }
      if (!count) return undefined
      const mid = count >> 1
      quickselect(values, count - 1, mid)
      if (count & 1) return values[mid]
      let maxLeft = values[0]!
      for (let i = 1; i < mid; i++) {
        const v = values[i]!
        if (v > maxLeft) maxLeft = v
      }
      return (maxLeft + values[mid]!) / 2
    },
  },
  0,
)

/** Collects distinct row values using JavaScript `Set` semantics. */
export const aggregationFn_unique = /* @__PURE__ */ tagAggFn<
  AggregationFnDef<any, any, unknown, Array<unknown>>
>(
  {
    aggregate: (context) => Array.from(collectUnique(context)),
  },
  4,
)

/** Counts distinct row values using JavaScript `Set` semantics. */
export const aggregationFn_uniqueCount = /* @__PURE__ */ tagAggFn<
  AggregationFnDef<any, any, unknown, number>
>(
  {
    aggregate: (context) => collectUnique(context).size,
  },
  2,
)

/** Counts rows, independently of the column's values. */
export const aggregationFn_count = /* @__PURE__ */ tagAggFn<
  AggregationFnDef<any, any, unknown, number>
>(
  {
    aggregate: ({ rows }) => rows.length,
    merge: ({ subRowResults }) => mergeSum(subRowResults),
  },
  3,
)

/** Returns the first row's value, including a nullish value. */
export const aggregationFn_first = /* @__PURE__ */ tagAggFn<
  AggregationFnDef<any, any, unknown, unknown>
>(
  {
    aggregate: (context) =>
      context.rows[0] ? context.getValue(context.rows[0]) : undefined,
    merge: ({ subRowResults }) => subRowResults[0],
  },
  3,
)

/** Returns the last row's value, including a nullish value. */
export const aggregationFn_last = /* @__PURE__ */ tagAggFn<
  AggregationFnDef<any, any, unknown, unknown>
>(
  {
    aggregate: (context) => {
      const row = context.rows[context.rows.length - 1]
      return row ? context.getValue(row) : undefined
    },
    merge: ({ subRowResults }) => subRowResults[subRowResults.length - 1],
  },
  3,
)

/**
 * Full built-in registry. Register individual definitions for tree-shaking.
 *
 * @deprecated Import individual `aggregationFn_*` definitions instead for a
 * smaller bundle. This registry remains available for compatibility.
 */
export const aggregationFns = {
  sum: aggregationFn_sum,
  min: aggregationFn_min,
  max: aggregationFn_max,
  extent: aggregationFn_extent,
  mean: aggregationFn_mean,
  median: aggregationFn_median,
  unique: aggregationFn_unique,
  uniqueCount: aggregationFn_uniqueCount,
  count: aggregationFn_count,
  first: aggregationFn_first,
  last: aggregationFn_last,
}

export type BuiltInAggregationFn = keyof typeof aggregationFns
