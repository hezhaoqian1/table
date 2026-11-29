import {
  column_getSize,
  header_getSize,
  table_setColumnSizing,
} from '../column-sizing/columnSizingFeature.utils'
import { cloneState, makeObjectMap } from '../../utils'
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

function computeResizeDelta(
  clientXPos: number,
  startOffset: number,
  startSize: number,
  isRtl: boolean,
): [number, number] {
  const deltaOffset = (clientXPos - startOffset) * (isRtl ? -1 : 1)
  return [
    deltaOffset,
    Math.max(startSize > 0 ? deltaOffset / startSize : 0, -0.999999),
  ]
}

function computeColumnSizing(
  columnSizingStart: ReadonlyArray<[string, number]>,
  deltaOffset: number,
  deltaPercentage: number,
): ColumnSizingState {
  const next: ColumnSizingState = makeObjectMap()
  for (let i = 0; i < columnSizingStart.length; i++) {
    const entry = columnSizingStart[i]!
    const headerSize = entry[1]
    next[entry[0]] =
      Math.round(
        Math.max(
          headerSize > 0
            ? headerSize + headerSize * deltaPercentage
            : deltaOffset / columnSizingStart.length,
          0,
        ) * 100,
      ) / 100
  }
  return next
}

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
  const column = header.table.getColumn(header.column.id)!
  const canResize = column_getCanResize(column)

  return (event: unknown) => {
    if (!canResize) {
      return
    }

    if (isTouchStartEvent(event)) {
      // lets not respond to multiple touches (e.g. 2 or 3 fingers)
      if (event.touches.length > 1) {
        return
      }
    }

    const startSize = header_getSize(header)

    const columnSizingStart: Array<[string, number]> = header
      .getLeafHeaders()
      .map((leafHeader) => [
        leafHeader.column.id,
        column_getSize(leafHeader.column),
      ])

    const clientX = isTouchStartEvent(event)
      ? Math.round(event.touches[0]!.clientX)
      : (event as MouseEvent).clientX

    const updateOffset = (isEnd: boolean, clientXPos?: number) => {
      if (typeof clientXPos !== 'number') {
        return
      }

      const table = column.table
      const isCommit = table.options.columnResizeMode === 'onChange' || isEnd
      const isRtl = table.options.columnResizeDirection === 'rtl'

      // one notification flush per tick instead of two
      table._reactivity.batch(() => {
        let committedSizing: ColumnSizingState | undefined
        let isSync = true

        table_setColumnResizing(table, (old) => {
          const [deltaOffset, deltaPercentage] = computeResizeDelta(
            clientXPos,
            old.startOffset ?? 0,
            old.startSize ?? 0,
            isRtl,
          )

          // new sizes are only read at commit and are recomputed from
          // absolute positions each time, so skip them on onEnd-mode moves
          if (isCommit && isSync) {
            committedSizing = computeColumnSizing(
              old.columnSizingStart,
              deltaOffset,
              deltaPercentage,
            )
          }

          return {
            ...old,
            deltaOffset,
            deltaPercentage,
          }
        })
        isSync = false

        if (isCommit) {
          const snapshotSizing = committedSizing
          table_setColumnSizing(table, (old) => {
            if (snapshotSizing) {
              return Object.assign(makeObjectMap<number>(), old, snapshotSizing)
            }
            const currentResizing = table.atoms.columnResizing?.get()
            const activeStart = currentResizing?.columnSizingStart.length
              ? currentResizing
              : undefined
            const [deltaOffset, deltaPercentage] = computeResizeDelta(
              clientXPos,
              activeStart?.startOffset ?? clientX,
              activeStart?.startSize ?? startSize,
              isRtl,
            )
            return Object.assign(
              makeObjectMap<number>(),
              old,
              computeColumnSizing(
                activeStart?.columnSizingStart ?? columnSizingStart,
                deltaOffset,
                deltaPercentage,
              ),
            )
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

    const flushMove = () => {
      if (hasPendingMove) {
        hasPendingMove = false
        updateOffset(false, latestMoveX)
        moveRafId = requestAnimationFrame(flushMove)
      } else {
        moveRafId = null
      }
    }

    const onMove = (clientXPos?: number) => {
      latestMoveX = clientXPos
      if (typeof requestAnimationFrame !== 'function') {
        updateOffset(false, clientXPos)
        return
      }
      if (moveRafId !== null) {
        hasPendingMove = true
        return
      }
      updateOffset(false, clientXPos)
      moveRafId = requestAnimationFrame(flushMove)
    }

    const onEnd = (clientXPos?: number) => {
      if (moveRafId !== null) {
        cancelAnimationFrame(moveRafId)
        moveRafId = null
        hasPendingMove = false
      }

      // batch the 'end' commit and the reset into one notification flush
      column.table._reactivity.batch(() => {
        // touchend events carry no touch position, so fall back to the last
        // observed move position for the final commit
        updateOffset(true, clientXPos ?? latestMoveX)

        table_setColumnResizing(column.table, (old) => ({
          ...old,
          isResizingColumn: false,
          startOffset: null,
          startSize: null,
          deltaOffset: null,
          deltaPercentage: null,
          columnSizingStart: [],
        }))
      })
    }

    const contextDocument =
      _contextDocument || (typeof document !== 'undefined' ? document : null)

    const mouseMoveHandler = (e: MouseEvent) => onMove(e.clientX)
    const mouseUpHandler = (e: MouseEvent) => {
      contextDocument?.removeEventListener('mousemove', mouseMoveHandler)
      contextDocument?.removeEventListener('mouseup', mouseUpHandler)
      onEnd(e.clientX)
    }

    const touchMoveHandler = (touchEvent: TouchEvent) => {
      if (touchEvent.cancelable) {
        touchEvent.preventDefault()
        touchEvent.stopPropagation()
      }
      onMove(touchEvent.touches[0]!.clientX)
      return false
    }
    const touchUpHandler = (e: TouchEvent) => {
      removeTouchEvents()
      if (e.cancelable) {
        e.preventDefault()
        e.stopPropagation()
      }
      onEnd(e.touches[0]?.clientX)
    }
    // the browser fires touchcancel instead of touchend when it takes over
    // the gesture (system gesture, scroll takeover, tab switch); without
    // this the non-passive touchmove listener stays on the document forever
    const touchCancelHandler = () => {
      removeTouchEvents()
      onEnd()
    }

    const removeTouchEvents = () => {
      contextDocument?.removeEventListener('touchmove', touchMoveHandler)
      contextDocument?.removeEventListener('touchend', touchUpHandler)
      contextDocument?.removeEventListener('touchcancel', touchCancelHandler)
    }

    const passiveIfSupported = passiveEventSupported()
      ? { passive: false }
      : false

    if (isTouchStartEvent(event)) {
      contextDocument?.addEventListener(
        'touchmove',
        touchMoveHandler,
        passiveIfSupported,
      )
      contextDocument?.addEventListener(
        'touchend',
        touchUpHandler,
        passiveIfSupported,
      )
      contextDocument?.addEventListener(
        'touchcancel',
        touchCancelHandler,
        passiveIfSupported,
      )
    } else {
      contextDocument?.addEventListener(
        'mousemove',
        mouseMoveHandler,
        passiveIfSupported,
      )
      contextDocument?.addEventListener(
        'mouseup',
        mouseUpHandler,
        passiveIfSupported,
      )
    }

    table_setColumnResizing(column.table, (old) => ({
      ...old,
      startOffset: clientX,
      startSize,
      deltaOffset: 0,
      deltaPercentage: 0,
      columnSizingStart,
      isResizingColumn: column.id,
    }))
  }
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
  if (typeof passiveSupported === 'boolean') return passiveSupported

  let supported = false
  try {
    const options = {
      get passive() {
        supported = true
        return false
      },
    }

    const noop = () => {}

    window.addEventListener('test', noop, options)
    window.removeEventListener('test', noop)
  } catch (err) {
    supported = false
  }
  passiveSupported = supported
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
