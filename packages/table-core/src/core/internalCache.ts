import {
  copyInstancePropertiesWithoutMemos,
  hasOwn,
  makeObjectMap,
  tableMemo,
} from '../utils'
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
  _cv?: number
  _cvc?: unknown
  _cvd?: unknown
  _ro?: () => TableColumnsVersionHost['options']
  _cm?: Record<string, unknown>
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
const stockFns = /* @__PURE__ */ new WeakSet<object>()
const stockFlatRowModels = /* @__PURE__ */ new WeakMap<object, number>()
const plainAccessorKeys = /* @__PURE__ */ new WeakMap<
  object,
  readonly [string, number]
>()

export function markGroupedGetValue(fn: object): void {
  groupedGetValues.add(fn)
}

export function isGroupedGetValue(fn: unknown): boolean {
  return typeof fn === 'function' && groupedGetValues.has(fn)
}

export function markStockFn(fn: object): void {
  stockFns.add(fn)
}

export function isStockFn(fn: unknown): boolean {
  return typeof fn === 'function' && stockFns.has(fn)
}

export function markStockFlatRowModel(
  rowModel: object,
  defaultIds?: boolean,
): void {
  stockFlatRowModels.set(rowModel, defaultIds ? 2 : 1)
}

export function isStockFlatRowModel(
  rowModel: object,
  defaultIds?: boolean,
): boolean {
  return (stockFlatRowModels.get(rowModel) || 0) > (defaultIds ? 1 : 0)
}

export function getEntityPrototype<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  propKey:
    | '_cellPrototype'
    | '_columnPrototype'
    | '_headerPrototype'
    | '_rowPrototype',
  hook:
    | 'assignCellPrototype'
    | 'assignColumnPrototype'
    | 'assignHeaderPrototype'
    | 'assignRowPrototype',
  init?: (proto: object) => void,
): object {
  let proto = table[propKey]
  if (!proto) {
    proto = table[propKey] = { table }
    init?.(proto)
    for (const feature of Object.values(table._features)) {
      feature[hook]?.(proto, table)
    }
  }
  return proto
}

export function markPlainAccessorFn(
  fn: object,
  key: string,
  version: number,
): void {
  plainAccessorKeys.set(fn, [key, version])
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
  let cache = hasOwn(row, '_groupingValuesCache')
    ? row._groupingValuesCache
    : undefined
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
  ;(row._groupingValuesCache ??= makeObjectMap())[columnId] = value
  row._groupingValuesCacheVersion = columnsVersion
  return value
}

let peekVC = false

function defineOwnProp<T>(obj: object, key: string, value: T): void {
  Object.defineProperty(obj, key, {
    configurable: true,
    enumerable: true,
    writable: true,
    value,
  })
}

export function defineLazyProp<T, TSelf extends object = object>(
  target: object,
  key: string,
  compute: (self: TSelf) => T,
  onSet?: (self: TSelf) => void,
  peekable?: boolean,
): void {
  Object.defineProperty(target, key, {
    configurable: true,
    enumerable: true,
    get(this: TSelf) {
      if (peekable && peekVC) return undefined as T
      const value = compute(this)
      defineOwnProp(this, key, value)
      return value
    },
    set(this: TSelf, value: T) {
      onSet?.(this)
      defineOwnProp(this, key, value)
    },
  })
}

export function getRowModelRevision(rowModel: object): number | undefined {
  return rowModelRevisions.get(rowModel)
}

function setRowModelRevision(
  rowModel: object,
  revision: number,
): number {
  rowModelRevisions.set(rowModel, revision)
  return revision
}

export function createRowModelRevision(rowModel: object): number {
  return setRowModelRevision(rowModel, ++nextRowModelRevision)
}

