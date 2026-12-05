<script
  lang="ts"
  generics="TFeatures extends TableFeatures, TData extends RowData, TValue extends CellData"
>
  import {
    renderCellDirect,
    renderFooterDirect,
    renderHeaderDirect,
    renderLegacyDirect,
  } from './flex-render-direct'
  import {
    RenderComponentConfig,
    RenderSnippetConfig,
  } from './render-component'
  import type {
    Cell,
    CellContext,
    CellData,
    ColumnDefTemplate,
    Header,
    HeaderContext,
    RowData,
    TableFeatures,
  } from '@tanstack/table-core'

  type Props =
    | {
        /** The cell or header field of the current cell's column definition. */
        content?: ColumnDefTemplate<
          | HeaderContext<TFeatures, TData, TValue>
          | CellContext<TFeatures, TData, TValue>
        >
        /** The result of the `getContext()` function of the header or cell */
        context:
          | HeaderContext<TFeatures, TData, TValue>
          | CellContext<TFeatures, TData, TValue>
        cell?: never
        header?: never
        footer?: never
      }
    | {
        cell: Cell<TFeatures, TData, TValue>
        content?: never
        context?: never
        header?: never
        footer?: never
      }
    | {
        header: Header<TFeatures, TData, TValue>
        content?: never
        context?: never
        cell?: never
        footer?: never
      }
    | {
        footer: Header<TFeatures, TData, TValue>
        content?: never
        context?: never
        cell?: never
        header?: never
      }

  // Destructure known props so Svelte 5 reads `$$props.*` directly instead of
  // allocating a `rest_props` proxy for every cell.
  let { cell, header, footer, content, context }: Props = $props()

  // Resolve and evaluate the render template in a single derived computation,
  // avoiding intermediate `{ content, context }` objects and skipping
  // `getContext()` on string templates, placeholders, and stock plain accessors.
  const output = $derived.by<unknown>(() => {
    if (cell) {
      return renderCellDirect(cell)
    }
    if (header) {
      return renderHeaderDirect(header)
    }
    if (footer) {
      return renderFooterDirect(footer)
    }
    return renderLegacyDirect(content, context)
  })
</script>

{typeof output === 'object' &&
output !== null &&
(output instanceof RenderComponentConfig ||
  output instanceof RenderSnippetConfig)
  ? ''
  : (output ?? '')}{#if typeof output === 'object' && output !== null}{#if output instanceof RenderComponentConfig}<output.component
      {...output.props}
    />{:else if output instanceof RenderSnippetConfig}{@render output.snippet(
      output.params,
    )}{/if}{/if}
