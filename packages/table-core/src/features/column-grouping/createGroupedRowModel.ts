import {
  copyInstancePropertiesWithoutMemos,
  hasOwn,
  makeObjectMap,
} from '../../utils'
import { constructRow } from '../../core/rows/constructRow'
import { table_getColumn } from '../../core/columns/coreColumnsFeature.utils'
import {
  checkPlainRows,
  copyLazyRowFilters,
  createRevisionedRowModelMemo,
  defineLazyProp,
  getGroupedRowRawRows,
  getPlainAccessorKey,
  getRowProtoGetValue,
  getTableColumnsVersion,
  getTableFlatRowFilters,
  getValidValuesCache,
  isStockFlatRowModel,
  markGroupedGetValue,
  readRowGroupingValue,
  readRowPlainOrCachedValue,
  setGroupedRowClonedResolver,
  setGroupedRowRawRows,
} from '../../core/internalCache'
import { normalizeUniqueAggregationRows } from '../row-aggregation/rowAggregationFeature.utils'
import {
  autoResetExpanded,
  autoResetPageIndex,
  getAggregateColumnValue,
} from '../../core/featureStubs'
import type { Row_ColumnGrouping } from './columnGroupingFeature.types'
import type { Column, Column_Internal } from '../../types/Column'
import type { TableFeatures } from '../../types/TableFeatures'
import type { RowModel } from '../../core/row-models/coreRowModelsFeature.types'
import type { Table, Table_Internal } from '../../types/Table'
import type { Row } from '../../types/Row'
import type { RowData } from '../../types/type-utils'

/**
 * Creates a memoized grouped row model factory.
 *
 * The factory reads the relevant table state atoms and options, then returns a row model function used by the table row-model pipeline.
 *
 * When rowAggregationFeature is also registered, grouped rows use its shared
 * executor for non-group values. Grouping remains useful without aggregation.
 */
export function createGroupedRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData = any,
>(): (table: Table<TFeatures, TData>) => () => RowModel<TFeatures, TData> {
  return (_table) => {
    const table = _table as unknown as Table_Internal<TFeatures, TData>
    return createRevisionedRowModelMemo(
      table,
      'columnGroupingFeature',
      'table.getGroupedRowModel',
      () => {
        const grouping = table.atoms.grouping?.get()
        const pre = table.getPreGroupedRowModel()
        if (!grouping?.length) return [grouping, pre]
        const deps: Array<unknown> = [grouping, pre]
        const flatCols = table.getAllFlatColumns()
        for (let i = 0; i < flatCols.length; i++) {
          const col = flatCols[i]!
          const def = col.columnDef as {
            getGroupingValue?: unknown
            aggregationFn?: unknown
            maxAggregationDepth?: unknown
          }
          deps.push(
            col.id,
            getPlainAccessorKey(col) ?? col.accessorFn,
            def.getGroupingValue,
            def.aggregationFn,
            def.maxAggregationDepth,
          )
        }
        return deps
      },
      (deps) => deps[1] as RowModel<TFeatures, TData>,
      (deps) => [deps[0]],
      () => _createGroupedRowModel(table),
      () => {
        autoResetExpanded(table)
        autoResetPageIndex(table)
      },
    )
  }
}

interface GroupTrieNode<
  TFeatures extends TableFeatures,
  TData extends RowData,
> {
  readonly k: string
  readonly rows: Array<Row<TFeatures, TData>>
  d?: Record<string, GroupTrieNode<TFeatures, TData>>
  m?: Map<string, GroupTrieNode<TFeatures, TData>>
  l?: Array<GroupTrieNode<TFeatures, TData>>
}

