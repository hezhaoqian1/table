export interface StockDefaultsProbeResult {
  cell: unknown
  header: unknown
  plainAccessor: unknown
}

export interface CanonicalStockSources {
  cell: string | undefined
  header: string | undefined
  plainAccessor: string | undefined
}

export interface PlainColumnCacheEntry {
  col: unknown
  fn: unknown
  rawKey: unknown
  key: string | undefined
}

export interface TableStockTracker {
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
let canonicalSources: CanonicalStockSources | null = null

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

export function registerStockDefaultsProbe(
  probe: () => StockDefaultsProbeResult,
): void {
  if (!stockDefaultsProbe) {
    stockDefaultsProbe = probe
  }
}

export function getCanonicalStockSources(): CanonicalStockSources | undefined {
  if (canonicalSources !== null) {
    return canonicalSources
  }
  if (!stockDefaultsProbe) {
    return undefined
  }
  try {
    const probed = stockDefaultsProbe()
    canonicalSources = {
      cell: tryFnSource(probed.cell),
      header: tryFnSource(probed.header),
      plainAccessor: tryFnSource(probed.plainAccessor),
    }
    return canonicalSources
  } catch {
    return undefined
  }
}

export function createTableStockTracker(): TableStockTracker {
  return {
    cellGetContext: undefined,
    cellRenderValue: undefined,
    cellGetValue: undefined,
    headerGetContext: undefined,
    rowGetValue: undefined,
    tableGetColumn: undefined,
    cachedColumns: undefined,
    cachedDefaultColumn: undefined,
    plainById: Object.create(null) as TableStockTracker['plainById'],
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
  return typeof table === 'object' && table !== null
    ? tableStockTrackers.get(table)
    : undefined
}
