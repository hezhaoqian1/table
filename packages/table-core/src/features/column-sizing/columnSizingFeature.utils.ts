import { getPinnedVisibleLeafColumns } from '../../core/featureStubs'
import { cloneState, hasOwn, makeObjectMap } from '../../utils'
import type { ColumnPinningPosition } from '../column-pinning/columnPinningFeature.types'
import type { CellData, RowData, Updater } from '../../types/type-utils'
import type { TableFeatures } from '../../types/TableFeatures'
import type { Table_Internal } from '../../types/Table'
import type { Header } from '../../types/Header'
import type { Column_Internal } from '../../types/Column'
import type {
  ColumnOffsets,
  ColumnOffsetsByPosition,
  ColumnSizingState,
} from './columnSizingFeature.types'

type ColList<TFeatures extends TableFeatures, TData extends RowData> = Array<
  Column_Internal<TFeatures, TData, unknown>
>

type RegionData<TFeatures extends TableFeatures, TData extends RowData> = [
  ColList<TFeatures, TData>,
  Array<number>,
  ColumnOffsets,
  number,
]

type SizingLayout<TFeatures extends TableFeatures, TData extends RowData> = [
  unknown,
  unknown,
  unknown,
  unknown,
  unknown,
  unknown,
  unknown,
  ColumnSizingState | undefined,
  RegionData<TFeatures, TData>,
  RegionData<TFeatures, TData>,
  RegionData<TFeatures, TData>,
  RegionData<TFeatures, TData>,
  ColumnOffsetsByPosition,
]

const headerGroupStarts = /* @__PURE__ */ new WeakMap<
  object,
  [ColumnSizingState | undefined, unknown, Array<number>]
>()

function getStateSource<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  const o = table.options
  return !o.atoms && !o.state ? table.baseAtoms : table.atoms
}

function getSizing<TFeatures extends TableFeatures, TData extends RowData>(
  table: Table_Internal<TFeatures, TData>,
): ColumnSizingState | undefined {
  return getStateSource(table).columnSizing?.get()
}

function resolveColSize<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData,
>(
  column: Column_Internal<TFeatures, TData, TValue>,
  sizing: ColumnSizingState | undefined,
): number {
  const columnSize =
    sizing && hasOwn(sizing, column.id) ? sizing[column.id] : undefined
  const def = column.columnDef
  return Math.min(
    Math.max(def.minSize ?? 20, columnSize ?? def.size ?? 150),
    def.maxSize ?? Number.MAX_SAFE_INTEGER,
  )
}

function resolveHeaderSize<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData,
>(
  header: Header<TFeatures, TData, TValue>,
  sizing: ColumnSizingState | undefined,
): number {
  const sub = header.subHeaders
  if (!sub.length) return resolveColSize(header.column, sizing)
  let sum = 0
  for (let i = 0; i < sub.length; i++) sum += resolveHeaderSize(sub[i]!, sizing)
  return sum
}

function buildRegion<TFeatures extends TableFeatures, TData extends RowData>(
  table: Table_Internal<TFeatures, TData>,
  pos: ColumnPinningPosition | 'center' | undefined,
  sizing: ColumnSizingState | undefined,
  prev?: RegionData<TFeatures, TData>,
): RegionData<TFeatures, TData> {
  const cols = prev
    ? prev[0]
    : (getPinnedVisibleLeafColumns(table, pos) as ColList<TFeatures, TData>)
  const len = cols.length
  if (prev) {
    let i = 0
    while (i < len && resolveColSize(cols[i]!, sizing) === prev[1][i]) i++
    if (i === len) return prev
  }
  const starts = makeObjectMap<number>()
  const afters = makeObjectMap<number>()
  const sizes = new Array<number>(len)
  let start = 0
  for (let i = 0; i < len; i++) {
    const col = cols[i]!
    const size = resolveColSize(col, sizing)
    sizes[i] = size
    starts[col.id] = start
    start += size
  }
  let after = 0
  for (let i = len - 1; i >= 0; i--) {
    afters[cols[i]!.id] = after
    after += sizes[i]!
  }
  return [cols, sizes, { starts, afters }, start]
}

