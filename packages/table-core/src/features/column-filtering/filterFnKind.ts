export const FILTER_FN_KIND = /* @__PURE__ */ Symbol()

export interface BuiltInStringFilterMeta {
  readonly caseSensitive: boolean
  readonly filter: unknown
  readonly resolveDataValue: unknown
  readonly resolveFilterValue: unknown
}
