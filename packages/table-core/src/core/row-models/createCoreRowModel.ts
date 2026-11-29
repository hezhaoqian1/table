import { constructRowFast, getRowPrototype } from '../rows/constructRow'
import { makeObjectMap, skipFirstRun, tableMemo } from '../../utils'
import {
  createRowModelRevision,
  defineLazyProp,
  getTableColumnsVersion,
  isStockFn,
  markStockFlatRowModel,
} from '../internalCache'
import {
  autoResetCellSelection,
  autoResetExpanded,
  autoResetPageIndex,
  autoResetSorting,
} from '../featureStubs'
import type { Table_Internal } from '../../types/Table'
import type { RowModel } from './coreRowModelsFeature.types'
import type { TableFeatures } from '../../types/TableFeatures'
import type { Row } from '../../types/Row'
import type { RowData } from '../../types/type-utils'

/**
 * Creates a memoized core row model factory.
 *
 * The factory reads the relevant table state atoms and options, then returns a row model function used by the table row-model pipeline.
 */
export function createCoreRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(): (
  table: Table_Internal<TFeatures, TData>,
) => () => RowModel<TFeatures, TData> {
  return (table) => {
    return tableMemo({
      feature: 'coreRowModelsFeature',
      table,
      fnName: 'table.getCoreRowModel',
      memoDeps: () => [table.options.data],
      fn: () => {
        const rowModel = _createCoreRowModel(table, table.options.data)
        createRowModelRevision(rowModel)
        return rowModel
      },
      onAfterUpdate: skipFirstRun(() => {
        autoResetExpanded(table)
        autoResetPageIndex(table)
        autoResetSorting(table)
        autoResetCellSelection(table)
      }),
    })
  }
}

function _createCoreRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  data: ReadonlyArray<TData>,
): RowModel<TFeatures, TData> {
  const rowPrototype = data.length ? getRowPrototype(table) : null
  const columnsVersion = getTableColumnsVersion(table)
  const initFns = table._rowInstanceInitFns
  const getSubRows = table.options.getSubRows
  const fastDefaultId =
    !getSubRows && !table.options.getRowId && isStockFn(table.getRowId)
  const flatRows = getSubRows ? ([] as Array<Row<TFeatures, TData>>) : undefined

  const accessRows = (
    originalRows: ReadonlyArray<TData>,
    depth = 0,
    parentRow?: Row<TFeatures, TData>,
  ): Array<Row<TFeatures, TData>> => {
    const count = originalRows.length
    const out = new Array<Row<TFeatures, TData>>(count)

    for (let i = 0; i < count; i++) {
      const orig = originalRows[i]!
      const row = constructRowFast<TFeatures, TData>(
        rowPrototype!,
        columnsVersion,
        initFns,
        fastDefaultId ? String(i) : table.getRowId(orig, i, parentRow),
        orig,
        i,
        depth,
        undefined,
        parentRow?.id,
      )
      out[i] = row
      if (getSubRows) {
        flatRows!.push(row)
        const sub = getSubRows(orig, i)
        row.originalSubRows = sub
        if (sub?.length) row.subRows = accessRows(sub, depth + 1, row)
      }
    }

    return out
  }

  const rows = accessRows(data)
  const rowModel = (flatRows ? { rows, flatRows } : { rows }) as RowModel<
    TFeatures,
    TData
  >
  if (!flatRows) {
    defineLazyProp(rowModel, 'flatRows', () => rows.slice())
  }
  defineLazyProp(rowModel, 'rowsById', () => {
    const src = flatRows ?? rows
    const map = makeObjectMap<Row<TFeatures, TData>>()
    for (let i = 0; i < src.length; i++) {
      const row = src[i]!
      map[row.id] = row
    }
    return map
  })
  if (!getSubRows) {
    markStockFlatRowModel(rowModel, fastDefaultId)
  }
  return rowModel
}
