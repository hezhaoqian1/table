<script lang="ts">
  import { FlexRender } from '@tanstack/svelte-table'
  import { ensurePerf } from './shared'
  import type { Cell } from '@tanstack/table-core'
  import type { LiveTickRow, liveTicksFeatures } from './shared'

  interface Props {
    cell: Cell<typeof liveTicksFeatures, LiveTickRow, unknown>
  }
  let { cell }: Props = $props()

  const perf = ensurePerf()
  const colWidth = $derived.by(() => {
    perf.subSelectorCalls++
    return cell.column.getSize()
  })
  $effect(() => {
    void colWidth
    perf.subRenderCalls++
  })
</script>

<div
  style="width: {colWidth}px; flex-shrink: 0; padding: 0 6px; box-sizing: border-box; overflow: hidden; white-space: nowrap;"
>
  <FlexRender {cell} />
</div>
