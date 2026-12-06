import {
  getCanonicalStockSources,
  getTableStockTracker,
  tryFnSource,
} from './stockDefaultsProbe'
import type { TableStockTracker } from './stockDefaultsProbe'
import type { FlexRenderProps, LitRenderable } from './flexRender'
import type {
  Cell,
  CellData,
  Header,
  RowData,
  TableFeatures,
} from '@tanstack/table-core'

type UnknownFn = (...args: Array<unknown>) => unknown

const hasOwn = Object.prototype.hasOwnProperty

const verifiedStockCellFns = /* @__PURE__ */ new WeakSet<UnknownFn>()
const nonStockCellFns = /* @__PURE__ */ new WeakSet<UnknownFn>()
const verifiedStockHeaderFns = /* @__PURE__ */ new WeakSet<UnknownFn>()
const nonStockHeaderFns = /* @__PURE__ */ new WeakSet<UnknownFn>()
const verifiedStockPlainAccessorFns = /* @__PURE__ */ new WeakSet<UnknownFn>()
const nonStockPlainAccessorFns = /* @__PURE__ */ new WeakSet<UnknownFn>()

let lastStockCell: UnknownFn | undefined
let lastStockHeader: UnknownFn | undefined

function isStockCellFn(fn: UnknownFn): boolean {
  if (fn === lastStockCell) {
    return true
  }
  if (verifiedStockCellFns.has(fn)) {
    lastStockCell = fn
    return true
  }
  if (nonStockCellFns.has(fn)) {
    return false
  }
  const canonical = getCanonicalStockSources()?.cell
  if (canonical === undefined) {
    return false
  }
  if (tryFnSource(fn) === canonical) {
    verifiedStockCellFns.add(fn)
    lastStockCell = fn
    return true
  }
  nonStockCellFns.add(fn)
  return false
}

function isStockHeaderFn(fn: UnknownFn): boolean {
  if (fn === lastStockHeader) {
    return true
  }
  if (verifiedStockHeaderFns.has(fn)) {
    lastStockHeader = fn
    return true
  }
  if (nonStockHeaderFns.has(fn)) {
    return false
  }
  const canonical = getCanonicalStockSources()?.header
  if (canonical === undefined) {
    return false
  }
  if (tryFnSource(fn) === canonical) {
    verifiedStockHeaderFns.add(fn)
    lastStockHeader = fn
    return true
  }
  nonStockHeaderFns.add(fn)
  return false
}

function isStockPlainAccessorFn(fn: unknown): boolean {
  if (typeof fn !== 'function') {
    return false
  }
  const typed = fn as UnknownFn
  if (verifiedStockPlainAccessorFns.has(typed)) {
    return true
  }
  if (nonStockPlainAccessorFns.has(typed)) {
    return false
  }
  const canonical = getCanonicalStockSources()?.plainAccessor
  if (canonical === undefined) {
    return false
  }
  if (tryFnSource(typed) === canonical) {
    verifiedStockPlainAccessorFns.add(typed)
    return true
  }
  nonStockPlainAccessorFns.add(typed)
  return false
}

function formatStockCellValue(val: unknown): LitRenderable {
  if (typeof val === 'string') {
    return val
  }
  const rendered = (val as { toString?: () => unknown } | null | undefined)
    ?.toString?.()
  return (rendered ?? null) as LitRenderable
}

function resolvePlainAccessorKey(
  table: { getColumn: (id: string) => unknown },
  col: {
    id: string
    accessorFn?: unknown
    columnDef: { accessorKey?: unknown; accessorFn?: unknown }
  },
  tableOptions: { columns?: unknown; defaultColumn?: unknown },
  tracker: TableStockTracker,
): string | undefined {
  if (
    tracker.cachedColumns !== tableOptions.columns ||
    tracker.cachedDefaultColumn !== tableOptions.defaultColumn
  ) {
    tracker.cachedColumns = tableOptions.columns
    tracker.cachedDefaultColumn = tableOptions.defaultColumn
    tracker.plainById = Object.create(null) as TableStockTracker['plainById']
  }

  const colId = col.id
  const fn = col.accessorFn
  const rawKey = col.columnDef.accessorKey
  const cached = tracker.plainById[colId]
  if (cached !== undefined) {
    if (cached.col !== col) {
      return undefined
    }
    if (cached.fn === fn && cached.rawKey === rawKey) {
      return cached.key
    }
  }

  if (table.getColumn(colId) !== col) {
    return undefined
  }

  const key =
    !col.columnDef.accessorFn &&
    typeof rawKey === 'string' &&
    rawKey.length > 0 &&
    !rawKey.includes('.') &&
    isStockPlainAccessorFn(fn)
      ? rawKey
      : undefined
  tracker.plainById[colId] = { col, fn, rawKey, key }
  return key
}

