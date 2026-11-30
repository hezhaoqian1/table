import { makeObjectMap } from '../../utils'
import type { CellData, RowData } from '../../types/type-utils'
import type { TableFeatures } from '../../types/TableFeatures'
import type { RowModel } from '../../core/row-models/coreRowModelsFeature.types'
import type { Table_Internal } from '../../types/Table'
import type { Column_Internal } from '../../types/Column'

function resolveColumnFacet<TResult>(
  map: Record<string, (() => TResult) | undefined>,
  columnId: string,
  create: () => (() => TResult) | undefined,
  fallback: () => () => TResult,
): TResult {
  return (map[columnId] ??= create() ?? fallback())()
}

const returnUndefined = () => undefined

function getFacetedMinMaxValues<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  columnId: string,
): [number, number] | undefined {
  return resolveColumnFacet(
    (table._rowModels.facetedMinMaxValues ??= makeObjectMap()),
    columnId,
    () => table.options.features.facetedMinMaxValues?.(table, columnId),
    () => returnUndefined,
  )
}

function getFacetedRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  columnId: string,
): RowModel<TFeatures, TData> {
  return resolveColumnFacet(
    (table._rowModels.facetedRowModels ??= makeObjectMap()),
    columnId,
    () => table.options.features.facetedRowModel?.(table, columnId),
    () => () => table.getPreFilteredRowModel(),
  )
}

function getFacetedUniqueValues<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>, columnId: string): Map<any, number> {
  return resolveColumnFacet(
    (table._rowModels.facetedUniqueValues ??= makeObjectMap()),
    columnId,
    () => table.options.features.facetedUniqueValues?.(table, columnId),
    createStableEmptyMapFn,
  )
}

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
  table: Table_Internal<TFeatures, TData>,
): [number, number] | undefined {
  return getFacetedMinMaxValues(table, column.id)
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
  table: Table_Internal<TFeatures, TData>,
): RowModel<TFeatures, TData> {
  return getFacetedRowModel(table, column?.id ?? '')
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
  table: Table_Internal<TFeatures, TData>,
): Map<any, number> {
  return getFacetedUniqueValues(table, column.id)
}

// The no-factory fallback must return the same Map instance on every read so
// consumers can rely on referential stability, matching the stock factories'
// internally memoized results
function createStableEmptyMapFn(): () => Map<any, number> {
  const emptyMap = new Map<any, number>()
  return () => emptyMap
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
  return getFacetedMinMaxValues(table, '__global__')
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
  return getFacetedRowModel(table, '__global__')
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
  return getFacetedUniqueValues(table, '__global__')
}