function hasRowTreeChanged<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  prevRows: ReadonlyArray<Row<TFeatures, TData>>,
  nextRows: ReadonlyArray<Row<TFeatures, TData>>,
): boolean {
  if (prevRows === nextRows) return false
  const len = prevRows.length
  if (len !== nextRows.length) return true
  for (let i = 0; i < len; i++) {
    const a = prevRows[i]!
    const b = nextRows[i]!
    if (
      a !== b &&
      (a.id !== b.id ||
        a.original !== b.original ||
        hasRowTreeChanged(getRawOrSubRows(a), getRawOrSubRows(b)))
    ) {
      return true
    }
  }
  return false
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

      let rowInputsChanged =
        !!prevCausal &&
        (upstreamKey !== prevUpstreamKey || !sameArray(causal, prevCausal))

      const rowModel = compute()

      if (
        !rowInputsChanged &&
        prevResult &&
        hasRowTreeChanged(prevResult.rows, rowModel.rows)
      ) {
        rowInputsChanged = true
      }

      prevUpstreamKey = upstreamKey
      prevCausal = causal
      prevResult = rowModel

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
      ? t._reactivity.untrack((t._ro ??= () => t.options))
      : t.options
  const columns = options?.columns
  const defaultColumn = options?.defaultColumn
  if (!t._cv || t._cvc !== columns || t._cvd !== defaultColumn) {
    t._cvc = columns
    t._cvd = defaultColumn
    t._cv = (t._cv ?? 0) + 1
    t._cm = undefined
  }
  return t._cv
}

export function hasOwnCacheKey(vc: Record<string, unknown>): boolean {
  for (const k in vc) if (hasOwn(vc, k)) return true
  return false
}

export function getOwnValuesCache(
  row: object,
): Record<string, unknown> | undefined {
  return hasOwn(row, '_valuesCache')
    ? (row as { _valuesCache?: Record<string, unknown> })._valuesCache
    : undefined
}

export function getValidValuesCache<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  row: Row<TFeatures, TData>,
  columnsVersion: number,
): Record<string, unknown> | undefined {
  const vc = getOwnValuesCache(row)
  if (!vc) return undefined
  const ver = (row as unknown as { _valuesCacheVersion?: number })
    ._valuesCacheVersion
  return ver === columnsVersion || ver === undefined ? vc : undefined
}

export function checkPlainRows<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  rows: ReadonlyArray<Row<TFeatures, TData>>,
  columnsVersion: number,
  protoGetValue: unknown,
  colIds: string | ReadonlyArray<string>,
  requireFlat?: boolean,
): -1 | 0 | 1 {
  const prev = peekVC
  peekVC = true
  const isSingle = typeof colIds === 'string'
  let plain = protoGetValue !== undefined && (isSingle || colIds.length > 0)
  let prevIndex = -Infinity
  try {
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]!
      if (requireFlat) {
        const idx = row.index
        if (!(idx > prevIndex) || row.subRows.length) return -1
        prevIndex = idx
      }
      if (plain) {
        const vc =
          row.getValue === protoGetValue
            ? (row as { _valuesCache?: Record<string, unknown> })._valuesCache
            : null
        if (vc === null) {
          if (!requireFlat) return 0
          plain = false
        } else if (
          vc &&
          ((row as { _valuesCacheVersion?: number })._valuesCacheVersion ??
            columnsVersion) === columnsVersion
        ) {
          if (isSingle) {
            if (hasOwn(vc, colIds)) {
              if (!requireFlat) return 0
              plain = false
            }
          } else {
            for (let j = 0; j < colIds.length; j++) {
              if (hasOwn(vc, colIds[j]!)) {
                if (!requireFlat) return 0
                plain = false
                break
              }
            }
          }
        }
      }
    }
    return plain ? 1 : 0
  } finally {
    peekVC = prev
  }
}

const ROW_CELL_CACHE_GEN_CAP = 4000

/**
 * Strictly internal per-row bounded cell cache entry. Short field names avoid
 * unmangled ASCII bloat in `constructTable` and feature bundles:
 * - `v`: columnsVersion, `m`: Map<Column, Cell>
 * - `ac`/`a`: getAllCells (cols, cells), `ba`/`b`: getAllCellsByColumnId
 * - `vc`/`vb`: getVisibleCells / getVisibleCellsByColumnId 4-slot tuples
 * - `cc`/`s`/`e`: getCenter/Start/EndVisibleCells 4-slot tuples
 */
type RowCellSlotTuple = [unknown, unknown, unknown, unknown]

export interface RowCellCacheEntry {
  v?: number
  m?: Map<object, unknown>
  a?: ReadonlyArray<unknown>
  ac?: unknown
  b?: Record<string, unknown>
  ba?: unknown
  vc?: RowCellSlotTuple
  vb?: RowCellSlotTuple
  cc?: RowCellSlotTuple
  s?: RowCellSlotTuple
  e?: RowCellSlotTuple
}

type TableRowCellCache = [
  Map<object, RowCellCacheEntry>,
  number,
  object | 0,
  number,
]

