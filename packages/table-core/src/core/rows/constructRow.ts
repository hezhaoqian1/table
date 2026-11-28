import { makeObjectMap } from '../../utils'
import { constructCell } from '../cells/constructCell'
import {
  defineLazyProp,
  getRowCellCacheEntry,
  getTableColumnsVersion,
} from '../internalCache'
import type { Table_Internal } from '../../types/Table'
import type { RowData } from '../../types/type-utils'
import type { TableFeatures } from '../../types/TableFeatures'
import type { Row } from '../../types/Row'
import type { Cell } from '../../types/Cell'
import type { Row_CoreProperties } from './coreRowsFeature.types'

/**
 * Creates or retrieves the row prototype for a table.
 * The prototype is cached on the table and shared by all row instances.
 */
export function getRowPrototype<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>): object {
  let proto = table._rowPrototype
  if (!proto) {
    proto = table._rowPrototype = { table }
    defineLazyProp(proto, '_uniqueValuesCache', makeObjectMap)
    defineLazyProp(proto, '_valuesCache', makeObjectMap)
    for (const feature of Object.values(table._features)) {
      feature.assignRowPrototype?.(proto, table)
    }
  }
  return proto
}

export function constructRowFast<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  rowPrototype: object,
  columnsVersion: number,
  initFns: Table_Internal<TFeatures, TData>['_rowInstanceInitFns'],
  id: string,
  original: TData,
  rowIndex: number,
  depth: number,
  subRows?: Array<Row<TFeatures, TData>>,
  parentId?: string,
): Row<TFeatures, TData> {
  // Create row with shared prototype for memory efficiency
  const row = Object.create(rowPrototype) as Row_CoreProperties<
    TFeatures,
    TData
  >

  // Only assign instance-specific properties; `_valuesCache` and
  // `_uniqueValuesCache` live lazily on the shared prototype until written.
  row._displayIndexCache = -1
  row._valuesCacheVersion = columnsVersion
  row.depth = depth
  row.id = id
  row.index = rowIndex
  row.original = original
  row.parentId = parentId
  row.subRows = subRows ?? []

  // Initialize instance-specific data (e.g., caches) for features that need it
  for (let i = 0; i < initFns.length; i++) {
    initFns[i]!(row as Row<TFeatures, TData>)
  }

  return row as Row<TFeatures, TData>
}

export function getRowAllCellsCached<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(row: Row<TFeatures, TData>): Array<Cell<TFeatures, TData, unknown>> {
  const table = row.table
  const columns = table.getAllLeafColumns()
  const entry = getRowCellCacheEntry(table, row, getTableColumnsVersion(table))
  if (entry.ac === columns) {
    return entry.a as Array<Cell<TFeatures, TData, unknown>>
  }
  const prev = entry.a as
    | ReadonlyArray<Cell<TFeatures, TData, unknown>>
    | undefined
  let map = entry.m
  if (prev && !map) {
    map = entry.m = new Map()
    for (let i = 0; i < prev.length; i++) {
      const c = prev[i]!
      map.set(c.column, c)
    }
  }
  const len = columns.length
  const cells = new Array<Cell<TFeatures, TData, unknown>>(len)
  for (let i = 0; i < len; i++) {
    const col = columns[i]!
    let cell = map?.get(col) as Cell<TFeatures, TData, unknown> | undefined
    if (!cell) {
      cell = constructCell(col, row, table)
      map?.set(col, cell)
    }
    cells[i] = cell
  }
  entry.ac = columns
  return (entry.a = cells)
}

/**
 * Constructs a row instance from normalized table internals.
 *
 * This wires core properties, feature prototype APIs, and instance data used by table rendering and row-model operations.
 */
export const constructRow = <
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  id: string,
  original: TData,
  rowIndex: number,
  depth: number,
  subRows?: Array<Row<TFeatures, TData>>,
  parentId?: string,
): Row<TFeatures, TData> => {
  return constructRowFast(
    getRowPrototype(table),
    getTableColumnsVersion(table),
    table._rowInstanceInitFns,
    id,
    original,
    rowIndex,
    depth,
    subRows,
    parentId,
  )
}
