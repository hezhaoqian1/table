import { untracked } from '@angular/core'
import {
  getCanonicalStockSources,
  getTableStockTracker,
  tryFnSource,
} from '../stockDefaultsProbe'
import type {
  CanonicalStockSources,
  TableStockTracker,
} from '../stockDefaultsProbe'

export const FALLBACK_TO_RENDERER = /* @__PURE__ */ Symbol(
  'flexRenderFallback',
)

const hasOwn = Object.prototype.hasOwnProperty

const FN_CUSTOM = 0
const FN_STOCK_CELL = 1
const FN_STOCK_HEADER = 2
const FN_STOCK_PLAIN_ACCESSOR = 3

type StockFnKind = 0 | 1 | 2 | 3
type UnknownFn = (...args: ReadonlyArray<never>) => unknown

const stockFnCache = /* @__PURE__ */ new WeakMap<UnknownFn, StockFnKind>()

// Stock default cell/header arrows capture zero free variables (no table ref),
// so these 1-slot MRU references never pin any table instance in memory.
let lastStockCell: unknown
let lastStockHeader: unknown

function classifyFn(fn: UnknownFn, sources: CanonicalStockSources): StockFnKind {
  let kind = stockFnCache.get(fn)
  if (kind === undefined) {
    const src = tryFnSource(fn)
    if (src === undefined) {
      kind = FN_CUSTOM
    } else if (sources.cell !== undefined && src === sources.cell) {
      kind = FN_STOCK_CELL
      lastStockCell = fn
    } else if (sources.header !== undefined && src === sources.header) {
      kind = FN_STOCK_HEADER
      lastStockHeader = fn
    } else if (
      sources.plainAccessor !== undefined &&
      src === sources.plainAccessor
    ) {
      kind = FN_STOCK_PLAIN_ACCESSOR
    } else {
      kind = FN_CUSTOM
    }
    stockFnCache.set(fn, kind)
  }
  return kind
}

function isStockCellFn(fn: UnknownFn): boolean {
  if (fn === lastStockCell) {
    return true
  }
  const sources = getCanonicalStockSources()
  return sources !== undefined && classifyFn(fn, sources) === FN_STOCK_CELL
}

function isStockHeaderFn(fn: UnknownFn): boolean {
  if (fn === lastStockHeader) {
    return true
  }
  const sources = getCanonicalStockSources()
  return sources !== undefined && classifyFn(fn, sources) === FN_STOCK_HEADER
}

function isStockPlainAccessorFn(fn: UnknownFn): boolean {
  const cached = stockFnCache.get(fn)
  if (cached !== undefined) {
    return cached === FN_STOCK_PLAIN_ACCESSOR
  }
  const sources = getCanonicalStockSources()
  return (
    sources !== undefined &&
    classifyFn(fn, sources) === FN_STOCK_PLAIN_ACCESSOR
  )
}

function formatDefaultCellValue(
  value: unknown,
): string | number | null | typeof FALLBACK_TO_RENDERER {
  if (value === null || value === undefined) {
    return null
  }
  if (typeof value === 'string') {
    return value
  }
  const formatted: unknown =
    (value as { toString?: () => unknown }).toString?.() ?? null
  if (
    formatted === null ||
    formatted === undefined ||
    typeof formatted === 'string' ||
    typeof formatted === 'number'
  ) {
    return formatted ?? null
  }
  return FALLBACK_TO_RENDERER
}

function renderStockDefaultHeader(resolvedColumnDef: {
  accessorKey?: unknown
  accessorFn?: unknown
  id?: unknown
}): unknown {
  if (resolvedColumnDef.accessorKey) {
    return resolvedColumnDef.accessorKey
  }
  if (resolvedColumnDef.accessorFn) {
    return resolvedColumnDef.id
  }
  return null
}

function computePlainAccessorKey(
  tracker: TableStockTracker,
  table: {
    getColumn: (id: string) => unknown
  },
  col: {
    id: string
    accessorFn?: unknown
    columnDef: { accessorKey?: unknown; accessorFn?: unknown }
  },
): string | undefined {
  if (table.getColumn(col.id) !== col) {
    return undefined
  }
  const def = col.columnDef
  const rawKey = def.accessorKey
  const fn = col.accessorFn
  if (
    typeof rawKey === 'string' &&
    !rawKey.includes('.') &&
    !def.accessorFn &&
    typeof fn === 'function' &&
    isStockPlainAccessorFn(fn as UnknownFn)
  ) {
    tracker.plainById[col.id] = { col, fn, rawKey, key: rawKey }
    return rawKey
  }

  tracker.plainById[col.id] = { col, fn, rawKey, key: undefined }
  return undefined
}