function renderStockDefaultHeader(def: {
  accessorKey?: unknown
  accessorFn?: unknown
  id?: string
}): LitRenderable {
  if (def.accessorKey) {
    return def.accessorKey as LitRenderable
  }
  if (def.accessorFn) {
    return def.id as LitRenderable
  }
  return null
}

function renderCellTemplate<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(
  comp: unknown,
  cell: Cell<TFeatures, TData, TValue>,
  tracker: TableStockTracker | undefined,
  allowPlainAccessor: boolean,
): LitRenderable {
  if (comp === null || comp === undefined) {
    return null
  }
  if (typeof comp !== 'function') {
    return comp as LitRenderable
  }

  const typedComp = comp as UnknownFn
  if (typedComp === lastStockCell || isStockCellFn(typedComp)) {
    if (tracker !== undefined && tracker.cellGetContext === cell.getContext) {
      if (
        allowPlainAccessor &&
        tracker.cellRenderValue === cell.renderValue &&
        tracker.cellGetValue === cell.getValue &&
        tracker.rowGetValue === cell.row.getValue &&
        tracker.tableGetColumn === cell.table.getColumn
      ) {
        const tableOptions = cell.table.options as {
          columns?: unknown
          defaultColumn?: unknown
          renderFallbackValue?: unknown
        }
        const plainKey = resolvePlainAccessorKey(
          cell.table,
          cell.column as unknown as {
            id: string
            accessorFn?: unknown
            columnDef: { accessorKey?: unknown; accessorFn?: unknown }
          },
          tableOptions,
          tracker,
        )
        if (plainKey !== undefined) {
          const row = cell.row as unknown as {
            original: unknown
            _valuesCache?: Record<string, unknown>
          }
          const vc = hasOwn.call(row, '_valuesCache')
            ? row._valuesCache
            : undefined
          if (!vc || !hasOwn.call(vc, cell.column.id)) {
            const orig = row.original
            if (orig !== null && orig !== undefined) {
              const raw = (orig as Record<string, unknown>)[plainKey]
              if (typeof raw === 'string') {
                return raw
              }
              return formatStockCellValue(
                raw ?? tableOptions.renderFallbackValue,
              )
            }
          }
        }
      }
      return formatStockCellValue(cell.renderValue())
    }
    return typedComp(cell.getContext()) as LitRenderable
  }

  return typedComp(cell.getContext()) as LitRenderable
}

export function renderCellDirect<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(
  cell: Cell<TFeatures, TData, TValue>,
  tracker: TableStockTracker | undefined,
): LitRenderable {
  const columnDef = cell.column.columnDef
  const groupingCell = cell as typeof cell & {
    getIsAggregated?: () => boolean
    getIsPlaceholder?: () => boolean
  }

  if (groupingCell.getIsAggregated?.()) {
    const groupingColumnDef = columnDef as typeof columnDef & {
      aggregatedCell?: typeof columnDef.cell
    }
    return renderCellTemplate(
      groupingColumnDef.aggregatedCell ?? columnDef.cell,
      cell,
      tracker,
      false,
    )
  }

  if (groupingCell.getIsPlaceholder?.()) {
    return null
  }

  return renderCellTemplate(columnDef.cell, cell, tracker, true)
}

export function renderHeaderDirect<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(
  header: Header<TFeatures, TData, TValue>,
  tracker: TableStockTracker | undefined,
): LitRenderable {
  const comp: unknown = header.column.columnDef.header
  if (comp === null || comp === undefined) {
    return null
  }
  if (typeof comp !== 'function') {
    return comp as LitRenderable
  }
  const typedComp = comp as UnknownFn
  if (typedComp === lastStockHeader || isStockHeaderFn(typedComp)) {
    if (
      tracker !== undefined &&
      tracker.headerGetContext === header.getContext
    ) {
      return renderStockDefaultHeader(header.column.columnDef)
    }
    return typedComp(header.getContext()) as LitRenderable
  }
  return typedComp(header.getContext()) as LitRenderable
}

export function renderFooterDirect<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(footer: Header<TFeatures, TData, TValue>): LitRenderable {
  const comp: unknown = footer.column.columnDef.footer
  if (comp === null || comp === undefined) {
    return null
  }
  if (typeof comp !== 'function') {
    return comp as LitRenderable
  }
  return (comp as UnknownFn)(footer.getContext()) as LitRenderable
}

export function renderFlexRenderWithTracker<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(
  props: FlexRenderProps<TFeatures, TData, TValue>,
  boundTable: unknown,
  boundTracker: TableStockTracker | undefined,
): LitRenderable {
  const cell = props.cell
  if (cell) {
    const tracker =
      cell.table === boundTable
        ? boundTracker
        : getTableStockTracker(cell.table)
    return renderCellDirect(cell, tracker)
  }

  const header = props.header
  if (header) {
    const tracker =
      header.column.table === boundTable
        ? boundTracker
        : getTableStockTracker(header.column.table)
    return renderHeaderDirect(header, tracker)
  }

  const footer = props.footer
  if (footer) {
    return renderFooterDirect(footer)
  }

  return null
}
