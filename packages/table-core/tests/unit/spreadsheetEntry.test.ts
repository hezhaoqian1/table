import { describe, expect, it } from 'vitest'
import * as rootEntry from '../../src'
import {
  constructTable,
  getInitialTableState,
  stockFeatures,
  tableFeatures,
} from '../../src'
import {
  cellSelectionFeature,
  cellSpanningFeature,
  spreadsheetFeatures,
} from '../../src/spreadsheet'
import { testFeatures } from '../fixtures/features'
import type { ColumnDef } from '../../src'

interface SheetRow {
  id: string
  region: string
  metric: string
  value: number
  isBanner?: boolean
}

const sampleRows: Array<SheetRow> = [
  { id: 'r0', region: 'North', metric: 'Q1', value: 10 },
  { id: 'r1', region: 'North', metric: 'Q2', value: 20 },
  { id: 'r2', region: 'South', metric: 'Q1', value: 30 },
  { id: 'r3', region: 'Summary', metric: 'Total', value: 60, isBanner: true },
]

describe('@tanstack/table-core/spreadsheet entry', () => {
  it('excludes spreadsheet features from root runtime barrel and stockFeatures', () => {
    const rootRecord = rootEntry as Record<string, unknown>
    expect(rootRecord['cellSelectionFeature']).toBeUndefined()
    expect(rootRecord['cellSpanningFeature']).toBeUndefined()
    expect(rootRecord['spreadsheetFeatures']).toBeUndefined()

    const stockRecord = stockFeatures as unknown as Record<string, unknown>
    expect('cellSelectionFeature' in stockRecord).toBe(false)
    expect('cellSpanningFeature' in stockRecord).toBe(false)

    const stockTable = constructTable({
      features: testFeatures(stockFeatures),
      columns: [],
      data: [],
    })
    expect('cellSelection' in stockTable.initialState).toBe(false)
    expect(
      (stockTable as unknown as Record<string, unknown>)['selectCellRange'],
    ).toBeUndefined()
    expect(
      (stockTable as unknown as Record<string, unknown>)['getCellSpanIndex'],
    ).toBeUndefined()
  })

  it('exports cellSelectionFeature, cellSpanningFeature, and spreadsheetFeatures', () => {
    expect(spreadsheetFeatures).toEqual({
      cellSelectionFeature,
      cellSpanningFeature,
    })
    expect(spreadsheetFeatures.cellSelectionFeature).toBe(cellSelectionFeature)
    expect(spreadsheetFeatures.cellSpanningFeature).toBe(cellSpanningFeature)
    expect(Object.keys(spreadsheetFeatures).sort()).toEqual([
      'cellSelectionFeature',
      'cellSpanningFeature',
    ])
  })

  it('supports static import with tableFeatures + constructTable end-to-end', () => {
    const features = testFeatures(tableFeatures(spreadsheetFeatures))
    const columns: Array<ColumnDef<typeof features, SheetRow>> = [
      {
        id: 'region',
        accessorKey: 'region',
        spanRows: true,
        spanColumns: ({ row }) => (row.original.isBanner ? 2 : 1),
      },
      { id: 'metric', accessorKey: 'metric' },
      { id: 'value', accessorKey: 'value' },
    ]

    const table = constructTable({
      features,
      columns,
      data: sampleRows,
      getRowId: (row) => row.id,
    })

    // Cell spanning works end-to-end (row span + col span)
    const rows = table.getRowModel().rows
    const r0Region = rows[0]!.getAllCells()[0]!
    const r1Region = rows[1]!.getAllCells()[0]!
    const r3Region = rows[3]!.getAllCells()[0]!
    const r3Metric = rows[3]!.getAllCells()[1]!

    expect(r0Region.getRowSpan()).toBe(2)
    expect(r0Region.getIsCovered()).toBe(false)
    expect(r1Region.getRowSpan()).toBe(0)
    expect(r1Region.getIsCovered()).toBe(true)

    expect(r3Region.getColSpan()).toBe(2)
    expect(r3Metric.getColSpan()).toBe(0)
    expect(r3Metric.getIsCovered()).toBe(true)
    expect(table.getCellSpanIndex().rows).toHaveLength(4)

    // Span-aware cell selection expands a click on r0/region across r0..r1
    table.selectCellRange({
      anchorRowId: 'r0',
      anchorColumnId: 'region',
      focusRowId: 'r0',
      focusColumnId: 'region',
    })
    expect(r0Region.getIsSelected()).toBe(true)
    expect(r1Region.getIsSelected()).toBe(true)
    // A merged cell counts once in selected cell count and ids
    expect(table.getSelectedCellCount()).toBe(1)
    expect(table.getSelectedCellIds()).toEqual(['r0_region'])
    expect(table.getSelectedCellRangesData()).toEqual([[['North'], ['North']]])

    table.resetCellSelection()
    expect(table.getSelectedCellCount()).toBe(0)
    expect(table.atoms.cellSelection.get()).toEqual([])
  })

  it('supports dynamic import() on demand and composes with stockFeatures', async () => {
    const mod = await import('../../src/spreadsheet')
    expect(mod.cellSelectionFeature).toBe(cellSelectionFeature)
    expect(mod.cellSpanningFeature).toBe(cellSpanningFeature)
    expect(mod.spreadsheetFeatures).toBe(spreadsheetFeatures)

    const features = testFeatures({
      ...stockFeatures,
      ...mod.spreadsheetFeatures,
    })
    const columns: Array<ColumnDef<typeof features, SheetRow>> = [
      { id: 'region', accessorKey: 'region', spanRows: true },
      { id: 'metric', accessorKey: 'metric' },
    ]

    const table = constructTable({
      features,
      columns,
      data: sampleRows,
      getRowId: (row) => row.id,
    })

    // Both stock and dynamically loaded spreadsheet slices/APIs are active
    expect(table.initialState).toHaveProperty('sorting')
    expect(table.initialState).toHaveProperty('cellSelection')
    expect(table.getRowModel().rows[0]!.getAllCells()[0]!.getRowSpan()).toBe(2)

    table.selectCellRange({
      anchorRowId: 'r2',
      anchorColumnId: 'region',
      focusRowId: 'r2',
      focusColumnId: 'metric',
    })
    expect(table.getSelectedCellCount()).toBe(2)
    expect(table.getSelectedCellIds()).toEqual(['r2_region', 'r2_metric'])
  })

  it('supports registering each spreadsheet feature independently and handles empty data', () => {
    const selectionOnly = testFeatures({ cellSelectionFeature })
    const selectionTable = constructTable({
      features: selectionOnly,
      columns: [{ id: 'region', accessorKey: 'region' }],
      data: [] as Array<SheetRow>,
      getRowId: (row) => row.id,
    })
    selectionTable.selectAllCells()
    expect(selectionTable.getSelectedCellCount()).toBe(0)
    expect(selectionTable.getSelectedCellIds()).toEqual([])
    expect(
      (selectionTable as unknown as Record<string, unknown>)[
        'getCellSpanIndex'
      ],
    ).toBeUndefined()

    const spanningOnly = testFeatures({ cellSpanningFeature })
    const spanningTable = constructTable({
      features: spanningOnly,
      columns: [{ id: 'region', accessorKey: 'region', spanRows: true }],
      data: [] as Array<SheetRow>,
      getRowId: (row) => row.id,
    })
    expect(spanningTable.getCellSpanIndex().rows).toEqual([])
    expect('cellSelection' in spanningTable.initialState).toBe(false)
  })

  it('supports getInitialTableState, reset, autoReset on data change, and reverse feature order', async () => {
    expect(getInitialTableState(spreadsheetFeatures)).toEqual({
      cellSelection: [],
    })
    expect('cellSelection' in getInitialTableState(stockFeatures)).toBe(false)

    // Register cellSpanningFeature before cellSelectionFeature to confirm order independence
    const reversedFeatures = testFeatures(
      tableFeatures({
        cellSpanningFeature,
        cellSelectionFeature,
      }),
    )
    const columns: Array<ColumnDef<typeof reversedFeatures, SheetRow>> = [
      { id: 'region', accessorKey: 'region', spanRows: true },
      { id: 'metric', accessorKey: 'metric' },
    ]
    const table = constructTable({
      features: reversedFeatures,
      columns,
      data: sampleRows,
      getRowId: (row) => row.id,
    })

    // Span-aware selection works identically regardless of feature key order
    table.selectCellRange({
      anchorRowId: 'r0',
      anchorColumnId: 'region',
      focusRowId: 'r0',
      focusColumnId: 'region',
    })
    expect(table.getSelectedCellIds()).toEqual(['r0_region'])
    expect(table.getRowModel().rows[1]!.getAllCells()[0]!.getIsSelected()).toBe(
      true,
    )

    // table.reset() clears cellSelection state and transient drag instance data
    ;(table as unknown as { _isSelectingCells?: boolean })._isSelectingCells =
      true
    table.reset()
    expect(table.atoms.cellSelection.get()).toEqual([])
    expect(
      (table as unknown as { _isSelectingCells?: boolean })._isSelectingCells,
    ).toBe(false)

    // autoResetCellSelection triggers via core featureStubs when data changes
    // (scheduled via table._reactivity.schedule after the core row model recomputes)
    table.getCoreRowModel()
    await new Promise((resolve) => setTimeout(resolve, 0))
    table.selectCellRange({
      anchorRowId: 'r2',
      anchorColumnId: 'region',
      focusRowId: 'r2',
      focusColumnId: 'metric',
    })
    expect(table.getSelectedCellCount()).toBe(2)
    table.setOptions((prev) => ({
      ...prev,
      data: sampleRows.slice(0, 2),
    }))
    table.getCoreRowModel()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(table.atoms.cellSelection.get()).toEqual([])
  })
})
