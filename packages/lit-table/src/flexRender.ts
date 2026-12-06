import {
  renderCellDirect,
  renderFooterDirect,
  renderHeaderDirect,
} from './flexRenderDirect'
import { getTableStockTracker } from './stockDefaultsProbe'
import type {
  Cell,
  CellData,
  Header,
  RowData,
  TableFeatures,
} from '@tanstack/table-core'
import type { TemplateResult, noChange, nothing } from 'lit'
import type { DirectiveResult } from 'lit/directive.js'

export type LitRenderable =
  | TemplateResult
  | DirectiveResult
  | Node
  | string
  | number
  | bigint
  | boolean
  | null
  | undefined
  | typeof nothing
  | typeof noChange
  | Iterable<LitRenderable>

/**
 * Renders a Lit table template value with the provided context props.
 *
 * Use this lower-level helper for custom header, cell, or footer renderers when
 * you already have the render function and context. `FlexRender` is the
 * convenience wrapper for table cell/header/footer objects.
 *
 * @example
 * ```ts
 * flexRender(cell.column.columnDef.cell, cell.getContext())
 * ```
 */
export function flexRender<TProps>(
  Comp: ((props: TProps) => LitRenderable) | LitRenderable,
  props: TProps,
): LitRenderable {
  if (Comp === null || Comp === undefined) return null

  if (typeof Comp === 'function') {
    return Comp(props)
  }

  return Comp
}

/**
 * Simplified component wrapper of `flexRender`. Use this utility function to render headers, cells, or footers with custom markup.
 * Only one prop (`cell`, `header`, or `footer`) may be passed.
 * @example
 * ```ts
 * ${FlexRender({ cell })}
 * ${FlexRender({ header })}
 * ${FlexRender({ footer: header })}
 * ```
 *
 * This replaces calling `flexRender` directly like this:
 * ```ts
 * flexRender(cell.column.columnDef.cell, cell.getContext())
 * flexRender(header.column.columnDef.header, header.getContext())
 * flexRender(footer.column.columnDef.footer, footer.getContext())
 * ```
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

/**
 * Simplified component wrapper of `flexRender`. Use this utility function to render headers, cells, or footers with custom markup.
 * Only one prop (`cell`, `header`, or `footer`) may be passed.
 * @example
 * ```ts
 * ${FlexRender({ cell })}
 * ${FlexRender({ header })}
 * ${FlexRender({ footer: header })}
 * ```
 *
 * This replaces calling `flexRender` directly like this:
 * ```ts
 * flexRender(cell.column.columnDef.cell, cell.getContext())
 * flexRender(header.column.columnDef.header, header.getContext())
 * flexRender(footer.column.columnDef.footer, footer.getContext())
 * ```
 */
export function FlexRender<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(props: FlexRenderProps<TFeatures, TData, TValue>): LitRenderable {
  const cell = props.cell
  if (cell) {
    return renderCellDirect(cell, getTableStockTracker(cell.table))
  }

  const header = props.header
  if (header) {
    return renderHeaderDirect(header, getTableStockTracker(header.column.table))
  }

  const footer = props.footer
  if (footer) {
    return renderFooterDirect(footer)
  }

  return null
}
