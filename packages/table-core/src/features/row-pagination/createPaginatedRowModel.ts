import { tableMemo } from '../../utils'
import { expandRowModel } from '../../core/featureStubs'
import { defineLazyProp } from '../../core/internalCache'
import { getDefaultPaginationState } from './rowPaginationFeature.utils'
import type { TableFeatures } from '../../types/TableFeatures'
import type { RowModel } from '../../core/row-models/coreRowModelsFeature.types'
import type { Table, Table_Internal } from '../../types/Table'
import type { Row } from '../../types/Row'
import type { RowData } from '../../types/type-utils'

/**
 * Creates a memoized paginated row model factory.
 *
 * The factory reads the relevant table state atoms and options, then returns a row model function used by the table row-model pipeline.
 */
export function createPaginatedRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData = any,
>(): (table: Table<TFeatures, TData>) => () => RowModel<TFeatures, TData> {
  return (_table) => {
    const table = _table as unknown as Table_Internal<TFeatures, TData>
    return tableMemo({
      feature: 'rowPaginationFeature',
      table,
      fnName: 'table.getPaginatedRowModel',
      memoDeps: () => {
        const unpaginated = !table.options.paginateExpandedRows
        return [
          table.getPrePaginatedRowModel(),
          table.atoms.pagination?.get(),
          unpaginated ? table.atoms.expanded?.get() : undefined,
          unpaginated ? table.options.getIsRowExpanded : undefined,
        ]
      },
      fn: (prePaginatedRowModel, pagination): RowModel<TFeatures, TData> => {
        if (!prePaginatedRowModel.rows.length) {
          return prePaginatedRowModel
        }

        const { pageSize, pageIndex } =
          pagination ?? getDefaultPaginationState()
        const rows = prePaginatedRowModel.rows
        let paginatedRows = rows

        if (!(pageIndex >= 0) || !(pageSize > 0)) {
          paginatedRows = []
        } else if (pageSize !== Infinity || pageIndex !== 0) {
          const pageStart = pageSize * pageIndex
          const pageEnd = pageStart + pageSize

          paginatedRows = rows.slice(pageStart, pageEnd)
        }

        const pageModel = { rows: paginatedRows } as RowModel<TFeatures, TData>
        defineLazyProp(
          pageModel,
          'rowsById',
          () => prePaginatedRowModel.rowsById,
        )
        let paginatedRowModel = pageModel

        if (!table.options.paginateExpandedRows) {
          defineLazyProp(
            pageModel,
            'flatRows',
            () => prePaginatedRowModel.flatRows,
          )
          paginatedRowModel = expandRowModel(table, pageModel)
        }

        if (paginatedRowModel === pageModel && paginatedRows === rows) {
          defineLazyProp(
            paginatedRowModel,
            'flatRows',
            () => prePaginatedRowModel.flatRows,
          )
        } else {
          defineLazyProp(paginatedRowModel, 'flatRows', () => {
            const pageRows = paginatedRowModel.rows
            if (!pageRows.some((r) => r.subRows.length)) return pageRows.slice()

            const flatRows: Array<Row<TFeatures, TData>> = []

            // The page rows can contain expanded sub-rows inline alongside their
            // parents, so track seen ids to keep each row unique in flatRows.
            const seenFlatRows = new Set<string>()

            const handleRow = (row: Row<TFeatures, TData>) => {
              if (seenFlatRows.has(row.id)) return
              seenFlatRows.add(row.id)
              flatRows.push(row)
              for (const sub of row.subRows) handleRow(sub)
            }

            for (const r of pageRows) handleRow(r)
            return flatRows
          })
        }

        return paginatedRowModel
      },
    })
  }
}
