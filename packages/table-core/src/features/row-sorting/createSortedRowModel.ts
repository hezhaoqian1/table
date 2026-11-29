import {
  copyInstancePropertiesWithoutMemos,
  makeObjectMap,
} from '../../utils'
import { autoResetPageIndex } from '../../core/featureStubs'
import {
  createRevisionedRowModelMemo,
  defineLazyProp,
  getPlainAccessorKey,
  getRowProtoGetValue,
  getTableColumnsVersion,
  readRowPlainOrCachedValue,
} from '../../core/internalCache'
import { SORT_FN_KIND, compareBasic, compareDatetime } from './sortFnKind'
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
const DEFINED_KEY = /* @__PURE__ */ Symbol()

interface CachedSortKeys {
  readonly columnsVersion: number
  readonly length: number
  readonly isCreated: boolean
  readonly resolveDataValue: unknown
  readonly trackUndefined: boolean
  readonly keys: Array<unknown>
  hasUndefined: boolean
  complete: boolean
}

interface ResolvedSortEntry<
  TFeatures extends TableFeatures,
  TData extends RowData,
> {
  readonly id: string
  readonly column: Column_Internal<TFeatures, TData>
  readonly plainKey: string | undefined
  readonly direction: 1 | -1
  readonly undefOrder: number
  readonly sortFn: SortFn<TFeatures, TData>
  readonly isCreated: boolean
  readonly builtInKind: BuiltInSortFnKind | undefined
  readonly isLowerString: boolean
  readonly sort: SortFnDef<TFeatures, TData>['sort'] | undefined
  readonly resolveDataValue: TransformDataValueFn | undefined
}

const sortKeysCache = /* @__PURE__ */ new WeakMap<
  object,
  WeakMap<object, CachedSortKeys>
>()

function comparePreparedValues<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  entry: ResolvedSortEntry<TFeatures, TData>,
  va: unknown,
  vb: unknown,
  rows: Array<Row<TFeatures, TData>>,
  ia: number,
  ib: number,
): number {
  const dir = entry.direction
  if (entry.builtInKind === 'text') {
    if (va === vb) return 0
    return (va as string) > (vb as string) ? dir : -dir
  }
  if (entry.builtInKind === 'basic') {
    const r = compareBasic(va, vb)
    return r !== 0 ? r * dir : 0
  }
  if (entry.builtInKind === 'datetime') {
    const r = compareDatetime(va, vb)
    return r !== 0 ? r * dir : 0
  }
  if (entry.builtInKind === 'alphanumeric') {
    if (va === vb) return 0
    const r = (entry.sort as (a: unknown, b: unknown) => number)(va, vb)
    return r !== 0 ? r * dir : 0
  }
  if (entry.isCreated) {
    const r = entry.sort!(va, vb, rows[ia]!, rows[ib]!, entry.id)
    return r !== 0 ? r * dir : 0
  }
  const r = entry.sortFn(rows[ia]!, rows[ib]!, entry.id)
  return r !== 0 ? r * dir : 0
}

/**
 * Creates a memoized sorted row model factory.
 *
 * The factory reads the relevant table state atoms and options, then returns a row model function used by the table row-model pipeline.
 *
 * Register the sorting functions you use with the `sortFns` slot on the
 * `features` option:
 * `tableFeatures({ rowSortingFeature, sortedRowModel: createSortedRowModel(), sortFns: { alphanumeric: sortFn_alphanumeric } })`.
 * Importing individual `sortFn_*` functions keeps unused built-ins out of
 * your bundle; sorting functions passed directly to the `sortFn` column
 * option need no registration at all.
 */
export function createSortedRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData = any,
>(): (table: Table<TFeatures, TData>) => () => RowModel<TFeatures, TData> {
  return (_table) => {
    const table = _table as unknown as Table_Internal<TFeatures, TData>
    return createRevisionedRowModelMemo(
      table,
      'rowSortingFeature',
      'table.getSortedRowModel',
      () => {
        const sorting = table.atoms.sorting?.get()
        const hasSorting = Boolean(sorting?.length)
        return [
          sorting,
          table.getPreSortedRowModel(),
          hasSorting ? table.options.columns : undefined,
          hasSorting ? table.options.defaultColumn : undefined,
          hasSorting ? table.options.enableSorting : undefined,
        ]
      },
      (deps) => deps[1],
      (deps) => [deps[0], deps[4]],
      () => _createSortedRowModel(table),
      () => autoResetPageIndex(table),
    )
  }
}

