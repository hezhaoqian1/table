// @vitest-environment node

import { describe, expect, test, vi } from 'vitest'
import { render } from 'svelte/server'
import { createAtom } from '@tanstack/svelte-store'
import SsrHarness from './fixtures/SsrHarness.svelte'
import type { RowSelectionState } from '@tanstack/table-core'

describe('Svelte adapter SSR', () => {
  test('renders table state and each FlexRender cell mode without a DOM', () => {
    const { body } = render(SsrHarness)

    expect(body).toContain('{"1":true}')
    expect(body).toContain('cell:Ada')
    expect(body).toContain('Ada')
    expect(body).toContain('aggregate:Ada')
    expect(body).not.toContain('should-not-render')
    expect(body).toContain('table-component:row-1')
    expect(body).toContain('cell-component:SsrHook')
    expect(body).toContain('header-component:title')
    expect(body).toContain('SsrHeader')
    expect(body).toContain('SsrHook')
  })

  test('cleans up external atom subscriptions when SSR render completes', () => {
    const externalRowSelection = createAtom<RowSelectionState>({ 9: true })
    let unsubscribedCount = 0
    const origSubscribe = externalRowSelection.subscribe.bind(
      externalRowSelection,
    )
    const subscribeSpy = vi
      .spyOn(externalRowSelection, 'subscribe')
      .mockImplementation((observerOrNext: any) => {
        const sub = origSubscribe(observerOrNext)
        return {
          unsubscribe: () => {
            unsubscribedCount += 1
            sub.unsubscribe()
          },
        }
      })

    const { body } = render(SsrHarness, {
      props: { externalRowSelection },
    })

    expect(body).toContain('{"9":true}')
    expect(subscribeSpy).toHaveBeenCalledTimes(1)
    expect(unsubscribedCount).toBe(1)
    externalRowSelection.set({ 10: true })
  })
})
