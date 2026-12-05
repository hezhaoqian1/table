<script lang="ts">
  import { untrack } from 'svelte'
  import FlexRender from '../../src/FlexRender.svelte'
  import HookCellBadge from './HookCellBadge.svelte'
  import HookHeaderBadge from './HookHeaderBadge.svelte'

  interface Props {
    kind: 'cell' | 'header'
    useCtx: () => any
    onReport: (report: {
      sameProxy: boolean
      sameBadge: boolean
      sameFlexRender: boolean
      value: string
    }) => void
  }

  let { kind, useCtx, onReport }: Props = $props()

  const first = untrack(() => useCtx())
  const second = untrack(() => useCtx())

  untrack(() => {
    if (kind === 'cell') {
      onReport({
        sameProxy: first === second,
        sameBadge: first.CellBadge === HookCellBadge,
        sameFlexRender: first.FlexRender === FlexRender,
        value: String(first.getValue()),
      })
    } else {
      onReport({
        sameProxy: first === second,
        sameBadge: first.HeaderBadge === HookHeaderBadge,
        sameFlexRender: first.FlexRender === FlexRender,
        value: String(first.column.id),
      })
    }
  })
</script>

<output aria-label="probe:{kind}"
  >{kind === 'cell' ? String(first.getValue()) : String(first.column.id)}</output
>
