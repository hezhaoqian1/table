import { hasOwn, makeObjectMap } from '../../utils'
import {
  getGroupedRowClonedResolver,
  getGroupedRowRawRows,
  getPlainAccessorKey,
  getRowProtoGetValue,
  getTableColumnsVersion,
  hasOwnCacheKey,
  isGroupedGetValue,
  isStockFlatRowModel,
  readRowPlainOrCachedValue,
  setPeekValuesCache,
} from '../../core/internalCache'
import { AGG_FN_KIND, toMeanNumber } from './aggregationFnKind'
import type { BuiltInAggFnMeta } from './aggregationFnKind'
import type { Cell } from '../../types/Cell'
import type { Column, Column_Internal } from '../../types/Column'
import type { Row } from '../../types/Row'
import type { TableFeatures } from '../../types/TableFeatures'
import type { CellData, RowData } from '../../types/type-utils'
import type {
  AggregationContext,
  AggregationFnDef,
  AggregationFnDescriptor,
  AggregationMergeContext,
  AggregationValueOptions,
  ColumnAggregationValue,
  ResolvedAggregationFn,
} from './rowAggregationFeature.types'

interface AggregationCacheEntry {
  o: unknown
  d: unknown
  m: number
  r: unknown
  v: unknown
}

interface ResolvedAggregationFnsCacheEntry<
  TFeatures extends TableFeatures,
  TData extends RowData,
> {
  c: unknown
  o: unknown
  r: unknown
  v: ReadonlyArray<ResolvedAggregationFn<TFeatures, TData>>
}

function isAggregationFnDescriptor(
  value: unknown,
): value is AggregationFnDescriptor<any, any> {
  return (
    !!value &&
    typeof value === 'object' &&
    'id' in value &&
    'aggregationFn' in value
  )
}

function resolveMaxAggregationDepth(maxDepth: number | undefined) {
  return maxDepth && maxDepth > 0 ? Math.floor(maxDepth) : 0
}

function collectAggregationRow<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  row: Row<TFeatures, TData>,
  depth: number,
  maxDepth: number,
  result: Array<Row<TFeatures, TData>>,
  seen?: Set<string>,
): void {
  if (row.subRows.length && depth < maxDepth) {
    for (let i = 0; i < row.subRows.length; i++) {
      collectAggregationRow(row.subRows[i]!, depth + 1, maxDepth, result, seen)
    }
    return
  }

  if (!seen || !seen.has(row.id)) {
    seen?.add(row.id)
    result.push(row)
  }
}

function collectAll<TFeatures extends TableFeatures, TData extends RowData>(
  rows: ReadonlyArray<Row<TFeatures, TData>>,
  maxDepth: number,
  seen?: Set<string>,
): Array<Row<TFeatures, TData>> {
  const result: Array<Row<TFeatures, TData>> = []
  for (let i = 0; i < rows.length; i++) {
    collectAggregationRow(rows[i]!, 0, maxDepth, result, seen)
  }
  return result
}

/**
 * Selects unique rows at a maximum relative depth in encounter order.
 * Branches that end before the requested depth contribute their deepest row.
 */
export function normalizeAggregationRows<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  rows: ReadonlyArray<Row<TFeatures, TData>>,
  maxDepth = 0,
): Array<Row<TFeatures, TData>> {
  return collectAll(rows, resolveMaxAggregationDepth(maxDepth), new Set())
}

/**
 * Frontier selection for rows that are distinct nodes of a single row tree —
 * the row models the table builds itself. Skips `normalizeAggregationRows`'
 * duplicate-id guard (disjoint subtrees cannot revisit a row) and returns
 * `rows` unchanged when no row descends, so the default `maxDepth: 0` case
 * costs nothing per aggregation.
 */
export function normalizeUniqueAggregationRows<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  rows: ReadonlyArray<Row<TFeatures, TData>>,
  maxDepth = 0,
): ReadonlyArray<Row<TFeatures, TData>> {
  const normalizedMaxDepth = resolveMaxAggregationDepth(maxDepth)
  return !normalizedMaxDepth || !rows.some((r) => r.subRows.length)
    ? rows
    : collectAll(rows, normalizedMaxDepth)
}