const tableRowCellCaches = /* @__PURE__ */ new WeakMap<
  object,
  TableRowCellCache
>()

export function getRowCellCacheEntry(
  table: object,
  row: object,
  colsVer?: number,
): RowCellCacheEntry {
  let cache = tableRowCellCaches.get(table)
  if (!cache) {
    tableRowCellCaches.set(
      table,
      (cache = [new Map(), ROW_CELL_CACHE_GEN_CAP, 0, 0]),
    )
  }
  const map = cache[0]
  let entry = map.get(row)
  if (entry) {
    map.delete(row)
  } else {
    if (row === cache[2]) {
      cache[1] += cache[1]
      cache[2] = cache[3] = 0
    }
    if (map.size >= cache[1]) {
      for (const [k] of map) {
        map.delete(k)
        if (cache[1] < 16000 && --cache[3] < 0) {
          cache[2] = k
          cache[3] = 16000
        }
        break
      }
    }
    entry = {}
  }
  if (colsVer && entry.v !== colsVer) {
    if (entry.v) entry = { v: colsVer }
    else entry.v = colsVer
  }
  map.set(row, entry)
  return entry
}

export function peekRowCellCacheEntry(
  table: object,
  row: object,
): RowCellCacheEntry | undefined {
  return tableRowCellCaches.get(table)?.[0].get(row)
}

export function getPlainAccessorKey(
  column: {
    id?: string
    table?: { getColumn?: (id: string) => unknown }
    accessorFn?: unknown
    columnDef?: unknown
  },
  columnsVersion?: number,
): string | undefined {
  const fn = column.accessorFn
  if (typeof fn !== 'function') return undefined
  const info = plainAccessorKeys.get(fn)
  if (
    !info ||
    (columnsVersion && info[1] !== columnsVersion) ||
    (column.columnDef as { accessorKey?: unknown } | undefined)?.accessorKey !==
      info[0]
  ) {
    return undefined
  }
  const table = column.table
  if (!columnsVersion && table && column.id !== undefined) {
    const getCol = table.getColumn
    if (!isStockFn(getCol) || getCol!.call(table, column.id) !== column) {
      return undefined
    }
  }
  return info[0]
}

export function sameArray(
  a: ReadonlyArray<unknown>,
  b: ReadonlyArray<unknown>,
): boolean {
  return a.length === b.length && a.every((v, i) => Object.is(v, b[i]))
}

export function getColAccessorKey(
  column:
    | {
        id?: string
        table?: { getColumn?: (id: string) => unknown }
        accessorFn?: unknown
        columnDef?: unknown
      }
    | undefined,
): unknown {
  return column && (getPlainAccessorKey(column) ?? column.accessorFn)
}

export function getRowProtoGetValue<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>): unknown {
  const fn = (table._rowPrototype as { getValue?: unknown } | undefined)
    ?.getValue
  return isStockFn(fn) ? fn : undefined
}

let lastPlainRead = false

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
  lastPlainRead = false
  const isStockGetValue =
    protoGetValue !== undefined && row.getValue === protoGetValue
  if (plainKey !== undefined && isStockGetValue) {
    const vc = getValidValuesCache(row, columnsVersion)
    if (vc && hasOwn(vc, colId)) {
      return vc[colId]
    }
    const v = (row.original as Record<string, unknown> | null | undefined)?.[
      plainKey
    ]
    lastPlainRead = true
    return v
  }
  const value = row.getValue(colId)
  lastPlainRead =
    isStockGetValue &&
    plainKey === undefined &&
    row.getValue === protoGetValue
  return value
}

export interface FlatRowFilterState {
  g: number
  o?: boolean
  r?: ReadonlyArray<object>
  k?: ReadonlyArray<string>
  b?: Uint32Array
}

const tableFlatRowFilters = /* @__PURE__ */ new WeakMap<
  object,
  FlatRowFilterState
>()
const rowFilterMapCache = /* @__PURE__ */ new WeakMap<
  object,
  readonly [number, Record<string, boolean>]
>()
const clonedRowFilterSource = /* @__PURE__ */ new WeakMap<object, object>()

export function copyLazyRowFilters(target: object, source: object): void {
  if (!hasOwn(source, 'columnFilters')) {
    clonedRowFilterSource.set(
      target,
      clonedRowFilterSource.get(source) ?? source,
    )
  }
}

