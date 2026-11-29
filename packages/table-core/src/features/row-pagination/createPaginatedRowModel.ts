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
      memoDeps: () => [
        table.getPrePaginatedRowModel(),
        table.atoms.pagination?.get(),
        !table.options.paginateExpandedRows
          ? table.atoms.expanded?.get()
          : undefined,
        !table.options.paginateExpandedRows
          ? table.options.getIsRowExpanded
          : undefined,
      ],
      fn: () => _createPaginatedRowModel(table),
    })
  }
}

function _createPaginatedRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData = any,
>(table: Table_Internal<TFeatures, TData>): RowModel<TFeatures, TData> {
  const prePaginatedRowModel = table.getPrePaginatedRowModel()
  const pagination = table.atoms.pagination?.get()

  if (!prePaginatedRowModel.rows.length) {
    return prePaginatedRowModel
  }

  const { pageSize, pageIndex } = pagination ?? getDefaultPaginationState()
  const rows = prePaginatedRowModel.rows
  let paginatedRows = rows

  if (
    Number.isNaN(pageIndex) ||
    pageIndex < 0 ||
    Number.isNaN(pageSize) ||
    pageSize <= 0
  ) {
    paginatedRows = []
  } else if (pageSize !== Infinity || pageIndex !== 0) {
    const pageStart = pageSize * pageIndex
    const pageEnd = pageStart + pageSize

    paginatedRows = rows.slice(pageStart, pageEnd)
  }

  let paginatedRowModel: RowModel<TFeatures, TData>
  let expandedUnchanged = true

  if (!table.options.paginateExpandedRows) {
    const pageInput = { rows: paginatedRows } as RowModel<TFeatures, TData>
    defineLazyProp(pageInput, 'flatRows', () => prePaginatedRowModel.flatRows)
    defineLazyProp(pageInput, 'rowsById', () => prePaginatedRowModel.rowsById)
    paginatedRowModel = expandRowModel(table, pageInput)
    expandedUnchanged = paginatedRowModel === pageInput
  } else {
    paginatedRowModel = {
      rows: paginatedRows,
    } as RowModel<TFeatures, TData>
    defineLazyProp(
      paginatedRowModel,
      'rowsById',
      () => prePaginatedRowModel.rowsById,
    )
  }

  if (expandedUnchanged && paginatedRows === rows) {
    defineLazyProp(
      paginatedRowModel,
      'flatRows',
      () => prePaginatedRowModel.flatRows,
    )
  } else {
    defineLazyProp(paginatedRowModel, 'flatRows', () => {
      const pageRows = paginatedRowModel.rows
      let hasSubRows = false
      for (let i = 0; i < pageRows.length; i++) {
        if (pageRows[i]!.subRows.length) {
          hasSubRows = true
          break
        }
      }
      if (!hasSubRows) return pageRows.slice()

      const flatRows: Array<Row<TFeatures, TData>> = []

      // The page rows can contain expanded sub-rows inline alongside their
      // parents, so track seen ids to keep each row unique in flatRows.
      const seenFlatRows = new Set<string>()

      const handleRow = (row: Row<TFeatures, TData>) => {
        if (seenFlatRows.has(row.id)) return
        seenFlatRows.add(row.id)
        flatRows.push(row)
        const subRows = row.subRows
        for (let i = 0; i < subRows.length; i++) {
          handleRow(subRows[i]!)
        }
      }

      for (let i = 0; i < pageRows.length; i++) {
        handleRow(pageRows[i]!)
      }
      return flatRows
    })
  }

  return paginatedRowModel
}
