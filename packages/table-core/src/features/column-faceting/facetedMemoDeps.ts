import { callMemoOrStaticFn, hasOwn } from '../../utils'
import { getCanGlobalFilter } from '../../core/featureStubs'
import {
  checkPlainRows,
  getColAccessorKey,
  getPlainAccessorKey,
  getRowProtoGetValue,
  getTableColumnsVersion,
  isStockFlatRowModel,
  isStockFn,
  readRowPlainOrCachedValue,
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
  flatById:
    Record<string, Column_Internal<TFeatures, TData, unknown>> | undefined,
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

export function forEachFacetValue<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  columnId: string,
  flatRows: Array<Row<TFeatures, TData>>,
  forUnique: boolean,
  visit: (value: unknown) => void,
): void {
  const rowCount = flatRows.length
  if (!rowCount) return
  const protoGetValue = getRowProtoGetValue(table)
  const rawUnique = (
    table._rowPrototype as { getUniqueValues?: unknown } | undefined
  )?.getUniqueValues
  const protoGetUnique =
    forUnique && protoGetValue !== undefined && isStockFn(rawUnique)
      ? rawUnique
      : undefined
  const stockProto = forUnique ? protoGetUnique : protoGetValue
  const cols: Array<FacetedColumnSpec> = []
  const plainIds: Array<string> = []
  const push = (
    id: string,
    col: Column_Internal<TFeatures, TData, unknown> | undefined,
  ) => {
    if (stockProto === undefined || col?.accessorFn) {
      const pk = col ? getPlainAccessorKey(col) : undefined
      const hasCustomUnique = Boolean(col?.columnDef.getUniqueValues)
      cols.push([id, pk, hasCustomUnique])
      if ((!forUnique || !hasCustomUnique) && pk !== undefined) {
        plainIds.push(id)
      }
    }
  }
  if (columnId !== '__global__') {
    push(columnId, table.getColumn(columnId))
  } else {
    forEachGlobalFacetCol(table, getFlatColMap(table), push)
  }
  if (!cols.length) return
  const columnsVersion = getTableColumnsVersion(table)
  const allPlainVC =
    stockProto !== undefined &&
    plainIds.length > 0 &&
    checkPlainRows(
      flatRows,
      columnsVersion,
      protoGetValue,
      plainIds.length === 1 ? plainIds[0]! : plainIds,
    ) === 1
  const colCount = cols.length
  for (let i = 0; i < rowCount; i++) {
    const row = flatRows[i]!
    const isStockUnique =
      !forUnique ||
      (protoGetUnique !== undefined &&
        row.getUniqueValues === protoGetUnique &&
        !hasOwn(row, '_uniqueValuesCache'))
    const orig = allPlainVC
      ? (row.original as Record<string, unknown> | null | undefined)
      : undefined
    for (let c = 0; c < colCount; c++) {
      const col = cols[c]!
      if (forUnique && (col[2] || !isStockUnique)) {
        const values = row.getUniqueValues(col[0]) as Array<unknown> | undefined
        if (values) for (let j = 0; j < values.length; j++) visit(values[j])
      } else {
        visit(
          allPlainVC && col[1] !== undefined
            ? orig?.[col[1]]
            : readRowPlainOrCachedValue(
                row,
                col[0],
                col[1],
                columnsVersion,
                protoGetValue,
              ),
        )
      }
    }
  }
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
      getColAccessorKey(column),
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
      getColAccessorKey(resolved),
      resolved?.columnDef.getUniqueValues,
    )
  })
  return deps
}
