import {
  createColumnHelper,
  stockFeatures,
  tableFeatures,
  tableOptions,
} from '../../src'
import {
  cellSelectionFeature,
  cellSpanningFeature,
  spreadsheetFeatures,
} from '../../src/spreadsheet'
import type {
  Cell,
  CellSelectionBounds as RootCellSelectionBounds,
  CellSelectionState as RootCellSelectionState,
  CellSpanIndex as RootCellSpanIndex,
  ColumnDef,
  DebugOptions,
  StockFeatures,
  Table,
  TableFeatures,
  TableOptions,
  TableState,
} from '../../src'
import type {
  CellSelectionBounds as SubpathCellSelectionBounds,
  CellSelectionState as SubpathCellSelectionState,
  CellSpanIndex as SubpathCellSpanIndex,
  SpreadsheetFeatures,
} from '../../src/spreadsheet'

type Assert<T extends true> = T
type IsAny<T> = 0 extends 1 & T ? true : false
type IsEqual<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false

interface SheetRow {
  id: string
  region: string
  amount: number
}

export const sharedSpreadsheetFeatures = tableFeatures({
  cellSelectionFeature,
  cellSpanningFeature,
})

export const bundledSpreadsheetFeatures = tableFeatures(spreadsheetFeatures)

export const combinedStockAndSpreadsheet = tableFeatures({
  ...stockFeatures,
  ...spreadsheetFeatures,
})

export const spreadsheetColumns: Array<
  ColumnDef<typeof sharedSpreadsheetFeatures, SheetRow, any>
> = [
  {
    id: 'region',
    accessorKey: 'region',
    enableCellSelection: true,
    spanRows: true,
    spanColumns: 2,
  },
]

export const spreadsheetTableOptions = tableOptions({
  features: sharedSpreadsheetFeatures,
  data: [] as Array<SheetRow>,
  columns: spreadsheetColumns,
  enableCellSelection: true,
  enableCellSpanning: true,
})

type SheetTable = Table<typeof sharedSpreadsheetFeatures, SheetRow>
type SheetOptions = TableOptions<typeof sharedSpreadsheetFeatures, SheetRow>
type SheetState = TableState<typeof sharedSpreadsheetFeatures>
type SheetCell = Cell<typeof sharedSpreadsheetFeatures, SheetRow, string>

// Strict inference checks (no `any` fallback)
true satisfies Assert<
  IsAny<typeof sharedSpreadsheetFeatures> extends false ? true : false
>
true satisfies Assert<
  IsAny<typeof bundledSpreadsheetFeatures> extends false ? true : false
>
true satisfies Assert<
  IsAny<typeof spreadsheetTableOptions> extends false ? true : false
>
true satisfies Assert<
  typeof bundledSpreadsheetFeatures extends SpreadsheetFeatures ? true : false
>

// Table / TableOptions / TableState / Cell / ColumnDef keep full spreadsheet APIs
true satisfies Assert<
  SheetTable['selectCellRange'] extends (...args: Array<any>) => any
    ? true
    : false
>
true satisfies Assert<
  SheetTable['getCellSpanIndex'] extends () => RootCellSpanIndex<
    typeof sharedSpreadsheetFeatures,
    SheetRow
  >
    ? true
    : false
>
true satisfies Assert<
  SheetState extends { cellSelection: RootCellSelectionState } ? true : false
>
true satisfies Assert<
  SheetOptions extends {
    enableCellSelection?:
      | boolean
      | ((
          cell: Cell<typeof sharedSpreadsheetFeatures, SheetRow, any>,
        ) => boolean)
    enableCellSpanning?: boolean
  }
    ? true
    : false
>
true satisfies Assert<
  SheetCell extends {
    getIsSelected: () => boolean
    getRowSpan: () => number
    getColSpan: () => number
    getIsCovered: () => boolean
  }
    ? true
    : false
>

// Root barrel preserves type-only exports identical to `@tanstack/table-core/spreadsheet`
true satisfies Assert<
  IsEqual<RootCellSelectionState, SubpathCellSelectionState>
>
true satisfies Assert<
  IsEqual<RootCellSelectionBounds, SubpathCellSelectionBounds>
>
true satisfies Assert<
  IsEqual<
    RootCellSpanIndex<typeof sharedSpreadsheetFeatures, SheetRow>,
    SubpathCellSpanIndex<typeof sharedSpreadsheetFeatures, SheetRow>
  >
>

// StockFeatures no longer contains spreadsheet feature keys
true satisfies Assert<
  'cellSelectionFeature' extends keyof StockFeatures ? false : true
>
true satisfies Assert<
  'cellSpanningFeature' extends keyof StockFeatures ? false : true
>

// Narrowed StockFeatures table & state exclude spreadsheet APIs/slices, while
// permissive Table<any> and broad Table<TableFeatures> preserve them
type AnySheetTable = Table<any, SheetRow>
type BroadSheetTable = Table<TableFeatures, SheetRow>
type StockOnlyTable = Table<StockFeatures, SheetRow>
type StockOnlyState = TableState<StockFeatures>
type SheetDebugOptions = DebugOptions<typeof sharedSpreadsheetFeatures>

true satisfies Assert<
  AnySheetTable['selectCellRange'] extends (...args: Array<any>) => any
    ? true
    : false
>
true satisfies Assert<
  AnySheetTable['getCellSpanIndex'] extends (...args: Array<any>) => any
    ? true
    : false
>
true satisfies Assert<
  BroadSheetTable['selectCellRange'] extends (...args: Array<any>) => any
    ? true
    : false
>
true satisfies Assert<
  BroadSheetTable['getCellSpanIndex'] extends (...args: Array<any>) => any
    ? true
    : false
>
true satisfies Assert<
  'selectCellRange' extends keyof StockOnlyTable ? false : true
>
true satisfies Assert<
  'getCellSpanIndex' extends keyof StockOnlyTable ? false : true
>
true satisfies Assert<
  'cellSelection' extends keyof StockOnlyState ? false : true
>
true satisfies Assert<
  'debugCellSelectionFeature' extends keyof SheetDebugOptions ? true : false
>
true satisfies Assert<
  'debugCellSpanningFeature' extends keyof SheetDebugOptions ? true : false
>

export const spreadsheetColumnHelper = createColumnHelper<
  typeof sharedSpreadsheetFeatures,
  SheetRow
>()

export const helperSpreadsheetColumns = spreadsheetColumnHelper.columns([
  spreadsheetColumnHelper.accessor('region', {
    enableCellSelection: true,
    spanRows: true,
  }),
  spreadsheetColumnHelper.accessor('amount', {
    spanColumns: 2,
  }),
])

export async function loadSpreadsheetFeatures(): Promise<SpreadsheetFeatures> {
  const mod = await import('../../src/spreadsheet')
  return tableFeatures(mod.spreadsheetFeatures)
}
