<script lang="ts">
  import { FlexRender } from '@tanstack/svelte-table'
  import { ensurePerf } from './shared'
  import type { Cell, Row } from '@tanstack/table-core'
  import type { SvelteTable } from '@tanstack/svelte-table'
  import type { LiveTickRow, liveTicksFeatures } from './shared'

  interface Props {
    table: SvelteTable<typeof liveTicksFeatures, LiveTickRow>
    row: Row<typeof liveTicksFeatures, LiveTickRow>
    cell: Cell<typeof liveTicksFeatures, LiveTickRow, unknown>
  }
  let { table, row, cell }: Props = $props()

  const perf = ensurePerf()
  const selected = $derived.by(() => {
    perf.subSelectorCalls++
    return Boolean(table.atoms.rowSelection.get()[row.id])
  })
  $effect(() => {
    void selected
    perf.subRenderCalls++
  })
</script>

<div
  data-testid={row.id === '0' ? 'r60-sel-indicator-r0' : undefined}
  style="width: 82px; flex-shrink: 0; padding: 0 6px; background: {selected
    ? '#dbeafe'
    : 'transparent'}; box-sizing: border-box;"
>
  {selected ? '[*]' : ''}<FlexRender {cell} />
</div>
