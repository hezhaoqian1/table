import { describe, expect, test, vi } from 'vitest'
import { columnSizingFeature, rowSortingFeature } from '@tanstack/table-core'
import { TableController } from '../../src/TableController'
import { litReactivity, shallowEqual } from '../../src/reactivity'

function createHost() {
  const host = {
    updateCount: 0,
    addController: () => {},
    removeController: () => {},
    requestUpdate: () => {
      host.updateCount++
    },
    updateComplete: Promise.resolve(true),
  }
  return host
}

describe('TableController selector gate', () => {
  test('without a selector, any state change updates the host', () => {
    const host = createHost()
    const controller = new TableController<any, any>(host)

    const table = controller.table({
      features: { columnSizingFeature },
      columns: [],
      data: [],
    })

    const before = host.updateCount
    table.setColumnSizing({ a: 100 })
    expect(host.updateCount).toBe(before + 1)
  })

  test('a () => ({}) selector suppresses host updates on state changes', () => {
    const host = createHost()
    const controller = new TableController<any, any>(host)

    const table = controller.table(
      {
        features: { columnSizingFeature },
        columns: [],
        data: [],
      },
      () => ({}),
    )

    const before = host.updateCount
    table.setColumnSizing({ a: 100 })
    table.setColumnSizing({ a: 200 })
    expect(host.updateCount).toBe(before)
  })

  test('a slice selector updates the host only when the slice changes', () => {
    const host = createHost()
    const controller = new TableController<any, any>(host)

    const table = controller.table(
      {
        features: { columnSizingFeature },
        columns: [],
        data: [],
      },
      (state: any) => ({ columnSizing: state.columnSizing }),
    )

    const before = host.updateCount
    table.setColumnSizing({ a: 100 })
    expect(host.updateCount).toBe(before + 1)

    // same value again: new object identity but shallow-equal slice contents
    // still count as a change because the slice reference changed
    table.setColumnSizing({ a: 150 })
    expect(host.updateCount).toBe(before + 2)
  })

  test('options passed to a new render pass are readable in that same pass', () => {
    const host = createHost()
    const controller = new TableController<any, any>(host)

    const baseOptions = {
      features: { columnSizingFeature },
      columns: [],
      data: [] as Array<{ id: number }>,
    }
    controller.table(baseOptions, () => ({}))

    const before = host.updateCount
    // Options changes flow through host renders (lit reactive properties), so
    // the render pass that hands in new options reads them immediately — no
    // store-driven host update is needed or scheduled.
    const table = controller.table(
      { ...baseOptions, data: [{ id: 1 }] },
      () => ({}),
    )
    expect(table.options.data).toEqual([{ id: 1 }])
    expect(host.updateCount).toBe(before)
  })

  test('hostUpdated publishes captured controlled state to store subscribers', () => {
    const host = createHost()
    const controller = new TableController<any, any>(host)

    const initialSorting = [{ id: 'a', desc: false }]
    const baseOptions = {
      features: { rowSortingFeature },
      columns: [],
      data: [],
    }
    const table = controller.table(
      { ...baseOptions, state: { sorting: initialSorting } },
      () => ({}),
    )

    const nextSorting = [{ id: 'b', desc: true }]
    const notifications: Array<unknown> = []
    const subscription = table.store.subscribe((state: any) => {
      notifications.push(state.sorting)
    })

    controller.table(
      { ...baseOptions, state: { sorting: nextSorting } },
      () => ({}),
    )

    // The render pass reads the new controlled value through the atoms, but
    // nothing is published (and no subscriber notified) until the host
    // commits.
    expect(table.atoms.sorting.get()).toBe(nextSorting)
    expect(table.baseAtoms.sorting.get()).toEqual(initialSorting)
    expect(notifications).toEqual([])

    controller.hostUpdated()

    expect(table.baseAtoms.sorting.get()).toBe(nextSorting)
    expect(notifications).toEqual([nextSorting])

    subscription.unsubscribe()
  })

  test('a no-selector render baselines its commit without another host update', () => {
    const host = createHost()
    const controller = new TableController<any, any>(host)
    const baseOptions = {
      features: { rowSortingFeature },
      columns: [],
      data: [],
    }

    controller.table({
      ...baseOptions,
      state: { sorting: [{ id: 'a', desc: false }] },
    })
    controller.hostUpdated()

    const before = host.updateCount
    const nextSorting = [{ id: 'b', desc: true }]
    const table = controller.table({
      ...baseOptions,
      state: { sorting: nextSorting },
    })

    // Do not read table.state: table() itself must capture the render snapshot.
    controller.hostUpdated()

    expect(table.store.get().sorting).toBe(nextSorting)
    expect(host.updateCount).toBe(before)
  })

  test('preserves null/undefined selector results, evaluates selector once, respects custom mergeOptions, tracks getters, and gates unchanged controlled ticks', () => {
    const host = createHost()
    const controller = new TableController<any, any>(host)

    // 1. Selector returning null / undefined must NOT fall back to full TableState
    //    and must be evaluated once per render (not re-run on `table.state` reads).
    let selectorCalls = 0
    const baseOpts = {
      features: { rowSortingFeature },
      columns: [],
      data: [{ id: '1' }],
    }
    const nullTable = controller.table(baseOpts, () => {
      selectorCalls++
      return null
    })
    expect(nullTable.state).toBeNull()
    expect(nullTable.state).toBeNull()
    expect(selectorCalls).toBe(1)

    const undefTable = controller.table(baseOpts, () => {
      selectorCalls++
      return undefined
    })
    expect(undefTable.state).toBeUndefined()
    expect(selectorCalls).toBe(2)

    // 2. Unchanged controlled ticks skip table_publishExternalState (0 subscriber fires),
    //    keep inline onSortingChange fresh, and reuse the returned table wrapper.
    const ctrlHost = createHost()
    const ctrl = new TableController<any, any>(ctrlHost)
    const sorting = [{ id: 'a', desc: false }]
    const seenTicks: Array<number> = []

    const makeCtrlOpts = (tick: number) => ({
      features: { rowSortingFeature },
      columns: baseOpts.columns,
      data: baseOpts.data,
      state: { sorting },
      onSortingChange: () => {
        seenTicks.push(tick)
      },
    })

    const t0 = ctrl.table(makeCtrlOpts(0), () => ({}))
    ctrl.hostUpdated()

    const storeSub = vi.fn()
    const sub = t0.store.subscribe(storeSub)

    let latest = t0
    for (let tick = 1; tick <= 5; tick++) {
      latest = ctrl.table(makeCtrlOpts(tick), () => ({}))
      ctrl.hostUpdated()
    }
    expect(latest).toBe(t0)
    expect(storeSub).toHaveBeenCalledTimes(0)
    latest.setSorting([{ id: 'b', desc: true }])
    expect(seenTicks).toEqual([5])

    // Omitting onSortingChange restores feature default handler so internal sorting works
    const restored = ctrl.table(
      {
        features: { rowSortingFeature },
        columns: [],
        data: baseOpts.data,
      },
      () => ({}),
    )
    ctrl.hostUpdated()
    restored.setSorting([{ id: 'c', desc: true }])
    expect(seenTicks).toEqual([5])
    expect(restored.atoms.sorting.get()).toEqual([{ id: 'c', desc: true }])
    sub.unsubscribe()

    // 3. Same-reference options object with JS getters detects mutations
    const getterHost = createHost()
    const getterCtrl = new TableController<any, any>(getterHost)
    let liveData = [{ id: '1' }]
    const getterOpts = {
      features: { rowSortingFeature },
      columns: [],
      get data() {
        return liveData
      },
    }
    const g1 = getterCtrl.table(getterOpts, () => ({}))
    expect(g1.options.data).toBe(liveData)
    liveData = [{ id: '2' }]
    const g2 = getterCtrl.table(getterOpts, () => ({}))
    expect(g2.options.data).toBe(liveData)
    expect(g2).not.toBe(g1)

    // 4. Custom user mergeOptions is preserved (never clobbered by TableController)
    const mergeSpy = vi.fn((defaults: any, next: any) => ({
      ...defaults,
      ...next,
      meta: { mergedByUser: true },
    }))
    const mergeCtrl = new TableController<any, any>(createHost())
    const mergeOpts = {
      features: { rowSortingFeature },
      columns: [],
      data: [],
      mergeOptions: mergeSpy,
    }
    const mergedTable1 = mergeCtrl.table(mergeOpts)
    expect(mergedTable1.options.mergeOptions).toBe(mergeSpy)
    const mergedTable2 = mergeCtrl.table(mergeOpts)
    expect(mergeSpy).toHaveBeenCalled()
    expect(mergedTable2.options.meta).toEqual({ mergedByUser: true })

    // 5. Enumerable Symbol options sync while non-enumerable symbol getters are skipped
    const optSym = Symbol('litOptSym')
    const hiddenSym = Symbol('litHiddenSym')
    const hiddenGetter = vi.fn(() => 'hidden')
    const symOpts: Record<PropertyKey, unknown> = {
      features: { rowSortingFeature },
      columns: [],
      data: [],
      [optSym]: 'v1',
    }
    Object.defineProperty(symOpts, hiddenSym, {
      enumerable: false,
      configurable: true,
      get: hiddenGetter,
    })
    const symCtrl = new TableController<any, any>(createHost())
    const s1 = symCtrl.table(symOpts as any)
    expect((s1.options as any)[optSym]).toBe('v1')
    expect(hiddenGetter).toHaveBeenCalledTimes(0)
    expect(Object.hasOwn(s1.options, hiddenSym)).toBe(false)

    symOpts[optSym] = 'v2'
    const s2 = symCtrl.table(symOpts as any)
    expect((s2.options as any)[optSym]).toBe('v2')
    expect(hiddenGetter).toHaveBeenCalledTimes(0)
    expect(Object.hasOwn(s2.options, hiddenSym)).toBe(false)
  })

  test('litReactivity multiplexes subscribers over a linked list and handles re-entrant updates safely', () => {
    const reactivity = litReactivity()
    const source = reactivity.createWritableAtom(0)
    const derived = reactivity.createReadonlyAtom(() => source.get() * 10)

    const seenA: Array<number> = []
    const seenB: Array<number> = []
    const subA = derived.subscribe((v) => {
      seenA.push(v)
      if (v === 10) {
        source.set(2)
      }
    })
    const subB = derived.subscribe((v) => {
      seenB.push(v)
    })

    source.set(1)
    expect(seenA).toEqual([10])
    expect(seenB).toEqual([20])

    subA.unsubscribe()
    subB.unsubscribe()
    source.set(3)
    expect(seenA).toEqual([10])
    expect(seenB).toEqual([20])
  })

  test('handles Symbol/mergeOptions state & trampoline release with single getter eval, imperative setOptions reconciliation, renderSnapshot invalidation, and RegExp selectors', () => {
    // 1. Omitting `state` & `onSortingChange` on Symbol path clears `options.state`,
    //    restores feature default callback, and evaluates getters only once per render.
    const optSym = Symbol('releaseSym')
    const s1 = [{ id: 'a', desc: false }]
    const staleCb = vi.fn()
    let getterReads = 0
    const symCtrl = new TableController<any, any>(createHost())
    const st1 = symCtrl.table({
      features: { rowSortingFeature },
      columns: [],
      data: [],
      state: { sorting: s1 },
      onSortingChange: staleCb,
    })
    symCtrl.hostUpdated()
    expect(st1.atoms.sorting.get()).toBe(s1)

    const symReleaseOpts: Record<PropertyKey, unknown> = {
      features: { rowSortingFeature },
      columns: [],
      get data() {
        getterReads++
        return []
      },
      [optSym]: 'v1',
    }
    const st2 = symCtrl.table(symReleaseOpts as any)
    symCtrl.hostUpdated()
    expect(getterReads).toBe(1)
    expect(st2.options.state).toBeUndefined()
    st2.setSorting([{ id: 'b', desc: true }])
    expect(staleCb).toHaveBeenCalledTimes(0)
    expect(st2.atoms.sorting.get()).toEqual([{ id: 'b', desc: true }])

    // 2. Imperative `table.setOptions(...)` is reconciled on the next host render
    //    even if the host passes identical option values to the pre-imperative render.
    const d1 = [{ id: '1' }]
    const d2 = [{ id: '2' }]
    const s2 = [{ id: 'x', desc: true }]
    const cols: Array<any> = []
    const impCtrl = new TableController<any, any>(createHost())
    const it1 = impCtrl.table(
      {
        features: { rowSortingFeature },
        columns: cols,
        data: d1,
        state: { sorting: s1 },
      },
      () => ({}),
    )
    impCtrl.hostUpdated()
    it1.setOptions((prev: any) => ({
      ...prev,
      data: d2,
      state: { sorting: s2 },
    }))
    expect(it1.atoms.sorting.get()).toBe(s2)

    const it2 = impCtrl.table(
      {
        features: { rowSortingFeature },
        columns: cols,
        data: d1,
        state: { sorting: s1 },
      },
      () => ({}),
    )
    impCtrl.hostUpdated()
    expect(it2.options.data).toBe(d1)
    expect(it2.atoms.sorting.get()).toBe(s1)

    // 3. Uncontrolled state change under `() => ({})` invalidates cached returned table ref
    const snapCtrl = new TableController<any, any>(createHost())
    const snapOpts = {
      features: { rowSortingFeature },
      columns: cols,
      data: d1,
    }
    const r1 = snapCtrl.table(snapOpts, () => ({}))
    snapCtrl.hostUpdated()
    const r1Same = snapCtrl.table(snapOpts, () => ({}))
    expect(r1Same).toBe(r1)
    r1.setSorting([{ id: 'c', desc: false }])
    const r2 = snapCtrl.table(snapOpts, () => ({}))
    expect(r2).not.toBe(r1)

    // 4. RegExp selector changes must trigger host updates and update table.state
    const regexHost = createHost()
    const regexCtrl = new TableController<any, any>(regexHost)
    const regexOpts = {
      features: { rowSortingFeature },
      columns: cols,
      data: d1,
    }
    const rx1 = regexCtrl.table(regexOpts, (state: any) =>
      state.sorting.length > 0 ? /beta/ : /alpha/,
    )
    regexCtrl.hostUpdated()
    expect(rx1.state).toEqual(/alpha/)
    const beforeUpdates = regexHost.updateCount
    rx1.setSorting([{ id: 'a', desc: true }])
    expect(regexHost.updateCount).toBe(beforeUpdates + 1)
    const rx2 = regexCtrl.table(regexOpts, (state: any) =>
      state.sorting.length > 0 ? /beta/ : /alpha/,
    )
    expect(rx2.state).toEqual(/beta/)

    // 5. Imperative `table.setOptions({ state })` survives subsequent host renders
    //    that omit `state`, and `shallowEqual` rejects cross-kind containers.
    const preserveCtrl = new TableController<any, any>(createHost())
    const preserveOpts = {
      features: { rowSortingFeature },
      columns: cols,
      data: d1,
    }
    const p1 = preserveCtrl.table(preserveOpts, () => ({}))
    preserveCtrl.hostUpdated()
    p1.setOptions((prev: any) => ({ ...prev, state: { sorting: s2 } }))
    const p2 = preserveCtrl.table(preserveOpts, () => ({}))
    preserveCtrl.hostUpdated()
    expect(p2.options.state).toEqual({ sorting: s2 })
    expect(p2.atoms.sorting.get()).toBe(s2)

    expect(shallowEqual(new Map([['a', 1]]), {})).toBe(false)
    expect(shallowEqual(new Date(1000), {})).toBe(false)
    expect(shallowEqual([], {})).toBe(false)
    expect(shallowEqual(/alpha/, /beta/)).toBe(false)
    expect(shallowEqual({ a: 1 }, { a: 1 })).toBe(true)

    // 6. Controlled table updating only a non-state option (e.g. inline getRowId)
    //    must NOT trigger table_publishExternalState / commitAtom storm on subscribers.
    const nonStateCtrl = new TableController<any, any>(createHost())
    const stableSorting = [{ id: 'a', desc: false }]
    const nt1 = nonStateCtrl.table(
      {
        features: { rowSortingFeature },
        columns: cols,
        data: d1,
        getRowId: (row: any) => row.id,
        state: { sorting: stableSorting },
      },
      () => ({}),
    )
    nonStateCtrl.hostUpdated()

    const subCalls = vi.fn()
    const commitSpy = vi.spyOn((nt1 as any)._reactivity, 'commit')
    const ntSub = nt1.store.subscribe(subCalls)
    for (let i = 0; i < 3; i++) {
      nonStateCtrl.table(
        {
          features: { rowSortingFeature },
          columns: cols,
          data: d1,
          getRowId: (row: any) => row.id,
          meta: { tick: i },
          state: { sorting: stableSorting },
        },
        () => ({}),
      )
      nonStateCtrl.hostUpdated()
    }
    expect(commitSpy).toHaveBeenCalledTimes(0)
    expect(subCalls).toHaveBeenCalledTimes(0)
    ntSub.unsubscribe()
  })
})
