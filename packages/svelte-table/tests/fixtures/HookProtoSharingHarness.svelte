<script lang="ts">
  import { stockFeatures } from '@tanstack/table-core'
  import { createTableHook } from '../../src/createTableHook.svelte'
  import HookBadgeAlt from './HookBadgeAlt.svelte'
  import HookCellBadge from './HookCellBadge.svelte'
  import HookCustomFlexRender from './HookCustomFlexRender.svelte'
  import HookHeaderBadge from './HookHeaderBadge.svelte'
  import HookIdentityProbe from './HookIdentityProbe.svelte'
  import HookSkipParityProbe from './HookSkipParityProbe.svelte'
  import type { TableFeature } from '@tanstack/table-core'

  type Row = { id: string; title: string; note: string }

  interface Props {
    onSnapshot: (snap: {
      cellOwnFlexRender: boolean
      cellOwnBadge: boolean
      headerOwnFlexRender: boolean
      headerOwnBadge: boolean
      cellProtoHasBadge: boolean
      headerProtoHasBadge: boolean
      overrideProtoPolluted: boolean
      collisionProtoPolluted: boolean
      symbolProtoPolluted: boolean
      initFnProtoPolluted: boolean
      memoCollisionProtoPolluted: boolean
      memoHeaderContextWorks: boolean
      pingPongProtoIntact: boolean
      pingPongCellBackMatchesA: boolean
      pingPongHeaderBackMatchesA: boolean
    }) => void
    onCellIdentity: (report: {
      sameProxy: boolean
      sameBadge: boolean
      sameFlexRender: boolean
      value: string
    }) => void
    onHeaderIdentity: (report: {
      sameProxy: boolean
      sameBadge: boolean
      sameFlexRender: boolean
      value: string
    }) => void
    onSkipParity: (report: {
      detachedGetValue: string
      dynamicBadgeSameRef: boolean
    }) => void
  }

  let { onSnapshot, onCellIdentity, onHeaderIdentity, onSkipParity }: Props =
    $props()

  const hookA = createTableHook({
    features: stockFeatures,
    cellComponents: { CellBadge: HookCellBadge, SharedBadge: HookCellBadge },
    headerComponents: {
      HeaderBadge: HookHeaderBadge,
      SharedBadge: HookHeaderBadge,
    },
  })

  const hookB = createTableHook({
    features: stockFeatures,
    cellComponents: { SharedBadge: HookBadgeAlt },
    headerComponents: { SharedBadge: HookBadgeAlt },
  })

  const overrideHook = createTableHook({
    features: stockFeatures,
    cellComponents: { FlexRender: HookCustomFlexRender },
    headerComponents: { FlexRender: HookCustomFlexRender },
  })

  const collisionHook = createTableHook({
    features: stockFeatures,
    cellComponents: { getValue: HookBadgeAlt },
    headerComponents: { index: HookBadgeAlt },
  })

  const symKey = Symbol('symCell')
  const symbolCellComponents = {
    [symKey]: HookBadgeAlt,
    AltBadge: HookBadgeAlt,
  } as unknown as Record<string, typeof HookBadgeAlt>
  const symbolHook = createTableHook({
    features: stockFeatures,
    cellComponents: symbolCellComponents,
  })

  const initFeature: TableFeature = {
    initCellInstanceData(cell) {
      ;(cell as unknown as Record<string, unknown>)._customInit = true
    },
    initHeaderInstanceData(header) {
      ;(header as unknown as Record<string, unknown>)._customInit = true
    },
  }
  const initHook = createTableHook({
    features: { ...stockFeatures, initFeature },
    cellComponents: { AltBadge: HookBadgeAlt },
    headerComponents: { AltBadge: HookBadgeAlt },
  })

  const memoCollisionHook = createTableHook({
    features: stockFeatures,
    cellComponents: { _memo_getValue: HookBadgeAlt },
    headerComponents: { _memo_getContext: HookBadgeAlt },
  })

  // Non-enumerable key matching prototype method + component added after
  // createTableHook and before createAppTable: skipForwardKeys must match
  // the exact enumerable keys copied into cellComponentsWithFlexRender.
  const mutableCellComponents: Record<string, typeof HookBadgeAlt> = {}
  Object.defineProperty(mutableCellComponents, 'getValue', {
    value: HookBadgeAlt,
    enumerable: false,
    configurable: true,
  })
  const skipParityHook = createTableHook({
    features: stockFeatures,
    cellComponents: mutableCellComponents,
  })
  mutableCellComponents.LateBadge = HookBadgeAlt

  const data: Array<Row> = [{ id: '1', title: 'Alpha', note: 'Plain' }]
  const columns = [
    { id: 'title', accessorKey: 'title' as const, header: 'Title' },
    { id: 'note', accessorKey: 'note' as const, header: 'Note' },
  ]

  const tableA = hookA.createAppTable({ data, columns })
  const tableB = hookB.createAppTable({ data, columns })
  const overrideTable = overrideHook.createAppTable({ data, columns })
  const collisionTable = collisionHook.createAppTable({ data, columns })
  const symbolTable = symbolHook.createAppTable({ data, columns })
  const initTable = initHook.createAppTable({ data, columns })
  const memoCollisionTable = memoCollisionHook.createAppTable({ data, columns })
  const skipParityTable = skipParityHook.createAppTable({ data, columns })

  const cellA0 = tableA.getRowModel().rows[0]!.getAllCells()[0]!
  const cellA1 = tableA.getRowModel().rows[0]!.getAllCells()[1]!
  const headerA0 = tableA.getHeaderGroups()[0]!.headers[0]!
  const headerA1 = tableA.getHeaderGroups()[0]!.headers[1]!
  const overrideCell = overrideTable.getRowModel().rows[0]!.getAllCells()[0]!
  const overrideHeader = overrideTable.getHeaderGroups()[0]!.headers[0]!
  const collisionCell = collisionTable.getRowModel().rows[0]!.getAllCells()[0]!
  const collisionHeader = collisionTable.getHeaderGroups()[0]!.headers[0]!
  const symbolCell = symbolTable.getRowModel().rows[0]!.getAllCells()[0]!
  const initCell = initTable.getRowModel().rows[0]!.getAllCells()[0]!
  const initHeader = initTable.getHeaderGroups()[0]!.headers[0]!
  const memoCell = memoCollisionTable.getRowModel().rows[0]!.getAllCells()[0]!
  const memoHeader = memoCollisionTable.getHeaderGroups()[0]!.headers[0]!
  const skipParityCell =
    skipParityTable.getRowModel().rows[0]!.getAllCells()[0]!

  let pingPongCellBackMatchesA = false
  let pingPongHeaderBackMatchesA = false

  function recordCellBack(c: any) {
    pingPongCellBackMatchesA = c.SharedBadge === HookCellBadge
    return ''
  }

  function recordHeaderBack(h: any) {
    pingPongHeaderBackMatchesA = h.SharedBadge === HookHeaderBadge
    return ''
  }

  $effect(() => {
    const tA = tableA as unknown as {
      _cellPrototype?: Record<string, unknown>
      _headerPrototype?: Record<string, unknown>
    }
    const tOverride = overrideTable as unknown as {
      _cellPrototype?: Record<string, unknown>
      _headerPrototype?: Record<string, unknown>
    }
    const tCollision = collisionTable as unknown as {
      _cellPrototype?: Record<string, unknown>
      _headerPrototype?: Record<string, unknown>
    }
    const tSymbol = symbolTable as unknown as {
      _cellPrototype?: Record<string, unknown>
    }
    const tInit = initTable as unknown as {
      _cellPrototype?: Record<string, unknown>
      _headerPrototype?: Record<string, unknown>
    }
    const tMemo = memoCollisionTable as unknown as {
      _cellPrototype?: Record<string, unknown>
      _headerPrototype?: Record<string, unknown>
    }
    const otherMemoHeader = memoCollisionTable.getHeaderGroups()[0]!.headers[1]!
    const memoHeaderContextWorks =
      otherMemoHeader.getContext().header === otherMemoHeader

    onSnapshot({
      cellOwnFlexRender: Object.prototype.hasOwnProperty.call(
        cellA0,
        'FlexRender',
      ),
      cellOwnBadge: Object.prototype.hasOwnProperty.call(cellA0, 'CellBadge'),
      headerOwnFlexRender: Object.prototype.hasOwnProperty.call(
        headerA0,
        'FlexRender',
      ),
      headerOwnBadge: Object.prototype.hasOwnProperty.call(
        headerA0,
        'HeaderBadge',
      ),
      cellProtoHasBadge: tA._cellPrototype?.CellBadge === HookCellBadge,
      headerProtoHasBadge: tA._headerPrototype?.HeaderBadge === HookHeaderBadge,
      overrideProtoPolluted:
        Object.prototype.hasOwnProperty.call(
          tOverride._cellPrototype ?? {},
          'FlexRender',
        ) ||
        Object.prototype.hasOwnProperty.call(
          tOverride._headerPrototype ?? {},
          'FlexRender',
        ),
      collisionProtoPolluted:
        Object.prototype.hasOwnProperty.call(
          tCollision._cellPrototype ?? {},
          'FlexRender',
        ) ||
        Object.prototype.hasOwnProperty.call(
          tCollision._headerPrototype ?? {},
          'FlexRender',
        ),
      symbolProtoPolluted: Object.prototype.hasOwnProperty.call(
        tSymbol._cellPrototype ?? {},
        'FlexRender',
      ),
      initFnProtoPolluted:
        Object.prototype.hasOwnProperty.call(
          tInit._cellPrototype ?? {},
          'FlexRender',
        ) ||
        Object.prototype.hasOwnProperty.call(
          tInit._headerPrototype ?? {},
          'FlexRender',
        ),
      memoCollisionProtoPolluted:
        Object.prototype.hasOwnProperty.call(
          tMemo._cellPrototype ?? {},
          'FlexRender',
        ) ||
        Object.prototype.hasOwnProperty.call(
          tMemo._headerPrototype ?? {},
          'FlexRender',
        ),
      memoHeaderContextWorks,
      pingPongProtoIntact: tA._cellPrototype?.SharedBadge === HookCellBadge,
      pingPongCellBackMatchesA,
      pingPongHeaderBackMatchesA,
    })
  })
