import { hasOwn, makeObjectMap, tableMemo } from '../utils'
import type { Row } from '../types/Row'
import type { Table_Internal } from '../types/Table'
import type { TableFeatures } from '../types/TableFeatures'
import type { RowData } from '../types/type-utils'
import type { RowModel } from './row-models/coreRowModelsFeature.types'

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
const rowModelRevisions = /* @__PURE__ */ new WeakMap<object, number>()

const groupedRowRawRows = /* @__PURE__ */ new WeakMap<
  object,
  ReadonlyArray<unknown>
>()

const groupedRowClonedResolvers = /* @__PURE__ */ new WeakMap<
  object,
  () => ReadonlyArray<unknown>
>()

const groupedGetValues = /* @__PURE__ */ new WeakSet<object>()
const stockRowGetValues = /* @__PURE__ */ new WeakSet<object>()
const plainAccessorKeys = /* @__PURE__ */ new WeakMap<object, string>()

export function markGroupedGetValue(fn: object): void {
  groupedGetValues.add(fn)
}

export function isGroupedGetValue(fn: unknown): boolean {
  return typeof fn === 'function' && groupedGetValues.has(fn)
}

export function markStockRowGetValue(fn: object): void {
  stockRowGetValues.add(fn)
}

export function markPlainAccessorFn(fn: object, key: string): void {
  plainAccessorKeys.set(fn, key)
}

export function setGroupedRowRawRows(
  row: object,
  rows: ReadonlyArray<unknown> | undefined,
): void {
  if (rows) groupedRowRawRows.set(row, rows)
  else groupedRowRawRows.delete(row)
}

export function getGroupedRowRawRows(
  row: object,
): ReadonlyArray<unknown> | undefined {
  return groupedRowRawRows.get(row)
}

export function setGroupedRowClonedResolver(
  row: object,
  resolver: () => ReadonlyArray<unknown>,
): void {
  groupedRowClonedResolvers.set(row, resolver)
}

export function getGroupedRowClonedResolver(
  row: object,
): (() => ReadonlyArray<unknown>) | undefined {
  return groupedRowClonedResolvers.get(row)
}

export function readRowGroupingValue<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  row: Row<TFeatures, TData> & {
    _groupingValuesCache?: Record<string, unknown>
    _groupingValuesCacheVersion?: number
  },
  columnId: string,
  columnsVersion: number,
  getGroupingValue?: (
    originalRow: TData,
    index: number,
    row: Row<TFeatures, TData>,
  ) => unknown,
): unknown {
  let cache = row._groupingValuesCache
  if (cache) {
    if (row._groupingValuesCacheVersion !== columnsVersion) {
      if (row._groupingValuesCacheVersion !== undefined) {
        cache = row._groupingValuesCache = makeObjectMap()
      }
      row._groupingValuesCacheVersion = columnsVersion
    }
    if (hasOwn(cache, columnId)) return cache[columnId]
  }
  const fn =
    getGroupingValue ??
    (
      row.table.getColumn(columnId)?.columnDef as
        | {
            getGroupingValue?: (
              originalRow: TData,
              index: number,
              row: Row<TFeatures, TData>,
            ) => unknown
          }
        | undefined
    )?.getGroupingValue
  if (!fn) return row.getValue(columnId)
  const value = fn(row.original, row.index, row)
  if (cache) cache[columnId] = value
  return value
}

export function defineLazyProp<T>(
  target: object,
  key: string,
  compute: () => T,
  onSet?: () => void,
): void {
  const setValue = (obj: object, value: T) => {
    Object.defineProperty(obj, key, {
      configurable: true,
      enumerable: true,
      writable: true,
      value,
    })
  }
  Object.defineProperty(target, key, {
    configurable: true,
    enumerable: true,
    get(this: object) {
      const value = compute()
      setValue(this, value)
      return value
    },
    set(this: object, value: T) {
      onSet?.()
      setValue(this, value)
    },
  })
}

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