/** Resolves the `sum` or `extent` definition inferred from the first core row. */
export function column_getAutoAggregationFn<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(column: Column_Internal<TFeatures, TData, TValue>) {
  const core = column.table.getCoreRowModel()
  const value = (isStockFlatRowModel(core) ? core.rows : core.flatRows)[0]
    ?.getValue(column.id)

  const name =
    typeof value === 'number'
      ? 'sum'
      : value instanceof Date && !Number.isNaN(value.getTime())
        ? 'extent'
        : undefined
  if (!name) return undefined

  const aggregationFn = column.table._rowModelFns.aggregationFns?.[name]

  if (process.env.NODE_ENV === 'development' && !aggregationFn) {
    console.warn(
      `aggregationFn '${name}' (auto) for column '${column.id}' is not registered`,
    )
  }

  return aggregationFn
}

function resolveAggregationFn<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  column: Column_Internal<TFeatures, TData, any>,
  ref: unknown,
): AggregationFnDef<TFeatures, TData, any, any> | undefined {
  if (ref && typeof ref === 'object' && 'aggregate' in ref) return ref as any
  if (ref === 'auto') return column_getAutoAggregationFn(column)

  const aggregationFn =
    column.table._rowModelFns.aggregationFns?.[ref as string]
  if (process.env.NODE_ENV === 'development' && !aggregationFn) {
    console.warn(
      `aggregationFn '${String(ref)}' for column '${column.id}' is not registered`,
    )
  }
  return aggregationFn
}

/** Resolves and validates a column's scalar or multiple aggregation option. */
export function column_getAggregationFns<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(
  column: Column_Internal<TFeatures, TData, TValue>,
): ReadonlyArray<ResolvedAggregationFn<TFeatures, TData>> {
  const option = column.columnDef.aggregationFn
  const registry = column.table._rowModelFns.aggregationFns
  const coreRowModel = column.table.getCoreRowModel()
  const previous = (column as any)._agf as
    | ResolvedAggregationFnsCacheEntry<TFeatures, TData>
    | undefined

  if (
    previous &&
    previous.o === option &&
    previous.r === registry &&
    previous.c === coreRowModel
  ) {
    return previous.v
  }

  const finish = (
    value: ReadonlyArray<ResolvedAggregationFn<TFeatures, TData>>,
  ) => {
    ;(column as any)._agf = {
      c: coreRowModel,
      o: option,
      r: registry,
      v: value,
    } satisfies ResolvedAggregationFnsCacheEntry<TFeatures, TData>
    return value
  }

  if (option == null) return finish([])

  if (!Array.isArray(option)) {
    return finish([
      {
        aggregationFn: resolveAggregationFn(column, option as any),
        id: typeof option === 'string' ? option : undefined,
      },
    ])
  }

  const getItemId = (item: unknown) =>
    typeof item === 'string'
      ? item
      : isAggregationFnDescriptor(item)
        ? item.id
        : undefined
  const ids = makeObjectMap<number>()
  for (let i = 0; i < option.length; i++) {
    const id = getItemId(option[i])
    if (id !== undefined) ids[id] = (ids[id] ?? 0) + 1
  }

  const resolved: Array<ResolvedAggregationFn<TFeatures, TData>> = []

  for (let i = 0; i < option.length; i++) {
    const item = option[i]
    const id = getItemId(item)
    const invalid = id === undefined || ids[id]! > 1

    if (process.env.NODE_ENV === 'development' && invalid) {
      console.warn(
        id === undefined
          ? `aggregationFn at index ${i} for column '${column.id}' needs a stable id`
          : `aggregationFn id '${id}' for column '${column.id}' is duplicated`,
      )
    }

    resolved.push({
      aggregationFn: invalid
        ? undefined
        : resolveAggregationFn(
            column,
            isAggregationFnDescriptor(item) ? item.aggregationFn : item,
          ),
      id,
    })
  }

  return finish(resolved)
}

