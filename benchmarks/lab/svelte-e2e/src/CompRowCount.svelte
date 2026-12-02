<script lang="ts">
  import { compHook } from './compHook.svelte'
  import { ensurePerf } from './shared'
  import type { ComposableRow } from './shared'

  const t = compHook.useTableContext<ComposableRow>()
  const rowCount = $derived.by(() => {
    ensurePerf().tableContextRenders++
    return t.getRowModel().rows.length
  })
</script>

<span data-testid="r60-comp-count">Rows: {rowCount}</span>
