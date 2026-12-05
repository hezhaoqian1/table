import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterRenderEffect,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core'
import {
  FlexRender,
  TanStackTable,
  TanStackTableCell,
  TanStackTableHeader,
  createTableHook,
} from '@tanstack/angular-table'
import {
  ROW_HEIGHT,
  VIEWPORT_HEIGHT,
  composableFeatures,
  computeVirtualRange,
  ensurePerf,
  generateComposableData,
  markCommit,
} from './shared'
import type { ColumnDef } from '@tanstack/table-core'
import type { ComposableRow } from './shared'

@Component({
  selector: 'ng60-comp-status-bar',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<span>Sort: {{ sortLabel() }}</span>`,
})
export class CompStatusBarComponent {
  readonly table = compHook.injectTableContext<ComposableRow>()
  readonly sortLabel = computed(() => {
    const s = this.table().atoms.sorting.get()
    return s.length > 0 ? `${s[0]!.id}:${s[0]!.desc ? 'desc' : 'asc'}` : 'none'
  })

  constructor() {
    ensurePerf().tableContextRenders++
  }
}

@Component({
  selector: 'ng60-comp-row-count',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<span>Rows: {{ rowCount() }}</span>`,
})
export class CompRowCountComponent {
  readonly table = compHook.injectTableContext<ComposableRow>()
  readonly rowCount = computed(() => this.table().getRowModel().rows.length)

  constructor() {
    ensurePerf().tableContextRenders++
  }
}

@Component({
  selector: 'ng60-comp-sort-badge',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<span>{{ badge() }}</span>`,
})
export class CompSortBadgeComponent {
  readonly header = compHook.injectTableHeaderContext<unknown, ComposableRow>()
  readonly badge = computed(() => {
    const dir = this.header().column.getIsSorted()
    return dir === 'asc' ? ' ▲' : dir === 'desc' ? ' ▼' : ''
  })
}

@Component({
  selector: 'ng60-comp-formatted-cell',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<span>{{ formatted() }}</span>`,
})
export class CompFormattedCellComponent {
  readonly cell = compHook.injectTableCellContext<number, ComposableRow>()
  readonly formatted = computed(() => {
    const v = this.cell().getValue()
    return typeof v === 'number' ? v.toFixed(1) : String(v ?? '')
  })
}

export const compHook = createTableHook({
  features: composableFeatures,
  tableComponents: {
    StatusBar: CompStatusBarComponent,
    RowCount: CompRowCountComponent,
  },
  headerComponents: {
    SortBadge: CompSortBadgeComponent,
  },
  cellComponents: {
    FormattedCell: CompFormattedCellComponent,
  },
})

function buildComposableColumns(): Array<
  ColumnDef<typeof composableFeatures, ComposableRow, unknown>
> {
  const columns: Array<
    ColumnDef<typeof composableFeatures, ComposableRow, unknown>
  > = []
  for (let c = 0; c < 18; c++) {
    columns.push({
      id: `c${c}`,
      accessorKey: `c${c}`,
      header: `Col ${c}`,
    })
  }
  for (let m = 0; m < 7; m++) {
    columns.push({
      id: `m${m}`,
      accessorKey: `m${m}`,
      header: `Metric ${m}`,
    })
  }
  return columns
}

