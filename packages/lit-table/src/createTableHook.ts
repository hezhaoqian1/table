import { createColumnHelper as coreCreateColumnHelper } from '@tanstack/table-core'
import { ContextConsumer, ContextProvider, createContext } from '@lit/context'
import { FlexRender } from './flexRender'
import {
  renderCellDirect,
  renderFooterDirect,
  renderHeaderDirect,
} from './flexRenderDirect'
import { getTableStockTracker } from './stockDefaultsProbe'
import { TableController } from './TableController'
import type { Context } from '@lit/context'
import type { LitRenderable } from './flexRender'
import type { TableStockTracker } from './stockDefaultsProbe'
import type { LitTable } from './TableController'
import type { ReactiveControllerHost } from 'lit'
import type {
  AccessorFn,
  AccessorFnColumnDef,
  AccessorKeyColumnDef,
  Cell,
  CellContext,
  CellData,
  Column,
  ColumnDef,
  DeepKeys,
  DeepValue,
  DisplayColumnDef,
  GroupColumnDef,
  Header,
  IdentifiedColumnDef,
  NoInfer,
  Row,
  RowData,
  Table,
  TableFeatures,
  TableOptions,
  TableState,
} from '@tanstack/table-core'

const hasOwn = Object.prototype.hasOwnProperty
const propIsEnumerable = Object.prototype.propertyIsEnumerable

function hasCellProtoCollision(
  proto: object,
  keys: Array<string>,
  extras: Record<PropertyKey, unknown>,
  cellTable: { _cellInstanceInitFns?: Array<unknown> },
): boolean {
  if (
    proto === Object.prototype ||
    !Object.isExtensible(proto) ||
    Object.getOwnPropertySymbols(extras).length > 0 ||
    (cellTable._cellInstanceInitFns?.length ?? 0) > 0
  ) {
    return true
  }
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!
    if (
      key in proto ||
      key === 'column' ||
      key === 'id' ||
      key === 'row' ||
      key === 'table' ||
      key === '_context' ||
      key.startsWith('_memo_')
    ) {
      return true
    }
  }
  return false
}

function hasHeaderProtoCollision(
  proto: object,
  keys: Array<string>,
  extras: Record<PropertyKey, unknown>,
  headerTable: { _headerInstanceInitFns?: Array<unknown> },
): boolean {
  if (
    proto === Object.prototype ||
    !Object.isExtensible(proto) ||
    Object.getOwnPropertySymbols(extras).length > 0 ||
    (headerTable._headerInstanceInitFns?.length ?? 0) > 0
  ) {
    return true
  }
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!
    if (
      key in proto ||
      key === 'colSpan' ||
      key === 'column' ||
      key === 'depth' ||
      key === 'headerGroup' ||
      key === 'id' ||
      key === 'index' ||
      key === 'isPlaceholder' ||
      key === 'placeholderId' ||
      key === 'rowSpan' ||
      key === 'subHeaders' ||
      key === 'table' ||
      key === '_context' ||
      key.startsWith('_memo_')
    ) {
      return true
    }
  }
  return false
}

export type ComponentType<T extends Record<string, any>> = (props: T) => any

export type BoundComponents<
  TComponents extends Record<string, ComponentType<any>>,
> = {
  [TKey in keyof TComponents]: () => ReturnType<TComponents[TKey]>
}

// =============================================================================
// Enhanced Context Types with Pre-bound Components
// =============================================================================

/**
 * Enhanced CellContext with pre-bound cell components.
 * The `cell` property includes the registered cellComponents.
 */
export type AppCellContext<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData,
  TCellComponents extends Record<string, ComponentType<any>>,
> = {
  cell: Cell<TFeatures, TData, TValue> &
    BoundComponents<TCellComponents> & {
      FlexRender: () => LitRenderable
    }
  column: Column<TFeatures, TData, TValue>
  getValue: CellContext<TFeatures, TData, TValue>['getValue']
  renderValue: CellContext<TFeatures, TData, TValue>['renderValue']
  row: Row<TFeatures, TData>
  table: Table<TFeatures, TData>
}

/**
 * Enhanced HeaderContext with pre-bound header components.
 * The `header` property includes the registered headerComponents.
 */
export type AppHeaderContext<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData,
  THeaderComponents extends Record<string, ComponentType<any>>,
> = {
  column: Column<TFeatures, TData, TValue>
  header: Header<TFeatures, TData, TValue> &
    BoundComponents<THeaderComponents> & {
      FlexRender: () => LitRenderable
    }
  table: Table<TFeatures, TData>
}

// =============================================================================
// Enhanced Column Definition Types
// =============================================================================

/**
 * Template type for column definitions that can be a string or a function.
 */
export type AppColumnDefTemplate<TProps extends object> =
  string | ((props: TProps) => any)