</script>

<!-- 1. Normal prototype sharing + lazy context identity -->
<tableA.AppCell cell={cellA0}>
  {#snippet children(c)}
    <HookIdentityProbe
      kind="cell"
      useCtx={hookA.useCellContext}
      onReport={onCellIdentity}
    />
    <output aria-label="proto:cell-plain"><c.FlexRender cell={c} /></output>
  {/snippet}
</tableA.AppCell>

<tableA.AppHeader header={headerA0}>
  {#snippet children(h)}
    <HookIdentityProbe
      kind="header"
      useCtx={hookA.useHeaderContext}
      onReport={onHeaderIdentity}
    />
    <output aria-label="proto:header-plain"><h.FlexRender header={h} /></output>
  {/snippet}
</tableA.AppHeader>

<!-- 2. Cross-hook ping-pong: cellA1 through tableA -> tableB -> tableA -->
<tableA.AppCell cell={cellA1}>
  {#snippet children(c)}
    <output aria-label="pingpong:a1"><c.FlexRender cell={c} /></output>
  {/snippet}
</tableA.AppCell>

<tableB.AppCell cell={cellA1}>
  {#snippet children(c)}
    <output aria-label="pingpong:b"><c.SharedBadge label="fromB" /></output>
  {/snippet}
</tableB.AppCell>

<tableA.AppCell cell={cellA1}>
  {#snippet children(c)}
    <output aria-label="pingpong:a2"
      >{recordCellBack(c)}<c.FlexRender cell={c} /></output
    >
  {/snippet}
</tableA.AppCell>

<tableB.AppHeader header={headerA1}>
  {#snippet children(h)}
    <output aria-label="pingpong:hb"><h.SharedBadge label="hdrB" /></output>
  {/snippet}
</tableB.AppHeader>

<tableA.AppHeader header={headerA1}>
  {#snippet children(h)}
    <output aria-label="pingpong:ha2"
      >{recordHeaderBack(h)}<h.FlexRender header={h} /></output
    >
  {/snippet}
</tableA.AppHeader>

<!-- 3. Fallbacks: FlexRender override, colliding key, symbol key, initInstanceData -->
<overrideTable.AppCell cell={overrideCell}>
  {#snippet children(c)}
    <output aria-label="fallback:override-cell"><c.FlexRender cell={c} /></output>
  {/snippet}
</overrideTable.AppCell>

<overrideTable.AppHeader header={overrideHeader}>
  {#snippet children(h)}
    <output aria-label="fallback:override-header"
      ><h.FlexRender header={h} /></output
    >
  {/snippet}
</overrideTable.AppHeader>

<collisionTable.AppCell cell={collisionCell}>
  {#snippet children(c)}
    <output aria-label="fallback:collision-cell"
      ><c.getValue label="col-cell" /></output
    >
  {/snippet}
</collisionTable.AppCell>

<collisionTable.AppHeader header={collisionHeader}>
  {#snippet children(h)}
    <output aria-label="fallback:collision-header"
      ><h.index label="col-hdr" /></output
    >
  {/snippet}
</collisionTable.AppHeader>

<symbolTable.AppCell cell={symbolCell}>
  {#snippet children(c)}
    <output aria-label="fallback:symbol-cell"
      ><c.AltBadge label="sym" /></output
    >
  {/snippet}
</symbolTable.AppCell>

<initTable.AppCell cell={initCell}>
  {#snippet children(c)}
    <output aria-label="fallback:init-cell"><c.AltBadge label="init-c" /></output>
  {/snippet}
</initTable.AppCell>

<initTable.AppHeader header={initHeader}>
  {#snippet children(h)}
    <output aria-label="fallback:init-header"
      ><h.AltBadge label="init-h" /></output
    >
  {/snippet}
</initTable.AppHeader>

<memoCollisionTable.AppCell cell={memoCell}>
  {#snippet children(c)}
    <output aria-label="fallback:memo-cell"
      ><c._memo_getValue label="memo-c" /></output
    >
  {/snippet}
</memoCollisionTable.AppCell>

<memoCollisionTable.AppHeader header={memoHeader}>
  {#snippet children(h)}
    <output aria-label="fallback:memo-header"
      ><h._memo_getContext label="memo-h" /></output
    >
  {/snippet}
</memoCollisionTable.AppHeader>

<skipParityTable.AppCell cell={skipParityCell}>
  {#snippet children(c)}
    <HookSkipParityProbe
      useCtx={skipParityHook.useCellContext}
      onReport={onSkipParity}
    />
    <output aria-label="skip-parity:late"
      ><c.LateBadge label="late" /></output
    >
  {/snippet}
</skipParityTable.AppCell>
