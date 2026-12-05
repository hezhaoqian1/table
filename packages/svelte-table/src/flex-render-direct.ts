import { untrack } from 'svelte'
import {
  getCanonicalStockSources,
  getTableStockTracker,
  tryFnSource,
} from './stockDefaultsProbe'
import type {
  CanonicalStockSources,
  TableStockTracker,
} from './stockDefaultsProbe'

export interface FlexRenderCellLike {
  column: {
    columnDef: {
      aggregatedCell?: unknown
      cell?: unknown
    }
  }
  getContext: () => unknown
  getIsAggregated?: () => boolean
  getIsPlaceholder?: () => boolean
}

export interface FlexRenderHeaderLike {
  column: {
    columnDef: {
      footer?: unknown
      header?: unknown
    }
  }
  getContext: () => unknown
}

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

function formatDefaultCellValue(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null
  }
  if (typeof value === 'string') {
    return value
  }
  return (value as { toString?: () => string }).toString?.() ?? null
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

function renderCellTemplate(
  comp: unknown,
  cell: FlexRenderCellLike,
  tracker: TableStockTracker | undefined,
): unknown {
  if (typeof comp === 'string') {
    return comp
  }
  if (typeof comp !== 'function') {
    return undefined
  }
  if (comp === lastStockCell || isStockCellFn(comp as UnknownFn)) {
    if (tracker !== undefined && tracker.cellGetContext === cell.getContext) {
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
        // `optionsStore.reactions` (and never incur O(N) `remove_reaction`
        // scans during virtual scroll unmounts). When a cell falls back to
        // `renderFallbackValue`, `table.options.renderFallbackValue` is read
        // tracked below so reactive fallback changes still propagate.
        const plainKey = untrack(() => {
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
    const ctx = cell.getContext() as { renderValue: () => unknown }
    return formatDefaultCellValue(ctx.renderValue())
  }
  return (comp as (ctx: unknown) => unknown)(cell.getContext())
}

export function renderCellDirect(
  cell: FlexRenderCellLike,
  tracker?: TableStockTracker,
): unknown {
  const def = cell.column.columnDef
  if (cell.getIsAggregated?.()) {
    return renderCellTemplate(
      def.aggregatedCell ?? def.cell,
      cell,
      tracker ?? getTableStockTracker((cell as { table?: unknown }).table),
    )
  }
  if (cell.getIsPlaceholder?.()) {
    return undefined
  }
  return renderCellTemplate(
    def.cell,
    cell,
    tracker ?? getTableStockTracker((cell as { table?: unknown }).table),
  )
}

export function renderHeaderDirect(
  header: FlexRenderHeaderLike,
  tracker?: TableStockTracker,
): unknown {
  const comp = header.column.columnDef.header
  if (typeof comp === 'string') {
    return comp
  }
  if (typeof comp !== 'function') {
    return undefined
  }
  if (comp === lastStockHeader || isStockHeaderFn(comp as UnknownFn)) {
    const resolvedTracker =
      tracker ??
      getTableStockTracker(
        (header.column as { table?: unknown } | undefined)?.table,
      )
    if (
      resolvedTracker !== undefined &&
      resolvedTracker.headerGetContext === header.getContext
    ) {
      return renderStockDefaultHeader(
        header.column.columnDef as {
          accessorKey?: unknown
          accessorFn?: unknown
          id?: unknown
        },
      )
    }
    const ctx = header.getContext() as {
      header: {
        column: {
          columnDef: {
            accessorKey?: unknown
            accessorFn?: unknown
            id?: unknown
          }
        }
      }
    }
    return renderStockDefaultHeader(ctx.header.column.columnDef)
  }
  return (comp as (ctx: unknown) => unknown)(header.getContext())
}

export function renderFooterDirect(footer: FlexRenderHeaderLike): unknown {
  const comp = footer.column.columnDef.footer
  if (typeof comp === 'string') {
    return comp
  }
  if (typeof comp !== 'function') {
    return undefined
  }
  return (comp as (ctx: unknown) => unknown)(footer.getContext())
}

export function renderLegacyDirect(
  content: unknown,
  context: unknown,
): unknown {
  if (typeof content === 'string') {
    return content
  }
  if (typeof content === 'function') {
    return (content as (ctx: unknown) => unknown)(context)
  }
  return undefined
}
