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