const aggPartialCache = /* @__PURE__ */ new WeakMap<
  object,
  Map<string, unknown>
>()
const EVAL_BAIL = /* @__PURE__ */ Symbol()

function getTrustedBuiltInMeta<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  definition: AggregationFnDef<TFeatures, TData> | undefined,
): BuiltInAggFnMeta | undefined {
  if (!definition) return undefined
  const meta = (
    definition as AggregationFnDef<TFeatures, TData> & {
      [AGG_FN_KIND]?: BuiltInAggFnMeta
    }
  )[AGG_FN_KIND]
  return meta &&
    definition.aggregate === meta.aggregate &&
    definition.merge === meta.merge
    ? meta
    : undefined
}

type FastAggregateFn<
  TFeatures extends TableFeatures,
  TData extends RowData,
> = (
  context: AggregationContext<TFeatures, TData, unknown>,
  key?: string,
) => unknown

function checkPlainRows<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  rows: ReadonlyArray<Row<TFeatures, TData>>,
  columnsVersion: number,
  protoGetValue: unknown,
): boolean {
  const prev = setPeekValuesCache(true)
  try {
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]!
      if (row.getValue !== protoGetValue) return false
      const vc = (row as { _valuesCache?: Record<string, unknown> })
        ._valuesCache
      if (vc) {
        const ver = (row as { _valuesCacheVersion?: number })
          ._valuesCacheVersion
        if (
          (ver === columnsVersion || ver === undefined) &&
          hasOwnCacheKey(vc)
        ) {
          return false
        }
      }
    }
    return true
  } finally {
    setPeekValuesCache(prev)
  }
}

function accumPartial<TFeatures extends TableFeatures, TData extends RowData>(
  isMean: boolean,
  rows: ReadonlyArray<Row<TFeatures, TData>>,
  read: ((row: Row<TFeatures, TData>) => unknown) | undefined,
  key?: string,
): [number, number] | Set<unknown> {
  if (isMean) {
    let sum = 0
    let count = 0
    for (let i = 0; i < rows.length; i++) {
      const v = read
        ? read(rows[i]!)
        : (rows[i]!.original as Record<string, unknown> | null | undefined)?.[
            key!
          ]
      const n = typeof v === 'number' ? v : toMeanNumber(v)
      if (!Number.isNaN(n)) {
        sum += n
        count++
      }
    }
    return [sum, count]
  }
  const set = new Set<unknown>()
  for (let i = 0; i < rows.length; i++) {
    set.add(
      read
        ? read(rows[i]!)
        : (rows[i]!.original as Record<string, unknown> | null | undefined)?.[
            key!
          ],
    )
  }
  return set
}

function getRowPartial(row: object, key: string): unknown {
  return aggPartialCache.get(row)?.get(key)
}

function setRowPartial(row: object, key: string, value: unknown): void {
  let map = aggPartialCache.get(row)
  if (!map) aggPartialCache.set(row, (map = new Map()))
  map.set(key, value)
}

function mergePartials(
  isMean: boolean,
  parts: ReadonlyArray<unknown>,
): [number, number] | Set<unknown> {
  if (isMean) {
    let sum = 0
    let count = 0
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i] as [number, number]
      sum += p[0]
      count += p[1]
    }
    return [sum, count]
  }
  if (parts.length <= 1) {
    return (parts[0] as Set<unknown> | undefined) ?? new Set<unknown>()
  }
  const acc = new Set<unknown>(parts[0] as Set<unknown>)
  for (let i = 1; i < parts.length; i++) {
    for (const v of parts[i] as Set<unknown>) acc.add(v)
  }
  return acc
}

function finishPartial(
  kind: 1 | 2 | 4,
  state: unknown,
): Array<unknown> | number | undefined {
  if (kind === 1) {
    const [sum, count] = state as [number, number]
    return count ? sum / count : undefined
  }
  const set = state as Set<unknown>
  return kind === 2 ? set.size : Array.from(set)
}

