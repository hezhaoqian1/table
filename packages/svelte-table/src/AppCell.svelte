<script lang="ts">
  import { setContext, untrack } from 'svelte'
  import { cellContextKey } from './context-keys'
  import type { Snippet } from 'svelte'

  interface Props {
    readonly props: {
      readonly cell: any
      readonly children?: Snippet<[any]>
    }
    readonly helper: {
      readonly resolve: (cell: any) => any
      readonly skipForwardKeys: Readonly<Record<PropertyKey, boolean>>
    }
  }

  let { props, helper }: Props = $props()

  // A keyed `{#each}` reuses this component when `data` is replaced, passing
  // a new cell with the same id. Deferring `createLiveProxy` until
  // `useCellContext()` runs avoids per-cell `Proxy` and `$derived` allocations
  // while still tracking `props.cell` reactively on demand.
  setContext(
    cellContextKey,
    untrack(() => ({ props, helper, proxy: undefined })),
  )
</script>

{@render props.children?.(helper.resolve(props.cell))}
