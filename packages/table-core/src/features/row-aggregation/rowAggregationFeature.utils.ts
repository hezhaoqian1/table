import { hasOwn, makeObjectMap } from '../../utils'
import {
  getGroupedRowClonedResolver,
  getGroupedRowRawRows,
  getOwnValuesCache,
  getPlainAccessorKey,
  getRowProtoGetValue,
  getTableColumnsVersion,
  hasOwnCacheKey,
  isGroupedGetValue,
  isRowValuesCacheValid,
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
  AggregationFnRef,
  AggregationMergeContext,
  AggregationValueOptions,
  ColumnAggregationValue,
  ResolvedAggregationFn,
} from './rowAggregationFeature.types'

interface AggregationCacheEntry {
  aggregationFnOption: unknown
  dependency: unknown
  maxDepth: number
  registry: unknown
  value: unknown
}

interface ResolvedAggregationFnsCacheEntry<
  TFeatures extends TableFeatures,
  TData extends RowData,
> {
  coreRowModel: unknown
  option: unknown
  registry: unknown
  value: ReadonlyArray<ResolvedAggregationFn<TFeatures, TData>>
}

function isAggregationFnDef(value: unknown): value is AggregationFnDef {
  return !!value && typeof value === 'object' && 'aggregate' in value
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
  return maxDepth === undefined || Number.isNaN(maxDepth)
    ? 0
    : Math.max(0, Math.floor(maxDepth))
}

function collectNormalizedAggregationRow<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  row: Row<TFeatures, TData>,
  depth: number,
  maxDepth: number,
  seen: Set<string>,
  result: Array<Row<TFeatures, TData>>,
): void {
  if (row.subRows.length && depth < maxDepth) {
    for (let i = 0; i < row.subRows.length; i++) {
      collectNormalizedAggregationRow(
        row.subRows[i]!,
        depth + 1,
        maxDepth,
        seen,
        result,
      )
    }
    return
  }

  if (!seen.has(row.id)) {
    seen.add(row.id)
    result.push(row)
  }
}

function collectUniqueAggregationRow<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  row: Row<TFeatures, TData>,
  depth: number,
  maxDepth: number,
  result: Array<Row<TFeatures, TData>>,
): void {
  if (row.subRows.length && depth < maxDepth) {
    for (let i = 0; i < row.subRows.length; i++) {
      collectUniqueAggregationRow(row.subRows[i]!, depth + 1, maxDepth, result)
    }
    return
  }

  result.push(row)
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
  const result: Array<Row<TFeatures, TData>> = []
  const seen = new Set<string>()
  const normalizedMaxDepth = resolveMaxAggregationDepth(maxDepth)

  for (let i = 0; i < rows.length; i++) {
    collectNormalizedAggregationRow(
      rows[i]!,
      0,
      normalizedMaxDepth,
      seen,
      result,
    )
  }

  return result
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

  let needsDescent = false
  if (normalizedMaxDepth > 0) {
    for (let i = 0; i < rows.length; i++) {
      if (rows[i]!.subRows.length) {
        needsDescent = true
        break
      }
    }
  }
  if (!needsDescent) return rows

  const result: Array<Row<TFeatures, TData>> = []

  for (let i = 0; i < rows.length; i++) {
    collectUniqueAggregationRow(rows[i]!, 0, normalizedMaxDepth, result)
  }

  return result
}

function getAutoAggregationFnName(
  value: unknown,
): 'extent' | 'sum' | undefined {
  if (typeof value === 'number') {
    return 'sum'
  }

  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return 'extent'
  }

  return undefined
}

