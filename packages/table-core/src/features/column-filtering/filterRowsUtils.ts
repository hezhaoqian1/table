import {
  copyLazyRowFilters,
  defineLazyProp,
  getTableFlatRowFilters,
} from '../../core/internalCache'
import {
  copyInstancePropertiesWithoutMemos,
  flattenBy,
  hasOwn,
  makeObjectMap,
} from '../../utils'
import type { Row_ColumnFiltering } from './columnFilteringFeature.types'
import type { RowModel } from '../../core/row-models/coreRowModelsFeature.types'
import type { Row } from '../../types/Row'
import type { Table_Internal } from '../../types/Table'
import type { TableFeatures } from '../../types/TableFeatures'
import type { RowData } from '../../types/type-utils'

export function sameArray(
  a: ReadonlyArray<unknown>,
  b: ReadonlyArray<unknown>,
): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

function cloneRowWithSubRows<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  row: Row<TFeatures, TData> & Partial<Row_ColumnFiltering<TFeatures, TData>>,
  subRows: Array<Row<TFeatures, TData>>,
  table: Table_Internal<TFeatures, TData>,
): Row<TFeatures, TData> {
  const newRow = Object.create(
    Object.getPrototypeOf(row),
  ) as Row<TFeatures, TData> & Partial<Row_ColumnFiltering<TFeatures, TData>>
  copyInstancePropertiesWithoutMemos(newRow, row)
  newRow._displayIndexCache = -1
  newRow.subRows = subRows
  for (const fn of table._rowInstanceInitFns) fn(newRow)
  if (!hasOwn(row, 'columnFilters')) copyLazyRowFilters(newRow, row)
  return newRow
}

const flatFilteredRowModels = /* @__PURE__ */ new WeakSet<object>()

export function isFlatFilteredRowModel(rowModel: object): boolean {
  return flatFilteredRowModels.has(rowModel)
}

export function buildFilteredRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  rows: Array<Row<TFeatures, TData>>,
  isFlat: boolean,
  sourceRowModel?: RowModel<TFeatures, TData>,
): RowModel<TFeatures, TData> {
  const out = { rows } as RowModel<TFeatures, TData>
  defineLazyProp(out, 'flatRows', () =>
    isFlat ? rows.slice() : flattenBy(rows, (r) => r.subRows),
  )
  defineLazyProp(out, 'rowsById', () => {
    if (sourceRowModel) return sourceRowModel.rowsById
    const map = makeObjectMap<Row<TFeatures, TData>>()
    for (const r of isFlat ? rows : out.flatRows) map[r.id] = r
    return map
  })
  if (isFlat) flatFilteredRowModels.add(out)
  return out
}

export function filterRowsByFlags<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  rows: Array<Row<TFeatures, TData>>,
  filterableIds: ReadonlyArray<string>,
): RowModel<TFeatures, TData> {
  const rf = getTableFlatRowFilters(table)
  if (rf?.r === rows && !rf.o) {
    let mask = 0
    for (let i = 0; i < filterableIds.length; i++) {
      const bit = rf.k!.indexOf(filterableIds[i]!)
      if (bit !== -1) mask |= 1 << bit
    }
    const bits = rf.b!
    const out: Array<Row<TFeatures, TData>> = []
    for (let i = 0; i < rows.length; i++) {
      if ((bits[i]! & mask) === mask) out.push(rows[i]!)
    }
    return buildFilteredRowModel(out, true)
  }

  return filterRows(
    rows,
    (row) => {
      const cf = (row as Partial<Row_ColumnFiltering<TFeatures, TData>>)
        .columnFilters
      for (let i = 0; i < filterableIds.length; i++) {
        if (cf?.[filterableIds[i]!] === false) return false
      }
      return true
    },
    table,
  )
}

/**
 * Filters a row model with the supplied row predicate.
 *
 * The helper supports both filtering from leaf rows upward and filtering parents before descendants, depending on table options.
 */
export function filterRows<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  rows: Array<Row<TFeatures, TData>>,
  filterRowImpl: (row: Row<TFeatures, TData>) => any,
  table: Table_Internal<TFeatures, TData>,
): RowModel<TFeatures, TData> {
  const fromLeafs = !!table.options.filterFromLeafRows
  const maxDepth = table.options.maxLeafRowFilterDepth ?? 100
  let hasSubRows = false

  const recurse = (
    list: Array<
      Row<TFeatures, TData> & Partial<Row_ColumnFiltering<TFeatures, TData>>
    >,
    depth = 0,
  ) => {
    const out: Array<Row<TFeatures, TData>> = []
    for (const row of list) {
      if (!fromLeafs && !filterRowImpl(row)) continue
      if (row.subRows.length && depth < maxDepth) {
        const subRows = recurse(row.subRows, depth + 1)
        if (!fromLeafs || subRows.length || filterRowImpl(row)) {
          if (depth === 0 && subRows.length) hasSubRows = true
          out.push(
            sameArray(row.subRows, subRows)
              ? row
              : cloneRowWithSubRows(row, subRows, table),
          )
        }
      } else if (!fromLeafs || filterRowImpl(row)) {
        if (depth === 0 && row.subRows.length) hasSubRows = true
        out.push(row)
      }
    }
    return out
  }

  return buildFilteredRowModel(recurse(rows), !hasSubRows)
}