function _createSortedRowModel<
  TFeatures extends TableFeatures,
  TData extends RowData = any,
>(table: Table_Internal<TFeatures, TData>): RowModel<TFeatures, TData> {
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
      (sortEntry.desc ? -1 : 1) * (column.columnDef.invertSorting ? -1 : 1) > 0
        ? 1
        : -1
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
    const isCreated = sort !== undefined
    const resolveDataValue = isCreated
      ? createdSortFn.resolveDataValue
      : undefined
    const builtInKind: BuiltInSortFnKind | undefined =
      meta &&
      sort !== undefined &&
      meta.kind !== 'custom' &&
      sort === meta.sort &&
      resolveDataValue === meta.resolveDataValue
        ? meta.kind
        : undefined
    const isLowerString = Boolean(builtInKind && meta?.lowerCase)

    const plainKey = getPlainAccessorKey(column)

    resolvedSorting.push({
      id: sortEntry.id,
      column,
      plainKey,
      direction,
      undefOrder,
      sortFn,
      isCreated,
      builtInKind,
      isLowerString,
      sort,
      resolveDataValue,
    })
  }

  if (!resolvedSorting.length) {
    return preSortedRowModel
  }

  const columnsVersion = getTableColumnsVersion(table)
  const protoGetValue = getRowProtoGetValue(table)
  const sortCount = resolvedSorting.length
  const col0 = resolvedSorting[0]!
  const col0NeedsKeys = col0.isCreated || col0.undefOrder !== 0
  const trackUndefined0 = col0.undefOrder !== 0

  const sortedFlatRows: Array<Row<TFeatures, TData>> = []
  let clonedOverrides: Map<string, Row<TFeatures, TData>> | undefined

  const cloneWithSubRows = (
    row: Row<TFeatures, TData>,
    subRows: Array<Row<TFeatures, TData>>,
  ): Row<TFeatures, TData> => {
    // Preserve prototype chain so methods like getValue() remain accessible
    const cloned = Object.create(Object.getPrototypeOf(row)) as Row<
      TFeatures,
      TData
    >
    copyInstancePropertiesWithoutMemos(cloned, row)
    cloned.subRows = subRows
    ;(clonedOverrides ??= new Map()).set(cloned.id, cloned)
    return cloned
  }

  const sortLevel = (
    rows: Array<Row<TFeatures, TData>>,
    isRoot: boolean,
  ): {
    rows: Array<Row<TFeatures, TData>>
    changed: boolean
    flatFastPath?: boolean
  } => {
    const len = rows.length

    if (len <= 1) {
      if (len === 0) {
        return { rows: [], changed: false, flatFastPath: isRoot }
      }
      const row = rows[0]!
      if (!row.subRows.length) {
        if (isRoot) {
          return { rows: [row], changed: false, flatFastPath: true }
        }
        sortedFlatRows.push(row)
        return { rows, changed: false }
      }

      const flatIndex = sortedFlatRows.length
      sortedFlatRows.push(row)
      const sortedSubRows = sortLevel(row.subRows, false)
      if (sortedSubRows.changed) {
        const cloned = cloneWithSubRows(row, sortedSubRows.rows)
        sortedFlatRows[flatIndex] = cloned
        return { rows: [cloned], changed: true }
      }
      return { rows: isRoot ? [row] : rows, changed: false }
    }

    // Single-column raw custom sortFn without sortUndefined needs no
    // Schwartzian keys or index indirection: sort rows.slice() directly.
    if (!col0NeedsKeys && sortCount === 1) {
      const sortedData = rows.slice()
      const dir0 = col0.direction
      const id0 = col0.id
      const sortFn0 = col0.sortFn
      sortedData.sort((rowA, rowB) => {
        const r = sortFn0(rowA, rowB, id0)
        return r !== 0 ? r * dir0 : rowA.index - rowB.index
      })

      if (isRoot) {
        let hasSubRows = false
        for (let i = 0; i < len; i++) {
          if (sortedData[i]!.subRows.length) {
            hasSubRows = true
            break
          }
        }
        if (!hasSubRows) {
          return { rows: sortedData, changed: false, flatFastPath: true }
        }
      }

      let changed = false
      for (let i = 0; i < len; i++) {
        const row = sortedData[i]!
        if (row !== rows[i]) {
          changed = true
        }
        const flatIndex = sortedFlatRows.length
        sortedFlatRows.push(row)
        if (row.subRows.length) {
          const sortedSubRows = sortLevel(row.subRows, false)
          if (sortedSubRows.changed) {
            const cloned = cloneWithSubRows(row, sortedSubRows.rows)
            sortedData[i] = cloned
            sortedFlatRows[flatIndex] = cloned
            changed = true
          }
        }
      }

      return { rows: sortedData, changed }
    }

    const indices = new Array<number>(len)
    let hasSubRows = false
    let strictlyIncreasingIndex = true
    let prevIndex = -Infinity

    let rowCache = sortKeysCache.get(rows)
    let primaryKeys: Array<unknown> | undefined
    let hasPrimaryUndefined = false

    if (col0NeedsKeys) {
      const cached = col0.builtInKind ? rowCache?.get(col0.column) : undefined
      const validCached =
        cached &&
        cached.columnsVersion === columnsVersion &&
        cached.length === len &&
        cached.isCreated === col0.isCreated &&
        cached.resolveDataValue === col0.resolveDataValue &&
        cached.trackUndefined === trackUndefined0
          ? cached
          : undefined

      if (validCached?.complete) {
        primaryKeys = validCached.keys
        hasPrimaryUndefined = validCached.hasUndefined
        for (let i = 0; i < len; i++) {
          const row = rows[i]!
          indices[i] = i
          const idx = row.index
          if (!(idx > prevIndex)) {
            strictlyIncreasingIndex = false
          }
          prevIndex = idx
          if (row.subRows.length) {
            hasSubRows = true
          }
        }
      } else {
        const keys = validCached ? validCached.keys : new Array<unknown>(len)
        const checkUnresolved = validCached !== undefined
        let hasUndef = validCached ? validCached.hasUndefined : false
        const col0Id = col0.id
        const col0PlainKey = col0.plainKey
        const col0IsCreated = col0.isCreated
        const col0IsLower = col0.isLowerString
        const col0Resolve = col0.resolveDataValue
        let lowerCache: Map<string, string> | null = col0IsLower
          ? new Map<string, string>()
          : null

        for (let i = 0; i < len; i++) {
          const row = rows[i]!
          indices[i] = i
          const idx = row.index
          if (!(idx > prevIndex)) {
            strictlyIncreasingIndex = false
          }
          prevIndex = idx
          if (row.subRows.length) {
            hasSubRows = true
          }

          if (!checkUnresolved || keys[i] === UNRESOLVED_KEY) {
            const raw = readRowPlainOrCachedValue(
              row,
              col0Id,
              col0PlainKey,
              columnsVersion,
              protoGetValue,
            )
            if (trackUndefined0 && raw === undefined) {
              keys[i] = UNDEFINED_KEY
              hasUndef = true
              if (validCached) {
                validCached.hasUndefined = true
              }
            } else if (col0IsCreated) {
              if (col0IsLower && typeof raw === 'string') {
                if (lowerCache) {
                  let lower = lowerCache.get(raw)
                  if (lower === undefined) {
                    lower = raw.toLowerCase()
                    if (lowerCache.size < 256) {
                      lowerCache.set(raw, lower)
                    } else {
                      lowerCache = null
                    }
                  }
                  keys[i] = lower
                } else {
                  keys[i] = raw.toLowerCase()
                }
              } else {
                keys[i] = col0Resolve ? col0Resolve(raw) : raw
              }
            } else {
              keys[i] = DEFINED_KEY
            }
          } else if (keys[i] === UNDEFINED_KEY) {
            hasUndef = true
          }
        }

        if (validCached) {
          validCached.hasUndefined = hasUndef
          validCached.complete = true
        } else if (col0.builtInKind) {
          if (!rowCache) {
            rowCache = new WeakMap<object, CachedSortKeys>()
            sortKeysCache.set(rows, rowCache)
          }
          rowCache.set(col0.column, {
            columnsVersion,
            length: len,
            isCreated: col0.isCreated,
            resolveDataValue: col0.resolveDataValue,
            trackUndefined: trackUndefined0,
            keys,
            hasUndefined: hasUndef,
            complete: true,
          })
        }

        primaryKeys = keys
        hasPrimaryUndefined = hasUndef
      }
    } else {
      for (let i = 0; i < len; i++) {
        const row = rows[i]!
        indices[i] = i
        const idx = row.index
        if (!(idx > prevIndex)) {
          strictlyIncreasingIndex = false
        }
        prevIndex = idx
        if (row.subRows.length) {
          hasSubRows = true
        }
      }
    }

    const dir0 = col0.direction
    const id0 = col0.id

    let onTie: (ia: number, ib: number) => number
    if (sortCount === 1) {
      onTie = strictlyIncreasingIndex
        ? (ia, ib) => ia - ib
        : (ia, ib) => rows[ia]!.index - rows[ib]!.index
    } else {
      const secondaryCaches = new Array<CachedSortKeys | undefined>(sortCount)
      const secondaryLowerCaches = new Array<
        Map<string, string> | null | undefined
      >(sortCount)

      if (rowCache) {
        for (let k = 1; k < sortCount; k++) {
          const entry = resolvedSorting[k]!
          if (entry.builtInKind && (entry.isCreated || entry.undefOrder !== 0)) {
            const cached = rowCache.get(entry.column)
            if (
              cached &&
              cached.columnsVersion === columnsVersion &&
              cached.length === len &&
              cached.isCreated === entry.isCreated &&
              cached.resolveDataValue === entry.resolveDataValue &&
              cached.trackUndefined === (entry.undefOrder !== 0)
            ) {
              secondaryCaches[k] = cached
            }
          }
        }
      }

      const getSecondaryKey = (
        k: number,
        entry: ResolvedSortEntry<TFeatures, TData>,
        rowIdx: number,
      ): unknown => {
        let cache = secondaryCaches[k]
        if (!cache) {
          const keys = new Array<unknown>(len)
          keys.fill(UNRESOLVED_KEY)
          cache = {
            columnsVersion,
            length: len,
            isCreated: entry.isCreated,
            resolveDataValue: entry.resolveDataValue,
            trackUndefined: entry.undefOrder !== 0,
            keys,
            hasUndefined: false,
            complete: false,
          }
          if (entry.builtInKind) {
            if (!rowCache) {
              rowCache = new WeakMap<object, CachedSortKeys>()
              sortKeysCache.set(rows, rowCache)
            }
            rowCache.set(entry.column, cache)
          }
          secondaryCaches[k] = cache
        }
        let val = cache.keys[rowIdx]
        if (val === UNRESOLVED_KEY) {
          const raw = readRowPlainOrCachedValue(
            rows[rowIdx]!,
            entry.id,
            entry.plainKey,
            columnsVersion,
            protoGetValue,
          )
          if (entry.undefOrder !== 0 && raw === undefined) {
            val = UNDEFINED_KEY
            cache.hasUndefined = true
          } else if (entry.isCreated) {
            if (entry.isLowerString && typeof raw === 'string') {
              let lCache = secondaryLowerCaches[k]
              if (lCache === undefined) {
                lCache = secondaryLowerCaches[k] = new Map<string, string>()
              }
              if (lCache) {
                let lower = lCache.get(raw)
                if (lower === undefined) {
                  lower = raw.toLowerCase()
                  if (lCache.size < 256) {
                    lCache.set(raw, lower)
                  } else {
                    secondaryLowerCaches[k] = null
                  }
                }
                val = lower
              } else {
                val = raw.toLowerCase()
              }
            } else {
              val = entry.resolveDataValue ? entry.resolveDataValue(raw) : raw
            }
          } else {
            val = DEFINED_KEY
          }
          cache.keys[rowIdx] = val
        }
        return val
      }

      onTie = (ia, ib) => {
        for (let k = 1; k < sortCount; k++) {
          const entry = resolvedSorting[k]!
          const undefOrder = entry.undefOrder

          if (entry.isCreated || undefOrder !== 0) {
            const va = getSecondaryKey(k, entry, ia)
            const vb = getSecondaryKey(k, entry, ib)

            if (undefOrder !== 0) {
              const aUndef = va === UNDEFINED_KEY
              const bUndef = vb === UNDEFINED_KEY
              if (aUndef && bUndef) continue
              if (aUndef || bUndef) {
                return aUndef ? undefOrder : -undefOrder
              }
            }

            const r = comparePreparedValues(entry, va, vb, rows, ia, ib)
            if (r !== 0) return r
          } else {
            const r = entry.sortFn(rows[ia]!, rows[ib]!, entry.id)
            if (r !== 0) return r * entry.direction
          }
        }

        return strictlyIncreasingIndex
          ? ia - ib
          : rows[ia]!.index - rows[ib]!.index
      }
    }

    if (!hasPrimaryUndefined && col0.builtInKind === 'text') {
      const keys0 = primaryKeys as Array<string>
      indices.sort((ia, ib) => {
        const va = keys0[ia]!
        const vb = keys0[ib]!
        if (va !== vb) return va > vb ? dir0 : -dir0
        return onTie(ia, ib)
      })
    } else if (!hasPrimaryUndefined && col0.builtInKind === 'basic') {
      const keys0 = primaryKeys!
      indices.sort((ia, ib) => {
        const r = compareBasic(keys0[ia], keys0[ib])
        return r !== 0 ? r * dir0 : onTie(ia, ib)
      })
    } else if (!hasPrimaryUndefined && col0.builtInKind === 'datetime') {
      const keys0 = primaryKeys!
      indices.sort((ia, ib) => {
        const r = compareDatetime(keys0[ia], keys0[ib])
        return r !== 0 ? r * dir0 : onTie(ia, ib)
      })
    } else if (!hasPrimaryUndefined && col0.builtInKind === 'alphanumeric') {
      const keys0 = primaryKeys!
      const sort0 = col0.sort as (a: unknown, b: unknown) => number
      indices.sort((ia, ib) => {
        const va = keys0[ia]
        const vb = keys0[ib]
        if (va !== vb) {
          const r = sort0(va, vb)
          if (r !== 0) return r * dir0
        }
        return onTie(ia, ib)
      })
    } else if (!hasPrimaryUndefined && col0.isCreated) {
      const keys0 = primaryKeys!
      const sort0 = col0.sort!
      indices.sort((ia, ib) => {
        const r = sort0(keys0[ia], keys0[ib], rows[ia]!, rows[ib]!, id0)
        return r !== 0 ? r * dir0 : onTie(ia, ib)
      })
    } else if (!hasPrimaryUndefined) {
      const sortFn0 = col0.sortFn
      indices.sort((ia, ib) => {
        const r = sortFn0(rows[ia]!, rows[ib]!, id0)
        return r !== 0 ? r * dir0 : onTie(ia, ib)
      })
    } else {
      const undefOrder0 = col0.undefOrder
      const keys0 = primaryKeys!
      indices.sort((ia, ib) => {
        const va = keys0[ia]
        const vb = keys0[ib]
        const aUndef = va === UNDEFINED_KEY
        const bUndef = vb === UNDEFINED_KEY
        if (aUndef || bUndef) {
          if (!aUndef || !bUndef) {
            return aUndef ? undefOrder0 : -undefOrder0
          }
        } else {
          const r = comparePreparedValues(col0, va, vb, rows, ia, ib)
          if (r !== 0) return r
        }
        return onTie(ia, ib)
      })
    }

    // Flat root fast path: materialize in one pass without flatRows pushes or
    // subRows checks; slice() keeps rows and flatRows unaliased.
    if (isRoot && !hasSubRows) {
      const sortedData = new Array<Row<TFeatures, TData>>(len)
      for (let i = 0; i < len; i++) {
        sortedData[i] = rows[indices[i]!]!
      }
      return { rows: sortedData, changed: false, flatFastPath: true }
    }

    const sortedData = new Array<Row<TFeatures, TData>>(len)
    let changed = false

    // If there are sub-rows, sort them. Clone only rows that need mutation
    // (i.e. have subRows) so we don't corrupt the source row model.
    for (let i = 0; i < len; i++) {
      const row = rows[indices[i]!]!
      sortedData[i] = row
      if (row !== rows[i]) {
        changed = true
      }

      // Take this row's slot before descending, so a parent stays ahead of
      // its own sub-rows in flatRows.
      const flatIndex = sortedFlatRows.length
      sortedFlatRows.push(row)

      if (hasSubRows && row.subRows.length) {
        const sortedSubRows = sortLevel(row.subRows, false)

        if (sortedSubRows.changed) {
          const cloned = cloneWithSubRows(row, sortedSubRows.rows)
          sortedData[i] = cloned
          sortedFlatRows[flatIndex] = cloned
          changed = true
        }
      }
    }

    return { rows: sortedData, changed }
  }

  const rootResult = sortLevel(preSortedRowModel.rows, true)
  const out = {
    rows: rootResult.rows,
  } as RowModel<TFeatures, TData>

  if (rootResult.flatFastPath) {
    defineLazyProp(out, 'flatRows', () => rootResult.rows.slice())
  } else {
    out.flatRows = sortedFlatRows
  }

  defineLazyProp(out, 'rowsById', () => {
    const base = preSortedRowModel.rowsById
    if (!clonedOverrides) {
      return base
    }
    const map = Object.assign(makeObjectMap<Row<TFeatures, TData>>(), base)
    for (const [id, row] of clonedOverrides) {
      map[id] = row
    }
    return map
  })

  return out
}
