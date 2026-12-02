<script lang="ts">
  interface Props {
    value: string
  }
  let { value }: Props = $props()

  const bg = $derived(
    value === 'Active'
      ? '#dcfce7'
      : value === 'Pending'
        ? '#fef3c7'
        : value === 'Paused'
          ? '#e0e7ff'
          : '#f3f4f6',
  )
</script>

<span
  style="padding: 1px 6px; border-radius: 4px; background: {bg}; font-size: 11px; display: inline-block;"
  >{value}</span
>
