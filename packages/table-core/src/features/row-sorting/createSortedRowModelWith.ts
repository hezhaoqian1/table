import { flattenBy, makeObjectMap } from '../../utils'
import { autoResetPageIndex } from '../../core/featureStubs'
import {
  cloneRowObject,
  copyObjectMap,
  createLazyRowModel,
  createRevisionedRowModelMemo,
  defineLazyProp,
  getColAccessorKey,
  getGroupedRowRawRows,
  getPlainAccessorKey,
  getRawOrSubRows,
  getRowProtoGetValue,
  getTableColumnsVersion,
  indexRowsById,
  isGroupedGetValue,
  readRowPlainOrCachedValue,
  setGroupedRowRawRows,
} from '../../core/internalCache'
import { SORT_FN_KIND } from './sortFnKind'
import { column_getCanSort, column_getSortFn } from './rowSortingFeature.utils'
import type { BuiltInSortFnKind, CreatedSortFnMeta } from './sortFnKind'
import type { Column_Internal } from '../../types/Column'
import type { TableFeatures } from '../../types/TableFeatures'
import type { RowModel } from '../../core/row-models/coreRowModelsFeature.types'
import type { Table, Table_Internal } from '../../types/Table'
import type { Row } from '../../types/Row'
import type { SortFn, SortFnDef } from './rowSortingFeature.types'
import type { RowData, TransformDataValueFn } from '../../types/type-utils'

const UNDEFINED_KEY = /* @__PURE__ */ Symbol()
const UNRESOLVED_KEY = /* @__PURE__ */ Symbol()

/**
 * Module-private resolved sort spec tuple:
 * `[id, pk, dir, uo, fn, bk, lc, s, r]`.
 */
export type ResolvedSortEntry<
  TFeatures extends TableFeatures,
  TData extends RowData,
> = readonly [
  string,
  string | undefined,
  1 | -1,
  number,
  SortFn<TFeatures, TData>,
  BuiltInSortFnKind | undefined,
  boolean,
  SortFnDef<TFeatures, TData>['sort'] | undefined,
  TransformDataValueFn | undefined,
]

type FastFlatSortFn = <
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  rows: Array<Row<TFeatures, TData>>,
  resolvedSorting: ReadonlyArray<ResolvedSortEntry<TFeatures, TData>>,
  columnsVersion: number,
  protoGetValue: unknown,
) => Array<Row<TFeatures, TData>> | undefined

export function encodeFloat64Key(
  dv: DataView,
  num: number,
  nKeys: Uint32Array<ArrayBuffer>,
  idx: number,
): number {
  dv.setFloat64(0, num || 0)
  const hi = dv.getUint32(0)
  const mask = hi >> 31
  nKeys[idx] = (dv.getUint32(4) ^ mask) >>> 0
  return (hi ^ (mask | 0x80000000)) >>> 0
}

function resolveKeyValue<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  row: Row<TFeatures, TData>,
  entry: ResolvedSortEntry<TFeatures, TData>,
  columnsVersion: number,
  protoGetValue: unknown,
): unknown {
  const raw = readRowPlainOrCachedValue(
    row,
    entry[0],
    entry[1],
    columnsVersion,
    protoGetValue,
  )
  if (entry[3] !== 0 && raw === undefined) return UNDEFINED_KEY
  if (!entry[7]) return 0
  return entry[8] ? entry[8](raw) : raw
}

export function createSortedRowModelWith<
  TFeatures extends TableFeatures,
  TData extends RowData = any,
