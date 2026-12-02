<script lang="ts">
  import { onMount } from 'svelte'
  import {
    FlexRender,
    createTable,
    renderComponent,
  } from '@tanstack/svelte-table'
  import SelectCheckboxCell from './SelectCheckboxCell.svelte'
  import StatusBadgeCell from './StatusBadgeCell.svelte'
  import {
    ROW_HEIGHT,
    VIEWPORT_HEIGHT,
    computeVirtualRange,
    ensurePerf,
    generateScrollFlexData,
    markCommit,
    scrollFlexFeatures,
  } from './shared'
  import type { ColumnDef } from '@tanstack/table-core'
  import type { ScrollFlexRow } from './shared'

  const perf = ensurePerf()
  const data = generateScrollFlexData(100_000)
  const columns: Array<
    ColumnDef<typeof scrollFlexFeatures, ScrollFlexRow, unknown>
  > = [
    {
      id: 'select',
      header: 'Sel',
      size: 40,
      enableSorting: false,
      cell: ({ row, table }) =>
        renderComponent(SelectCheckboxCell, { row, table }),
    },
  ]
  for (let c = 0; c < 28; c++) {
    columns.push({
      id: `c${c}`,
      accessorKey: `c${c}`,
      header: `Col ${c}`,
      size: 92,
    })
  }
  for (let f = 0; f < 5; f++) {
    columns.push({
      id: `f${f}`,
      accessorKey: `f${f}`,
      header: `Fmt ${f}`,
      size: 86,
      cell: (info) => {
        const n = Number(info.getValue() ?? 0)
        return f % 2 === 0 ? `$${n.toFixed(1)}` : `${n.toFixed(1)}%`
      },
    })
  }
  columns.push({
    id: 'status',
    accessorKey: 'status',
    header: 'Status',
    size: 84,
    cell: (info) =>
      renderComponent(StatusBadgeCell, {
        value: String(info.getValue() ?? ''),
      }),
  })

  let scrollEl: HTMLDivElement | null = null
  let scrollTop = $state(0)

  const t0 = performance.now()
  const table = createTable({
    features: scrollFlexFeatures,
    columns,
    data,
    initialState: {
      columnPinning: { start: ['select', 'c0', 'c1'], end: [] },
    },
  })
  perf.useTableMs = performance.now() - t0

  const rows = $derived(table.getRowModel().rows)
  const range = $derived(computeVirtualRange(rows, scrollTop))
  const sorting = $derived(table.atoms.sorting.get())
  const rowSelection = $derived(table.atoms.rowSelection.get())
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
    void sorting
    void rowSelection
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
      subSelectorCalls: perf.subSelectorCalls,
      sortState: table.atoms.sorting.get(),
      selectedCount: Object.keys(table.atoms.rowSelection.get()).length,
    }
  }

  function sortDirFor(colId: string): string {
    perf.subSelectorCalls++
    const entry = sorting.find((x) => x.id === colId)
    return entry ? (entry.desc ? ' ▼' : ' ▲') : ''
  }

  function isRowSelected(rowId: string): boolean {
    perf.subSelectorCalls++
    return Boolean(rowSelection[rowId])
  }
</script>

<div data-testid="r60-ready" style="font-family: sans-serif; padding: 8px;">
  <div style="display: flex; gap: 8px; margin-bottom: 6px; font-size: 12px;">
    <button
      type="button"
      data-testid="r60-sort-c0"
      onclick={() => table.getColumn('c0')?.toggleSorting()}
    >
      Sort c0
    </button>
    <span>Rows: {rows.length}</span>
    <span>Renders: {perf.renderCount}</span>
  </div>
  <div
    bind:this={scrollEl}
    data-testid="r60-scroller"
    onscroll={onScroll}
    style="height: {VIEWPORT_HEIGHT}px; overflow: auto; border: 1px solid #cbd5e1; position: relative;"
  >
    <div style="width: {table.getTotalSize()}px; position: relative;">
      <div
        style="position: sticky; top: 0px; z-index: 2; background: #f8fafc; border-bottom: 1px solid #cbd5e1;"
      >
        {#each headerGroups as hg (hg.id)}
          <div style="display: flex; height: 30px; align-items: center;">
            {#each hg.headers as header (header.id)}
              <div
                style="width: {header.getSize()}px; flex-shrink: 0; padding: 0 6px; font-size: 12px; font-weight: 600; box-sizing: border-box; border-right: 1px solid #e2e8f0; overflow: hidden; white-space: nowrap;"
              >
                <FlexRender {header} />{sortDirFor(header.column.id)}
              </div>
            {/each}
          </div>
        {/each}
      </div>
      <div style="height: {range.totalSize}px; position: relative;">
        {#each range.rows as row, i (row.id)}
          {@const selected = isRowSelected(row.id)}
          <div
            data-testid="r60-row"
            data-row-id={row.id}
            data-selected={selected ? '1' : '0'}
            style="position: absolute; top: 0px; left: 0px; width: 100%; height: {ROW_HEIGHT}px; transform: translateY({(range.startIdx +
              i) *
              ROW_HEIGHT}px); display: flex; align-items: center; font-size: 12px; border-bottom: 1px solid #f1f5f9; background: {selected
              ? '#e8f0fe'
              : '#fff'}; box-sizing: border-box;"
          >
            {#each row.getVisibleCells() as cell (cell.id)}
              <div
                style="width: {cell.column.getSize()}px; flex-shrink: 0; padding: 0 6px; box-sizing: border-box; overflow: hidden; white-space: nowrap;"
              >
                <FlexRender {cell} />
              </div>
            {/each}
          </div>
        {/each}
      </div>
    </div>
  </div>
</div>
