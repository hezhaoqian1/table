import {
  column_getSize,
  header_getSize,
  table_setColumnSizing,
} from '../column-sizing/columnSizingFeature.utils'
import { cloneState, hasOwn, makeObjectMap } from '../../utils'
import type { CellData, RowData, Updater } from '../../types/type-utils'
import type { TableFeatures } from '../../types/TableFeatures'
import type { Table_Internal } from '../../types/Table'
import type { Header } from '../../types/Header'
import type { Column_Internal } from '../../types/Column'
import type { ColumnSizingState } from '../column-sizing/columnSizingFeature.types'
import type { columnResizingState } from './columnResizingFeature.types'

/**
 * Creates the default transient column resizing state.
 *
 * The feature default represents no active drag interaction. Reset APIs use
 * this value when `defaultState` is `true`.
 *
 * @example
 * ```ts
 * const resizeInfo = getDefaultColumnResizingState()
 * ```
 */
export function getDefaultColumnResizingState(): columnResizingState {
  return {
    startOffset: null,
    startSize: null,
    deltaOffset: null,
    deltaPercentage: null,
    isResizingColumn: false,
    columnSizingStart: [],
  }
}

/**
 * Checks whether this column can start a resize interaction.
 *
 * Both `columnDef.enableResizing` and table `enableColumnResizing` default to
 * `true`.
 *
 * @example
 * ```ts
 * const canResize = column_getCanResize(column)
 * ```
 */
export function column_getCanResize<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(column: Column_Internal<TFeatures, TData, TValue>) {
  return (
    (column.columnDef.enableResizing ?? true) &&
    (column.table.options.enableColumnResizing ?? true)
  )
}

/**
 * Checks whether this column is the active column resize target.
 *
 * The value is read from `state.columnResizing.isResizingColumn`.
 *
 * @example
 * ```ts
 * const isResizing = column_getIsResizing(column)
 * ```
 */
export function column_getIsResizing<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(column: Column_Internal<TFeatures, TData, TValue>) {
  return (
    column.table.atoms.columnResizing?.get()?.isResizingColumn === column.id
  )
}

function applyColumnSizing(
  old: ColumnSizingState,
  columnSizingStart: ReadonlyArray<[string, number]>,
  deltaOffset: number,
  deltaPercentage: number,
): ColumnSizingState {
  const len = columnSizingStart.length
  let target: ColumnSizingState | undefined
  for (let i = 0; i < len; i++) {
    const entry = columnSizingStart[i]!
    const id = entry[0]
    const headerSize = entry[1]
    const nextSize =
      Math.round(
        Math.max(
          headerSize > 0
            ? headerSize + headerSize * deltaPercentage
            : deltaOffset / len,
          0,
        ) * 100,
      ) / 100
    if (!target) {
      if (hasOwn(old, id) && old[id] === nextSize) continue
      target = Object.assign(makeObjectMap<number>(), old)
    }
    target[id] = nextSize
  }
  return target ?? old
}

const resizeHandlers = /* @__PURE__ */ new WeakMap<
  object,
  (event: unknown) => void
>()

/**
 * Creates the pointer/touch start handler for resizing a header.
 *
 * The handler records starting sizes for all leaf headers, tracks drag deltas,
 * writes transient resize info, and commits column sizes on change or drag end
 * depending on `columnResizeMode`.
 *
 * @example
 * ```ts
 * const onMouseDown = header_getResizeHandler(header)
 * ```
 */