function getSizingLayout<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>): SizingLayout<TFeatures, TData> {
  const o = table.options
  const s = getStateSource(table)
  const z = s.columnSizing?.get()
  const d0 = o.columns
  const d1 = o.defaultColumn
  const d2 = s.columnOrder?.get()
  const d3 = s.columnPinning?.get()
  const d4 = s.columnVisibility?.get()
  const d5 = s.grouping?.get()
  const d6 = o.groupedColumnMode

  const t = table as unknown as { _sz?: SizingLayout<TFeatures, TData> }
  const p = t._sz
  const same =
    p &&
    p[0] === d0 &&
    p[1] === d1 &&
    p[2] === d2 &&
    p[3] === d3 &&
    p[4] === d4 &&
    p[5] === d5 &&
    p[6] === d6
  if (same && p[7] === z) return p

  const st = buildRegion(table, 'start', z, same ? p[10] : undefined)
  const en = buildRegion(table, 'end', z, same ? p[11] : undefined)
  const all = buildRegion(table, undefined, z, same ? p[8] : undefined)
  const ct =
    st[0].length || en[0].length
      ? buildRegion(table, 'center', z, same ? p[9] : undefined)
      : all
  const off =
    same && all === p[8] && ct === p[9] && st === p[10] && en === p[11]
      ? p[12]
      : { all: all[2], center: ct[2], start: st[2], end: en[2] }

  return (t._sz = [d0, d1, d2, d3, d4, d5, d6, z, all, ct, st, en, off])
}

/**
 * Creates the default committed column sizing state.
 *
 * The feature default is an empty map, so columns fall back to their column def
 * size or the built-in sizing defaults.
 *
 * @example
 * ```ts
 * const sizing = getDefaultColumnSizingState()
 * ```
 */
export function getDefaultColumnSizingState(): ColumnSizingState {
  return makeObjectMap()
}

/**
 * Creates the built-in sizing defaults for column definitions.
 *
 * Columns default to `size: 150`, `minSize: 20`, and
 * `maxSize: Number.MAX_SAFE_INTEGER` unless overridden by column definitions or
 * table defaults.
 *
 * @example
 * ```ts
 * const defaults = getDefaultColumnSizingColumnDef()
 * ```
 */
export function getDefaultColumnSizingColumnDef() {
  return {
    size: 150,
    minSize: 20,
    maxSize: Number.MAX_SAFE_INTEGER,
  }
}

/**
 * Resolves a column's current pixel size.
 *
 * Committed `state.columnSizing[column.id]` wins over `columnDef.size`, then the
 * built-in default size. The result is clamped between min and max size.
 *
 * @example
 * ```ts
 * const width = column_getSize(column)
 * ```
 */
export function column_getSize<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(column: Column_Internal<TFeatures, TData, TValue>): number {
  return resolveColSize(column, getSizing(column.table))
}

/**
 * Builds start and after offset maps for every visible leaf column, computed
 * once per pinning region plus the full visible list.
 *
 * A single table-level memo of this result backs all `column.getStart()` and
 * `column.getAfter()` calls with O(1) lookups.
 *
 * @example
 * ```ts
 * const offsets = table_getColumnOffsets(table)
 * const startOffset = offsets.start.starts[column.id]
 * ```
 */
export function table_getColumnOffsets<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>): ColumnOffsetsByPosition {
  return getSizingLayout(table)[12]
}

function getColumnOffset<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData,
>(
  column: Column_Internal<TFeatures, TData, TValue>,
  position: ColumnPinningPosition | 'center' | undefined,
  side: 'starts' | 'afters',
): number {
  return getSizingLayout(column.table)[12][position || 'all'][side][column.id] ?? 0
}

export function column_getStart<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(
  column: Column_Internal<TFeatures, TData, TValue>,
  position?: ColumnPinningPosition | 'center',
): number {
  return getColumnOffset(column, position, 'starts')
}

/**
 * Computes the offset from the end edge of a pinning region after this column.
 *
 * The value is the sum of all following visible leaf column sizes in the
 * requested region.
 *
 * @example
 * ```ts
 * const endOffset = column_getAfter(column, 'end')
 * ```
 */
export function column_getAfter<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(
  column: Column_Internal<TFeatures, TData, TValue>,
  position?: ColumnPinningPosition | 'center',
): number {
  return getColumnOffset(column, position, 'afters')
}

/**
 * Removes this column's committed size override.
 *
 * After reset, the column resolves size from `columnDef.size` or built-in
 * defaults again.
 *
 * @example
 * ```ts
 * column_resetSize(column)
 * ```
 */
