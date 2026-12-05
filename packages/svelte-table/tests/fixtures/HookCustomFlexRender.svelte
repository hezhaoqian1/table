<script lang="ts">
  interface Props {
    cell?: { getValue: () => unknown }
    header?: { column: { id: string } }
  }

  let { cell, header }: Props = $props()
</script>

<span>custom-flex:{cell ? String(cell.getValue()) : (header?.column.id ?? '')}</span>
