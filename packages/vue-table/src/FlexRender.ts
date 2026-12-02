import { h, isVNode } from 'vue'
import {
  getCanonicalStockSources,
  getTableStockTracker,
  tryFnSource,
} from './stockDefaultsProbe'
import type {
  CanonicalStockSources,
  TableStockTracker,
} from './stockDefaultsProbe'
import type { FunctionalComponent } from 'vue'

export interface FlexRenderCell {
  column: {
    columnDef: {
      aggregatedCell?: any
      cell?: any
    }
  }
  getContext: () => any
  getIsAggregated?: () => boolean
  getIsPlaceholder?: () => boolean
}

export interface FlexRenderHeader {
  column: {
    columnDef: {
      footer?: any
      header?: any
    }
  }
  getContext: () => any
}

export interface FlexRenderProps {
  render?: any
  props?: any
  cell?: FlexRenderCell
  header?: FlexRenderHeader
  footer?: FlexRenderHeader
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

function invokeVueRenderFn(fn: (props: unknown) => unknown, props: unknown) {
  const rendered = fn(props)
  if (rendered === null || rendered === undefined) {
    return rendered
  }
  if (isVNode(rendered) || Array.isArray(rendered)) {
    return rendered
  }
  if (typeof rendered === 'function' || typeof rendered === 'object') {
    return h(
      rendered as Parameters<typeof h>[0],
      props as Record<string, unknown>,
    )
  }
  return rendered
}

/**
 * If rendering headers, cells, or footers with custom markup, use flexRender instead of `cell.getValue()` or `cell.renderValue()`.
 * @example flexRender(cell.column.columnDef.cell, cell.getContext())
 */
export function flexRender(render: any, props: any): any {
  if (render === null || render === undefined) {
    return render
  }

  if (typeof render === 'function') {
    return invokeVueRenderFn(render as (p: unknown) => unknown, props)
  }

  if (typeof render === 'object') {
    if (isVNode(render) || Array.isArray(render)) {
      return render
    }
    return h(render, props)
  }

  return render
}

function renderCellTemplate(
  comp: unknown,
  cell: FlexRenderCell,
  tracker: TableStockTracker | undefined,
): unknown {
  if (comp === null || comp === undefined) {
    return comp
  }
  if (typeof comp === 'function') {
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
          const tableOptions = table.options
          const curColumns = tableOptions.columns
          const curDefaultColumn = tableOptions.defaultColumn
          let plainKey: string | undefined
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
                  plainKey = cached.key
                } else {
                  plainKey = computePlainAccessorKey(tracker, table, col)
                }
              }
            } else {
              plainKey = computePlainAccessorKey(tracker, table, col)
            }
          } else {
            tracker.cachedColumns = curColumns
            tracker.cachedDefaultColumn = curDefaultColumn
            tracker.plainById = Object.create(
              null,
            ) as TableStockTracker['plainById']
            plainKey = computePlainAccessorKey(tracker, table, col)
          }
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
                raw ?? tableOptions.renderFallbackValue,
              )
            }
          }
        }
        return formatDefaultCellValue(internalCell.renderValue())
      }
      const ctx = cell.getContext() as { renderValue: () => unknown }
      return formatDefaultCellValue(ctx.renderValue())
    }
    return invokeVueRenderFn(
      comp as (p: unknown) => unknown,
      cell.getContext(),
    )
  }
  if (typeof comp === 'object') {
    if (isVNode(comp) || Array.isArray(comp)) {
      return comp
    }
    return h(
      comp as Parameters<typeof h>[0],
      cell.getContext() as Record<string, unknown>,
    )
  }
  return comp
}

export function renderCellDirect(
  cell: FlexRenderCell,
  tracker: TableStockTracker | undefined,
): unknown {
  const def = cell.column.columnDef
  if (cell.getIsAggregated?.()) {
    return renderCellTemplate(def.aggregatedCell ?? def.cell, cell, tracker)
  }
  if (cell.getIsPlaceholder?.()) {
    return null
  }
  return renderCellTemplate(def.cell, cell, tracker)
}

export function renderHeaderDirect(
  header: FlexRenderHeader,
  tracker: TableStockTracker | undefined,
): unknown {
  const comp: unknown = header.column.columnDef.header
  if (comp === null || comp === undefined) {
    return comp
  }
  if (typeof comp === 'function') {
    if (comp === lastStockHeader || isStockHeaderFn(comp as UnknownFn)) {
      if (
        tracker !== undefined &&
        tracker.headerGetContext === header.getContext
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
    return invokeVueRenderFn(
      comp as (p: unknown) => unknown,
      header.getContext(),
    )
  }
  if (typeof comp === 'object') {
    if (isVNode(comp) || Array.isArray(comp)) {
      return comp
    }
    return h(
      comp as Parameters<typeof h>[0],
      header.getContext() as Record<string, unknown>,
    )
  }
  return comp
}

export function renderFooterDirect(footer: FlexRenderHeader): unknown {
  const comp: unknown = footer.column.columnDef.footer
  if (comp === null || comp === undefined) {
    return comp
  }
  if (typeof comp === 'function') {
    return invokeVueRenderFn(
      comp as (p: unknown) => unknown,
      footer.getContext(),
    )
  }
  if (typeof comp === 'object') {
    if (isVNode(comp) || Array.isArray(comp)) {
      return comp
    }
    return h(
      comp as Parameters<typeof h>[0],
      footer.getContext() as Record<string, unknown>,
    )
  }
  return comp
}

/**
 * Simplified component for rendering headers, cells, or footers.
 *
 * Supports both the new shorthand pattern and the legacy `:render`/`:props` pattern:
 * @example
 * ```vue
 * <!-- New shorthand pattern -->
 * <FlexRender :cell="cell" />
 * <FlexRender :header="header" />
 * <FlexRender :footer="header" />
 *
 * <!-- Legacy pattern (still supported) -->
 * <FlexRender :render="cell.column.columnDef.cell" :props="cell.getContext()" />
 * ```
 */
export const FlexRender: FunctionalComponent<FlexRenderProps> =
  function FlexRender(props) {
    if (props.cell) {
      return renderCellDirect(
        props.cell,
        getTableStockTracker((props.cell as { table?: unknown }).table),
      ) as ReturnType<FunctionalComponent<FlexRenderProps>>
    }

    if (props.header) {
      return renderHeaderDirect(
        props.header,
        getTableStockTracker(
          (props.header.column as { table?: unknown } | undefined)?.table,
        ),
      ) as ReturnType<FunctionalComponent<FlexRenderProps>>
    }

    if (props.footer) {
      return renderFooterDirect(props.footer) as ReturnType<
        FunctionalComponent<FlexRenderProps>
      >
    }

    return flexRender(props.render, props.props)
  }
