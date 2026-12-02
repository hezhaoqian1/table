export type StockDefaultsProbeResult = {
  cell: unknown
  header: unknown
}

export type CanonicalStockSources = {
  cell: string | undefined
  header: string | undefined
}

let stockDefaultsProbe: (() => StockDefaultsProbeResult) | undefined
let canonicalSources: CanonicalStockSources | undefined

const stockCellGetContextMap = /* @__PURE__ */ new WeakMap<object, unknown>()
const stockHeaderGetContextMap = /* @__PURE__ */ new WeakMap<object, unknown>()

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
 * Internal registration hook invoked lazily by `useTable` so standalone
 * `@tanstack/react-table/flex-render` imports carry zero `@tanstack/table-core`
 * runtime dependencies while `useTable` tables retain the verified stock
 * default renderer fast path inside `<FlexRender>`.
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
    }
  }
  return canonicalSources
}

function trackStockProtoGetContext(
  table: object,
  propKey: '_cellPrototype' | '_headerPrototype',
  targetMap: WeakMap<object, unknown>,
): void {
  if (propKey in table) {
    return
  }

  Object.defineProperty(table, propKey, {
    configurable: true,
    enumerable: false,
    get: () => undefined,
    set(proto: unknown) {
      Object.defineProperty(table, propKey, {
        value: proto,
        writable: true,
        enumerable: true,
        configurable: true,
      })

      if (
        !proto ||
        typeof proto !== 'object' ||
        'getContext' in proto
      ) {
        return
      }

      let stockFn: unknown
      let latestVal: unknown
      let writes = 0

      Object.defineProperty(proto, 'getContext', {
        configurable: true,
        enumerable: true,
        get() {
          Object.defineProperty(proto, 'getContext', {
            value: latestVal,
            writable: true,
            enumerable: true,
            configurable: true,
          })
          if (writes === 1 && typeof stockFn === 'function') {
            targetMap.set(table, stockFn)
          }
          return latestVal
        },
        set(val: unknown) {
          writes++
          if (writes === 1) {
            stockFn = val
          }
          latestVal = val
        },
      })
    },
  })
}

export function trackStockCellGetContext(table: object): void {
  trackStockProtoGetContext(table, '_cellPrototype', stockCellGetContextMap)
}

export function trackStockHeaderGetContext(table: object): void {
  trackStockProtoGetContext(table, '_headerPrototype', stockHeaderGetContextMap)
}

export function getStockCellGetContext(table: unknown): unknown {
  return table && typeof table === 'object'
    ? stockCellGetContextMap.get(table)
    : undefined
}

export function getStockHeaderGetContext(table: unknown): unknown {
  return table && typeof table === 'object'
    ? stockHeaderGetContextMap.get(table)
    : undefined
}
