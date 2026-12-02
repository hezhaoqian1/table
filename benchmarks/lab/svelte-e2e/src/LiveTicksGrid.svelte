<script lang="ts">
  import { untrack } from 'svelte'
  import { FlexRender } from '@tanstack/svelte-table'
  import LiveColWidthCellIsland from './LiveColWidthCellIsland.svelte'
  import LiveSelectCellIsland from './LiveSelectCellIsland.svelte'
  import LiveSortHeaderIsland from './LiveSortHeaderIsland.svelte'
  import LiveSortLenCellIsland from './LiveSortLenCellIsland.svelte'
  import { ROW_HEIGHT, ensurePerf } from './shared'
  import type { SvelteTable } from '@tanstack/svelte-table'
  import type { LiveTickRow, liveTicksFeatures } from './shared'

  interface Props {
    table: SvelteTable<typeof liveTicksFeatures, LiveTickRow>
  }
  let { table }: Props = $props()

  const perf = ensurePerf()
  const staticTable = untrack(() => table)
  const headerGroups = untrack(() => staticTable.getHeaderGroups())
  const visibleRows = untrack(() =>
    staticTable.getCoreRowModel().rows.slice(0, 20),
  )
  const rowCells = untrack(() =>
    visibleRows.map((row) => ({
      row,
      cells: row.getAllCells(),
    })),
  )
  perf.memoGridRenders++
</script>

<div style="border: 1px solid #cbd5e1; overflow: auto; max-height: 640px;">
  {#each headerGroups as hg (hg.id)}
    <div
      style="display: flex; height: 30px; align-items: center; background: #f8fafc; border-bottom: 1px solid #cbd5e1;"
    >
      {#each hg.headers as header (header.id)}
        <LiveSortHeaderIsland table={staticTable} {header} />
      {/each}
    </div>
  {/each}
  {#each rowCells as item (item.row.id)}
    <div
      data-testid="r60-row"
      data-row-id={item.row.id}
      style="display: flex; height: {ROW_HEIGHT}px; align-items: center; font-size: 12px; border-bottom: 1px solid #f1f5f9;"
    >
      {#each item.cells.slice(0, 19) as cell, idx (cell.id)}
        {#if idx === 0}
          <LiveSelectCellIsland table={staticTable} row={item.row} {cell} />
        {:else if idx <= 9}
          <LiveColWidthCellIsland {cell} />
        {:else}
          <LiveSortLenCellIsland table={staticTable} {cell} />
        {/if}
      {/each}
      <div style="width: 82px; flex-shrink: 0; padding: 0 6px;">
        <FlexRender cell={item.cells[19]!} />
      </div>
    </div>
  {/each}
</div>
