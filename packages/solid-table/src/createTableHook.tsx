import { createColumnHelper as coreCreateColumnHelper } from '@tanstack/table-core'
import { createContext, createMemo, mergeProps, useContext } from 'solid-js'
import { createTable } from './createTable'
import {
  FlexRender,
  getCellGroupingMode,
  isStockCellTemplate,
  renderCellByMode,
  renderFooterDirect,
  renderHeaderDirect,
} from './FlexRender'
import { getTableStockTracker } from './stockDefaultsProbe'
import type { TableStockTracker } from './stockDefaultsProbe'
import type { SolidTable } from './createTable'
import type { Component, JSXElement } from 'solid-js'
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
} from '@tanstack/table-core'

export type ComponentType<T extends Record<string, any>> = Component<T>

type BoundTrackerCache = {
  table: unknown
  tracker: TableStockTracker | undefined
}

function resolveBoundTracker(
  cache: BoundTrackerCache,
  table: unknown,
): TableStockTracker | undefined {
  if (cache.table === table) {
    return cache.tracker
  }
  const tracker = getTableStockTracker(table)
  if (cache.table === undefined && tracker !== undefined) {
    cache.table = table
    cache.tracker = tracker
  }
  return tracker
}

function createBoundFlexRenderExtras<
  TFeatures extends TableFeatures,
  TCellComponents extends Record<string, ComponentType<any>>,
  THeaderComponents extends Record<string, ComponentType<any>>,