export function getTableFlatRowFilters(
  table: object,
): FlatRowFilterState | undefined {
  return tableFlatRowFilters.get(table)
}

export function setTableFlatRowFilters(
  table: object,
  r?: ReadonlyArray<object>,
  k?: ReadonlyArray<string>,
  b?: Uint32Array,
  o?: boolean,
): void {
  const prev = tableFlatRowFilters.get(table)
  const g = (prev?.g ?? 0) + 1
  tableFlatRowFilters.set(table, { g, o: o || prev?.o, r, k, b })
}

export function defineLazyRowColumnFilters<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(proto: object, table: Table_Internal<TFeatures, TData>): void {
  if (hasOwn(proto, 'columnFilters')) return
  Object.defineProperty(proto, 'columnFilters', {
    configurable: true,
    enumerable: true,
    get(this: Row<TFeatures, TData>) {
      const rf = tableFlatRowFilters.get(table)
      const g = rf?.g ?? 0
      const cached = rowFilterMapCache.get(this)
      if (cached && cached[0] === g) return cached[1]
      const map = makeObjectMap<boolean>()
      const src = (clonedRowFilterSource.get(this) ?? this) as Row<
        TFeatures,
        TData
      >
      if (rf?.r && rf.r[src.index] === src) {
        const bits = rf.b![src.index]!
        const keys = rf.k!
        for (let j = 0; j < keys.length; j++) {
          map[keys[j]!] = Boolean((bits >>> j) & 1)
        }
      }
      rowFilterMapCache.set(this, [g, map])
      return map
    },
    set(this: Row<TFeatures, TData>, value: Record<string, boolean>) {
      const prev = tableFlatRowFilters.get(table)
      if (prev) prev.o = true
      else tableFlatRowFilters.set(table, { g: 0, o: true })
      defineOwnProp(this, 'columnFilters', value)
    },
  })
  defineLazyProp(proto, 'columnFiltersMeta', makeObjectMap)
}

const firstColumnValueCache = /* @__PURE__ */ new WeakMap<
  object,
  readonly [ReadonlyArray<unknown>, number]
>()

export function getFirstColumnValue<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  column: {
    id: string
    accessorFn?: unknown
    columnDef?: unknown
    table?: { getColumn?: (id: string) => unknown }
  },
): unknown {
  const coreRowModel = table.getCoreRowModel()
  const rows = getModelFlatRows(coreRowModel)
  const len = rows.length
  if (!len) return undefined
  const columnsVersion = getTableColumnsVersion(table)
  const colId = column.id
  const stockCol =
    column.table === table &&
    isStockFn(table.getColumn) &&
    table.getColumn(colId) === column
  const plainKey = stockCol
    ? getPlainAccessorKey(column, columnsVersion)
    : undefined
  const protoGetValue = getRowProtoGetValue(table)
  const read = (i: number) =>
    readRowPlainOrCachedValue(
      rows[i]!,
      colId,
      plainKey,
      columnsVersion,
      protoGetValue,
    )

  // Always read row 0 live (O(1)) so non-null leading columns never serve stale values
  const v0 = read(0)
  const row0Plain = lastPlainRead
  const cacheKey =
    v0 == null && len >= 64 && stockCol && protoGetValue !== undefined
      ? [
          coreRowModel,
          rows,
          len,
          columnsVersion,
          colId,
          column.accessorFn,
          plainKey,
          protoGetValue,
        ]
      : undefined
  if (cacheKey) {
    const cached = firstColumnValueCache.get(column)
    if (cached && sameArray(cached[0], cacheKey)) {
      if (cached[1] === len) return undefined
      const vHit = read(cached[1])
      if (vHit != null) return vHit
    }
  }
  firstColumnValueCache.delete(column)
  if (v0 != null) return v0

  let plain = !!cacheKey && row0Plain
  let i = 1
  let value: unknown
  for (; i < len && (value = read(i)) == null; i++) {
    if (!lastPlainRead) plain = false
  }
  if (plain && (i === len || lastPlainRead) && i >= 64) {
    firstColumnValueCache.set(column, [cacheKey!, i])
  }
  return i < len ? value : undefined
}

export function getCachedRowCells<
  TFeatures extends TableFeatures,
  TData extends RowData,
  T,
