import { getEntityPrototype } from '../internalCache'
import type { Table_Internal } from '../../types/Table'
import type { CellData, RowData } from '../../types/type-utils'
import type { TableFeatures } from '../../types/TableFeatures'
import type { Row } from '../../types/Row'
import type { Cell } from '../../types/Cell'
import type { Column } from '../../types/Column'
import type { Cell_CoreProperties } from './coreCellsFeature.types'

/**
 * Constructs a cell instance from normalized table internals.
 *
 * This wires core properties, feature prototype APIs, and instance data used by table rendering and row-model operations.
 */
export function constructCell<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(
  column: Column<TFeatures, TData, TValue>,
  row: Row<TFeatures, TData>,
  table: Table_Internal<TFeatures, TData>,
): Cell<TFeatures, TData, TValue> {
  // Create cell with shared prototype for memory efficiency
  const cellPrototype = getEntityPrototype(
    table,
    '_cellPrototype',
    'assignCellPrototype',
  )
  const cell = Object.create(cellPrototype) as Cell_CoreProperties<
    TFeatures,
    TData,
    TValue
  >

  // Only assign instance-specific properties
  cell.column = column
  cell.id = `${row.id}_${column.id}`
  cell.row = row
  ;(cell as unknown as { _context?: unknown })._context = undefined

  // Initialize instance-specific data for features that need it
  const initFns = table._cellInstanceInitFns
  for (let i = 0; i < initFns.length; i++) {
    initFns[i]!(cell as Cell<TFeatures, TData, TValue>)
  }

  return cell as Cell<TFeatures, TData, TValue>
}
