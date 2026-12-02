<script lang="ts">
  import { FlexRender } from '@tanstack/svelte-table'
  import { ensurePerf } from './shared'
  import type { Cell } from '@tanstack/table-core'
  import type { Wide100Row, resize100Features } from './shared'

  interface Props {
    cell: Cell<typeof resize100Features, Wide100Row, unknown>
  }
  let { cell }: Props = $props()

  const perf = ensurePerf()
  const width = $derived.by(() => {
    perf.subSelectorCalls++
    return cell.column.getSize()
  })
  $effect(() => {
    void width
    perf.subRenderCalls++
  })
</script>

<div
  style="width: {width}px; flex-shrink: 0; padding: 0 6px; box-sizing: border-box; overflow: hidden; white-space: nowrap;"
>
  <FlexRender {cell} />
</div>
