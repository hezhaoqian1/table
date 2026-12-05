<script lang="ts">
  import { stockFeatures } from '@tanstack/table-core'
  import { createTable } from '../../src/createTable.svelte'
  import FlexRender from '../../src/FlexRender.svelte'
  import type { ColumnDef } from '@tanstack/table-core'

  type RowItem = {
    id: string
    str: string
    num: number
    zero: number
    boolFalse: boolean
    boolTrue: boolean
    missing?: string | null
    noProto: object
    customStr: { toString: () => string }
    nested: { label: string }
    alt: string
  }

  const noProtoVal = Object.create(null) as object
  const rowData: Array<RowItem> = [
    {
      id: '1',
      str: 'Ada',
      num: 42,
      zero: 0,
      boolFalse: false,
      boolTrue: true,
      missing: undefined,
      noProto: noProtoVal,
      customStr: { toString: () => 'custom-str' },
      nested: { label: 'deep' },
      alt: 'Beta',
    },
  ]

  const colsA: Array<ColumnDef<typeof stockFeatures, RowItem>> = [
    { accessorKey: 'str' },
    { accessorKey: 'num' },
    { accessorKey: 'zero' },
    { accessorKey: 'boolFalse' },
    { accessorKey: 'boolTrue' },
    { accessorKey: 'missing' },
    { accessorKey: 'noProto' },
    { accessorKey: 'customStr' },
    { id: 'nested', accessorKey: 'nested.label' },
    { id: 'computed', accessorFn: (row) => `fn:${row.str}` },
    { id: 'displayOnly' },
    { id: 'toString', accessorKey: 'str' },
    { id: 'constructor', accessorKey: 'alt' },
    {
      id: 'objReturn',
      accessorKey: 'str',
      cell: () => ({ toString: () => 'obj-return' }),
    },
  ]

  const colsB: Array<ColumnDef<typeof stockFeatures, RowItem>> = [
    { accessorKey: 'alt', id: 'str' },
    { accessorKey: 'num' },
    { accessorKey: 'zero' },
    { accessorKey: 'boolFalse' },
    { accessorKey: 'boolTrue' },
    { accessorKey: 'missing' },
    { accessorKey: 'noProto' },
    { accessorKey: 'customStr' },
    { id: 'nested', accessorKey: 'nested.label' },
    { id: 'computed', accessorFn: (row) => `fn:${row.alt}` },
    { id: 'displayOnly' },
    { id: 'toString', accessorKey: 'alt' },
    { id: 'constructor', accessorKey: 'str' },
    {
      id: 'objReturn',
      accessorKey: 'alt',
      cell: () => ({ toString: () => 'obj-return-b' }),
    },
  ]

  let useAltCols = $state(false)
  let fallbackText = $state('N/A')
  const table = createTable({
    data: rowData,
    get columns() {
      return useAltCols ? colsB : colsA
    },
    features: stockFeatures,
    get renderFallbackValue() {
      return fallbackText
    },
    getRowId: (row) => row.id,
  })

  // Tables for _valuesCache and method override guard tests
  const tCache = createTable({
    data: [{ id: '1', name: 'Original' }],
    columns: [{ accessorKey: 'name' }],
    features: stockFeatures,
    getRowId: (row) => row.id,
  })
  const cacheRow = tCache.getRowModel().rows[0]!
  const cachedCell = cacheRow.getAllCells()[0]!
  ;(cacheRow as unknown as { _valuesCache: Record<string, unknown> })._valuesCache =
    { name: 'FromCache' }

  const tOverrideVal = createTable({
    data: [{ id: '1', name: 'Original' }],
    columns: [{ accessorKey: 'name' }],
    features: stockFeatures,
    getRowId: (row) => row.id,
  })
  const overrideValCell = tOverrideVal.getRowModel().rows[0]!.getAllCells()[0]!
  overrideValCell.getValue = (() => 'OverrideGetValue') as never

  const tOverrideCtx = createTable({
    data: [{ id: '1', name: 'Original' }],
    columns: [{ accessorKey: 'name' }],
    features: stockFeatures,
    getRowId: (row) => row.id,
  })
  const overrideCtxCell = tOverrideCtx.getRowModel().rows[0]!.getAllCells()[0]!
  overrideCtxCell.getContext = () =>
    ({ renderValue: () => 'OverrideCtx' }) as never

  const tOverrideHdr = createTable({
    data: [{ id: '1', name: 'Original' }],
    columns: [{ accessorKey: 'name' }],
    features: stockFeatures,
    getRowId: (row) => row.id,
  })
  const overrideHeader = tOverrideHdr.getHeaderGroups()[0]!.headers[0]!
  overrideHeader.getContext = () =>
    ({
      header: {
        column: { columnDef: { accessorKey: 'OverrideHeader' } },
      },
    }) as never

  const cells = $derived(table.getRowModel().rows[0]!.getAllCells())
  const headers = $derived(table.getHeaderGroups()[0]!.headers)
</script>

<div>
  {#each cells as cell (cell.id)}
    <output aria-label="cell:{cell.column.id}"><FlexRender {cell} /></output>
  {/each}
  {#each headers as header (header.id)}
    <output aria-label="header:{header.column.id}"
      ><FlexRender {header} /></output
    >
  {/each}
  <output aria-label="cached"><FlexRender cell={cachedCell} /></output>
  <output aria-label="override-val"
    ><FlexRender cell={overrideValCell} /></output
  >
  <output aria-label="override-ctx"
    ><FlexRender cell={overrideCtxCell} /></output
  >
  <output aria-label="override-hdr"
    ><FlexRender header={overrideHeader} /></output
  >
  <button onclick={() => (useAltCols = !useAltCols)}>Swap columns</button>
  <button onclick={() => (fallbackText = 'EMPTY')}>Change fallback</button>
  <button onclick={() => table.setGrouping(['str'])}>Group str</button>
  <button onclick={() => table.setGrouping([])}>Clear grouping</button>
</div>
