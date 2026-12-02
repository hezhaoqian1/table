// @vitest-environment jsdom

import * as React from 'react'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react'
import { createAtom, createStore } from '@tanstack/react-store'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Subscribe } from '../src/Subscribe'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('Subscribe / useShallowSelector', () => {
  it('filters unchanged projections in push listener without calling source.get() or re-rendering', () => {
    const atom = createAtom<Record<string, number>>({ col_a: 100, col_b: 120 })
    const getSpy = vi.spyOn(atom, 'get')
    const renderA = vi.fn()
    const renderB = vi.fn()

    function Grid() {
      return (
        <>
          <Subscribe source={atom} selector={(s) => s.col_a}>
            {(val) => {
              renderA()
              return <output aria-label="col-a">{val}</output>
            }}
          </Subscribe>
          <Subscribe source={atom} selector={(s) => ({ b: s.col_b })}>
            {({ b }) => {
              renderB()
              return <output aria-label="col-b">{b}</output>
            }}
          </Subscribe>
        </>
      )
    }

    render(<Grid />)

    expect(screen.getByRole('status', { name: 'col-a' }).textContent).toBe(
      '100',
    )
    expect(screen.getByRole('status', { name: 'col-b' }).textContent).toBe(
      '120',
    )
    expect(renderA).toHaveBeenCalledTimes(1)
    expect(renderB).toHaveBeenCalledTimes(1)

    getSpy.mockClear()

    // 50 updates to col_c only: neither col_a (primitive) nor col_b (shallow object)
    // should wake React; atom.subscribe's internal effect reads atom.get() once per
    // set() per subscriber (2 * 50 = 100), with 0 extra React checkIfSnapshotChanged reads.
    act(() => {
      for (let i = 1; i <= 50; i++) {
        atom.set((prev) => ({ ...prev, col_c: i }))
      }
    })

    expect(renderA).toHaveBeenCalledTimes(1)
    expect(renderB).toHaveBeenCalledTimes(1)
    expect(getSpy).toHaveBeenCalledTimes(100)

    // Now update col_a: ONLY col_a re-renders.
    act(() => {
      atom.set((prev) => ({ ...prev, col_a: 250 }))
    })
    expect(screen.getByRole('status', { name: 'col-a' }).textContent).toBe(
      '250',
    )
    expect(renderA).toHaveBeenCalledTimes(2)
    expect(renderB).toHaveBeenCalledTimes(1)
  })

  it('makes zero source.get() calls on custom push source when selected slice is unchanged', () => {
    let current = { a: 1, b: 10 }
    const listeners = new Set<(v: typeof current) => void>()
    const getSpy = vi.fn(() => current)
    const source = {
      get: getSpy,
      subscribe(listener: (v: typeof current) => void) {
        listeners.add(listener)
        return {
          unsubscribe: () => {
            listeners.delete(listener)
          },
        }
      },
    }
    const emit = (next: typeof current) => {
      current = next
      for (const l of listeners) l(next)
    }

    const renderCount = vi.fn()
    render(
      <Subscribe
        source={
          source as unknown as ReturnType<typeof createAtom<typeof current>>
        }
        selector={(s) => s.a}
      >
        {(a) => {
          renderCount()
          return <output aria-label="custom-a">{a}</output>
        }}
      </Subscribe>,
    )

    expect(screen.getByRole('status', { name: 'custom-a' }).textContent).toBe(
      '1',
    )
    expect(renderCount).toHaveBeenCalledTimes(1)

    getSpy.mockClear()
    act(() => {
      for (let i = 0; i < 20; i++) {
        emit({ a: 1, b: 10 + i })
      }
    })

    expect(getSpy).toHaveBeenCalledTimes(0)
    expect(renderCount).toHaveBeenCalledTimes(1)

    act(() => {
      emit({ a: 2, b: 99 })
    })
    expect(screen.getByRole('status', { name: 'custom-a' }).textContent).toBe(
      '2',
    )
    expect(renderCount).toHaveBeenCalledTimes(2)
  })

  it('supports dynamic source swaps, unsubscribing the old source and subscribing the new one', () => {
    const atomA = createAtom({ v: 'A1' })
    const atomB = createAtom({ v: 'B1' })
    const renderCount = vi.fn()

    function Harness() {
      const [useB, setUseB] = React.useState(false)
      return (
        <>
          <Subscribe source={useB ? atomB : atomA} selector={(s) => s.v}>
            {(v) => {
              renderCount()
              return <output aria-label="swapped">{v}</output>
            }}
          </Subscribe>
          <button onClick={() => setUseB((x) => !x)}>Swap source</button>
        </>
      )
    }

    render(<Harness />)
    expect(screen.getByRole('status', { name: 'swapped' }).textContent).toBe(
      'A1',
    )

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Swap source' }))
    })
    expect(screen.getByRole('status', { name: 'swapped' }).textContent).toBe(
      'B1',
    )

    const rendersAfterSwap = renderCount.mock.calls.length
    act(() => {
      atomA.set({ v: 'A2-ignored' })
    })
    expect(renderCount).toHaveBeenCalledTimes(rendersAfterSwap)
    expect(screen.getByRole('status', { name: 'swapped' }).textContent).toBe(
      'B1',
    )

    act(() => {
      atomB.set({ v: 'B2' })
    })
    expect(screen.getByRole('status', { name: 'swapped' }).textContent).toBe(
      'B2',
    )
  })

  it('tracks dynamic selector closure changes and recovers cleanly from abandoned concurrent transitions (selector & source)', () => {
    const atomA = createAtom<Record<string, number>>({ k1: 10, k2: 20 })
    const atomB = createAtom<Record<string, number>>({ k1: 100, k2: 200 })
    const neverResolves = new Promise<never>(() => {})

    function SuspendIf({ active }: { active: boolean }) {
      if (active) {
        throw neverResolves
      }
      return null
    }

    function Harness() {
      const [targetKey, setTargetKey] = React.useState<'k1' | 'k2'>('k1')
      const [useB, setUseB] = React.useState(false)
      const [suspend, setSuspend] = React.useState(false)

      return (
        <>
          <React.Suspense fallback={<div>loading</div>}>
            <Subscribe
              source={useB ? atomB : atomA}
              selector={(s) => s[targetKey]}
            >
              {(v) => <output aria-label="dyn-val">{v}</output>}
            </Subscribe>
            <SuspendIf active={suspend} />
          </React.Suspense>
          <button
            onClick={() => {
              React.startTransition(() => {
                setTargetKey('k2')
                setUseB(true)
                setSuspend(true)
              })
            }}
          >
            Start suspended transition
          </button>
          <button
            onClick={() => {
              setSuspend(false)
              setTargetKey('k1')
              setUseB(false)
            }}
          >
            Cancel transition
          </button>
          <button
            onClick={() => {
              setSuspend(false)
              setTargetKey('k2')
            }}
          >
            Commit k2
          </button>
        </>
      )
    }

    render(<Harness />)
    expect(screen.getByRole('status', { name: 'dyn-val' }).textContent).toBe(
      '10',
    )

    // Start a suspended transition swapping both selector and source, then cancel it.
    act(() => {
      fireEvent.click(
        screen.getByRole('button', { name: 'Start suspended transition' }),
      )
    })
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel transition' }))
    })

    // Committed subscription must still track atomA.k1, NOT abandoned atomB.k2!
    act(() => {
      atomA.set((prev) => ({ ...prev, k1: 11 }))
    })
    expect(screen.getByRole('status', { name: 'dyn-val' }).textContent).toBe(
      '11',
    )

    // Now commit k2 on atomA and verify push notifications track k2.
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Commit k2' }))
    })
    expect(screen.getByRole('status', { name: 'dyn-val' }).textContent).toBe(
      '20',
    )
    act(() => {
      atomA.set((prev) => ({ ...prev, k2: 22 }))
    })
    expect(screen.getByRole('status', { name: 'dyn-val' }).textContent).toBe(
      '22',
    )
  })

  it('handles multi-write same-tick sequences (S0 -> S1 -> S0 -> S1 and S0 -> S1 -> S2)', () => {
    const atom = createAtom({ count: 0 })

    render(
      <Subscribe source={atom} selector={(s) => s.count}>
        {(count) => <output aria-label="multi-write">{count}</output>}
      </Subscribe>,
    )
    expect(
      screen.getByRole('status', { name: 'multi-write' }).textContent,
    ).toBe('0')

    // S0 -> S1 -> S0 within one tick
    act(() => {
      atom.set({ count: 1 })
      atom.set({ count: 0 })
    })
    expect(
      screen.getByRole('status', { name: 'multi-write' }).textContent,
    ).toBe('0')

    // S0 -> S1 -> S0 -> S1 within one tick
    act(() => {
      atom.set({ count: 1 })
      atom.set({ count: 0 })
      atom.set({ count: 1 })
    })
    expect(
      screen.getByRole('status', { name: 'multi-write' }).textContent,
    ).toBe('1')

    // S1 -> S2 -> S3 within one tick
    act(() => {
      atom.set({ count: 2 })
      atom.set({ count: 3 })
    })
    expect(
      screen.getByRole('status', { name: 'multi-write' }).textContent,
    ).toBe('3')
  })

  it('catches sibling layout mutations occurring while selector changes and old selector filters out the push', () => {
    const atom = createAtom<Record<string, number>>({ a: 1, b: 10 })

    function SiblingMutator({ mode }: { mode: 'a' | 'b' }) {
      React.useLayoutEffect(() => {
        if (mode === 'b' && atom.get().b === 10) {
          // Mutates `b` only (leaving `a` unchanged) right after render switches
          // selector from `s => s.a` to `s => s.b`, before passive useEffect runs.
          atom.set((prev) => ({ ...prev, b: 99 }))
        }
      }, [mode])
      return null
    }

    function Harness() {
      const [mode, setMode] = React.useState<'a' | 'b'>('a')
      return (
        <>
          <SiblingMutator mode={mode} />
          <Subscribe source={atom} selector={(s) => s[mode]}>
            {(val) => <output aria-label="mode-val">{val}</output>}
          </Subscribe>
          <button onClick={() => setMode('b')}>Switch to b</button>
        </>
      )
    }

    render(<Harness />)
    expect(screen.getByRole('status', { name: 'mode-val' }).textContent).toBe(
      '1',
    )

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Switch to b' }))
    })
    expect(screen.getByRole('status', { name: 'mode-val' }).textContent).toBe(
      '99',
    )
  })

  it('handles zombie-child selector throw safely when parent unmounts the child in the same commit', () => {
    const store = createStore<{ items: Record<string, { label: string }> }>({
      items: { r1: { label: 'Row 1' } },
    })

    function ZombieChild({ id }: { id: string }) {
      return (
        <Subscribe
          source={store}
          selector={(s) => {
            const item = s.items[id]
            if (!item) {
              throw new Error(`Missing item ${id}`)
            }
            return item.label
          }}
        >
          {(label) => <output aria-label="zombie-label">{label}</output>}
        </Subscribe>
      )
    }

    function Parent() {
      return (
        <Subscribe source={store} selector={(s) => Object.keys(s.items)}>
          {(ids) => (
            <div>
              {ids.map((id) => (
                <ZombieChild key={id} id={id} />
              ))}
            </div>
          )}
        </Subscribe>
      )
    }

    render(<Parent />)
    expect(
      screen.getByRole('status', { name: 'zombie-label' }).textContent,
    ).toBe('Row 1')

    expect(() => {
      act(() => {
        store.setState(() => ({ items: {} }))
      })
    }).not.toThrow()
    expect(screen.queryByRole('status', { name: 'zombie-label' })).toBeNull()
  })

  it('handles undefined, NaN, -0 vs +0, collection shallow stability under StrictMode, and 0-arg sources', () => {
    const atom = createAtom<{
      num: number | undefined
      tag: number
      dateMs: number
    }>({ num: undefined, tag: 0, dateMs: 1_700_000_000_000 })

    const arrRenderCount = vi.fn()
    const mapRenderCount = vi.fn()
    const setRenderCount = vi.fn()
    const dateRenderCount = vi.fn()

    function StrictHarness() {
      return (
        <React.StrictMode>
          <Subscribe source={atom} selector={(s) => s.num}>
            {(val) => (
              <output aria-label="strict-val">
                {Object.is(val, -0) ? '-0' : String(val)}
              </output>
            )}
          </Subscribe>
          <Subscribe source={atom} selector={(s) => [s.num]}>
            {(arr) => {
              arrRenderCount()
              return <output aria-label="arr-val">{String(arr[0])}</output>
            }}
          </Subscribe>
          <Subscribe source={atom} selector={(s) => new Map([['n', s.num]])}>
            {(m) => {
              mapRenderCount()
              return <output aria-label="map-val">{String(m.get('n'))}</output>
            }}
          </Subscribe>
          <Subscribe source={atom} selector={(s) => new Set([s.num])}>
            {(set) => {
              setRenderCount()
              return <output aria-label="set-val">{set.size}</output>
            }}
          </Subscribe>
          <Subscribe source={atom} selector={(s) => new Date(s.dateMs)}>
            {(d) => {
              dateRenderCount()
              return <output aria-label="date-val">{d.getTime()}</output>
            }}
          </Subscribe>
        </React.StrictMode>
      )
    }

    render(<StrictHarness />)
    expect(
      screen.getByRole('status', { name: 'strict-val' }).textContent,
    ).toBe('undefined')

    const arrAfterMount = arrRenderCount.mock.calls.length
    const mapAfterMount = mapRenderCount.mock.calls.length
    const setAfterMount = setRenderCount.mock.calls.length
    const dateAfterMount = dateRenderCount.mock.calls.length

    // Unrelated tag bump must NOT re-render Array, Map, Set, or Date shallow projections
    act(() => {
      atom.set((prev) => ({ ...prev, tag: 1 }))
    })
    expect(arrRenderCount).toHaveBeenCalledTimes(arrAfterMount)
    expect(mapRenderCount).toHaveBeenCalledTimes(mapAfterMount)
    expect(setRenderCount).toHaveBeenCalledTimes(setAfterMount)
    expect(dateRenderCount).toHaveBeenCalledTimes(dateAfterMount)

    // -0 vs +0 distinction (Object.is(-0, +0) === false)
    act(() => {
      atom.set((prev) => ({ ...prev, num: 0 }))
    })
    expect(
      screen.getByRole('status', { name: 'strict-val' }).textContent,
    ).toBe('0')

    act(() => {
      atom.set((prev) => ({ ...prev, num: -0 }))
    })
    expect(
      screen.getByRole('status', { name: 'strict-val' }).textContent,
    ).toBe('-0')

    // NaN stability (Object.is(NaN, NaN) === true)
    act(() => {
      atom.set((prev) => ({ ...prev, num: Number.NaN }))
    })
    expect(
      screen.getByRole('status', { name: 'strict-val' }).textContent,
    ).toBe('NaN')
    const arrOnNaN = arrRenderCount.mock.calls.length
    act(() => {
      atom.set((prev) => ({ ...prev, tag: 2 }))
    })
    expect(arrRenderCount).toHaveBeenCalledTimes(arrOnNaN)

    // Custom 0-arg subscribe source fallback
    let val = 'init'
    const cbs = new Set<() => void>()
    const zeroArgSource = {
      get: () => val,
      subscribe(cb: () => void) {
        cbs.add(cb)
        return { unsubscribe: () => cbs.delete(cb) }
      },
    }
    render(
      <Subscribe
        source={
          zeroArgSource as unknown as ReturnType<typeof createAtom<string>>
        }
      >
        {(v) => <output aria-label="zero-arg">{v}</output>}
      </Subscribe>,
    )
    expect(screen.getByRole('status', { name: 'zero-arg' }).textContent).toBe(
      'init',
    )
    act(() => {
      val = 'updated'
      for (const cb of cbs) cb()
    })
    expect(screen.getByRole('status', { name: 'zero-arg' }).textContent).toBe(
      'updated',
    )
  })

  it('catches sibling layout mutations on mount/source-swap without poisoning committedSnapshot on S0 -> S1 -> S2 -> S1', () => {
    const S0 = { a: 1 }
    const S1 = { a: 2 }
    const S2 = { a: 3 }
    const atomA = createAtom(S0)
    const atomB = createAtom(S0)
    const selectA = (s: { a: number }) => s.a

    function LayoutMutator({ useB }: { useB: boolean }) {
      React.useLayoutEffect(() => {
        if (!useB && atomA.get() === S0) {
          atomA.set(S1)
        } else if (useB && atomB.get() === S0) {
          atomB.set(S1)
        }
      }, [useB])
      return null
    }

    function Harness() {
      const [useB, setUseB] = React.useState(false)

      // Runs after child Subscribe's passive effects in the same flushPassiveEffects
      // batch before React executes the forced re-render: S1 -> S2 -> S1 must never
      // be dropped or return stale S0 from a poisoned committedSnapshot.
      React.useEffect(() => {
        if (!useB) {
          atomA.set(S2)
          atomA.set(S1)
        } else {
          atomB.set(S2)
          atomB.set(S1)
        }
      }, [useB])

      return (
        <>
          <LayoutMutator useB={useB} />
          <Subscribe source={useB ? atomB : atomA} selector={selectA}>
            {(a) => <output aria-label="poison-val">{a}</output>}
          </Subscribe>
          <button onClick={() => setUseB(true)}>Swap source</button>
        </>
      )
    }

    render(<Harness />)
    expect(screen.getByRole('status', { name: 'poison-val' }).textContent).toBe(
      '2',
    )

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Swap source' }))
    })
    expect(screen.getByRole('status', { name: 'poison-val' }).textContent).toBe(
      '2',
    )
  })

  it('skips redundant commitSelectorState source.get() on clean mount and source swap', () => {
    const makeTrackedSource = (value: string) => {
      let subscribed = false
      let postSubscribeGets = 0
      const source = {
        get: () => {
          if (subscribed) {
            postSubscribeGets++
          }
          return value
        },
        subscribe: () => {
          subscribed = true
          return {
            unsubscribe: () => {
              subscribed = false
            },
          }
        },
      }
      return {
        source: source as unknown as ReturnType<typeof createAtom<string>>,
        getPostSubscribeGets: () => postSubscribeGets,
      }
    }

    const trackedA = makeTrackedSource('A')
    const trackedB = makeTrackedSource('B')
    const identity = (v: string) => v

    function Harness() {
      const [useB, setUseB] = React.useState(false)
      return (
        <>
          <Subscribe
            source={useB ? trackedB.source : trackedA.source}
            selector={identity}
          >
            {(v) => <output aria-label="clean-val">{v}</output>}
          </Subscribe>
          <button onClick={() => setUseB(true)}>Swap clean</button>
        </>
      )
    }

    render(<Harness />)
    expect(screen.getByRole('status', { name: 'clean-val' }).textContent).toBe(
      'A',
    )
    // After subscribe() runs in subscribeToStore, React performs 1
    // checkIfSnapshotChanged -> source.get(); commitSelectorState adds 0.
    expect(trackedA.getPostSubscribeGets()).toBe(1)

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Swap clean' }))
    })
    expect(screen.getByRole('status', { name: 'clean-val' }).textContent).toBe(
      'B',
    )
    expect(trackedB.getPostSubscribeGets()).toBe(1)
  })
})