function runHierarchicalPartial<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  kind: 1 | 2 | 4,
  columnId: string,
  key: string,
  canMerge: boolean,
  subRows: ReadonlyArray<Row<TFeatures, TData>> | undefined,
  getRows: () => ReadonlyArray<Row<TFeatures, TData>>,
  groupingRow: Row<TFeatures, TData> | undefined,
  getValue: (row: Row<TFeatures, TData>) => unknown,
  directKey?: string,
): Array<unknown> | number | undefined {
  if (groupingRow) {
    const cached = getRowPartial(groupingRow, key)
    if (cached !== undefined) return finishPartial(kind, cached)
  }
  const isMean = kind === 1
  let acc: [number, number] | Set<unknown> | undefined
  if (canMerge && subRows) {
    const parts: Array<unknown> = []
    for (let i = 0; i < subRows.length; i++) {
      const child = subRows[i]!
      let part = getRowPartial(child, key)
      if (part === undefined) {
        child.getValue(columnId)
        part = getRowPartial(child, key)
      }
      if (part === undefined) break
      parts.push(part)
    }
    if (parts.length === subRows.length) acc = mergePartials(isMean, parts)
  }

  acc ??= accumPartial(
    isMean,
    getRows(),
    directKey !== undefined ? undefined : getValue,
    directKey,
  )
  if (groupingRow) setRowPartial(groupingRow, key, acc)
  return finishPartial(kind, acc)
}

function getSubRowResult(
  subRowValue: unknown,
  isMultiple: boolean,
  id: string | undefined,
) {
  if (!isMultiple) return subRowValue
  if (!id || !subRowValue || typeof subRowValue !== 'object') return undefined
  return hasOwn(subRowValue, id)
    ? (subRowValue as Record<string, unknown>)[id]
    : undefined
}

function canMergeGroupChildren<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  rows: ReadonlyArray<Row<TFeatures, TData>> | undefined,
  columnId: string,
): boolean {
  return Boolean(
    rows?.length &&
      rows.every((r) => {
        const g = (r as { groupingColumnId?: string }).groupingColumnId
        return g && g !== columnId
      }),
  )
}

