import { makeObjectMap } from '../../utils'
import type { CellData, RowData } from '../../types/type-utils'
import type { TableFeatures } from '../../types/TableFeatures'
import type { RowModel } from '../../core/row-models/coreRowModelsFeature.types'
import type { Table_Internal } from '../../types/Table'
import type { Column_Internal } from '../../types/Column'

function resolveColumnFacet<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TResult,
>(
  table: Table_Internal<TFeatures, TData>,
  columnId: string,
  modelKey: 'facetedMinMaxValues' | 'facetedRowModels' | 'facetedUniqueValues',
  fallback: () => () => TResult,
  featKey:
    | 'facetedMinMaxValues'
    | 'facetedRowModel'
    | 'facetedUniqueValues' = modelKey as
    | 'facetedMinMaxValues'
    | 'facetedUniqueValues',
): TResult {
  const rowModels = table._rowModels as unknown as Record<
    string,
    Record<string, (() => TResult) | undefined> | undefined
  >
  const map = (rowModels[modelKey] ??= makeObjectMap())
  const factory = (
    table.options.features as unknown as Record<
      string,
      | ((t: Table_Internal<TFeatures, TData>, id: string) => () => TResult)
      | undefined
    >
  )[featKey]
  return (map[columnId] ??= factory?.(table, columnId) ?? fallback())()
}

const returnUndefined = () => undefined
export const globalFacetCol = { id: '__global__' } as Column_Internal<
  any,
  any,
  any
>

/**
 * Computes min and max numeric facet values for one column.
 *
 * The configured `facetedMinMaxValues` row-model factory owns the calculation.
 * If no factory is registered, the result is `undefined`.
 *
 * @example
 * ```ts
 * const range = column_getFacetedMinMaxValues(column, table)
 * ```
 */
export function column_getFacetedMinMaxValues<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(
  column: Column_Internal<TFeatures, TData, TValue>,
  table: Table_Internal<TFeatures, TData> = column.table,
): [number, number] | undefined {
  return resolveColumnFacet(
    table,
    column.id,
    'facetedMinMaxValues',
    () => returnUndefined,
  )
}

/**
 * Computes the row model used to derive one column's facet values.
 *
 * The faceted row model normally applies every other active filter while
 * excluding this column's own filter. If no factory is registered, the
 * pre-filtered row model is returned.
 *
 * @example
 * ```ts
 * const rows = column_getFacetedRowModel(column, table)
 * ```
 */
export function column_getFacetedRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(
  column: Column_Internal<TFeatures, TData, TValue> | undefined,
  table: Table_Internal<TFeatures, TData> = column!.table,
): RowModel<TFeatures, TData> {
  return resolveColumnFacet(
    table,
    column?.id ?? '',
    'facetedRowModels',
    () => () => table.getPreFilteredRowModel(),
    'facetedRowModel',
  )
}

/**
 * Computes unique facet values and their occurrence counts for one column.
 *
 * The configured `facetedUniqueValues` row-model factory owns the calculation.
 * If no factory is registered, an empty `Map` is returned.
 *
 * @example
 * ```ts
 * const values = column_getFacetedUniqueValues(column, table)
 * ```
 */
export function column_getFacetedUniqueValues<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(
  column: Column_Internal<TFeatures, TData, TValue>,
  table: Table_Internal<TFeatures, TData> = column.table,
): Map<any, number> {
  return resolveColumnFacet(table, column.id, 'facetedUniqueValues', () => {
    // The no-factory fallback must return the same Map instance on every read
    // so consumers can rely on referential stability.
    const emptyMap = new Map<any, number>()
    return () => emptyMap
  })
}

/**
 * Computes min and max numeric facet values for the global filter context.
 *
 * The global context is requested with the internal `__global__` column id. If
 * no factory is registered, the result is `undefined`.
 *
 * @example
 * ```ts
 * const range = table_getGlobalFacetedMinMaxValues(table)
 * ```
 */
export function table_getGlobalFacetedMinMaxValues<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>): undefined | [number, number] {
  return column_getFacetedMinMaxValues(globalFacetCol, table)
}

/**
 * Computes the row model used to derive global facet values.
 *
 * The global context is requested with the internal `__global__` column id. If
 * no faceted row-model factory is registered, the pre-filtered row model is
 * returned.
 *
 * @example
 * ```ts
 * const rows = table_getGlobalFacetedRowModel(table)
 * ```
 */
export function table_getGlobalFacetedRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>): RowModel<TFeatures, TData> {
  return column_getFacetedRowModel(globalFacetCol, table)
}

/**
 * Computes unique values and occurrence counts for the global filter context.
 *
 * The global context is requested with the internal `__global__` column id. If
 * no factory is registered, an empty `Map` is returned.
 *
 * @example
 * ```ts
 * const values = table_getGlobalFacetedUniqueValues(table)
 * ```
 */
export function table_getGlobalFacetedUniqueValues<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>): Map<any, number> {
  return column_getFacetedUniqueValues(globalFacetCol, table)
}
