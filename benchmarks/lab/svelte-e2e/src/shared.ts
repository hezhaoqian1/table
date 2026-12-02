import {
  aggregationFns,
  columnFilteringFeature,
  columnPinningFeature,
  columnResizingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  createCoreRowModel,
  createExpandedRowModel,
  createFilteredRowModel,
  createGroupedRowModel,
  createSortedRowModel,
  filterFns,
  rowSelectionFeature,
  rowSortingFeature,
  sortFns,
  stockFeatures,
  tableFeatures,
} from '@tanstack/table-core'
import type { ColumnDef } from '@tanstack/table-core'

export type SV60Scenario =
  | 'scroll_flex'
  | 'resize_100c_std'
  | 'resize_100c_sub'
  | 'composable_scroll'
  | 'live_ticks_sub'

export interface R60Perf {
  mountStart: number
  mountCommitEnd: number
  mountPaintEnd: number
  inputStart: number
  commitEnd: number
  paintEnd: number
  paintSeq: number
  useTableMs: number
  renderCount: number
  subSelectorCalls: number
  subRenderCalls: number
  tableContextRenders: number
  memoGridRenders: number
}

declare global {
  interface Window {
    __r60Perf?: R60Perf
    __r60Inspect?: () => Record<string, unknown>
    __r60TriggerTick?: () => void
  }
}

export const ROW_HEIGHT = 30
export const VIEWPORT_HEIGHT = 600
export const OVERSCAN = 5
export const STATUS_VALUES = ['Active', 'Pending', 'Paused', 'Archived'] as const

export function createRng(seed: number): () => number {
  let s = seed | 0
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function ensurePerf(): R60Perf {
  if (!window.__r60Perf) {
    window.__r60Perf = {
      mountStart: performance.now(),
      mountCommitEnd: 0,
      mountPaintEnd: 0,
      inputStart: 0,
      commitEnd: 0,
      paintEnd: 0,
      paintSeq: 0,
      useTableMs: 0,
      renderCount: 0,
      subSelectorCalls: 0,
      subRenderCalls: 0,
      tableContextRenders: 0,
      memoGridRenders: 0,
    }
  }
  return window.__r60Perf
}

let paintChannel: MessageChannel | null = null
let pendingPaint = false
let commitCounter = 0

function getPaintChannel(): MessageChannel {
  if (!paintChannel) {
    paintChannel = new MessageChannel()
    paintChannel.port1.onmessage = (event: MessageEvent<number>) => {
      const perf = ensurePerf()
      const now = performance.now()
      perf.paintEnd = now
      if (event.data === 1 && perf.mountPaintEnd === 0) {
        perf.mountPaintEnd = now
      }
      perf.paintSeq = event.data
    }
  }
  return paintChannel
}

export function markCommit(): void {
  const perf = ensurePerf()
  const now = performance.now()
  perf.commitEnd = now
  if (!pendingPaint) {
    pendingPaint = true
    const seq = ++commitCounter
    if (seq === 1 && perf.mountCommitEnd === 0) {
      perf.mountCommitEnd = now
    }
    requestAnimationFrame(() => {
      pendingPaint = false
      getPaintChannel().port2.postMessage(seq)
    })
  }
}

export function parseParams(): { scenario: SV60Scenario; controlled: boolean } {
  const params = new URLSearchParams(window.location.search)
  const raw = params.get('scenario')
  const scenario: SV60Scenario =
    raw === 'resize_100c_std'
      ? 'resize_100c_std'
      : raw === 'resize_100c_sub'
        ? 'resize_100c_sub'
        : raw === 'composable_scroll'
          ? 'composable_scroll'
          : raw === 'live_ticks_sub'
            ? 'live_ticks_sub'
            : 'scroll_flex'
  return {
    scenario,
    controlled: params.get('controlled') === '1',
  }
}

export function computeVirtualRange<TRow>(
  rows: ReadonlyArray<TRow>,
  scrollTop: number,
) {
  const count = rows.length
  const startIdx = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN)
  const visibleCount = Math.ceil(VIEWPORT_HEIGHT / ROW_HEIGHT) + OVERSCAN * 2
  const endIdx = Math.min(count - 1, startIdx + visibleCount)
  return {
    startIdx,
    totalSize: count * ROW_HEIGHT,
    rows: count > 0 ? rows.slice(startIdx, endIdx + 1) : [],
  }
}

