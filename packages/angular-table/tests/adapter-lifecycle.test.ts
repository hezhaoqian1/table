import { Component, effect, signal } from '@angular/core'
import { By } from '@angular/platform-browser'
import { TestBed } from '@angular/core/testing'
import { createAtom } from '@tanstack/angular-store'
import { describe, expect, test, vi } from 'vitest'
import {
  TanStackTable,
  TanStackTableCell,
  TanStackTableHeader,
  createTableHook,
  injectTable,
  stockFeatures,
} from '../src'
import type { ColumnDef, RowSelectionState, TableOptions } from '../src'

describe('Angular adapter lifecycle and option ownership', () => {
  type Data = { id: string; title: string }

  const data: Array<Data> = [{ id: '1', title: 'Title' }]
  const columns: Array<ColumnDef<typeof stockFeatures, Data>> = [
    {
      id: 'id',
      accessorKey: 'id',
    },
    {
      id: 'title',
      accessorKey: 'title',
    },
  ]

  test('unsubscribes wrapped external atoms when the host is destroyed', () => {
    const rowSelectionAtom = createAtom<RowSelectionState>({})
    const subscribeSpy = vi.spyOn(rowSelectionAtom, 'subscribe')

    @Component({
      standalone: true,
      template: ``,
    })
    class HostComponent {
      readonly table = injectTable(() => ({
        data,
        columns,
        features: stockFeatures,
        getRowId: (row) => row.id,
        atoms: {
          rowSelection: rowSelectionAtom,
        },
      }))
    }

    const fixture = TestBed.createComponent(HostComponent)
    const table = fixture.componentInstance.table

    expect(table.atoms.rowSelection.get()).toEqual({})
    expect(subscribeSpy).toHaveBeenCalledTimes(1)

    const subscription = subscribeSpy.mock.results[0]!.value
    const unsubscribeSpy = vi.spyOn(subscription, 'unsubscribe')

    rowSelectionAtom.set({ 1: true })
    TestBed.tick()
    expect(table.atoms.rowSelection.get()).toEqual({ 1: true })

    fixture.destroy()

    expect(unsubscribeSpy).toHaveBeenCalledTimes(1)

    rowSelectionAtom.set({})
    expect(table.atoms.rowSelection.get()).toEqual({ 1: true })
  })

  test('preserves the last controlled value when ownership is released', () => {
    const controlledState = signal<
      { rowSelection: RowSelectionState } | undefined
    >({
      rowSelection: { 1: true },
    })
    const table = TestBed.runInInjectionContext(() =>
      injectTable(() => ({
        data,
        columns,
        features: stockFeatures,
        getRowId: (row) => row.id,
        state: controlledState(),
      })),
    )

    expect(table.atoms.rowSelection.get()).toEqual({ 1: true })
    TestBed.tick()

    controlledState.set(undefined)
    TestBed.tick()
    expect(table.atoms.rowSelection.get()).toEqual({ 1: true })

    table.getRow('1').toggleSelected(false)
    TestBed.tick()
    expect(table.atoms.rowSelection.get()).toEqual({})

    controlledState.set({ rowSelection: { 1: true } })
    TestBed.tick()
    expect(table.atoms.rowSelection.get()).toEqual({ 1: true })

    table.getRow('1').toggleSelected(false)
    TestBed.tick()
    expect(table.atoms.rowSelection.get()).toEqual({ 1: true })

    controlledState.set(undefined)
    TestBed.tick()
    expect(table.atoms.rowSelection.get()).toEqual({})
  })

  test('bridges an external atom in both directions and gives it precedence', () => {
    const rowSelectionAtom = createAtom<RowSelectionState>({ 2: true })
    const controlledState = signal<RowSelectionState>({ 1: true })
    const table = TestBed.runInInjectionContext(() =>
      injectTable(() => ({
        data,
        columns,
        features: stockFeatures,
        getRowId: (row) => row.id,
        atoms: {
          rowSelection: rowSelectionAtom,
        },
        state: {
          rowSelection: controlledState(),
        },
      })),
    )

    expect(table.atoms.rowSelection.get()).toEqual({ 2: true })
    TestBed.tick()

    controlledState.set({ 3: true })
    TestBed.tick()
    expect(table.atoms.rowSelection.get()).toEqual({ 2: true })

    rowSelectionAtom.set({ 1: true, 2: true })
    TestBed.tick()
    expect(table.atoms.rowSelection.get()).toEqual({
      1: true,
      2: true,
    })

    table.getRow('1').toggleSelected(false)
    TestBed.tick()
    expect(rowSelectionAtom.get()).toEqual({ 2: true })
    expect(table.atoms.rowSelection.get()).toEqual({ 2: true })
  })

  test('coalesces rapid controlled updates into one reactive publication', () => {
    const controlledState = signal<RowSelectionState>({})
    const table = TestBed.runInInjectionContext(() =>
      injectTable(() => ({
        data,
        columns,
        features: stockFeatures,
        getRowId: (row) => row.id,
        state: {
          rowSelection: controlledState(),
        },
      })),
    )
    const stateCaptor = vi.fn<(state: RowSelectionState) => void>()

    TestBed.runInInjectionContext(() => {
      effect(() => stateCaptor(table.atoms.rowSelection.get()))
    })

    TestBed.tick()

    controlledState.set({ 1: true })
    controlledState.set({ 1: true, 2: true })
    controlledState.set({ 2: true })
    TestBed.tick()

    expect(stateCaptor.mock.calls).toEqual([[{}], [{ 2: true }]])
  })

  test('synchronizes dynamic columns, callbacks, and metadata', () => {
    const dynamicColumns = signal(columns)
    const getRowId = signal<(row: Data) => string>((row) => row.id)
    const meta = signal({ label: 'initial' })
    const table = TestBed.runInInjectionContext(() =>
      injectTable(() => ({
        data,
        columns: dynamicColumns(),
        features: stockFeatures,
        getRowId: getRowId(),
        meta: meta(),
      })),
    )

    expect(table.getAllLeafColumns().map((column) => column.id)).toEqual([
      'id',
      'title',
    ])
    expect(table.getRowId(data[0]!, 0)).toBe('1')
    expect(table.options.meta).toEqual({ label: 'initial' })
    TestBed.tick()

    dynamicColumns.set([columns[1]!])
    getRowId.set((row) => `row-${row.id}`)
    meta.set({ label: 'updated' })
    TestBed.tick()

    expect(table.getAllLeafColumns().map((column) => column.id)).toEqual([
      'title',
    ])
    expect(table.getRowId(data[0]!, 0)).toBe('row-1')
    expect(table.options.meta).toEqual({ label: 'updated' })
  })

  test('attaches createTableHook components to the matching table objects', () => {
    const TableToolbar = () => 'table toolbar'
    const CellBadge = () => 'cell badge'
    const HeaderBadge = () => 'header badge'
    const { injectAppTable } = createTableHook({
      features: stockFeatures,
      tableComponents: { TableToolbar },
      cellComponents: { CellBadge },
      headerComponents: { HeaderBadge },
    })
    const table = TestBed.runInInjectionContext(() =>
      injectAppTable(
        () =>
          ({
            data,
            columns,
            getRowId: (row) => row.id,
          }) satisfies Omit<
            TableOptions<typeof stockFeatures, Data>,
            'features'
          >,
      ),
    )

    const cell = table.getRow('1').getAllCells()[0]!
    const header = table.getFlatHeaders()[0]!

    expect(table.TableToolbar).toBe(TableToolbar)
    expect(table.appCell(cell)).toBe(cell)
    expect(table.appCell(cell).CellBadge).toBe(CellBadge)
    expect(table.appHeader(header)).toBe(header)
    expect(table.appHeader(header).HeaderBadge).toBe(HeaderBadge)
    expect(table.appFooter(header)).toBe(header)
    expect(table.appFooter(header).HeaderBadge).toBe(HeaderBadge)
  })

  test('provides createTableHook table, cell, and header contexts through DI', () => {
    const TableToolbar = () => 'table toolbar'
    const CellBadge = () => 'cell badge'
    const HeaderBadge = () => 'header badge'
    const {
      injectAppTable,
      injectTableContext,
      injectTableCellContext,
      injectTableHeaderContext,
    } = createTableHook({
      features: stockFeatures,
      tableComponents: { TableToolbar },
      cellComponents: { CellBadge },
      headerComponents: { HeaderBadge },
    })

    @Component({
      selector: 'app-table-context-consumer',
      standalone: true,
      template: ``,
    })
    class TableContextConsumer {
      readonly table = injectTableContext<Data>()
    }

    @Component({
      selector: 'app-cell-context-consumer',
      standalone: true,
      template: ``,
    })
    class CellContextConsumer {
      readonly cell = injectTableCellContext<unknown, Data>()
    }

    @Component({
      selector: 'app-header-context-consumer',
      standalone: true,
      template: ``,
    })
    class HeaderContextConsumer {
      readonly header = injectTableHeaderContext<unknown, Data>()
    }

    @Component({
      standalone: true,
      imports: [
        TanStackTable,
        TanStackTableCell,
        TanStackTableHeader,
        TableContextConsumer,
        CellContextConsumer,
        HeaderContextConsumer,
      ],
      template: `
        <div [tanStackTable]="table">
          <app-table-context-consumer />
        </div>
        <div [tanStackTableCell]="cell">
          <app-cell-context-consumer />
        </div>
        <div [tanStackTableHeader]="header">
          <app-header-context-consumer />
        </div>
      `,
    })
    class HostComponent {
      readonly table = injectAppTable(
        () =>
          ({
            data,
            columns,
            getRowId: (row) => row.id,
          }) satisfies Omit<
            TableOptions<typeof stockFeatures, Data>,
            'features'
          >,
      )

      get cell() {
        return this.table.getRow('1').getAllCells()[0]!
      }

      get header() {
        return this.table.getFlatHeaders()[0]!
      }
    }

    const fixture = TestBed.createComponent(HostComponent)
    fixture.detectChanges()

    const tableConsumer = fixture.debugElement.query(
      By.directive(TableContextConsumer),
    ).componentInstance as TableContextConsumer
    const cellConsumer = fixture.debugElement.query(
      By.directive(CellContextConsumer),
    ).componentInstance as CellContextConsumer
    const headerConsumer = fixture.debugElement.query(
      By.directive(HeaderContextConsumer),
    ).componentInstance as HeaderContextConsumer

    expect(tableConsumer.table()).toBe(fixture.componentInstance.table)
    expect(tableConsumer.table().TableToolbar).toBe(TableToolbar)
    expect(cellConsumer.cell()).toBe(fixture.componentInstance.cell)
    expect(cellConsumer.cell().CellBadge).toBe(CellBadge)
    expect(headerConsumer.header()).toBe(fixture.componentInstance.header)
    expect(headerConsumer.header().HeaderBadge).toBe(HeaderBadge)
  })

  test('skips redundant mount setOptions and gates unchanged controlled ticks while keeping inline on*Change callbacks fresh', () => {
    const tick = signal(0)
    const rowSelection = signal<RowSelectionState>({})
    const seenTicks: Array<number> = []
    const getRowId = (row: Data) => row.id

    const table = TestBed.runInInjectionContext(() =>
      injectTable(() => {
        const currentTick = tick()
        return {
          data,
          columns,
          features: stockFeatures,
          getRowId,
          state: {
            rowSelection: rowSelection(),
          },
          onRowSelectionChange: (updater) => {
            seenTicks.push(currentTick)
            rowSelection.set(
              typeof updater === 'function'
                ? updater(rowSelection())
                : updater,
            )
          },
        }
      }),
    )

    let optionsReads = 0
    let selectionReads = 0
    let sizeReads = 0
    let cachedOnRowSelectionChange:
      | ((updater: RowSelectionState | ((prev: RowSelectionState) => RowSelectionState)) => void)
      | undefined
    TestBed.runInInjectionContext(() => {
      effect(() => {
        cachedOnRowSelectionChange = table.options.onRowSelectionChange
        optionsReads++
      })
      effect(() => {
        void table.atoms.rowSelection.get()
        selectionReads++
      })
      effect(() => {
        void table.getColumn('id')?.getSize()
        sizeReads++
      })
    })

    // First tick should not trigger redundant mount setOptions
    TestBed.tick()
    expect(optionsReads).toBe(1)
    expect(selectionReads).toBe(1)
    expect(sizeReads).toBe(1)

    // Unrelated ticks with unchanged controlled slices & recreated inline
    // onRowSelectionChange arrow must not invalidate optionsStore or atoms
    tick.set(1)
    TestBed.tick()
    tick.set(2)
    TestBed.tick()
    tick.set(3)
    TestBed.tick()

    expect(optionsReads).toBe(1)
    expect(selectionReads).toBe(1)
    expect(sizeReads).toBe(1)

    // Even a callback reference captured reactively on mount still invokes
    // the latest tick-3 closure through the stable trampoline.
    cachedOnRowSelectionChange?.({ 1: true })
    TestBed.tick()
    expect(seenTicks).toEqual([3])
    expect(table.atoms.rowSelection.get()).toEqual({ 1: true })
    expect(selectionReads).toBe(2)

    // Imperative toggle also invokes the latest closure cleanly
    tick.set(4)
    TestBed.tick()
    table.getRow('1').toggleSelected(false)
    TestBed.tick()
    expect(seenTicks).toEqual([3, 4])
    expect(table.atoms.rowSelection.get()).toEqual({})

    // Omitting `state` key releases controlled ownership cleanly
    const includeState = signal(true)
    const releasedSelection = signal<RowSelectionState>({ 1: true })
    const releaseTable = TestBed.runInInjectionContext(() =>
      injectTable(() => {
        const base: TableOptions<typeof stockFeatures, Data> = {
          data,
          columns,
          features: stockFeatures,
          getRowId: (row) => row.id,
        }
        return includeState()
          ? { ...base, state: { rowSelection: releasedSelection() } }
          : base
      }),
    )

    expect(releaseTable.atoms.rowSelection.get()).toEqual({ 1: true })
    TestBed.tick()
    includeState.set(false)
    TestBed.tick()
    expect(releaseTable.atoms.rowSelection.get()).toEqual({ 1: true })
    releaseTable.getRow('1').toggleSelected(false)
    TestBed.tick()
    expect(releaseTable.atoms.rowSelection.get()).toEqual({})
  })

  test('restores the feature default on*Change updater when a previously trampolined callback is omitted', () => {
    const controlled = signal(true)
    const controlledSelection = signal<RowSelectionState>({})
    const onRowSelectionChangeSpy = vi.fn()
    const getRowId = (row: Data) => row.id

    const table = TestBed.runInInjectionContext(() =>
      injectTable(() => {
        const base: TableOptions<typeof stockFeatures, Data> = {
          data,
          columns,
          features: stockFeatures,
          getRowId,
        }
        return controlled()
          ? {
              ...base,
              state: { rowSelection: controlledSelection() },
              onRowSelectionChange: (updater) => {
                onRowSelectionChangeSpy(updater)
                controlledSelection.set(
                  typeof updater === 'function'
                    ? updater(controlledSelection())
                    : updater,
                )
              },
            }
          : base
      }),
    )

    TestBed.tick()
    table.getRow('1').toggleSelected(true)
    TestBed.tick()
    expect(onRowSelectionChangeSpy).toHaveBeenCalledTimes(1)
    expect(table.atoms.rowSelection.get()).toEqual({ 1: true })

    // Switching back to uncontrolled by omitting both `state` and
    // `onRowSelectionChange` must restore rowSelectionFeature's default updater.
    controlled.set(false)
    TestBed.tick()
    expect(table.atoms.rowSelection.get()).toEqual({ 1: true })

    table.getRow('1').toggleSelected(false)
    TestBed.tick()
    expect(onRowSelectionChangeSpy).toHaveBeenCalledTimes(1)
    expect(table.atoms.rowSelection.get()).toEqual({})

    table.getRow('1').toggleSelected(true)
    TestBed.tick()
    expect(onRowSelectionChangeSpy).toHaveBeenCalledTimes(1)
    expect(table.atoms.rowSelection.get()).toEqual({ 1: true })
  })

  test('respects manual table.setOptions overrides of on*Change and mergeOptions', () => {
    const tick = signal(0)
    const includeCallback = signal(true)
    const factoryCalls: Array<number> = []
    const getRowId = (row: Data) => row.id

    const table = TestBed.runInInjectionContext(() =>
      injectTable(() => {
        const currentTick = tick()
        const base: TableOptions<typeof stockFeatures, Data> = {
          data,
          columns,
          features: stockFeatures,
          getRowId,
        }
        return includeCallback()
          ? {
              ...base,
              onRowSelectionChange: () => {
                factoryCalls.push(currentTick)
              },
            }
          : base
      }),
    )

    TestBed.tick()

    // Case 1: Manually override onRowSelectionChange via table.setOptions.
    // The next reactive tick with a new callback must NOT take the
    // zero-setOptions trampoline fast path behind the manual override's back.
    const manualCallback = vi.fn()
    table.setOptions((prev) => ({
      ...prev,
      onRowSelectionChange: manualCallback,
    }))
    table.getRow('1').toggleSelected(true)
    expect(manualCallback).toHaveBeenCalledTimes(1)

    tick.set(1)
    TestBed.tick()
    table.getRow('1').toggleSelected(false)
    expect(manualCallback).toHaveBeenCalledTimes(1)
    expect(factoryCalls).toEqual([1])

    // Case 2: Manually override onRowSelectionChange and then omit it in the
    // factory: the manual override is not a trampoline, so it is preserved.
    const preservedManualCallback = vi.fn()
    table.setOptions((prev) => ({
      ...prev,
      onRowSelectionChange: preservedManualCallback,
    }))
    includeCallback.set(false)
    TestBed.tick()
    table.getRow('1').toggleSelected(true)
    expect(preservedManualCallback).toHaveBeenCalledTimes(1)

    // Case 3: Manually install mergeOptions via table.setOptions.
    // Subsequent reactive callback ticks must invoke mergeOptions and receive
    // the unwrapped callback rather than the trampoline.
    let receivedNextCallback: unknown
    const mergeSpy = vi.fn(
      (
        defaultOptions: TableOptions<typeof stockFeatures, Data>,
        newOptions: Partial<TableOptions<typeof stockFeatures, Data>>,
      ) => {
        receivedNextCallback = newOptions.onRowSelectionChange
        return { ...defaultOptions, ...newOptions }
      },
    )

    let rawFactoryCallback:
      | ((updater: RowSelectionState | ((prev: RowSelectionState) => RowSelectionState)) => void)
      | undefined
    const mergeTick = signal(0)
    const mergeTable = TestBed.runInInjectionContext(() =>
      injectTable(() => {
        void mergeTick()
        const cb = () => {}
        rawFactoryCallback = cb
        return {
          data,
          columns,
          features: stockFeatures,
          getRowId,
          onRowSelectionChange: cb,
        }
      }),
    )
    TestBed.tick()
    mergeTable.setOptions((prev) => ({
      ...prev,
      mergeOptions: mergeSpy,
    }))
    mergeSpy.mockClear()

    mergeTick.set(1)
    TestBed.tick()
    expect(mergeSpy).toHaveBeenCalledTimes(1)
    expect(receivedNextCallback).toBe(rawFactoryCallback)
  })

  test('handles null state values safely without throwing TypeError', () => {
    const rawState = signal<unknown>(null)
    const table = TestBed.runInInjectionContext(() =>
      injectTable(
        () =>
          ({
            data,
            columns,
            features: stockFeatures,
            getRowId: (row) => row.id,
            state: rawState(),
          }) as TableOptions<typeof stockFeatures, Data>,
      ),
    )

    TestBed.tick()
    expect(table.atoms.rowSelection.get()).toEqual({})

    rawState.set({ rowSelection: { 1: true } })
    TestBed.tick()
    expect(table.atoms.rowSelection.get()).toEqual({ 1: true })

    rawState.set(null)
    TestBed.tick()
    expect(table.atoms.rowSelection.get()).toEqual({ 1: true })

    rawState.set(undefined)
    TestBed.tick()
    expect(table.atoms.rowSelection.get()).toEqual({ 1: true })

    rawState.set({ rowSelection: { 2: true } })
    TestBed.tick()
    expect(table.atoms.rowSelection.get()).toEqual({ 2: true })
  })

  test('reconciles owned options, state, and callbacks after imperative table.setOptions on the next reactive tick', () => {
    const tick = signal(0)
    const d1: Array<Data> = [{ id: '1', title: 'One' }]
    const d2: Array<Data> = [{ id: '2', title: 'Two' }]
    const getRowId = (row: Data) => row.id
    const s1: RowSelectionState = { 1: true }
    const stableCb = vi.fn<
      (
        updater:
          | RowSelectionState
          | ((prev: RowSelectionState) => RowSelectionState),
      ) => void
    >()
    const manualCb = vi.fn<
      (
        updater:
          | RowSelectionState
          | ((prev: RowSelectionState) => RowSelectionState),
      ) => void
    >()

    const table = TestBed.runInInjectionContext(() =>
      injectTable<typeof stockFeatures, Data>(() => {
        void tick()
        return {
          data: d1,
          columns,
          features: stockFeatures,
          getRowId,
          state: { rowSelection: s1 },
          onRowSelectionChange: stableCb,
        }
      }),
    )
    TestBed.tick()

    // Overwriting an unrelated key (`debugTable`) must NOT cause redundant sync
    table.setOptions((prev) => ({ ...prev, debugTable: true }))
    const afterUnrelated = table.options
    tick.set(1)
    TestBed.tick()
    expect(table.options).toBe(afterUnrelated)
    expect(table.options.debugTable).toBe(true)

    // Overwriting owned keys (`data`, `state`, `onRowSelectionChange`) MUST reconcile on the next tick
    table.setOptions((prev) => ({
      ...prev,
      data: d2,
      state: { rowSelection: { 2: true } },
      onRowSelectionChange: manualCb,
    }))
    expect(table.options.data).toBe(d2)
    expect(table.atoms.rowSelection.get()).toEqual({ 2: true })

    tick.set(2)
    TestBed.tick()
    expect(table.options.data).toBe(d1)
    expect(table.atoms.rowSelection.get()).toEqual({ 1: true })
    table.setRowSelection({ 3: true })
    expect(stableCb).toHaveBeenCalledTimes(1)
    expect(manualCb).toHaveBeenCalledTimes(0)
  })
})