export function column_resetSize<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(column: Column_Internal<TFeatures, TData, TValue>) {
  table_setColumnSizing(column.table, (old) => {
    const rest = Object.assign(makeObjectMap<number>(), old)
    delete rest[column.id]
    return rest
  })
}

/**
 * Computes a header's rendered size from its leaf headers.
 *
 * Group headers sum the sizes of all descendant leaf columns. Leaf headers use
 * their column's current size.
 *
 * @example
 * ```ts
 * const width = header_getSize(header)
 * ```
 */
export function header_getSize<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(header: Header<TFeatures, TData, TValue>): number {
  return resolveHeaderSize(header, getSizing(header.column.table))
}

/**
 * Computes a header's offset from the start of its header group.
 *
 * The offset is the previous sibling header's start plus size, or `0` for the
 * first header in the group.
 *
 * @example
 * ```ts
 * const offset = header_getStart(header)
 * ```
 */
export function header_getStart<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(header: Header<TFeatures, TData, TValue>): number {
  const idx = header.index
  const hg = header.headerGroup
  if (idx <= 0 || !hg) return 0
  const headers = hg.headers
  const len = headers.length
  const table = header.column.table
  const sizing = getSizing(table)
  const defCol = table.options.defaultColumn
  const entry = headerGroupStarts.get(hg)
  if (
    entry &&
    entry[0] === sizing &&
    entry[1] === defCol &&
    entry[2].length === len
  ) {
    return entry[2][idx] ?? 0
  }
  const starts = new Array<number>(len)
  let acc = 0
  for (let i = 0; i < len; i++) {
    starts[i] = acc
    acc += resolveHeaderSize(headers[i]!, sizing)
  }
  headerGroupStarts.set(hg, [sizing, defCol, starts])
  return starts[idx] ?? 0
}

// Table APIs

/**
 * Routes a committed column sizing updater through the table's sizing handler.
 *
 * The updater may be a next size map or a function of the previous map,
 * matching the instance `table.setColumnSizing` behavior.
 *
 * @example
 * ```ts
 * table_setColumnSizing(table, (old) => ({ ...old, age: 96 }))
 * ```
 */
export function table_setColumnSizing<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  updater: Updater<ColumnSizingState>,
) {
  // Unguarded: this is updated continuously during `onChange` resize mode.
  // Avoid a full map comparison on every animation-frame-scale write.
  table.options.onColumnSizingChange?.(updater)
}

/**
 * Resets `columnSizing` to the configured initial state or feature default.
 *
 * With no argument, the reset clones `table.initialState.columnSizing` when it
 * exists. Passing `true` ignores initial state and resets to `{}`.
 *
 * @example
 * ```ts
 * table_resetColumnSizing(table)
 * table_resetColumnSizing(table, true)
 * ```
 */
export function table_resetColumnSizing<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>, defaultState?: boolean) {
  table_setColumnSizing(
    table,
    defaultState
      ? makeObjectMap()
      : Object.assign(
          makeObjectMap<number>(),
          cloneState(table.initialState.columnSizing ?? {}),
        ),
  )
}

/**
 * Sums the rendered size of the full table header row.
 *
 * This includes start, center, and end columns in the main header group.
 *
 * @example
 * ```ts
 * const width = table_getTotalSize(table)
 * ```
 */
export function table_getTotalSize<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  return getSizingLayout(table)[8][3]
}

/**
 * Sums the sizes of the visible leaf columns pinned to the logical start
 * region.
 *
 * An empty start pinning region returns `0`.
 *
 * @example
 * ```ts
 * const width = table_getStartTotalSize(table)
 * ```
 */
export function table_getStartTotalSize<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  return getSizingLayout(table)[10][3]
}

/**
 * Sums the sizes of the visible leaf columns that are not pinned.
 *
 * An empty center region returns `0`.
 *
 * @example
 * ```ts
 * const width = table_getCenterTotalSize(table)
 * ```
 */
export function table_getCenterTotalSize<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  return getSizingLayout(table)[9][3]
}

/**
 * Sums the sizes of the visible leaf columns pinned to the logical end region.
 *
 * An empty end pinning region returns `0`.
 *
 * @example
 * ```ts
 * const width = table_getEndTotalSize(table)
 * ```
 */
export function table_getEndTotalSize<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>) {
  return getSizingLayout(table)[11][3]
}
