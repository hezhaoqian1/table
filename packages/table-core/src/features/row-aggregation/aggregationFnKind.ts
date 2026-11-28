export const AGG_FN_KIND = /* @__PURE__ */ Symbol()

// 0=linear scan built-ins (sum/min/max/extent/median), 1=mean, 2=uniqueCount, 3=O(1) (count/first/last), 4=unique
export type BuiltInAggFnKind = 0 | 1 | 2 | 3 | 4

export interface BuiltInAggFnMeta {
  readonly kind: BuiltInAggFnKind
  readonly aggregate: unknown
  readonly merge?: unknown
}

export function toMeanNumber(value: unknown): number {
  if (value == null) return Number.NaN
  if (typeof value === 'number') return value
  try {
    return +(value as string | boolean | Date)
  } catch {
    return Number.NaN
  }
}
