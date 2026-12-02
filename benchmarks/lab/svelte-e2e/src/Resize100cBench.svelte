<script lang="ts">
  import { onMount } from 'svelte'
  import { FlexRender, createTable } from '@tanstack/svelte-table'
  import ResizeCellIsland from './ResizeCellIsland.svelte'
  import ResizeHeaderIsland from './ResizeHeaderIsland.svelte'
  import {
    ROW_HEIGHT,
    VIEWPORT_HEIGHT,
    computeVirtualRange,
    ensurePerf,
    generateWide100Columns,
    generateWide100Data,
    markCommit,
    resize100Features,
  } from './shared'

  interface Props {
    mode: 'std' | 'sub'
  }
  let { mode }: Props = $props()

  const perf = ensurePerf()
  const data = generateWide100Data(10_000)
  const columns = generateWide100Columns()
  let scrollEl: HTMLDivElement | null = null
  let scrollTop = $state(0)

  const t0 = performance.now()
  const table = createTable({
    features: resize100Features,
    data,
    columns,
    columnResizeMode: 'onChange',
    initialState: {
      columnPinning: {
        start: ['col_0', 'col_1'],
        end: ['col_98', 'col_99'],
      },
    },
  })
  perf.useTableMs = performance.now() - t0

  const rows = $derived(table.getRowModel().rows)
  const range = $derived(computeVirtualRange(rows, scrollTop))
  const headerGroups = $derived(table.getHeaderGroups())
  const isStd = $derived(mode === 'std')
  const totalWidth = $derived(isStd ? table.getTotalSize() : 0)

  onMount(() => {
    const onMouseMove = () => {
      ensurePerf().inputStart = performance.now()
    }
    const onMouseUp = () => {
      ensurePerf().inputStart = performance.now()
    }
    document.addEventListener('mousemove', onMouseMove, true)
    document.addEventListener('mouseup', onMouseUp, true)
    markCommit()
    return () => {
      document.removeEventListener('mousemove', onMouseMove, true)
      document.removeEventListener('mouseup', onMouseUp, true)
    }
  })

  $effect(() => {
    void table.atoms.columnSizing.get()
    void table.atoms.columnResizing.get()
    perf.renderCount++
    markCommit()
  })

  window.__r60Inspect = () => {
    const hgs = table.getHeaderGroups()
    const firstDom = scrollEl?.querySelector<HTMLElement>(
      '[data-testid="r60-row"]',
    )
    return {
      totalSize: table.getTotalSize(),
      col2Size: table.getColumn('col_2')!.getSize(),
      col3Start: table.getColumn('col_3')!.getStart(),
      col50Start: table.getColumn('col_50')!.getStart(),
      grp0Size: hgs[0]!.headers[0]!.getSize(),
      firstRowId: firstDom?.dataset.rowId ?? '',
      firstRowSampleText: (firstDom?.textContent ?? '').slice(0, 120),
      renderCount: perf.renderCount,
      subSelectorCalls: perf.subSelectorCalls,
      subRenderCalls: perf.subRenderCalls,
      isResizing: table.atoms.columnResizing.get().isResizingColumn,
    }
  }
</script>

<div data-testid="r60-ready" style="font-family: sans-serif; padding: 8px;">
  <div style="font-size: 12px; margin-bottom: 6px;">
    {#if isStd}
      Mode: resize_100c_std | TotalWidth: {Math.round(totalWidth)}px
    {:else}
      Mode: resize_100c_sub | Fine-grained islands
    {/if}
  </div>
  <div
    bind:this={scrollEl}
    data-testid="r60-scroller"
    onscroll={() => {
      if (scrollEl) scrollTop = scrollEl.scrollTop
    }}
    style="height: {VIEWPORT_HEIGHT}px; width: 1240px; overflow: auto; border: 1px solid #cbd5e1; position: relative;"
  >
    <div
      style="width: {isStd ? `${totalWidth}px` : 'max-content'}; position: relative;"
    >
      <div
        style="position: sticky; top: 0px; z-index: 2; background: #f8fafc; border-bottom: 1px solid #cbd5e1;"
      >
        {#each headerGroups as hg (hg.id)}
          <div style="display: flex; height: 30px; align-items: center;">
            {#each hg.headers as header (header.id)}
              {#if isStd}
                <div
                  style="width: {header.getSize()}px; flex-shrink: 0; height: 30px; position: relative; padding: 4px 6px; font-size: 12px; font-weight: 600; box-sizing: border-box; border-right: 1px solid #cbd5e1; overflow: hidden; white-space: nowrap; user-select: none;"
                >
                  <FlexRender {header} />
                  {#if !header.isPlaceholder}
                    <div
                      role="button"
                      tabindex="-1"
                      data-testid="resizer-{header.column.id}"
                      onmousedown={header.getResizeHandler()}
                      ontouchstart={header.getResizeHandler()}
                      style="position: absolute; right: 0px; top: 0px; width: 8px; height: 100%; cursor: col-resize;"
                    ></div>
                  {/if}
                </div>
              {:else}
                <ResizeHeaderIsland {header} />
              {/if}
            {/each}
          </div>
        {/each}
      </div>
      <div style="height: {range.totalSize}px; position: relative;">
        {#each range.rows as row, i (row.id)}
          <div
            data-testid="r60-row"
            data-row-id={row.id}
            style="position: absolute; top: 0px; left: 0px; height: {ROW_HEIGHT}px; transform: translateY({(range.startIdx +
              i) *
              ROW_HEIGHT}px); display: flex; align-items: center; font-size: 12px; border-bottom: 1px solid #f1f5f9; box-sizing: border-box;"
          >
            {#each row.getVisibleCells() as cell (cell.id)}
              {#if isStd}
                <div
                  style="width: {cell.column.getSize()}px; flex-shrink: 0; padding: 0 6px; box-sizing: border-box; overflow: hidden; white-space: nowrap;"
                >
                  <FlexRender {cell} />
                </div>
              {:else}
                <ResizeCellIsland {cell} />
              {/if}
            {/each}
          </div>
        {/each}
      </div>
    </div>
  </div>
</div>
