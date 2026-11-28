/**
 * Spreadsheet features sub-entry (`@tanstack/table-core/spreadsheet`).
 *
 * Exposes `cellSelectionFeature` and `cellSpanningFeature` as an on-demand
 * subpath export so tables that do not need spreadsheet-style cell selection
 * or cell spanning do not pull them into the root bundle. Supports both static
 * imports and dynamic lazy loading via `import('@tanstack/table-core/spreadsheet')`.
 */

import { cellSelectionFeature } from './features/cell-selection/cellSelectionFeature'
import { cellSpanningFeature } from './features/cell-spanning/cellSpanningFeature'

export { cellSelectionFeature, cellSpanningFeature }

export * from './features/cell-selection/cellSelectionFeature.types'
export * from './features/cell-spanning/cellSpanningFeature.types'

export interface SpreadsheetFeatures {
  cellSelectionFeature: typeof cellSelectionFeature
  cellSpanningFeature: typeof cellSpanningFeature
}

/**
 * Convenience bundle of spreadsheet-oriented optional table features.
 *
 * Use individual feature exports for tree-shaking, or this aggregate when a
 * table enables both cell selection and cell spanning.
 */
export const spreadsheetFeatures: SpreadsheetFeatures = {
  cellSelectionFeature,
  cellSpanningFeature,
} as const
