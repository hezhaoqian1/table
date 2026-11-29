import { FILTER_FN_KIND } from './filterFnKind'
import type { BuiltInFilterFnKind, BuiltInFilterMeta } from './filterFnKind'
import type {
  CreatedFilterFn,
  ExtractFilterMeta,
  FilterFnDef,
} from './columnFilteringFeature.types'
import type { RowData } from '../../types/type-utils'
import type { TableFeatures } from '../../types/TableFeatures'
import type { Row } from '../../types/Row'

/**
 * Builds a `FilterFn` from a value-level comparator plus optional resolvers.
 *
 * The `filter` comparator receives the row's data value (already passed
 * through `resolveDataValue` when one is defined) and the filter value
 * (already passed through `resolveFilterValue` by the table). Keeping
 * normalization in the resolvers means a variant of an existing filter
 * function only has to swap the resolvers, not re-implement the comparison.
 *
 * The definition is attached to the returned function, so a variant can be
 * created by spreading a built-in filter function and overriding what differs:
 *
 * ```ts
 * const normalize = (value: unknown) =>
 *   String(value ?? '')
 *     .toLowerCase()
 *     .normalize('NFD')
 *     .replace(/\p{Diacritic}/gu, '')
 *
 * const includesStringIgnoreDiacritics = constructFilterFn({
 *   ...filterFn_includesString,
 *   resolveFilterValue: normalize,
 *   resolveDataValue: normalize,
 * })
 * ```
 *
 * Note: the table applies `resolveFilterValue` once per filter before any rows
 * are tested. When calling a filter function directly (outside of a table),
 * apply it yourself: `fn(row, columnId, fn.resolveFilterValue?.(value) ?? value)`.
 */
/* @__NO_SIDE_EFFECTS__ */
export function constructFilterFn<
  TFeatures extends TableFeatures = any,
  TData extends RowData = any,
>(def: FilterFnDef<TFeatures, TData>): CreatedFilterFn<TFeatures, TData> {
  const filterFn: CreatedFilterFn<TFeatures, TData> = Object.assign(
    <TRowFeatures extends TableFeatures, TRowData extends RowData>(
      row: Row<TRowFeatures, TRowData>,
      columnId: string,
      filterValue: any,
      addMeta?: (meta: ExtractFilterMeta<TRowFeatures>) => void,
    ): boolean => {
      const rawValue = row.getValue(columnId)
      const dataValue = filterFn.resolveDataValue
        ? filterFn.resolveDataValue(rawValue)
        : rawValue
      // The def's comparator is typed against the factory's TFeatures/TData;
      // the caller's row generics are erased at this boundary.
      return filterFn.filter(
        dataValue,
        filterValue,
        row as any,
        columnId,
        addMeta as any,
      )
    },
    def,
  )
  return filterFn
}

// Basic filters

/**
 * Keeps rows whose column value is strictly equal to the filter value.
 *
 * Uses JavaScript `===` comparison and auto-removes empty filter values.
 */
export const filterFn_equals = /* @__PURE__ */ tagFilterFn(
  /* @__PURE__ */ constructFilterFn({
    filter: (dataValue, filterValue) => dataValue === filterValue,
    autoRemove: (val: any) => testFalsy(val),
  }),
  5,
)

/**
 * Keeps rows whose column value is loosely equal to the filter value.
 *
 * Uses JavaScript `==` comparison and auto-removes empty filter values. This is
 * useful for matching string input against numeric row values.
 */
export const filterFn_weakEquals = /* @__PURE__ */ constructFilterFn({
  filter: (dataValue, filterValue) => dataValue == filterValue,
  autoRemove: (val: any) => testFalsy(val),
})

/* @__NO_SIDE_EFFECTS__ */
function tagFilterFn<T extends CreatedFilterFn<any, any>>(
  filterFn: T,
  kind: BuiltInFilterFnKind,
): T {
  Object.defineProperty(filterFn, FILTER_FN_KIND, {
    value: {
      kind,
      filter: filterFn.filter,
      resolveDataValue: filterFn.resolveDataValue,
      resolveFilterValue: filterFn.resolveFilterValue,
    } satisfies BuiltInFilterMeta,
  })
  return filterFn
}