export function tryResolveFastCell(
  comp: unknown,
  cell: {
    getContext: unknown
    table?: unknown
  },
): string | number | null | typeof FALLBACK_TO_RENDERER {
  if (comp === null || comp === undefined) {
    return null
  }
  if (typeof comp === 'string' || typeof comp === 'number') {
    return comp
  }
  if (typeof comp !== 'function') {
    return FALLBACK_TO_RENDERER
  }
  if (comp !== lastStockCell && !isStockCellFn(comp as UnknownFn)) {
    return FALLBACK_TO_RENDERER
  }

  const tracker = getTableStockTracker(cell.table)
  if (tracker === undefined || tracker.cellGetContext !== cell.getContext) {
    return FALLBACK_TO_RENDERER
  }

  const internalCell = cell as unknown as {
    renderValue: () => unknown
    getValue: unknown
    row: {
      original?: unknown
      getValue?: unknown
      _valuesCache?: Record<string, unknown> | null
    }
    table: {
      options: {
        columns?: unknown
        defaultColumn?: unknown
        renderFallbackValue?: unknown
      }
      getColumn: (id: string) => unknown
    }
    column: {
      id: string
      accessorFn?: unknown
      columnDef: { accessorKey?: unknown; accessorFn?: unknown }
    }
  }
  const row = internalCell.row
  const table = internalCell.table

  if (
    tracker.cellRenderValue === internalCell.renderValue &&
    tracker.cellGetValue === internalCell.getValue &&
    tracker.rowGetValue === row.getValue &&
    tracker.tableGetColumn === table.getColumn
  ) {
    const col = internalCell.column
    // Read `table.options` untracked for the internal `plainById` column
    // cache check so thousands of mounted cells never subscribe to
    // `optionsStore`. When a cell falls back to `renderFallbackValue`,
    // `table.options.renderFallbackValue` is read tracked below so reactive
    // fallback changes still propagate.
    const plainKey = untracked(() => {
      const tableOptions = table.options
      const curColumns = tableOptions.columns
      const curDefaultColumn = tableOptions.defaultColumn
      if (
        tracker.cachedColumns === curColumns &&
        tracker.cachedDefaultColumn === curDefaultColumn
      ) {
        const cached = tracker.plainById[col.id]
        if (cached !== undefined) {
          if (cached.col === col) {
            if (
              cached.fn === col.accessorFn &&
              cached.rawKey === col.columnDef.accessorKey
            ) {
              return cached.key
            }
            return computePlainAccessorKey(tracker, table, col)
          }
          return undefined
        }
        return computePlainAccessorKey(tracker, table, col)
      }
      tracker.cachedColumns = curColumns
      tracker.cachedDefaultColumn = curDefaultColumn
      tracker.plainById = Object.create(
        null,
      ) as TableStockTracker['plainById']
      return computePlainAccessorKey(tracker, table, col)
    })

    if (plainKey !== undefined) {
      const vc = hasOwn.call(row, '_valuesCache')
        ? row._valuesCache
        : undefined
      if (!vc || !hasOwn.call(vc, col.id)) {
        const raw = (
          row.original as Record<string, unknown> | null | undefined
        )?.[plainKey]
        if (typeof raw === 'string') {
          return raw
        }
        return formatDefaultCellValue(
          raw ?? table.options.renderFallbackValue,
        )
      }
    }
  }

  return formatDefaultCellValue(internalCell.renderValue())
}

export function tryResolveFastHeader(
  comp: unknown,
  header: {
    getContext: unknown
    column: {
      table?: unknown
      columnDef: {
        accessorKey?: unknown
        accessorFn?: unknown
        id?: unknown
      }
    }
  },
): string | number | null | typeof FALLBACK_TO_RENDERER {
  if (comp === null || comp === undefined) {
    return null
  }
  if (typeof comp === 'string' || typeof comp === 'number') {
    return comp
  }
  if (typeof comp !== 'function') {
    return FALLBACK_TO_RENDERER
  }
  if (comp !== lastStockHeader && !isStockHeaderFn(comp as UnknownFn)) {
    return FALLBACK_TO_RENDERER
  }

  const tracker = getTableStockTracker(header.column.table)
  if (tracker === undefined || tracker.headerGetContext !== header.getContext) {
    return FALLBACK_TO_RENDERER
  }

  const resolved = renderStockDefaultHeader(header.column.columnDef)
  if (
    resolved === null ||
    resolved === undefined ||
    typeof resolved === 'string' ||
    typeof resolved === 'number'
  ) {
    return resolved ?? null
  }
  return FALLBACK_TO_RENDERER
}

export function tryResolveFastFooter(
  comp: unknown,
): string | number | null | typeof FALLBACK_TO_RENDERER {
  if (comp === null || comp === undefined) {
    return null
  }
  if (typeof comp === 'string' || typeof comp === 'number') {
    return comp
  }
  return FALLBACK_TO_RENDERER
}
