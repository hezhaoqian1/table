import { createTableHook } from '@tanstack/svelte-table'
import CompFormattedCell from './CompFormattedCell.svelte'
import CompRowCount from './CompRowCount.svelte'
import CompSortBadge from './CompSortBadge.svelte'
import CompStatusBar from './CompStatusBar.svelte'
import { composableFeatures } from './shared'

export const compHook = createTableHook({
  features: composableFeatures,
  tableComponents: {
    StatusBar: CompStatusBar,
    RowCount: CompRowCount,
  },
  headerComponents: {
    SortBadge: CompSortBadge,
  },
  cellComponents: {
    FormattedCell: CompFormattedCell,
  },
})
