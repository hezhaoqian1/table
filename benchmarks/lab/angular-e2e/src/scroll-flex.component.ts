import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterRenderEffect,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core'
import {
  FlexRender,
  flexRenderComponent,
  injectTable,
} from '@tanstack/angular-table'
import {
  ROW_HEIGHT,
  VIEWPORT_HEIGHT,
  computeVirtualRange,
  ensurePerf,
  generateScrollFlexData,
  markCommit,
  scrollFlexFeatures,
} from './shared'
import type { ColumnDef, Row, Table } from '@tanstack/table-core'
import type { ScrollFlexRow } from './shared'

@Component({
  selector: 'ng60-select-checkbox',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<input
    type="checkbox"
    [attr.data-testid]="testId()"
    [attr.aria-label]="'Select row ' + row().id"
    [checked]="isSelected()"
    (change)="toggle($event)"
  />`,
})
export class SelectCheckboxCellComponent {
  readonly row = input.required<Row<typeof scrollFlexFeatures, ScrollFlexRow>>()
  readonly table =
    input.required<Table<typeof scrollFlexFeatures, ScrollFlexRow>>()

  readonly testId = computed(() =>
    this.row().id === this.table().getRowModel().rows[0]?.id
      ? 'r60-select-r0'
      : null,
  )

  readonly isSelected = computed(() => this.row().getIsSelected())

  toggle(event: Event): void {
    this.row().getToggleSelectedHandler()(event)
  }
}

@Component({
  selector: 'ng60-status-badge',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<span
    [style.display]="'inline-block'"
    [style.padding]="'1px 6px'"
    [style.border-radius]="'999px'"
    [style.font-size]="'11px'"
    [style.background]="bg()"
    >{{ value() }}</span
  >`,
})
export class StatusBadgeCellComponent {
  readonly value = input.required<string>()
  readonly bg = computed(() =>
    this.value() === 'Active' ? '#dcfce7' : '#f1f5f9',
  )
}

function buildScrollFlexColumns(): Array<
  ColumnDef<typeof scrollFlexFeatures, ScrollFlexRow, unknown>
> {
  const columns: Array<
    ColumnDef<typeof scrollFlexFeatures, ScrollFlexRow, unknown>
  > = [
    {
      id: 'select',
      header: 'Sel',
      size: 40,
      enableSorting: false,
      cell: ({ row, table }) =>
        flexRenderComponent(SelectCheckboxCellComponent, {
          inputs: { row, table },
        }),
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
      flexRenderComponent(StatusBadgeCellComponent, {
        inputs: { value: String(info.getValue() ?? '') },
      }),
  })
  return columns
}

@Component({
  selector: 'ng60-scroll-flex',
  standalone: true,
  imports: [FlexRender],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div data-testid="r60-ready" style="font-family: sans-serif; padding: 8px;">
      <div style="display: flex; gap: 8px; margin-bottom: 6px; font-size: 12px;">
        <button
          type="button"
          data-testid="r60-sort-c0"
          (click)="toggleSortC0()"
        >
          Sort c0
        </button>
        <span>Rows: {{ rows().length }}</span>
        <span>Renders: {{ perf.renderCount }}</span>
      </div>
      <div
        #scroller
        data-testid="r60-scroller"
        (scroll)="onScroll($event)"
        [style.height.px]="viewportHeight"
        style="overflow: auto; border: 1px solid #cbd5e1; position: relative;"
      >
        <div [style.width.px]="table.getTotalSize()" style="position: relative;">
          <div
            style="position: sticky; top: 0px; z-index: 2; background: #f8fafc; border-bottom: 1px solid #cbd5e1;"
          >
            @for (hg of headerGroups(); track hg.id) {
              <div style="display: flex; height: 30px; align-items: center;">
                @for (header of hg.headers; track header.id) {
                  <div
                    [style.width.px]="header.getSize()"
                    style="flex-shrink: 0; padding: 0 6px; font-size: 12px; font-weight: 600; box-sizing: border-box; border-right: 1px solid #e2e8f0; overflow: hidden; white-space: nowrap;"
                  >
                    <ng-container *flexRenderHeader="header; let h">{{ h }}</ng-container>{{ sortDirFor(header.column.id) }}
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
                [attr.data-selected]="isRowSelected(row.id) ? '1' : '0'"
                [style.height.px]="rowHeight"
                [style.transform]="'translateY(' + (range().startIdx + i) * rowHeight + 'px)'"
                [style.background]="isRowSelected(row.id) ? '#e8f0fe' : '#fff'"
                style="position: absolute; top: 0px; left: 0px; width: 100%; display: flex; align-items: center; font-size: 12px; border-bottom: 1px solid #f1f5f9; box-sizing: border-box;"
              >
                @for (cell of row.getVisibleCells(); track cell.id) {
                  <div
                    [style.width.px]="cell.column.getSize()"
                    style="flex-shrink: 0; padding: 0 6px; box-sizing: border-box; overflow: hidden; white-space: nowrap;"
                  >
                    <ng-container *flexRenderCell="cell; let v">{{ v }}</ng-container>
                  </div>
                }
              </div>
            }
          </div>
        </div>
      </div>
    </div>
  `,
})
export class ScrollFlexBenchComponent {
  readonly perf = ensurePerf()
  readonly rowHeight = ROW_HEIGHT
  readonly viewportHeight = VIEWPORT_HEIGHT
  readonly data = generateScrollFlexData(100_000)
  readonly columns = buildScrollFlexColumns()
  readonly scrollTop = signal(0)
  readonly scrollerRef = viewChild<ElementRef<HTMLDivElement>>('scroller')

  readonly table = (() => {
    const t0 = performance.now()
    const t = injectTable(() => ({
      features: scrollFlexFeatures,
      columns: this.columns,
      data: this.data,
      initialState: {
        columnPinning: { start: ['select', 'c0', 'c1'], end: [] },
      },
    }))
    // Trigger lazy init to mirror eager table creation timing across frameworks
    void t.options
    this.perf.useTableMs = performance.now() - t0
    return t
  })()

  readonly rows = computed(() => this.table.getRowModel().rows)
  readonly range = computed(() =>
    computeVirtualRange(this.rows(), this.scrollTop()),
  )
  readonly headerGroups = computed(() => this.table.getHeaderGroups())
  readonly sorting = computed(() => this.table.atoms.sorting.get())
  readonly rowSelection = computed(() => this.table.atoms.rowSelection.get())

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
      void this.sorting()
      void this.rowSelection()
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
        subSelectorCalls: this.perf.subSelectorCalls,
        sortState: this.table.atoms.sorting.get(),
        selectedCount: Object.keys(this.table.atoms.rowSelection.get()).length,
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

  sortDirFor(colId: string): string {
    this.perf.subSelectorCalls++
    const entry = this.sorting().find((x) => x.id === colId)
    return entry ? (entry.desc ? ' ▼' : ' ▲') : ''
  }

  isRowSelected(rowId: string): boolean {
    this.perf.subSelectorCalls++
    return Boolean(this.rowSelection()[rowId])
  }
}