/**
 * Enhanced column definition base with pre-bound components in cell/header/footer contexts.
 */
export type AppColumnDefBase<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData,
  TCellComponents extends Record<string, ComponentType<any>>,
  THeaderComponents extends Record<string, ComponentType<any>>,
> = Omit<
  IdentifiedColumnDef<TFeatures, TData, TValue>,
  'cell' | 'header' | 'footer'
> & {
  cell?: AppColumnDefTemplate<
    AppCellContext<TFeatures, TData, TValue, TCellComponents>
  >
  header?: AppColumnDefTemplate<
    AppHeaderContext<TFeatures, TData, TValue, THeaderComponents>
  >
  footer?: AppColumnDefTemplate<
    AppHeaderContext<TFeatures, TData, TValue, THeaderComponents>
  >
}

/**
 * Enhanced display column definition with pre-bound components.
 */
export type AppDisplayColumnDef<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TCellComponents extends Record<string, ComponentType<any>>,
  THeaderComponents extends Record<string, ComponentType<any>>,
> = Omit<
  DisplayColumnDef<TFeatures, TData, unknown>,
  'cell' | 'header' | 'footer'
> & {
  cell?: AppColumnDefTemplate<
    AppCellContext<TFeatures, TData, unknown, TCellComponents>
  >
  header?: AppColumnDefTemplate<
    AppHeaderContext<TFeatures, TData, unknown, THeaderComponents>
  >
  footer?: AppColumnDefTemplate<
    AppHeaderContext<TFeatures, TData, unknown, THeaderComponents>
  >
}

/**
 * Enhanced group column definition with pre-bound components.
 */
export type AppGroupColumnDef<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TCellComponents extends Record<string, ComponentType<any>>,
  THeaderComponents extends Record<string, ComponentType<any>>,
> = Omit<
  GroupColumnDef<TFeatures, TData, unknown>,
  'cell' | 'header' | 'footer' | 'columns'
> & {
  cell?: AppColumnDefTemplate<
    AppCellContext<TFeatures, TData, unknown, TCellComponents>
  >
  header?: AppColumnDefTemplate<
    AppHeaderContext<TFeatures, TData, unknown, THeaderComponents>
  >
  footer?: AppColumnDefTemplate<
    AppHeaderContext<TFeatures, TData, unknown, THeaderComponents>
  >
  columns?: ReadonlyArray<ColumnDef<TFeatures, TData, unknown>>
}

// =============================================================================
// Enhanced Column Helper Type
// =============================================================================

/**
 * Enhanced column helper with pre-bound components in cell/header/footer contexts.
 * This enables TypeScript to know about the registered components when defining columns.
 */
export type AppColumnHelper<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TCellComponents extends Record<string, ComponentType<any>>,
  THeaderComponents extends Record<string, ComponentType<any>>,
> = {
  /**
   * Creates a data column definition with an accessor key or function.
   * The cell, header, and footer contexts include pre-bound components.
   */
  accessor: <
    TAccessor extends AccessorFn<TData> | DeepKeys<TData>,
    TValue extends (TAccessor extends AccessorFn<TData, infer TReturn>
      ? TReturn
      : TAccessor extends DeepKeys<TData>
        ? DeepValue<TData, TAccessor>
        : never),
  >(
    accessor: TAccessor,
    column: TAccessor extends AccessorFn<TData>
      ? AppColumnDefBase<
          TFeatures,
          TData,
          TValue,
          TCellComponents,
          THeaderComponents
        > & { id: string }
      : AppColumnDefBase<
          TFeatures,
          TData,
          TValue,
          TCellComponents,
          THeaderComponents
        >,
  ) => TAccessor extends AccessorFn<TData>
    ? AccessorFnColumnDef<TFeatures, TData, TValue>
    : AccessorKeyColumnDef<TFeatures, TData, TValue>

  /**
   * Wraps an array of column definitions to preserve each column's individual TValue type.
   */
  columns: <TColumns extends ReadonlyArray<ColumnDef<TFeatures, TData, any>>>(
    columns: [...TColumns],
  ) => Array<ColumnDef<TFeatures, TData, any>> & [...TColumns]

  /**
   * Creates a display column definition for non-data columns.
   * The cell, header, and footer contexts include pre-bound components.
   */
  display: (
    column: AppDisplayColumnDef<
      TFeatures,
      TData,
      TCellComponents,
      THeaderComponents
    >,
  ) => DisplayColumnDef<TFeatures, TData, unknown>

  /**
   * Creates a group column definition with nested child columns.
   * The cell, header, and footer contexts include pre-bound components.
   */
  group: (
    column: AppGroupColumnDef<
      TFeatures,
      TData,
      TCellComponents,
      THeaderComponents
    >,
  ) => GroupColumnDef<TFeatures, TData, unknown>
}

