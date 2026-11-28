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

function isNumber(value: unknown): value is number {
  return typeof value === 'number'
}

function isValidDate(value: unknown): value is Date {
  return value instanceof Date && !Number.isNaN(value.getTime())
}

function getRangeKind(value: unknown): 'date' | 'number' | undefined {
  if (isNumber(value)) return 'number'
  if (isValidDate(value)) return 'date'
  return undefined
}

function compareRangeValues(left: RangeValue, right: RangeValue) {
  return toRangeNumber(left) - toRangeNumber(right)
}

/** Comparable representation of a range value; `Date`s compare by time. */
function toRangeNumber(value: RangeValue): number {
  return value instanceof Date ? value.getTime() : value
}

function reduceRange(
  context: AggregationContext<any, any, unknown>,
  mode: 0,
): [RangeValue | undefined, RangeValue | undefined]
function reduceRange(
  context: AggregationContext<any, any, unknown>,
  mode: -1 | 1,
): RangeValue | undefined
function reduceRange(
  context: AggregationContext<any, any, unknown>,
  mode: -1 | 0 | 1,
): RangeValue | [RangeValue | undefined, RangeValue | undefined] | undefined {
  const rows = context.rows
  // 0=none, 1=number, 2=date
  let kind: 0 | 1 | 2 = 0
  let min: RangeValue | undefined
  let max: RangeValue | undefined
  let minNumber = 0
  let maxNumber = 0
  for (let i = 0; i < rows.length; i++) {
    const value = context.getValue(rows[i]!)
    if (typeof value === 'number') {
      if (kind === 0) {
        kind = 1
        min = max = minNumber = maxNumber = value
      } else if (kind === 1) {
        if (mode >= 0 && value - minNumber < 0) min = minNumber = value
        if (mode <= 0 && value - maxNumber > 0) max = maxNumber = value
      }
      continue
    }
    if (isValidDate(value) && kind !== 1) {
      const valueNumber = value.getTime()
      if (kind === 0) {
        kind = 2
        min = max = value
        minNumber = maxNumber = valueNumber
      } else {
        if (mode >= 0 && valueNumber - minNumber < 0) {
          min = value
          minNumber = valueNumber
        }
        if (mode <= 0 && valueNumber - maxNumber > 0) {
          max = value
          maxNumber = valueNumber
        }
      }
    }
  }
  return mode === 0
    ? kind === 0
      ? [undefined, undefined]
      : [min, max]
    : mode > 0
      ? min
      : max
}

function mergeRange(
  subRowResults: ReadonlyArray<RangeValue | undefined>,
  dir: -1 | 1,
): RangeValue | undefined {
  let result: RangeValue | undefined
  let kind: 'date' | 'number' | undefined
  for (let i = 0; i < subRowResults.length; i++) {
    const value = subRowResults[i]
    const valueKind = getRangeKind(value)
    if (!valueKind) continue
    kind ??= valueKind
    if (kind !== valueKind) continue
    if (
      result === undefined ||
      compareRangeValues(value as RangeValue, result) * dir < 0
    ) {
      result = value
    }
  }
  return result
}