>(
  fastFlatSort: FastFlatSortFn,
): (table: Table<TFeatures, TData>) => () => RowModel<TFeatures, TData> {
  return (_table) => {
    const table = _table as unknown as Table_Internal<TFeatures, TData>
    return createRevisionedRowModelMemo(
      table,
      'rowSortingFeature',
      'table.getSortedRowModel',
      () => {
        const sorting = table.atoms.sorting?.get()
        const pre = table.getPreSortedRowModel()
        if (!sorting?.length) return [sorting, pre]
        const deps: Array<unknown> = [sorting, pre, table.options.enableSorting]
        for (let i = 0; i < sorting.length; i++) {
          const col = table.getColumn(sorting[i]!.id)
          if (col && column_getCanSort(col)) {
            const def = col.columnDef as {
              invertSorting?: unknown
              sortUndefined?: unknown
              sortFn?: unknown
              meta?: unknown
            }
            deps.push(
              col.id,
              getColAccessorKey(col),
              def.invertSorting,
              def.sortUndefined,
              def.sortFn,
              def.meta,
            )
          }
        }
        return deps
      },
      (deps) => deps[1] as RowModel<TFeatures, TData>,
      (deps) => {
        const pre = deps[1] as RowModel<TFeatures, TData>
        return pre.rows.length && isGroupedGetValue(pre.rows[0]!.getValue)
          ? [deps[0], deps.length, ...deps.slice(2)]
          : [deps[0], deps[2]]
      },
      (): RowModel<TFeatures, TData> => {
        const preSortedRowModel = table.getPreSortedRowModel()
        const sorting = table.atoms.sorting?.get()

        if (!preSortedRowModel.rows.length || !sorting?.length) {
          return preSortedRowModel
        }

        // Resolve valid sortable columns and precompute sort metadata in one pass
        const resolvedSorting: Array<ResolvedSortEntry<TFeatures, TData>> = []

        for (let i = 0; i < sorting.length; i++) {
          const sortEntry = sorting[i]!
          const column: Column_Internal<TFeatures, TData> | undefined =
            table.getColumn(sortEntry.id)
          if (!column || !column_getCanSort(column)) {
            continue
          }

          const direction: 1 | -1 =
            !!sortEntry.desc !== !!column.columnDef.invertSorting ? -1 : 1
          const sortUndefined = column.columnDef.sortUndefined
          const undefOrder = !sortUndefined
            ? 0
            : sortUndefined === 'first'
              ? -1
              : sortUndefined === 'last'
                ? 1
                : sortUndefined * direction

          const sortFn = column_getSortFn(column)
          const createdSortFn = sortFn as SortFn<TFeatures, TData> &
            Partial<SortFnDef<TFeatures, TData>> & {
              [SORT_FN_KIND]?: CreatedSortFnMeta
            }
          const meta = createdSortFn[SORT_FN_KIND]
          const sort =
            meta && typeof createdSortFn.sort === 'function'
              ? createdSortFn.sort
              : undefined
          const resolveDataValue = sort
            ? createdSortFn.resolveDataValue
            : undefined
          const builtInKind: BuiltInSortFnKind | undefined =
            sort &&
            meta!.kind &&
            sort === meta!.sort &&
            resolveDataValue === meta!.resolveDataValue
              ? meta!.kind
              : undefined
          resolvedSorting.push([
            sortEntry.id,
            getPlainAccessorKey(column),
            direction,
            undefOrder,
            sortFn,
            builtInKind,
            !!(builtInKind && meta!.lowerCase),
            sort,
            resolveDataValue,
          ])
        }

        if (!resolvedSorting.length) {
          return preSortedRowModel
        }

        let columnsVersion = getTableColumnsVersion(table)
        const protoGetValue = getRowProtoGetValue(table)
        const sortCount = resolvedSorting.length
        const col0 = resolvedSorting[0]!
        const col0NeedsKeys = Boolean(col0[7] || col0[3] !== 0)

        const sortedFlatRows: Array<Row<TFeatures, TData>> = []
        let clonedOverrides: Record<string, Row<TFeatures, TData>> | undefined
        let hasLazy = false
        let lazyProtos: WeakMap<object, object> | undefined
        let lazySrc: WeakMap<object, Row<TFeatures, TData>> | undefined

        const clearLazy = (self: object) => {
          setGroupedRowRawRows(self, undefined)
          lazySrc?.delete(self)
        }

        const cloneDeferred = (
          row: Row<TFeatures, TData>,
          raw: ReadonlyArray<unknown>,
        ): Row<TFeatures, TData> => {
          const base = Object.getPrototypeOf(row) as object
          const protos = (lazyProtos ??= new WeakMap())
          let proto = protos.get(base)
          if (!proto) {
            proto = Object.create(base) as object
            defineLazyProp<Array<Row<TFeatures, TData>>, Row<TFeatures, TData>>(
              proto,
              'subRows',
              (self) => {
                const src = lazySrc?.get(self)
                if (!src) {
                  clearLazy(self)
                  return []
                }
                columnsVersion = getTableColumnsVersion(table)
                const [sortedSub] = sortLevel(src.subRows, false, false)
                clearLazy(self)
                return sortedSub
              },
              clearLazy,
            )
            protos.set(base, proto)
          }
          const cloned = cloneRowObject(row, proto)
          ;(lazySrc ??= new WeakMap()).set(cloned, row)
          setGroupedRowRawRows(cloned, raw)
          return cloned
        }

        const finalizeSortedLevel = (
          rows: Array<Row<TFeatures, TData>>,
          sortedData: Array<Row<TFeatures, TData>>,
          isRoot: boolean,
          hasSubRows: boolean,
          collectFlat: boolean,
        ): [Array<Row<TFeatures, TData>>, boolean, 0 | 1 | 2] => {
          if (isRoot && !hasSubRows) {
            return [sortedData, false, 1]
          }
          let changed = false
          for (let i = 0; i < sortedData.length; i++) {
            const row = sortedData[i]!
            if (row !== rows[i]) changed = true
            const flatIndex =
              collectFlat && !hasLazy ? sortedFlatRows.push(row) - 1 : -1
            if (hasSubRows) {
              const raw = getGroupedRowRawRows(row)
              if (raw !== undefined) {
                if (raw.length) {
                  if (!hasLazy) {
                    hasLazy = true
                    sortedFlatRows.length = 0
                    clonedOverrides = undefined
                  }
                  if (
                    raw.length > 1 ||
                    (raw[0] as Row<TFeatures, TData>).subRows.length > 0
                  ) {
                    sortedData[i] = cloneDeferred(row, raw)
                    changed = true
                  }
                }
              } else if (row.subRows.length) {
                const [subRows, subChanged] = sortLevel(
                  row.subRows,
                  false,
                  collectFlat,
                )
                if (subChanged) {
                  const cloned = cloneRowObject(row)
                  cloned.subRows = subRows
                  if (!hasLazy) {
                    ;(clonedOverrides ??= makeObjectMap())[cloned.id] = cloned
                    if (flatIndex >= 0) sortedFlatRows[flatIndex] = cloned
                  }
                  sortedData[i] = cloned
                  changed = true
                }
              }
            }
          }
          return [sortedData, changed, hasLazy ? 2 : 0]
        }

        const sortLevel = (
          rows: Array<Row<TFeatures, TData>>,
          isRoot: boolean,
          collectFlat = true,
        ): [Array<Row<TFeatures, TData>>, boolean, 0 | 1 | 2] => {
          const len = rows.length

          if (len === 1) {
            return finalizeSortedLevel(
              rows,
              rows.slice(),
              isRoot,
              getRawOrSubRows(rows[0]!).length > 0,
              collectFlat,
            )
          }

          if ((isRoot || !collectFlat) && len >= 256) {
            const fastSorted = fastFlatSort(
              rows,
              resolvedSorting,
              columnsVersion,
              protoGetValue,
            )
            if (fastSorted) {
              return [fastSorted, true, isRoot ? 1 : 0]
            }
          }

          const indices = new Array<number>(len)
          let hasSubRows = false
          let strictlyIncreasingIndex = true
          let prevIndex = -Infinity
          const keys0 = col0NeedsKeys ? new Array<unknown>(len) : undefined
          let hasPrimaryUndefined = false

          for (let i = 0; i < len; i++) {
            const row = rows[i]!
            indices[i] = i
            const idx = row.index
            if (!(idx > prevIndex)) strictlyIncreasingIndex = false
            prevIndex = idx
            if (getRawOrSubRows(row).length) hasSubRows = true

            if (keys0) {
              const val = resolveKeyValue(
                row,
                col0,
                columnsVersion,
                protoGetValue,
              )
              keys0[i] = val
              if (val === UNDEFINED_KEY) hasPrimaryUndefined = true
            }
          }

          const secondaryKeys: Array<Array<unknown> | undefined> = []
          const getSecondaryKey = (
            k: number,
            entry: ResolvedSortEntry<TFeatures, TData>,
            rowIdx: number,
          ): unknown => {
            const arr =
              secondaryKeys[k] ??
              (secondaryKeys[k] = new Array<unknown>(len).fill(UNRESOLVED_KEY))
            let val = arr[rowIdx]
            if (val === UNRESOLVED_KEY) {
              val = arr[rowIdx] = resolveKeyValue(
                rows[rowIdx]!,
                entry,
                columnsVersion,
                protoGetValue,
              )
            }
            return val
          }

          indices.sort((ia, ib) => {
            for (let k = 0; k < sortCount; k++) {
              const entry = resolvedSorting[k]!
              const undefOrder = entry[3]
              let va: unknown
              let vb: unknown

              if (k === 0) {
                va = keys0?.[ia]
                vb = keys0?.[ib]
              } else if (entry[7] || undefOrder !== 0) {
                va = getSecondaryKey(k, entry, ia)
                vb = getSecondaryKey(k, entry, ib)
              }

              if (
                (k ? undefOrder !== 0 : hasPrimaryUndefined) &&
                (va === UNDEFINED_KEY || vb === UNDEFINED_KEY)
              ) {
                if (va === vb) continue
                return va === UNDEFINED_KEY ? undefOrder : -undefOrder
              }

              const r = entry[7]
                ? entry[5]
                  ? va === vb
                    ? 0
                    : (entry[7] as (a: unknown, b: unknown) => number)(va, vb)
                  : entry[7](va, vb, rows[ia]!, rows[ib]!, entry[0])
                : entry[4](rows[ia]!, rows[ib]!, entry[0])
              if (r !== 0) return r * entry[2]
            }
            return strictlyIncreasingIndex
              ? ia - ib
              : rows[ia]!.index - rows[ib]!.index
          })

          const sortedData = new Array<Row<TFeatures, TData>>(len)
          for (let i = 0; i < len; i++) {
            sortedData[i] = rows[indices[i]!]!
          }
          return finalizeSortedLevel(
            rows,
            sortedData,
            isRoot,
            hasSubRows,
            collectFlat,
          )
        }

        const [rootRows, , flatMode] = sortLevel(preSortedRowModel.rows, true)
        return createLazyRowModel(
          rootRows,
          flatMode
            ? (m) =>
                flatMode === 1
                  ? rootRows.slice()
                  : flattenBy(m.rows, (r) => r.subRows)
            : sortedFlatRows,
          (m) => {
            if (flatMode === 2) return indexRowsById(m.flatRows)
            const base = preSortedRowModel.rowsById
            return clonedOverrides
              ? Object.assign(copyObjectMap(base), clonedOverrides)
              : base
          },
        )
      },
      () => autoResetPageIndex(table),
    )
  }
}