// =============================================================================
// CreateTableHook Options and Props
// =============================================================================

/**
 * Options for creating a table hook with pre-bound components and default table options.
 * Extends all TableOptions except 'columns' | 'data' | 'store' | 'state' | 'initialState'.
 */
export type CreateTableHookOptions<
  TFeatures extends TableFeatures,
  TTableComponents extends Record<string, ComponentType<any>>,
  TCellComponents extends Record<string, ComponentType<any>>,
  THeaderComponents extends Record<string, ComponentType<any>>,
> = Omit<
  TableOptions<TFeatures, any>,
  'columns' | 'data' | 'store' | 'state' | 'initialState'
> & {
  /**
   * Table-level components that need access to the table instance.
   * These are available directly on the table object returned by useAppTable.
   * Use `useTableContext()` inside these components.
   * @example { PaginationControls, GlobalFilter, RowCount }
   */
  tableComponents?: TTableComponents
  /**
   * Cell-level components that need access to the cell instance.
   * These are available on the cell object passed to AppCell's children.
   * Use `useCellContext()` inside these components.
   * @example { TextCell, NumberCell, DateCell, CurrencyCell }
   */
  cellComponents?: TCellComponents
  /**
   * Header-level components that need access to the header instance.
   * These are available on the header object passed to AppHeader/AppFooter's children.
   * Use `useHeaderContext()` inside these components.
   * @example { SortIndicator, ColumnFilter, ResizeHandle }
   */
  headerComponents?: THeaderComponents
}

/**
 * Extended table API returned by useAppTable with all App wrapper functions
 */
export type AppLitTable<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TSelected,
  TTableComponents extends Record<string, ComponentType<any>>,
  TCellComponents extends Record<string, ComponentType<any>>,
  THeaderComponents extends Record<string, ComponentType<any>>,
> = LitTable<TFeatures, TData, TSelected> &
  NoInfer<TTableComponents> & {
    /**
     * Wraps a cell and provides cell context with pre-bound cellComponents.
     * @example
     * ```ts
     * ${table.AppCell(cell, (c) => html`<td>${c.FlexRender()}</td>`)}
     * ```
     */
    AppCell: <TValue extends CellData = CellData>(
      cell: Cell<TFeatures, TData, TValue>,
      renderFn: (
        cell: Cell<TFeatures, TData, TValue> &
          BoundComponents<TCellComponents> & {
            FlexRender: () => LitRenderable
          },
      ) => LitRenderable,
    ) => LitRenderable
    /**
     * Wraps a header and provides header context with pre-bound headerComponents.
     * @example
     * ```ts
     * ${table.AppHeader(header, (h) => html`<th>${h.FlexRender()}</th>`)}
     * ```
     */
    AppHeader: <TValue extends CellData = CellData>(
      header: Header<TFeatures, TData, TValue>,
      renderFn: (
        header: Header<TFeatures, TData, TValue> &
          BoundComponents<THeaderComponents> & {
            FlexRender: () => LitRenderable
          },
      ) => LitRenderable,
    ) => LitRenderable
    /**
     * Wraps a footer and provides header context with pre-bound headerComponents.
     * @example
     * ```ts
     * ${table.AppFooter(footer, (f) => html`<td>${f.FlexRender()}</td>`)}
     * ```
     */
    AppFooter: <TValue extends CellData = CellData>(
      header: Header<TFeatures, TData, TValue>,
      renderFn: (
        header: Header<TFeatures, TData, TValue> &
          BoundComponents<THeaderComponents> & {
            FlexRender: () => LitRenderable
          },
      ) => LitRenderable,
    ) => LitRenderable
    /**
     * Convenience FlexRender function attached to the table instance.
     * Renders cell, header, or footer content from column definitions.
     * @example
     * ```ts
     * ${table.FlexRender({ header })}
     * ${table.FlexRender({ cell })}
     * ${table.FlexRender({ footer: header })}
     * ```
     */
    FlexRender: typeof FlexRender
  }

export interface CreateTableHookResult<
  TFeatures extends TableFeatures,
  TTableComponents extends Record<string, ComponentType<any>>,
  TCellComponents extends Record<string, ComponentType<any>>,
  THeaderComponents extends Record<string, ComponentType<any>>,
