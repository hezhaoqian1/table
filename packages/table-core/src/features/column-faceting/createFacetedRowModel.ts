import { tableMemo } from '../../utils'
import { getCanGlobalFilter } from '../../core/featureStubs'
import { getPlainAccessorKey } from '../../core/internalCache'
import {
  filterRowsByFlags,
  sameArray,
} from '../column-filtering/filterRowsUtils'
import {
  getFlatColMap,
  markStockFacetedRowModelFactory,
} from './facetedMemoDeps'
import type { Table, Table_Internal } from '../../types/Table'
import type { ColumnFiltersState } from '../column-filtering/columnFilteringFeature.types'
import type { TableFeatures } from '../../types/TableFeatures'
import type { RowModel } from '../../core/row-models/coreRowModelsFeature.types'
import type { RowData } from '../../types/type-utils'

const ARRAY_TAG = /* @__PURE__ */ Symbol()

/**
 * Creates a memoized faceted row model factory.
 *
 * The factory reads the relevant table state atoms and options, then returns a row model function used by the table row-model pipeline.
 */
export function createFacetedRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData = any,
>(): (
  table: Table<TFeatures, TData>,
  columnId: string,
) => () => RowModel<TFeatures, TData> {
  const factory = (
    _table: Table<TFeatures, TData>,
    columnId: string,
  ): (() => RowModel<TFeatures, TData>) => {
    const table = _table as unknown as Table_Internal<TFeatures, TData>
    const isGlobal = columnId === '__global__'
    let latestFiltered: RowModel<TFeatures, TData> | undefined
    let latestNoOwnFiltered: RowModel<TFeatures, TData> | undefined
    let lastResult: RowModel<TFeatures, TData> | undefined
    let prevNoOwn = false
    let filteredGen = 0

    return tableMemo({
      feature: 'columnFacetingFeature',
      table,
      fnName: 'createFacetedRowModel',
      memoDeps: () => {
        const preRowModel = table.getPreFilteredRowModel()
        const columnFilters = table.atoms.columnFilters?.get()
        const globalFilter = table.atoms.globalFilter?.get()
        const hasGlobalFilter = globalFilter != null && globalFilter !== ''
        const hasEffectiveGlobal = !isGlobal && hasGlobalFilter

        let hasOwnFilter = isGlobal && hasGlobalFilter
        const deps: [RowModel<TFeatures, TData>, ...Array<unknown>] = [
          preRowModel,
        ]
        const flatById =
          columnFilters?.length || hasEffectiveGlobal
            ? getFlatColMap(table)
            : undefined
        if (columnFilters) {
          for (let i = 0; i < columnFilters.length; i++) {
            const f = columnFilters[i]!
            if (f.id === columnId) {
              hasOwnFilter = true
            } else {
              deps.push(f.id)
              const v = f.value
              if (Array.isArray(v) && v.length <= 32) {
                deps.push(ARRAY_TAG, v.length)
                for (let j = 0; j < v.length; j++) deps.push(v[j])
              } else {
                deps.push(v)
              }
              const col = flatById ? flatById[f.id] : table.getColumn(f.id)
              deps.push(
                col ? (getPlainAccessorKey(col) ?? col.accessorFn) : undefined,
                col
                  ? (col.columnDef as { filterFn?: unknown }).filterFn
                  : undefined,
              )
            }
          }
        }

        if (deps.length === 1 && !hasEffectiveGlobal) {
          latestFiltered = undefined
          latestNoOwnFiltered = undefined
          prevNoOwn = false
          return deps
        }

        // Keep `row.columnFilters` flags on preRowModel rows synced before
        // `_createFacetedRowModel` runs whenever any other filter is active.
        const filtered = table.getFilteredRowModel()
        if (!hasOwnFilter) {
          if (
            filtered !== latestNoOwnFiltered &&
            (prevNoOwn ||
              (lastResult !== undefined &&
                !sameArray(lastResult.rows, filtered.rows)))
          ) {
            filteredGen++
          }
          latestNoOwnFiltered = filtered
        }
        latestFiltered = filtered
        prevNoOwn = !hasOwnFilter

        const o = table.options
        deps.push(
          ARRAY_TAG,
          filteredGen,
          hasEffectiveGlobal,
          o.manualFiltering,
          o.filterFromLeafRows,
          o.maxLeafRowFilterDepth,
          o.enableFilters,
          o.enableColumnFilters,
          table._rowModelFns.filterFns,
        )
        if (hasEffectiveGlobal) {
          deps.push(
            globalFilter,
            o.enableGlobalFilter,
            o.globalFilterFn,
            o.getColumnCanGlobalFilter,
          )
          const leafColumns = table.getAllLeafColumns()
          for (let i = 0; i < leafColumns.length; i++) {
            const col = leafColumns[i]!
            if (getCanGlobalFilter(col)) {
              const resolved = flatById
                ? flatById[col.id]
                : table.getColumn(col.id)
              deps.push(
                col.id,
                resolved
                  ? (getPlainAccessorKey(resolved) ?? resolved.accessorFn)
                  : undefined,
              )
            }
          }
        }
        return deps
      },
      fn: (preRowModel) =>
        (lastResult = _createFacetedRowModel(
          table,
          columnId,
          preRowModel,
          table.atoms.columnFilters?.get(),
          table.atoms.globalFilter?.get(),
          latestFiltered,
        )),
    })
  }
  markStockFacetedRowModelFactory(factory)
  return factory
}

function _createFacetedRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData = any,
>(
  table: Table_Internal<TFeatures, TData>,
  columnId: string,
  preRowModel: RowModel<TFeatures, TData>,
  columnFilters?: ColumnFiltersState,
  globalFilter?: unknown,
  filteredModel?: RowModel<TFeatures, TData>,
): RowModel<TFeatures, TData> {
  const hasGlobalFilter = globalFilter != null && globalFilter !== ''

  if (
    !preRowModel.rows.length ||
    table.options.manualFiltering ||
    (!columnFilters?.length && !hasGlobalFilter)
  ) {
    return preRowModel
  }

  let hasOwnFilter = columnId === '__global__' && hasGlobalFilter
  const filterableIds: Array<string> = []
  if (columnFilters) {
    for (let i = 0; i < columnFilters.length; i++) {
      const id = columnFilters[i]!.id
      if (id === columnId) {
        hasOwnFilter = true
      } else {
        filterableIds.push(id)
      }
    }
  }
  // The global context excludes the global filter itself, mirroring how a
  // column's faceted model excludes that column's own filter
  if (hasGlobalFilter && columnId !== '__global__') {
    filterableIds.push('__global__')
  }

  if (!filterableIds.length) {
    return preRowModel
  }

  // When this column has no active filter of its own, its faceted row model
  // applies the exact same filter set as `table.getFilteredRowModel()`.
  if (!hasOwnFilter) {
    return filteredModel ?? table.getFilteredRowModel()
  }

  return filterRowsByFlags(table, preRowModel.rows, filterableIds)
}
