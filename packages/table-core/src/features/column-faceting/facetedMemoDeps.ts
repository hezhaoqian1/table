import { callMemoOrStaticFn, hasOwn } from '../../utils'
import { getCanGlobalFilter } from '../../core/featureStubs'
import {
  checkPlainRows,
  getPlainAccessorKey,
  getRowProtoGetValue,
  getTableColumnsVersion,
  isStockFlatRowModel,
  isStockFn,
  readRowPlainOrCachedValue,
} from '../../core/internalCache'
import { isFlatFilteredRowModel } from '../column-filtering/filterRowsUtils'
import { column_getFacetedRowModel } from './columnFacetingFeature.utils'
import type { Row } from '../../types/Row'
import type { Table_Internal } from '../../types/Table'
import type { TableFeatures } from '../../types/TableFeatures'
import type { RowData } from '../../types/type-utils'

export const globalFacetCol = { id: '__global__' }

export const FACET_BOX_MAX = 4096
const EMPTY_FACET_VAL = /* @__PURE__ */ Symbol()
const NO_HIT = [false, undefined] as const

export type FacetedColumnSpec = readonly [string, string | undefined, boolean]

interface TableFacetState {
  au: Set<string>
  am: Set<string>
  c: WeakMap<object, Map<string, readonly [string, unknown]>>
  h: Map<string, readonly [object, string, number, unknown]>
  vf?: object
  vv: number
  vm: number
}

const stockFacetedFactories = /* @__PURE__ */ new WeakSet<object>()
const tableFacetStates = /* @__PURE__ */ new WeakMap<object, TableFacetState>()

function getOrCreateFacetState(table: object): TableFacetState {
  let state = tableFacetStates.get(table)
  if (!state) {
    state = {
      au: new Set(),
      am: new Set(),
      c: new WeakMap(),
      h: new Map(),
      vv: 0,
      vm: 0,
    }
    tableFacetStates.set(table, state)
  }
  return state
}

export function getFlatColMap<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  return isStockFn(table.getColumn) ? table.getAllFlatColumnsById() : undefined
}

function getStockFlatRows<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(m: ReturnType<Table_Internal<TFeatures, TData>['getPreFilteredRowModel']>) {
  return isStockFlatRowModel(m) || isFlatFilteredRowModel(m)
    ? m.rows
    : undefined
}

export function markStockFacetedRowModelFactory(fn: object): void {
  stockFacetedFactories.add(fn)
}

export function getRowProtoGetUniqueValues<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>): unknown {
  return getRowProtoGetValue(table) !== undefined
    ? (table._rowPrototype as { getUniqueValues?: unknown } | undefined)
        ?.getUniqueValues
    : undefined
}

export function toFacetNumber(raw: unknown): number {
  if (typeof raw === 'number') return raw
  if (raw === undefined) return Number.NaN
  try {
    return Number(raw)
  } catch {
    return Number.NaN
  }
}

export function addFacetCount(map: Map<unknown, number>, value: unknown): void {
  const prev = map.get(value)
  map.set(value, prev === undefined ? 1 : prev + 1)
}

function spillBoxMap(boxMap: Map<unknown, [number]>): Map<unknown, number> {
  const out = new Map<unknown, number>()
  for (const [k, b] of boxMap) out.set(k, b[0])
  return out
}

function checkPlainUniqueRows<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  rows: ReadonlyArray<Row<TFeatures, TData>>,
  protoGetUnique: unknown,
): boolean {
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!
    if (
      row.getUniqueValues !== protoGetUnique ||
      hasOwn(row, '_uniqueValuesCache')
    ) {
      return false
    }
  }
  return true
}

export function resetFacetVerify(
  table: object,
  invalidFlatRows?: object,
): void {
  const state = tableFacetStates.get(table)
  if (!state) return
  state.vf = undefined
  state.vm = 0
  if (invalidFlatRows) state.c.delete(invalidFlatRows)
}

