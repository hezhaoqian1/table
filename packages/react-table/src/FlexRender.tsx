import React from 'react'
import {
  getCanonicalStockSources,
  getStockCellGetContext,
  getStockHeaderGetContext,
  tryFnSource,
} from './stockDefaultsProbe'
import type { CanonicalStockSources } from './stockDefaultsProbe'
import type {
  Cell,
  CellData,
  Header,
  RowData,
  TableFeatures,
} from '@tanstack/table-core'
import type { ComponentType, JSX, ReactNode } from 'react'

export type Renderable<TProps> = ReactNode | ComponentType<TProps>

const REACT_MEMO_TYPE = /* @__PURE__ */ Symbol.for('react.memo')
const REACT_FORWARD_REF_TYPE = /* @__PURE__ */ Symbol.for('react.forward_ref')

const FN_CUSTOM = 0
const FN_STOCK_CELL = 1
const FN_STOCK_HEADER = 2

type StockFnKind = 0 | 1 | 2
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

function canSkipCellGetContext(table: unknown, getContextFn: unknown): boolean {
  return (
    typeof getContextFn === 'function' &&
    getStockCellGetContext(table) === getContextFn
  )
}

function canSkipHeaderGetContext(
  table: unknown,
  getContextFn: unknown,
): boolean {
  return (
    typeof getContextFn === 'function' &&
    getStockHeaderGetContext(table) === getContextFn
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
    type === REACT_MEMO_TYPE ||
    type === REACT_FORWARD_REF_TYPE ||
    (typeof type === 'symbol' &&
      (type.description === 'react.memo' ||
        type.description === 'react.forward_ref'))
  )
}

function isReactComponent<TProps>(
  component: unknown,
): component is ComponentType<TProps> {
  return typeof component === 'function' || isExoticComponent<TProps>(component)
}

function formatDefaultCellValue(value: unknown): ReactNode {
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
}): ReactNode {
  if (resolvedColumnDef.accessorKey) {
    return resolvedColumnDef.accessorKey as ReactNode
  }
  if (resolvedColumnDef.accessorFn) {
    return resolvedColumnDef.id as ReactNode
  }
  return null
}

/**
 * If rendering headers, cells, or footers with custom markup, use flexRender instead of `cell.getValue()` or `cell.renderValue()`.
 * @example flexRender(cell.column.columnDef.cell, cell.getContext())
 */
export function flexRender<TProps extends object>(
  Comp: Renderable<TProps>,
  props: TProps,
): ReactNode | JSX.Element {
  if (Comp === null || Comp === undefined) {
    return null
  }

  if (isReactComponent<TProps>(Comp)) {
    const Component = Comp
    return <Component {...props} />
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
): ReactNode {
  if (comp === null || comp === undefined) {
    return null
  }
  if (typeof comp === 'function') {
    if (isStockCellFn(comp as UnknownFn)) {
      if (canSkipCellGetContext(cell.table, cell.getContext)) {
        return formatDefaultCellValue(cell.renderValue())
      }
      return formatDefaultCellValue(cell.getContext().renderValue())
    }
    const Component = comp as ComponentType<ReturnType<typeof cell.getContext>>
    return <Component {...cell.getContext()} />
  }
  if (isExoticComponent<ReturnType<typeof cell.getContext>>(comp)) {
    const Component = comp
    return <Component {...cell.getContext()} />
  }
  return comp as ReactNode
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
  const cell = props.cell
  if (cell) {
    const def = cell.column.columnDef
    const groupingCell = cell as typeof cell & {
      getIsAggregated?: () => boolean
      getIsPlaceholder?: () => boolean
    }
    const groupingDef = def as typeof def & {
      aggregatedCell?: typeof def.cell
    }
    if (groupingCell.getIsAggregated?.()) {
      return renderCellTemplate(groupingDef.aggregatedCell ?? def.cell, cell)
    }
    if (groupingCell.getIsPlaceholder?.()) {
      return null
    }
    return renderCellTemplate(def.cell, cell)
  }

  const header = props.header
  if (header) {
    const comp: unknown = header.column.columnDef.header
    if (comp === null || comp === undefined) {
      return null
    }
    if (typeof comp === 'function') {
      if (isStockHeaderFn(comp as UnknownFn)) {
        if (canSkipHeaderGetContext(header.column.table, header.getContext)) {
          return renderStockDefaultHeader(header.column.columnDef)
        }
        return renderStockDefaultHeader(
          header.getContext().header.column.columnDef,
        )
      }
      const Component = comp as ComponentType<
        ReturnType<typeof header.getContext>
      >
      return <Component {...header.getContext()} />
    }
    if (isExoticComponent<ReturnType<typeof header.getContext>>(comp)) {
      const Component = comp
      return <Component {...header.getContext()} />
    }
    return comp as ReactNode
  }

  const footer = props.footer
  if (footer) {
    const comp: unknown = footer.column.columnDef.footer
    if (comp === null || comp === undefined) {
      return null
    }
    if (isReactComponent<ReturnType<typeof footer.getContext>>(comp)) {
      const Component = comp
      return <Component {...footer.getContext()} />
    }
    return comp as ReactNode
  }

  return null
}
