import { createElement } from 'preact'
import {
  getCanonicalStockSources,
  getTableStockTracker,
  tryFnSource,
} from './stockDefaultsProbe'
import type {
  CanonicalStockSources,
  TableStockTracker,
} from './stockDefaultsProbe'
import type {
  Cell,
  CellData,
  Header,
  RowData,
  TableFeatures,
} from '@tanstack/table-core'
import type { ComponentChild, ComponentType, JSX } from 'preact'

export type Renderable<TProps> = ComponentChild | ComponentType<TProps>

const hasOwn = Object.prototype.hasOwnProperty

const PREACT_MEMO_TYPE = /* @__PURE__ */ Symbol.for('preact.memo')
const PREACT_FORWARD_REF_TYPE = /* @__PURE__ */ Symbol.for('preact.forward_ref')
const REACT_MEMO_TYPE = /* @__PURE__ */ Symbol.for('react.memo')
const REACT_FORWARD_REF_TYPE = /* @__PURE__ */ Symbol.for('react.forward_ref')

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

function isExoticComponent<TProps = unknown>(
  component: unknown,
): component is ComponentType<TProps> {
  if (typeof component !== 'object' || component === null) {
    return false
  }
  const type = (component as { $$typeof?: unknown }).$$typeof
  return (
    type === PREACT_MEMO_TYPE ||
    type === PREACT_FORWARD_REF_TYPE ||
    type === REACT_MEMO_TYPE ||
    type === REACT_FORWARD_REF_TYPE ||
    (typeof type === 'symbol' &&
      (type.description === 'preact.memo' ||
        type.description === 'preact.forward_ref' ||
        type.description === 'react.memo' ||
        type.description === 'react.forward_ref'))
  )
}

function isPreactComponent<TProps>(
  component: unknown,
): component is ComponentType<TProps> {
  return typeof component === 'function' || isExoticComponent<TProps>(component)
}

function formatDefaultCellValue(value: unknown): ComponentChild {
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
}): ComponentChild {
  if (resolvedColumnDef.accessorKey) {
    return resolvedColumnDef.accessorKey as ComponentChild
  }
  if (resolvedColumnDef.accessorFn) {
    return resolvedColumnDef.id as ComponentChild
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

function createComponentElement<TProps extends object>(
  Component: ComponentType<TProps>,
  props: TProps,
): JSX.Element {
  // Spread props containing a `key` fall back to `createElement` so Preact
  // extracts `vnode.key` instead of passing `key` through `jsx` runtime props.
  const rawProps: unknown = props
  if (typeof rawProps === 'object' && rawProps !== null && 'key' in rawProps) {
    return createElement(Component, props)
  }
  return <Component {...props} />
}

/**
 * If rendering headers, cells, or footers with custom markup, use flexRender instead of `cell.getValue()` or `cell.renderValue()`.
 * @example flexRender(cell.column.columnDef.cell, cell.getContext())
 */
export function flexRender<TProps extends object>(
  Comp: Renderable<TProps> | null,
  props: TProps,
): ComponentChild | Element | null {
  if (Comp === null || Comp === undefined) {
    return null
  }

  if (isPreactComponent<TProps>(Comp)) {
    return createComponentElement(Comp, props)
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

function renderCellTemplate<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData,
>(
  comp: unknown,
  cell: Cell<TFeatures, TData, TValue>,
  tracker: TableStockTracker | undefined,
): ComponentChild {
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
        return formatDefaultCellValue(cell.renderValue())
      }
      return formatDefaultCellValue(cell.getContext().renderValue())
    }
    return createComponentElement(
      comp as ComponentType<ReturnType<typeof cell.getContext>>,
      cell.getContext(),
    )
  }
  if (isExoticComponent<ReturnType<typeof cell.getContext>>(comp)) {
    return createComponentElement(comp, cell.getContext())
  }
  return comp as ComponentChild
}

export function renderCellDirect<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(
  cell: Cell<TFeatures, TData, TValue>,
  tracker: TableStockTracker | undefined,
): ComponentChild {
  const def = cell.column.columnDef
  const groupingCell = cell as typeof cell & {
    getIsAggregated?: () => boolean
    getIsPlaceholder?: () => boolean
  }
  const groupingDef = def as typeof def & {
    aggregatedCell?: typeof def.cell
  }
  if (groupingCell.getIsAggregated?.()) {
    return renderCellTemplate(
      groupingDef.aggregatedCell ?? def.cell,
      cell,
      tracker,
    )
  }
  if (groupingCell.getIsPlaceholder?.()) {
    return null
  }
  return renderCellTemplate(def.cell, cell, tracker)
}

export function renderHeaderDirect<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(
  header: Header<TFeatures, TData, TValue>,
  tracker: TableStockTracker | undefined,
): ComponentChild {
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
    return createComponentElement(
      comp as ComponentType<ReturnType<typeof header.getContext>>,
      header.getContext(),
    )
  }
  if (isExoticComponent<ReturnType<typeof header.getContext>>(comp)) {
    return createComponentElement(comp, header.getContext())
  }
  return comp as ComponentChild
}

export function renderFooterDirect<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(footer: Header<TFeatures, TData, TValue>): ComponentChild {
  const comp: unknown = footer.column.columnDef.footer
  if (comp === null || comp === undefined) {
    return null
  }
  if (isPreactComponent<ReturnType<typeof footer.getContext>>(comp)) {
    return createComponentElement(comp, footer.getContext())
  }
  return comp as ComponentChild
}

function renderFlexRenderWithTracker<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(
  props: FlexRenderProps<TFeatures, TData, TValue>,
  boundTable: unknown,
  boundTracker: TableStockTracker | undefined,
): ComponentChild {
  const cell = props.cell
  if (cell) {
    const tracker =
      boundTracker !== undefined && cell.table === boundTable
        ? boundTracker
        : getTableStockTracker(cell.table)
    return renderCellDirect(cell, tracker)
  }

  const header = props.header
  if (header) {
    const headerTable = header.column.table
    const tracker =
      boundTracker !== undefined && headerTable === boundTable
        ? boundTracker
        : getTableStockTracker(headerTable)
    return renderHeaderDirect(header, tracker)
  }

  const footer = props.footer
  if (footer) {
    return renderFooterDirect(footer)
  }

  return null
}

/**
 * Internal factory used by `useTable` to bind a per-table `table.FlexRender`
 * component directly to its `TableStockTracker`, avoiding per-cell WeakMap
 * lookups while keeping `table` lifetime tightly coupled to `table.FlexRender`.
 */
export function createTableFlexRender<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  boundTable: unknown,
  boundTracker: TableStockTracker,
): <TValue extends CellData = CellData>(
  props: FlexRenderProps<TFeatures, TData, TValue>,
) => ComponentChild {
  return function TableFlexRender<TValue extends CellData = CellData>(
    props: FlexRenderProps<TFeatures, TData, TValue>,
  ) {
    return renderFlexRenderWithTracker(props, boundTable, boundTracker)
  }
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
>(props: FlexRenderProps<TFeatures, TData, TValue>) {
  return renderFlexRenderWithTracker(props, undefined, undefined)
}
