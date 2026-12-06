export type StockDefaultsProbeResult = {
  cell: unknown
  header: unknown
  plainAccessor?: unknown
}

export type CanonicalStockSources = {
  cell: string | undefined
  header: string | undefined
  plainAccessor: string | undefined
}

export type PlainColumnCacheEntry = {
  col: object
  fn: unknown
  rawKey: unknown
  key: string | undefined
}

export type TableStockTracker = {
  cellGetContext: unknown
  cellRenderValue: unknown
  cellGetValue: unknown
  headerGetContext: unknown
  rowGetValue: unknown
  tableGetColumn: unknown
  cachedColumns: unknown
  cachedDefaultColumn: unknown
  plainById: Record<string, PlainColumnCacheEntry | undefined>
}

let stockDefaultsProbe: (() => StockDefaultsProbeResult) | undefined
let canonicalSources: CanonicalStockSources | undefined

const tableStockTrackers = /* @__PURE__ */ new WeakMap<
  object,
  TableStockTracker
>()

export function tryFnSource(fn: unknown): string | undefined {
  if (typeof fn !== 'function') {
    return undefined
  }
  try {
    return Function.prototype.toString.call(fn)
  } catch {
    return undefined
  }
}

/**
 * Internal registration hook invoked lazily by `TableController` so standalone
 * `@tanstack/lit-table/flex-render` imports carry zero `@tanstack/table-core`
 * runtime dependencies while `TableController` tables retain the verified stock
 * default renderer fast path inside `FlexRender`.
 */
export function registerStockDefaultsProbe(
  probe: () => StockDefaultsProbeResult,
): void {
  if (!stockDefaultsProbe) {
    stockDefaultsProbe = probe
  }
}

export function getCanonicalStockSources(): CanonicalStockSources | undefined {
  if (!canonicalSources) {
    if (!stockDefaultsProbe) {
      return undefined
    }
    const probed = stockDefaultsProbe()
    canonicalSources = {
      cell: tryFnSource(probed.cell),
      header: tryFnSource(probed.header),
      plainAccessor: tryFnSource(probed.plainAccessor),
    }
  }
  return canonicalSources
}

export const UNSET_STOCK_METHOD = /* @__PURE__ */ Symbol()

export function createTableStockTracker(): TableStockTracker {
  return {
    cellGetContext: UNSET_STOCK_METHOD,
    cellRenderValue: UNSET_STOCK_METHOD,
    cellGetValue: UNSET_STOCK_METHOD,
    headerGetContext: UNSET_STOCK_METHOD,
    rowGetValue: UNSET_STOCK_METHOD,
    tableGetColumn: UNSET_STOCK_METHOD,
    cachedColumns: undefined,
    cachedDefaultColumn: undefined,
    plainById: Object.create(null) as Record<
      string,
      PlainColumnCacheEntry | undefined
    >,
  }
}

export function bindTableStockTracker(
  table: object,
  tracker: TableStockTracker,
): void {
  tableStockTrackers.set(table, tracker)
}

export function getTableStockTracker(
  table: unknown,
): TableStockTracker | undefined {
  return table && typeof table === 'object'
    ? tableStockTrackers.get(table)
    : undefined
}