export function createRevisionedRowModelMemo<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TDeps extends ReadonlyArray<unknown>,
>(
  table: Table_Internal<TFeatures, TData>,
  feature: keyof TFeatures & string,
  fnName: string,
  memoDeps: () => [...TDeps],
  getUpstream: (deps: NoInfer<TDeps>) => RowModel<TFeatures, TData>,
  getCausalKeys: (deps: NoInfer<TDeps>) => ReadonlyArray<unknown>,
  compute: () => RowModel<TFeatures, TData>,
  onAutoReset: () => void,
  hasOutputChanged?: (
    prev: RowModel<TFeatures, TData>,
    next: RowModel<TFeatures, TData>,
  ) => boolean,
): () => RowModel<TFeatures, TData> {
  let pendingAutoReset = false
  let outputRevision = 0
  let prevUpstreamKey: unknown
  let prevCausal: ReadonlyArray<unknown> | undefined
  let prevResult: RowModel<TFeatures, TData> | undefined

  return tableMemo<
    TFeatures,
    ReadonlyArray<unknown>,
    undefined,
    RowModel<TFeatures, TData>
  >({
    feature,
    table,
    fnName,
    memoDeps,
    fn: (...deps) => {
      const typedDeps = deps as unknown as TDeps
      const upstream = getUpstream(typedDeps)
      const upstreamKey = getRowModelRevision(upstream) ?? upstream
      const causal = getCausalKeys(typedDeps)

      let rowInputsChanged = false
      if (prevCausal) {
        if (upstreamKey !== prevUpstreamKey) {
          rowInputsChanged = true
        } else {
          for (let i = 0; i < causal.length; i++) {
            if (!Object.is(causal[i], prevCausal[i])) {
              rowInputsChanged = true
              break
            }
          }
        }
      }

      const rowModel = compute()

      if (
        !rowInputsChanged &&
        prevResult !== undefined &&
        hasOutputChanged?.(prevResult, rowModel)
      ) {
        rowInputsChanged = true
      }

      prevUpstreamKey = upstreamKey
      prevCausal = causal
      if (hasOutputChanged) prevResult = rowModel

      if (rowModel !== upstream) {
        if (!outputRevision || rowInputsChanged) {
          outputRevision = createRowModelRevision(rowModel)
        } else {
          setRowModelRevision(rowModel, outputRevision)
        }
      }
      if (rowInputsChanged) pendingAutoReset = true
      return rowModel
    },
    onAfterUpdate: () => {
      if (pendingAutoReset) {
        pendingAutoReset = false
        onAutoReset()
      }
    },
  })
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

export function hasOwnCacheKey(vc: Record<string, unknown>): boolean {
  for (const k in vc) if (hasOwn(vc, k)) return true
  return false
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

export function getPlainAccessorKey(column: {
  accessorFn?: unknown
  columnDef?: unknown
}): string | undefined {
  const fn = column.accessorFn
  if (typeof fn !== 'function') return undefined
  const key = plainAccessorKeys.get(fn)
  return key !== undefined &&
    (column.columnDef as { accessorKey?: unknown } | undefined)?.accessorKey ===
      key
    ? key
    : undefined
}

export function getRowProtoGetValue<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>): unknown {
  const fn = (table._rowPrototype as { getValue?: unknown } | undefined)
    ?.getValue
  return typeof fn === 'function' && stockRowGetValues.has(fn) ? fn : undefined
}

export function readRowPlainOrCachedValue<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  row: Row<TFeatures, TData>,
  colId: string,
  plainKey: string | undefined,
  columnsVersion: number,
  protoGetValue?: unknown,
): unknown {
  if (
    plainKey !== undefined &&
    protoGetValue !== undefined &&
    row.getValue === protoGetValue
  ) {
    const vc = row._valuesCache as Record<string, unknown> | undefined
    if (
      vc &&
      (row._valuesCacheVersion === columnsVersion ||
        row._valuesCacheVersion === undefined) &&
      colId in vc &&
      hasOwn(vc, colId)
    ) {
      return vc[colId]
    }
    const original = row.original as Record<string, unknown> | null | undefined
    return original?.[plainKey]
  }
  return row.getValue(colId)
}