export function getCachedFacet<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  flatRows: Array<Row<TFeatures, TData>>,
  key: string,
  plainKey: string,
  isUnique: boolean,
): readonly [boolean, unknown] {
  const state = tableFacetStates.get(table)
  if (!state) return NO_HIT

  const columnsVersion = getTableColumnsVersion(table)
  const hHit = state.h.get(key)
  if (
    hHit &&
    hHit[0] === flatRows &&
    hHit[1] === plainKey &&
    hHit[2] === columnsVersion
  ) {
    state.h.delete(key)
    return [true, hHit[3]]
  }

  const flatCache = state.c.get(flatRows)
  const hit = flatCache?.get(key)
  if (!flatCache || !hit || hit[0] !== plainKey) return NO_HIT

  const needBit = isUnique ? 2 : 1
  if (
    state.vf !== flatRows ||
    state.vv !== columnsVersion ||
    (state.vm & needBit) !== needBit
  ) {
    const drop = () => {
      state.c.delete(flatRows)
      state.vf = undefined
      state.vm = 0
      return NO_HIT
    }
    const protoGetValue = getRowProtoGetValue(table)
    if (protoGetValue === undefined) return drop()
    const colIds: Array<string> = []
    let needUnique = isUnique
    for (const k of flatCache.keys()) {
      if (k[0] === 'u') needUnique = true
      colIds.push(k.slice(2))
    }
    if (checkPlainRows(flatRows, columnsVersion, protoGetValue, colIds) !== 1) {
      return drop()
    }
    let mode = 1
    if (needUnique) {
      const protoGetUnique = getRowProtoGetUniqueValues(table)
      if (
        protoGetUnique !== undefined &&
        checkPlainUniqueRows(flatRows, protoGetUnique)
      ) {
        mode = 3
      } else if (isUnique) {
        return drop()
      } else {
        for (const k of flatCache.keys()) {
          if (k[0] === 'u') flatCache.delete(k)
        }
      }
    }
    state.vf = flatRows
    state.vv = columnsVersion
    state.vm = mode
  }

  return [true, hit[1]]
}

export function setCachedFacet(
  table: object,
  flatRows: object,
  key: string,
  plainKey: string,
  result: unknown,
): void {
  const state = getOrCreateFacetState(table)
  let map = state.c.get(flatRows)
  if (!map) {
    map = new Map()
    state.c.set(flatRows, map)
  }
  map.set(key, [plainKey, result])
}

export function dropActiveUniqueFacet(table: object, columnId: string): void {
  tableFacetStates.get(table)?.au.delete(columnId)
}

function addUniqueValues<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  row: Row<TFeatures, TData>,
  cid: string,
  rowIdx: number,
  boxMap: Map<unknown, [number]>,
  out: Map<unknown, number> | undefined,
): Map<unknown, number> | undefined {
  const values = row.getUniqueValues(cid) as Array<unknown> | undefined
  if (!values) return out
  for (let j = 0; j < values.length; j++) {
    const v = values[j]
    if (out) {
      addFacetCount(out, v)
    } else {
      const box = boxMap.get(v)
      if (box !== undefined) {
        box[0]++
      } else if (boxMap.size < (rowIdx < 2048 ? 512 : FACET_BOX_MAX)) {
        boxMap.set(v, [1])
      } else {
        out = spillBoxMap(boxMap)
        out.set(v, 1)
      }
    }
  }
  return out
}

export function computeSinglePlainUnique<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  flatRows: Array<Row<TFeatures, TData>>,
  cid: string,
  plainKey: string,
  columnsVersion: number,
  protoGetValue: unknown,
  protoGetUnique: unknown,
): readonly [Map<unknown, number>, boolean] {
  const rowCount = flatRows.length
  const allPlainVC =
    checkPlainRows(flatRows, columnsVersion, protoGetValue, cid) === 1
  let sawNonPlain = !allPlainVC
  const boxMap = new Map<unknown, [number]>()
  let out: Map<unknown, number> | undefined
  let lastVal: unknown = EMPTY_FACET_VAL
  let lastBox: [number] | undefined
  let i = 0

  for (; i < rowCount; i++) {
    const row = flatRows[i]!
    if (
      protoGetUnique !== undefined &&
      row.getUniqueValues === protoGetUnique &&
      !hasOwn(row, '_uniqueValuesCache')
    ) {
      const v = allPlainVC
        ? (row.original as Record<string, unknown> | null | undefined)?.[
            plainKey
          ]
        : readRowPlainOrCachedValue(
            row,
            cid,
            plainKey,
            columnsVersion,
            protoGetValue,
          )
      if (v === lastVal && lastBox) {
        lastBox[0]++
        continue
      }
      let box = boxMap.get(v)
      if (box !== undefined) {
        box[0]++
        lastVal = v
        lastBox = box
        continue
      }
      if (boxMap.size < (i < 2048 ? 512 : FACET_BOX_MAX)) {
        box = [1]
        boxMap.set(v, box)
        lastVal = v
        lastBox = box
        continue
      }
      out = spillBoxMap(boxMap)
      out.set(v, 1)
      break
    }

    sawNonPlain = true
    out = addUniqueValues(row, cid, i, boxMap, out)
    if (out) break
  }

  if (!out) return [spillBoxMap(boxMap), sawNonPlain]

  for (i++; i < rowCount; i++) {
    const r2 = flatRows[i]!
    if (
      protoGetUnique !== undefined &&
      r2.getUniqueValues === protoGetUnique &&
      !hasOwn(r2, '_uniqueValuesCache')
    ) {
      const v2 = allPlainVC
        ? (r2.original as Record<string, unknown> | null | undefined)?.[
            plainKey
          ]
        : readRowPlainOrCachedValue(
            r2,
            cid,
            plainKey,
            columnsVersion,
            protoGetValue,
          )
      const prev = out.get(v2)
      out.set(v2, prev === undefined ? 1 : prev + 1)
    } else {
      sawNonPlain = true
      addUniqueValues(r2, cid, i, boxMap, out)
    }
  }
  return [out, sawNonPlain]
}

