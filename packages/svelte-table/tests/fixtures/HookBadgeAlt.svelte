<script lang="ts">
  interface Props {
    label?: string
  }

  let { label = 'alt' }: Props = $props()
</script>

<span>alt-badge:{label}</span>