>(
  row: Row<TFeatures, TData>,
  key: 'vc' | 'vb' | 'cc' | 's' | 'e',
  d1: unknown,
  d2: unknown,
  d3: unknown,
  compute: () => T,
): T {
  const entry = getRowCellCacheEntry(row.table, row) as unknown as Record<
    string,
    [unknown, unknown, unknown, unknown] | undefined
  >
  const slot = (entry[key] ??= [undefined, undefined, undefined, undefined])
  if (slot[0] && slot[1] === d1 && slot[2] === d2 && slot[3] === d3) {
    return slot[0] as T
  }
  const res = compute()
  slot[1] = d1
  slot[2] = d2
  slot[3] = d3
  return (slot[0] = res)
}

export function cloneRowObject<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  row: Row<TFeatures, TData>,
  proto: object = Object.getPrototypeOf(row) as object,
): Row<TFeatures, TData> {
  const cloned = Object.create(proto) as Row<TFeatures, TData>
  copyInstancePropertiesWithoutMemos(cloned, row)
  return cloned
}

export function indexRowsById<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  rows: ReadonlyArray<Row<TFeatures, TData>>,
): Record<string, Row<TFeatures, TData>> {
  const map = makeObjectMap<Row<TFeatures, TData>>()
  for (const r of rows) map[r.id] = r
  return map
}

export function getRawOrSubRows<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(row: Row<TFeatures, TData>): ReadonlyArray<Row<TFeatures, TData>> {
  return (
    (getGroupedRowRawRows(row) as
      | ReadonlyArray<Row<TFeatures, TData>>
      | undefined) ?? row.subRows
  )
}

export function getModelFlatRows<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(rowModel: RowModel<TFeatures, TData>): ReadonlyArray<Row<TFeatures, TData>> {
  return isStockFlatRowModel(rowModel) ? rowModel.rows : rowModel.flatRows
}

const pinnedPositionMapCache = /* @__PURE__ */ new WeakMap<
  object,
  readonly [string, Record<string, string>]
>()

export function getPinnedPositionMap<
  TFirst extends string,
  TSecond extends string,
>(
  state: Partial<Record<TFirst | TSecond, ReadonlyArray<string>>> | undefined,
  first: TFirst,
  second: TSecond,
): Record<string, TFirst | TSecond> | undefined {
  if (!state) return undefined
  const a = state[first]
  const b = state[second]
  if (!a?.length && !b?.length) return undefined
  const cached = pinnedPositionMapCache.get(state)
  if (cached && cached[0] === first) {
    return cached[1] as Record<string, TFirst | TSecond>
  }
  const map = makeObjectMap<string>()
  if (b) for (const id of b) map[id] = second
  if (a) for (const id of a) map[id] = first
  pinnedPositionMapCache.set(state, [first, map])
  return map as Record<string, TFirst | TSecond>
}

export function copyObjectMap<T>(
  src?: Record<string, T>,
): Record<string, T> {
  return src ? Object.assign(makeObjectMap<T>(), src) : makeObjectMap<T>()
}

export function createLazyRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  rows: Array<Row<TFeatures, TData>>,
  getFlatRows:
    | Array<Row<TFeatures, TData>>
    | ((model: RowModel<TFeatures, TData>) => Array<Row<TFeatures, TData>>),
  getRowsById?: (
    model: RowModel<TFeatures, TData>,
  ) => Record<string, Row<TFeatures, TData>>,
): RowModel<TFeatures, TData> {
  const out = { rows } as RowModel<TFeatures, TData>
  if (Array.isArray(getFlatRows)) out.flatRows = getFlatRows
  else defineLazyProp(out, 'flatRows', getFlatRows)
  defineLazyProp(
    out,
    'rowsById',
    getRowsById ?? ((m) => indexRowsById(m.flatRows)),
  )
  return out
}

export function bindTableAPIs<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  fns: Record<
    string,
    (
      table: Table_Internal<TFeatures, TData>,
      a: never,
      b: never,
      c: never,
    ) => unknown
  >,
): void {
  const t = table as unknown as Record<string, unknown>
  for (const [k, f] of Object.entries(fns)) t[k] = f.bind(null, table)
}

export function bindProtoAPIs(
  prototype: Record<string, unknown>,
  fns: Record<string, (self: never, a: never, b: never, c: never) => unknown>,
): void {
  for (const [k, f] of Object.entries(fns)) {
    prototype[k] = function (this: unknown, ...args: Array<unknown>) {
      return (f as (self: unknown, ...a: Array<unknown>) => unknown)(
        this,
        ...args,
      )
    }
  }
}
