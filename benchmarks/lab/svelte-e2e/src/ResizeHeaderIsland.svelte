<script lang="ts">
  import { FlexRender } from '@tanstack/svelte-table'
  import { ensurePerf } from './shared'
  import type { Header } from '@tanstack/table-core'
  import type { Wide100Row, resize100Features } from './shared'

  interface Props {
    header: Header<typeof resize100Features, Wide100Row, unknown>
  }
  let { header }: Props = $props()

  const perf = ensurePerf()
  const width = $derived.by(() => {
    perf.subSelectorCalls++
    return header.getSize()
  })
  $effect(() => {
    void width
    perf.subRenderCalls++
  })
</script>

<div
  style="width: {width}px; flex-shrink: 0; height: 30px; position: relative; padding: 4px 6px; font-size: 12px; font-weight: 600; box-sizing: border-box; border-right: 1px solid #cbd5e1; overflow: hidden; white-space: nowrap; user-select: none;"
>
  <FlexRender {header} />
  {#if !header.isPlaceholder}
    <div
      role="button"
      tabindex="-1"
      data-testid="resizer-{header.column.id}"
      onmousedown={header.getResizeHandler()}
      ontouchstart={header.getResizeHandler()}
      style="position: absolute; right: 0px; top: 0px; width: 8px; height: 100%; cursor: col-resize;"
    ></div>
  {/if}
</div>