> {
  /** The features object that was passed to `createTableHook`. */
  appFeatures: TFeatures
  /**
   * A column helper pre-bound to `TFeatures` and the registered components, so
   * the cell/header/footer render props expose the bound components.
   */
  createAppColumnHelper: <TData extends RowData>() => AppColumnHelper<
    TFeatures,
    TData,
    TCellComponents,
    THeaderComponents
  >
  /**
   * Creates a controller-like object whose `table()` method returns a table with
   * the `App*` wrapper functions, a bound `FlexRender`, and the registered
   * `tableComponents` attached. `TData` is inferred from the `data` option.
   */
  useAppTable: <TData extends RowData, TSelected = TableState<TFeatures>>(
    host: ReactiveControllerHost & HTMLElement,
    tableOptions: Omit<TableOptions<TFeatures, TData>, 'features'>,
    selector?: (state: TableState<TFeatures>) => TSelected,
  ) => {
    table: () => AppLitTable<
      TFeatures,
      TData,
      TSelected,
      TTableComponents,
      TCellComponents,
      THeaderComponents
    >
  }
  /**
   * Reads the table provided by the nearest ancestor that called `useAppTable`,
   * via a `@lit/context` `ContextConsumer`. This is the BARE `LitTable` written
   * to the provider, not the extended `AppLitTable`.
   */
  useTableContext: <TData extends RowData = RowData>(
    host: ReactiveControllerHost & HTMLElement,
  ) => ContextConsumer<
    Context<symbol, LitTable<TFeatures, TData, any>>,
    ReactiveControllerHost & HTMLElement
  >
  /**
   * Reads the cell instance from a `@lit/context` `ContextConsumer`. lit never
   * provides an extended cell through context, so this is a BARE `Cell`.
   */
  useCellContext: <TValue extends CellData = CellData>(
    host: ReactiveControllerHost & HTMLElement,
  ) => ContextConsumer<
    Context<symbol, Cell<TFeatures, any, TValue>>,
    ReactiveControllerHost & HTMLElement
  >
  /**
   * Reads the header instance from a `@lit/context` `ContextConsumer`. lit never
   * provides an extended header through context, so this is a BARE `Header`.
   */
  useHeaderContext: <TValue extends CellData = CellData>(
    host: ReactiveControllerHost & HTMLElement,
  ) => ContextConsumer<
    Context<symbol, Header<TFeatures, any, TValue>>,
    ReactiveControllerHost & HTMLElement
  >
}

/**
 * Creates a custom table hook with pre-bound components for composition.
 *
 * This is the table equivalent of TanStack Form's `createFormHook`. It allows you to:
 * - Define features, row models, and default options once, shared across all tables
 * - Register reusable table, cell, and header components
 * - Access table/cell/header instances via `@lit/context` in those components
 * - Get a `useAppTable` hook that returns an extended table with App wrapper functions
 * - Get a `createAppColumnHelper` function pre-bound to your features
 *
 * @example
 * ```ts
 * // hooks/table.ts
 * export const {
 *   createAppColumnHelper,
 *   useAppTable,
 *   useTableContext,
 *   useCellContext,
 *   useHeaderContext,
 * } = createTableHook({
 *   features: tableFeatures({
 *     rowPaginationFeature,
 *     rowSortingFeature,
 *     columnFilteringFeature,
 *     paginatedRowModel: createPaginatedRowModel(),
 *     sortedRowModel: createSortedRowModel(),
 *     filteredRowModel: createFilteredRowModel(),
 *     sortFns,
 *     filterFns,
 *   }),
 *   tableComponents: { PaginationControls, RowCount },
 *   cellComponents: { TextCell, NumberCell },
 *   headerComponents: { SortIndicator, ColumnFilter },
 * })
 *
 * // Create column helper with TFeatures already bound
 * const columnHelper = createAppColumnHelper<Person>()
 *
 * // my-table.ts
 * @customElement('my-table')
 * class MyTable extends LitElement {
 *   private appTable = useAppTable(this, {
 *     columns,
 *     data: this.data,
 *   })
 *
 *   protected render() {
 *     const table = this.appTable.table()
 *
 *     return html`
 *       <table>
 *         <thead>
 *           ${repeat(table.getHeaderGroups(), (hg) => hg.id, (hg) => html`
 *             <tr>
 *               ${hg.headers.map((h) => table.AppHeader(h, (header) => html`
 *                 <th>${header.FlexRender()}</th>
 *               `))}
 *             </tr>
 *           `)}
 *         </thead>
 *         <tbody>
 *           ${table.getRowModel().rows.map((row) => html`
 *             <tr>
 *               ${row.getAllCells().map((c) => table.AppCell(c, (cell) => html`
 *                 <td>${cell.FlexRender()}</td>
 *               `))}
 *             </tr>
 *           `)}
 *         </tbody>
 *       </table>
 *     `
 *   }
 * }
 * ```
 */
export function createTableHook<
  TFeatures extends TableFeatures,
  const TTableComponents extends Record<string, ComponentType<any>>,
  const TCellComponents extends Record<string, ComponentType<any>>,
  const THeaderComponents extends Record<string, ComponentType<any>>,
