import {
  copyLazyRowFilters,
  defineLazyProp,
  getOwnValuesCache,
  getTableFlatRowFilters,
} from '../../core/internalCache'
import { hasOwn, makeObjectMap } from '../../utils'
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
  const len = a.length
  if (len !== b.length) return false
  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

function cloneRowWithSubRows<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  row: Row<TFeatures, TData> & Partial<Row_ColumnFiltering<TFeatures, TData>>,
  subRows: Array<Row<TFeatures, TData>>,
  table: Table_Internal<TFeatures, TData>,
  hasExtraInitFns: boolean,
): Row<TFeatures, TData> {
  const newRow = Object.create(
    Object.getPrototypeOf(row),
  ) as Row<TFeatures, TData> & Partial<Row_ColumnFiltering<TFeatures, TData>>
  newRow._displayIndexCache = -1
  if (hasOwn(row, '_uniqueValuesCache')) {
    newRow._uniqueValuesCache = row._uniqueValuesCache
  }
  const ownValuesCache = getOwnValuesCache(row)
  if (ownValuesCache) newRow._valuesCache = ownValuesCache
  newRow._valuesCacheVersion = row._valuesCacheVersion
  newRow.depth = row.depth
  newRow.id = row.id
  newRow.index = row.index
  newRow.original = row.original
  newRow.parentId = row.parentId
  newRow.subRows = subRows
  if (hasExtraInitFns) {
    const initFns = table._rowInstanceInitFns
    for (let i = 0; i < initFns.length; i++) {
      initFns[i]!(newRow)
    }
  }
  if (hasOwn(row, 'columnFilters')) newRow.columnFilters = row.columnFilters
  else copyLazyRowFilters(newRow, row)
  if (hasOwn(row, 'columnFiltersMeta')) {
    newRow.columnFiltersMeta = row.columnFiltersMeta
  }
  return newRow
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
  defineLazyProp(out, 'flatRows', () => {
    if (isFlat) return rows.slice()
    const flat: Array<Row<TFeatures, TData>> = []
    addSubRowsToFlatArray(rows, flat)
    return flat
  })
  defineLazyProp(out, 'rowsById', () => {
    if (sourceRowModel) return sourceRowModel.rowsById
    const flat = isFlat ? rows : out.flatRows
    const map = makeObjectMap<Row<TFeatures, TData>>()
    for (let i = 0; i < flat.length; i++) {
      const r = flat[i]!
      map[r.id] = r
    }
    return map
  })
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
  const fromLeafs = Boolean(table.options.filterFromLeafRows)
  const maxDepth = table.options.maxLeafRowFilterDepth ?? 100
  const hasExtraInitFns = table._rowInstanceInitFns.length > 0
  let hasSubRows = false

  const recurse = (
    list: Array<
      Row<TFeatures, TData> & Partial<Row_ColumnFiltering<TFeatures, TData>>
    >,
    depth = 0,
  ) => {
    const out: Array<Row<TFeatures, TData>> = []
    for (let i = 0; i < list.length; i++) {
      const row = list[i]!
      if (!fromLeafs && !filterRowImpl(row)) continue
      if (row.subRows.length && depth < maxDepth) {
        const subRows = recurse(row.subRows, depth + 1)
        if (!fromLeafs || subRows.length || filterRowImpl(row)) {
          if (depth === 0 && subRows.length) hasSubRows = true
          out.push(
            sameArray(row.subRows, subRows)
              ? row
              : cloneRowWithSubRows(row, subRows, table, hasExtraInitFns),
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

function addSubRowsToFlatArray<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  subRows: Array<Row<TFeatures, TData>>,
  flatRows: Array<Row<TFeatures, TData>>,
): void {
  for (let i = 0; i < subRows.length; i++) {
    const subRow = subRows[i]!
    flatRows.push(subRow)
    if (subRow.subRows.length) {
      addSubRowsToFlatArray(subRow.subRows, flatRows)
    }
  }
}
