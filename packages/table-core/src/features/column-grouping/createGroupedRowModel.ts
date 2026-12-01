import {
  copyInstancePropertiesWithoutMemos,
  flattenBy,
  hasOwn,
  makeObjectMap,
} from '../../utils'
import { getRowPrototype } from '../../core/rows/constructRow'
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
  isStockFn,
  markGroupedGetValue,
  readRowGroupingValue,
  readRowPlainOrCachedValue,
  setGroupedRowClonedResolver,
  setGroupedRowRawRows,
} from '../../core/internalCache'
import {
  aggPlain,
  getTableGroupAggSig,
  isValidAggHost,
  normalizeUniqueAggregationRows,
} from '../row-aggregation/rowAggregationFeature.utils'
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

interface GroupTrieNode<
  TFeatures extends TableFeatures,
  TData extends RowData,
> {
  readonly rows: Array<Row<TFeatures, TData>>
  c: Map<string, GroupTrieNode<TFeatures, TData>> | number
}

type GroupedRowInternal<
  TFeatures extends TableFeatures,
  TData extends RowData,
> = Row<TFeatures, TData> &
  Partial<Row_ColumnGrouping> & {
    _gi: number
    _displayIndexCache: number
    _valuesCacheVersion?: number
  }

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
    let nonPlainCv = 0
    let nonPlainGen = 0
    let customCols: Array<unknown> | undefined

    return createRevisionedRowModelMemo(
      table,
      'columnGroupingFeature',
      'table.getGroupedRowModel',
      (): Array<unknown> => {
        const grouping = table.atoms.grouping?.get()
        const pre = table.getPreGroupedRowModel()
        if (!grouping?.length) return [grouping, pre]
        const cv = getTableColumnsVersion(table)
        if (nonPlainCv && nonPlainCv !== cv) {
          nonPlainCv = 0
          nonPlainGen++
        }
        const cols = isStockFn(table.getColumn)
          ? undefined
          : grouping.map((id) => table.getColumn(id))
        if (
          cols !== customCols &&
          (cols?.length !== customCols?.length ||
            cols!.some((c, i) => c !== customCols![i]))
        ) {
          customCols = cols
          nonPlainGen++
        }
        return [grouping, pre, getTableGroupAggSig(table)[0], nonPlainGen]
      },
      (deps) => deps[1] as RowModel<TFeatures, TData>,
      (deps) => [deps[0]],
      (): RowModel<TFeatures, TData> => {
        nonPlainCv = 0
        const rowModel = table.getPreGroupedRowModel()
        const grouping = table.atoms.grouping?.get()

        if (!rowModel.rows.length || !grouping?.length) {
          return rowModel
        }

        // Resolve existing grouping columns, custom getters, and plain accessor keys once
        const existingGrouping: Array<string> = []
        const groupingGetFns: Array<
          Column_Internal<
            TFeatures,
            TData,
            unknown
          >['columnDef']['getGroupingValue']
        > = []
        const groupingPlainKeys: Array<string | undefined> = []
        for (const columnId of grouping) {
          const col = table.getColumn(columnId) as
            Column_Internal<TFeatures, TData, unknown> | undefined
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
        let isFlatInput = true
        const protoGetValue = getRowProtoGetValue(table)

        // Single-pass N-level Trie grouping preserving exact JS Map insertion order
        const rootMap = new Map<string, GroupTrieNode<TFeatures, TData>>()
        const root: GroupTrieNode<TFeatures, TData> = {
          rows: [],
          c: rootMap,
        }
        const sourceRows = rowModel.rows
        const sourceLen = sourceRows.length
        let rowDgi: Uint16Array | undefined =
          sourceLen >= 1024 ? new Uint16Array(sourceLen) : undefined
        let dgiCount = 0

        let cur = root
        const step = (
          rawVal: unknown,
          row: Row<TFeatures, TData>,
          hasChild: boolean,
          idx: number,
        ) => {
          const key = typeof rawVal === 'string' ? rawVal : String(rawVal)
          const map = cur.c as Map<string, GroupTrieNode<TFeatures, TData>>
          let node = map.get(key)
          if (!node) {
            let c: Map<string, GroupTrieNode<TFeatures, TData>> | number =
              hasChild ? new Map() : -1
            if (!hasChild && rowDgi) {
              if (!isFlatInput || dgiCount >= 4096) rowDgi = undefined
              else rowDgi[idx] = c = dgiCount++
            }
            map.set(key, (node = { rows: [row], c }))
          } else {
            node.rows.push(row)
            if (!hasChild && rowDgi) {
              if (!isFlatInput) rowDgi = undefined
              else rowDgi[idx] = node.c as number
            }
          }
          cur = node
        }

        const [pk0, pk1, pk2] = groupingPlainKeys
        const allPlain =
          protoGetValue !== undefined &&
          groupingPlainKeys.every(
            (pk, d) => pk !== undefined && !groupingGetFns[d],
          ) &&
          checkPlainRows(
            sourceRows,
            columnsVersion,
            protoGetValue,
            existingGrouping,
          ) === 1
        nonPlainCv = allPlain ? 0 : columnsVersion
        if (depthCount <= 3 && allPlain) {
          for (let i = 0; i < sourceLen; i++) {
            const row = sourceRows[i]!
            if (row.subRows.length) isFlatInput = false
            const orig = row.original as
              Record<string, unknown> | null | undefined
            cur = root
            step(orig?.[pk0!], row, depthCount > 1, i)
            if (depthCount > 1) step(orig?.[pk1!], row, depthCount > 2, i)
            if (depthCount > 2) step(orig?.[pk2!], row, false, i)
          }
        } else {
          for (let i = 0; i < sourceLen; i++) {
            const row = sourceRows[i]!
            if (row.subRows.length) isFlatInput = false
            cur = root
            for (let d = 0; d < depthCount; d++) {
              const colId = existingGrouping[d]!
              const getGroupingValue = groupingGetFns[d]
              step(
                getGroupingValue
                  ? readRowGroupingValue(
                      row,
                      colId,
                      columnsVersion,
                      getGroupingValue,
                    )
                  : readRowPlainOrCachedValue(
                      row,
                      colId,
                      groupingPlainKeys[d],
                      columnsVersion,
                      protoGetValue,
                    ),
                row,
                d + 1 < depthCount,
                i,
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
            if (depth !== src.depth && hasOwn(src, '_groupingValuesCache')) {
              const srcCache = (
                src as { _groupingValuesCache?: Record<string, unknown> }
              )._groupingValuesCache
              if (srcCache) {
                const freshCache = makeObjectMap()
                for (const colId of existingGrouping) {
                  if (hasOwn(srcCache, colId))
                    freshCache[colId] = srcCache[colId]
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
              cloned.subRows = cloneRowsRecursive(
                src.subRows,
                depth + 1,
                cloned.id,
              )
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
          for (const child of node.subRows) {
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

        // Flat interleaved [origRow0, groupedRows0, origRow1, groupedRows1, ...]
        // indexed by `row._gi` so cloned group rows resolve canonical originals in O(1)
        // without circular references or per-row WeakMap/closure allocations.
        const groupEntries: Array<unknown> = []
        let linearPlan:
          | readonly [
              ReadonlyArray<Row<TFeatures, TData>>,
              Uint16Array,
              ReadonlyArray<Row<TFeatures, TData>>,
              number,
              Set<string>,
            ]
          | undefined

        const getGroupedValue = function (
          this: GroupedRowInternal<TFeatures, TData>,
          colId: string,
        ) {
          const gid = this._gi
          const origRow = groupEntries[gid] as GroupedRowInternal<
            TFeatures,
            TData
          >
          const groupedRows = groupEntries[gid + 1] as Array<
            Row<TFeatures, TData>
          >
          const isClone = this !== origRow
          const depth = origRow.depth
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

            const origVc = isClone
              ? getValidValuesCache(origRow, curColsVer)
              : undefined
            if (origVc && hasOwn(origVc, colId)) {
              return origVc[colId]
            }

            const val = groupedRows[0]!.getValue(colId) ?? undefined
            if (!thisVc || (isClone && thisVc === origVc)) {
              this._valuesCache = thisVc
                ? Object.assign(makeObjectMap(), origVc)
                : makeObjectMap()
            }
            this._valuesCacheVersion = curColsVer
            this._valuesCache[colId] = val
            return val
          }

          const stockGetCol = isStockFn(table.getColumn)
          const aggHost = this as unknown as {
            _aggregationValuesCache?: Record<string, unknown>
            _agcv?: number
            _agp?: number
          }
          const aggGen = stockGetCol ? getTableGroupAggSig(table)[1] : 0

          if (stockGetCol) {
            if (!isValidAggHost(aggHost, aggGen, curColsVer)) {
              aggHost._aggregationValuesCache = undefined
              aggHost._agp = 0
            }
            const aggCache = aggHost._aggregationValuesCache
            if (aggCache && hasOwn(aggCache, colId)) {
              aggPlain[0] = aggHost._agcv !== undefined && !aggHost._agp
              return aggCache[colId]
            }
          }

          const orig =
            stockGetCol && isClone
              ? (origRow as unknown as typeof aggHost)
              : undefined
          const origCache = orig?._aggregationValuesCache
          let val: unknown
          if (
            orig &&
            origCache &&
            isValidAggHost(orig, aggGen, curColsVer) &&
            hasOwn(origCache, colId)
          ) {
            val = origCache[colId]
            aggPlain[0] = orig._agcv !== undefined && !orig._agp
          } else {
            // rowAggregationFeature provides the executor, so grouping
            // without aggregation never bundles it
            const aggregate = getAggregateColumnValue(table)
            const column = table.getColumn(colId) as
              | (Column_Internal<TFeatures, TData, unknown> & {
                  getAggregationFns?: unknown
                })
              | undefined
            if (!aggregate || typeof column?.getAggregationFns !== 'function') {
              aggPlain[0] = false
              return undefined
            }

            const isDeepestGroup = depth === depthCount - 1
            const rawRows = isDeepestGroup
              ? getGroupedRowRawRows(origRow)
              : undefined
            val = aggregate({
              subRows: rawRows ? undefined : origRow.subRows,
              column: column as unknown as Column<TFeatures, TData, unknown>,
              groupingRow: origRow,
              rows:
                (rawRows as ReadonlyArray<Row<TFeatures, TData>> | undefined) ??
                (isDeepestGroup ? origRow.subRows : groupedRows),
              uniqueRows: true,
              linearPlan: groupingIndex < 0 ? linearPlan : undefined,
            })
          }
          if (!stockGetCol) {
            aggPlain[0] = false
            return val
          }
          if (
            !aggPlain[0] ||
            (aggHost._agcv === undefined && aggHost._aggregationValuesCache)
          ) {
            aggHost._agp = curColsVer
          }
          aggHost._agcv = aggGen
          return ((aggHost._aggregationValuesCache ??= makeObjectMap())[colId] =
            val)
        }
        markGroupedGetValue(getGroupedValue)

        const groupedRowProto = Object.create(getRowPrototype(table)) as {
          getValue: typeof getGroupedValue
        }
        groupedRowProto.getValue = getGroupedValue
        defineLazyProp<
          Array<Row<TFeatures, TData>>,
          GroupedRowInternal<TFeatures, TData>
        >(groupedRowProto, 'leafRows', (self) => {
          const gid = self._gi
          const origRow = groupEntries[gid] as GroupedRowInternal<
            TFeatures,
            TData
          >
          if (self !== origRow) {
            return (
              origRow as GroupedRowInternal<TFeatures, TData> & {
                leafRows: Array<Row<TFeatures, TData>>
              }
            ).leafRows
          }
          const isDeepestGroup = origRow.depth === depthCount - 1
          const src = isDeepestGroup
            ? origRow.subRows
            : (groupEntries[gid + 1] as Array<Row<TFeatures, TData>>)
          const leaves = isFlatInput
            ? src
            : normalizeUniqueAggregationRows(src, Infinity)
          return isDeepestGroup
            ? (leaves as Array<Row<TFeatures, TData>>)
            : resolveClonedRows(origRow, leaves)
        })

        const deepestGroupProto = Object.create(groupedRowProto) as object
        defineLazyProp<
          Array<Row<TFeatures, TData>>,
          GroupedRowInternal<TFeatures, TData>
        >(
          deepestGroupProto,
          'subRows',
          (self) => {
            const gid = self._gi
            const origRow = groupEntries[gid] as GroupedRowInternal<
              TFeatures,
              TData
            >
            if (self !== origRow) return origRow.subRows
            setGroupedRowRawRows(origRow, undefined)
            return cloneRowsRecursive(
              groupEntries[gid + 1] as Array<Row<TFeatures, TData>>,
              origRow.depth + 1,
              origRow.id,
            )
          },
          (self) => {
            if (self === groupEntries[self._gi]) {
              setGroupedRowRawRows(self, undefined)
            }
          },
        )

        const initFns = table._rowInstanceInitFns
        const deepestGroups =
          rowDgi && dgiCount > 1
            ? new Array<Row<TFeatures, TData>>(dgiCount)
            : undefined

        // Materialize only synthetic group rows eagerly; leaf cloning, flatRows,
        // and rowsById stay lazy until first read.
        const buildGroupRows = (
          groupMap: Map<string, GroupTrieNode<TFeatures, TData>>,
          depth: number,
          parentId?: string,
        ): Array<Row<TFeatures, TData>> => {
          const columnId = existingGrouping[depth]!
          const isDeepestGroup = depth === depthCount - 1
          const rowProto = isDeepestGroup ? deepestGroupProto : groupedRowProto
          const groupedResult = new Array<Row<TFeatures, TData>>(groupMap.size)
          let index = 0

          for (const [groupingValue, node] of groupMap) {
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

            const row = Object.create(rowProto) as GroupedRowInternal<
              TFeatures,
              TData
            >
            row._displayIndexCache = -1
            row._valuesCacheVersion = columnsVersion
            row._gi = groupEntries.length
            row.depth = depth
            row.id = id
            row.index = index
            row.original = firstLeaf.original
            row.parentId = parentId
            row.groupingColumnId = columnId
            row.groupingValue = groupingValue
            groupEntries.push(row, groupedRows)

            if (isDeepestGroup) {
              setGroupedRowRawRows(row, groupedRows)
              if (deepestGroups) deepestGroups[node.c as number] = row
            } else {
              row.subRows = buildGroupRows(
                node.c as Map<string, GroupTrieNode<TFeatures, TData>>,
                depth + 1,
                id,
              )
              setGroupedRowClonedResolver(row, () =>
                resolveClonedRows(row, groupedRows),
              )
            }

            for (const fn of initFns) fn(row)

            groupedResult[index++] = row
          }

          return groupedResult
        }

        const out = {
          rows: buildGroupRows(rootMap, 0),
        } as RowModel<TFeatures, TData>
        if (deepestGroups) {
          linearPlan = [
            sourceRows,
            rowDgi!,
            deepestGroups,
            rootMap.size,
            new Set(),
          ]
        }

        defineLazyProp(out, 'flatRows', () =>
          flattenBy(out.rows, (r) => r.subRows),
        )

        defineLazyProp(out, 'rowsById', () => {
          const map = makeObjectMap<Row<TFeatures, TData>>()
          for (const r of out.flatRows) map[r.id] = r
          return map
        })

        return out
      },
      () => {
        autoResetExpanded(table)
        autoResetPageIndex(table)
      },
    )
  }
}