function _createGroupedRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData = any,
>(table: Table_Internal<TFeatures, TData>): RowModel<TFeatures, TData> {
  const rowModel = table.getPreGroupedRowModel()
  const grouping = table.atoms.grouping?.get()

  if (!rowModel.rows.length || !grouping?.length) {
    return rowModel
  }

  // Resolve existing grouping columns, custom getters, and plain accessor keys once
  const existingGrouping: Array<string> = []
  const groupingGetFns: Array<
    Column_Internal<TFeatures, TData, unknown>['columnDef']['getGroupingValue']
  > = []
  const groupingPlainKeys: Array<string | undefined> = []
  for (let i = 0; i < grouping.length; i++) {
    const columnId = grouping[i]!
    const col = table_getColumn(table, columnId) as
      | Column_Internal<TFeatures, TData, unknown>
      | undefined
    if (col) {
      existingGrouping.push(columnId)
      groupingGetFns.push(col.columnDef.getGroupingValue)
      groupingPlainKeys.push(getPlainAccessorKey(col))
    }
  }

  const depthCount = existingGrouping.length
  if (!depthCount) {
    return rowModel
  }

  const columnsVersion = getTableColumnsVersion(table)
  const isFlatInput =
    isStockFlatRowModel(rowModel) ||
    rowModel.flatRows.length === rowModel.rows.length
  const protoGetValue = getRowProtoGetValue(table)

  // Single-pass N-level Trie grouping preserving exact insertion order
  // (including numeric-string keys like "10" before "2" via parallel list)
  const root: GroupTrieNode<TFeatures, TData> = {
    k: '',
    rows: [],
    d: makeObjectMap(),
    l: [],
  }
  const sourceRows = rowModel.rows
  const sourceLen = sourceRows.length

  let cur = root
  const step = (
    rawVal: unknown,
    row: Row<TFeatures, TData>,
    hasChild: boolean,
  ) => {
    const key = typeof rawVal === 'string' ? rawVal : String(rawVal)
    const map = cur.m
    let node = map ? map.get(key) : cur.d![key]
    if (!node) {
      const list = cur.l!
      node = {
        k: key,
        rows: [row],
        d: hasChild ? makeObjectMap() : undefined,
        l: hasChild ? [] : undefined,
      }
      if (map) {
        map.set(key, node)
      } else if (list.length === 256) {
        const promoted = new Map<string, GroupTrieNode<TFeatures, TData>>()
        for (let j = 0; j < list.length; j++) {
          const item = list[j]!
          promoted.set(item.k, item)
        }
        promoted.set(key, node)
        cur.m = promoted
        cur.d = undefined
      } else {
        cur.d![key] = node
      }
      list.push(node)
    } else {
      node.rows.push(row)
    }
    cur = node
  }

  const [pk0, pk1, pk2] = groupingPlainKeys
  if (
    depthCount <= 3 &&
    protoGetValue !== undefined &&
    groupingPlainKeys.every((pk, d) => pk !== undefined && !groupingGetFns[d]) &&
    checkPlainRows(sourceRows, columnsVersion, protoGetValue, existingGrouping)
  ) {
    for (let i = 0; i < sourceLen; i++) {
      const row = sourceRows[i]!
      const orig = row.original as Record<string, unknown> | null | undefined
      cur = root
      step(orig?.[pk0!], row, depthCount > 1)
      if (depthCount > 1) step(orig?.[pk1!], row, depthCount > 2)
      if (depthCount > 2) step(orig?.[pk2!], row, false)
    }
  } else {
    for (let i = 0; i < sourceLen; i++) {
      const row = sourceRows[i]!
      cur = root
      for (let d = 0; d < depthCount; d++) {
        const colId = existingGrouping[d]!
        const getGroupingValue = groupingGetFns[d]
        step(
          getGroupingValue
            ? readRowGroupingValue(row, colId, columnsVersion, getGroupingValue)
            : readRowPlainOrCachedValue(
                row,
                colId,
                groupingPlainKeys[d],
                columnsVersion,
                protoGetValue,
              ),
          row,
          d + 1 < depthCount,
        )
      }
    }
  }

  const clonedRowMap = new WeakMap<
    Row<TFeatures, TData>,
    Row<TFeatures, TData>
  >()

  const cloneRowsRecursive = (
    rows: ReadonlyArray<Row<TFeatures, TData>>,
    depth: number,
    parentId: string,
  ): Array<Row<TFeatures, TData>> => {
    const len = rows.length
    const hasFlatFilters = !!getTableFlatRowFilters(table)?.r
    const clonedRows = new Array<Row<TFeatures, TData>>(len)
    for (let i = 0; i < len; i++) {
      const src = rows[i]!
      const cloned = Object.create(Object.getPrototypeOf(src)) as Row<
        TFeatures,
        TData
      >
      copyInstancePropertiesWithoutMemos(cloned, src)
      if (hasFlatFilters) copyLazyRowFilters(cloned, src)
      if (depth !== src.depth) {
        const srcCache = (
          src as { _groupingValuesCache?: Record<string, unknown> }
        )._groupingValuesCache
        if (srcCache) {
          const freshCache = makeObjectMap()
          for (let d = 0; d < depthCount; d++) {
            const colId = existingGrouping[d]!
            if (hasOwn(srcCache, colId)) freshCache[colId] = srcCache[colId]
          }
          ;(
            cloned as { _groupingValuesCache?: Record<string, unknown> }
          )._groupingValuesCache = freshCache
        }
      }
      cloned.depth = depth
      cloned.parentId = parentId
      clonedRowMap.set(src, cloned)
      if (src.subRows.length) {
        cloned.subRows = cloneRowsRecursive(src.subRows, depth + 1, cloned.id)
      }
      clonedRows[i] = cloned
    }
    return clonedRows
  }

  const materializeSubtree = (node: Row<TFeatures, TData>): void => {
    if (getGroupedRowRawRows(node)) {
      void node.subRows
      return
    }
    const children = node.subRows
    for (let i = 0; i < children.length; i++) {
      const child = children[i]!
      if ((child as { groupingColumnId?: string }).groupingColumnId) {
        materializeSubtree(child)
      }
    }
  }

  const resolveClonedRows = (
    groupRow: Row<TFeatures, TData>,
    source: ReadonlyArray<Row<TFeatures, TData>>,
  ): Array<Row<TFeatures, TData>> => {
    materializeSubtree(groupRow)
    return source.map((r) => clonedRowMap.get(r) ?? r)
  }

  const out = {
    rows: [] as Array<Row<TFeatures, TData>>,
  } as RowModel<TFeatures, TData>

  // Materialize only synthetic group rows eagerly; leaf cloning, flatRows,
  // and rowsById stay lazy until first read.
  const buildGroupRows = (
    groupList: ReadonlyArray<GroupTrieNode<TFeatures, TData>>,
    depth: number,
    parentId?: string,
  ): Array<Row<TFeatures, TData>> => {
    const columnId = existingGrouping[depth]!
    const isDeepestGroup = depth === depthCount - 1
    const groupedResult: Array<Row<TFeatures, TData>> = []

    for (let index = 0; index < groupList.length; index++) {
      const node = groupList[index]!
      const groupingValue = node.k
      const groupedRows = node.rows
      const id = parentId
        ? `${parentId}>${columnId}:${groupingValue}`
        : `${columnId}:${groupingValue}`

      let firstLeaf = groupedRows[0]!
      if (!isFlatInput) {
        while (firstLeaf.subRows.length) {
          firstLeaf = firstLeaf.subRows[0]!
        }
      }

      const row = constructRow(
        table,
        id,
        firstLeaf.original,
        index,
        depth,
        undefined,
        parentId,
      ) as Row<TFeatures, TData> & Partial<Row_ColumnGrouping>

      if (isDeepestGroup) {
        setGroupedRowRawRows(row, groupedRows)
      } else {
        row.subRows = buildGroupRows(node.l!, depth + 1, id)
        setGroupedRowClonedResolver(row, () =>
          resolveClonedRows(row, groupedRows),
        )
      }

      const getGroupedValue = function (
        this: Row<TFeatures, TData> & Partial<Row_ColumnGrouping>,
        colId: string,
      ) {
        const curColsVer = getTableColumnsVersion(table)
        const groupingIndex = existingGrouping.indexOf(colId)

        // The active grouping column and ancestor grouping columns expose
        // their inherited grouping values. Columns grouped at deeper
        // levels are still eligible for aggregation here.
        if (groupingIndex !== -1 && groupingIndex <= depth) {
          const thisVc = getValidValuesCache(this, curColsVer)
          if (thisVc && hasOwn(thisVc, colId)) {
            return thisVc[colId]
          }

          const origVc =
            this !== row ? getValidValuesCache(row, curColsVer) : undefined
          if (origVc && hasOwn(origVc, colId)) {
            return origVc[colId]
          }

          if (groupedRows[0]) {
            const val = groupedRows[0].getValue(colId) ?? undefined
            if (!thisVc || (this !== row && thisVc === origVc)) {
              this._valuesCache = thisVc
                ? Object.assign(makeObjectMap(), origVc)
                : makeObjectMap()
            }
            this._valuesCacheVersion = curColsVer
            this._valuesCache[colId] = val
            return val
          }

          return undefined
        }

        const aggHost = this as unknown as {
          _aggregationValuesCache?: Record<string, unknown>
          _agcv?: number
        }
        if (
          aggHost._agcv !== undefined &&
          aggHost._agcv !== curColsVer
        ) {
          aggHost._aggregationValuesCache = undefined
        }
        const aggregationCache = aggHost._aggregationValuesCache
        if (aggregationCache && hasOwn(aggregationCache, colId)) {
          return aggregationCache[colId]
        }

        if (this !== row) {
          const orig = row as unknown as typeof aggHost
          const origCache = orig._aggregationValuesCache
          if (
            origCache &&
            (orig._agcv === undefined || orig._agcv === curColsVer) &&
            hasOwn(origCache, colId)
          ) {
            aggHost._agcv = curColsVer
            return ((aggHost._aggregationValuesCache ??= makeObjectMap())[
              colId
            ] = origCache[colId])
          }
        }

        // rowAggregationFeature provides the executor, so grouping
        // without aggregation never bundles it
        const aggregate = getAggregateColumnValue(table)
        const column = table_getColumn(table, colId) as
          | (Column_Internal<TFeatures, TData, unknown> & {
              getAggregationFns?: unknown
            })
          | undefined
        if (!aggregate || typeof column?.getAggregationFns !== 'function') {
          return undefined
        }

        const rawRows = isDeepestGroup ? getGroupedRowRawRows(row) : undefined
        aggHost._agcv = curColsVer
        return ((aggHost._aggregationValuesCache ??= makeObjectMap())[colId] =
          aggregate({
            subRows: rawRows ? undefined : row.subRows,
            column: column as unknown as Column<TFeatures, TData, unknown>,
            groupingRow: row,
            rows:
              (rawRows as ReadonlyArray<Row<TFeatures, TData>> | undefined) ??
              (isDeepestGroup ? row.subRows : groupedRows),
            uniqueRows: true,
          }))
      }
      markGroupedGetValue(getGroupedValue)
      Object.assign(row, {
        groupingColumnId: columnId,
        groupingValue,
        getValue: getGroupedValue,
      })

      if (isDeepestGroup) {
        defineLazyProp(
          row,
          'subRows',
          () => {
            setGroupedRowRawRows(row, undefined)
            return cloneRowsRecursive(groupedRows, depth + 1, id)
          },
          () => {
            setGroupedRowRawRows(row, undefined)
          },
        )
        defineLazyProp(row, 'leafRows', () =>
          isFlatInput
            ? row.subRows
            : (normalizeUniqueAggregationRows(row.subRows, Infinity) as Array<
                Row<TFeatures, TData>
              >),
        )
      } else {
        defineLazyProp(row, 'leafRows', () =>
          resolveClonedRows(
            row,
            isFlatInput
              ? groupedRows
              : normalizeUniqueAggregationRows(groupedRows, Infinity),
          ),
        )
      }

      groupedResult.push(row)
    }

    return groupedResult
  }

  out.rows = buildGroupRows(root.l!, 0)

  defineLazyProp(out, 'flatRows', () => {
    const flat: Array<Row<TFeatures, TData>> = []
    const collect = (rows: ReadonlyArray<Row<TFeatures, TData>>) => {
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i]!
        flat.push(r)
        if (r.subRows.length) {
          collect(r.subRows)
        }
      }
    }
    collect(out.rows)
    return flat
  })

  defineLazyProp(out, 'rowsById', () => {
    const map = makeObjectMap<Row<TFeatures, TData>>()
    for (const r of out.flatRows) map[r.id] = r
    return map
  })

  return out
}
