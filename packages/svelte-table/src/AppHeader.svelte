<script lang="ts">
  import { setContext, untrack } from 'svelte'
  import { headerContextKey } from './context-keys'
  import type { Snippet } from 'svelte'

  interface Props {
    readonly props: {
      readonly header: any
      readonly children?: Snippet<[any]>
    }
    readonly helper: {
      readonly resolve: (header: any) => any
      readonly skipForwardKeys: Readonly<Record<PropertyKey, boolean>>
    }
  }

  let { props, helper }: Props = $props()

  // A keyed `{#each}` reuses this component when `columns` is replaced, passing
  // a new header with the same id. Deferring `createLiveProxy` until
  // `useHeaderContext()` runs avoids per-header `Proxy` and `$derived`
  // allocations while still tracking `props.header` reactively on demand.
  setContext(
    headerContextKey,
    untrack(() => ({ props, helper, proxy: undefined })),
  )
</script>

{@render props.children?.(helper.resolve(props.header))}