export function header_getResizeHandler<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(header: Header<TFeatures, TData, TValue>, _contextDocument?: Document) {
  if (!_contextDocument) {
    const cached = resizeHandlers.get(header)
    if (cached) return cached
  }

  const handler = (event: unknown) => {
    const table = header.table
    const column = table.getColumn(header.column.id)!
    if (!column_getCanResize(column)) {
      return
    }

    const isTouch = isTouchStartEvent(event)
    if (isTouch && event.touches.length > 1) return

    const startSize = header_getSize(header)

    const columnSizingStart: Array<[string, number]> = header
      .getLeafHeaders()
      .map((leafHeader) => [
        leafHeader.column.id,
        column_getSize(leafHeader.column),
      ])

    const clientX = isTouch
      ? Math.round(event.touches[0]!.clientX)
      : (event as MouseEvent).clientX

    const updateOffset = (isEnd: boolean, clientXPos?: number) => {
      if (typeof clientXPos !== 'number') {
        return
      }

      const isCommit = table.options.columnResizeMode === 'onChange' || isEnd
      const isRtl = table.options.columnResizeDirection === 'rtl'

      // one notification flush per tick instead of two
      table._reactivity.batch(() => {
        let committedStart: ReadonlyArray<[string, number]> | undefined
        let committedDeltaOffset = 0
        let committedDeltaPercentage = 0
        let isSync = true

        table_setColumnResizing(table, (old) => {
          const deltaOffset =
            (clientXPos - (old.startOffset ?? 0)) * (isRtl ? -1 : 1)
          const oldStartSize = old.startSize ?? 0
          const deltaPercentage = Math.max(
            oldStartSize > 0 ? deltaOffset / oldStartSize : 0,
            -0.999999,
          )

          // Capture the delta primitives without allocating an intermediate map
          if (isCommit && isSync) {
            committedStart = old.columnSizingStart
            committedDeltaOffset = deltaOffset
            committedDeltaPercentage = deltaPercentage
          }

          return {
            ...old,
            deltaOffset,
            deltaPercentage,
          }
        })
        isSync = false

        if (isCommit) {
          table_setColumnSizing(table, (old) => {
            let start = committedStart
            let dOff = committedDeltaOffset
            let dPct = committedDeltaPercentage
            if (!start) {
              const currentResizing = table.atoms.columnResizing?.get()
              const activeStart = currentResizing?.columnSizingStart.length
                ? currentResizing
                : undefined
              start = activeStart?.columnSizingStart ?? columnSizingStart
              dOff =
                (clientXPos - (activeStart?.startOffset ?? clientX)) *
                (isRtl ? -1 : 1)
              const baseSize = activeStart?.startSize ?? startSize
              dPct = Math.max(baseSize > 0 ? dOff / baseSize : 0, -0.999999)
            }
            return applyColumnSizing(old, start, dOff, dPct)
          })
        }
      })
    }

    // Pointer devices can report at several times the display refresh rate,
    // and every update between frames is overwritten by the next one. Apply
    // the first move of a frame immediately, then coalesce the rest into one
    // update per animation frame.
    let moveRafId: number | null = null
    let hasPendingMove = false
    let latestMoveX: number | undefined
    let lastAppliedX = clientX

    const flushMove = () => {
      const x = latestMoveX
      if (hasPendingMove && x !== lastAppliedX) {
        hasPendingMove = false
        lastAppliedX = x!
        updateOffset(false, x)
        moveRafId = requestAnimationFrame(flushMove)
      } else {
        hasPendingMove = false
        moveRafId = null
      }
    }

    const onMove = (clientXPos?: number) => {
      if (typeof clientXPos !== 'number') return
      latestMoveX = clientXPos
      if (moveRafId !== null) {
        hasPendingMove = true
      } else if (clientXPos !== lastAppliedX) {
        lastAppliedX = clientXPos
        updateOffset(false, clientXPos)
        if (typeof requestAnimationFrame === 'function') {
          moveRafId = requestAnimationFrame(flushMove)
        }
      }
    }

    const contextDocument =
      _contextDocument || (typeof document !== 'undefined' ? document : null)

    const onEnd = (clientXPos?: number) => {
      for (const [type, fn] of listeners) {
        contextDocument?.removeEventListener(type, fn)
      }
      if (moveRafId !== null) {
        cancelAnimationFrame(moveRafId)
        moveRafId = null
        hasPendingMove = false
      }

      // batch the 'end' commit and the reset into one notification flush
      table._reactivity.batch(() => {
        // touchend events carry no touch position, so fall back to the last
        // observed move position for the final commit
        updateOffset(true, clientXPos ?? latestMoveX)

        table_setColumnResizing(table, (old) => ({
          ...old,
          ...getDefaultColumnResizingState(),
        }))
      })
    }

    const wrap =
      (fn: (x?: number) => void): EventListener =>
      (e) => {
        if (isTouch) {
          if (e.cancelable) {
            e.preventDefault()
            e.stopPropagation()
          }
          fn((e as TouchEvent).touches[0]?.clientX)
        } else {
          fn((e as MouseEvent).clientX)
        }
      }
    const listeners: Array<[string, EventListener]> = isTouch
      ? [
          ['touchmove', wrap(onMove)],
          ['touchend', wrap(onEnd)],
          ['touchcancel', () => onEnd()],
        ]
      : [
          ['mousemove', wrap(onMove)],
          ['mouseup', wrap(onEnd)],
        ]

    const passiveIfSupported = passiveEventSupported()
      ? { passive: false }
      : false
    for (const [type, fn] of listeners) {
      contextDocument?.addEventListener(type, fn, passiveIfSupported)
    }

    table_setColumnResizing(table, (old) => ({
      ...old,
      startOffset: clientX,
      startSize,
      deltaOffset: 0,
      deltaPercentage: 0,
      columnSizingStart,
      isResizingColumn: column.id,
    }))
  }

  if (!_contextDocument) {
    resizeHandlers.set(header, handler)
  }
  return handler
}

