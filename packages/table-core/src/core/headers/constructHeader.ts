import { getEntityPrototype } from '../internalCache'
import type { Table_Internal } from '../../types/Table'
import type { CellData, RowData } from '../../types/type-utils'
import type { TableFeatures } from '../../types/TableFeatures'
import type { Header } from '../../types/Header'
import type { Column } from '../../types/Column'
import type { Header_CoreProperties } from './coreHeadersFeature.types'

/**
 * Constructs a header instance from normalized table internals.
 *
 * This wires core properties, feature prototype APIs, and instance data used by table rendering and row-model operations.
 */
export function constructHeader<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>(
  table: Table_Internal<TFeatures, TData>,
  column: Column<TFeatures, TData, TValue>,
  options: {
    id?: string
    isPlaceholder?: boolean
    placeholderId?: string
    index: number
    depth: number
  },
): Header<TFeatures, TData, TValue> {
  // Create header with shared prototype for memory efficiency
  const headerPrototype = getEntityPrototype(
    table,
    '_headerPrototype',
    'assignHeaderPrototype',
  )
  const header = Object.create(headerPrototype) as Header_CoreProperties<
    TFeatures,
    TData,
    TValue
  >

  // Only assign instance-specific properties
  header.colSpan = 0
  header.column = column
  header.depth = options.depth
  header.headerGroup = null
  header.id = options.id ?? column.id
  header.index = options.index
  header.isPlaceholder = !!options.isPlaceholder
  header.placeholderId = options.placeholderId
  header.rowSpan = 0
  header.subHeaders = []

  // Initialize instance-specific data for features that need it
  const initFns = table._headerInstanceInitFns
  for (let i = 0; i < initFns.length; i++) {
    initFns[i]!(header as Header<TFeatures, TData, TValue>)
  }

  return header as Header<TFeatures, TData, TValue>
}
