import {
  Injector,
  computed,
  effect,
  runInInjectionContext,
  untracked,
} from '@angular/core'
import { TanStackTableCellToken } from '../helpers/cell'
import { TanStackTableHeaderToken } from '../helpers/header'
import { TanStackTableToken } from '../helpers/table'
import { FlexRenderComponentProps } from './context'
import { flexRenderComponent } from './flexRenderComponent'
import { FlexRenderComponentFactory } from './flexRenderComponentFactory'
import {
  FlexRenderComponentView,
  FlexRenderTemplateView,
  mapToFlexRenderTypedContent,
} from './view'
import type {
  FlexRenderTemplateContext,
  FlexRenderTypedContent,
  FlexRenderView,
  FlexRenderViewAllowedType,
} from './view'
import type { FlexRenderComponent } from './flexRenderComponent'
import type {
  CellContext,
  CellData,
  HeaderContext,
  RowData,
  TableFeatures,
} from '@tanstack/table-core'
import type {
  EffectRef,
  TemplateRef,
  Type,
  ViewContainerRef,
} from '@angular/core'

/**
 * Content supported by the `flexRender` directive when declaring
 * a table column header/cell.
 */
export type FlexRenderContent<TProps extends NonNullable<unknown>> =
  | string
  | number
  | Type<TProps>
  | FlexRenderComponent<TProps>
  | TemplateRef<{ $implicit: TProps }>
  | null
  | Record<any, any>
  | undefined

/**
 * Input content supported by the `flexRender` directives.
 */
export type FlexRenderInputContent<TProps extends NonNullable<unknown>> =
  | number
  | string
  | ((props: TProps) => FlexRenderContent<TProps>)
  | null
  | undefined

/**
 * Options used to create a {@link FlexViewRenderer}.
 *
 * This renderer is designed to be embedded inside a directive/component that owns the
 * `ViewContainerRef` and possibly a fallback `TemplateRef`.
 */
interface RendererViewOptions<TProps extends NonNullable<unknown>> {
  /**
   * Signal-like getter that returns the latest renderable content.
   */
  content: () => FlexRenderInputContent<TProps>
  /**
   * Signal-like getter returning the current props/context object.
   */
  props: () => NoInfer<TProps>
  /**
   * Getter returning the base injector to evaluate render functions in.
   *
   * If `content` is a function, it will be executed inside this injection context
   * via `runInInjectionContext` so Angular DI works as expected.
   */
  injector: () => Injector
  /**
   * Container that will host the dynamically created view/component.
   */
  viewContainerRef: ViewContainerRef
  /**
   * Fallback template used for primitive rendering.
   *
   * The template is instantiated with `$implicit` set to the primitive string/number.
   */
  templateRef: TemplateRef<unknown>
}

/**
 * Internal view renderer used by Angular TanStack Table to implement `flexRender` directives.
 *
 * @internal Use FlexRender directives instead.
 */
export class FlexViewRenderer<
  TFeatures extends TableFeatures,
  TRowData extends RowData,
  TValue extends CellData,
  TProps extends
    | NonNullable<unknown>
    | CellContext<TFeatures, TRowData, TValue>
    | HeaderContext<TFeatures, TRowData, TValue>,