/** Resolves the `sum` or `extent` definition inferred from the first core row. */
export function column_getAutoAggregationFn<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(column: Column_Internal<TFeatures, TData, TValue>) {
  const value = column.table.getCoreRowModel().flatRows[0]?.getValue(column.id)

  const name = getAutoAggregationFnName(value)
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
  ref: AggregationFnRef<TFeatures, TData, any, any>,
): AggregationFnDef<TFeatures, TData, any, any> | undefined {
  if (isAggregationFnDef(ref)) return ref as any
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
  const previous = (column as any)._resolvedAggregationFnsCache as
    ResolvedAggregationFnsCacheEntry<TFeatures, TData> | undefined

  if (
    previous &&
    previous.option === option &&
    previous.registry === registry &&
    previous.coreRowModel === coreRowModel
  ) {
    return previous.value
  }

  const finish = (
    value: ReadonlyArray<ResolvedAggregationFn<TFeatures, TData>>,
  ) => {
    ;(column as any)._resolvedAggregationFnsCache = {
      coreRowModel,
      option,
      registry,
      value,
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

  const ids = makeObjectMap<number>()
  for (let i = 0; i < option.length; i++) {
    const item = option[i]
    const id =
      typeof item === 'string'
        ? item
        : isAggregationFnDescriptor(item)
          ? item.id
          : undefined
    if (id !== undefined) ids[id] = (ids[id] ?? 0) + 1
  }

  const resolved: Array<ResolvedAggregationFn<TFeatures, TData>> = []

  for (let i = 0; i < option.length; i++) {
    const item = option[i]
    const id =
      typeof item === 'string'
        ? item
        : isAggregationFnDescriptor(item)
          ? item.id
          : undefined

    if (id === undefined) {
      if (process.env.NODE_ENV === 'development') {
        console.warn(
          `aggregationFn at index ${i} for column '${column.id}' needs a stable id`,
        )
      }
      resolved.push({ aggregationFn: undefined, id: undefined })
      continue
    }

    if (ids[id]! > 1) {
      if (process.env.NODE_ENV === 'development') {
        console.warn(
          `aggregationFn id '${id}' for column '${column.id}' is duplicated`,
        )
      }
      resolved.push({ aggregationFn: undefined, id })
      continue
    }

    const ref = isAggregationFnDescriptor(item) ? item.aggregationFn : item
    resolved.push({
      aggregationFn: resolveAggregationFn(column, ref),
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

function checkPlainRows<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  rows: ReadonlyArray<Row<TFeatures, TData>>,
  columnsVersion: number,
  protoGetValue: unknown,
): boolean {
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!
    const vc = isRowValuesCacheValid(row, columnsVersion)
      ? getOwnValuesCache(row)
      : undefined
    if (row.getValue !== protoGetValue || (vc && hasOwnCacheKey(vc))) {
      return false
    }
  }
  return true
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
      if (v != null) {
        const n = typeof v === 'number' ? v : toMeanNumber(v)
        if (!Number.isNaN(n)) {
          sum += n
          count++
        }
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
  if (parts.length === 0) return new Set<unknown>()
  if (parts.length === 1) return parts[0] as Set<unknown>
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
    const cached = aggPartialCache.get(groupingRow)?.get(key)
    if (cached !== undefined) return finishPartial(kind, cached)
  }
  const isMean = kind === 1
  let acc: [number, number] | Set<unknown> | undefined
  if (canMerge && subRows) {
    const parts = new Array<unknown>(subRows.length)
    let ok = true
    for (let i = 0; i < subRows.length; i++) {
      const child = subRows[i]!
      let part = aggPartialCache.get(child)?.get(key)
      if (part === undefined) {
        child.getValue(columnId)
        part = aggPartialCache.get(child)?.get(key)
      }
      if (part === undefined) {
        ok = false
        break
      }
      parts[i] = part
    }
    if (ok) acc = mergePartials(isMean, parts)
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

  let canMerge = false
  if (subRows && subRows.length > 0) {
    canMerge = true
    for (let i = 0; i < subRows.length; i++) {
      const gColId = (subRows[i] as { groupingColumnId?: string })
        .groupingColumnId
      if (!gColId || gColId === columnId) {
        canMerge = false
        break
      }
    }
  }

  const selectRows = (src: ReadonlyArray<Row<TFeatures, TData>>) =>
    uniqueRows
      ? normalizeUniqueAggregationRows(src, maxDepth)
      : normalizeAggregationRows(src, maxDepth)
  let aggregationRows: ReadonlyArray<Row<TFeatures, TData>> | undefined
  const getAggregationRows = () => (aggregationRows ??= selectRows(rows))

  const directRead =
    plainKey !== undefined
      ? (row: Row<TFeatures, TData>) =>
          (row.original as Record<string, unknown> | null | undefined)?.[
            plainKey
          ]
      : undefined
  const fallbackRead =
    plainKey !== undefined
      ? (row: Row<TFeatures, TData>) =>
          readRowPlainOrCachedValue(
            row,
            columnId,
            plainKey,
            columnsVersion,
            protoGetValue,
          )
      : (row: Row<TFeatures, TData>) => row.getValue(columnId)

  const singleDef =
    !isMultiple && entries.length === 1 ? entries[0]?.aggregationFn : undefined
  const singleMeta = getTrustedBuiltInMeta(singleDef)
  const singlePartialKind: 0 | 1 | 2 | 4 =
    singleMeta?.kind === 1 || singleMeta?.kind === 2 || singleMeta?.kind === 4
      ? singleMeta.kind
      : 0
  const cacheRow = uniqueRows ? groupingRow : undefined
  const keyBase = `:${columnsVersion}:${maxDepth}:${columnId}`
  const singlePartialKey = singlePartialKind
    ? (singlePartialKind === 1 ? 'm' : 'u') + keyBase
    : ''

  if (singlePartialKind && cacheRow) {
    const cachedPart = aggPartialCache.get(cacheRow)?.get(singlePartialKey)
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
      const part = aggPartialCache.get(node)?.get(singlePartialKey)
      return part !== undefined ? part : EVAL_BAIL
    }

    const cacheNode = (
      aggHost: { _aggregationValuesCache?: Record<string, unknown> },
      node: Row<TFeatures, TData>,
      res: unknown,
    ): unknown => {
      if (singlePartialKind === 4) {
        setRowPartial(node, singlePartialKey, res)
        return res
      }
      const cache = (aggHost._aggregationValuesCache ??= makeObjectMap())
      if (singlePartialKind) {
        setRowPartial(node, singlePartialKey, res)
        cache[columnId] = finishPartial(singlePartialKind, res)
      } else {
        cache[columnId] = res
      }
      return res
    }

    const evalNode = (node: Row<TFeatures, TData>): unknown => {
      if (!isGroupedGetValue(node.getValue)) return delegateNode(node)

      const aggHost = node as unknown as {
        _aggregationValuesCache?: Record<string, unknown>
      }
      const aggCache = aggHost._aggregationValuesCache
      if (singlePartialKind) {
        const cachedPart = aggPartialCache.get(node)?.get(singlePartialKey)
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
        let allGroupedOther = children.length > 0
        let allNonGrouped = children.length > 0
        for (let i = 0; i < children.length; i++) {
          const gColId = (children[i] as { groupingColumnId?: string })
            .groupingColumnId
          if (gColId) {
            allNonGrouped = false
            if (gColId === columnId) {
              allGroupedOther = false
              break
            }
          } else {
            allGroupedOther = false
          }
        }
        if (allNonGrouped) {
          leafRows = children
        } else if (allGroupedOther) {
          const len = children.length
          const results = new Array<unknown>(len)
          for (let i = 0; i < len; i++) {
            const r = evalNode(children[i]!)
            if (r === EVAL_BAIL) return EVAL_BAIL
            results[i] = r
          }
          let res: unknown
          if (singlePartialKind) {
            res = mergePartials(isMean, results)
          } else {
            ctx.subRowResults = results
            ctx.subRows = children
            res = mergeFn!(ctx)
          }
          return cacheNode(aggHost, node, res)
        } else {
          return delegateNode(node)
        }
      }

      const usePlain =
        singleMeta.kind !== 3 &&
        directRead !== undefined &&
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
        ctx.getValue = usePlain ? directRead : fallbackRead
        res = singleDef.aggregate(ctx)
      }
      return cacheNode(aggHost, node, res)
    }

    const topLen = subRows.length
    const topResults = new Array<unknown>(topLen)
    let bailed = false
    for (let i = 0; i < topLen; i++) {
      const r = evalNode(subRows[i]!)
      if (r === EVAL_BAIL) {
        bailed = true
        break
      }
      topResults[i] = r
    }
    if (!bailed) {
      if (singlePartialKind) {
        const part = mergePartials(isMean, topResults)
        setRowPartial(cacheRow, singlePartialKey, part)
        return finishPartial(singlePartialKind, part)
      }
      ctx.subRowResults = topResults
      ctx.subRows = subRows
      return mergeFn!(ctx)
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
    directRead !== undefined &&
    protoGetValue !== undefined &&
    singleMeta !== undefined &&
    singleMeta.kind !== 3 &&
    willScanLeaves &&
    checkPlainRows(getAggregationRows(), columnsVersion, protoGetValue)

  const getValue = useDirectOrig ? directRead : fallbackRead

  const execute = (entry: ResolvedAggregationFn<TFeatures, TData>) => {
    const definition = entry.aggregationFn
    if (!definition) return undefined

    const aggMeta = getTrustedBuiltInMeta(definition)

    if (
      aggMeta &&
      (aggMeta.kind === 1 || aggMeta.kind === 2 || aggMeta.kind === 4)
    ) {
      return runHierarchicalPartial(
        aggMeta.kind,
        columnId,
        singlePartialKey || (aggMeta.kind === 1 ? 'm' : 'u') + keyBase,
        canMerge,
        subRows,
        getAggregationRows,
        cacheRow,
        getValue,
        useDirectOrig ? plainKey : undefined,
      )
    }

    const willMerge = Boolean(canMerge && subRows && definition.merge)
    let ctxSubRows = subRows
    let ctxRows: ReadonlyArray<Row<TFeatures, TData>>
    if (!aggMeta && groupingRow) {
      if (deferredDeepest) {
        materializedSubRows ??= groupingRow.subRows
        materializedRows ??= selectRows(materializedSubRows)
        ctxSubRows = materializedSubRows
        ctxRows = materializedRows
      } else {
        const resolveCloned = getGroupedRowClonedResolver(groupingRow)
        if (resolveCloned) {
          resolvedClonedRows ??= selectRows(
            resolveCloned() as ReadonlyArray<Row<TFeatures, TData>>,
          )
          ctxRows = resolvedClonedRows
        } else {
          ctxRows = getAggregationRows()
        }
      }
    } else {
      ctxRows = aggMeta && willMerge ? rows : getAggregationRows()
    }

    const context: AggregationContext<TFeatures, TData, unknown> = {
      column,
      columnId,
      getValue,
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
      return definition.merge({
        ...context,
        subRowResults,
        subRows: ctxSubRows,
      })
    }

    return definition.aggregate(context)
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
  const previous = (column as any)._aggregationValueCache as
    AggregationCacheEntry | undefined
  const registry = column.table._rowModelFns.aggregationFns
  const aggregationFnOption = column.columnDef.aggregationFn

  if (
    previous &&
    previous.dependency === model &&
    previous.maxDepth === resolvedMaxDepth &&
    previous.registry === registry &&
    previous.aggregationFnOption === aggregationFnOption
  ) {
    return previous.value as any
  }

  const value = aggregateColumnValue({
    column: column as any,
    maxDepth: resolvedMaxDepth,
    rows: model.rows,
    uniqueRows: true,
  })
  ;(column as any)._aggregationValueCache = {
    aggregationFnOption,
    dependency: model,
    maxDepth: resolvedMaxDepth,
    registry,
    value,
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

  const grouping = (cell.column.table as any).atoms.grouping?.get?.() as
    Array<string> | undefined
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
    const entries = Object.keys(value)
    return entries
      .map(
        (key) => `${key}: ${String((value as Record<string, unknown>)[key])}`,
      )
      .join(', ')
  }

  return String(value)
}
