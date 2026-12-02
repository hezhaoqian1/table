import { hasOwn, makeObjectMap } from '../../utils'
import {
  checkPlainRows,
  getGroupedRowClonedResolver,
  getGroupedRowRawRows,
  getPlainAccessorKey,
  getRowProtoGetValue,
  getTableColumnsVersion,
  getValidValuesCache,
  isGroupedGetValue,
  isStockFlatRowModel,
  isStockFn,
} from '../../core/internalCache'
import { AGG_FN_KIND, toMeanNumber } from './aggregationFnKind'
import type { BuiltInAggFnMeta } from './aggregationFnKind'
import type { Cell } from '../../types/Cell'
import type { Column, Column_Internal } from '../../types/Column'
import type { Row } from '../../types/Row'
import type { Table_Internal } from '../../types/Table'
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

type FooterAggCacheEntry = readonly [number, number, unknown, number, unknown]

type GroupAggGens = [number, number, Record<string, FooterAggCacheEntry>]

type TableAggSigEntry = [unknown, unknown, Array<unknown>, GroupAggGens]

type ResolvedAggregationFnsCacheEntry<
  TFeatures extends TableFeatures,
  TData extends RowData,
> = readonly [
  unknown,
  unknown,
  unknown,
  ReadonlyArray<ResolvedAggregationFn<TFeatures, TData>>,
  boolean,
]

let nextAggVer = 0
let lastUsedAuto = false
export const aggPlain: [boolean] = [false]

const tableAggSigCache = /* @__PURE__ */ new WeakMap<
  object,
  TableAggSigEntry
>()

function sameAggFn(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length)
    return false
  for (let i = 0; i < a.length; i++) {
    const x: unknown = a[i]
    const y: unknown = b[i]
    if (
      !Object.is(x, y) &&
      !(
        isAggregationFnDescriptor(x) &&
        isAggregationFnDescriptor(y) &&
        Object.is(x.id, y.id) &&
        Object.is(x.aggregationFn, y.aggregationFn)
      )
    )
      return false
  }
  return true
}

export function isValidAggHost(
  h: { _agcv?: number; _agp?: number },
  aggGen: number,
  curColsVer: number,
): boolean {
  return (
    h._agcv === undefined ||
    (h._agcv === aggGen && (!h._agp || h._agp === curColsVer))
  )
}

