import { callMemoOrStaticFn, tableMemo } from '../../utils'
import { getCanGlobalFilter } from '../../core/featureStubs'
import {
  getPlainAccessorKey,
  getRowProtoGetValue,
  getTableColumnsVersion,
  readRowPlainOrCachedValue,
} from '../../core/internalCache'
import {
  column_getFacetedRowModel,
  table_getGlobalFacetedRowModel,
} from './columnFacetingFeature.utils'
import type { Row } from '../../types/Row'
import type { Table, Table_Internal } from '../../types/Table'
import type { TableFeatures } from '../../types/TableFeatures'
import type { RowData } from '../../types/type-utils'

/**
 * Creates a memoized faceted min max values helper for faceted filtering.
 *
 * The returned function derives facet data from the table row model and relevant filter state so filter UIs can display available values.
 */
export function createFacetedMinMaxValues<
  TFeatures extends TableFeatures,
  TData extends RowData = any,
>(): (
  table: Table<TFeatures, TData>,
  columnId: string,
) => () => undefined | [number, number] {
  return (_table, columnId) => {
    const table = _table as unknown as Table_Internal<TFeatures, TData>
    return tableMemo({
      feature: 'columnFacetingFeature',
      fn: (flatRows) => _createFacetedMinMaxValues(table, columnId, flatRows),
      fnName: 'table.getFacetedMinMaxValues',
      memoDeps: () => {
        const isGlobal = columnId === '__global__'
        const column = isGlobal ? undefined : table.getColumn(columnId)
        const flatRows = isGlobal
          ? callMemoOrStaticFn(
              table,
              'getGlobalFacetedRowModel',
              table_getGlobalFacetedRowModel,
            ).flatRows
          : column
            ? callMemoOrStaticFn(
                column,
                'getFacetedRowModel',
                column_getFacetedRowModel,
                table,
              ).flatRows
            : table.getPreFilteredRowModel().flatRows

        return [
          flatRows,
          table.options.columns,
          table.options.defaultColumn,
          isGlobal ? table.options.enableGlobalFilter : undefined,
          isGlobal ? table.options.enableFilters : undefined,
          isGlobal ? table.options.getColumnCanGlobalFilter : undefined,
          isGlobal ? table.getAllLeafColumns() : undefined,
        ]
      },
      table,
    })
  }
}

function toFacetNumber(raw: unknown): number {
  if (typeof raw === 'number') return raw
  if (raw === undefined) return Number.NaN
  try {
    return Number(raw)
  } catch {
    return Number.NaN
  }
}

function _createFacetedMinMaxValues<
  TFeatures extends TableFeatures,
  TData extends RowData = any,
>(
  table: Table_Internal<TFeatures, TData>,
  columnId: string,
  flatRows: Array<Row<TFeatures, TData>>,
): undefined | [number, number] {
  const rowCount = flatRows.length
  if (!rowCount) return undefined

  const columnsVersion = getTableColumnsVersion(table)
  const protoGetValue = getRowProtoGetValue(table)

  let facetedMinValue = Number.POSITIVE_INFINITY
  let facetedMaxValue = Number.NEGATIVE_INFINITY
  let foundAny = false

  if (columnId !== '__global__') {
    const column = table.getColumn(columnId)
    if (protoGetValue !== undefined && !column?.accessorFn) return undefined
    const plainKey = column ? getPlainAccessorKey(column) : undefined

    for (let i = 0; i < rowCount; i++) {
      const raw = readRowPlainOrCachedValue(
        flatRows[i]!,
        columnId,
        plainKey,
        columnsVersion,
        protoGetValue,
      )
      const value = typeof raw === 'number' ? raw : toFacetNumber(raw)
      if (Number.isNaN(value)) continue
      foundAny = true
      if (value < facetedMinValue) facetedMinValue = value
      if (value > facetedMaxValue) facetedMaxValue = value
    }

    return foundAny ? [facetedMinValue, facetedMaxValue] : undefined
  }

  // The global context aggregates values across every column that
  // participates in global filtering
  const leafColumns = table.getAllLeafColumns()
  const cols: Array<{
    readonly id: string
    readonly plainKey: string | undefined
  }> = []
  for (let c = 0; c < leafColumns.length; c++) {
    const col = leafColumns[c]!
    if (
      getCanGlobalFilter(col) &&
      (protoGetValue === undefined || col.accessorFn)
    ) {
      cols.push({
        id: col.id,
        plainKey: getPlainAccessorKey(col),
      })
    }
  }

  const colCount = cols.length
  if (!colCount) return undefined

  for (let i = 0; i < rowCount; i++) {
    const row = flatRows[i]!
    for (let c = 0; c < colCount; c++) {
      const col = cols[c]!
      const raw = readRowPlainOrCachedValue(
        row,
        col.id,
        col.plainKey,
        columnsVersion,
        protoGetValue,
      )
      const value = typeof raw === 'number' ? raw : toFacetNumber(raw)
      if (Number.isNaN(value)) continue
      foundAny = true
      if (value < facetedMinValue) facetedMinValue = value
      if (value > facetedMaxValue) facetedMaxValue = value
    }
  }

  return foundAny ? [facetedMinValue, facetedMaxValue] : undefined
}
