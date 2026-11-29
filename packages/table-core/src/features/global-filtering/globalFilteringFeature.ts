import {
  assignPrototypeAPIs,
  assignTableAPIs,
  makeStateUpdater,
} from '../../utils'
import {
  defineLazyRowColumnFilters,
  getPlainAccessorKey,
  getRowProtoGetValue,
  getTableColumnsVersion,
  isStockFlatRowModel,
  readRowPlainOrCachedValue,
} from '../../core/internalCache'
import {
  column_getCanGlobalFilter,
  table_getGlobalAutoFilterFn,
  table_getGlobalFilterFn,
  table_resetGlobalFilter,
  table_setGlobalFilter,
} from './globalFilteringFeature.utils'
import type { TableFeature } from '../../types/TableFeatures'

const defaultCanGlobalFilterCache = /* @__PURE__ */ new WeakMap<
  object,
  WeakMap<object, boolean>
>()

/**
 * Feature that adds global filtering state, defaults, and global filter APIs.
 */
export const globalFilteringFeature: TableFeature = {
  getInitialState: (initialState) => {
    return {
      globalFilter: undefined,
      ...initialState,
    }
  },

  getDefaultTableOptions: (table) => {
    return {
      onGlobalFilterChange: makeStateUpdater('globalFilter', table),
      globalFilterFn: 'auto',
      getColumnCanGlobalFilter: (column) => {
        if (
          'enableGlobalFilter' in column.columnDef &&
          column.columnDef.enableGlobalFilter === true
        ) {
          return true
        }

        if (!column.accessorFn) {
          return false
        }

        const coreRowModel = table.getCoreRowModel()
        let colCache = defaultCanGlobalFilterCache.get(coreRowModel)
        const cached = colCache?.get(column)
        if (cached !== undefined) {
          return cached
        }

        const flatRows = isStockFlatRowModel(coreRowModel)
          ? coreRowModel.rows
          : coreRowModel.flatRows
        const columnId = column.id
        const columnsVersion = getTableColumnsVersion(table)
        const plainKey = getPlainAccessorKey(column)
        const protoGetValue = getRowProtoGetValue(table)

        let result = false
        for (let i = 0; i < flatRows.length; i++) {
          const value = readRowPlainOrCachedValue(
            flatRows[i]!,
            columnId,
            plainKey,
            columnsVersion,
            protoGetValue,
          )

          if (value != null) {
            result = typeof value === 'string' || typeof value === 'number'
            break
          }
        }

        if (!colCache) {
          colCache = new WeakMap<object, boolean>()
          defaultCanGlobalFilterCache.set(coreRowModel, colCache)
        }
        colCache.set(column, result)
        return result
      },
    }
  },

  assignColumnPrototype: (prototype, table) => {
    assignPrototypeAPIs('globalFilteringFeature', prototype, table, {
      column_getCanGlobalFilter: {
        fn: (column) => column_getCanGlobalFilter(column),
      },
    })
  },

  assignRowPrototype: (prototype, table) => {
    defineLazyRowColumnFilters(prototype, table)
  },

  constructTableAPIs: (table) => {
    assignTableAPIs('globalFilteringFeature', table, {
      table_getGlobalAutoFilterFn: {
        fn: () => table_getGlobalAutoFilterFn(),
      },
      table_getGlobalFilterFn: {
        fn: () => table_getGlobalFilterFn(table),
      },
      table_setGlobalFilter: {
        fn: (updater) => table_setGlobalFilter(table, updater),
      },
      table_resetGlobalFilter: {
        fn: (defaultState) => table_resetGlobalFilter(table, defaultState),
      },
    })
  },
}
