<script lang="ts">
  import { compHook } from './compHook.svelte'

  const cell = compHook.useCellContext<number>()
  const formatted = $derived.by(() => {
    const v = cell.getValue()
    return typeof v === 'number' ? v.toFixed(1) : String(v ?? '')
  })
</script>

<span>{formatted}</span>
