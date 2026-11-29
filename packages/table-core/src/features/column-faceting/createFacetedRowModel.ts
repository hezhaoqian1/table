import { tableMemo } from '../../utils'
import { filterRowsByFlags } from '../column-filtering/filterRowsUtils'
import type { Table, Table_Internal } from '../../types/Table'
import type { ColumnFiltersState } from '../column-filtering/columnFilteringFeature.types'
import type { TableFeatures } from '../../types/TableFeatures'
import type { RowModel } from '../../core/row-models/coreRowModelsFeature.types'
import type { RowData } from '../../types/type-utils'

interface FilterSnapshot {
  readonly id: string
  readonly value: unknown
}

function sameFilterValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
    for (let i = 0; i < a.length; i++) {
      if (!Object.is(a[i], b[i])) return false
    }
    return true
  }
  return false
}

function sameOtherColumnFilters(
  prev: ReadonlyArray<FilterSnapshot>,
  next: ColumnFiltersState | undefined,
  excludeId: string,
): boolean {
  let prevIdx = 0
  const prevLen = prev.length
  if (next) {
    for (let i = 0; i < next.length; i++) {
      const f = next[i]!
      if (f.id === excludeId) continue
      if (prevIdx >= prevLen) return false
      const p = prev[prevIdx]!
      if (p.id !== f.id || !sameFilterValue(p.value, f.value)) return false
      prevIdx++
    }
  }
  return prevIdx === prevLen
}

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
    let prevOtherFilters: Array<FilterSnapshot> = []
    let otherFiltersRev = 0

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

        if (!sameOtherColumnFilters(prevOtherFilters, columnFilters, columnId)) {
          const nextOther: Array<FilterSnapshot> = []
          if (columnFilters) {
            for (let i = 0; i < columnFilters.length; i++) {
              const f = columnFilters[i]!
              if (f.id !== columnId) {
                nextOther.push({
                  id: f.id,
                  value: Array.isArray(f.value) ? f.value.slice() : f.value,
                })
              }
            }
          }
          prevOtherFilters = nextOther
          otherFiltersRev++
        }

        const hasEffectiveGlobal = !isGlobal && hasGlobalFilter
        if (!prevOtherFilters.length && !hasEffectiveGlobal) {
          return [preRowModel, otherFiltersRev] as [
            RowModel<TFeatures, TData>,
            ...Array<unknown>,
          ]
        }

        const o = table.options
        const deps: [RowModel<TFeatures, TData>, ...Array<unknown>] = [
          preRowModel,
          otherFiltersRev,
          o.manualFiltering,
          o.filterFromLeafRows,
          o.maxLeafRowFilterDepth,
          o.columns,
          o.defaultColumn,
          o.enableFilters,
          o.enableColumnFilters,
          table._rowModelFns.filterFns,
        ]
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
