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
import { FlexRender, injectTable } from '@tanstack/angular-table'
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
import type { Cell, Header } from '@tanstack/table-core'
import type { Wide100Row } from './shared'

@Component({
  selector: 'ng60-resize-header-island',
  standalone: true,
  imports: [FlexRender],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      [style.width.px]="width()"
      style="flex-shrink: 0; height: 30px; position: relative; padding: 4px 6px; font-size: 12px; font-weight: 600; box-sizing: border-box; border-right: 1px solid #cbd5e1; overflow: hidden; white-space: nowrap; user-select: none;"
    >
      <ng-container *flexRenderHeader="header(); let h">{{ h }}</ng-container>
      @if (!header().isPlaceholder) {
        <div
          role="button"
          tabindex="-1"
          [attr.data-testid]="'resizer-' + header().column.id"
          (mousedown)="onResizeStart($event)"
          (touchstart)="onResizeStart($event)"
          style="position: absolute; right: 0px; top: 0px; width: 8px; height: 100%; cursor: col-resize;"
        ></div>
      }
    </div>
  `,
})
export class ResizeHeaderIslandComponent {
  readonly header =
    input.required<Header<typeof resize100Features, Wide100Row, unknown>>()
  readonly perf = ensurePerf()

  readonly width = computed(() => {
    this.perf.subSelectorCalls++
    return this.header().getSize()
  })

  constructor() {
    afterRenderEffect(() => {
      void this.width()
      this.perf.subRenderCalls++
    })
  }

  onResizeStart(event: Event): void {
    this.header().getResizeHandler()(event)
  }
}

@Component({
  selector: 'ng60-resize-cell-island',
  standalone: true,
  imports: [FlexRender],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      [style.width.px]="width()"
      style="flex-shrink: 0; padding: 0 6px; box-sizing: border-box; overflow: hidden; white-space: nowrap;"
    >
      <ng-container *flexRenderCell="cell(); let v">{{ v }}</ng-container>
    </div>
  `,
})
export class ResizeCellIslandComponent {
  readonly cell =
    input.required<Cell<typeof resize100Features, Wide100Row, unknown>>()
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
  selector: 'ng60-resize-100c',
  standalone: true,
  imports: [FlexRender, ResizeHeaderIslandComponent, ResizeCellIslandComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div data-testid="r60-ready" style="font-family: sans-serif; padding: 8px;">
      <div style="font-size: 12px; margin-bottom: 6px;">
        @if (isStd()) {
          Mode: resize_100c_std | TotalWidth: {{ roundedTotalWidth() }}px
        } @else {
          Mode: resize_100c_sub | Fine-grained islands
        }
      </div>
      <div
        #scroller
        data-testid="r60-scroller"
        (scroll)="onScroll($event)"
        [style.height.px]="viewportHeight"
        style="width: 1240px; overflow: auto; border: 1px solid #cbd5e1; position: relative;"
      >
        <div
          [style.width]="isStd() ? totalWidth() + 'px' : 'max-content'"
          style="position: relative;"
        >
          <div
            style="position: sticky; top: 0px; z-index: 2; background: #f8fafc; border-bottom: 1px solid #cbd5e1;"
          >
            @for (hg of headerGroups(); track hg.id) {
              <div style="display: flex; height: 30px; align-items: center;">
                @for (header of hg.headers; track header.id) {
                  @if (isStd()) {
                    <div
                      [style.width.px]="header.getSize()"
                      style="flex-shrink: 0; height: 30px; position: relative; padding: 4px 6px; font-size: 12px; font-weight: 600; box-sizing: border-box; border-right: 1px solid #cbd5e1; overflow: hidden; white-space: nowrap; user-select: none;"
                    >
                      <ng-container *flexRenderHeader="header; let h">{{ h }}</ng-container>
                      @if (!header.isPlaceholder) {
                        <div
                          role="button"
                          tabindex="-1"
                          [attr.data-testid]="'resizer-' + header.column.id"
                          (mousedown)="header.getResizeHandler()($event)"
                          (touchstart)="header.getResizeHandler()($event)"
                          style="position: absolute; right: 0px; top: 0px; width: 8px; height: 100%; cursor: col-resize;"
                        ></div>
                      }
                    </div>
                  } @else {
                    <ng60-resize-header-island [header]="header" />
                  }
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
                style="position: absolute; top: 0px; left: 0px; display: flex; align-items: center; font-size: 12px; border-bottom: 1px solid #f1f5f9; box-sizing: border-box;"
              >
                @for (cell of row.getVisibleCells(); track cell.id) {
                  @if (isStd()) {
                    <div
                      [style.width.px]="cell.column.getSize()"
                      style="flex-shrink: 0; padding: 0 6px; box-sizing: border-box; overflow: hidden; white-space: nowrap;"
                    >
                      <ng-container *flexRenderCell="cell; let v">{{ v }}</ng-container>
                    </div>
                  } @else {
                    <ng60-resize-cell-island [cell]="cell" />
                  }
                }
              </div>
            }
          </div>
        </div>
      </div>
    </div>
  `,
})
export class Resize100cBenchComponent {
  readonly mode = input.required<'std' | 'sub'>()
  readonly perf = ensurePerf()
  readonly rowHeight = ROW_HEIGHT
  readonly viewportHeight = VIEWPORT_HEIGHT
  readonly data = generateWide100Data(10_000)
  readonly columns = generateWide100Columns()
  readonly scrollTop = signal(0)
  readonly scrollerRef = viewChild<ElementRef<HTMLDivElement>>('scroller')

  readonly table = (() => {
    const t0 = performance.now()
    const t = injectTable(() => ({
      features: resize100Features,
      data: this.data,
      columns: this.columns,
      columnResizeMode: 'onChange' as const,
      initialState: {
        columnPinning: {
          start: ['col_0', 'col_1'],
          end: ['col_98', 'col_99'],
        },
      },
    }))
    void t.options
    this.perf.useTableMs = performance.now() - t0
    return t
  })()

  readonly isStd = computed(() => this.mode() === 'std')
  readonly rows = computed(() => this.table.getRowModel().rows)
  readonly range = computed(() =>
    computeVirtualRange(this.rows(), this.scrollTop()),
  )
  readonly headerGroups = computed(() => this.table.getHeaderGroups())
  readonly totalWidth = computed(() =>
    this.isStd() ? this.table.getTotalSize() : 0,
  )
  readonly roundedTotalWidth = computed(() => Math.round(this.totalWidth()))

  constructor() {
    const onMouseMove = () => {
      ensurePerf().inputStart = performance.now()
    }
    const onMouseUp = () => {
      ensurePerf().inputStart = performance.now()
    }
    document.addEventListener('mousemove', onMouseMove, true)
    document.addEventListener('mouseup', onMouseUp, true)
    inject(DestroyRef).onDestroy(() => {
      document.removeEventListener('mousemove', onMouseMove, true)
      document.removeEventListener('mouseup', onMouseUp, true)
    })

    afterRenderEffect(() => {
      void this.table.atoms.columnSizing.get()
      void this.table.atoms.columnResizing.get()
      this.perf.renderCount++
      markCommit()
    })

    window.__r60Inspect = () => {
      const hgs = this.table.getHeaderGroups()
      const firstDom = this.scrollerRef()?.nativeElement.querySelector<HTMLElement>(
        '[data-testid="r60-row"]',
      )
      return {
        totalSize: this.table.getTotalSize(),
        col2Size: this.table.getColumn('col_2')!.getSize(),
        col3Start: this.table.getColumn('col_3')!.getStart(),
        col50Start: this.table.getColumn('col_50')!.getStart(),
        grp0Size: hgs[0]!.headers[0]!.getSize(),
        firstRowId: firstDom?.dataset.rowId ?? '',
        firstRowSampleText: (firstDom?.textContent ?? '').slice(0, 120),
        renderCount: this.perf.renderCount,
        subSelectorCalls: this.perf.subSelectorCalls,
        subRenderCalls: this.perf.subRenderCalls,
        isResizing: this.table.atoms.columnResizing.get().isResizingColumn,
      }
    }
  }

  onScroll(event: Event): void {
    this.scrollTop.set((event.target as HTMLDivElement).scrollTop)
  }
}