// String filters

/**
 * Keeps rows whose stringified column value includes the filter text.
 *
 * Matching is case-sensitive and empty filter values are auto-removed.
 */
export const filterFn_includesStringSensitive = /* @__PURE__ */ tagFilterFn(
  /* @__PURE__ */ constructFilterFn({
    filter: (dataValue, filterValue) =>
      Boolean(dataValue?.includes(filterValue)),
    autoRemove: (val: any) => testFalsy(val),
    resolveFilterValue: (val: any) => String(val),
    resolveDataValue: (val: any) => (val == null ? undefined : String(val)),
  }),
  2,
)

/**
 * Keeps rows whose stringified column value includes the filter text.
 *
 * Both values are lowercased before comparison, and empty filter values are
 * auto-removed.
 */
export const filterFn_includesString = /* @__PURE__ */ tagFilterFn(
  /* @__PURE__ */ constructFilterFn({
    filter: (dataValue, filterValue) =>
      Boolean(dataValue?.includes(filterValue)),
    autoRemove: (val: any) => testFalsy(val),
    resolveFilterValue: (val: any) => String(val).toLowerCase(),
    resolveDataValue: (val: any) =>
      val == null ? undefined : String(val).toLowerCase(),
  }),
  1,
)

/**
 * Keeps rows whose stringified column value equals the filter text.
 *
 * Both values are lowercased before comparison, and empty filter values are
 * auto-removed.
 */
export const filterFn_equalsString = /* @__PURE__ */ tagFilterFn(
  /* @__PURE__ */ constructFilterFn({
    filter: (dataValue, filterValue) => dataValue === filterValue,
    autoRemove: (val: any) => testFalsy(val),
    resolveFilterValue: (val: any) => String(val).toLowerCase(),
    resolveDataValue: (val: any) =>
      val == null ? undefined : String(val).toLowerCase(),
  }),
  6,
)

/**
 * Keeps rows whose stringified column value exactly equals the filter text.
 *
 * Matching is case-sensitive and empty filter values are auto-removed.
 */
export const filterFn_equalsStringSensitive = /* @__PURE__ */ tagFilterFn(
  /* @__PURE__ */ constructFilterFn({
    filter: (dataValue, filterValue) => dataValue === filterValue,
    autoRemove: (val: any) => testFalsy(val),
    resolveFilterValue: (val: any) => String(val),
    resolveDataValue: (val: any) => (val == null ? undefined : String(val)),
  }),
  7,
)

/**
 * Keeps rows whose stringified column value starts with the filter text.
 *
 * Both values are lowercased before comparison, and empty filter values are
 * auto-removed.
 */
export const filterFn_startsWith = /* @__PURE__ */ constructFilterFn({
  filter: (dataValue, filterValue) =>
    Boolean(dataValue?.startsWith(filterValue)),
  autoRemove: (val: any) => testFalsy(val),
  resolveFilterValue: (val: any) => String(val).toLowerCase(),
  resolveDataValue: (val: any) =>
    val == null ? undefined : String(val).toLowerCase(),
})

/**
 * Keeps rows whose stringified column value ends with the filter text.
 *
 * Both values are lowercased before comparison, and empty filter values are
 * auto-removed.
 */
export const filterFn_endsWith = /* @__PURE__ */ constructFilterFn({
  filter: (dataValue, filterValue) => Boolean(dataValue?.endsWith(filterValue)),
  autoRemove: (val: any) => testFalsy(val),
  resolveFilterValue: (val: any) => String(val).toLowerCase(),
  resolveDataValue: (val: any) =>
    val == null ? undefined : String(val).toLowerCase(),
})

// Blank filters

/**
 * Keeps rows whose column value is empty.
 *
 * A value is empty when it is nullish or stringifies to whitespace only. The
 * filter value acts as an on/off flag: `false` and blank values are
 * auto-removed.
 */
export const filterFn_empty = /* @__PURE__ */ constructFilterFn({
  filter: (dataValue) => testValueEmpty(dataValue),
  autoRemove: (val: any) => testFalsy(val) || val === false,
})

