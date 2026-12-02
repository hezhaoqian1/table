// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { Component } from 'preact'
import { useLayoutEffect, useState } from 'preact/hooks'
import { act } from 'preact/test-utils'
import { createAtom, createStore } from '@tanstack/preact-store'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Subscribe } from '../../src/Subscribe'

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
    // should wake Preact; atom.subscribe's internal effect reads atom.get() once per
    // set() per subscriber (2 * 50 = 100), with 0 extra Preact snapshot checks.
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
      const [useB, setUseB] = useState(false)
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

  it('tracks dynamic selector closure changes and recovers cleanly from abandoned throws without leaking subscriptions', () => {
    const rawAtomA = createAtom<Record<string, number>>({ k1: 10, k2: 20 })
    const rawAtomB = createAtom<Record<string, number>>({ k1: 100, k2: 200 })
    let activeSubsA = 0
    let activeSubsB = 0
    const wrapTracked = (
      atom: typeof rawAtomA,
      delta: (d: number) => void,
    ) => ({
      get: () => atom.get(),
      set: atom.set.bind(atom),
      subscribe(listener: (v: Record<string, number>) => void) {
        delta(1)
        const sub = atom.subscribe(listener)
        let closed = false
        return {
          unsubscribe: () => {
            if (closed) return
            closed = true
            delta(-1)
            sub.unsubscribe()
          },
        }
      },
    })
    const atomA = wrapTracked(rawAtomA, (d) => {
      activeSubsA += d
    })
    const atomB = wrapTracked(rawAtomB, (d) => {
      activeSubsB += d
    })
    let didThrow = false

    function Inner({
      targetKey,
      useB,
      shouldThrow,
      onTriggerThrow,
      onCommitK2,
    }: {
      targetKey: 'k1' | 'k2'
      useB: boolean
      shouldThrow: boolean
      onTriggerThrow: () => void
      onCommitK2: () => void
    }) {
      return (
        <>
          <Subscribe
            source={
              (useB ? atomB : atomA) as unknown as typeof rawAtomA
            }
            selector={(s) => s[targetKey]}
          >
            {(v) => {
              if (shouldThrow) {
                didThrow = true
                throw new Error('abandoned subscribe render')
              }
              return <output aria-label="dyn-val">{v}</output>
            }}
          </Subscribe>
          <button onClick={onTriggerThrow}>Start throwing transition</button>
          <button onClick={onCommitK2}>Commit k2</button>
        </>
      )
    }

    class RecoveryBoundary extends Component<
      Record<string, never>,
      { targetKey: 'k1' | 'k2'; useB: boolean; shouldThrow: boolean }
    > {
      override state = {
        targetKey: 'k1' as 'k1' | 'k2',
        useB: false,
        shouldThrow: false,
      }

      static getDerivedStateFromError() {
        return { targetKey: 'k1' as const, useB: false, shouldThrow: false }
      }

      override render() {
        return (
          <Inner
            targetKey={this.state.targetKey}
            useB={this.state.useB}
            shouldThrow={this.state.shouldThrow}
            onTriggerThrow={() =>
              this.setState({
                targetKey: 'k2',
                useB: true,
                shouldThrow: true,
              })
            }
            onCommitK2={() =>
              this.setState({
                targetKey: 'k2',
                useB: false,
                shouldThrow: false,
              })
            }
          />
        )
      }
    }

    const view = render(<RecoveryBoundary />)
    expect(screen.getByRole('status', { name: 'dyn-val' }).textContent).toBe(
      '10',
    )
    expect(activeSubsA).toBe(1)
    expect(activeSubsB).toBe(0)

    // Attempt a render swapping both selector and source that throws before commit.
    act(() => {
      fireEvent.click(
        screen.getByRole('button', { name: 'Start throwing transition' }),
      )
    })
    expect(didThrow).toBe(true)
    expect(activeSubsA).toBe(1)
    expect(activeSubsB).toBe(0)

    // Committed subscription must still track atomA.k1, NOT abandoned atomB.k2.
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
    expect(activeSubsA).toBe(1)
    expect(activeSubsB).toBe(0)

    act(() => {
      view.unmount()
    })
    expect(activeSubsA).toBe(0)
    expect(activeSubsB).toBe(0)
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
      useLayoutEffect(() => {
        if (mode === 'b' && atom.get().b === 10) {
          // Mutates `b` only (leaving `a` unchanged) right after render switches
          // selector from `s => s.a` to `s => s.b`, before passive useEffect runs.
          atom.set((prev) => ({ ...prev, b: 99 }))
        }
      }, [mode])
      return null
    }

    function Harness() {
      const [mode, setMode] = useState<'a' | 'b'>('a')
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

  it('handles undefined, NaN, -0 vs +0, collection shallow stability, and 0-arg sources', () => {
    const atom = createAtom<{
      num: number | undefined
      tag: number
      dateMs: number
    }>({ num: undefined, tag: 0, dateMs: 1_700_000_000_000 })

    const arrRenderCount = vi.fn()
    const mapRenderCount = vi.fn()
    const setRenderCount = vi.fn()
    const dateRenderCount = vi.fn()

    function Harness() {
      return (
        <>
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
        </>
      )
    }

    render(<Harness />)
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
      useLayoutEffect(() => {
        if (!useB && atomA.get() === S0) {
          atomA.set(S1)
        } else if (useB && atomB.get() === S0) {
          atomB.set(S1)
        }
      }, [useB])
      return null
    }

    function Harness() {
      const [useB, setUseB] = useState(false)

      // Runs synchronously in the same commitQueue after child Subscribe's
      // layout effects and before Preact flushes the queued microtask rerender:
      // S1 -> S2 -> S1 must never be dropped or return stale S0 from a poisoned
      // committedSnapshot.
      useLayoutEffect(() => {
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

  it('performs only one post-subscribe source.get() check on clean mount and source swap', () => {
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
      const [useB, setUseB] = useState(false)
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
