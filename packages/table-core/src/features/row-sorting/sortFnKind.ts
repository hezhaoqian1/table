export const SORT_FN_KIND = /* @__PURE__ */ Symbol()

// 1=alphanumeric, 2=text, 3=basic, 4=datetime
export type BuiltInSortFnKind = 1 | 2 | 3 | 4

export interface CreatedSortFnMeta {
  readonly kind: BuiltInSortFnKind | 0
  readonly sort: unknown
  readonly resolveDataValue: unknown
  readonly lowerCase?: boolean
}

function basicTypeRank(type: string): number {
  return type === 'boolean'
    ? 0
    : type === 'number' || type === 'bigint'
      ? 1
      : type === 'string'
        ? 2
        : type === 'object'
          ? 3
          : 4
}

export function compareBasic(a: unknown, b: unknown): number {
  if (a === b) {
    return 0
  }

  // Hot paths for homogeneous numbers and strings
  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a)) return Number.isNaN(b) ? 0 : 1
    if (Number.isNaN(b)) return -1
    return a > b ? 1 : -1
  }
  if (typeof a === 'string' && typeof b === 'string') {
    return a > b ? 1 : -1
  }

  // Strict weak ordering for NaN, nullish, and Symbol values (never throws on Symbol)
  if (Number.isNaN(a)) return 1
  if (Number.isNaN(b)) return -1

  if (a == null || b == null) {
    return a == null && b == null ? 0 : a == null ? -1 : 1
  }

  const aType = typeof a
  const bType = typeof b
  if (aType === 'symbol' || bType === 'symbol') {
    return aType === bType ? 0 : aType === 'symbol' ? 1 : -1
  }

  const aRank = basicTypeRank(aType)
  const bRank = basicTypeRank(bType)
  if (aRank !== bRank) {
    return aRank > bRank ? 1 : -1
  }

  if (aType === 'boolean') {
    return (a as boolean) ? 1 : -1
  }

  const aDate = a instanceof Date
  const bDate = b instanceof Date
  if (aDate || bDate) {
    if (!aDate || !bDate) return aDate ? -1 : 1
    const at = a.getTime()
    const bt = b.getTime()
    if (Number.isNaN(at)) return Number.isNaN(bt) ? 0 : 1
    if (Number.isNaN(bt)) return -1
    return at > bt ? 1 : at < bt ? -1 : 0
  }

  try {
    const ca = a as number | string
    const cb = b as number | string
    return ca > cb ? 1 : ca < cb ? -1 : 0
  } catch {
    return 0
  }
}

export function compareDatetime(a: unknown, b: unknown): number {
  const aSym = typeof a === 'symbol'
  const bSym = typeof b === 'symbol'
  if (aSym || bSym) {
    return aSym === bSym ? 0 : aSym ? 1 : -1
  }
  // Preserves upstream relational semantics including invalid dates
  // (`sortFn_datetime(new Date(NaN), 1000) === 0`, pinned by sortFns.test.ts),
  // while guarding against null-prototype or throwing `[Symbol.toPrimitive]` objects.
  try {
    const ca = a as number | string | Date
    const cb = b as number | string | Date
    return ca > cb ? 1 : ca < cb ? -1 : 0
  } catch {
    return 0
  }
}
