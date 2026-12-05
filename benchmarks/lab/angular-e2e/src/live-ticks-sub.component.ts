import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  afterRenderEffect,
  computed,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core'
import { FlexRender, injectTable } from '@tanstack/angular-table'
import {
  ROW_HEIGHT,
  ensurePerf,
  generateLiveTickData,
  liveTicksFeatures,
  markCommit,
} from './shared'
import type { AngularTable } from '@tanstack/angular-table'
import type {
  Cell,
  ColumnDef,
  Header,
  Row,
  RowSelectionState,
  SortingState,
} from '@tanstack/table-core'
import type { LiveTickRow } from './shared'

@Component({
  selector: 'ng60-live-sort-header-island',
  standalone: true,
  imports: [FlexRender],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      [attr.data-testid]="'r60-sort-indicator-' + header().column.id"
      style="width: 82px; flex-shrink: 0; padding: 0 6px; font-size: 12px; font-weight: 600; box-sizing: border-box;"
    >
      <ng-container *flexRenderHeader="header(); let h">{{ h }}</ng-container>{{ dir() }}
    </div>
  `,
})
export class LiveSortHeaderIslandComponent {
  readonly table =
    input.required<AngularTable<typeof liveTicksFeatures, LiveTickRow>>()
  readonly header =
    input.required<Header<typeof liveTicksFeatures, LiveTickRow, unknown>>()
  readonly perf = ensurePerf()

  readonly dir = computed(() => {
    this.perf.subSelectorCalls++
    const s = this.table().atoms.sorting.get()
    const colId = this.header().column.id
    const entry = s.find((x) => x.id === colId)
    return entry ? (entry.desc ? ' ▼' : ' ▲') : ''
  })

  constructor() {
    afterRenderEffect(() => {
      void this.dir()
      this.perf.subRenderCalls++
    })
  }
}

@Component({
  selector: 'ng60-live-select-cell-island',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      [attr.data-testid]="'r60-sel-indicator-r' + row().id"
      [style.background]="selected() ? '#dbeafe' : 'transparent'"
      style="width: 82px; flex-shrink: 0; padding: 0 6px; box-sizing: border-box;"
    >
      {{ selected() ? '[*]' : '' }}{{ cell().getValue() }}
    </div>
  `,
})
export class LiveSelectCellIslandComponent {
  readonly table =
    input.required<AngularTable<typeof liveTicksFeatures, LiveTickRow>>()
  readonly row =
    input.required<Row<typeof liveTicksFeatures, LiveTickRow>>()
  readonly cell =
    input.required<Cell<typeof liveTicksFeatures, LiveTickRow, unknown>>()
  readonly perf = ensurePerf()

  readonly selected = computed(() => {
    this.perf.subSelectorCalls++
    return Boolean(this.table().atoms.rowSelection.get()[this.row().id])
  })

  constructor() {
    afterRenderEffect(() => {
      void this.selected()
      this.perf.subRenderCalls++
    })
  }
}

@Component({
  selector: 'ng60-live-col-width-cell-island',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      [style.width.px]="width()"
      style="flex-shrink: 0; padding: 0 6px; box-sizing: border-box;"
    >
      {{ cell().getValue() }}
    </div>
  `,
})
export class LiveColWidthCellIslandComponent {
  readonly cell =
    input.required<Cell<typeof liveTicksFeatures, LiveTickRow, unknown>>()
  readonly perf = ensurePerf()

  readonly width = computed(() => {
    this.perf.subSelectorCalls++
    return this.cell().column.getSize()
  })

  constructor() {
    afterRenderEffect(() => {
      void this.width()
      this.perf.subRenderCalls++
    })
  }
}

@Component({
  selector: 'ng60-live-sort-len-cell-island',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div style="width: 82px; flex-shrink: 0; padding: 0 6px; box-sizing: border-box;">
      {{ cell().getValue() }} ({{ sortLen() }})
    </div>
  `,
})
export class LiveSortLenCellIslandComponent {
  readonly table =
    input.required<AngularTable<typeof liveTicksFeatures, LiveTickRow>>()
  readonly cell =
    input.required<Cell<typeof liveTicksFeatures, LiveTickRow, unknown>>()
  readonly perf = ensurePerf()

  readonly sortLen = computed(() => {
    this.perf.subSelectorCalls++
    return this.table().atoms.sorting.get().length
  })

  constructor() {
    afterRenderEffect(() => {
      void this.sortLen()
      this.perf.subRenderCalls++
    })
  }
}