/**
 * Keeps rows whose column value is not empty.
 *
 * A value is empty when it is nullish or stringifies to whitespace only. The
 * filter value acts as an on/off flag: `false` and blank values are
 * auto-removed.
 */
export const filterFn_notEmpty = /* @__PURE__ */ constructFilterFn({
  filter: (dataValue) => !testValueEmpty(dataValue),
  autoRemove: (val: any) => testFalsy(val) || val === false,
})

// Number filters

/**
 * Keeps rows whose value is greater than the filter value.
 *
 * Numeric values are compared numerically when both sides can be coerced to
 * numbers; otherwise normalized strings are compared.
 */
export const filterFn_greaterThan = /* @__PURE__ */ constructFilterFn({
  filter: (dataValue, filterValue) =>
    compareGreaterThan(dataValue, filterValue),
  autoRemove: (val: any) => testFalsy(val),
})

/**
 * Keeps rows whose value is greater than or equal to the filter value.
 *
 * Delegates to the built-in greater-than and strict-equality comparisons.
 */
export const filterFn_greaterThanOrEqualTo = /* @__PURE__ */ constructFilterFn({
  filter: (dataValue, filterValue) =>
    compareGreaterThanOrEqualTo(dataValue, filterValue),
  autoRemove: (val: any) => testFalsy(val),
})

/**
 * Keeps rows whose value is less than the filter value.
 *
 * This is implemented as the inverse of greater-than-or-equal comparison.
 */
export const filterFn_lessThan = /* @__PURE__ */ constructFilterFn({
  filter: (dataValue, filterValue) =>
    !compareGreaterThanOrEqualTo(dataValue, filterValue),
  autoRemove: (val: any) => testFalsy(val),
})

/**
 * Keeps rows whose value is less than or equal to the filter value.
 *
 * This is implemented as the inverse of greater-than comparison.
 */
export const filterFn_lessThanOrEqualTo = /* @__PURE__ */ constructFilterFn({
  filter: (dataValue, filterValue) =>
    !compareGreaterThan(dataValue, filterValue),
  autoRemove: (val: any) => testFalsy(val),
})

// Range filters

/**
 * Keeps rows whose value falls between an exclusive min/max pair.
 *
 * Blank range endpoints are treated as open-ended.
 */
export const filterFn_between = /* @__PURE__ */ constructFilterFn({
  filter: (dataValue, filterValues: [unknown, unknown]) =>
    compareBetween(dataValue, filterValues, false),
  autoRemove: (val: any) =>
    testFalsy(val) ||
    (Array.isArray(val) && testFalsy(val[0]) && testFalsy(val[1])),
})

/**
 * Keeps rows whose value falls between an inclusive min/max pair.
 *
 * Blank range endpoints are treated as open-ended.
 */
export const filterFn_betweenInclusive = /* @__PURE__ */ constructFilterFn({
  filter: (dataValue, filterValues: [unknown, unknown]) =>
    compareBetween(dataValue, filterValues, true),
  autoRemove: (val: any) =>
    testFalsy(val) ||
    (Array.isArray(val) && testFalsy(val[0]) && testFalsy(val[1])),
})

/**
 * Keeps rows whose numeric value is inside an inclusive `[min, max]` range.
 *
 * Filter values are normalized so blank endpoints become open-ended and
 * reversed endpoints are swapped. Only real numbers can fall inside the
 * range: non-numeric row values (`null`, `undefined`, strings, booleans)
 * never match.
 */
export const filterFn_inNumberRange = /* @__PURE__ */ tagFilterFn(
  /* @__PURE__ */ constructFilterFn({
    filter: (dataValue: number, filterValue: [number, number]) => {
      // Guard against non-numeric values: JavaScript's loose relational
      // coercion would otherwise let values such as `null`, `''` and booleans
      // slip into a numeric range (`null >= 0 && null <= 20` is true)
      if (
        typeof dataValue !== 'number' ||
        Number.isNaN(dataValue) ||
        !Array.isArray(filterValue)
      ) {
        return false
      }
      const [min, max] = filterValue
      return dataValue >= min && dataValue <= max
    },
    resolveFilterValue: (val: unknown) => resolveRange(val, parseNumberEndpoint),
    autoRemove: (val: any) =>
      testFalsy(val) ||
      (Array.isArray(val) && testFalsy(val[0]) && testFalsy(val[1])),
  }),
  3,
)

