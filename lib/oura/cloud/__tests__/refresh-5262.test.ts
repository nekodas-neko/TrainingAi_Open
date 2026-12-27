/**
 * #5262. The phone asks for last night: one read a quarter hour per person, and never two reads for
 * one person at once, whichever of the daily read, the connect backfill or the ask started first.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const tokens = vi.hoisted(() => ({ connected: vi.fn() }))
vi.mock('../tokens', async original => ({
  ...(await original<typeof import('../tokens')>()),
  getOuraConnection: async () => ({ connected: tokens.connected() }),
}))
vi.mock('../config', async original => ({
  ...(await original<typeof import('../config')>()),
  ouraOAuthConfig: () => ({ clientId: 'made-up', clientSecret: 'made-up', redirectUri: 'https://example.test/cb' }),
}))
vi.mock('@/lib/data/postgres/client', () => ({ getPool: () => ({ query: async () => ({ rows: [{ count: 1, window_start_ms: Date.now() }] }) }), ensureSchema: async () => {} }))
vi.mock('@/lib/workout/post-completion-hr', () => ({ workoutHrReattributor: () => undefined }))
vi.mock('@/lib/health/today-readiness-scorer', () => ({ rescoreWithTodayReadiness: () => undefined }))

import { _resetRateLimitL1 } from '@/lib/rate-limit'
import type { WorkoutRepository } from '@/lib/data/repository'
import { backfillOuraCloud, isOuraReadRunning, OURA_READ_MAX_WAIT_MS } from '../backfill'
import { requestOuraRefresh } from '../refresh'

const repo = { getUserById: async () => ({ timezone: 'Australia/Brisbane' }) } as unknown as WorkoutRepository
const now = () => new Date('2026-10-14T02:00:00Z')
const read = vi.fn(async () => ({ ok: false as const, error: 'not_connected' as const }))
const ask = (userId: string) => requestOuraRefresh(repo, userId, { backfill: read, now })

beforeEach(() => {
  _resetRateLimitL1()
  read.mockClear()
  tokens.connected.mockReturnValue(true)
})

describe('requestOuraRefresh', () => {
  it('reads the last three local days, then says too soon for the next quarter hour', async () => {
    expect(await ask('u1')).toBe('started')
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1))
    expect(read.mock.calls[0]).toMatchObject([{}, 'u1', { from: '2026-10-12', to: '2026-10-14', stampData: false, tombstoneAbsent: true }])
    expect(await ask('u1')).toBe('too_soon')
    expect(await ask('u2')).toBe('started')
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2))
  })

  it('reads nothing for someone who is not connected, and keeps their quarter hour', async () => {
    tokens.connected.mockReturnValue(false)
    expect(await ask('u3')).toBe('not_connected')
    expect(read).not.toHaveBeenCalled()
    tokens.connected.mockReturnValue(true)
    expect(await ask('u3')).toBe('started')
  })

  it('starts nothing while another read for them is running', async () => {
    const gate = heldReads()
    const other = backfillOuraCloud(gate.deps, 'u4', RANGE)
    expect(await ask('u4')).toBe('running')
    gate.release()
    await other
    expect(await ask('u4')).toBe('started')
  })
})

const RANGE = { from: '2026-10-12', to: '2026-10-14', dryRun: false, heartRate: true, tz: 'Australia/Brisbane' }

/** A repo whose token read waits, so a read can be held open. No token, so no Oura call is made. */
function heldReads() {
  const waiting: (() => void)[] = []
  let started = 0
  const deps = {
    repo: { getOuraCloudTokens: () => { started++; return new Promise<null>(r => waiting.push(() => r(null))) } },
    config: {},
  } as unknown as Parameters<typeof backfillOuraCloud>[0]
  return { deps, started: () => started, release: () => waiting.shift()?.() }
}

describe('backfillOuraCloud runs one read per user at a time', () => {
  it('holds the second until the first ends, and lets another user through', async () => {
    const gate = heldReads()
    const first = backfillOuraCloud(gate.deps, 'u5', RANGE)
    const second = backfillOuraCloud(gate.deps, 'u5', RANGE)
    const other = backfillOuraCloud(gate.deps, 'u6', RANGE)
    await vi.waitFor(() => expect(gate.started()).toBe(2))
    gate.release()
    await first
    await vi.waitFor(() => expect(gate.started()).toBe(3))
    gate.release()
    gate.release()
    await Promise.all([second, other])
    expect(isOuraReadRunning('u5')).toBe(false)
  })

  it('a read that throws does not block the next', async () => {
    const deps = { repo: { getOuraCloudTokens: async () => { throw new Error('made-up') } }, config: {} } as unknown as Parameters<typeof backfillOuraCloud>[0]
    await expect(backfillOuraCloud(deps, 'u7', RANGE)).rejects.toThrow('made-up')
    await expect(backfillOuraCloud(deps, 'u7', RANGE)).rejects.toThrow('made-up')
    expect(isOuraReadRunning('u7')).toBe(false)
  })
})

describe('a read that never ends (#5262 review)', () => {
  afterEach(() => vi.useRealTimers())

  it('stops holding up the next one after the set wait', async () => {
    vi.useFakeTimers()
    const gate = heldReads()
    void backfillOuraCloud(gate.deps, 'u8', RANGE)
    void backfillOuraCloud(gate.deps, 'u8', RANGE)
    await vi.advanceTimersByTimeAsync(OURA_READ_MAX_WAIT_MS - 1)
    expect(gate.started()).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(gate.started()).toBe(2)
  })

  it('no longer counts as running, so the phone can ask again', async () => {
    vi.useFakeTimers()
    void backfillOuraCloud(heldReads().deps, 'u9', RANGE)
    expect(await ask('u9')).toBe('running')
    await vi.advanceTimersByTimeAsync(OURA_READ_MAX_WAIT_MS)
    expect(await ask('u9')).toBe('started')
  })
})

describe('a stored time zone that is not one', () => {
  it('leaves no unhandled error behind', async () => {
    const bad = { getUserById: async () => ({ timezone: 'Not/AZone' }) } as unknown as WorkoutRepository
    expect(await requestOuraRefresh(bad, 'u10', { backfill: read, now })).toBe('started')
    await new Promise(r => setTimeout(r, 20))
    expect(read).not.toHaveBeenCalled()
  })
})
