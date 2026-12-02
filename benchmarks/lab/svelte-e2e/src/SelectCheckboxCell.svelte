<script lang="ts">
  import type { Row, Table } from '@tanstack/table-core'
  import type { ScrollFlexRow, scrollFlexFeatures } from './shared'

  interface Props {
    row: Row<typeof scrollFlexFeatures, ScrollFlexRow>
    table: Table<typeof scrollFlexFeatures, ScrollFlexRow>
  }
  let { row, table }: Props = $props()

  const testId = $derived(
    row.id === table.getRowModel().rows[0]?.id ? 'r60-select-r0' : undefined,
  )
  const checked = $derived(row.getIsSelected())
</script>

<input
  type="checkbox"
  data-testid={testId}
  aria-label="Select row {row.id}"
  {checked}
  onchange={row.getToggleSelectedHandler()}
/>