// Date filters

/**
 * Keeps rows whose date value is inside an inclusive `[min, max]` date range.
 *
 * Row values and range endpoints may be `Date` objects, timestamps, or
 * parseable date strings. Blank or invalid endpoints become open-ended and
 * reversed endpoints are swapped. Rows without a valid date never match.
 */
export const filterFn_inDateRange = /* @__PURE__ */ constructFilterFn({
  filter: (dataValue: number, filterValue: [number, number]) => {
    if (!Array.isArray(filterValue)) {
      return false
    }
    const [min, max] = filterValue
    return dataValue >= min && dataValue <= max
  },
  resolveFilterValue: (val: unknown) => resolveRange(val, toDateTimestamp),
  resolveDataValue: (val: any) => toDateTimestamp(val),
  autoRemove: (val: any) =>
    testFalsy(val) ||
    (Array.isArray(val) && testFalsy(val[0]) && testFalsy(val[1])),
})

// Array filters

/**
 * Keeps rows whose scalar column value equals at least one filter value.
 */
export const filterFn_arrHas = /* @__PURE__ */ tagFilterFn(
  /* @__PURE__ */ constructFilterFn({
    filter: (dataValue, filterValue: Array<unknown>) => {
      for (let i = 0; i < filterValue.length; i++) {
        if (dataValue === filterValue[i]) {
          return true
        }
      }
      return false
    },
    autoRemove: (val: any) => testFalsy(val) || !val?.length,
  }),
  4,
)

/**
 * Keeps rows whose array or string column value includes at least one filter value.
 */
export const filterFn_arrIncludes = /* @__PURE__ */ constructFilterFn({
  filter: (dataValue, filterValue: Array<unknown>) => {
    if (typeof dataValue !== 'string' && !Array.isArray(dataValue)) {
      return false
    }

    for (let i = 0; i < filterValue.length; i++) {
      if (dataValue.includes(filterValue[i] as any)) {
        return true
      }
    }
    return false
  },
  autoRemove: (val: any) => testFalsy(val) || !val?.length,
})

/**
 * Keeps rows whose array column value includes every filter value.
 */
export const filterFn_arrIncludesAll = /* @__PURE__ */ constructFilterFn({
  filter: (dataValue, filterValue: Array<unknown>) => {
    if (!Array.isArray(dataValue)) return false
    for (let i = 0; i < filterValue.length; i++) {
      if (!dataValue.includes(filterValue[i])) {
        return false
      }
    }
    return true
  },
  autoRemove: (val: any) => testFalsy(val) || !val?.length,
})

/**
 * Keeps rows whose array column value includes at least one filter value.
 */
export const filterFn_arrIncludesSome = /* @__PURE__ */ tagFilterFn(
  /* @__PURE__ */ constructFilterFn({
    filter: (dataValue, filterValue: Array<unknown>) => {
      if (!Array.isArray(dataValue)) return false
      for (let i = 0; i < filterValue.length; i++) {
        if (dataValue.includes(filterValue[i])) {
          return true
        }
      }
      return false
    },
    autoRemove: (val: any) => testFalsy(val) || !val?.length,
  }),
  8,
)

// Export

/**
 * The built-in filter function registry.
 *
 * Registering this full object opts out of tree-shaking: every built-in
 * filter function ends up in your bundle. Prefer importing the `filterFn_*`
 * functions you actually use and registering just those in the `filterFns`
 * slot, or passing them directly to the `filterFn` column option.
 *
 * @deprecated Import individual `filterFn_*` functions instead for a smaller
 * bundle. This export still works and is not going away in v9, but built-in
 * name resolution (including `filterFn: 'auto'`) only finds functions you
 * register yourself.
 */
