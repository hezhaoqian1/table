import { SORT_FN_KIND, compareBasic, compareDatetime } from './sortFnKind'
import type { BuiltInSortFnKind, CreatedSortFnMeta } from './sortFnKind'
import type { CreatedSortFn, SortFnDef } from './rowSortingFeature.types'
import type { RowData } from '../../types/type-utils'
import type { TableFeatures } from '../../types/TableFeatures'
import type { Row } from '../../types/Row'

/**
 * Regular expression used to split mixed text and numeric chunks.
 *
 * The alphanumeric sort functions use these chunks for natural sorting of
 * strings like `item2` before `item10`.
 */
export const reSplitAlphaNumeric = /([0-9]+)/gm

/* @__NO_SIDE_EFFECTS__ */
function createSortFn<
  TFeatures extends TableFeatures = any,
  TData extends RowData = any,
>(
  def: SortFnDef<TFeatures, TData>,
  kind: BuiltInSortFnKind | 'custom',
  lowerCase?: boolean,
): CreatedSortFn<TFeatures, TData> {
  const sortFn: CreatedSortFn<TFeatures, TData> = Object.assign(
    <TRowFeatures extends TableFeatures, TRowData extends RowData>(
      rowA: Row<TRowFeatures, TRowData>,
      rowB: Row<TRowFeatures, TRowData>,
      columnId: string,
    ): number => {
      let dataValueA = rowA.getValue(columnId)
      let dataValueB = rowB.getValue(columnId)
      const resolveDataValue = sortFn.resolveDataValue
      if (resolveDataValue) {
        dataValueA = resolveDataValue(dataValueA)
        dataValueB = resolveDataValue(dataValueB)
      }
      // The def's comparator is typed against the factory's TFeatures/TData;
      // the caller's row generics are erased at this boundary.
      return sortFn.sort(
        dataValueA,
        dataValueB,
        rowA as any,
        rowB as any,
        columnId,
      )
    },
    def,
  )
  Object.defineProperty(sortFn, SORT_FN_KIND, {
    value: {
      kind,
      sort: def.sort,
      resolveDataValue: def.resolveDataValue,
      lowerCase,
    } satisfies CreatedSortFnMeta,
  })
  return sortFn
}

/**
 * Builds a `SortFn` from a value-level comparator plus an optional
 * `resolveDataValue` normalizer.
 *
 * The `sort` comparator receives both rows' data values, each already passed
 * through `resolveDataValue` when one is defined. Keeping normalization in the
 * resolver means a variant of an existing sorting function only has to swap
 * the resolver, not re-implement the comparison.
 *
 * The definition is attached to the returned function, so a variant can be
 * created by spreading a built-in sorting function and overriding what
 * differs:
 *
 * ```ts
 * const stripDiacritics = (value: string) =>
 *   value.normalize('NFD').replace(/\p{Diacritic}/gu, '')
 *
 * const alphanumericIgnoreDiacritics = constructSortFn({
 *   ...sortFn_alphanumeric,
 *   resolveDataValue: (value) =>
 *     stripDiacritics(sortFn_alphanumeric.resolveDataValue!(value)),
 * })
 * ```
 */
/* @__NO_SIDE_EFFECTS__ */
export function constructSortFn<
  TFeatures extends TableFeatures = any,
  TData extends RowData = any,
>(def: SortFnDef<TFeatures, TData>): CreatedSortFn<TFeatures, TData> {
  return createSortFn(def, 'custom')
}

/**
 * Sorts rows with the built-in alphanumeric strategy.
 *
 * This comparator returns ascending-order results; descending order is applied by the sorting row model.
 */
export const sortFn_alphanumeric = /* @__PURE__ */ createSortFn(
  {
    resolveDataValue: toLowerString,
    sort: compareAlphanumeric,
  },
  'alphanumeric',
  true,
)

/**
 * Sorts rows with the built-in alphanumeric case sensitive strategy.
 *
 * This comparator returns ascending-order results; descending order is applied by the sorting row model.
 */
export const sortFn_alphanumericCaseSensitive = /* @__PURE__ */ createSortFn(
  {
    resolveDataValue: toString,
    sort: compareAlphanumeric,
  },
  'alphanumeric',
)

// The text sort is more basic (less numeric support)
// but is much faster
/**
 * Sorts rows with the built-in text strategy.
 *
 * This comparator returns ascending-order results; descending order is applied by the sorting row model.
 */
export const sortFn_text = /* @__PURE__ */ createSortFn(
  {
    resolveDataValue: toLowerString,
    sort: compareText,
  },
  'text',
  true,
)

// The text sort is more basic (less numeric support)
// but is much faster
/**
 * Sorts rows with the built-in text case sensitive strategy.
 *
 * This comparator returns ascending-order results; descending order is applied by the sorting row model.
 */
export const sortFn_textCaseSensitive = /* @__PURE__ */ createSortFn(
  {
    resolveDataValue: toString,
    sort: compareText,
  },
  'text',
)

/**
 * Sorts rows with the built-in datetime strategy.
 *
 * This comparator returns ascending-order results; descending order is applied by the sorting row model.
 */
export const sortFn_datetime = /* @__PURE__ */ createSortFn(
  {
    resolveDataValue: toDateSortValue,
    // Can handle nullish values
    // Use > and < because == (and ===) doesn't work with
    // Date objects (would require calling getTime()).
    sort: compareDatetime,
  },
  'datetime',
)

