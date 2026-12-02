<script lang="ts">
  import { onMount } from 'svelte'
  import { compHook } from './compHook.svelte'
  import {
    ROW_HEIGHT,
    VIEWPORT_HEIGHT,
    computeVirtualRange,
    ensurePerf,
    generateComposableData,
    markCommit,
  } from './shared'
  import type { ColumnDef } from '@tanstack/table-core'
  import type { ComposableRow, composableFeatures } from './shared'

  const perf = ensurePerf()
  const data = generateComposableData(100_000)
  const columns: Array<
    ColumnDef<typeof composableFeatures, ComposableRow, unknown>
  > = []
  for (let c = 0; c < 18; c++) {
    columns.push({
      id: `c${c}`,
      accessorKey: `c${c}`,
      header: `Col ${c}`,
      size: 92,
    })
  }
  for (let m = 0; m < 7; m++) {
    columns.push({
      id: `m${m}`,
      accessorKey: `m${m}`,
      header: `Metric ${m}`,
      size: 86,
    })
  }

  let scrollEl: HTMLDivElement | null = null
  let scrollTop = $state(0)

  const t0 = performance.now()
  const table = compHook.createAppTable({ columns, data })
  perf.useTableMs = performance.now() - t0

  const rows = $derived(table.getRowModel().rows)
  const range = $derived(computeVirtualRange(rows, scrollTop))
  const headerGroups = $derived(table.getHeaderGroups())

  function onScroll() {
    ensurePerf().inputStart = performance.now()
    if (scrollEl) {
      scrollTop = scrollEl.scrollTop
    }
  }

  onMount(() => {
    const onClickCapture = () => {
      ensurePerf().inputStart = performance.now()
    }
    window.addEventListener('click', onClickCapture, true)
    markCommit()
    return () => {
      window.removeEventListener('click', onClickCapture, true)
    }
  })

  $effect(() => {
    void range.startIdx
    void range.rows
    void table.atoms.sorting.get()
    perf.renderCount++
    markCommit()
  })

  window.__r60Inspect = () => {
    const domRows = scrollEl
      ? Array.from(
          scrollEl.querySelectorAll<HTMLElement>('[data-testid="r60-row"]'),
        )
      : []
    const firstDom = domRows[0]
    const lastDom = domRows[domRows.length - 1]
    return {
      firstRowId: firstDom?.dataset.rowId ?? '',
      lastRowId: lastDom?.dataset.rowId ?? '',
      visibleRowCount: domRows.length,
      firstRowText: firstDom?.textContent ?? '',
      lastRowText: lastDom?.textContent ?? '',
      renderCount: perf.renderCount,
      tableContextRenders: perf.tableContextRenders,
      sortState: table.atoms.sorting.get(),
    }
  }
</script>

<table.AppTable>
  <div data-testid="r60-ready" style="font-family: sans-serif; padding: 8px;">
    <div
      style="display: flex; gap: 12px; margin-bottom: 6px; font-size: 12px; align-items: center;"
    >
      <button
        type="button"
        data-testid="r60-sort-c0"
        onclick={() => table.getColumn('c0')?.toggleSorting()}
      >
        Sort c0
      </button>
      <table.StatusBar />
      <table.RowCount />
      <span>Renders: {perf.renderCount}</span>
    </div>
    <div
      bind:this={scrollEl}
      data-testid="r60-scroller"
      onscroll={onScroll}
      style="height: {VIEWPORT_HEIGHT}px; overflow: auto; border: 1px solid #cbd5e1; position: relative;"
    >
      <div style="width: {18 * 92 + 7 * 86}px; position: relative;">
        <div
          style="position: sticky; top: 0px; z-index: 2; background: #f8fafc; border-bottom: 1px solid #cbd5e1;"
        >
          {#each headerGroups as hg (hg.id)}
            <div style="display: flex; height: 30px; align-items: center;">
              {#each hg.headers as header (header.id)}
                <table.AppHeader {header}>
                  {#snippet children(hdr)}
                    <div
                      style="width: {hdr.column.id.startsWith('m')
                        ? '86px'
                        : '92px'}; flex-shrink: 0; padding: 0 6px; font-size: 12px; font-weight: 600; box-sizing: border-box; border-right: 1px solid #e2e8f0; overflow: hidden; white-space: nowrap;"
                    >
                      <hdr.FlexRender header={hdr} /><hdr.SortBadge />
                    </div>
                  {/snippet}
                </table.AppHeader>
              {/each}
            </div>
          {/each}
        </div>
        <div style="height: {range.totalSize}px; position: relative;">
          {#each range.rows as row, i (row.id)}
            <div
              data-testid="r60-row"
              data-row-id={row.id}
              style="position: absolute; top: 0px; left: 0px; width: 100%; height: {ROW_HEIGHT}px; transform: translateY({(range.startIdx +
                i) *
                ROW_HEIGHT}px); display: flex; align-items: center; font-size: 12px; border-bottom: 1px solid #f1f5f9; box-sizing: border-box;"
            >
              {#each row.getAllCells() as cell (cell.id)}
                {@const isMetric = cell.column.id.startsWith('m')}
                <table.AppCell {cell}>
                  {#snippet children(c)}
                    <div
                      style="width: {isMetric
                        ? '86px'
                        : '92px'}; flex-shrink: 0; padding: 0 6px; box-sizing: border-box; overflow: hidden; white-space: nowrap;"
                    >
                      {#if isMetric}
                        <c.FormattedCell />
                      {:else}
                        <c.FlexRender cell={c} />
                      {/if}
                    </div>
                  {/snippet}
                </table.AppCell>
              {/each}
            </div>
          {/each}
        </div>
      </div>
    </div>
  </div>
</table.AppTable>