@Component({
  selector: 'ng60-composable-scroll',
  standalone: true,
  imports: [
    FlexRender,
    TanStackTable,
    TanStackTableHeader,
    TanStackTableCell,
    CompStatusBarComponent,
    CompRowCountComponent,
    CompSortBadgeComponent,
    CompFormattedCellComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div [tanStackTable]="table">
      <div data-testid="r60-ready" style="font-family: sans-serif; padding: 8px;">
        <div
          style="display: flex; gap: 12px; margin-bottom: 6px; font-size: 12px; align-items: center;"
        >
          <button
            type="button"
            data-testid="r60-sort-c0"
            (click)="toggleSortC0()"
          >
            Sort c0
          </button>
          <ng60-comp-status-bar />
          <ng60-comp-row-count />
          <span>Renders: {{ perf.renderCount }}</span>
        </div>
        <div
          #scroller
          data-testid="r60-scroller"
          (scroll)="onScroll($event)"
          [style.height.px]="viewportHeight"
          style="overflow: auto; border: 1px solid #cbd5e1; position: relative;"
        >
          <div [style.width.px]="tableWidth" style="position: relative;">
            <div
              style="position: sticky; top: 0px; z-index: 2; background: #f8fafc; border-bottom: 1px solid #cbd5e1;"
            >
              @for (hg of headerGroups(); track hg.id) {
                <div style="display: flex; height: 30px; align-items: center;">
                  @for (header of hg.headers; track header.id) {
                    <div
                      [tanStackTableHeader]="table.appHeader(header)"
                      [style.width.px]="header.column.id.startsWith('m') ? 86 : 92"
                      style="flex-shrink: 0; padding: 0 6px; font-size: 12px; font-weight: 600; box-sizing: border-box; border-right: 1px solid #e2e8f0; overflow: hidden; white-space: nowrap;"
                    >
                      <ng-container *flexRenderHeader="header; let h">{{ h }}</ng-container><ng60-comp-sort-badge />
                    </div>
                  }
                </div>
              }
            </div>
            <div [style.height.px]="range().totalSize" style="position: relative;">
              @for (row of range().rows; track row.id; let i = $index) {
                <div
                  data-testid="r60-row"
                  [attr.data-row-id]="row.id"
                  [style.height.px]="rowHeight"
                  [style.transform]="'translateY(' + (range().startIdx + i) * rowHeight + 'px)'"
                  style="position: absolute; top: 0px; left: 0px; width: 100%; display: flex; align-items: center; font-size: 12px; border-bottom: 1px solid #f1f5f9; box-sizing: border-box;"
                >
                  @for (cell of row.getAllCells(); track cell.id) {
                    <div
                      [tanStackTableCell]="table.appCell(cell)"
                      [style.width.px]="cell.column.id.startsWith('m') ? 86 : 92"
                      style="flex-shrink: 0; padding: 0 6px; box-sizing: border-box; overflow: hidden; white-space: nowrap;"
                    >
                      @if (cell.column.id.startsWith('m')) {
                        <ng60-comp-formatted-cell />
                      } @else {
                        <ng-container *flexRenderCell="cell; let v">{{ v }}</ng-container>
                      }
                    </div>
                  }
                </div>
              }
            </div>
          </div>
        </div>
      </div>
    </div>
  `,
})
export class ComposableScrollBenchComponent {
  readonly perf = ensurePerf()
  readonly rowHeight = ROW_HEIGHT
  readonly viewportHeight = VIEWPORT_HEIGHT
  readonly tableWidth = 18 * 92 + 7 * 86
  readonly data = generateComposableData(100_000)
  readonly columns = buildComposableColumns()
  readonly scrollTop = signal(0)
  readonly scrollerRef = viewChild<ElementRef<HTMLDivElement>>('scroller')

  readonly table = (() => {
    const t0 = performance.now()
    const t = compHook.injectAppTable(() => ({
      columns: this.columns,
      data: this.data,
    }))
    void t.options
    this.perf.useTableMs = performance.now() - t0
    return t
  })()

  readonly rows = computed(() => this.table.getRowModel().rows)
  readonly range = computed(() =>
    computeVirtualRange(this.rows(), this.scrollTop()),
  )
  readonly headerGroups = computed(() => this.table.getHeaderGroups())

  constructor() {
    const onClickCapture = () => {
      ensurePerf().inputStart = performance.now()
    }
    window.addEventListener('click', onClickCapture, true)
    inject(DestroyRef).onDestroy(() => {
      window.removeEventListener('click', onClickCapture, true)
    })

    afterRenderEffect(() => {
      const r = this.range()
      void r.startIdx
      void r.rows
      void this.table.atoms.sorting.get()
      this.perf.renderCount++
      markCommit()
    })

    window.__r60Inspect = () => {
      const el = this.scrollerRef()?.nativeElement
      const domRows = el
        ? Array.from(el.querySelectorAll<HTMLElement>('[data-testid="r60-row"]'))
        : []
      const firstDom = domRows[0]
      const lastDom = domRows[domRows.length - 1]
      return {
        firstRowId: firstDom?.dataset.rowId ?? '',
        lastRowId: lastDom?.dataset.rowId ?? '',
        visibleRowCount: domRows.length,
        firstRowText: firstDom?.textContent ?? '',
        lastRowText: lastDom?.textContent ?? '',
        renderCount: this.perf.renderCount,
        tableContextRenders: this.perf.tableContextRenders,
        sortState: this.table.atoms.sorting.get(),
      }
    }
  }

  toggleSortC0(): void {
    this.table.getColumn('c0')?.toggleSorting()
  }

  onScroll(event: Event): void {
    ensurePerf().inputStart = performance.now()
    this.scrollTop.set((event.target as HTMLDivElement).scrollTop)
  }
}