>({
  tableComponents,
  cellComponents,
  headerComponents,
  ...defaultTableOptions
}: CreateTableHookOptions<
  TFeatures,
  TTableComponents,
  TCellComponents,
  THeaderComponents
>): CreateTableHookResult<
  TFeatures,
  TTableComponents,
  TCellComponents,
  THeaderComponents
> {
  // Create context keys for @lit/context
  const tableContext = createContext<LitTable<TFeatures, any, any>>(
    Symbol('tanstack-table'),
  )
  const cellContext = createContext<Cell<TFeatures, any, any>>(
    Symbol('tanstack-cell'),
  )
  const headerContext = createContext<Header<TFeatures, any, any>>(
    Symbol('tanstack-header'),
  )

  /**
   * Create a column helper pre-bound to the features and components configured in this table hook.
   * The cell, header, and footer contexts include pre-bound components (e.g., `cell.TextCell`).
   * @example
   * ```ts
   * const columnHelper = createAppColumnHelper<Person>()
   *
   * const columns = [
   *   columnHelper.accessor('firstName', {
   *     header: 'First Name',
   *     cell: ({ cell }) => cell.FlexRender(), // cell has pre-bound components!
   *   }),
   *   columnHelper.accessor('age', {
   *     header: 'Age',
   *     cell: ({ cell }) => cell.NumberCell(),
   *   }),
   * ]
   * ```
   */
  function createAppColumnHelper<TData extends RowData>(): AppColumnHelper<
    TFeatures,
    TData,
    TCellComponents,
    THeaderComponents
  > {
    // The runtime implementation is the same - components are attached at render time
    // This cast provides the enhanced types for column definitions
    return coreCreateColumnHelper<TFeatures, TData>() as AppColumnHelper<
      TFeatures,
      TData,
      TCellComponents,
      THeaderComponents
    >
  }

  /**
   * Access the table instance from within a custom element that is a descendant
   * of the element using `useAppTable`.
   * Uses `@lit/context` ContextConsumer to retrieve the table from the nearest ancestor provider.
   * TFeatures is already known from the createTableHook call.
   *
   * @example
   * ```ts
   * @customElement('pagination-controls')
   * class PaginationControls extends LitElement {
   *   private _table = useTableContext(this)
   *
   *   protected render() {
   *     const table = this._table.value
   *     if (!table) return html``
   *     return html`
   *       <button @click=${() => table.previousPage()}>Prev</button>
   *       <button @click=${() => table.nextPage()}>Next</button>
   *     `
   *   }
   * }
   * ```
   */
  function useTableContext<TData extends RowData = RowData>(
    host: ReactiveControllerHost & HTMLElement,
  ): ContextConsumer<
    Context<symbol, LitTable<TFeatures, TData, any>>,
    ReactiveControllerHost & HTMLElement
  > {
    return new ContextConsumer(host, {
      context: tableContext,
      subscribe: true,
    })
  }

  /**
   * Access the cell instance from within a custom element that is a descendant
   * of an element providing cell context.
   * Uses `@lit/context` ContextConsumer to retrieve the cell.
   * TFeatures is already known from the createTableHook call.
   *
   * @example
   * ```ts
   * @customElement('text-cell')
   * class TextCell extends LitElement {
   *   private _cell = useCellContext(this)
   *
   *   protected render() {
   *     const cell = this._cell.value
   *     if (!cell) return html``
   *     return html`<span>${cell.getValue()}</span>`
   *   }
   * }
   * ```
   */
  function useCellContext<TValue extends CellData = CellData>(
    host: ReactiveControllerHost & HTMLElement,
  ): ContextConsumer<
    Context<symbol, Cell<TFeatures, any, TValue>>,
    ReactiveControllerHost & HTMLElement
  > {
    return new ContextConsumer(host, {
      context: cellContext,
      subscribe: true,
    })
  }

  /**
   * Access the header instance from within a custom element that is a descendant
   * of an element providing header context.
   * Uses `@lit/context` ContextConsumer to retrieve the header.
   * TFeatures is already known from the createTableHook call.
   *
   * @example
   * ```ts
   * @customElement('sort-indicator')
   * class SortIndicator extends LitElement {
   *   private _header = useHeaderContext(this)
   *
   *   protected render() {
   *     const header = this._header.value
   *     if (!header) return html``
   *     const sorted = header.column.getIsSorted()
   *     return html`${sorted === 'asc' ? '🔼' : sorted === 'desc' ? '🔽' : ''}`
   *   }
   * }
   * ```
   */
  function useHeaderContext<TValue extends CellData = CellData>(
    host: ReactiveControllerHost & HTMLElement,
  ): ContextConsumer<
    Context<symbol, Header<TFeatures, any, TValue>>,
    ReactiveControllerHost & HTMLElement
  > {
    return new ContextConsumer(host, {
      context: headerContext,
      subscribe: true,
    })
  }

  /**
   * Enhanced table hook that returns a controller-like object with a `table()` method.
   * The returned table has App wrapper functions and pre-bound tableComponents
   * attached directly to the table object.
   *
   * Default options from createTableHook are automatically merged with
   * the options passed here. Options passed here take precedence.
   *
   * TFeatures is already known from the createTableHook call; TData is inferred from the data prop.
   *
   * @example
   * ```ts
   * @customElement('my-table')
   * class MyTable extends LitElement {
   *   private appTable = useAppTable(this, {
   *     columns,
   *     data: this.data,
   *   })
   *
   *   protected render() {
   *     const table = this.appTable.table()
   *     return html`...`
   *   }
   * }
   * ```
   */
  function useAppTable<
    TData extends RowData,
    TSelected = TableState<TFeatures>,
  >(
    host: ReactiveControllerHost & HTMLElement,
    tableOptions: Omit<TableOptions<TFeatures, TData>, 'features'>,
    selector?: (state: TableState<TFeatures>) => TSelected,
  ): {
    table: () => AppLitTable<
      TFeatures,
      TData,
      TSelected,
      TTableComponents,
      TCellComponents,
      THeaderComponents
    >
  } {
    const controller = new TableController<TFeatures, TData>(host)
    const provider = new ContextProvider(host, { context: tableContext })

    let activeCell: Cell<TFeatures, TData, any> | undefined
    let activeHeader: Header<TFeatures, TData, any> | undefined
    let cachedTrackerTable: unknown
    let cachedTracker: TableStockTracker | undefined
    let ownTableStore: unknown
    let sharedCellProto: object | null = null
    let checkedCellProto: object | null = null
    let sharedHeaderProto: object | null = null
    let checkedHeaderProto: object | null = null
    let lastBaseTable: unknown
    let lastAppTable:
      | AppLitTable<
          TFeatures,
          TData,
          TSelected,
          TTableComponents,
          TCellComponents,
          THeaderComponents
        >
      | undefined

    function resolveTracker(coreTable: unknown): TableStockTracker | undefined {
      if (coreTable === cachedTrackerTable) {
        return cachedTracker
      }
      cachedTrackerTable = coreTable
      cachedTracker = getTableStockTracker(coreTable)
      return cachedTracker
    }

    function CellFlexRender(
      this: Cell<TFeatures, TData, any> | undefined,
    ): LitRenderable {
      const c =
        this && typeof this === 'object' && 'column' in this ? this : activeCell
      if (!c) {
        return null
      }
      return renderCellDirect(c, resolveTracker(c.table))
    }

    function HeaderFlexRender(
      this: Header<TFeatures, TData, any> | undefined,
    ): LitRenderable {
      const h =
        this && typeof this === 'object' && 'column' in this
          ? this
          : activeHeader
      if (!h) {
        return null
      }
      return renderHeaderDirect(h, resolveTracker(h.column.table))
    }

    function FooterFlexRender(
      this: Header<TFeatures, TData, any> | undefined,
    ): LitRenderable {
      const h =
        this && typeof this === 'object' && 'column' in this
          ? this
          : activeHeader
      if (!h) {
        return null
      }
      return renderFooterDirect(h)
    }

    const cellExtras: Record<PropertyKey, unknown> = {
      FlexRender: CellFlexRender,
    }
    if (cellComponents) {
      const bindCellComponent = (fn: (arg: unknown) => unknown) =>
        function boundCellComponent(
          this: Cell<TFeatures, TData, any> | undefined,
        ) {
          const c =
            this && typeof this === 'object' && 'column' in this
              ? this
              : activeCell
          return fn(c)
        }
      for (const key in cellComponents) {
        if (!hasOwn.call(cellComponents, key)) {
          continue
        }
        cellExtras[key] = bindCellComponent(
          cellComponents[key] as unknown as (arg: unknown) => unknown,
        )
      }
      const cellSymbols = Object.getOwnPropertySymbols(cellComponents)
      for (let i = 0; i < cellSymbols.length; i++) {
        const sym = cellSymbols[i]!
        if (!propIsEnumerable.call(cellComponents, sym)) {
          continue
        }
        cellExtras[sym] = bindCellComponent(
          (cellComponents as Record<PropertyKey, unknown>)[sym] as (
            arg: unknown,
          ) => unknown,
        )
      }
    }
    const cellExtraKeys = Object.keys(cellExtras)
    const hasUniqueCellFlexRender = cellExtras['FlexRender'] === CellFlexRender

    const headerExtras: Record<PropertyKey, unknown> = {
      FlexRender: HeaderFlexRender,
    }
    const footerExtras: Record<PropertyKey, unknown> = {
      FlexRender: FooterFlexRender,
    }
    if (headerComponents) {
      const bindHeaderComponent = (fn: (arg: unknown) => unknown) =>
        function boundHeaderComponent(
          this: Header<TFeatures, TData, any> | undefined,
        ) {
          const h =
            this && typeof this === 'object' && 'column' in this
              ? this
              : activeHeader
          return fn(h)
        }
      for (const key in headerComponents) {
        if (!hasOwn.call(headerComponents, key)) {
          continue
        }
        const bound = bindHeaderComponent(
          headerComponents[key] as unknown as (arg: unknown) => unknown,
        )
        headerExtras[key] = bound
        footerExtras[key] = bound
      }
      const headerSymbols = Object.getOwnPropertySymbols(headerComponents)
      for (let i = 0; i < headerSymbols.length; i++) {
        const sym = headerSymbols[i]!
        if (!propIsEnumerable.call(headerComponents, sym)) {
          continue
        }
        const bound = bindHeaderComponent(
          (headerComponents as Record<PropertyKey, unknown>)[sym] as (
            arg: unknown,
          ) => unknown,
        )
        headerExtras[sym] = bound
        footerExtras[sym] = bound
      }
    }
    const headerExtraKeys = Object.keys(headerExtras)
    const hasUniqueHeaderFlexRender =
      headerExtras['FlexRender'] === HeaderFlexRender
    const hasUniqueFooterFlexRender =
      footerExtras['FlexRender'] === FooterFlexRender

    // AppCell - Wraps cell with pre-bound cellComponents (shared on _cellPrototype when safe)
    function AppCell<TValue extends CellData = CellData>(
      cell: Cell<TFeatures, TData, TValue>,
      renderFn: (
        cell: Cell<TFeatures, TData, TValue> &
          BoundComponents<TCellComponents> & {
            FlexRender: () => LitRenderable
          },
      ) => LitRenderable,
    ): LitRenderable {
      const proto = Object.getPrototypeOf(cell) as object | null
      if (
        hasUniqueCellFlexRender &&
        sharedCellProto !== null &&
        proto === sharedCellProto &&
        !hasOwn.call(cell, 'FlexRender') &&
        (cell as { FlexRender?: unknown }).FlexRender === CellFlexRender
      ) {
        const prev = activeCell
        activeCell = cell
        try {
          return renderFn(
            cell as Cell<TFeatures, TData, TValue> &
              BoundComponents<TCellComponents> & {
                FlexRender: () => LitRenderable
              },
          )
        } finally {
          activeCell = prev
        }
      }

      if (hasUniqueCellFlexRender) {
        const cellTable = cell.table as unknown as {
          store?: unknown
          _cellPrototype?: object
          _cellInstanceInitFns?: Array<unknown>
        }
        if (
          proto !== null &&
          proto !== checkedCellProto &&
          cellTable.store === ownTableStore &&
          proto === cellTable._cellPrototype
        ) {
          checkedCellProto = proto
          if (
            !hasCellProtoCollision(proto, cellExtraKeys, cellExtras, cellTable)
          ) {
            Object.assign(proto, cellExtras)
            sharedCellProto = proto
            if (!hasOwn.call(cell, 'FlexRender')) {
              const prev = activeCell
              activeCell = cell
              try {
                return renderFn(
                  cell as Cell<TFeatures, TData, TValue> &
                    BoundComponents<TCellComponents> & {
                      FlexRender: () => LitRenderable
                    },
                )
              } finally {
                activeCell = prev
              }
            }
          }
        }
      }

      const extendedCell = Object.assign(cell, cellExtras) as Cell<
        TFeatures,
        TData,
        TValue
      > &
        BoundComponents<TCellComponents> & {
          FlexRender: () => LitRenderable
        }
      const prev = activeCell
      activeCell = cell
      try {
        return renderFn(extendedCell)
      } finally {
        activeCell = prev
      }
    }

    // AppHeader - Wraps header with pre-bound headerComponents (shared on _headerPrototype when safe)
    function AppHeader<TValue extends CellData = CellData>(
      header: Header<TFeatures, TData, TValue>,
      renderFn: (
        header: Header<TFeatures, TData, TValue> &
          BoundComponents<THeaderComponents> & {
            FlexRender: () => LitRenderable
          },
      ) => LitRenderable,
    ): LitRenderable {
      const proto = Object.getPrototypeOf(header) as object | null
      if (
        hasUniqueHeaderFlexRender &&
        sharedHeaderProto !== null &&
        proto === sharedHeaderProto
      ) {
        const hasOwnFlex = hasOwn.call(header, 'FlexRender')
        const currentFlex = (header as { FlexRender?: unknown }).FlexRender
        if (
          (!hasOwnFlex && currentFlex === HeaderFlexRender) ||
          (hasOwnFlex &&
            (currentFlex === HeaderFlexRender ||
              currentFlex === FooterFlexRender))
        ) {
          if (hasOwnFlex) {
            delete (header as { FlexRender?: unknown }).FlexRender
          }
          const prev = activeHeader
          activeHeader = header
          try {
            return renderFn(
              header as Header<TFeatures, TData, TValue> &
                BoundComponents<THeaderComponents> & {
                  FlexRender: () => LitRenderable
                },
            )
          } finally {
            activeHeader = prev
          }
        }
      }

      if (hasUniqueHeaderFlexRender) {
        const headerTable = header.column.table as unknown as {
          store?: unknown
          _headerPrototype?: object
          _headerInstanceInitFns?: Array<unknown>
        }
        if (
          proto !== null &&
          proto !== checkedHeaderProto &&
          headerTable.store === ownTableStore &&
          proto === headerTable._headerPrototype
        ) {
          checkedHeaderProto = proto
          if (
            !hasHeaderProtoCollision(
              proto,
              headerExtraKeys,
              headerExtras,
              headerTable,
            )
          ) {
            Object.assign(proto, headerExtras)
            sharedHeaderProto = proto
            if (!hasOwn.call(header, 'FlexRender')) {
              const prev = activeHeader
              activeHeader = header
              try {
                return renderFn(
                  header as Header<TFeatures, TData, TValue> &
                    BoundComponents<THeaderComponents> & {
                      FlexRender: () => LitRenderable
                    },
                )
              } finally {
                activeHeader = prev
              }
            }
          }
        }
      }

      const extendedHeader = Object.assign(header, headerExtras) as Header<
        TFeatures,
        TData,
        TValue
      > &
        BoundComponents<THeaderComponents> & {
          FlexRender: () => LitRenderable
        }
      const prev = activeHeader
      activeHeader = header
      try {
        return renderFn(extendedHeader)
      } finally {
        activeHeader = prev
      }
    }

    // AppFooter - Same as AppHeader but binds FooterFlexRender for columnDef.footer
    function AppFooter<TValue extends CellData = CellData>(
      header: Header<TFeatures, TData, TValue>,
      renderFn: (
        header: Header<TFeatures, TData, TValue> &
          BoundComponents<THeaderComponents> & {
            FlexRender: () => LitRenderable
          },
      ) => LitRenderable,
    ): LitRenderable {
      const proto = Object.getPrototypeOf(header) as object | null
      if (
        hasUniqueFooterFlexRender &&
        sharedHeaderProto !== null &&
        proto === sharedHeaderProto
      ) {
        const hasOwnFlex = hasOwn.call(header, 'FlexRender')
        const currentFlex = (header as { FlexRender?: unknown }).FlexRender
        if (
          !hasOwnFlex ||
          currentFlex === HeaderFlexRender ||
          currentFlex === FooterFlexRender
        ) {
          if (currentFlex !== FooterFlexRender) {
            ;(header as { FlexRender?: unknown }).FlexRender = FooterFlexRender
          }
          const prev = activeHeader
          activeHeader = header
          try {
            return renderFn(
              header as Header<TFeatures, TData, TValue> &
                BoundComponents<THeaderComponents> & {
                  FlexRender: () => LitRenderable
                },
            )
          } finally {
            activeHeader = prev
          }
        }
      }

      const extendedHeader = Object.assign(header, footerExtras) as Header<
        TFeatures,
        TData,
        TValue
      > &
        BoundComponents<THeaderComponents> & {
          FlexRender: () => LitRenderable
        }
      const prev = activeHeader
      activeHeader = header
      try {
        return renderFn(extendedHeader)
      } finally {
        activeHeader = prev
      }
    }

    const tableExtras = {
      AppCell,
      AppHeader,
      AppFooter,
      FlexRender,
      ...(tableComponents ?? {}),
    }

    return {
      table(): AppLitTable<
        TFeatures,
        TData,
        TSelected,
        TTableComponents,
        TCellComponents,
        THeaderComponents
      > {
        // Merge default options with provided options (provided takes precedence)
        const mergedOptions = {
          ...defaultTableOptions,
          ...tableOptions,
        } as TableOptions<TFeatures, TData>

        const baseTable = controller.table(mergedOptions, selector)
        ownTableStore = baseTable.store

        if (baseTable !== lastBaseTable || !lastAppTable) {
          lastBaseTable = baseTable
          lastAppTable = Object.assign(baseTable, tableExtras) as AppLitTable<
            TFeatures,
            TData,
            TSelected,
            TTableComponents,
            TCellComponents,
            THeaderComponents
          >
          // Update context provider only when the returned table snapshot changed
          provider.setValue(lastAppTable)
        }

        return lastAppTable
      },
    }
  }

  return {
    appFeatures: defaultTableOptions.features,
    createAppColumnHelper,
    useAppTable,
    useTableContext,
    useCellContext,
    useHeaderContext,
  }
}
