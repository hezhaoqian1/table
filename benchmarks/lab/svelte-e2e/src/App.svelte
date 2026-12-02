<script lang="ts">
  import ComposableScrollBench from './ComposableScrollBench.svelte'
  import LiveTicksSubBench from './LiveTicksSubBench.svelte'
  import Resize100cBench from './Resize100cBench.svelte'
  import ScrollFlexBench from './ScrollFlexBench.svelte'
  import { parseParams } from './shared'

  const { scenario, controlled } = parseParams()
</script>

{#if scenario === 'resize_100c_std'}
  <Resize100cBench mode="std" />
{:else if scenario === 'resize_100c_sub'}
  <Resize100cBench mode="sub" />
{:else if scenario === 'composable_scroll'}
  <ComposableScrollBench />
{:else if scenario === 'live_ticks_sub'}
  <LiveTicksSubBench {controlled} />
{:else}
  <ScrollFlexBench />
{/if}