/**
 * Routes a transient column resizing updater through the table's resize handler.
 *
 * This state tracks the active drag interaction; committed widths live in
 * `columnSizing`.
 *
 * @example
 * ```ts
 * table_setColumnResizing(table, (old) => ({ ...old, deltaOffset: 12 }))
 * ```
 */
export function table_setColumnResizing<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(
  table: Table_Internal<TFeatures, TData>,
  updater: Updater<columnResizingState>,
) {
  // Unguarded: pointer moves intentionally produce high-frequency transient
  // state. The local resize calculations already decide whether a write is
  // necessary.
  table.options.onColumnResizingChange?.(updater)
}

/**
 * Resets `columnResizing` to the configured initial state or feature default.
 *
 * With no argument, the reset clones `table.initialState.columnResizing` when
 * it exists. Passing `true` ignores initial state and resets to the no-drag
 * default state.
 *
 * @example
 * ```ts
 * table_resetHeaderSizeInfo(table)
 * table_resetHeaderSizeInfo(table, true)
 * ```
 */
export function table_resetHeaderSizeInfo<
  TFeatures extends TableFeatures,
  TData extends RowData,
>(table: Table_Internal<TFeatures, TData>, defaultState?: boolean) {
  table_setColumnResizing(
    table,
    defaultState
      ? getDefaultColumnResizingState()
      : cloneState(
          table.initialState.columnResizing ?? getDefaultColumnResizingState(),
        ),
  )
}

let passiveSupported: boolean | null = null
/**
 * Detects whether the current environment supports passive event listeners.
 *
 * Column resizing uses this to register pointer and touch listeners with
 * `passive: false` only when the environment understands passive options.
 *
 * @example
 * ```ts
 * const canUsePassiveListeners = passiveEventSupported()
 * ```
 */
export function passiveEventSupported() {
  if (passiveSupported === null) {
    passiveSupported = false
    try {
      const noop = () => {}
      window.addEventListener('test', noop, {
        get passive() {
          return !(passiveSupported = true)
        },
      })
      window.removeEventListener('test', noop)
    } catch {
      passiveSupported = false
    }
  }
  return passiveSupported
}

/**
 * Narrows an unknown event to a `touchstart` event.
 *
 * Column resizing uses this before reading touch coordinates and installing
 * touch-specific listeners.
 *
 * @example
 * ```ts
 * const isTouch = isTouchStartEvent(event)
 * ```
 */
export function isTouchStartEvent(e: unknown): e is TouchEvent {
  return (e as TouchEvent).type === 'touchstart'
}