// Scenario 1: scroll_flex
export type ScrollFlexRow = Record<string, string | number>
export const scrollFlexFeatures = tableFeatures({
  ...stockFeatures,
  coreRowModel: createCoreRowModel(),
  sortedRowModel: createSortedRowModel(),
  filteredRowModel: createFilteredRowModel(),
  groupedRowModel: createGroupedRowModel(),
  expandedRowModel: createExpandedRowModel(),
  sortFns,
  filterFns,
  aggregationFns,
})

export function generateScrollFlexData(count: number): Array<ScrollFlexRow> {
  const rng = createRng(60001)
  const out = new Array<ScrollFlexRow>(count)
  for (let i = 0; i < count; i++) {
    const row: ScrollFlexRow = {
      id: i,
      status: STATUS_VALUES[i % STATUS_VALUES.length]!,
    }
    for (let c = 0; c < 28; c++) {
      row[`c${c}`] =
        c === 0
          ? Math.floor(rng() * 100_000)
          : `R${i}C${c}_${Math.floor(rng() * 99)}`
    }
    for (let f = 0; f < 5; f++) {
      row[`f${f}`] = Math.floor(rng() * 10000) / 10
    }
    out[i] = row
  }
  return out
}

// Scenarios 2 & 3: resize_100c
export type Wide100Row = Record<string, string | number>
export const resize100Features = tableFeatures({
  columnPinningFeature,
  columnResizingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  coreRowModel: createCoreRowModel(),
})

export function generateWide100Data(count: number): Array<Wide100Row> {
  const rng = createRng(60002)
  const out = new Array<Wide100Row>(count)
  for (let i = 0; i < count; i++) {
    const row: Wide100Row = { id: i }
    for (let c = 0; c < 100; c++) {
      row[`c${c}`] = c % 5 === 4 ? Math.floor(rng() * 9999) : `R${i}_${c}`
    }
    out[i] = row
  }
  return out
}

export function generateWide100Columns(): Array<
  ColumnDef<typeof resize100Features, Wide100Row, unknown>
> {
  const groups: Array<
    ColumnDef<typeof resize100Features, Wide100Row, unknown>
  > = []
  for (let g = 0; g < 20; g++) {
    const leaves: Array<
      ColumnDef<typeof resize100Features, Wide100Row, unknown>
    > = []
    for (let k = 0; k < 5; k++) {
      const idx = g * 5 + k
      const base: ColumnDef<typeof resize100Features, Wide100Row, unknown> = {
        id: `col_${idx}`,
        accessorKey: `c${idx}`,
        header: `Col ${idx}`,
        size: 90 + (idx % 4) * 10,
        minSize: 40,
        maxSize: 500,
      }
      if (k === 4) {
        base.cell = (info) => `#${String(info.getValue() ?? '')}`
      }
      leaves.push(base)
    }
    groups.push({
      id: `grp_${g}`,
      header: `Group ${g}`,
      columns: leaves,
    })
  }
  return groups
}

// Scenario 4: composable_scroll
export type ComposableRow = Record<string, string | number>
export const composableFeatures = tableFeatures({
  rowSortingFeature,
  columnFilteringFeature,
  coreRowModel: createCoreRowModel(),
  sortedRowModel: createSortedRowModel(),
  filteredRowModel: createFilteredRowModel(),
  sortFns,
  filterFns,
})

export function generateComposableData(count: number): Array<ComposableRow> {
  const rng = createRng(60003)
  const out = new Array<ComposableRow>(count)
  for (let i = 0; i < count; i++) {
    const row: ComposableRow = { id: i }
    for (let c = 0; c < 18; c++) {
      row[`c${c}`] =
        c === 0
          ? Math.floor(rng() * 100_000)
          : `CR${i}_${c}_${Math.floor(rng() * 50)}`
    }
    for (let m = 0; m < 7; m++) {
      row[`m${m}`] = Math.floor(rng() * 5000) / 10
    }
    out[i] = row
  }
  return out
}

// Scenario 5: live_ticks_sub
export type LiveTickRow = Record<string, string | number>
export const liveTicksFeatures = tableFeatures({
  rowSortingFeature,
  rowSelectionFeature,
  columnSizingFeature,
  coreRowModel: createCoreRowModel(),
  sortedRowModel: createSortedRowModel(),
  sortFns,
})

export function generateLiveTickData(count: number): Array<LiveTickRow> {
  const rng = createRng(60004)
  const out = new Array<LiveTickRow>(count)
  for (let i = 0; i < count; i++) {
    const row: LiveTickRow = { id: i }
    for (let c = 0; c < 20; c++) {
      row[`c${c}`] = c === 0 ? Math.floor(rng() * 50_000) : `T${i}_${c}`
    }
    out[i] = row
  }
  return out
}