/** Executes every configured aggregation over a depth-selected row frontier. */
export function aggregateColumnValue<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(args: {
  maxDepth?: number
  subRows?: ReadonlyArray<Row<TFeatures, TData>>
  column: Column<TFeatures, TData, unknown>
  groupingRow?: Row<TFeatures, TData>
  rows: ReadonlyArray<Row<TFeatures, TData>>
  /**
   * Marks `rows` as distinct nodes of a single row tree (rows the table's own
   * row models produced), enabling frontier selection without the
   * duplicate-id guard. Caller-supplied row arrays must omit this.
   */
  uniqueRows?: boolean
}): unknown {
  const { subRows, column, groupingRow, rows, uniqueRows } = args
  const internalColumn = column as Column_Internal<TFeatures, TData, unknown>
  const maxDepth = resolveMaxAggregationDepth(
    args.maxDepth ?? internalColumn.columnDef.maxAggregationDepth,
  )
  const entries = column_getAggregationFns(internalColumn)
  const isMultiple = Array.isArray(internalColumn.columnDef.aggregationFn)
  const columnId = column.id
  const plainKey = getPlainAccessorKey(internalColumn)
  const columnsVersion = getTableColumnsVersion(internalColumn.table)
  const protoGetValue = getRowProtoGetValue(internalColumn.table)

  let canMerge = canMergeGroupChildren(subRows, columnId)

  const selectRows = (src: ReadonlyArray<Row<TFeatures, TData>>) =>
    uniqueRows
      ? normalizeUniqueAggregationRows(src, maxDepth)
      : normalizeAggregationRows(src, maxDepth)
  let aggregationRows: ReadonlyArray<Row<TFeatures, TData>> | undefined
  const getAggregationRows = () => (aggregationRows ??= selectRows(rows))

  const fallbackRead = (row: Row<TFeatures, TData>) =>
    readRowPlainOrCachedValue(
      row,
      columnId,
      plainKey,
      columnsVersion,
      protoGetValue,
    )

  const singleDef =
    !isMultiple && entries.length === 1 ? entries[0]?.aggregationFn : undefined
  const singleMeta = getTrustedBuiltInMeta(singleDef)
  const singlePartialKind: 0 | 1 | 2 | 4 =
    singleMeta && singleMeta.kind && singleMeta.kind !== 3
      ? singleMeta.kind
      : 0
  const cacheRow = uniqueRows ? groupingRow : undefined
  const keyBase = `:${columnsVersion}:${maxDepth}:${columnId}`
  const singlePartialKey = singlePartialKind
    ? (singlePartialKind === 1 ? 'm' : 'u') + keyBase
    : ''

  if (singlePartialKind && cacheRow) {
    const cachedPart = getRowPartial(cacheRow, singlePartialKey)
    if (cachedPart !== undefined) {
      return finishPartial(singlePartialKind, cachedPart)
    }
  }

  // Compact single-column subtree evaluator for trusted mergeable built-ins:
  // avoids re-entering aggregateColumnValue / re-allocating closures per group.
  if (
    singleDef &&
    singleMeta &&
    canMerge &&
    subRows &&
    cacheRow &&
    !maxDepth &&
    (singlePartialKind || singleDef.merge)
  ) {
    const isMean = singlePartialKind === 1
    const mergeFn = singleDef.merge
    const ctx: AggregationMergeContext<TFeatures, TData, unknown, unknown> = {
      column,
      columnId,
      getValue: fallbackRead,
      maxDepth: 0,
      rows,
      subRowResults: [],
      subRows,
      table: column.table as any,
    }

    const delegateNode = (node: Row<TFeatures, TData>): unknown => {
      const val = node.getValue(columnId)
      if (!singlePartialKind) return val
      return getRowPartial(node, singlePartialKey) ?? EVAL_BAIL
    }

    const cacheNode = (node: Row<TFeatures, TData>, res: unknown): unknown => {
      if (singlePartialKind) setRowPartial(node, singlePartialKey, res)
      if (singlePartialKind !== 4) {
        const aggHost = node as unknown as {
          _aggregationValuesCache?: Record<string, unknown>
          _agcv?: number
        }
        aggHost._agcv = columnsVersion
        ;(aggHost._aggregationValuesCache ??= makeObjectMap())[columnId] =
          singlePartialKind ? finishPartial(singlePartialKind, res) : res
      }
      return res
    }

    const evalMerged = (
      children: ReadonlyArray<Row<TFeatures, TData>>,
    ): unknown => {
      const len = children.length
      const results = new Array<unknown>(len)
      for (let i = 0; i < len; i++) {
        const r = evalNode(children[i]!)
        if (r === EVAL_BAIL) return EVAL_BAIL
        results[i] = r
      }
      if (singlePartialKind) return mergePartials(isMean, results)
      ctx.subRowResults = results
      ctx.subRows = children
      return mergeFn!(ctx)
    }

    const evalNode = (node: Row<TFeatures, TData>): unknown => {
      if (!isGroupedGetValue(node.getValue)) return delegateNode(node)

      const aggHost = node as unknown as {
        _aggregationValuesCache?: Record<string, unknown>
        _agcv?: number
      }
      if (
        aggHost._agcv !== undefined &&
        aggHost._agcv !== columnsVersion
      ) {
        aggHost._aggregationValuesCache = undefined
      }
      const aggCache = aggHost._aggregationValuesCache
      if (singlePartialKind) {
        const cachedPart = getRowPartial(node, singlePartialKey)
        if (cachedPart !== undefined) return cachedPart
        if (aggCache && hasOwn(aggCache, columnId)) return EVAL_BAIL
      } else if (aggCache && hasOwn(aggCache, columnId)) {
        return aggCache[columnId]
      }

      const raw = getGroupedRowRawRows(node)
      let leafRows: ReadonlyArray<Row<TFeatures, TData>>
      if (raw) {
        leafRows = raw as ReadonlyArray<Row<TFeatures, TData>>
      } else {
        const children = node.subRows
        if (
          children.length &&
          children.every(
            (c) => !(c as { groupingColumnId?: string }).groupingColumnId,
          )
        ) {
          leafRows = children
        } else if (canMergeGroupChildren(children, columnId)) {
          const res = evalMerged(children)
          return res === EVAL_BAIL ? EVAL_BAIL : cacheNode(node, res)
        } else {
          return delegateNode(node)
        }
      }

      const usePlain =
        singleMeta.kind !== 3 &&
        plainKey !== undefined &&
        protoGetValue !== undefined &&
        checkPlainRows(leafRows, columnsVersion, protoGetValue)
      let res: unknown
      if (singlePartialKind) {
        res = accumPartial(
          isMean,
          leafRows,
          usePlain ? undefined : fallbackRead,
          usePlain ? plainKey : undefined,
        )
      } else {
        ctx.rows = leafRows
        res = usePlain
          ? (singleDef.aggregate as FastAggregateFn<TFeatures, TData>)(
              ctx,
              plainKey,
            )
          : singleDef.aggregate(ctx)
      }
      return cacheNode(node, res)
    }

    const topRes = evalMerged(subRows)
    if (topRes !== EVAL_BAIL) {
      if (singlePartialKind) {
        setRowPartial(cacheRow, singlePartialKey, topRes)
        return finishPartial(singlePartialKind, topRes)
      }
      return topRes
    }
    canMerge = false
  }

  const deferredDeepest =
    !subRows && groupingRow ? getGroupedRowRawRows(groupingRow) : undefined
  let materializedSubRows: ReadonlyArray<Row<TFeatures, TData>> | undefined
  let materializedRows: ReadonlyArray<Row<TFeatures, TData>> | undefined
  let resolvedClonedRows: ReadonlyArray<Row<TFeatures, TData>> | undefined

  const willScanLeaves =
    !canMerge || (!singleDef?.merge && !singlePartialKind)
  const useDirectOrig =
    plainKey !== undefined &&
    protoGetValue !== undefined &&
    singleMeta !== undefined &&
    singleMeta.kind !== 3 &&
    willScanLeaves &&
    checkPlainRows(getAggregationRows(), columnsVersion, protoGetValue)

  const execute = (entry: ResolvedAggregationFn<TFeatures, TData>) => {
    const definition = entry.aggregationFn
    if (!definition) return undefined

    const aggMeta = getTrustedBuiltInMeta(definition)

    if (aggMeta && aggMeta.kind && aggMeta.kind !== 3) {
      return runHierarchicalPartial(
        aggMeta.kind,
        columnId,
        singlePartialKey || (aggMeta.kind === 1 ? 'm' : 'u') + keyBase,
        canMerge,
        subRows,
        getAggregationRows,
        cacheRow,
        fallbackRead,
        useDirectOrig ? plainKey : undefined,
      )
    }

    const willMerge = Boolean(canMerge && subRows && definition.merge)
    let ctxSubRows = subRows
    let ctxRows: ReadonlyArray<Row<TFeatures, TData>>
    if (!aggMeta && groupingRow) {
      if (deferredDeepest) {
        ctxSubRows = materializedSubRows ??= groupingRow.subRows
        ctxRows = materializedRows ??= selectRows(ctxSubRows)
      } else {
        const resolveCloned = getGroupedRowClonedResolver(groupingRow)
        ctxRows = resolveCloned
          ? (resolvedClonedRows ??= selectRows(
              resolveCloned() as ReadonlyArray<Row<TFeatures, TData>>,
            ))
          : getAggregationRows()
      }
    } else {
      ctxRows = aggMeta && willMerge ? rows : getAggregationRows()
    }

    const context: AggregationContext<TFeatures, TData, unknown> = {
      column,
      columnId,
      getValue: fallbackRead,
      maxDepth,
      rows: ctxRows,
      table: column.table as any,
    }
    if (ctxSubRows) context.subRows = ctxSubRows
    if (groupingRow) context.groupingRow = groupingRow

    if (willMerge && ctxSubRows && definition.merge) {
      const subLen = ctxSubRows.length
      const subRowResults = new Array<unknown>(subLen)
      for (let i = 0; i < subLen; i++) {
        subRowResults[i] = getSubRowResult(
          ctxSubRows[i]!.getValue(columnId),
          isMultiple,
          entry.id,
        )
      }
      ;(
        context as AggregationMergeContext<TFeatures, TData, unknown, unknown>
      ).subRowResults = subRowResults
      return definition.merge(
        context as AggregationMergeContext<TFeatures, TData, unknown, unknown>,
      )
    }

    return useDirectOrig
      ? (definition.aggregate as FastAggregateFn<TFeatures, TData>)(
          context,
          plainKey,
        )
      : definition.aggregate(context)
  }

  if (!isMultiple) {
    return entries[0] ? execute(entries[0]) : undefined
  }

  const result = makeObjectMap<unknown>()
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!
    if (entry.id !== undefined) {
      result[entry.id] = execute(entry)
    }
  }
  return result
}

