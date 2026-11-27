import {
  copyInstancePropertiesWithoutMemos,
  hasOwn,
  makeObjectMap,
  tableMemo,
} from '../../utils'
import { constructRow } from '../../core/rows/constructRow'
import { table_getColumn } from '../../core/columns/coreColumnsFeature.utils'
import {
  createRowModelRevision,
  getRowModelRevision,
  getTableColumnsVersion,
  setRowModelRevision,
} from '../../core/internalCache'
import { normalizeUniqueAggregationRows } from '../row-aggregation/rowAggregationFeature.utils'
import {
  autoResetExpanded,
  autoResetPageIndex,
  getAggregateColumnValue,
} from '../../core/featureStubs'
import type { Row_ColumnGrouping } from './columnGroupingFeature.types'
import type { Column_Internal } from '../../types/Column'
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
    let hasRun = false
    let pendingAutoReset = false
    let outputRevision = 0
    let prevUpstreamKey: unknown
    let prevGrouping: unknown

    return tableMemo({
      feature: 'columnGroupingFeature',
      table,
      fnName: 'table.getGroupedRowModel',
      memoDeps: () => [
        table.atoms.grouping?.get(),
        table.getPreGroupedRowModel(),
        table.options.columns,
        table.options.defaultColumn,
      ],
      fn: (grouping, preGroupedRowModel) => {
        const upstreamKey =
          getRowModelRevision(preGroupedRowModel) ?? preGroupedRowModel
        // The first computation is not a change; auto-resets fire only once
        // a previously observed grouping or pre-grouped row model differs.
        const rowInputsChanged =
          hasRun &&
          (grouping !== prevGrouping || upstreamKey !== prevUpstreamKey)

        const rowModel = _createGroupedRowModel(table)

        prevGrouping = grouping
        prevUpstreamKey = upstreamKey
        hasRun = true

        // Column definitions participate in grouped-row computation (for
        // grouping and aggregation metadata), but changing only their
        // reference preserves the causal revision so downstream stages do not
        // falsely reset pagination or expansion.
        if (rowModel !== preGroupedRowModel) {
          if (!outputRevision || rowInputsChanged) {
            outputRevision = createRowModelRevision(rowModel)
          } else {
            setRowModelRevision(rowModel, outputRevision)
          }
        }
        if (rowInputsChanged) {
          pendingAutoReset = true
        }
        return rowModel
      },
      onAfterUpdate: () => {
        if (pendingAutoReset) {
          pendingAutoReset = false
          autoResetExpanded(table)
          autoResetPageIndex(table)
        }
      },
    })
  }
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

  // Filter the grouping list down to columns that exist
  const existingGrouping = grouping.filter((columnId) =>
    table_getColumn(table, columnId),
  )

  if (!existingGrouping.length) {
    return rowModel
  }

  const groupedFlatRows: Array<Row<TFeatures, TData>> &
    Partial<Row_ColumnGrouping> = []
  const groupedRowsById = makeObjectMap<Row<TFeatures, TData>>()

  // Recursively group the data
  const groupUpRecursively = (
    rows: Array<Row<TFeatures, TData>>,
    depth = 0,
    parentId?: string,
  ) => {
    // Grouping depth has been met
    // Clone rows before assigning grouped depth and parentId so upstream
    // core/filtered row models are never mutated in place.
    if (depth >= existingGrouping.length) {
      return rows.map((row) => {
        const cloned = Object.create(Object.getPrototypeOf(row)) as Row<
          TFeatures,
          TData
        >
        copyInstancePropertiesWithoutMemos(cloned, row)
        cloned.depth = depth
        cloned.parentId = parentId

        groupedFlatRows.push(cloned)
        groupedRowsById[cloned.id] = cloned

        if (row.subRows.length) {
          cloned.subRows = groupUpRecursively(row.subRows, depth + 1, cloned.id)
        }

        return cloned
      })
    }

    const columnId = existingGrouping[depth] as string

    // Group the rows together for this level
    const rowGroupsMap = groupBy(table, rows, columnId)

    // Perform aggregations for each group
    const aggregatedGroupedRows = Array.from(rowGroupsMap.entries()).map(
      ([groupingValue, groupedRows], index) => {
        let id = `${columnId}:${groupingValue}`
        id = parentId ? `${parentId}>${id}` : id

        // Reserve this group's position before its descendants are built.
        const flatIndex = groupedFlatRows.length
        groupedFlatRows.push(undefined as unknown as Row<TFeatures, TData>)

        // First, Recurse to group sub rows before aggregation
        const subRows = groupUpRecursively(groupedRows, depth + 1, id)

        // Rows produced by groupBy are disjoint members of the pre-grouped
        // row tree, so the duplicate-id guard is unnecessary; flat groups
        // reuse the partition array as-is.
        const leafRows = normalizeUniqueAggregationRows(
          groupedRows,
          Infinity,
        ) as Array<Row<TFeatures, TData>>

        const row = constructRow(
          table,
          id,
          leafRows[0]!.original,
          index,
          depth,
          undefined,
          parentId,
        ) as Row<TFeatures, TData> & Partial<Row_ColumnGrouping>

        Object.assign(row, {
          groupingColumnId: columnId,
          groupingValue,
          subRows,
          leafRows,
          getValue(
            this: Row<TFeatures, TData> & Partial<Row_ColumnGrouping>,
            colId: string,
          ) {
            const groupingIndex = existingGrouping.indexOf(colId)

            // The active grouping column and ancestor grouping columns expose
            // their inherited grouping values. Columns grouped at deeper
            // levels are still eligible for aggregation here.
            if (groupingIndex !== -1 && groupingIndex <= depth) {
              if (hasOwn(this._valuesCache, colId)) {
                return this._valuesCache[colId]
              }

              if (groupedRows[0]) {
                this._valuesCache[colId] =
                  groupedRows[0].getValue(colId) ?? undefined
              }

              return this._valuesCache[colId]
            }

            const aggregationCache = (this as any)._aggregationValuesCache as
              Record<string, unknown> | undefined
            if (aggregationCache && hasOwn(aggregationCache, colId)) {
              return aggregationCache[colId]
            }

            // rowAggregationFeature provides the executor, so grouping
            // without aggregation never bundles it
            const aggregate = getAggregateColumnValue(table)
            const column = table.getColumn(colId) as any
            if (!aggregate || typeof column?.getAggregationFns !== 'function') {
              return undefined
            }

            const cache = ((this as any)._aggregationValuesCache ??=
              makeObjectMap())
            cache[colId] = aggregate({
              subRows: this.subRows,
              column,
              groupingRow: this,
              rows: groupedRows,
              uniqueRows: true,
            })
            return cache[colId]
          },
        })

        groupedFlatRows[flatIndex] = row
        groupedRowsById[id] = row

        return row
      },
    )

    return aggregatedGroupedRows
  }

  const groupedRows = groupUpRecursively(rowModel.rows, 0)

  return {
    rows: groupedRows,
    flatRows: groupedFlatRows,
    rowsById: groupedRowsById,
  }
}

