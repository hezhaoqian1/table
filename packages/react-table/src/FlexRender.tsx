import React from 'react'
import { coreCellsFeature, coreHeadersFeature } from '@tanstack/table-core'
import { table_getDefaultColumnDef } from '@tanstack/table-core/static-functions'
import type {
  Cell,
  CellData,
  Header,
  RowData,
  TableFeatures,
} from '@tanstack/table-core'
import type { ComponentType, JSX, ReactNode } from 'react'

export type Renderable<TProps> = ReactNode | ComponentType<TProps>

const REACT_MEMO_TYPE = Symbol.for('react.memo')
const REACT_FORWARD_REF_TYPE = Symbol.for('react.forward_ref')
const hasOwn = Object.prototype.hasOwnProperty

type CanonicalSources = {
  cell: string | undefined
  header: string | undefined
  cellGetContext: string | undefined
  headerGetContext: string | undefined
}

let canonicalSources: CanonicalSources | undefined

function tryFnSource(fn: unknown): string | undefined {
  if (typeof fn !== 'function') {
    return undefined
  }
  try {
    return Function.prototype.toString.call(fn)
  } catch {
    return undefined
  }
}

function getCanonicalSources(): CanonicalSources {
  if (!canonicalSources) {
    const probeTable = { _features: {}, options: {} } as never
    const defaultDef = table_getDefaultColumnDef(probeTable)
    const cellProto: Record<string, unknown> = {}
    const headerProto: Record<string, unknown> = {}
    coreCellsFeature.assignCellPrototype?.(cellProto, probeTable)
    coreHeadersFeature.assignHeaderPrototype?.(headerProto, probeTable)
    canonicalSources = {
      cell: tryFnSource(defaultDef.cell),
      header: tryFnSource(defaultDef.header),
      cellGetContext: tryFnSource(cellProto.getContext),
      headerGetContext: tryFnSource(headerProto.getContext),
    }
  }
  return canonicalSources
}

type StockDefaultsEntry = {
  defaultColumn: unknown
  features: unknown
  getDefaultColumnDef: unknown
  stockCell: unknown
  stockHeader: unknown
  hasStockCellProtoFeatures: boolean
  hasStockHeaderProtoFeatures: boolean
  cellProtoChecked: boolean
  cellProto: object | undefined
  stockCellGetContext: unknown
  headerProtoChecked: boolean
  headerProto: object | undefined
  stockHeaderGetContext: unknown
}

const stockDefaultsCache = new WeakMap<object, StockDefaultsEntry>()

type TableFeatureLike = {
  assignCellPrototype?: unknown
  assignHeaderPrototype?: unknown
}

type TableLike = {
  options?: {
    defaultColumn?: unknown
  }
  _features?: Record<string, TableFeatureLike | undefined>
  _cellPrototype?: object
  _headerPrototype?: object
  getDefaultColumnDef?: () => Record<string, unknown> | undefined
}

function hasOnlyCoreProtoFeature(
  features: Record<string, TableFeatureLike | undefined>,
  requiredKey: 'coreCellsFeature' | 'coreHeadersFeature',
  requiredFeature: unknown,
  hookKey: 'assignCellPrototype' | 'assignHeaderPrototype',
): boolean {
  if (features[requiredKey] !== requiredFeature) {
    return false
  }
  for (const key in features) {
    if (!hasOwn.call(features, key) || key === requiredKey) {
      continue
    }
    const feat = features[key]
    if (feat && typeof feat[hookKey] === 'function') {
      return false
    }
  }
  return true
}

