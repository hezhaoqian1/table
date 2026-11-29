import {
  copyInstancePropertiesWithoutMemos,
  hasOwn,
  makeObjectMap,
} from '../../utils'
import { constructRow } from '../../core/rows/constructRow'
import { table_getColumn } from '../../core/columns/coreColumnsFeature.utils'
import {
  copyLazyRowFilters,
  createRevisionedRowModelMemo,
  defineLazyProp,
  getGroupedRowRawRows,
  getOwnValuesCache,
  getPlainAccessorKey,
  getRowProtoGetValue,
  getTableColumnsVersion,
  getTableFlatRowFilters,
  isRowValuesCacheValid,
  isStockFlatRowModel,
  markGroupedGetValue,
  readRowGroupingValue,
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
  readonly rows: Array<Row<TFeatures, TData>>
  children?: Map<string, GroupTrieNode<TFeatures, TData>>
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

  // Single-pass N-level Trie grouping preserving exact JS Map insertion order
  const rootMap = new Map<string, GroupTrieNode<TFeatures, TData>>()
  const sourceRows = rowModel.rows
  const sourceLen = sourceRows.length

  const [pk0, pk1, pk2] = groupingPlainKeys
  for (let i = 0; i < sourceLen; i++) {
    const row = sourceRows[i]! as Row<TFeatures, TData> &
      Partial<Row_ColumnGrouping>
    const isPlainRow =
      protoGetValue !== undefined && row.getValue === protoGetValue
    const vc =
      isPlainRow &&
      hasOwn(row, '_valuesCache') &&
      isRowValuesCacheValid(row, columnsVersion)
        ? getOwnValuesCache(row)
        : undefined
    const orig = isPlainRow
      ? (row.original as Record<string, unknown> | null | undefined)
      : undefined
    let currentMap = rootMap
    for (let d = 0; d < depthCount; d++) {
      const colId = existingGrouping[d]!
      const getGroupingValue = groupingGetFns[d]
      const pk = groupingPlainKeys[d]
      const groupingValue = getGroupingValue
        ? readRowGroupingValue(row, colId, columnsVersion, getGroupingValue)
        : isPlainRow && pk !== undefined
          ? vc && hasOwn(vc, colId)
            ? vc[colId]
            : orig != null
              ? d === 0
                ? orig[pk0!]
                : d === 1
                  ? orig[pk1!]
                  : d === 2
                    ? orig[pk2!]
                    : orig[pk]
              : undefined
          : row.getValue(colId)

      const resKey =
        typeof groupingValue === 'string'
          ? groupingValue
          : String(groupingValue)
      let node = currentMap.get(resKey)
      if (!node) {
        node = { rows: [row] }
        currentMap.set(resKey, node)
      } else {
        node.rows.push(row)
      }
      if (d + 1 < depthCount) {
        currentMap = node.children ??= new Map()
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
    const hasFlatFilters = Boolean(getTableFlatRowFilters(table)?.r)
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
    const len = source.length
    const resolved = new Array<Row<TFeatures, TData>>(len)
    for (let i = 0; i < len; i++) {
      const r = source[i]!
      resolved[i] = clonedRowMap.get(r) ?? r
    }
    return resolved
  }

  const out = {
    rows: [] as Array<Row<TFeatures, TData>>,
  } as RowModel<TFeatures, TData>

  // Materialize only synthetic group rows eagerly; leaf cloning, flatRows,
  // and rowsById stay lazy until first read.
  const buildGroupRows = (
    groupMap: Map<string, GroupTrieNode<TFeatures, TData>>,
    depth: number,
    parentId?: string,
  ): Array<Row<TFeatures, TData>> => {
    const columnId = existingGrouping[depth]!
    const isDeepestGroup = depth === depthCount - 1
    const groupedResult: Array<Row<TFeatures, TData>> = []
    let index = 0

    for (const [groupingValue, node] of groupMap) {
      const groupedRows = node.rows
      let id = `${columnId}:${groupingValue}`
      id = parentId ? `${parentId}>${id}` : id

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
        index++,
        depth,
        undefined,
        parentId,
      ) as Row<TFeatures, TData> & Partial<Row_ColumnGrouping>

      if (isDeepestGroup) {
        setGroupedRowRawRows(row, groupedRows)
      } else {
        row.subRows = buildGroupRows(node.children!, depth + 1, id)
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
          const thisValid = isRowValuesCacheValid(this, curColsVer)
          const thisVc = thisValid ? getOwnValuesCache(this) : undefined
          if (thisVc && hasOwn(thisVc, colId)) {
            return thisVc[colId]
          }

          const origVc =
            this !== row && isRowValuesCacheValid(row, curColsVer)
              ? getOwnValuesCache(row)
              : undefined
          if (origVc && hasOwn(origVc, colId)) {
            return origVc[colId]
          }

          if (groupedRows[0]) {
            const val = groupedRows[0].getValue(colId) ?? undefined
            if (!thisValid || (this !== row && thisVc === origVc)) {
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
          _aggregationValuesCacheVersion?: number
        }
        if (
          aggHost._aggregationValuesCacheVersion !== undefined &&
          aggHost._aggregationValuesCacheVersion !== curColsVer
        ) {
          aggHost._aggregationValuesCache = undefined
        }
        const aggregationCache = aggHost._aggregationValuesCache
        if (aggregationCache && hasOwn(aggregationCache, colId)) {
          return aggregationCache[colId]
        }

        if (this !== row) {
          const orig = row as unknown as typeof aggHost
          if (
            orig._aggregationValuesCache &&
            (orig._aggregationValuesCacheVersion === undefined ||
              orig._aggregationValuesCacheVersion === curColsVer) &&
            hasOwn(orig._aggregationValuesCache, colId)
          ) {
            const val = orig._aggregationValuesCache[colId]
            aggHost._aggregationValuesCacheVersion = curColsVer
            return ((aggHost._aggregationValuesCache ??= makeObjectMap())[
              colId
            ] = val)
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
        aggHost._aggregationValuesCacheVersion = curColsVer
        const cache = (aggHost._aggregationValuesCache ??= makeObjectMap())
        cache[colId] = aggregate({
          subRows: rawRows ? undefined : row.subRows,
          column: column as unknown as Column<TFeatures, TData, unknown>,
          groupingRow: row,
          rows: rawRows
            ? (rawRows as ReadonlyArray<Row<TFeatures, TData>>)
            : isDeepestGroup
              ? row.subRows
              : groupedRows,
          uniqueRows: true,
        })
        return cache[colId]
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

  out.rows = buildGroupRows(rootMap, 0)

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
    const flat = out.flatRows
    const map = makeObjectMap<Row<TFeatures, TData>>()
    for (let i = 0; i < flat.length; i++) {
      const r = flat[i]!
      map[r.id] = r
    }
    return map
  })

  return out
}