@Component({
  selector: 'ng60-live-ticks-grid',
  standalone: true,
  imports: [
    FlexRender,
    LiveSortHeaderIslandComponent,
    LiveSelectCellIslandComponent,
    LiveColWidthCellIslandComponent,
    LiveSortLenCellIslandComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div style="border: 1px solid #cbd5e1; overflow: auto; max-height: 640px;">
      @for (hg of staticData().headerGroups; track hg.id) {
        <div
          style="display: flex; height: 30px; align-items: center; background: #f8fafc; border-bottom: 1px solid #cbd5e1;"
        >
          @for (header of hg.headers; track header.id) {
            <ng60-live-sort-header-island [table]="staticData().table" [header]="header" />
          }
        </div>
      }
      @for (item of staticData().rowCells; track item.row.id) {
        <div
          data-testid="r60-row"
          [attr.data-row-id]="item.row.id"
          [style.height.px]="rowHeight"
          style="display: flex; align-items: center; font-size: 12px; border-bottom: 1px solid #f1f5f9;"
        >
          @for (cell of item.islandCells; track cell.id; let idx = $index) {
            @if (idx === 0) {
              <ng60-live-select-cell-island
                [table]="staticData().table"
                [row]="item.row"
                [cell]="cell"
              />
            } @else if (idx <= 9) {
              <ng60-live-col-width-cell-island [cell]="cell" />
            } @else {
              <ng60-live-sort-len-cell-island
                [table]="staticData().table"
                [cell]="cell"
              />
            }
          }
          <div style="width: 82px; flex-shrink: 0; padding: 0 6px;">
            <ng-container *flexRenderCell="item.tailCell; let v">{{ v }}</ng-container>
          </div>
        </div>
      }
    </div>
  `,
})
export class LiveTicksGridComponent {
  readonly table =
    input.required<AngularTable<typeof liveTicksFeatures, LiveTickRow>>()
  readonly rowHeight = ROW_HEIGHT
  readonly perf = ensurePerf()

  readonly staticData = computed(() => {
    const t = this.table()
    this.perf.memoGridRenders++
    return untracked(() => {
      const headerGroups = t.getHeaderGroups()
      const visibleRows = t.getCoreRowModel().rows.slice(0, 20)
      const rowCells = visibleRows.map((row) => {
        const all = row.getAllCells()
        return {
          row,
          islandCells: all.slice(0, 19),
          tailCell: all[19]!,
        }
      })
      return { table: t, headerGroups, rowCells }
    })
  })
}

function buildLiveTickColumns(): Array<
  ColumnDef<typeof liveTicksFeatures, LiveTickRow, unknown>
> {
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
  return columns
}

@Component({
  selector: 'ng60-live-ticks-sub',
  standalone: true,
  imports: [LiveTicksGridComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div data-testid="r60-ready" style="font-family: sans-serif; padding: 8px;">
      <div
        style="display: flex; gap: 8px; margin-bottom: 6px; font-size: 12px; align-items: center;"
      >
        <button type="button" data-testid="r60-tick" (click)="incrementTick()">
          Tick ({{ tick() }})
        </button>
        <button
          type="button"
          data-testid="r60-sort-c0"
          (click)="toggleSortC0()"
        >
          Sort c0
        </button>
        <button
          type="button"
          data-testid="r60-select-r0"
          (click)="selectRow0()"
        >
          Select r0
        </button>
        <span>Mode: {{ isControlled ? 'controlled' : 'uncontrolled' }}</span>
        <span>MemoGrid Renders: {{ perf.memoGridRenders }}</span>
      </div>
      <ng60-live-ticks-grid [table]="table" />
    </div>
  `,
})
export class LiveTicksSubBenchComponent {
  readonly controlled = input.required<boolean>()
  readonly perf = ensurePerf()
  readonly data = generateLiveTickData(10_000)
  readonly columns = buildLiveTickColumns()
  readonly tick = signal(0)
  readonly sorting = signal<SortingState>([])
  readonly rowSelection = signal<RowSelectionState>({})
  readonly isControlled = new URLSearchParams(window.location.search).get('controlled') === '1'

  readonly table = (() => {
    const t0 = performance.now()
    const t = this.isControlled
      ? injectTable(() => {
          void this.tick()
          return {
            features: liveTicksFeatures,
            columns: this.columns,
            data: this.data,
            state: {
              sorting: this.sorting(),
              rowSelection: this.rowSelection(),
            },
            onSortingChange: (updater) => {
              this.sorting.set(
                typeof updater === 'function'
                  ? updater(this.sorting())
                  : updater,
              )
            },
            onRowSelectionChange: (updater) => {
              this.rowSelection.set(
                typeof updater === 'function'
                  ? updater(this.rowSelection())
                  : updater,
              )
            },
          }
        })
      : injectTable(() => ({
          features: liveTicksFeatures,
          columns: this.columns,
          data: this.data,
        }))
    void t.options
    this.perf.useTableMs = performance.now() - t0
    return t
  })()

  constructor() {
    const onClickCapture = () => {
      ensurePerf().inputStart = performance.now()
    }
    window.addEventListener('click', onClickCapture, true)
    inject(DestroyRef).onDestroy(() => {
      window.removeEventListener('click', onClickCapture, true)
    })

    afterRenderEffect(() => {
      void this.tick()
      void this.table.atoms.sorting.get()
      void this.table.atoms.rowSelection.get()
      this.perf.renderCount++
      markCommit()
    })

    window.__r60TriggerTick = () => {
      ensurePerf().inputStart = performance.now()
      this.tick.update((n) => n + 1)
    }

    window.__r60Inspect = () => {
      const sortEl = document.querySelector<HTMLElement>(
        '[data-testid="r60-sort-indicator-c0"]',
      )
      const selEl = document.querySelector<HTMLElement>(
        '[data-testid="r60-sel-indicator-r0"]',
      )
      const firstRow = this.table.getRowModel().rows[0]
      const firstRowText = firstRow
        ? `${firstRow.id}:${String(firstRow.getValue('c0'))}:${String(firstRow.getValue('c1'))}`
        : ''
      return {
        tick: this.tick(),
        memoGridRenders: this.perf.memoGridRenders,
        subSelectorCalls: this.perf.subSelectorCalls,
        subRenderCalls: this.perf.subRenderCalls,
        sortIndicatorText: (sortEl?.textContent ?? '').trim(),
        selectedRow0Text: (selEl?.textContent ?? '').trim(),
        firstRowId: firstRow?.id ?? '',
        firstRowText,
      }
    }
  }

  incrementTick(): void {
    this.tick.update((n) => n + 1)
  }

  toggleSortC0(): void {
    this.table.getColumn('c0')?.toggleSorting()
  }

  selectRow0(): void {
    this.table.getCoreRowModel().rows[0]?.toggleSelected(true)
  }
}
