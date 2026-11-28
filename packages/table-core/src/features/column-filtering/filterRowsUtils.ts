import { defineLazyProp, getOwnValuesCache } from '../../core/internalCache'
import { hasOwn, makeObjectMap } from '../../utils'
import type { Row_ColumnFiltering } from './columnFilteringFeature.types'
import type { RowModel } from '../../core/row-models/coreRowModelsFeature.types'
import type { Row } from '../../types/Row'
import type { Table_Internal } from '../../types/Table'
import type { TableFeatures } from '../../types/TableFeatures'
import type { RowData } from '../../types/type-utils'

function sameRowArray<TFeatures extends TableFeatures, TData extends RowData>(
  a: ReadonlyArray<Row<TFeatures, TData>>,
  b: ReadonlyArray<Row<TFeatures, TData>>,
): boolean {
  const len = a.length
  if (len !== b.length) return false
  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

function hasExtraRowInitFns<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>): boolean {
  const initFns = table._rowInstanceInitFns
  return (
    initFns.length > 1 ||
    (initFns.length === 1 &&
      !table._features.columnFilteringFeature?.initRowInstanceData)
  )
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
  newRow.columnFilters = row.columnFilters
  newRow.columnFiltersMeta = row.columnFiltersMeta
  return newRow
}

function buildFilteredRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  rows: Array<Row<TFeatures, TData>>,
  isFlat: boolean,
): RowModel<TFeatures, TData> {
  const out = { rows } as RowModel<TFeatures, TData>
  defineLazyProp(out, 'flatRows', () => {
    if (isFlat) return rows.slice()
    const flat: Array<Row<TFeatures, TData>> = []
    addSubRowsToFlatArray(rows, flat)
    return flat
  })
  defineLazyProp(out, 'rowsById', () => {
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
) {
  if (table.options.filterFromLeafRows) {
    return filterRowModelFromLeafs(rows, filterRowImpl, table)
  }

  return filterRowModelFromRoot(rows, filterRowImpl, table)
}

function filterRowModelFromLeafs<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  rowsToFilter: Array<Row<TFeatures, TData>>,
  filterRow: (row: Row<TFeatures, TData>) => unknown,
  table: Table_Internal<TFeatures, TData>,
): RowModel<TFeatures, TData> {
  const maxDepth = table.options.maxLeafRowFilterDepth ?? 100
  const hasExtraInitFns = hasExtraRowInitFns(table)
  let hasSubRows = false

  const recurseFilterRows = (
    rowsToFilter: Array<
      Row<TFeatures, TData> & Partial<Row_ColumnFiltering<TFeatures, TData>>
    >,
    depth = 0,
  ) => {
    const filteredRows: Array<Row<TFeatures, TData>> = []

    // Filter from children up first; only clone parent rows whose subRows changed
    for (let i = 0; i < rowsToFilter.length; i++) {
      const row = rowsToFilter[i]!

      if (row.subRows.length && depth < maxDepth) {
        const origSubRows = row.subRows
        const subRows = recurseFilterRows(origSubRows, depth + 1)

        if (subRows.length || filterRow(row)) {
          if (depth === 0 && subRows.length) hasSubRows = true
          filteredRows.push(
            sameRowArray(origSubRows, subRows)
              ? row
              : cloneRowWithSubRows(row, subRows, table, hasExtraInitFns),
          )
        }
      } else if (filterRow(row)) {
        if (depth === 0 && row.subRows.length) hasSubRows = true
        filteredRows.push(row)
      }
    }

    return filteredRows
  }

  return buildFilteredRowModel(recurseFilterRows(rowsToFilter), !hasSubRows)
}

function filterRowModelFromRoot<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  rowsToFilter: Array<Row<TFeatures, TData>>,
  filterRow: (row: Row<TFeatures, TData>) => unknown,
  table: Table_Internal<TFeatures, TData>,
): RowModel<TFeatures, TData> {
  const maxDepth = table.options.maxLeafRowFilterDepth ?? 100
  const hasExtraInitFns = hasExtraRowInitFns(table)
  let hasSubRows = false

  // Filters top level and nested rows
  const recurseFilterRows = (
    rowsToFilter: Array<
      Row<TFeatures, TData> & Partial<Row_ColumnFiltering<TFeatures, TData>>
    >,
    depth = 0,
  ) => {
    // Filter from parents downward first
    const filteredRows: Array<Row<TFeatures, TData>> = []

    // Apply the filter to any subRows
    for (let i = 0; i < rowsToFilter.length; i++) {
      const row = rowsToFilter[i]!

      if (filterRow(row)) {
        if (row.subRows.length && depth < maxDepth) {
          const origSubRows = row.subRows
          const subRows = recurseFilterRows(origSubRows, depth + 1)
          if (depth === 0 && subRows.length) hasSubRows = true
          filteredRows.push(
            sameRowArray(origSubRows, subRows)
              ? row
              : cloneRowWithSubRows(row, subRows, table, hasExtraInitFns),
          )
        } else {
          if (depth === 0 && row.subRows.length) hasSubRows = true
          filteredRows.push(row)
        }
      }
    }

    return filteredRows
  }

  return buildFilteredRowModel(recurseFilterRows(rowsToFilter), !hasSubRows)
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
