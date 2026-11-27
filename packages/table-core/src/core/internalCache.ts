import { hasOwn } from '../utils'
import type { Row } from '../types/Row'
import type { Table_Internal } from '../types/Table'
import type { TableFeatures } from '../types/TableFeatures'
import type { RowData } from '../types/type-utils'

interface TableColumnsVersionHost {
  optionsStore?: unknown
  _reactivity?: {
    untrack: <T>(fn: () => T) => T
  }
  options?: {
    columns?: unknown
    defaultColumn?: unknown
  }
  _columnsVersion?: number
  _columnsVersionCols?: unknown
  _columnsVersionDefault?: unknown
}

let nextRowModelRevision = 0
const rowModelRevisions = new WeakMap<object, number>()

export function getRowModelRevision(rowModel: object): number | undefined {
  return rowModelRevisions.get(rowModel)
}

export function setRowModelRevision(
  rowModel: object,
  revision: number,
): number {
  rowModelRevisions.set(rowModel, revision)
  return revision
}

export function createRowModelRevision(rowModel: object): number {
  return setRowModelRevision(rowModel, ++nextRowModelRevision)
}

export function getTableColumnsVersion<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>): number {
  const t = table as unknown as TableColumnsVersionHost
  const options =
    t.optionsStore && t._reactivity
      ? t._reactivity.untrack(() => t.options)
      : t.options
  const columns = options?.columns
  const defaultColumn = options?.defaultColumn
  if (
    t._columnsVersion === undefined ||
    t._columnsVersionCols !== columns ||
    t._columnsVersionDefault !== defaultColumn
  ) {
    t._columnsVersionCols = columns
    t._columnsVersionDefault = defaultColumn
    t._columnsVersion = (t._columnsVersion ?? 0) + 1
  }
  return t._columnsVersion
}

export function isRowValuesCacheValid<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(row: Row<TFeatures, TData>, columnsVersion: number): boolean {
  const r = row as unknown as {
    _valuesCache?: Record<string, unknown>
    _valuesCacheVersion?: number
  }
  return (
    Boolean(r._valuesCache) &&
    (r._valuesCacheVersion === columnsVersion ||
      r._valuesCacheVersion === undefined)
  )
}

export function readRowPlainOrCachedValue<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  row: Row<TFeatures, TData>,
  colId: string,
  plainKey: string | undefined,
  columnsVersion: number,
): unknown {
  if (plainKey !== undefined && !hasOwn(row, 'getValue')) {
    if (
      isRowValuesCacheValid(row, columnsVersion) &&
      hasOwn(row._valuesCache, colId)
    ) {
      return row._valuesCache[colId]
    }
    const original = row.original as Record<string, unknown> | null | undefined
    return original?.[plainKey]
  }
  return row.getValue(colId)
}
