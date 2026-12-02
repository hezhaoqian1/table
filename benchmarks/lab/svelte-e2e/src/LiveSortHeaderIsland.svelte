<script lang="ts">
  import { FlexRender } from '@tanstack/svelte-table'
  import { ensurePerf } from './shared'
  import type { Header } from '@tanstack/table-core'
  import type { SvelteTable } from '@tanstack/svelte-table'
  import type { LiveTickRow, liveTicksFeatures } from './shared'

  interface Props {
    table: SvelteTable<typeof liveTicksFeatures, LiveTickRow>
    header: Header<typeof liveTicksFeatures, LiveTickRow, unknown>
  }
  let { table, header }: Props = $props()

  const perf = ensurePerf()
  const dir = $derived.by(() => {
    perf.subSelectorCalls++
    const entry = table.atoms.sorting
      .get()
      .find((x) => x.id === header.column.id)
    return entry ? (entry.desc ? 'desc' : 'asc') : ''
  })
  $effect(() => {
    void dir
    perf.subRenderCalls++
  })
</script>

<div
  data-testid={header.column.id === 'c0' ? 'r60-sort-indicator-c0' : undefined}
  style="width: 82px; flex-shrink: 0; padding: 0 6px; font-size: 12px; font-weight: 600; box-sizing: border-box;"
>
  <FlexRender {header} />{dir === 'asc' ? ' ▲' : dir === 'desc' ? ' ▼' : ''}
</div>
