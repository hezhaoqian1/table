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

/**
 * Module-private Schwartzian key cache entry (short keys avoid unmangled ASCII
 * bloat): `v` columnsVersion, `n` length, `c` isCreated, `r` resolveDataValue,
 * `t` trackUndefined, `k` keys, `u` hasUndefined, `d` complete.
 */
interface CachedSortKeys {
  readonly v: number
  readonly n: number
  readonly c: boolean
  readonly r: unknown
  readonly t: boolean
  readonly k: Array<unknown>
  u: boolean
  d: boolean
}

/**
 * Module-private resolved sort spec: `id`, `col` column, `pk` plainKey,
 * `dir` direction, `uo` undefOrder, `fn` sortFn, `c` isCreated,
 * `bk` builtInKind, `lc` isLowerString, `s` sort, `r` resolveDataValue.
 */
interface ResolvedSortEntry<
  TFeatures extends TableFeatures,
  TData extends RowData,
> {
  readonly id: string
  readonly col: Column_Internal<TFeatures, TData>
  readonly pk: string | undefined
  readonly dir: 1 | -1
  readonly uo: number
  readonly fn: SortFn<TFeatures, TData>
  readonly c: boolean
  readonly bk: BuiltInSortFnKind | undefined
  readonly lc: boolean
  readonly s: SortFnDef<TFeatures, TData>['sort'] | undefined
  readonly r: TransformDataValueFn | undefined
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
  const dir = entry.dir
  if (entry.bk === 'text') {
    if (va === vb) return 0
    return (va as string) > (vb as string) ? dir : -dir
  }
  if (entry.bk === 'basic') {
    const r = compareBasic(va, vb)
    return r !== 0 ? r * dir : 0
  }
  if (entry.bk === 'datetime') {
    const r = compareDatetime(va, vb)
    return r !== 0 ? r * dir : 0
  }
  if (entry.bk === 'alphanumeric') {
    if (va === vb) return 0
    const r = (entry.s as (a: unknown, b: unknown) => number)(va, vb)
    return r !== 0 ? r * dir : 0
  }
  if (entry.c) {
    const r = entry.s!(va, vb, rows[ia]!, rows[ib]!, entry.id)
    return r !== 0 ? r * dir : 0
  }
  const r = entry.fn(rows[ia]!, rows[ib]!, entry.id)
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
            }
            deps.push(
              col.id,
              getPlainAccessorKey(col) ?? col.accessorFn,
              def.invertSorting,
              def.sortUndefined,
              def.sortFn,
            )
          }
        }
        return deps
      },
      (deps) => deps[1] as RowModel<TFeatures, TData>,
      (deps) => [deps[0], deps[2]],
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
      col: column,
      pk: plainKey,
      dir: direction,
      uo: undefOrder,
      fn: sortFn,
      c: isCreated,
      bk: builtInKind,
      lc: isLowerString,
      s: sort,
      r: resolveDataValue,
    })
  }

  if (!resolvedSorting.length) {
    return preSortedRowModel
  }

  const columnsVersion = getTableColumnsVersion(table)
  const protoGetValue = getRowProtoGetValue(table)
  const sortCount = resolvedSorting.length
  const col0 = resolvedSorting[0]!
  const col0NeedsKeys = col0.c || col0.uo !== 0
  const trackUndefined0 = col0.uo !== 0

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
  ): [Array<Row<TFeatures, TData>>, boolean, boolean?] => {
    const len = rows.length

    if (len <= 1) {
      if (len === 0) {
        return [[], false, isRoot]
      }
      const row = rows[0]!
      if (!row.subRows.length) {
        if (isRoot) {
          return [[row], false, true]
        }
        sortedFlatRows.push(row)
        return [rows, false]
      }

      const flatIndex = sortedFlatRows.length
      sortedFlatRows.push(row)
      const [subRows, subChanged] = sortLevel(row.subRows, false)
      if (subChanged) {
        const cloned = cloneWithSubRows(row, subRows)
        sortedFlatRows[flatIndex] = cloned
        return [[cloned], true]
      }
      return [isRoot ? [row] : rows, false]
    }

    // Single-column raw custom sortFn without sortUndefined needs no
    // Schwartzian keys or index indirection: sort rows.slice() directly.
    if (!col0NeedsKeys && sortCount === 1) {
      const sortedData = rows.slice()
      const dir0 = col0.dir
      const id0 = col0.id
      const sortFn0 = col0.fn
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
          return [sortedData, false, true]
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
          const [subRows, subChanged] = sortLevel(row.subRows, false)
          if (subChanged) {
            const cloned = cloneWithSubRows(row, subRows)
            sortedData[i] = cloned
            sortedFlatRows[flatIndex] = cloned
            changed = true
          }
        }
      }

      return [sortedData, changed]
    }

    const indices = new Array<number>(len)
    let hasSubRows = false
    let strictlyIncreasingIndex = true
    let prevIndex = -Infinity

    let rowCache = sortKeysCache.get(rows)
    let primaryKeys: Array<unknown> | undefined
    let hasPrimaryUndefined = false

    if (col0NeedsKeys) {
      const cached = col0.bk ? rowCache?.get(col0.col) : undefined
      const validCached =
        cached &&
        cached.v === columnsVersion &&
        cached.n === len &&
        cached.c === col0.c &&
        cached.r === col0.r &&
        cached.t === trackUndefined0
          ? cached
          : undefined

      if (validCached?.d) {
        primaryKeys = validCached.k
        hasPrimaryUndefined = validCached.u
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
        const keys = validCached ? validCached.k : new Array<unknown>(len)
        const checkUnresolved = validCached !== undefined
        let hasUndef = validCached ? validCached.u : false
        const col0Id = col0.id
        const col0PlainKey = col0.pk
        const col0IsCreated = col0.c
        const col0IsLower = col0.lc
        const col0Resolve = col0.r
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
                validCached.u = true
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
          validCached.u = hasUndef
          validCached.d = true
        } else if (col0.bk) {
          if (!rowCache) {
            rowCache = new WeakMap<object, CachedSortKeys>()
            sortKeysCache.set(rows, rowCache)
          }
          rowCache.set(col0.col, {
            v: columnsVersion,
            n: len,
            c: col0.c,
            r: col0.r,
            t: trackUndefined0,
            k: keys,
            u: hasUndef,
            d: true,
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

    const dir0 = col0.dir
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
          if (entry.bk && (entry.c || entry.uo !== 0)) {
            const cached = rowCache.get(entry.col)
            if (
              cached &&
              cached.v === columnsVersion &&
              cached.n === len &&
              cached.c === entry.c &&
              cached.r === entry.r &&
              cached.t === (entry.uo !== 0)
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
            v: columnsVersion,
            n: len,
            c: entry.c,
            r: entry.r,
            t: entry.uo !== 0,
            k: keys,
            u: false,
            d: false,
          }
          if (entry.bk) {
            if (!rowCache) {
              rowCache = new WeakMap<object, CachedSortKeys>()
              sortKeysCache.set(rows, rowCache)
            }
            rowCache.set(entry.col, cache)
          }
          secondaryCaches[k] = cache
        }
        let val = cache.k[rowIdx]
        if (val === UNRESOLVED_KEY) {
          const raw = readRowPlainOrCachedValue(
            rows[rowIdx]!,
            entry.id,
            entry.pk,
            columnsVersion,
            protoGetValue,
          )
          if (entry.uo !== 0 && raw === undefined) {
            val = UNDEFINED_KEY
            cache.u = true
          } else if (entry.c) {
            if (entry.lc && typeof raw === 'string') {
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
              val = entry.r ? entry.r(raw) : raw
            }
          } else {
            val = DEFINED_KEY
          }
          cache.k[rowIdx] = val
        }
        return val
      }

      onTie = (ia, ib) => {
        for (let k = 1; k < sortCount; k++) {
          const entry = resolvedSorting[k]!
          const undefOrder = entry.uo

          if (entry.c || undefOrder !== 0) {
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
            const r = entry.fn(rows[ia]!, rows[ib]!, entry.id)
            if (r !== 0) return r * entry.dir
          }
        }

        return strictlyIncreasingIndex
          ? ia - ib
          : rows[ia]!.index - rows[ib]!.index
      }
    }

    if (!hasPrimaryUndefined && col0.bk === 'text') {
      const keys0 = primaryKeys as Array<string>
      indices.sort((ia, ib) => {
        const va = keys0[ia]!
        const vb = keys0[ib]!
        if (va !== vb) return va > vb ? dir0 : -dir0
        return onTie(ia, ib)
      })
    } else if (!hasPrimaryUndefined && col0.bk === 'basic') {
      const keys0 = primaryKeys!
      indices.sort((ia, ib) => {
        const r = compareBasic(keys0[ia], keys0[ib])
        return r !== 0 ? r * dir0 : onTie(ia, ib)
      })
    } else if (!hasPrimaryUndefined && col0.bk === 'datetime') {
      const keys0 = primaryKeys!
      indices.sort((ia, ib) => {
        const r = compareDatetime(keys0[ia], keys0[ib])
        return r !== 0 ? r * dir0 : onTie(ia, ib)
      })
    } else if (!hasPrimaryUndefined && col0.bk === 'alphanumeric') {
      const keys0 = primaryKeys!
      const sort0 = col0.s as (a: unknown, b: unknown) => number
      indices.sort((ia, ib) => {
        const va = keys0[ia]
        const vb = keys0[ib]
        if (va !== vb) {
          const r = sort0(va, vb)
          if (r !== 0) return r * dir0
        }
        return onTie(ia, ib)
      })
    } else if (!hasPrimaryUndefined && col0.c) {
      const keys0 = primaryKeys!
      const sort0 = col0.s!
      indices.sort((ia, ib) => {
        const r = sort0(keys0[ia], keys0[ib], rows[ia]!, rows[ib]!, id0)
        return r !== 0 ? r * dir0 : onTie(ia, ib)
      })
    } else if (!hasPrimaryUndefined) {
      const sortFn0 = col0.fn
      indices.sort((ia, ib) => {
        const r = sortFn0(rows[ia]!, rows[ib]!, id0)
        return r !== 0 ? r * dir0 : onTie(ia, ib)
      })
    } else {
      const undefOrder0 = col0.uo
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
      return [sortedData, false, true]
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
        const [subRows, subChanged] = sortLevel(row.subRows, false)

        if (subChanged) {
          const cloned = cloneWithSubRows(row, subRows)
          sortedData[i] = cloned
          sortedFlatRows[flatIndex] = cloned
          changed = true
        }
      }
    }

    return [sortedData, changed]
  }

  const [rootRows, , isFlatFast] = sortLevel(preSortedRowModel.rows, true)
  const out = {
    rows: rootRows,
  } as RowModel<TFeatures, TData>

  if (isFlatFast) {
    defineLazyProp(out, 'flatRows', () => rootRows.slice())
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
