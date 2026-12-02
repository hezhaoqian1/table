<script lang="ts">
  import { compHook } from './compHook.svelte'
  import { ensurePerf } from './shared'
  import type { ComposableRow } from './shared'

  const t = compHook.useTableContext<ComposableRow>()
  const sortingJson = $derived.by(() => {
    ensurePerf().tableContextRenders++
    return JSON.stringify(t.atoms.sorting.get())
  })
</script>

<span data-testid="r60-comp-status">Sort: {sortingJson}</span>
