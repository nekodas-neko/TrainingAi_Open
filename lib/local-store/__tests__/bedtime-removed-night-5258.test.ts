// #5258: the server skipped a queued bedtime because its night was removed. The web app drops its
// copy of that night and says so, unless nothing was lost.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { holder, toast, invalidate } = vi.hoisted(() => ({
  holder: { store: null as unknown }, toast: { info: vi.fn(), error: vi.fn() }, invalidate: vi.fn(async () => {}),
}))
vi.mock('@/lib/local-store/index', () => ({ getLocalStore: () => holder.store }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@/lib/cache-groups', () => ({ invalidateManualSleepWrite: invalidate }))

import { pushMutations, _resetSyncBackoff } from '../sync-engine'

const DAY = '2026-12-01'
type Mutation = { id: string; domain: string; date: string; payload: Record<string, unknown> }
let queue: Mutation[]
const dropped = vi.fn(async () => {})
const confirmed = vi.fn(async () => {})

beforeEach(() => {
  _resetSyncBackoff()
  vi.clearAllMocks()
  queue = []
  holder.store = new Proxy({
    getPendingMutations: async () => [...queue],
    getQueuedMutationsForDomain: async (_: string, domain: string) => queue.filter(m => m.domain === domain),
    dropRemovedNightLocally: dropped,
    markManualBedtimeSynced: confirmed,
    deleteMutations: async (ids: string[]) => { queue = queue.filter(m => !ids.includes(m.id)) },
  } as Record<string, unknown>, {
    get: (target, key) => (key === 'then' ? undefined : target[key as string] ?? (async () => [])),
  })
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => {
    const { mutations } = JSON.parse(init.body) as { mutations: Mutation[] }
    return {
      ok: true,
      json: async () => ({
        processed: mutations.length,
        errors: [],
        warnings: mutations.filter(m => m.domain === 'manual_bedtime')
          .map(m => ({ id: m.id, warning: 'skipped: the night was removed' })),
      }),
    }
  }))
})
afterEach(() => { vi.unstubAllGlobals() })

const bedtime = (at: string | null) => queue.push({ id: 'b1', domain: 'manual_bedtime', date: DAY, payload: { at } })
const night = (payload: Record<string, unknown>) => queue.push({ id: 'n1', domain: 'manual_sleep', date: DAY, payload })

describe('a bedtime the server skipped (#5258)', () => {
  it('drops the night from this phone and says so', async () => {
    bedtime('2026-11-30T13:00:00.000Z')
    await pushMutations('u')
    expect(dropped).toHaveBeenCalledWith(DAY)
    expect(queue).toEqual([])
    await vi.waitFor(() => expect(toast.info).toHaveBeenCalledTimes(1))
    expect(toast.info.mock.calls[0][0]).toBe('A bedtime you entered was for a night that had been removed, so it was not saved.')
  })

  it('says nothing for a cleared bedtime', async () => {
    bedtime(null)
    await pushMutations('u')
    await vi.waitFor(() => expect(invalidate).toHaveBeenCalled())
    expect(toast.info).not.toHaveBeenCalled()
  })

  it('says nothing when this phone removed the night itself', async () => {
    bedtime('2026-11-30T13:00:00.000Z')
    night({ id: 'x', deleted: true })
    await pushMutations('u')
    await vi.waitFor(() => expect(invalidate).toHaveBeenCalled())
    expect(toast.info).not.toHaveBeenCalled()
  })

  it('keeps a night this phone is entering again', async () => {
    bedtime('2026-11-30T13:00:00.000Z')
    night({ id: 'x', sleepStart: '2026-11-30T13:00:00.000Z' })
    await pushMutations('u')
    expect(dropped).not.toHaveBeenCalled()
  })
})
