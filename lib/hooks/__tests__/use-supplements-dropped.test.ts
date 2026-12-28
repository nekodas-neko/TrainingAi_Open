// @vitest-environment jsdom
// The supplements list leaves out a supplement the upload engine found deleted elsewhere (#5255),
// without waiting for the tab to be opened again.
import { describe, it, expect, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'

const def = (id: string) => ({ id, name: id, dose: null, active: true, sortOrder: 0, reminderEnabled: false, reminderTime: null })
vi.mock('@/lib/local-store', () => ({
  getLocalStore: () => ({ getSupplements: async () => [def('a'), def('b')], getSupplementLogs: async () => [] }),
}))
vi.mock('@/lib/sqlite/cache', () => ({ cachedFetchToday: vi.fn(async () => {}), readTodayCacheSync: () => null }))
vi.mock('@/lib/cache-groups', () => ({ invalidateSupplements: vi.fn(async () => {}) }))
vi.mock('@/lib/supplement-reminders', () => ({ cancelSupplementReminder: vi.fn(async () => {}) }))
vi.mock('sonner', () => ({ toast: { info: vi.fn() } }))

import { useSupplements } from '../use-supplements'
import { announceDroppedSupplements } from '@/lib/local-store/deleted-elsewhere-signal'

describe('useSupplements', () => {
  it('drops an announced supplement from the list', async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    let ids: string[] = []
    function Probe() {
      ids = useSupplements('u', 'Australia/Brisbane', 0).supplements.map(s => s.id)
      return null
    }
    const root = createRoot(document.createElement('div'))
    await act(async () => { root.render(createElement(Probe)) })
    await vi.waitFor(() => expect(ids).toEqual(['a', 'b']))

    await act(async () => { announceDroppedSupplements(new Set(['a']), false) })

    expect(ids).toEqual(['b'])
    act(() => root.unmount())
  })
})