function groupBy<TFeatures extends TableFeatures, TData extends RowData = any>(
  table: Table_Internal<TFeatures, TData>,
  rows: Array<Row<TFeatures, TData>>,
  columnId: string,
) {
  const groupMap = new Map<any, Array<Row<TFeatures, TData>>>()

  // Resolve the column once instead of per row: `table.getColumn` goes
  // through the memoized-API dispatcher, which is far too expensive to sit
  // inside this per-row loop. The branches below mirror
  // `row_getGroupingValue`'s caching contract exactly.
  const columnsVersion = getTableColumnsVersion(table)
  const column = table_getColumn(table, columnId) as
    Column_Internal<TFeatures, TData, unknown> | undefined
  const getGroupingValue = column?.columnDef.getGroupingValue

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]! as Row<TFeatures, TData> & Partial<Row_ColumnGrouping>
    let groupingValue
    if (getGroupingValue) {
      let cache = row._groupingValuesCache
      if (cache) {
        if (row._groupingValuesCacheVersion !== columnsVersion) {
          if (row._groupingValuesCacheVersion !== undefined) {
            cache = row._groupingValuesCache = makeObjectMap()
          }
          row._groupingValuesCacheVersion = columnsVersion
        }
        if (hasOwn(cache, columnId)) {
          groupingValue = cache[columnId]
        } else {
          groupingValue = cache[columnId] = getGroupingValue(
            row.original,
            row.index,
            row,
          )
        }
      } else {
        groupingValue = getGroupingValue(row.original, row.index, row)
      }
    } else {
      groupingValue = row.getValue(columnId)
    }

    const resKey = `${groupingValue}`
    const previous = groupMap.get(resKey)
    if (!previous) {
      groupMap.set(resKey, [row])
    } else {
      previous.push(row)
    }
  }

  return groupMap
}
