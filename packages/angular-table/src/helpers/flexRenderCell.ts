import {
  DestroyRef,
  Directive,
  Injector,
  TemplateRef,
  ViewContainerRef,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core'
import { FlexViewRenderer } from '../flex-render/renderer'
import {
  FALLBACK_TO_RENDERER,
  tryResolveFastCell,
  tryResolveFastFooter,
  tryResolveFastHeader,
} from '../flex-render/stockFastPath'
import type { EmbeddedViewRef, WritableSignal } from '@angular/core'
import type { FlexRenderInputContent } from '../flex-render/renderer'
import type { FlexRenderTemplateContext } from '../flex-render/view'
import type {
  Cell,
  CellContext,
  CellData,
  Header,
  HeaderContext,
  RowData,
  TableFeatures,
} from '@tanstack/table-core'

/**
 * Simplified directive wrapper of `*flexRender`.
 *
 * Use this utility component to render headers, cells, or footers with custom markup.
 *
 * Only one prop (`cell`, `header`, or `footer`) may be passed based on the used selector.
 *
 * @example
 * ```html
 * <td *flexRenderCell="cell; let cell">{{cell}}</td>
 * <th *flexRenderHeader="header; let header">{{header}}</th>
 * <th *flexRenderFooter="footer; let footer">{{footer}}</th>
 * ```
 *
 * This replaces calling `*flexRender` directly like this:
 * ```html
 * <td *flexRender="cell.column.columnDef.cell; props: cell.getContext(); let cell">{{cell}}</td>
 * <td *flexRender="header.column.columnDef.header; props: header.getContext(); let header">{{header}}</td>
 * <td *flexRender="footer.column.columnDef.footer; props: footer.getContext(); let footer">{{footer}}</td>
 * ```
 *
 * Can be imported through {@link FlexRenderCell} or {@link FlexRender}, with
 * the latter preferred.
 *
 * @example
 * ```ts
 * import {FlexRender} from '@tanstack/angular-table'
 *
 * @Component({
 *  // ...
 *  imports: [
 *    FlexRender
 *  ]
 * })
 * ```
 */
@Directive({
  selector:
    'ng-template[flexRenderCell], ng-template[flexRenderFooter], ng-template[flexRenderHeader]',
})
export class FlexRenderCell<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData,
> {
  readonly cell = input<Cell<TFeatures, TData, TValue>>(undefined, {
    alias: 'flexRenderCell',
  })

  readonly header = input<Header<TFeatures, TData, TValue>>(undefined, {
    alias: 'flexRenderHeader',
  })

  readonly footer = input<Header<TFeatures, TData, TValue>>(undefined, {
    alias: 'flexRenderFooter',
  })

  readonly #injector = inject(Injector)
  readonly #templateRef = inject(TemplateRef)
  readonly #viewContainerRef = inject(ViewContainerRef)

  #directView: EmbeddedViewRef<unknown> | null = null
  #directContext: FlexRenderTemplateContext | null = null
  #fallbackPropsSignal: WritableSignal<
    | CellContext<TFeatures, TData, TValue>
    | HeaderContext<TFeatures, TData, TValue>
    | NonNullable<unknown>
  > | null = null
  #renderer: FlexViewRenderer<
    TFeatures,
    TData,
    TValue,
    | CellContext<TFeatures, TData, TValue>
    | HeaderContext<TFeatures, TData, TValue>
    | NonNullable<unknown>
  > | null = null

  constructor() {
    type FallbackProps =
      | CellContext<TFeatures, TData, TValue>
      | HeaderContext<TFeatures, TData, TValue>
      | NonNullable<unknown>
    type FallbackContent = FlexRenderInputContent<FallbackProps>

    const effectRef = effect(
      () => {
        const cell = this.cell()
        const header = cell ? undefined : this.header()
        const footer = cell || header ? undefined : this.footer()

        let fast: string | number | null | typeof FALLBACK_TO_RENDERER = null
        let fallbackContent: FallbackContent = null
        let fallbackProps: FallbackProps = {}

        if (cell) {
          const def = cell.column.columnDef
          const groupingCell = cell as typeof cell & {
            getIsAggregated?: () => boolean
            getIsPlaceholder?: () => boolean
          }
          const groupingDef = def as typeof def & {
            aggregatedCell?: typeof def.cell
          }
          let comp: unknown
          if (groupingCell.getIsAggregated?.()) {
            comp = groupingDef.aggregatedCell ?? def.cell
          } else if (groupingCell.getIsPlaceholder?.()) {
            comp = null
          } else {
            comp = def.cell
          }
          fast = tryResolveFastCell(comp, cell)
          if (fast === FALLBACK_TO_RENDERER) {
            fallbackContent = comp as FallbackContent
            fallbackProps = cell.getContext()
          }
        } else if (header) {
          const comp = header.column.columnDef.header
          fast = tryResolveFastHeader(comp, header)
          if (fast === FALLBACK_TO_RENDERER) {
            fallbackContent = comp as FallbackContent
            fallbackProps = header.getContext()
          }
        } else if (footer) {
          const comp = footer.column.columnDef.footer
          fast = tryResolveFastFooter(comp)
          if (fast === FALLBACK_TO_RENDERER) {
            fallbackContent = comp as FallbackContent
            fallbackProps = footer.getContext()
          }
        }

        if (fast !== FALLBACK_TO_RENDERER) {
          untracked(() => {
            if (this.#renderer) {
              this.#renderer.resetView()
            }
            this.#syncDirectPrimitive(fast)
          })
          return
        }

        const renderer = untracked(() => {
          this.#destroyDirectView()
          return this.#ensureRenderer(fallbackProps)
        })
        renderer.sync(fallbackContent, fallbackProps, this.#injector)
      },
      { injector: this.#viewContainerRef.injector },
    )

    inject(DestroyRef).onDestroy(() => {
      effectRef.destroy()
      this.#destroyDirectView()
      this.#renderer?.destroy()
      this.#renderer = null
    })
  }

  #syncDirectPrimitive(value: string | number | null): void {
    if (value === null) {
      this.#destroyDirectView()
      return
    }
    if (this.#directView && this.#directContext) {
      if (!Object.is(this.#directContext.$implicit, value)) {
        this.#directContext.$implicit = value
        this.#directView.markForCheck()
      }
      return
    }
    const context: FlexRenderTemplateContext = { $implicit: value }
    this.#directContext = context
    this.#directView = this.#viewContainerRef.createEmbeddedView(
      this.#templateRef,
      context,
    )
  }

  #destroyDirectView(): void {
    if (this.#directView) {
      this.#directView.destroy()
      this.#directView = null
      this.#directContext = null
    }
  }

  #ensureRenderer(
    props:
      | CellContext<TFeatures, TData, TValue>
      | HeaderContext<TFeatures, TData, TValue>
      | NonNullable<unknown>,
  ): FlexViewRenderer<
    TFeatures,
    TData,
    TValue,
    | CellContext<TFeatures, TData, TValue>
    | HeaderContext<TFeatures, TData, TValue>
    | NonNullable<unknown>
  > {
    if (!this.#fallbackPropsSignal) {
      this.#fallbackPropsSignal = signal(props)
    } else if (!Object.is(this.#fallbackPropsSignal(), props)) {
      this.#fallbackPropsSignal.set(props)
    }
    if (!this.#renderer) {
      const propsSignal = this.#fallbackPropsSignal
      this.#renderer = new FlexViewRenderer({
        content: () => null,
        props: propsSignal,
        injector: () => this.#injector,
        templateRef: this.#templateRef,
        viewContainerRef: this.#viewContainerRef,
      })
    }
    return this.#renderer
  }
}