function addFusedUniqueVal(
  u: number,
  v: unknown,
  rowIdx: number,
  uBoxMaps: Array<Map<unknown, [number]> | undefined>,
  uOuts: Array<Map<unknown, number> | undefined>,
  uLastV: Array<unknown>,
  uLastB: Array<[number] | undefined>,
): void {
  const bm = uBoxMaps[u]
  if (bm) {
    let box = bm.get(v)
    if (box !== undefined) {
      box[0]++
      uLastV[u] = v
      uLastB[u] = box
    } else if (bm.size < (rowIdx < 2048 ? 512 : FACET_BOX_MAX)) {
      box = [1]
      bm.set(v, box)
      uLastV[u] = v
      uLastB[u] = box
    } else {
      const out = spillBoxMap(bm)
      out.set(v, 1)
      uOuts[u] = out
      uBoxMaps[u] = undefined
      uLastB[u] = undefined
    }
  } else {
    addFacetCount(uOuts[u]!, v)
  }
}

/**
 * Registers `columnId` as an active faceted column for `table` and, when
 * multiple active plain-accessor faceted columns share the exact same
 * `flatRows` slice (>= 1024 rows), computes them in a single fused DRAM pass.
 */
export function tryFusedFacetPass<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  flatRows: Array<Row<TFeatures, TData>>,
  columnId: string,
  isUnique: boolean,
): readonly [boolean, unknown] {
  const state = getOrCreateFacetState(table)
  const activeSet = isUnique ? state.au : state.am
  activeSet.add(columnId)

  const rowCount = flatRows.length
  const facetFactory = table.options.features.facetedRowModel
  const protoGetValue = getRowProtoGetValue(table)
  if (
    rowCount < 1024 ||
    state.au.size + state.am.size < 2 ||
    protoGetValue === undefined ||
    (facetFactory && !stockFacetedFactories.has(facetFactory as object))
  ) {
    return NO_HIT
  }

  const columnFilters = table.atoms.columnFilters?.get()
  const globalFilter = table.atoms.globalFilter?.get()
  const hasGlobal = globalFilter != null && globalFilter !== ''

  let filteredOutIds: Set<string> | undefined
  if (
    !(
      ((!columnFilters?.length && !hasGlobal) ||
        table.options.manualFiltering) &&
      flatRows === getStockFlatRows(table.getPreFilteredRowModel())
    )
  ) {
    if (flatRows !== getStockFlatRows(table.getFilteredRowModel())) {
      return NO_HIT
    }
    if (columnFilters?.length) {
      filteredOutIds = new Set<string>()
      for (let i = 0; i < columnFilters.length; i++) {
        filteredOutIds.add(columnFilters[i]!.id)
      }
      if (filteredOutIds.has(columnId)) return NO_HIT
    }
  }

  const columnsVersion = getTableColumnsVersion(table)
  if (state.h.size) {
    for (const [k, entry] of state.h) {
      if (entry[0] !== flatRows) {
        ;(k[0] === 'u' ? state.au : state.am).delete(k.slice(2))
        state.h.delete(k)
      } else if (entry[2] !== columnsVersion) {
        state.h.delete(k)
      }
    }
    activeSet.add(columnId)
  }

  const flatById = getFlatColMap(table)
  const flatCache = state.c.get(flatRows)

  const uIds: Array<string> = []
  const uKeys: Array<string> = []
  const uBoxMaps: Array<Map<unknown, [number]> | undefined> = []
  const uOuts: Array<Map<unknown, number> | undefined> = []
  const uLastV: Array<unknown> = []
  const uLastB: Array<[number] | undefined> = []
  const mIds: Array<string> = []
  const mKeys: Array<string> = []
  const mMin: Array<number> = []
  const mMax: Array<number> = []
  const mFound: Array<number> = []
  let reqIncluded = false

  for (let pass = 0; pass < 2; pass++) {
    const wantUnique = pass === 0
    const set = wantUnique ? state.au : state.am
    for (const id of set) {
      if (filteredOutIds?.has(id)) continue
      const col = flatById ? flatById[id] : table.getColumn(id)
      const pk =
        col?.accessorFn &&
        !(wantUnique && col.columnDef.getUniqueValues) &&
        !hasOwn(col, 'getFacetedRowModel') &&
        isStockFn((col as { getFacetedRowModel?: unknown }).getFacetedRowModel)
          ? getPlainAccessorKey(col)
          : undefined
      if (pk === undefined) {
        set.delete(id)
        continue
      }
      const key = (wantUnique ? 'u:' : 'm:') + id
      const hHit = state.h.get(key)
      if (
        (hHit &&
          hHit[0] === flatRows &&
          hHit[1] === pk &&
          hHit[2] === columnsVersion) ||
        flatCache?.get(key)?.[0] === pk
      ) {
        continue
      }
      if (wantUnique === isUnique && id === columnId) reqIncluded = true
      if (wantUnique) {
        uIds.push(id)
        uKeys.push(pk)
        uBoxMaps.push(new Map())
        uOuts.push(undefined)
        uLastV.push(EMPTY_FACET_VAL)
        uLastB.push(undefined)
      } else {
        mIds.push(id)
        mKeys.push(pk)
        mMin.push(Infinity)
        mMax.push(-Infinity)
        mFound.push(0)
      }
    }
  }

  const uLen = uIds.length
  const mLen = mIds.length
  if (!reqIncluded || uLen + mLen < 2) return NO_HIT

  const allIds = uLen ? (mLen ? uIds.concat(mIds) : uIds) : mIds
  const allPlainVC =
    checkPlainRows(flatRows, columnsVersion, protoGetValue, allIds) === 1
  const protoGetUnique = getRowProtoGetUniqueValues(table)
  let sawNonPlain = !allPlainVC

  const [uk0, uk1, uk2, uk3] = uKeys
  const [mk0, mk1, mk2, mk3] = mKeys

  for (let i = 0; i < rowCount; i++) {
    const row = flatRows[i]!
    const orig = allPlainVC
      ? (row.original as Record<string, unknown> | null | undefined)
      : undefined

    if (
      uLen > 0 &&
      allPlainVC &&
      protoGetUnique !== undefined &&
      row.getUniqueValues === protoGetUnique &&
      !hasOwn(row, '_uniqueValuesCache')
    ) {
      for (let u = 0; u < uLen; u++) {
        const v =
          orig == null
            ? undefined
            : u === 0
              ? orig[uk0!]
              : u === 1
                ? orig[uk1!]
                : u === 2
                  ? orig[uk2!]
                  : u === 3
                    ? orig[uk3!]
                    : orig[uKeys[u]!]
        const lb = uLastB[u]
        if (v === uLastV[u] && lb) {
          lb[0]++
          continue
        }
        const bm = uBoxMaps[u]
        if (bm) {
          const box = bm.get(v)
          if (box !== undefined) {
            box[0]++
            uLastV[u] = v
            uLastB[u] = box
            continue
          }
        }
        addFusedUniqueVal(u, v, i, uBoxMaps, uOuts, uLastV, uLastB)
      }
    } else if (uLen > 0) {
      sawNonPlain = true
      const useGetUnique =
        protoGetUnique === undefined ||
        row.getUniqueValues !== protoGetUnique ||
        hasOwn(row, '_uniqueValuesCache')
      for (let u = 0; u < uLen; u++) {
        if (useGetUnique) {
          const values = row.getUniqueValues(uIds[u]!) as
            | Array<unknown>
            | undefined
          if (values) {
            for (let j = 0; j < values.length; j++) {
              addFusedUniqueVal(
                u,
                values[j],
                i,
                uBoxMaps,
                uOuts,
                uLastV,
                uLastB,
              )
            }
          }
        } else {
          addFusedUniqueVal(
            u,
            readRowPlainOrCachedValue(
              row,
              uIds[u]!,
              uKeys[u],
              columnsVersion,
              protoGetValue,
            ),
            i,
            uBoxMaps,
            uOuts,
            uLastV,
            uLastB,
          )
        }
      }
    }

    for (let m = 0; m < mLen; m++) {
      const raw = allPlainVC
        ? orig == null
          ? undefined
          : m === 0
            ? orig[mk0!]
            : m === 1
              ? orig[mk1!]
              : m === 2
                ? orig[mk2!]
                : m === 3
                  ? orig[mk3!]
                  : orig[mKeys[m]!]
        : readRowPlainOrCachedValue(
            row,
            mIds[m]!,
            mKeys[m],
            columnsVersion,
            protoGetValue,
          )
      const val = typeof raw === 'number' ? raw : toFacetNumber(raw)
      if (val < mMin[m]!) mMin[m] = val
      if (val > mMax[m]!) mMax[m] = val
      if (val === val) mFound[m] = 1
    }
  }

  state.vf = undefined
  state.vm = 0
  if (sawNonPlain) state.c.delete(flatRows)

  let reqResult: unknown
  for (let u = 0; u < uLen; u++) {
    const id = uIds[u]!
    const pk = uKeys[u]!
    const bm = uBoxMaps[u]
    const res = bm ? spillBoxMap(bm) : uOuts[u]!
    if (res.size > FACET_BOX_MAX) state.au.delete(id)
    if (isUnique && id === columnId) {
      reqResult = res
    } else {
      state.h.set('u:' + id, [flatRows, pk, columnsVersion, res])
    }
    if (!sawNonPlain && res.size <= FACET_BOX_MAX) {
      setCachedFacet(table, flatRows, 'u:' + id, pk, res)
    }
  }
  for (let m = 0; m < mLen; m++) {
    const id = mIds[m]!
    const pk = mKeys[m]!
    const res: [number, number] | undefined = mFound[m]
      ? [mMin[m]!, mMax[m]!]
      : undefined
    if (!isUnique && id === columnId) {
      reqResult = res
    } else {
      state.h.set('m:' + id, [flatRows, pk, columnsVersion, res])
    }
    if (!sawNonPlain) {
      setCachedFacet(table, flatRows, 'm:' + id, pk, res)
    }
  }
  return [true, reqResult]
}

