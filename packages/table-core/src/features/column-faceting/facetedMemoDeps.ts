import { callMemoOrStaticFn } from '../../utils'
import { getCanGlobalFilter } from '../../core/featureStubs'
import {
  checkPlainRows,
  getPlainAccessorKey,
  getRowProtoGetValue,
  getTableColumnsVersion,
  isStockFlatRowModel,
  isStockFn,
} from '../../core/internalCache'
import { isFlatFilteredRowModel } from '../column-filtering/filterRowsUtils'
import {
  column_getFacetedRowModel,
  globalFacetCol,
} from './columnFacetingFeature.utils'
import type { Column_Internal } from '../../types/Column'
import type { Row } from '../../types/Row'
import type { Table_Internal } from '../../types/Table'
import type { TableFeatures } from '../../types/TableFeatures'
import type { RowData } from '../../types/type-utils'

export type FacetedColumnSpec = readonly [string, string | undefined, boolean]

export function getFlatColMap<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  return isStockFn(table.getColumn) ? table.getAllFlatColumnsById() : undefined
}

export function forEachGlobalFacetCol<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  flatById: Record<string, Column_Internal<TFeatures, TData, unknown>> | undefined,
  visit: (
    colId: string,
    resolved: Column_Internal<TFeatures, TData, unknown> | undefined,
  ) => void,
): void {
  for (const col of table.getAllLeafColumns()) {
    if (getCanGlobalFilter(col)) {
      visit(col.id, flatById ? flatById[col.id] : table.getColumn(col.id))
    }
  }
}

export function prepareFacetScan<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  columnId: string,
  flatRows: Array<Row<TFeatures, TData>>,
  forUnique?: boolean,
):
  | readonly [Array<FacetedColumnSpec>, number, unknown, boolean, unknown]
  | undefined {
  const protoGetValue = getRowProtoGetValue(table)
  const rawUnique = (
    table._rowPrototype as { getUniqueValues?: unknown } | undefined
  )?.getUniqueValues
  const protoGetUnique =
    forUnique && protoGetValue !== undefined && isStockFn(rawUnique)
      ? rawUnique
      : undefined
  const stockProto = forUnique ? protoGetUnique : protoGetValue
  const cols = getFacetedColumns(table, columnId, stockProto !== undefined)
  if (!cols.length) return undefined
  const columnsVersion = getTableColumnsVersion(table)
  const plainIds: Array<string> = []
  for (const col of cols) {
    if ((!forUnique || !col[2]) && col[1] !== undefined) plainIds.push(col[0])
  }
  const allPlainVC =
    stockProto !== undefined &&
    plainIds.length > 0 &&
    checkPlainRows(
      flatRows,
      columnsVersion,
      protoGetValue,
      plainIds.length === 1 ? plainIds[0]! : plainIds,
    ) === 1
  return [cols, columnsVersion, protoGetValue, allPlainVC, protoGetUnique]
}

export function toFacetNumber(raw: unknown): number {
  if (typeof raw === 'number') return raw
  if (raw === undefined) return Number.NaN
  try {
    return Number(raw)
  } catch {
    return Number.NaN
  }
}

export function getFacetedColumns<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  columnId: string,
  requireAccessor: boolean,
): Array<FacetedColumnSpec> {
  const cols: Array<FacetedColumnSpec> = []
  const push = (
    id: string,
    col: Column_Internal<TFeatures, TData, unknown> | undefined,
  ) => {
    if (!requireAccessor || col?.accessorFn) {
      cols.push([
        id,
        col ? getPlainAccessorKey(col) : undefined,
        Boolean(col?.columnDef.getUniqueValues),
      ])
    }
  }
  if (columnId !== '__global__') {
    push(columnId, table.getColumn(columnId))
  } else {
    forEachGlobalFacetCol(table, getFlatColMap(table), push)
  }
  return cols
}

export function getFacetedMemoDeps<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  columnId: string,
): [Array<Row<TFeatures, TData>>, ...Array<unknown>] {
  const isGlobal = columnId === '__global__'
  const column = isGlobal ? undefined : table.getColumn(columnId)
  const rowModel = isGlobal
    ? callMemoOrStaticFn(table, 'getGlobalFacetedRowModel', (t) =>
        column_getFacetedRowModel(globalFacetCol as never, t),
      )
    : column
      ? callMemoOrStaticFn(
          column,
          'getFacetedRowModel',
          column_getFacetedRowModel,
          table,
        )
      : table.getPreFilteredRowModel()
  const flatRows =
    isStockFlatRowModel(rowModel) || isFlatFilteredRowModel(rowModel)
      ? rowModel.rows
      : rowModel.flatRows

  if (!isGlobal) {
    return [
      flatRows,
      column?.id,
      column ? (getPlainAccessorKey(column) ?? column.accessorFn) : undefined,
      column?.columnDef.getUniqueValues,
    ]
  }

  const o = table.options
  const deps: [Array<Row<TFeatures, TData>>, ...Array<unknown>] = [
    flatRows,
    o.enableGlobalFilter,
    o.enableFilters,
    o.getColumnCanGlobalFilter,
  ]
  forEachGlobalFacetCol(table, getFlatColMap(table), (id, resolved) => {
    deps.push(
      id,
      resolved
        ? (getPlainAccessorKey(resolved) ?? resolved.accessorFn)
        : undefined,
      resolved?.columnDef.getUniqueValues,
    )
  })
  return deps
}