/** Implements `column.getAggregationValue(options?)` and its default cache. */
export function column_getAggregationValue<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(
  column: Column_Internal<TFeatures, TData, TValue>,
  options?: AggregationValueOptions<TFeatures, TData>,
): ColumnAggregationValue<TFeatures> {
  const rows = options?.rows
  const resolvedMaxDepth = resolveMaxAggregationDepth(
    options?.maxDepth ?? column.columnDef.maxAggregationDepth,
  )
  const providedResult = column.columnDef.getAggregationValue?.({
    column: column as any,
    maxDepth: resolvedMaxDepth,
    rows,
    table: column.table as any,
  })

  if (providedResult) return providedResult.value as any
  if (column.table.options.manualAggregation) return undefined

  if (rows !== undefined) {
    return aggregateColumnValue({
      column: column as any,
      maxDepth: resolvedMaxDepth,
      rows,
    }) as any
  }

  const model = column.table.getPreGroupedRowModel()
  const previous = (column as any)._agv as AggregationCacheEntry | undefined
  const registry = column.table._rowModelFns.aggregationFns
  const aggregationFnOption = column.columnDef.aggregationFn

  if (
    previous &&
    previous.d === model &&
    previous.m === resolvedMaxDepth &&
    previous.r === registry &&
    previous.o === aggregationFnOption
  ) {
    return previous.v as any
  }

  const value = aggregateColumnValue({
    column: column as any,
    maxDepth: resolvedMaxDepth,
    rows: model.rows,
    uniqueRows: true,
  })
  ;(column as any)._agv = {
    o: aggregationFnOption,
    d: model,
    m: resolvedMaxDepth,
    r: registry,
    v: value,
  } satisfies AggregationCacheEntry
  return value as any
}

/** Implements `cell.getIsAggregated()` for synthetic grouped rows. */
export function cell_getIsAggregated<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(cell: Cell<TFeatures, TData, TValue>) {
  const groupingColumnId = (cell.row as any).groupingColumnId as
    string | undefined
  if (!groupingColumnId || groupingColumnId === cell.column.id) return false

  const grouping = cell.column.table.atoms.grouping?.get()
  if (grouping?.includes(cell.column.id)) return false

  return column_getAggregationFns(cell.column as any).some(
    (entry) => !!entry.aggregationFn,
  )
}

/** Formats the default scalar or keyed aggregated-cell representation. */
export function formatAggregatedCellValue(
  value: unknown,
  option: unknown,
): string | null {
  if (value == null) return null

  if (Array.isArray(option) && typeof value === 'object') {
    return Object.keys(value)
      .map(
        (key) => `${key}: ${String((value as Record<string, unknown>)[key])}`,
      )
      .join(', ')
  }

  return String(value)
}
