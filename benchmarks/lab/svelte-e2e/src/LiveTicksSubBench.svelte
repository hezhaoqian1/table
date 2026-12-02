<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import { createTable } from '@tanstack/svelte-table'
  import LiveTicksGrid from './LiveTicksGrid.svelte'
  import {
    ensurePerf,
    generateLiveTickData,
    liveTicksFeatures,
    markCommit,
  } from './shared'
  import type {
    ColumnDef,
    RowSelectionState,
    SortingState,
  } from '@tanstack/table-core'
  import type { LiveTickRow } from './shared'

  interface Props {
    controlled: boolean
  }
  let { controlled }: Props = $props()

  const perf = ensurePerf()
  const isControlled = untrack(() => controlled)
  const data = generateLiveTickData(10_000)
  const columns: Array<
    ColumnDef<typeof liveTicksFeatures, LiveTickRow, unknown>
  > = []
  for (let c = 0; c < 20; c++) {
    columns.push({
      id: `c${c}`,
      accessorKey: `c${c}`,
      header: `Col ${c}`,
      size: 82,
    })
  }

  let tick = $state(0)
  let sorting = $state.raw<SortingState>([])
  let rowSelection = $state.raw<RowSelectionState>({})

  const t0 = performance.now()
  const table = isControlled
    ? createTable({
        features: liveTicksFeatures,
        columns,
        data,
        get state() {
          void tick
          return {
            sorting,
            rowSelection,
          }
        },
        onSortingChange: (updater) => {
          sorting = typeof updater === 'function' ? updater(sorting) : updater
        },
        onRowSelectionChange: (updater) => {
          rowSelection =
            typeof updater === 'function' ? updater(rowSelection) : updater
        },
      })
    : createTable({
        features: liveTicksFeatures,
        columns,
        data,
      })
  perf.useTableMs = performance.now() - t0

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
    void tick
    void table.atoms.sorting.get()
    void table.atoms.rowSelection.get()
    perf.renderCount++
    markCommit()
  })

  window.__r60TriggerTick = () => {
    ensurePerf().inputStart = performance.now()
    tick++
  }

  window.__r60Inspect = () => {
    const sortEl = document.querySelector<HTMLElement>(
      '[data-testid="r60-sort-indicator-c0"]',
    )
    const selEl = document.querySelector<HTMLElement>(
      '[data-testid="r60-sel-indicator-r0"]',
    )
    const firstRow = table.getRowModel().rows[0]
    const firstRowText = firstRow
      ? `${firstRow.id}:${String(firstRow.getValue('c0'))}:${String(firstRow.getValue('c1'))}`
      : ''
    return {
      tick,
      memoGridRenders: perf.memoGridRenders,
      subSelectorCalls: perf.subSelectorCalls,
      subRenderCalls: perf.subRenderCalls,
      sortIndicatorText: (sortEl?.textContent ?? '').trim(),
      selectedRow0Text: (selEl?.textContent ?? '').trim(),
      firstRowId: firstRow?.id ?? '',
      firstRowText,
    }
  }
</script>

<div data-testid="r60-ready" style="font-family: sans-serif; padding: 8px;">
  <div
    style="display: flex; gap: 8px; margin-bottom: 6px; font-size: 12px; align-items: center;"
  >
    <button type="button" data-testid="r60-tick" onclick={() => tick++}>
      Tick ({tick})
    </button>
    <button
      type="button"
      data-testid="r60-sort-c0"
      onclick={() => table.getColumn('c0')?.toggleSorting()}
    >
      Sort c0
    </button>
    <button
      type="button"
      data-testid="r60-select-r0"
      onclick={() => table.getCoreRowModel().rows[0]?.toggleSelected(true)}
    >
      Select r0
    </button>
    <span>Mode: {isControlled ? 'controlled' : 'uncontrolled'}</span>
    <span>MemoGrid Renders: {perf.memoGridRenders}</span>
  </div>
  <LiveTicksGrid {table} />
</div>