function getStockDefaults(table: object): StockDefaultsEntry | undefined {
  const t = table as TableLike
  const getDefaultColumnDefFn = t.getDefaultColumnDef
  const features = t._features
  if (
    !features ||
    typeof features !== 'object' ||
    typeof getDefaultColumnDefFn !== 'function'
  ) {
    return undefined
  }

  const defaultColumn = t.options?.defaultColumn
  const cached = stockDefaultsCache.get(table)
  if (
    cached &&
    cached.defaultColumn === defaultColumn &&
    cached.features === features &&
    cached.getDefaultColumnDef === getDefaultColumnDefFn
  ) {
    return cached
  }

  const sources = getCanonicalSources()
  const defaultDef = getDefaultColumnDefFn.call(table)
  const stockCell =
    defaultDef &&
    sources.cell !== undefined &&
    tryFnSource(defaultDef.cell) === sources.cell
      ? defaultDef.cell
      : undefined
  const stockHeader =
    defaultDef &&
    sources.header !== undefined &&
    tryFnSource(defaultDef.header) === sources.header
      ? defaultDef.header
      : undefined

  const entry: StockDefaultsEntry = {
    defaultColumn,
    features,
    getDefaultColumnDef: getDefaultColumnDefFn,
    stockCell,
    stockHeader,
    hasStockCellProtoFeatures: hasOnlyCoreProtoFeature(
      features,
      'coreCellsFeature',
      coreCellsFeature,
      'assignCellPrototype',
    ),
    hasStockHeaderProtoFeatures: hasOnlyCoreProtoFeature(
      features,
      'coreHeadersFeature',
      coreHeadersFeature,
      'assignHeaderPrototype',
    ),
    cellProtoChecked: false,
    cellProto: undefined,
    stockCellGetContext: undefined,
    headerProtoChecked: false,
    headerProto: undefined,
    stockHeaderGetContext: undefined,
  }
  stockDefaultsCache.set(table, entry)
  return entry
}

function canSkipCellGetContext(
  defaults: StockDefaultsEntry,
  table: object,
  cell: object,
): boolean {
  if (!defaults.cellProtoChecked) {
    const proto = (table as TableLike)._cellPrototype
    if (proto && typeof proto === 'object') {
      defaults.cellProtoChecked = true
      if (defaults.hasStockCellProtoFeatures) {
        const sources = getCanonicalSources()
        const getCtx = (proto as { getContext?: unknown }).getContext
        if (
          sources.cellGetContext !== undefined &&
          tryFnSource(getCtx) === sources.cellGetContext
        ) {
          defaults.cellProto = proto
          defaults.stockCellGetContext = getCtx
        }
      }
    }
  }
  return (
    defaults.cellProto !== undefined &&
    Object.getPrototypeOf(cell) === defaults.cellProto &&
    (defaults.cellProto as { getContext?: unknown }).getContext ===
      defaults.stockCellGetContext &&
    !hasOwn.call(cell, 'getContext')
  )
}

function canSkipHeaderGetContext(
  defaults: StockDefaultsEntry,
  table: object,
  header: object,
): boolean {
  if (!defaults.headerProtoChecked) {
    const proto = (table as TableLike)._headerPrototype
    if (proto && typeof proto === 'object') {
      defaults.headerProtoChecked = true
      if (defaults.hasStockHeaderProtoFeatures) {
        const sources = getCanonicalSources()
        const getCtx = (proto as { getContext?: unknown }).getContext
        if (
          sources.headerGetContext !== undefined &&
          tryFnSource(getCtx) === sources.headerGetContext
        ) {
          defaults.headerProto = proto
          defaults.stockHeaderGetContext = getCtx
        }
      }
    }
  }
  return (
    defaults.headerProto !== undefined &&
    Object.getPrototypeOf(header) === defaults.headerProto &&
    (defaults.headerProto as { getContext?: unknown }).getContext ===
      defaults.stockHeaderGetContext &&
    !hasOwn.call(header, 'getContext')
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
  return (
    (value as { toString?: () => string }).toString?.() ?? null
  )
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

  if (typeof Comp === 'function') {
    const maybeTable = (props as { table?: unknown }).table
    if (maybeTable && typeof maybeTable === 'object') {
      const defaults = getStockDefaults(maybeTable)
      if (defaults) {
        if (
          Comp === defaults.stockCell &&
          typeof (props as { renderValue?: unknown }).renderValue === 'function'
        ) {
          return formatDefaultCellValue(
            (props as { renderValue: () => unknown }).renderValue(),
          )
        }
        if (Comp === defaults.stockHeader) {
          const def = (
            props as {
              header?: {
                column?: {
                  columnDef?: {
                    accessorKey?: unknown
                    accessorFn?: unknown
                    id?: unknown
                  }
                }
              }
            }
          ).header?.column?.columnDef
          if (def) {
            return renderStockDefaultHeader(def)
          }
        }
      }
    }
    const Component = Comp as ComponentType<TProps>
    return <Component {...props} />
  }

  if (isExoticComponent<TProps>(Comp)) {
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
    const defaults = getStockDefaults(cell.table)
    if (defaults && comp === defaults.stockCell) {
      if (canSkipCellGetContext(defaults, cell.table, cell)) {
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
      const defaults = getStockDefaults(header.column.table)
      if (defaults && comp === defaults.stockHeader) {
        if (canSkipHeaderGetContext(defaults, header.column.table, header)) {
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