export const filterFns = {
  arrIncludes: filterFn_arrIncludes,
  arrIncludesAll: filterFn_arrIncludesAll,
  arrHas: filterFn_arrHas,
  arrIncludesSome: filterFn_arrIncludesSome,
  between: filterFn_between,
  betweenInclusive: filterFn_betweenInclusive,
  empty: filterFn_empty,
  endsWith: filterFn_endsWith,
  equals: filterFn_equals,
  equalsString: filterFn_equalsString,
  equalsStringSensitive: filterFn_equalsStringSensitive,
  inDateRange: filterFn_inDateRange,
  inNumberRange: filterFn_inNumberRange,
  includesString: filterFn_includesString,
  includesStringSensitive: filterFn_includesStringSensitive,
  notEmpty: filterFn_notEmpty,
  startsWith: filterFn_startsWith,
  weakEquals: filterFn_weakEquals,
}

export type BuiltInFilterFn = keyof typeof filterFns

// Utils

function testFalsy(val: any) {
  return val === undefined || val === null || val === ''
}

function testValueEmpty(dataValue: any) {
  return dataValue == null || String(dataValue).trim() === ''
}

function toNumberSafe(val: unknown): number {
  return typeof val === 'symbol' ? NaN : Number(val)
}

function parseNumberEndpoint(val: unknown): number {
  if (typeof val === 'number') return val
  if (val == null || typeof val === 'symbol') return NaN
  return parseFloat(String(val))
}

function resolveRange(
  val: unknown,
  parse: (v: unknown) => number,
): readonly [number, number] {
  if (!Array.isArray(val)) {
    return [Infinity, -Infinity] as const
  }
  const parsedMin = parse(val[0])
  const parsedMax = parse(val[1])
  let min = Number.isNaN(parsedMin) ? -Infinity : parsedMin
  let max = Number.isNaN(parsedMax) ? Infinity : parsedMax
  if (min > max) {
    const temp = min
    min = max
    max = temp
  }
  return [min, max] as const
}

function toDateTimestamp(value: any): number {
  if (value instanceof Date) {
    return value.getTime()
  }
  if (typeof value === 'number') {
    return value
  }
  // Guard nullish, blank, and symbol values explicitly: `new Date(null)` is
  // the epoch, not an invalid date, and `new Date(Symbol())` throws.
  if (value == null || value === '' || typeof value === 'symbol') {
    return NaN
  }
  return new Date(value).getTime()
}

function compareGreaterThan(dataValue: any, filterValue: any): boolean {
  const numericDataValue = dataValue == null ? 0 : toNumberSafe(dataValue)
  const numericFilterValue = toNumberSafe(filterValue)

  if (!isNaN(numericFilterValue) && !isNaN(numericDataValue)) {
    return numericDataValue > numericFilterValue
  }

  const stringDataValue = String(dataValue ?? '')
    .toLowerCase()
    .trim()
  const stringFilterValue = String(filterValue).toLowerCase().trim()
  return stringDataValue > stringFilterValue
}

function compareGreaterThanOrEqualTo(dataValue: any, filterValue: any) {
  return dataValue === filterValue || compareGreaterThan(dataValue, filterValue)
}

function compareBetween(
  dataValue: any,
  filterValues: [unknown, unknown],
  inclusive: boolean,
): boolean {
  if (!Array.isArray(filterValues)) {
    return false
  }
  const min = filterValues[0]
  const hasMin = !testFalsy(min)
  if (hasMin) {
    const passesMin = inclusive
      ? compareGreaterThanOrEqualTo(dataValue, min)
      : compareGreaterThan(dataValue, min)
    if (!passesMin) {
      return false
    }
  }

  const max = filterValues[1]
  if (testFalsy(max)) {
    return true
  }

  if (hasMin) {
    const numericMin = toNumberSafe(min)
    const numericMax = toNumberSafe(max)
    if (!isNaN(numericMin) && !isNaN(numericMax) && numericMin > numericMax) {
      return true
    }
  }

  return inclusive
    ? !compareGreaterThan(dataValue, max)
    : !compareGreaterThanOrEqualTo(dataValue, max)
}