/**
 * Sorts rows with the built-in basic strategy.
 *
 * This comparator returns ascending-order results; descending order is applied by the sorting row model.
 */
export const sortFn_basic = /* @__PURE__ */ createSortFn(
  {
    sort: compareBasic,
  },
  'basic',
)

// Utils

function compareText(a: string, b: string) {
  return a === b ? 0 : a > b ? 1 : -1
}

function toDateSortValue(value: any) {
  return value instanceof Date ? value.getTime() : value
}

function toString(a: any) {
  if (typeof a === 'number') {
    if (isNaN(a) || a === Infinity || a === -Infinity) {
      return ''
    }
    return String(a)
  }
  if (typeof a === 'string') {
    return a
  }
  return ''
}

function toLowerString(a: any) {
  return toString(a).toLowerCase()
}

// Mixed sorting is slow, but very inclusive of many edge cases.
// It handles numbers, mixed alphanumeric combinations, and even
// null, undefined, and Infinity
function compareAlphanumeric(aStr: string, bStr: string) {
  if (aStr === bStr) {
    return 0
  }

  let ai = 0
  let bi = 0
  const aLen = aStr.length
  const bLen = bStr.length

  while (ai < aLen && bi < bLen) {
    let aCode = aStr.charCodeAt(ai)
    let bCode = bStr.charCodeAt(bi)
    const aIsNumeric = isDigit(aCode)
    const bIsNumeric = isDigit(bCode)

    // One is a string chunk, one is a number chunk — the string sorts first
    if (aIsNumeric !== bIsNumeric) {
      return aIsNumeric ? 1 : -1
    }

    // Both are string chunks: compare char-by-char in a single lockstep pass
    if (!aIsNumeric) {
      let aEnded = false
      let bEnded = false
      while (!aEnded && !bEnded) {
        if (aCode !== bCode) {
          return aCode > bCode ? 1 : -1
        }
        ai++
        bi++
        aEnded = ai >= aLen
        if (!aEnded) {
          aCode = aStr.charCodeAt(ai)
          aEnded = isDigit(aCode)
        }
        bEnded = bi >= bLen
        if (!bEnded) {
          bCode = bStr.charCodeAt(bi)
          bEnded = isDigit(bCode)
        }
      }
      if (aEnded !== bEnded) {
        return aEnded ? -1 : 1
      }
      continue
    }

    // Both are numeric chunks: skip leading zeros while finding chunk ends
    let aSigStart = ai
    while (aSigStart < aLen && aStr.charCodeAt(aSigStart) === 48) {
      aSigStart++
    }
    let aEnd = aSigStart
    while (aEnd < aLen && isDigit(aStr.charCodeAt(aEnd))) {
      aEnd++
    }

    let bSigStart = bi
    while (bSigStart < bLen && bStr.charCodeAt(bSigStart) === 48) {
      bSigStart++
    }
    let bEnd = bSigStart
    while (bEnd < bLen && isDigit(bStr.charCodeAt(bEnd))) {
      bEnd++
    }

    const aSigLen = aEnd - aSigStart
    const bSigLen = bEnd - bSigStart

    if (aSigLen !== 0 || bSigLen !== 0) {
      if (aSigLen <= 15 && bSigLen <= 15) {
        if (aSigLen !== bSigLen) {
          return aSigLen > bSigLen ? 1 : -1
        }
        for (let k = 0; k < aSigLen; k++) {
          const ac = aStr.charCodeAt(aSigStart + k)
          const bc = bStr.charCodeAt(bSigStart + k)
          if (ac !== bc) {
            return ac > bc ? 1 : -1
          }
        }
      } else {
        // Preserve parseInt precision-collapse behavior for unusually large chunks.
        const an = parseInt(aStr.slice(ai, aEnd), 10)
        const bn = parseInt(bStr.slice(bi, bEnd), 10)
        if (an > bn) {
          return 1
        }
        if (bn > an) {
          return -1
        }
      }
    }

    ai = aEnd
    bi = bEnd
  }

  // One side is exhausted — compare the counts of remaining non-empty chunks
  return ai < aLen
    ? countRemainingChunks(aStr, ai)
    : bi < bLen
      ? -countRemainingChunks(bStr, bi)
      : 0
}

function isDigit(charCode: number) {
  return charCode >= 48 && charCode <= 57
}

function countRemainingChunks(str: string, start: number) {
  let count = 0
  let index = start
  const len = str.length

  while (index < len) {
    count++
    const isNum = isDigit(str.charCodeAt(index))
    index++
    while (index < len && isDigit(str.charCodeAt(index)) === isNum) {
      index++
    }
  }

  return count
}

// Exports

/**
 * The built-in sorting function registry.
 *
 * Registering this full object opts out of tree-shaking: every built-in
 * sorting function ends up in your bundle. Prefer importing the `sortFn_*`
 * functions you actually use and registering just those in the `sortFns`
 * slot, or passing them directly to the `sortFn` column option.
 *
 * @deprecated Import individual `sortFn_*` functions instead for a smaller
 * bundle. This export still works and is not going away in v9, but built-in
 * name resolution (including `sortFn: 'auto'`) only finds functions you
 * register yourself.
 */
export const sortFns = {
  alphanumeric: sortFn_alphanumeric,
  alphanumericCaseSensitive: sortFn_alphanumericCaseSensitive,
  basic: sortFn_basic,
  datetime: sortFn_datetime,
  text: sortFn_text,
  textCaseSensitive: sortFn_textCaseSensitive,
}

export type BuiltInSortFn = keyof typeof sortFns