> {
  #isFirstRender = true
  #previousContent: FlexRenderInputContent<TProps> | undefined
  #previousProps: TProps | undefined
  #renderView: FlexRenderView<
    FlexRenderViewAllowedType,
    FlexRenderTypedContent
  > | null = null
  #renderEffectRef: EffectRef | null = null
  #content: () => FlexRenderInputContent<TProps>
  #props: () => TProps
  #injector: () => Injector
  #viewContainerRef: ViewContainerRef
  #templateRef: TemplateRef<unknown>
  #flexRenderComponentFactory: FlexRenderComponentFactory | null = null

  constructor(options: RendererViewOptions<TProps>) {
    this.#content = options.content
    this.#props = options.props
    this.#injector = options.injector
    this.#templateRef = options.templateRef
    this.#viewContainerRef = options.viewContainerRef
  }

  mount(): EffectRef {
    if (this.#renderEffectRef) {
      return this.#renderEffectRef
    }

    this.#renderEffectRef = effect(
      () => {
        const props = this.#props()
        const content = this.#content()
        const injector =
          typeof content === 'function' ? this.#injector() : undefined
        this.sync(content, props, injector)
      },
      { injector: this.#viewContainerRef.injector },
    )

    return this.#renderEffectRef
  }

  /**
   * Synchronizes the view for a single reactive pass. Must be invoked inside
   * the active reactive consumer (`effect`) so signals read by `content(props)`
   * are tracked by that single effect.
   */
  sync(
    content: FlexRenderInputContent<TProps>,
    props: TProps,
    injector?: Injector,
  ): void {
    const wasFirstRender = this.#isFirstRender
    const contentChanged = !wasFirstRender && this.#previousContent !== content
    const propsChanged = !wasFirstRender && this.#previousProps !== props

    this.#isFirstRender = false
    this.#previousContent = content
    this.#previousProps = props

    const resolved =
      typeof content !== 'function'
        ? content
        : runInInjectionContext(injector ?? this.#injector(), () =>
            content(props),
          )

    untracked(() => {
      if (wasFirstRender || contentChanged) {
        this.#destroyView()
        const typed = mapToFlexRenderTypedContent(resolved)
        this.#renderView = this.#renderViewByContent(typed, props)
        return
      }

      if (typeof content === 'function') {
        const typed = mapToFlexRenderTypedContent(resolved)
        if (
          typed.kind === 'null' ||
          !this.#renderView ||
          !this.#renderView.canReuse(typed)
        ) {
          this.#destroyView()
          this.#renderView = this.#renderViewByContent(typed, props)
          return
        }
        this.#renderView.content = typed
        if (propsChanged) {
          this.#renderView.updateProps(props)
        }
        this.#renderView.dirtyCheck()
        return
      }

      if (propsChanged) {
        this.#renderView?.updateProps(props)
      }
    })
  }

  resetView(): void {
    this.#destroyView()
    this.#isFirstRender = true
    this.#previousContent = undefined
    this.#previousProps = undefined
  }

  destroy(): void {
    if (this.#renderEffectRef) {
      this.#renderEffectRef.destroy()
      this.#renderEffectRef = null
    }
    this.resetView()
  }

  #destroyView(): void {
    if (this.#renderView) {
      this.#renderView.unmount()
      this.#renderView = null
    }
  }

  #getComponentFactory(): FlexRenderComponentFactory {
    if (!this.#flexRenderComponentFactory) {
      this.#flexRenderComponentFactory = new FlexRenderComponentFactory(
        this.#viewContainerRef,
      )
    }
    return this.#flexRenderComponentFactory
  }

  #renderViewByContent(
    content: FlexRenderTypedContent,
    props: TProps,
  ): FlexRenderView<FlexRenderViewAllowedType, FlexRenderTypedContent> | null {
    if (content.kind === 'primitive') {
      return this.#renderStringContent(content)
    } else if (content.kind === 'templateRef') {
      return this.#renderTemplateRefContent(content, props)
    } else if (content.kind === 'flexRenderComponent') {
      return this.#renderComponent(content)
    } else if (content.kind === 'component') {
      return this.#renderCustomComponent(content, props)
    }
    return null
  }

  #renderStringContent(
    template: Extract<FlexRenderTypedContent, { kind: 'primitive' }>,
  ): FlexRenderTemplateView {
    const context: FlexRenderTemplateContext = {
      $implicit: template.content,
    }
    const ref = this.#viewContainerRef.createEmbeddedView(
      this.#templateRef,
      context,
    )
    return new FlexRenderTemplateView(template, ref, context)
  }

  #renderTemplateRefContent(
    template: Extract<FlexRenderTypedContent, { kind: 'templateRef' }>,
    props: TProps,
  ): FlexRenderTemplateView {
    const context: FlexRenderTemplateContext = {
      $implicit: props,
    }
    const view = this.#viewContainerRef.createEmbeddedView(
      template.content,
      context,
      { injector: this.#getInjector() },
    )
    return new FlexRenderTemplateView(template, view, context)
  }

  #renderComponent(
    flexRenderComponent: Extract<
      FlexRenderTypedContent,
      { kind: 'flexRenderComponent' }
    >,
  ): FlexRenderComponentView {
    const componentInjector = this.#getInjector(
      flexRenderComponent.content.injector,
    )
    const view = this.#getComponentFactory().createComponent(
      flexRenderComponent.content,
      componentInjector,
    )
    return new FlexRenderComponentView(flexRenderComponent, view)
  }

  #renderCustomComponent(
    component: Extract<FlexRenderTypedContent, { kind: 'component' }>,
    props: TProps,
  ): FlexRenderComponentView {
    const instance = flexRenderComponent(component.content, {
      inputs: props,
    })
    const injector = this.#getInjector(instance.injector)
    const view = this.#getComponentFactory().createComponent(instance, injector)
    return new FlexRenderComponentView(component, view)
  }

  #getInjector(parentInjector?: Injector) {
    const getContext = (): Record<PropertyKey, unknown> | null => {
      const value = this.#props() as unknown
      return value !== null && typeof value === 'object'
        ? (value as Record<PropertyKey, unknown>)
        : null
    }
    const initialProps = untracked(getContext)
    const proxy = new Proxy({} as TProps, {
      get: (_, key) => {
        const ctx = getContext()
        return ctx ? Reflect.get(ctx, key, ctx) : undefined
      },
      has: (_, key) => {
        const ctx = getContext()
        return ctx ? Reflect.has(ctx, key) : false
      },
      ownKeys: () => {
        const ctx = getContext()
        return ctx ? Reflect.ownKeys(ctx) : []
      },
      getOwnPropertyDescriptor: (_, key) => {
        const ctx = getContext()
        if (!ctx) {
          return undefined
        }
        const desc = Reflect.getOwnPropertyDescriptor(ctx, key)
        return desc ? { ...desc, configurable: true } : undefined
      },
      getPrototypeOf: () => {
        const ctx = getContext()
        return ctx ? Reflect.getPrototypeOf(ctx) : Object.prototype
      },
    })

    const staticProviders = []
    if (initialProps && 'table' in initialProps) {
      staticProviders.push({
        provide: TanStackTableToken,
        useFactory: () => computed(() => getContext()?.['table']),
        deps: [],
      })
    }
    if (initialProps && 'cell' in initialProps) {
      staticProviders.push({
        provide: TanStackTableCellToken,
        useFactory: () => computed(() => getContext()?.['cell']),
        deps: [],
      })
    }
    if (initialProps && 'header' in initialProps) {
      staticProviders.push({
        provide: TanStackTableHeaderToken,
        useFactory: () => computed(() => getContext()?.['header']),
        deps: [],
      })
    }

    return Injector.create({
      parent: parentInjector ?? untracked(this.#injector),
      providers: [
        ...staticProviders,
        { provide: FlexRenderComponentProps, useValue: proxy },
      ],
    })
  }
}
