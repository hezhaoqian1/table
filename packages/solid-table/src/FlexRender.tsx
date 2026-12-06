import { createComponent, createMemo, untrack } from 'solid-js'
import {
  getCanonicalStockSources,
  getTableStockTracker,
  tryFnSource,
} from './stockDefaultsProbe'
import type {
  CanonicalStockSources,
  TableStockTracker,
} from './stockDefaultsProbe'
import type { Component, JSX } from 'solid-js'
import type {
  Cell,
  CellData,
  Header,
  RowData,
  TableFeatures,
} from '@tanstack/table-core'

const hasOwn = Object.prototype.hasOwnProperty

const FN_CUSTOM = 0
const FN_STOCK_CELL = 1
const FN_STOCK_HEADER = 2
const FN_STOCK_PLAIN_ACCESSOR = 3

const KIND_NONE = 0
const KIND_CELL = 1
const KIND_HEADER = 2
const KIND_FOOTER = 3

const MODE_NORMAL = 0
const MODE_PLACEHOLDER = 1
const MODE_AGGREGATED = 2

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

function formatDefaultCellValue(value: unknown): JSX.Element {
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
}): JSX.Element {
  if (resolvedColumnDef.accessorKey) {
    return resolvedColumnDef.accessorKey as JSX.Element
  }
  if (resolvedColumnDef.accessorFn) {
    return resolvedColumnDef.id as JSX.Element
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

/**
 * Renders a Solid table template value with the provided context props.
 *
 * Use this for custom header, cell, or footer renderers when you need the
 * lower-level function form. Most Solid UIs can use the `FlexRender` component
 * instead.
 *
 * @example
 * ```tsx
 * flexRender(cell.column.columnDef.cell, cell.getContext())
 * ```
 */
export function flexRender<TProps>(
  Comp: ((_props: TProps) => JSX.Element) | JSX.Element | undefined,
  props: TProps,
): JSX.Element {
  if (Comp === null || Comp === undefined) return null

  if (typeof Comp === 'function') {
    return createComponent(
      Comp as Component<Record<string, unknown>>,
      props as Record<string, unknown>,
    )
  }

  return Comp
}

/**
 * Simplified component wrapper of `flexRender`. Use this utility component to render headers, cells, or footers with custom markup.
 * Only one prop (`cell`, `header`, or `footer`) may be passed.
 * @example <FlexRender cell={cell} />
 * @example <FlexRender header={header} />
 * @example <FlexRender footer={footer} />
 */
export type FlexRenderProps<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
> =
  | { cell: Cell<TFeatures, TData, TValue>; header?: never; footer?: never }
  | {
      header: Header<TFeatures, TData, TValue>
      cell?: never
      footer?: never
    }
  | {
      footer: Header<TFeatures, TData, TValue>
      cell?: never
      header?: never
    }

export function isStockCellTemplate(comp: unknown): boolean {
  return (
    typeof comp === 'function' &&
    (comp === lastStockCell || isStockCellFn(comp as UnknownFn))
  )
}

function renderCellTemplate<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData,
>(
  comp: unknown,
  cell: Cell<TFeatures, TData, TValue>,
  tracker: TableStockTracker | undefined,
): JSX.Element {
  if (comp === null || comp === undefined) {
    return null
  }
  if (typeof comp === 'function') {
    if (comp === lastStockCell || isStockCellFn(comp as UnknownFn)) {
      if (tracker !== undefined && tracker.cellGetContext === cell.getContext) {
        const row = cell.row as unknown as {
          original?: unknown
          getValue?: unknown
          _valuesCache?: Record<string, unknown> | null
        }
        const table = cell.table as unknown as {
          options: {
            columns?: unknown
            defaultColumn?: unknown
            renderFallbackValue?: unknown
          }
          getColumn: (id: string) => unknown
        }
        if (
          tracker.cellRenderValue === cell.renderValue &&
          tracker.cellGetValue === cell.getValue &&
          tracker.rowGetValue === row.getValue &&
          tracker.tableGetColumn === table.getColumn
        ) {
          const col = cell.column as unknown as {
            id: string
            accessorFn?: unknown
            columnDef: { accessorKey?: unknown; accessorFn?: unknown }
          }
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
        return formatDefaultCellValue(cell.renderValue())
      }
      return formatDefaultCellValue(cell.getContext().renderValue())
    }
    return createComponent(
      comp as Component<Record<string, unknown>>,
      untrack(() => cell.getContext()) as unknown as Record<string, unknown>,
    )
  }
  return comp as JSX.Element
}

export function renderCellByMode<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(
  cell: Cell<TFeatures, TData, TValue>,
  mode: number,
  tracker: TableStockTracker | undefined,
): JSX.Element {
  if (mode === MODE_PLACEHOLDER) {
    return null
  }
  if (mode === MODE_AGGREGATED) {
    const def = cell.column.columnDef
    const groupingDef = def as typeof def & {
      aggregatedCell?: typeof def.cell
    }
    return renderCellTemplate(
      groupingDef.aggregatedCell ?? def.cell,
      cell,
      tracker,
    )
  }
  return renderCellTemplate(cell.column.columnDef.cell, cell, tracker)
}

export function getCellGroupingMode<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(cell: Cell<TFeatures, TData, TValue>): number {
  const groupingCell = cell as typeof cell & {
    getIsAggregated?: () => boolean
    getIsPlaceholder?: () => boolean
  }
  if (groupingCell.getIsAggregated?.()) {
    return MODE_AGGREGATED
  }
  if (groupingCell.getIsPlaceholder?.()) {
    return MODE_PLACEHOLDER
  }
  return MODE_NORMAL
}

export function renderHeaderDirect<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(
  header: Header<TFeatures, TData, TValue>,
  tracker: TableStockTracker | undefined,
): JSX.Element {
  const comp: unknown = header.column.columnDef.header
  if (comp === null || comp === undefined) {
    return null
  }
  if (typeof comp === 'function') {
    if (comp === lastStockHeader || isStockHeaderFn(comp as UnknownFn)) {
      if (
        tracker !== undefined &&
        tracker.headerGetContext === header.getContext
      ) {
        return renderStockDefaultHeader(header.column.columnDef)
      }
      return renderStockDefaultHeader(
        header.getContext().header.column.columnDef,
      )
    }
    return createComponent(
      comp as Component<Record<string, unknown>>,
      untrack(() => header.getContext()) as unknown as Record<string, unknown>,
    )
  }
  return comp as JSX.Element
}

export function renderFooterDirect<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(footer: Header<TFeatures, TData, TValue>): JSX.Element {
  const comp: unknown = footer.column.columnDef.footer
  if (comp === null || comp === undefined) {
    return null
  }
  if (typeof comp === 'function') {
    return createComponent(
      comp as Component<Record<string, unknown>>,
      untrack(() => footer.getContext()) as unknown as Record<string, unknown>,
    )
  }
  return comp as JSX.Element
}

/**
 * Simplified component wrapper of `flexRender`. Use this utility component to render headers, cells, or footers with custom markup.
 * Only one prop (`cell`, `header`, or `footer`) may be passed.
 * @example
 * ```tsx
 * <FlexRender cell={cell} />
 * <FlexRender header={header} />
 * <FlexRender footer={footer} />
 * ```
 *
 * This replaces calling `flexRender` directly like this:
 * ```tsx
 * flexRender(cell.column.columnDef.cell, cell.getContext())
 * flexRender(header.column.columnDef.header, header.getContext())
 * flexRender(footer.column.columnDef.footer, footer.getContext())
 * ```
 */
export function FlexRender<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(props: FlexRenderProps<TFeatures, TData, TValue>): JSX.Element {
  // Two-memo isolation replaces `<Switch>`/`<Match>`/`<Show>` (13 memos -> 2):
  // 1) `key` tracks prop identity and 2-bit grouping mode, suppressing updates
  //    when unrelated grouping state or same-instance prop getters fire.
  // 2) `rendered` owns custom cell subtrees so cells returning reactive
  //    accessors (`<Show>`, `<For>`, `<Switch>`, `() => sig()`) update inside
  //    `insertExpression` without tearing down and remounting the cell factory.
  let version = 0
  let prevKind = KIND_NONE
  let prevEntity: unknown
  let prevMode = MODE_NORMAL

  const key = createMemo(() => {
    let nextKind = KIND_NONE
    let nextEntity: unknown
    let nextMode = MODE_NORMAL

    const cell = props.cell
    if (cell) {
      nextKind = KIND_CELL
      nextEntity = cell
      nextMode = getCellGroupingMode(cell)
    } else {
      const header = props.header
      if (header) {
        nextKind = KIND_HEADER
        nextEntity = header
      } else {
        const footer = props.footer
        if (footer) {
          nextKind = KIND_FOOTER
          nextEntity = footer
        }
      }
    }

    if (
      nextKind !== prevKind ||
      nextEntity !== prevEntity ||
      nextMode !== prevMode
    ) {
      prevKind = nextKind
      prevEntity = nextKind === KIND_NONE ? undefined : nextEntity
      prevMode = nextMode
      version++
    }
    return version
  })

  return createMemo(() => {
    key()
    const entity = prevEntity
    if (prevKind === KIND_CELL) {
      if (prevMode === MODE_PLACEHOLDER) {
        return null
      }
      const cell = entity as Cell<TFeatures, TData, TValue>
      return renderCellByMode(cell, prevMode, getTableStockTracker(cell.table))
    }
    if (prevKind === KIND_HEADER) {
      const header = entity as Header<TFeatures, TData, TValue>
      return renderHeaderDirect(
        header,
        getTableStockTracker(header.column.table),
      )
    }
    if (prevKind === KIND_FOOTER) {
      const footer = entity as Header<TFeatures, TData, TValue>
      return renderFooterDirect(footer)
    }
    return null
  }) as unknown as JSX.Element
}
