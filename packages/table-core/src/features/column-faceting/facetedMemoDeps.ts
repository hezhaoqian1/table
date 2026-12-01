import { callMemoOrStaticFn } from '../../utils'
import { getCanGlobalFilter } from '../../core/featureStubs'
import {
  getPlainAccessorKey,
  getRowProtoGetValue,
  isStockFlatRowModel,
  isStockFn,
} from '../../core/internalCache'
import { isFlatFilteredRowModel } from '../column-filtering/filterRowsUtils'
import {
  column_getFacetedRowModel,
  globalFacetCol,
} from './columnFacetingFeature.utils'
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

export function getRowProtoGetUniqueValues<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>): unknown {
  const fn = (table._rowPrototype as { getUniqueValues?: unknown } | undefined)
    ?.getUniqueValues
  return getRowProtoGetValue(table) !== undefined && isStockFn(fn)
    ? fn
    : undefined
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
  if (columnId !== '__global__') {
    const col = table.getColumn(columnId)
    if (!requireAccessor || col?.accessorFn) {
      cols.push([
        columnId,
        col ? getPlainAccessorKey(col) : undefined,
        Boolean(col?.columnDef.getUniqueValues),
      ])
    }
  } else {
    const leafColumns = table.getAllLeafColumns()
    const flatById = getFlatColMap(table)
    for (let c = 0; c < leafColumns.length; c++) {
      const col = leafColumns[c]!
      if (getCanGlobalFilter(col)) {
        const resolved = flatById ? flatById[col.id] : table.getColumn(col.id)
        if (!requireAccessor || resolved?.accessorFn) {
          cols.push([
            col.id,
            resolved ? getPlainAccessorKey(resolved) : undefined,
            Boolean(resolved?.columnDef.getUniqueValues),
          ])
        }
      }
    }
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
  const leafColumns = table.getAllLeafColumns()
  const flatById = getFlatColMap(table)
  for (let c = 0; c < leafColumns.length; c++) {
    const col = leafColumns[c]!
    if (getCanGlobalFilter(col)) {
      const resolved = flatById ? flatById[col.id] : table.getColumn(col.id)
      deps.push(
        col.id,
        resolved
          ? (getPlainAccessorKey(resolved) ?? resolved.accessorFn)
          : undefined,
        resolved?.columnDef.getUniqueValues,
      )
    }
  }
  return deps
}
