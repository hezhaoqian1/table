export const FILTER_FN_KIND = /* @__PURE__ */ Symbol()

export type BuiltInFilterFnKind =
  | 1 // includesString
  | 2 // includesStringSensitive
  | 3 // inNumberRange
  | 4 // arrHas
  | 5 // equals
  | 6 // equalsString
  | 7 // equalsStringSensitive
  | 8 // arrIncludesSome

export interface BuiltInFilterMeta {
  readonly kind: BuiltInFilterFnKind
  readonly filter: unknown
  readonly resolveDataValue: unknown
  readonly resolveFilterValue: unknown
}