function mergeSum(subRowResults: ReadonlyArray<unknown>): number {
  let sum = 0
  for (let i = 0; i < subRowResults.length; i++) {
    const value = subRowResults[i]
    if (isNumber(value)) sum += value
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
export const aggregationFn_sum = /* @__PURE__ */ tagAggFn(
  /* @__PURE__ */ constructAggregationFn<any, any, unknown, number>({
    aggregate: (context) => {
      const rows = context.rows
      let sum = 0
      for (let i = 0; i < rows.length; i++) {
        const value = context.getValue(rows[i]!)
        sum += typeof value === 'number' ? value : 0
      }
      return sum
    },
    merge: ({ subRowResults }) => mergeSum(subRowResults),
  }),
  0,
)

/**
 * Finds the minimum numeric or Date value from the selected rows. Invalid value
 * types are ignored; `NaN` preserves the legacy numeric seeding behavior.
 */
export const aggregationFn_min = /* @__PURE__ */ tagAggFn(
  /* @__PURE__ */ constructAggregationFn<
    any,
    any,
    unknown,
    RangeValue | undefined
  >({
    aggregate: (context) => reduceRange(context, 1),
    merge: ({ subRowResults }) => mergeRange(subRowResults, 1),
  }),
  0,
)

/**
 * Finds the maximum numeric or Date value from the selected rows. Invalid value
 * types are ignored; `NaN` preserves the legacy numeric seeding behavior.
 */
export const aggregationFn_max = /* @__PURE__ */ tagAggFn(
  /* @__PURE__ */ constructAggregationFn<
    any,
    any,
    unknown,
    RangeValue | undefined
  >({
    aggregate: (context) => reduceRange(context, -1),
    merge: ({ subRowResults }) => mergeRange(subRowResults, -1),
  }),
  0,
)

/**
 * Finds the minimum and maximum numeric or Date values from the selected rows.
 * Empty inputs return
 * `[undefined, undefined]`, preserving the previous built-in result shape.
 */
export const aggregationFn_extent = /* @__PURE__ */ tagAggFn(
  /* @__PURE__ */ constructAggregationFn<
    any,
    any,
    unknown,
    [RangeValue | undefined, RangeValue | undefined]
  >({
    aggregate: (context) => reduceRange(context, 0),
    merge: ({ subRowResults }) => {
      let result: [RangeValue | undefined, RangeValue | undefined] = [
        undefined,
        undefined,
      ]
      let kind: 'date' | 'number' | undefined
      for (let i = 0; i < subRowResults.length; i++) {
        const extent: unknown = subRowResults[i]
        if (!Array.isArray(extent)) continue
        const min = extent[0] as unknown
        const max = extent[1] as unknown
        const valueKind = getRangeKind(min)
        if (!valueKind || getRangeKind(max) !== valueKind) continue
        kind ??= valueKind
        if (kind !== valueKind) continue
        if (result[0] === undefined) {
          result = [min as RangeValue, max as RangeValue]
        } else {
          if (compareRangeValues(min as RangeValue, result[0]) < 0) {
            result[0] = min as RangeValue
          }
          if (compareRangeValues(max as RangeValue, result[1]!) > 0) {
            result[1] = max as RangeValue
          }
        }
      }
      return result
    },
  }),
  0,
)

/**
 * Averages number and number-like row values. Nullish and non-numeric values
 * are ignored; other values retain the legacy unary-plus coercion behavior.
 */
export const aggregationFn_mean = /* @__PURE__ */ tagAggFn(
  /* @__PURE__ */ constructAggregationFn<
    any,
    any,
    unknown,
    number | undefined
  >({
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
  }),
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
export const aggregationFn_median = /* @__PURE__ */ tagAggFn(
  /* @__PURE__ */ constructAggregationFn<
    any,
    any,
    unknown,
    number | undefined
  >({
    aggregate: (context) => {
      const rows = context.rows
      if (!rows.length) return undefined
      const values = new Float64Array(rows.length)
      let count = 0
      for (let i = 0; i < rows.length; i++) {
        const value = context.getValue(rows[i]!)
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
  }),
  0,
)

/** Collects distinct row values using JavaScript `Set` semantics. */
export const aggregationFn_unique = /* @__PURE__ */ tagAggFn(
  /* @__PURE__ */ constructAggregationFn<
    any,
    any,
    unknown,
    Array<unknown>
  >({
    aggregate: (context) => Array.from(collectUnique(context)),
  }),
  4,
)

/** Counts distinct row values using JavaScript `Set` semantics. */
export const aggregationFn_uniqueCount = /* @__PURE__ */ tagAggFn(
  /* @__PURE__ */ constructAggregationFn<any, any, unknown, number>({
    aggregate: (context) => collectUnique(context).size,
  }),
  2,
)

/** Counts rows, independently of the column's values. */
export const aggregationFn_count = /* @__PURE__ */ tagAggFn(
  /* @__PURE__ */ constructAggregationFn<any, any, unknown, number>({
    aggregate: ({ rows }) => rows.length,
    merge: ({ subRowResults }) => mergeSum(subRowResults),
  }),
  3,
)

/** Returns the first row's value, including a nullish value. */
export const aggregationFn_first = /* @__PURE__ */ tagAggFn(
  /* @__PURE__ */ constructAggregationFn<any, any, unknown, unknown>({
    aggregate: (context) =>
      context.rows[0] ? context.getValue(context.rows[0]) : undefined,
    merge: ({ subRowResults }) => subRowResults[0],
  }),
  3,
)

/** Returns the last row's value, including a nullish value. */
export const aggregationFn_last = /* @__PURE__ */ tagAggFn(
  /* @__PURE__ */ constructAggregationFn<any, any, unknown, unknown>({
    aggregate: (context) => {
      const row = context.rows[context.rows.length - 1]
      return row ? context.getValue(row) : undefined
    },
    merge: ({ subRowResults }) => subRowResults[subRowResults.length - 1],
  }),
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
