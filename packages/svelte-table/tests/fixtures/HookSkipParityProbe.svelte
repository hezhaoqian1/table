<script lang="ts">
  import { untrack } from 'svelte'
  import HookBadgeAlt from './HookBadgeAlt.svelte'

  interface Props {
    useCtx: () => any
    onReport: (report: {
      detachedGetValue: string
      dynamicBadgeSameRef: boolean
    }) => void
  }

  let { useCtx, onReport }: Props = $props()

  const cell = untrack(() => useCtx())

  untrack(() => {
    const { getValue } = cell
    onReport({
      detachedGetValue: String(getValue()),
      dynamicBadgeSameRef: cell.LateBadge === HookBadgeAlt,
    })
  })
</script>

<output aria-label="probe:skip-parity">{String(cell.getValue())}</output>
