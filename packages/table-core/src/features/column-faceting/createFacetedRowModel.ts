import { tableMemo } from '../../utils'
import { filterRowsByFlags } from '../column-filtering/filterRowsUtils'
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
  return (_table, columnId) => {
    const table = _table as unknown as Table_Internal<TFeatures, TData>
    const isGlobal = columnId === '__global__'

    return tableMemo({
      feature: 'columnFacetingFeature',
      table,
      fnName: 'createFacetedRowModel',
      memoDeps: () => {
        const preRowModel = table.getPreFilteredRowModel()
        const columnFilters = table.atoms.columnFilters?.get()
        const globalFilter = table.atoms.globalFilter?.get()
        const hasGlobalFilter = globalFilter != null && globalFilter !== ''

        // Always read filteredRowModel so `row.columnFilters` flags on
        // preRowModel rows are up to date before `_createFacetedRowModel` runs.
        table.getFilteredRowModel()

        const deps: [RowModel<TFeatures, TData>, ...Array<unknown>] = [
          preRowModel,
        ]
        if (columnFilters) {
          for (let i = 0; i < columnFilters.length; i++) {
            const f = columnFilters[i]!
            if (f.id !== columnId) {
              deps.push(f.id)
              const v = f.value
              if (Array.isArray(v)) {
                deps.push(ARRAY_TAG, v.length)
                for (let j = 0; j < v.length; j++) deps.push(v[j])
              } else {
                deps.push(v)
              }
            }
          }
        }

        const hasEffectiveGlobal = !isGlobal && hasGlobalFilter
        if (deps.length === 1 && !hasEffectiveGlobal) {
          return deps
        }

        const o = table.options
        deps.push(
          ARRAY_TAG,
          hasEffectiveGlobal,
          o.manualFiltering,
          o.filterFromLeafRows,
          o.maxLeafRowFilterDepth,
          o.columns,
          o.defaultColumn,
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
            table.getAllLeafColumns(),
          )
        }
        return deps
      },
      fn: (preRowModel) =>
        _createFacetedRowModel(
          table,
          columnId,
          preRowModel,
          table.atoms.columnFilters?.get(),
          table.atoms.globalFilter?.get(),
        ),
    })
  }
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
    return table.getFilteredRowModel()
  }

  return filterRowsByFlags(table, preRowModel.rows, filterableIds)
}