export function getFacetedColumns<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  columnId: string,
  requireAccessor: boolean,
): Array<FacetedColumnSpec> {
  const cols: Array<FacetedColumnSpec> = []
  if (columnId !== '__global__') {
    const col = table.getColumn(columnId)
    if (!requireAccessor || col?.accessorFn) {
      cols.push([
        columnId,
        col ? getPlainAccessorKey(col) : undefined,
        Boolean(col?.columnDef.getUniqueValues),
      ])
    }
  } else {
    const leafColumns = table.getAllLeafColumns()
    const flatById = getFlatColMap(table)
    for (let c = 0; c < leafColumns.length; c++) {
      const col = leafColumns[c]!
      if (getCanGlobalFilter(col)) {
        const resolved = flatById ? flatById[col.id] : table.getColumn(col.id)
        if (!requireAccessor || resolved?.accessorFn) {
          cols.push([
            col.id,
            resolved ? getPlainAccessorKey(resolved) : undefined,
            Boolean(resolved?.columnDef.getUniqueValues),
          ])
        }
      }
    }
  }
  return cols
}

export function getFacetedMemoDeps<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  columnId: string,
): [Array<Row<TFeatures, TData>>, ...Array<unknown>] {
  const isGlobal = columnId === '__global__'
  const column = isGlobal ? undefined : table.getColumn(columnId)
  const rowModel = isGlobal
    ? callMemoOrStaticFn(table, 'getGlobalFacetedRowModel', (t) =>
        column_getFacetedRowModel(globalFacetCol as never, t),
      )
    : column
      ? callMemoOrStaticFn(
          column,
          'getFacetedRowModel',
          column_getFacetedRowModel,
          table,
        )
      : table.getPreFilteredRowModel()
  const flatRows = getStockFlatRows(rowModel) ?? rowModel.flatRows

  if (!isGlobal) {
    return [
      flatRows,
      column?.id,
      column ? (getPlainAccessorKey(column) ?? column.accessorFn) : undefined,
      column?.columnDef.getUniqueValues,
    ]
  }

  const o = table.options
  const deps: [Array<Row<TFeatures, TData>>, ...Array<unknown>] = [
    flatRows,
    o.enableGlobalFilter,
    o.enableFilters,
    o.getColumnCanGlobalFilter,
  ]
  const leafColumns = table.getAllLeafColumns()
  const flatById = getFlatColMap(table)
  for (let c = 0; c < leafColumns.length; c++) {
    const col = leafColumns[c]!
    if (getCanGlobalFilter(col)) {
      const resolved = flatById ? flatById[col.id] : table.getColumn(col.id)
      deps.push(
        col.id,
        resolved
          ? (getPlainAccessorKey(resolved) ?? resolved.accessorFn)
          : undefined,
        resolved?.columnDef.getUniqueValues,
      )
    }
  }
  return deps
}
