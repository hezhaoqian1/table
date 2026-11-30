import { hasOwn, makeObjectMap } from '../../utils'
import {
  checkPlainRows,
  getGroupedRowClonedResolver,
  getGroupedRowRawRows,
  getPlainAccessorKey,
  getRowProtoGetValue,
  getTableColumnsVersion,
  isGroupedGetValue,
  isStockFlatRowModel,
  readRowPlainOrCachedValue,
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

type AggregationCacheEntry = readonly [
  unknown,
  unknown,
  number,
  unknown,
  unknown,
]

type ResolvedAggregationFnsCacheEntry<
  TFeatures extends TableFeatures,
  TData extends RowData,
> = readonly [
  unknown,
  unknown,
  unknown,
  ReadonlyArray<ResolvedAggregationFn<TFeatures, TData>>,
]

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
    previous[0] === option &&
    previous[1] === registry &&
    previous[2] === coreRowModel
  ) {
    return previous[3]
  }

  let value: ReadonlyArray<ResolvedAggregationFn<TFeatures, TData>>
  if (option == null) {
    value = []
  } else if (!Array.isArray(option)) {
    value = [
      {
        aggregationFn: resolveAggregationFn(column, option as any),
        id: typeof option === 'string' ? option : undefined,
      },
    ]
  } else {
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
    value = resolved
  }

  ;(column as any)._agf = [
    option,
    registry,
    coreRowModel,
    value,
  ] satisfies ResolvedAggregationFnsCacheEntry<TFeatures, TData>
  return value
}

const aggPartialCache = /* @__PURE__ */ new WeakMap<
  object,
  Map<string, unknown>
>()
const rawOrigsCache = /* @__PURE__ */ new WeakMap<
  object,
  ReadonlyArray<unknown>
>()
const EVAL_BAIL = /* @__PURE__ */ Symbol()

function toOrigs<TFeatures extends TableFeatures, TData extends RowData>(
  rows: ReadonlyArray<Row<TFeatures, TData>>,
): ReadonlyArray<unknown> {
  const out: Array<unknown> = []
  for (let i = 0; i < rows.length; i++) out.push(rows[i]!.original)
  return out
}

function getRawOrigs<TFeatures extends TableFeatures, TData extends RowData>(
  raw: ReadonlyArray<Row<TFeatures, TData>>,
): ReadonlyArray<unknown> {
  let origs = rawOrigsCache.get(raw)
  if (!origs) rawOrigsCache.set(raw, (origs = toOrigs(raw)))
  return origs
}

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
  origs?: ReadonlyArray<unknown>,
) => unknown

