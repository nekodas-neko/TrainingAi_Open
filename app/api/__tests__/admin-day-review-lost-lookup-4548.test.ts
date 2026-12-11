// #4548 — a display audit of a FINISHED day answers when the switch-day lookup behind its Activity load is
// lost, as it did before this PR (the admin day review of yesterday or the day before). It names `switch day`
// and carries the healthy figures. A storing audit of the same day still fails, so a night is never filled
// on nights credited to the wrong device. Real Postgres (skips without DATABASE_URL), made-up account, clock
// held at one local midday, no model call.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { shiftDateStr } from '@trainingai/shared/date-utils'

const PINNED_DAY = '2026-11-18'
// A lookup is named by who asked for it (the heart-rate profile resolver, or an audit/load read) and its position
// among that kind's lookups: which of the two kinds comes back first can differ run to run, the order within one kind cannot.
const fail = vi.hoisted(() => ({ kind: '' as '' | 'profile' | 'read', nth: 0, calls: { profile: 0, read: 0 }, hits: 0 }))
// The lookup is also made by the repository itself (`listSleepSessions` asks `this`), so it is replaced on the
// instance, where a Proxy around the repository would only see the audit's own calls.
vi.mock('@/lib/data', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/data')>()
  const patched = new WeakSet<object>()
  return {
    ...actual,
    getRepository: async () => {
      const repo = await actual.getRepository()
      if (!patched.has(repo)) {
        patched.add(repo)
        const original = (repo as unknown as Record<string, (...a: unknown[]) => unknown>).getOuraCloudSwitchDay
        Object.defineProperty(repo, 'getOuraCloudSwitchDay', {
          configurable: true, writable: true,
          value: (...args: unknown[]) => {
            const kind = /resolveHrProfile/.test(new Error().stack ?? '') ? 'profile' : 'read'
            fail.calls[kind]++
            if (fail.kind === kind && fail.calls[kind] === fail.nth) { fail.hits++; return Promise.reject(new Error('connection terminated unexpectedly')) }
            return original.apply(repo, args)
          },
        })
      }
      return repo
    },
  }
})

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const U = '00000000-0000-4000-8000-000000454820'

describe.skipIf(!canRun)('a display audit of a finished day with the switch-day lookup lost (#4548)', () => {
  let pool: import('pg').Pool
  const today = PINNED_DAY
  const day = shiftDateStr(today, -1)
  const MIDDAY = new Date(`${today}T12:00:00+10:00`)

  const audit = async (onDegraded?: (n: string) => void) => {
    const { getRepository } = await import('@/lib/data')
    const { buildDayAudit } = await import('@trainingai/shared/health/score-audit/build-day-audit')
    return buildDayAudit({ repo: await getRepository(), userId: U, date: day, tz: TZ, onDegraded })
  }
  const figures = (a: Awaited<ReturnType<typeof audit>>) => a.pillars.map(p => ({ pillar: p.pillar, score: p.score }))

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: MIDDAY })
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [U, `day-review-lookup-${U}@example.com`, TZ])
    const { seedShadowHistory } = await import('../../../lib/health/__tests__/shadow-readiness-seed')
    await seedShadowHistory(pool, U, { end: today, days: 45, tz: TZ })
  }, 120_000)
  afterAll(async () => { vi.useRealTimers(); if (canRun) await pool.query(`DELETE FROM users WHERE id = $1`, [U]) })
  beforeEach(() => { fail.kind = ''; fail.nth = 0; fail.calls = { profile: 0, read: 0 }; fail.hits = 0 })

  it('every lookup lost once: a display audit answers the healthy figures, marked `switch day`; a storing audit fails', async () => {
    const healthy = figures(await audit(() => {}))
    expect(healthy.length).toBeGreaterThan(0)
    // How many lookups one audit makes of each kind (the sweep below fails each in turn).
    fail.calls = { profile: 0, read: 0 }
    await audit(() => {})
    const made = { ...fail.calls }
    expect(made.read).toBeGreaterThanOrEqual(4)
    expect(made.profile).toBeGreaterThanOrEqual(1)

    for (const kind of ['read', 'profile'] as const) {
      for (let nth = 1; nth <= made[kind]; nth++) {
        const at = `${kind} lookup #${nth}`
        fail.kind = kind; fail.nth = nth; fail.calls = { profile: 0, read: 0 }; fail.hits = 0
        const lost = new Set<string>()
        const a = await audit(n => lost.add(n))
        expect(fail.hits, `${at} was failed`).toBe(1)
        expect(figures(a), `figures with ${at} lost`).toEqual(healthy)
        // The heart-rate profile resolver's own lookup (for its version key) has never been named by the audit,
        // on `main` or here; every other lookup an audit makes is.
        if (kind === 'read') {
          expect(a.degraded, `mark with ${at} lost`).toEqual(['switch day'])
          expect([...lost]).toEqual(['switch day'])
          fail.kind = kind; fail.nth = nth; fail.calls = { profile: 0, read: 0 }; fail.hits = 0
          await expect(audit(), `a storing audit with ${at} lost`).rejects.toThrow()
          expect(fail.hits).toBe(1)
        }
      }
    }
  }, 120_000)
})
