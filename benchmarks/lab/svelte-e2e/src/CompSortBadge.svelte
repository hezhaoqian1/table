<script lang="ts">
  import { compHook } from './compHook.svelte'

  const header = compHook.useHeaderContext()
  const dir = $derived(header.column.getIsSorted())
</script>

<span>{dir === 'asc' ? ' ▲' : dir === 'desc' ? ' ▼' : ''}</span>