export function getTableGroupAggSig<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>): Readonly<GroupAggGens> {
  const flatCols = table.getAllFlatColumns()
  const reg = table._rowModelFns.aggregationFns
  const prev = tableAggSigCache.get(table)
  if (prev && prev[0] === flatCols && prev[1] === reg) {
    return prev[3]
  }
  const sig: Array<unknown> = []
  for (const col of flatCols) {
    const def = col.columnDef as {
      getGroupingValue?: unknown
      aggregationFn?: unknown
      maxAggregationDepth?: number
      meta?: unknown
    }
    sig.push(
      col.id,
      getPlainAccessorKey(col) ?? col.accessorFn,
      def.getGroupingValue,
      def.aggregationFn,
      resolveMaxAggregationDepth(def.maxAggregationDepth),
      def.meta,
    )
  }
  const ps = prev?.[2]
  let grpDiff = !ps || ps.length !== sig.length
  let aggDiff = grpDiff || prev![1] !== reg
  if (!grpDiff) {
    for (let i = 0; i < sig.length; i++) {
      const m = i % 6
      if (!(m === 3 ? sameAggFn(sig[i], ps![i]) : Object.is(sig[i], ps![i]))) {
        grpDiff = true
        if (m !== 2) aggDiff = true
      }
    }
  }
  if (!grpDiff && !aggDiff) {
    prev![0] = flatCols
    return prev![3]
  }
  const gens: GroupAggGens = [
    grpDiff ? ++nextAggVer : prev![3][0],
    aggDiff ? ++nextAggVer : prev![3][1],
    aggDiff ? makeObjectMap() : prev![3][2],
  ]
  tableAggSigCache.set(table, [flatCols, reg, sig, gens])
  return gens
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

function collectAll<TFeatures extends TableFeatures, TData extends RowData>(
  rows: ReadonlyArray<Row<TFeatures, TData>>,
  maxDepth: number,
  seen?: Set<string>,
): Array<Row<TFeatures, TData>> {
  const result: Array<Row<TFeatures, TData>> = []
  const visit = (
    list: ReadonlyArray<Row<TFeatures, TData>>,
    depth: number,
  ) => {
    for (const row of list) {
      if (row.subRows.length && depth < maxDepth) {
        visit(row.subRows, depth + 1)
      } else if (!seen || !seen.has(row.id)) {
        seen?.add(row.id)
        result.push(row)
      }
    }
  }
  visit(rows, 0)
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

function getFirstCoreRow<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  const core = table.getCoreRowModel()
  return (isStockFlatRowModel(core) ? core.rows : core.flatRows)[0]
}

/** Resolves the `sum` or `extent` definition inferred from the first core row. */
export function column_getAutoAggregationFn<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(column: Column_Internal<TFeatures, TData, TValue>) {
  const value = getFirstCoreRow(column.table)?.getValue(column.id)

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
    lastUsedAuto = previous[4]
    return previous[3]
  }

  let usedAuto = false
  const resolve = (
    ref: unknown,
  ): AggregationFnDef<TFeatures, TData, any, any> | undefined => {
    if (ref && typeof ref === 'object' && 'aggregate' in ref) return ref as any
    if (ref === 'auto') {
      usedAuto = true
      return column_getAutoAggregationFn(column)
    }

    const aggregationFn = registry?.[ref as string]
    if (process.env.NODE_ENV === 'development' && !aggregationFn) {
      console.warn(
        `aggregationFn '${String(ref)}' for column '${column.id}' is not registered`,
      )
    }
    return aggregationFn
  }

  let value: ReadonlyArray<ResolvedAggregationFn<TFeatures, TData>>
  if (option == null) {
    value = []
  } else if (!Array.isArray(option)) {
    value = [
      {
        aggregationFn: resolve(option),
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
    for (const item of option) {
      const id = getItemId(item)
      if (id !== undefined) ids[id] = (ids[id] ?? 0) + 1
    }

    value = option.map((item, i) => {
      const id = getItemId(item)
      const invalid = id === undefined || ids[id]! > 1

      if (process.env.NODE_ENV === 'development' && invalid) {
        console.warn(
          id === undefined
            ? `aggregationFn at index ${i} for column '${column.id}' needs a stable id`
            : `aggregationFn id '${id}' for column '${column.id}' is duplicated`,
        )
      }

      return {
        aggregationFn: invalid
          ? undefined
          : resolve(
              isAggregationFnDescriptor(item) ? item.aggregationFn : item,
            ),
        id,
      }
    })
  }

  lastUsedAuto = usedAuto
  ;(column as any)._agf = [
    option,
    registry,
    coreRowModel,
    value,
    usedAuto,
  ] satisfies ResolvedAggregationFnsCacheEntry<TFeatures, TData>
  return value
}

const aggPartialCache = /* @__PURE__ */ new WeakMap<
  object,
  Map<string, unknown>
>()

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
    for (const p of parts as ReadonlyArray<[number, number]>) {
      sum += p[0]
      count += p[1]
    }
    return [sum, count]
  }
  if (parts.length === 1) return parts[0] as Set<unknown>
  const acc = new Set<unknown>(parts[0] as Set<unknown> | undefined)
  for (let i = 1; i < parts.length; i++) {
    for (const v of parts[i] as Set<unknown>) acc.add(v)
  }
  return acc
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
  /** @internal */
  linearPlan?: readonly [
    ReadonlyArray<Row<TFeatures, TData>>,
    Uint16Array,
    ReadonlyArray<Row<TFeatures, TData>>,
    number,
    Set<string>,
  ]
}): unknown {
  const { subRows, column, groupingRow, rows, uniqueRows, linearPlan } = args
  const internalColumn = column as Column_Internal<TFeatures, TData, unknown>
  const maxDepth = resolveMaxAggregationDepth(
    args.maxDepth ?? internalColumn.columnDef.maxAggregationDepth,
  )
  const table = internalColumn.table
  const entries = column_getAggregationFns(internalColumn)
  const firstCore = lastUsedAuto ? getFirstCoreRow(table) : undefined
  const isMultiple = Array.isArray(internalColumn.columnDef.aggregationFn)
  const columnId = column.id
  const plainKey = getPlainAccessorKey(internalColumn)
  const columnsVersion = getTableColumnsVersion(table)
  const aggGen = getTableGroupAggSig(table)[1]
  const protoGetValue = getRowProtoGetValue(table)
  const stockGetCol = isStockFn(table.getColumn)
  const startPlain =
    plainKey !== undefined &&
    protoGetValue !== undefined &&
    stockGetCol &&
    (!firstCore ||
      checkPlainRows([firstCore], columnsVersion, protoGetValue, columnId) ===
        1)
  let plain = startPlain

  const canMerge = canMergeGroupChildren(subRows, columnId)

  const selectRows = (src: ReadonlyArray<Row<TFeatures, TData>>) =>
    uniqueRows
      ? normalizeUniqueAggregationRows(src, maxDepth)
      : normalizeAggregationRows(src, maxDepth)
  let aggregationRows: ReadonlyArray<Row<TFeatures, TData>> | undefined
  const getAggregationRows = () => (aggregationRows ??= selectRows(rows))

  const fallbackRead = (row: Row<TFeatures, TData>) => {
    if (startPlain && row.getValue === protoGetValue) {
      const vc = getValidValuesCache(row, columnsVersion)
      if (!vc || !hasOwn(vc, columnId)) {
        return (row.original as Record<string, unknown> | null | undefined)?.[
          plainKey
        ]
      }
    }
    plain = false
    return row.getValue(columnId)
  }

  const cacheRow = uniqueRows && stockGetCol ? groupingRow : undefined
  const keyBase = `:${aggGen}:${maxDepth}:${columnId}`
  const sPre = `!${columnsVersion}`
  const readPart = (row: object, k: string) => {
    const m = aggPartialCache.get(row)
    if (!m) return undefined
    const raw = getGroupedRowRawRows(row) as
      | ReadonlyArray<Row<TFeatures, TData>>
      | undefined
    const v = startPlain
      ? (m.get(k) ??
        (raw &&
        m.has(':' + k) &&
        checkPlainRows(raw, columnsVersion, protoGetValue, columnId) === 1
          ? m.get(':' + k)
          : undefined))
      : undefined
    if (v !== undefined) return v
    const s = m.get(sPre + k)
    if (s !== undefined) plain = false
    return s
  }

  const deferredDeepest =
    !subRows && groupingRow ? getGroupedRowRawRows(groupingRow) : undefined
  let materializedSubRows: ReadonlyArray<Row<TFeatures, TData>> | undefined
  let customRows: ReadonlyArray<Row<TFeatures, TData>> | undefined

  const getDirectKey = (meta: BuiltInAggFnMeta | undefined) =>
    startPlain &&
    !isMultiple &&
    !!meta &&
    meta.kind !== 3 &&
    checkPlainRows(
      getAggregationRows(),
      columnsVersion,
      protoGetValue,
      columnId,
    ) === 1
      ? plainKey
      : undefined

  const execute = (entry: ResolvedAggregationFn<TFeatures, TData>) => {
    const definition = entry.aggregationFn
    if (!definition) return undefined

    const aggMeta = getTrustedBuiltInMeta(definition)
    if (!aggMeta) plain = false

    const kind = aggMeta?.kind ?? 0
    const key =
      kind && kind !== 3
        ? (kind === 1 ? 'm' : kind === 5 ? 's' : 'u') + keyBase
        : ''
    const sKey = sPre + key
    const hasCached = (node: unknown) => {
      const h = node as {
        _aggregationValuesCache?: Record<string, unknown>
        _agcv?: number
        _agp?: number
      }
      return !!(
        h._aggregationValuesCache &&
        hasOwn(h._aggregationValuesCache, columnId) &&
        isValidAggHost(h, aggGen, columnsVersion)
      )
    }

    if (key && !isMultiple && !maxDepth && startPlain && linearPlan) {
      const [sRows, dgi, groups, topCount, done] = linearPlan
      const len = sRows.length
      if (!(topCount > 64 && rows.length * 10 < len) && !done.has(sKey)) {
        done.add(sKey)
        const G = groups.length
        const pKey = ':' + key
        const eligible: Array<number> = []
        for (let g = 0; g < G; g++) {
          const grp = groups[g]!
          const pm = aggPartialCache.get(grp)
          if (
            isGroupedGetValue(grp.getValue) &&
            getGroupedRowRawRows(grp) &&
            !hasCached(grp) &&
            !(pm && (pm.has(key) || pm.has(pKey) || pm.has(sKey)))
          ) {
            eligible.push(g)
          }
        }
        if (
          eligible.length &&
          checkPlainRows(sRows, columnsVersion, protoGetValue, columnId) === 1
        ) {
          const sets =
            kind & 1
              ? undefined
              : Array.from({ length: G }, () => new Set<unknown>())
          const sums = sets ? undefined : new Float64Array(G)
          const counts = kind === 1 ? new Uint32Array(G) : undefined
          for (let i = 0; i < len; i++) {
            const v = (
              sRows[i]!.original as Record<string, unknown> | null | undefined
            )?.[plainKey]
            const g = dgi[i]!
            if (sets) sets[g]!.add(v)
            else if (counts) {
              const n = typeof v === 'number' ? v : toMeanNumber(v)
              if (!Number.isNaN(n)) {
                sums![g] = sums![g]! + n
                counts[g] = counts[g]! + 1
              }
            } else if (typeof v === 'number') {
              sums![g] = sums![g]! + v
            }
          }
          for (const g of eligible) {
            setRowPartial(
              groups[g]!,
              pKey,
              sets ? sets[g]! : counts ? [sums![g]!, counts[g]!] : sums![g]!,
            )
          }
        }
      }
    }

    if (kind === 5) {
      const hit = cacheRow ? readPart(cacheRow, key) : undefined
      if (hit !== undefined) return hit
    } else if (key) {
      const isMean = kind === 1
      let acc = cacheRow ? readPart(cacheRow, key) : undefined
      if (acc === undefined) {
        if (canMerge && subRows && stockGetCol) {
          const mergeChildren = (
            list: ReadonlyArray<Row<TFeatures, TData>>,
          ): [number, number] | Set<unknown> | undefined => {
            const ps: Array<unknown> = []
            for (const item of list) {
              const p = evalChild(item)
              if (p === undefined) return undefined
              ps.push(p)
            }
            return mergePartials(isMean, ps)
          }
          const evalChild = (node: Row<TFeatures, TData>): unknown => {
            if (!isGroupedGetValue(node.getValue)) {
              plain = false
              node.getValue(columnId)
              return undefined
            }
            let part = readPart(node, key)
            if (part !== undefined) return part
            if (kind === 4 && !maxDepth) {
              if (hasCached(node)) {
                plain = false
                return undefined
              }
              const raw = getGroupedRowRawRows(node) as
                | ReadonlyArray<Row<TFeatures, TData>>
                | undefined
              const ch = raw ? undefined : node.subRows
              if (ch && canMergeGroupChildren(ch, columnId)) {
                part = mergeChildren(ch)
                if (!part) return undefined
              } else {
                const src =
                  raw ??
                  (ch!.length &&
                  !ch!.some(
                    (c) =>
                      (c as { groupingColumnId?: string }).groupingColumnId,
                  )
                    ? ch
                    : undefined)
                if (!src) return undefined
                part = accumPartial(false, src, fallbackRead)
              }
              setRowPartial(node, plain ? key : sKey, part)
              return part
            }
            node.getValue(columnId)
            if (!aggPlain[0]) plain = false
            return readPart(node, key)
          }
          acc = mergeChildren(subRows)
        }

        if (acc === undefined) {
          const dk = getDirectKey(aggMeta)
          acc = accumPartial(
            isMean,
            getAggregationRows(),
            dk !== undefined ? undefined : fallbackRead,
            dk,
          )
        }
        if (cacheRow) setRowPartial(cacheRow, plain ? key : sKey, acc)
      }
      if (isMean) {
        const [sum, count] = acc as [number, number]
        return count ? sum / count : undefined
      }
      const set = acc as Set<unknown>
      return kind === 2 ? set.size : Array.from(set)
    }

    const willMerge = !!(canMerge && subRows && definition.merge)
    let ctxSubRows = subRows
    let ctxRows: ReadonlyArray<Row<TFeatures, TData>>
    if (!aggMeta && groupingRow) {
      const resolveCloned = deferredDeepest
        ? undefined
        : getGroupedRowClonedResolver(groupingRow)
      if (deferredDeepest) {
        ctxSubRows = materializedSubRows ??= groupingRow.subRows
      }
      ctxRows =
        deferredDeepest || resolveCloned
          ? (customRows ??= selectRows(
              deferredDeepest
                ? ctxSubRows!
                : (resolveCloned!() as ReadonlyArray<Row<TFeatures, TData>>),
            ))
          : getAggregationRows()
    } else {
      ctxRows = aggMeta && willMerge ? rows : getAggregationRows()
    }

    const context: AggregationContext<TFeatures, TData, unknown> = {
      column,
      columnId,
      getValue: fallbackRead,
      maxDepth,
      rows: ctxRows,
      table: table as any,
    }
    if (ctxSubRows) context.subRows = ctxSubRows
    if (groupingRow) context.groupingRow = groupingRow

    if (willMerge) {
      ;(
        context as AggregationMergeContext<TFeatures, TData, unknown, unknown>
      ).subRowResults = ctxSubRows!.map((r) => {
        const v = r.getValue(columnId)
        if (!aggPlain[0] || !isGroupedGetValue(r.getValue)) plain = false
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

    const dk = getDirectKey(aggMeta)
    return dk !== undefined
      ? (definition.aggregate as FastAggregateFn<TFeatures, TData>)(context, dk)
      : definition.aggregate(context)
  }

  let out: unknown
  if (!isMultiple) {
    out = entries[0] ? execute(entries[0]) : undefined
  } else {
    const result = makeObjectMap<unknown>()
    for (const entry of entries) {
      if (entry.id !== undefined) result[entry.id] = execute(entry)
    }
    out = result
  }
  aggPlain[0] = plain
  return out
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

  if (rows !== undefined || !isStockFn(table.getColumn)) {
    return aggregateColumnValue({
      column: column as any,
      maxDepth: resolvedMaxDepth,
      rows: rows ?? table.getPreGroupedRowModel().rows,
      uniqueRows: rows === undefined,
    }) as any
  }

  const model = table.getPreGroupedRowModel()
  const colId = column.id
  const isCanonical = (table.getColumn(colId) as unknown) === column
  const colHost = column as unknown as { _agv?: FooterAggCacheEntry }
  const curColsVer = getTableColumnsVersion(table)
  const [, aggGen, footers] = getTableGroupAggSig(table)
  const prev = isCanonical ? footers[colId] : colHost._agv

  if (
    prev &&
    prev[0] === aggGen &&
    (!prev[1] || prev[1] === curColsVer) &&
    prev[2] === model &&
    prev[3] === resolvedMaxDepth
  ) {
    return prev[4] as ColumnAggregationValue<TFeatures>
  }

  const value = aggregateColumnValue({
    column: column as any,
    maxDepth: resolvedMaxDepth,
    rows: model.rows,
    uniqueRows: true,
  })
  const entry: FooterAggCacheEntry = [
    aggGen,
    isCanonical && aggPlain[0] ? 0 : curColsVer,
    model,
    resolvedMaxDepth,
    value,
  ]
  if (isCanonical) footers[colId] = entry
  else colHost._agv = entry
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
