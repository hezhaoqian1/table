<script lang="ts">
  import { untrack } from 'svelte'
  import { stockFeatures } from '@tanstack/table-core'
  import { createTable } from '../../src/createTable.svelte'
  import type {
    ColumnDef,
    RowSelectionState,
    SortingState,
  } from '@tanstack/table-core'

  type Data = { id: string; title: string }

  interface Props {
    colSizeCaptor?: (size: number) => void
    storeCaptor?: (state: unknown) => void
    sortingCaptor?: (sorting: SortingState) => void
    onTableReady?: (info: {
      rawData: Array<Data>
      uncontrolledTable: ReturnType<typeof createTable<typeof stockFeatures, Data>>
      controlledTable: ReturnType<typeof createTable<typeof stockFeatures, Data>>
    }) => void
  }

  let { colSizeCaptor, storeCaptor, sortingCaptor, onTableReady }: Props =
    $props()

  const columns: Array<ColumnDef<typeof stockFeatures, Data>> = [
    { id: 'id', accessorKey: 'id', size: 100 },
    { id: 'title', accessorKey: 'title', size: 150 },
  ]
  const rawData: Array<Data> = [{ id: '1', title: 'First' }]

  // 1. Uncontrolled table for column sizing (`table.baseAtoms.columnSizing`)
  const uncontrolledTable = createTable({
    data: rawData,
    columns,
    features: stockFeatures,
    getRowId: (row) => row.id,
  })

  // 2. Controlled table with unrelated tick recomputing `state`
  let tick = $state(0)
  let sorting = $state.raw<SortingState>([])
  let rowSelection = $state.raw<RowSelectionState>({})
  let stateMode = $state<'normal' | 'undefinedSlice' | 'empty' | 'none'>(
    'normal',
  )

  const controlledTable = createTable({
    data: rawData,
    columns,
    features: stockFeatures,
    getRowId: (row) => row.id,
    get state() {
      void tick
      if (stateMode === 'none') {
        return undefined
      }
      if (stateMode === 'empty') {
        return {}
      }
      if (stateMode === 'undefinedSlice') {
        return { sorting, rowSelection: undefined }
      }
      return { sorting, rowSelection }
    },
    onSortingChange: (updater) => {
      sorting = typeof updater === 'function' ? updater(sorting) : updater
    },
  })

  untrack(() =>
    onTableReady?.({ rawData, uncontrolledTable, controlledTable }),
  )

  const uncontrolledColSize = $derived(
    uncontrolledTable.getColumn('id')!.getSize(),
  )
  const uncontrolledHeaderSize = $derived(
    uncontrolledTable.getHeaderGroups()[0]!.headers[0]!.getSize(),
  )
  const uncontrolledTotalSize = $derived(uncontrolledTable.getTotalSize())

  const controlledColSize = $derived(
    controlledTable.getColumn('id')!.getSize(),
  )
  const controlledStore = $derived(controlledTable.store.get())
  const controlledSorting = $derived(controlledTable.atoms.sorting.get())
  const controlledSelection = $derived(
    controlledTable.atoms.rowSelection.get(),
  )

  $effect(() => {
    colSizeCaptor?.(controlledColSize)
  })
  $effect(() => {
    storeCaptor?.(controlledStore)
  })
  $effect(() => {
    sortingCaptor?.(controlledSorting)
  })
</script>

<div
  data-testid="uncontrolled-col"
  style="width: {uncontrolledColSize}px"
>
  <output aria-label="Uncontrolled col size">{uncontrolledColSize}</output>
  <output aria-label="Uncontrolled header size">{uncontrolledHeaderSize}</output>
  <output aria-label="Uncontrolled total size">{uncontrolledTotalSize}</output>
</div>

<output aria-label="Tick count">{tick}</output>
<output aria-label="Controlled sorting">{JSON.stringify(controlledSorting)}</output>
<output aria-label="Controlled selection"
  >{JSON.stringify(controlledSelection)}</output
>

<button onclick={() => uncontrolledTable.setColumnSizing({ id: 240 })}>
  Resize id to 240
</button>
<button onclick={() => (tick += 1)}>Bump tick</button>
<button onclick={() => (sorting = [{ id: 'id', desc: true }])}>
  Sort desc
</button>
<button onclick={() => (stateMode = 'undefinedSlice')}>
  Set undefined slice
</button>
<button onclick={() => (stateMode = 'empty')}>Set empty state</button>
<button onclick={() => (stateMode = 'none')}>Set undefined state</button>
<button onclick={() => controlledTable.toggleAllRowsSelected(true)}>
  Toggle controlled selection
</button>