>(
  useCellContext: () => Cell<TFeatures, any, any>,
  useHeaderContext: () => Header<TFeatures, any, any>,
  ownTable: object,
  cellComponents?: TCellComponents,
  headerComponents?: THeaderComponents,
) {
  const trackerCache: BoundTrackerCache = {
    table: undefined,
    tracker: undefined,
  }

  function CellFlexRender(): JSXElement {
    const cell = useCellContext()
    const tracker = resolveBoundTracker(trackerCache, cell.table)
    const groupingCell = cell as typeof cell & {
      getIsAggregated?: () => boolean
      getIsPlaceholder?: () => boolean
    }

    if (
      groupingCell.getIsAggregated === undefined &&
      groupingCell.getIsPlaceholder === undefined
    ) {
      if (isStockCellTemplate(cell.column.columnDef.cell)) {
        return (() =>
          renderCellByMode(cell, 0, tracker)) as unknown as JSXElement
      }
      return renderCellByMode(cell, 0, tracker)
    }

    let version = 0
    let prevMode = -1
    const modeKey = createMemo(() => {
      const nextMode = getCellGroupingMode(cell)
      if (nextMode !== prevMode) {
        prevMode = nextMode
        version++
      }
      return version
    })
    return createMemo(() => {
      modeKey()
      return renderCellByMode(cell, prevMode, tracker)
    }) as unknown as JSXElement
  }

  function HeaderFlexRender(): JSXElement {
    const header = useHeaderContext()
    return renderHeaderDirect(
      header,
      resolveBoundTracker(trackerCache, header.column.table),
    )
  }

  function FooterFlexRender(): JSXElement {
    const header = useHeaderContext()
    return renderFooterDirect(header)
  }

  const cellExtras = {
    FlexRender: CellFlexRender,
    ...cellComponents,
  }
  const headerExtras = {
    FlexRender: HeaderFlexRender,
    ...headerComponents,
  }
  const footerExtras = {
    FlexRender: FooterFlexRender,
    ...headerComponents,
  }
  const hasUniqueCellFlexRender = cellExtras.FlexRender === CellFlexRender
  const cellExtraKeys = Object.keys(cellExtras)
  let patchedCellProto: object | null = null
  let cellProtoBlocked =
    !hasUniqueCellFlexRender ||
    Object.getOwnPropertySymbols(cellExtras).length > 0

  function attachCellExtras<TData extends RowData, TValue extends CellData>(
    cell: Cell<TFeatures, TData, TValue>,
  ): Cell<TFeatures, TData, TValue> &
    TCellComponents & { FlexRender: () => JSXElement } {
    if (!cellProtoBlocked) {
      const cellTable = (
        cell as unknown as {
          table?: {
            _cellPrototype?: object
            _cellInstanceInitFns?: ReadonlyArray<unknown>
          }
        }
      ).table
      if (cellTable === ownTable) {
        const proto = Object.getPrototypeOf(cell) as object | null
        if (
          proto !== null &&
          proto === cellTable._cellPrototype &&
          proto !== Object.prototype &&
          Object.isExtensible(proto)
        ) {
          if (patchedCellProto !== proto) {
            let safe = (cellTable._cellInstanceInitFns?.length ?? 0) === 0
            if (safe) {
              for (let i = 0; i < cellExtraKeys.length; i++) {
                const key = cellExtraKeys[i]!
                if (
                  key in proto ||
                  key === 'column' ||
                  key === 'id' ||
                  key === 'row' ||
                  key === 'table' ||
                  key === '_context' ||
                  key.startsWith('_memo_')
                ) {
                  safe = false
                  break
                }
              }
            }
            if (safe) {
              Object.assign(proto, cellExtras)
              patchedCellProto = proto
            } else {
              cellProtoBlocked = true
            }
          }
          if (
            (cell as unknown as { FlexRender?: unknown }).FlexRender ===
            CellFlexRender
          ) {
            return cell as Cell<TFeatures, TData, TValue> &
              TCellComponents & { FlexRender: () => JSXElement }
          }
        }
      }
    }
    return Object.assign(cell, cellExtras) as unknown as Cell<
      TFeatures,
      TData,
      TValue
    > &
      TCellComponents & { FlexRender: () => JSXElement }
  }

  return {
    CellFlexRender,
    HeaderFlexRender,
    FooterFlexRender,
    headerExtras,
    footerExtras,
    hasUniqueCellFlexRender,
    hasUniqueHeaderFlexRender: headerExtras.FlexRender === HeaderFlexRender,
    hasUniqueFooterFlexRender: footerExtras.FlexRender === FooterFlexRender,
    attachCellExtras,
  }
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
    TCellComponents & { FlexRender: () => JSXElement }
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
    THeaderComponents & { FlexRender: () => JSXElement }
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
   * These are available directly on the table object returned by createAppTable.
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

export interface AppTableProps {
  children: JSXElement
}

/**
 * Props for AppCell component.
 */
export interface AppCellProps<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData,
  TCellComponents extends Record<string, ComponentType<any>>,
> {
  cell: Cell<TFeatures, TData, TValue>
  children: (
    cell: Cell<TFeatures, TData, TValue> &
      TCellComponents & { FlexRender: () => JSXElement },
  ) => JSXElement
}

/**
 * Props for AppHeader/AppFooter component.
 */
export interface AppHeaderProps<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData,
  THeaderComponents extends Record<string, ComponentType<any>>,
> {
  header: Header<TFeatures, TData, TValue>
  children: (
    header: Header<TFeatures, TData, TValue> &
      THeaderComponents & { FlexRender: () => JSXElement },
  ) => JSXElement
}

/**
 * Component type for AppCell - wraps a cell and provides cell context.
 */
export interface AppCellComponent<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TCellComponents extends Record<string, ComponentType<any>>,
> {
  <TValue extends CellData = CellData>(
    props: AppCellProps<TFeatures, TData, TValue, TCellComponents>,
  ): JSXElement
}

/**
 * Component type for AppHeader/AppFooter - wraps a header and provides header context.
 */
export interface AppHeaderComponent<
  TFeatures extends TableFeatures,
  TData extends RowData,
  THeaderComponents extends Record<string, ComponentType<any>>,
> {
  <TValue extends CellData = CellData>(
    props: AppHeaderProps<TFeatures, TData, TValue, THeaderComponents>,
  ): JSXElement
}

/**
 * Component type for AppTable - root wrapper that provides table context
 */
export interface AppTableComponent<_TFeatures extends TableFeatures> {
  (props: AppTableProps): JSXElement
}

/**
 * Extended table API returned by createAppTable with all App wrapper components
 */
export type AppSolidTable<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TTableComponents extends Record<string, ComponentType<any>>,
  TCellComponents extends Record<string, ComponentType<any>>,
  THeaderComponents extends Record<string, ComponentType<any>>,
> = SolidTable<TFeatures, TData> &
  NoInfer<TTableComponents> & {
    /**
     * Root wrapper component that provides table context.
     * @example
     * ```tsx
     * <table.AppTable>
     *   <table>...</table>
     * </table.AppTable>
     * ```
     */
    AppTable: AppTableComponent<TFeatures>
    /**
     * Wraps a cell and provides cell context with pre-bound cellComponents.
     * @example
     * ```tsx
     * <table.AppCell cell={cell}>
     *   {(c) => <td><c.TextCell /></td>}
     * </table.AppCell>
     * ```
     */
    AppCell: AppCellComponent<TFeatures, TData, NoInfer<TCellComponents>>
    /**
     * Wraps a header and provides header context with pre-bound headerComponents.
     * @example
     * ```tsx
     * <table.AppHeader header={header}>
     *   {(h) => <th><h.SortIndicator /></th>}
     * </table.AppHeader>
     * ```
     */
    AppHeader: AppHeaderComponent<TFeatures, TData, NoInfer<THeaderComponents>>
    /**
     * Wraps a footer and provides header context with pre-bound headerComponents.
     * @example
     * ```tsx
     * <table.AppFooter header={footer}>
     *   {(f) => <td><table.FlexRender footer={footer} /></td>}
     * </table.AppFooter>
     * ```
     */
    AppFooter: AppHeaderComponent<TFeatures, TData, NoInfer<THeaderComponents>>
    /**
     * Convenience FlexRender component attached to the table instance.
     * Renders cell, header, or footer content from column definitions.
     * @example
     * ```tsx
     * <table.FlexRender header={header} />
     * <table.FlexRender cell={cell} />
     * <table.FlexRender footer={footer} />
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
   * Creates a table with the `App*` wrapper components and registered
   * `tableComponents` attached. `TData` is inferred from the `data` option.
   */
  createAppTable: <TData extends RowData>(
    tableOptions: Omit<TableOptions<TFeatures, TData>, 'features'>,
  ) => AppSolidTable<
    TFeatures,
    TData,
    TTableComponents,
    TCellComponents,
    THeaderComponents
  >
  /**
   * Reads the table provided by the nearest `<table.AppTable>`. This is the same
   * extended instance `createAppTable` returns, so the `App*` components and your
   * `tableComponents` are available on it.
   */
  useTableContext: <TData extends RowData = RowData>() => AppSolidTable<
    TFeatures,
    TData,
    TTableComponents,
    TCellComponents,
    THeaderComponents
  >
  /**
   * Reads the cell provided by the nearest `<table.AppCell>`, extended with your
   * `cellComponents` and a context-bound `FlexRender`.
   */
  useCellContext: <TValue extends CellData = CellData>() => Cell<
    TFeatures,
    any,
    TValue
  > &
    TCellComponents & { FlexRender: () => JSXElement }
  /**
   * Reads the header provided by the nearest `<table.AppHeader>` /
   * `<table.AppFooter>`, extended with your `headerComponents` and a
   * context-bound `FlexRender`.
   */
  useHeaderContext: <TValue extends CellData = CellData>() => Header<
    TFeatures,
    any,
    TValue
  > &
    THeaderComponents & { FlexRender: () => JSXElement }
}

/**
 * Creates a custom table hook with pre-bound components for composition.
 *
 * This is the table equivalent of TanStack Form's `createFormHook`. It allows you to:
 * - Define features, row models, and default options once, shared across all tables
 * - Register reusable table, cell, and header components
 * - Access table/cell/header instances via context in those components
 * - Get a `createAppTable` hook that returns an extended table with App wrapper components
 * - Get a `createAppColumnHelper` function pre-bound to your features
 *
 * @example
 * ```tsx
 * // hooks/table.ts
 * export const {
 *   createAppTable,
 *   createAppColumnHelper,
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
 * // components/table-components.tsx
 * function PaginationControls() {
 *   const table = useTableContext() // TFeatures already known!
 *   return (
 *     <span>Page {table.atoms.pagination.get().pageIndex + 1}</span>
 *   )
 * }
 *
 * // features/users.tsx
 * function UsersTable({ data }: { data: Person[] }) {
 *   const table = createAppTable({
 *     columns,
 *     data, // TData inferred from Person[]
 *   })
 *
 *   return (
 *     <table.AppTable>
 *       <table>
 *         <thead>
 *           <For each={table.getHeaderGroups()}>
 *             {(headerGroup) => (
 *               <tr>
 *                 <For each={headerGroup.headers}>
 *                   {(h) => (
 *                     <table.AppHeader header={h}>
 *                       {(header) => (
 *                         <th>
 *                           <header.FlexRender />
 *                           <header.SortIndicator />
 *                         </th>
 *                       )}
 *                     </table.AppHeader>
 *                   )}
 *                 </For>
 *               </tr>
 *             )}
 *           </For>
 *         </thead>
 *         <tbody>
 *           <For each={table.getRowModel().rows}>
 *             {(row) => (
 *               <tr>
 *                 <For each={row.getAllCells()}>
 *                   {(c) => (
 *                     <table.AppCell cell={c}>
 *                       {(cell) => <td><cell.TextCell /></td>}
 *                     </table.AppCell>
 *                   )}
 *                 </For>
 *               </tr>
 *             )}
 *           </For>
 *         </tbody>
 *       </table>
 *       <table.PaginationControls />
 *     </table.AppTable>
 *   )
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
  // Create contexts internally with TFeatures baked in
  const TableContext = createContext<SolidTable<TFeatures, any>>(null as never)
  const CellContext = createContext<Cell<TFeatures, any, any>>(null as never)
  const HeaderContext = createContext<Header<TFeatures, any, any>>(
    null as never,
  )

  /**
   * Create a column helper pre-bound to the features and components configured in this table hook.
   * The cell, header, and footer contexts include pre-bound components (e.g., `cell.TextCell`).
   * @example
   * ```tsx
   * const columnHelper = createAppColumnHelper<Person>()
   *
   * const columns = [
   *   columnHelper.accessor('firstName', {
   *     header: 'First Name',
   *     cell: ({ cell }) => <cell.TextCell />, // cell has pre-bound components!
   *   }),
   *   columnHelper.accessor('age', {
   *     header: 'Age',
   *     cell: ({ cell }) => <cell.NumberCell />,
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
   * Access the table instance from within an `AppTable` wrapper.
   * Use this in custom `tableComponents` passed to `createTableHook`.
   * TFeatures is already known from the createTableHook call.
   *
   * @example
   * ```tsx
   * function PaginationControls() {
   *   const table = useTableContext()
   *   return (
   *     <div>
   *       <button onClick={() => table.previousPage()}>Prev</button>
   *       <span>Page {table.atoms.pagination.get().pageIndex + 1}</span>
   *       <button onClick={() => table.nextPage()}>Next</button>
   *     </div>
   *   )
   * }
   * ```
   */
  function useTableContext<TData extends RowData = RowData>(): AppSolidTable<
    TFeatures,
    TData,
    TTableComponents,
    TCellComponents,
    THeaderComponents
  > {
    const table = useContext(TableContext)

    if (!table) {
      throw new Error(
        '`useTableContext` must be used within an `AppTable` component. ' +
          'Make sure your component is wrapped with `<table.AppTable>...</table.AppTable>`.',
      )
    }

    // The value provided by `<table.AppTable>` is the extended table (the App*
    // wrapper components and `tableComponents` are Object.assign-ed onto the same
    // instance `createAppTable` returns), so this asserts the runtime shape.
    return table as unknown as AppSolidTable<
      TFeatures,
      TData,
      TTableComponents,
      TCellComponents,
      THeaderComponents
    >
  }

  /**
   * Access the cell instance from within an `AppCell` wrapper.
   * Use this in custom `cellComponents` passed to `createTableHook`.
   * TFeatures is already known from the createTableHook call.
   *
   * @example
   * ```tsx
   * function TextCell() {
   *   const cell = useCellContext<string>()
   *   return <span>{cell.getValue()}</span>
   * }
   *
   * function NumberCell({ format }: { format?: Intl.NumberFormatOptions }) {
   *   const cell = useCellContext<number>()
   *   return <span>{cell.getValue().toLocaleString(undefined, format)}</span>
   * }
   * ```
   */
  function useCellContext<TValue extends CellData = CellData>(): Cell<
    TFeatures,
    any,
    TValue
  > &
    TCellComponents & { FlexRender: () => JSXElement } {
    const cell = useContext(CellContext)

    if (!cell) {
      throw new Error(
        '`useCellContext` must be used within an `AppCell` component. ' +
          'Make sure your component is wrapped with `<table.AppCell cell={cell}>...</table.AppCell>`.',
      )
    }

    // `<table.AppCell>` Object.assign-es `cellComponents` and `FlexRender` onto
    // the same cell instance it provides, so this asserts the runtime shape.
    return cell as unknown as Cell<TFeatures, any, TValue> &
      TCellComponents & { FlexRender: () => JSXElement }
  }

  /**
   * Access the header instance from within an `AppHeader` or `AppFooter` wrapper.
   * Use this in custom `headerComponents` passed to `createTableHook`.
   * TFeatures is already known from the createTableHook call.
   *
   * @example
   * ```tsx
   * function SortIndicator() {
   *   const header = useHeaderContext()
   *   const sorted = header.column.getIsSorted()
   *   return sorted === 'asc' ? '🔼' : sorted === 'desc' ? '🔽' : null
   * }
   *
   * function ColumnFilter() {
   *   const header = useHeaderContext()
   *   if (!header.column.getCanFilter()) return null
   *   return (
   *     <input
   *       value={(header.column.getFilterValue() ?? '') as string}
   *       onChange={(e) => header.column.setFilterValue(e.target.value)}
   *       placeholder="Filter..."
   *     />
   *   )
   * }
   * ```
   */
  function useHeaderContext<TValue extends CellData = CellData>(): Header<
    TFeatures,
    any,
    TValue
  > &
    THeaderComponents & { FlexRender: () => JSXElement } {
    const header = useContext(HeaderContext)

    if (!header) {
      throw new Error(
        '`useHeaderContext` must be used within an `AppHeader` or `AppFooter` component.',
      )
    }

    // `<table.AppHeader>` / `<table.AppFooter>` Object.assign `headerComponents`
    // and `FlexRender` onto the same header instance they provide.
    return header as unknown as Header<TFeatures, any, TValue> &
      THeaderComponents & { FlexRender: () => JSXElement }
  }

  /**
   * Enhanced useTable hook that returns a table with App wrapper components
   * and pre-bound tableComponents attached directly to the table object.
   *
   * Default options from createTableHook are automatically merged with
   * the options passed here. Options passed here take precedence.
   *
   * TFeatures is already known from the createTableHook call; TData is inferred from the data prop.
   */
  function createAppTable<TData extends RowData>(
    tableOptions: Omit<TableOptions<TFeatures, TData>, 'features'>,
  ): AppSolidTable<
    TFeatures,
    TData,
    TTableComponents,
    TCellComponents,
    THeaderComponents
  > {
    // Merge default options with provided options (provided takes precedence)
    const mergedProps = mergeProps(defaultTableOptions, tableOptions)
    const table = createTable<TFeatures, TData>(
      mergedProps as TableOptions<TFeatures, TData>,
    )
    const {
      CellFlexRender,
      HeaderFlexRender,
      FooterFlexRender,
      headerExtras,
      footerExtras,
      hasUniqueCellFlexRender,
      hasUniqueHeaderFlexRender,
      hasUniqueFooterFlexRender,
      attachCellExtras,
    } = createBoundFlexRenderExtras<
      TFeatures,
      TCellComponents,
      THeaderComponents
    >(
      useCellContext,
      useHeaderContext,
      table,
      cellComponents,
      headerComponents,
    )

    // AppTable - Root wrapper that provides table context
    function AppTable(props: AppTableProps): JSXElement {
      return (
        <TableContext.Provider value={table}>
          {props.children}
        </TableContext.Provider>
      )
    }

    // AppCell - Wraps cell with context and pre-bound cellComponents
    function AppCell<TValue extends CellData = CellData>(
      props: AppCellProps<TFeatures, TData, TValue, TCellComponents>,
    ): JSXElement
    function AppCell<TValue extends CellData = CellData>(
      props: AppCellProps<TFeatures, TData, TValue, TCellComponents>,
    ): JSXElement {
      const cell = props.cell
      const extendedCell =
        hasUniqueCellFlexRender &&
        (cell as unknown as { FlexRender?: unknown }).FlexRender ===
          CellFlexRender
          ? (cell as Cell<TFeatures, TData, TValue> &
              TCellComponents & { FlexRender: () => JSXElement })
          : attachCellExtras(cell)

      return (
        <CellContext.Provider value={cell}>
          {props.children(extendedCell)}
        </CellContext.Provider>
      )
    }

    // AppHeader - Wraps header with context and pre-bound headerComponents
    function AppHeader<TValue extends CellData = CellData>(
      props: AppHeaderProps<TFeatures, TData, TValue, THeaderComponents>,
    ): JSXElement
    function AppHeader<TValue extends CellData = CellData>(
      props: AppHeaderProps<TFeatures, TData, TValue, THeaderComponents>,
    ): JSXElement {
      const header = props.header
      const extendedHeader =
        hasUniqueHeaderFlexRender &&
        (header as unknown as { FlexRender?: unknown }).FlexRender ===
          HeaderFlexRender
          ? (header as Header<TFeatures, TData, TValue> &
              THeaderComponents & { FlexRender: () => JSXElement })
          : (Object.assign(header, headerExtras) as Header<
              TFeatures,
              TData,
              TValue
            > &
              THeaderComponents & { FlexRender: () => JSXElement })

      return (
        <HeaderContext.Provider value={header}>
          {props.children(extendedHeader)}
        </HeaderContext.Provider>
      )
    }

    // AppFooter - Same as AppHeader but uses FooterFlexRender (footers use Header type)
    function AppFooter<TValue extends CellData = CellData>(
      props: AppHeaderProps<TFeatures, TData, TValue, THeaderComponents>,
    ): JSXElement
    function AppFooter<TValue extends CellData = CellData>(
      props: AppHeaderProps<TFeatures, TData, TValue, THeaderComponents>,
    ): JSXElement {
      const header = props.header
      const extendedHeader =
        hasUniqueFooterFlexRender &&
        (header as unknown as { FlexRender?: unknown }).FlexRender ===
          FooterFlexRender
          ? (header as Header<TFeatures, TData, TValue> &
              THeaderComponents & { FlexRender: () => JSXElement })
          : (Object.assign(header, footerExtras) as Header<
              TFeatures,
              TData,
              TValue
            > &
              THeaderComponents & { FlexRender: () => JSXElement })

      return (
        <HeaderContext.Provider value={header}>
          {props.children(extendedHeader)}
        </HeaderContext.Provider>
      )
    }

    // Combine everything into the extended table API
    return Object.assign(table, {
      AppTable,
      AppCell,
      AppHeader,
      AppFooter,
      FlexRender,
      ...tableComponents,
    }) as AppSolidTable<
      TFeatures,
      TData,
      TTableComponents,
      TCellComponents,
      THeaderComponents
    >
  }

  return {
    appFeatures: defaultTableOptions.features,
    createAppColumnHelper,
    createAppTable: createAppTable,
    useTableContext,
    useCellContext,
    useHeaderContext,
  }
}