function accumPartial<TFeatures extends TableFeatures, TData extends RowData>(
  isMean: boolean,
  rows: ReadonlyArray<Row<TFeatures, TData>>,
  read: ((row: Row<TFeatures, TData>) => unknown) | undefined,
  key?: string,
  origs?: ReadonlyArray<unknown>,
): [number, number] | Set<unknown> {
  if (isMean) {
    let sum = 0
    let count = 0
    for (let i = 0; i < rows.length; i++) {
      const v = origs
        ? (origs[i] as Record<string, unknown> | null | undefined)?.[key!]
        : read!(rows[i]!)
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
      origs
        ? (origs[i] as Record<string, unknown> | null | undefined)?.[key!]
        : read!(rows[i]!),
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

  if (!acc) {
    const src = getRows()
    acc = accumPartial(
      isMean,
      src,
      directKey !== undefined ? undefined : getValue,
      directKey,
      directKey !== undefined ? toOrigs(src) : undefined,
    )
  }
  if (groupingRow) setRowPartial(groupingRow, key, acc)
  return finishPartial(kind, acc)
}

function canMergeGroupChildren<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  rows: ReadonlyArray<Row<TFeatures, TData>> | undefined,
  columnId: string,
): boolean {
  return !!(
    rows?.length &&
    rows.every((r) => {
      const g = (r as { groupingColumnId?: string }).groupingColumnId
      return g && g !== columnId
    })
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
  const canPlain =
    plainKey !== undefined &&
    protoGetValue !== undefined &&
    !!singleMeta &&
    singleMeta.kind !== 3
  const isPlain = (src: ReadonlyArray<Row<TFeatures, TData>>) =>
    canPlain &&
    checkPlainRows(src, columnsVersion, protoGetValue!, columnId) === 1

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
    const isRootGroup = cacheRow.parentId === undefined
    const storePartial =
      !!singlePartialKind && (singlePartialKind === 4 || !isRootGroup)
    const topPlain = isPlain(rows)
    const bitDict =
      singlePartialKind === 2 && isRootGroup && topPlain
        ? makeObjectMap<number>()
        : undefined
    const pending = bitDict ? ([] as Array<unknown>) : undefined
    let nextBit = 1
    const popcount = (x: number) => {
      let c = 0
      for (; x; c++) x &= x - 1
      return c
    }
    const writeAggCache = (node: unknown, val: unknown) => {
      const aggHost = node as {
        _aggregationValuesCache?: Record<string, unknown>
        _agcv?: number
      }
      aggHost._agcv = columnsVersion
      ;(aggHost._aggregationValuesCache ??= makeObjectMap())[columnId] = val
    }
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
      if (bitDict) return EVAL_BAIL
      const val = node.getValue(columnId)
      if (!singlePartialKind) return val
      return getRowPartial(node, singlePartialKey) ?? EVAL_BAIL
    }

    const cacheNode = (node: Row<TFeatures, TData>, res: unknown): unknown => {
      if (pending) {
        pending.push(node, res)
        return res
      }
      if (storePartial) setRowPartial(node, singlePartialKey, res)
      if (singlePartialKind !== 4) {
        writeAggCache(
          node,
          singlePartialKind ? finishPartial(singlePartialKind, res) : res,
        )
      }
      return res
    }

    const evalMerged = (
      children: ReadonlyArray<Row<TFeatures, TData>>,
    ): unknown => {
      const len = children.length
      const results = bitDict ? undefined : new Array<unknown>(len)
      let mask = 0
      for (let i = 0; i < len; i++) {
        const r = evalNode(children[i]!)
        if (r === EVAL_BAIL) return EVAL_BAIL
        if (results) results[i] = r
        else mask |= r as number
      }
      if (!results) return mask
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
        if (!bitDict) {
          const cachedPart = getRowPartial(node, singlePartialKey)
          if (cachedPart !== undefined) return cachedPart
        }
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

      const usePlain = raw ? topPlain : isPlain(leafRows)
      const origs = usePlain
        ? raw
          ? getRawOrigs(leafRows)
          : toOrigs(leafRows)
        : undefined
      if (bitDict) {
        if (!origs) return EVAL_BAIL
        let mask = 0
        for (let i = 0; i < origs.length; i++) {
          const v = (
            origs[i] as Record<string, unknown> | null | undefined
          )?.[plainKey!]
          if (typeof v !== 'string') return EVAL_BAIL
          let bit = bitDict[v]
          if (!bit) {
            if (nextBit < 0) return EVAL_BAIL
            bit = bitDict[v] = nextBit
            nextBit <<= 1
          }
          mask |= bit
        }
        return cacheNode(node, mask)
      }
      let res: unknown
      if (singlePartialKind) {
        res = accumPartial(
          isMean,
          leafRows,
          origs ? undefined : fallbackRead,
          origs ? plainKey : undefined,
          origs,
        )
      } else {
        ctx.rows = leafRows
        res = origs
          ? (singleDef.aggregate as FastAggregateFn<TFeatures, TData>)(
              ctx,
              plainKey,
              origs,
            )
          : singleDef.aggregate(ctx)
      }
      return cacheNode(node, res)
    }

    const topRes = evalMerged(subRows)
    if (topRes !== EVAL_BAIL) {
      if (pending) {
        for (let i = 0; i < pending.length; i += 2) {
          writeAggCache(pending[i], popcount(pending[i + 1] as number))
        }
        return popcount(topRes as number)
      }
      if (singlePartialKind) {
        if (storePartial) setRowPartial(cacheRow, singlePartialKey, topRes)
        return finishPartial(singlePartialKind, topRes)
      }
      return topRes
    }
    if (!bitDict) canMerge = false
  }

  const deferredDeepest =
    !subRows && groupingRow ? getGroupedRowRawRows(groupingRow) : undefined
  let materializedSubRows: ReadonlyArray<Row<TFeatures, TData>> | undefined
  let materializedRows: ReadonlyArray<Row<TFeatures, TData>> | undefined
  let resolvedClonedRows: ReadonlyArray<Row<TFeatures, TData>> | undefined

  const useDirectOrig =
    canPlain &&
    (!canMerge || (!singleDef?.merge && !singlePartialKind)) &&
    isPlain(getAggregationRows())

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

    const willMerge = !!(canMerge && subRows && definition.merge)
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

    if (willMerge) {
      ;(
        context as AggregationMergeContext<TFeatures, TData, unknown, unknown>
      ).subRowResults = ctxSubRows!.map((r) => {
        const v = r.getValue(columnId)
        return !isMultiple
          ? v
          : entry.id !== undefined &&
              v &&
              typeof v === 'object' &&
              hasOwn(v, entry.id)
            ? (v as Record<string, unknown>)[entry.id]
            : undefined
      })
      return definition.merge!(
        context as AggregationMergeContext<TFeatures, TData, unknown, unknown>,
      )
    }

    return useDirectOrig
      ? (definition.aggregate as FastAggregateFn<TFeatures, TData>)(
          context,
          plainKey,
          deferredDeepest && ctxRows === deferredDeepest
            ? getRawOrigs(ctxRows)
            : toOrigs(ctxRows),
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
  const table = column.table
  const rows = options?.rows
  const resolvedMaxDepth = resolveMaxAggregationDepth(
    options?.maxDepth ?? column.columnDef.maxAggregationDepth,
  )
  const providedResult = column.columnDef.getAggregationValue?.({
    column: column as any,
    maxDepth: resolvedMaxDepth,
    rows,
    table: table as any,
  })

  if (providedResult) return providedResult.value as any
  if (table.options.manualAggregation) return undefined

  if (rows !== undefined) {
    return aggregateColumnValue({
      column: column as any,
      maxDepth: resolvedMaxDepth,
      rows,
    }) as any
  }

  const model = table.getPreGroupedRowModel()
  const previous = (column as any)._agv as AggregationCacheEntry | undefined
  const registry = table._rowModelFns.aggregationFns
  const aggregationFnOption = column.columnDef.aggregationFn

  if (
    previous &&
    previous[0] === aggregationFnOption &&
    previous[1] === model &&
    previous[2] === resolvedMaxDepth &&
    previous[3] === registry
  ) {
    return previous[4] as any
  }

  const value = aggregateColumnValue({
    column: column as any,
    maxDepth: resolvedMaxDepth,
    rows: model.rows,
    uniqueRows: true,
  })
  ;(column as any)._agv = [
    aggregationFnOption,
    model,
    resolvedMaxDepth,
    registry,
    value,
  ] satisfies AggregationCacheEntry
  return value as any
}

/** Implements `cell.getIsAggregated()` for synthetic grouped rows. */
export function cell_getIsAggregated<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(cell: Cell<TFeatures, TData, TValue>) {
  const col = cell.column
  const colId = col.id
  const groupingColumnId = (cell.row as any).groupingColumnId as
    | string
    | undefined
  if (!groupingColumnId || groupingColumnId === colId) return false
  if (col.table.atoms.grouping?.get()?.includes(colId)) return false

  return column_getAggregationFns(col as any).some(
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
