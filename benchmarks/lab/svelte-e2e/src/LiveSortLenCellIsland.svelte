<script lang="ts">
  import { FlexRender } from '@tanstack/svelte-table'
  import { ensurePerf } from './shared'
  import type { Cell } from '@tanstack/table-core'
  import type { SvelteTable } from '@tanstack/svelte-table'
  import type { LiveTickRow, liveTicksFeatures } from './shared'

  interface Props {
    table: SvelteTable<typeof liveTicksFeatures, LiveTickRow>
    cell: Cell<typeof liveTicksFeatures, LiveTickRow, unknown>
  }
  let { table, cell }: Props = $props()

  const perf = ensurePerf()
  const sortLen = $derived.by(() => {
    perf.subSelectorCalls++
    return table.atoms.sorting.get().length
  })
  $effect(() => {
    void sortLen
    perf.subRenderCalls++
  })
</script>

<div
  data-sort-len={sortLen}
  style="width: 82px; flex-shrink: 0; padding: 0 6px; box-sizing: border-box; overflow: hidden; white-space: nowrap;"
>
  <FlexRender {cell} />
</div>
