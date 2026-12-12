// #4581, fix round 1, item 2 — the two direct web routes. `components/workout-screen.tsx` POSTs each set to
// /api/log-exercise and the finish to /api/complete-workout with nothing ordering them; a set the server
// refuses is queued on the phone, and the finish goes ahead. After item 1 a set can only be refused for a
// lost read when it is the FIRST of its workout, i.e. when nothing of the workout is stored yet. The finish
// then finds no workout (the same answer as for any workout the server does not hold): it stores nothing,
// the workout is not completed, no counter moves, and the phone queues the finish behind the set. Resent in
// order, everything equals a workout that never failed.
//
// Real Postgres, the real routes, made-up accounts, a control account that never failed.
import { describe, it, expect, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { holdClockAtMiddayOf } from '@/lib/__tests__/helpers/hold-clock'
import { todayInTz } from '@trainingai/shared/date-utils'
import { lostReadWorld, TZ } from '@/lib/__tests__/helpers/lost-read-4581'

const who = vi.hoisted(() => ({ id: '' }))
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: who.id, timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))
vi.mock('@/lib/workout/post-completion-hr', () => ({ syncAndAttributeSessionHr: async () => undefined }))

import { POST as LOG } from '@/app/api/log-exercise/route'
import { POST as COMPLETE } from '@/app/api/complete-workout/route'

const canRun = !!process.env.DATABASE_URL
holdClockAtMiddayOf(todayInTz(TZ), TZ)

const post = (body: object) => new NextRequest('http://localhost/x', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

describe.skipIf(!canRun)('a refused first set, then the finish sent at once (#4581)', () => {
  const W = lostReadWorld('0045813000', {
    base: { kind: 'ai_dynamic', state: { phase: 'baseline', baselineComplete: false } },
    ctrl: { kind: 'ai_dynamic', state: { phase: 'baseline', baselineComplete: false } },
  })

  it('the finish is refused with nothing stored, and the resend equals a workout that never failed', async () => {
    const p = W.payload('base'); const c = W.payload('ctrl')
    const finishBody = (ws: unknown) => ({ workoutSessionId: ws, completedAtMs: Date.now() })

    who.id = W.U.base
    const before = await W.dump('base')
    W.loseRead(1)
    const logged = await LOG(post(p))
    expect(logged.status).toBe(503) // the phone queues the set
    const finished = await COMPLETE(post(finishBody(p.workoutSessionId)))
    expect(finished.ok).toBe(false) // and queues the finish: it did not go through
    await W.settle()
    expect(await W.dump('base')).toEqual(before)
    expect(await W.completedAt(p.workoutSessionId as string)).toBeNull()

    // The outbox sends them again, in order.
    W.heal()
    expect((await LOG(post(p))).status).toBe(200)
    expect((await COMPLETE(post(finishBody(p.workoutSessionId)))).status).toBe(200)
    who.id = W.U.ctrl
    expect((await LOG(post(c))).status).toBe(200)
    expect((await COMPLETE(post(finishBody(c.workoutSessionId)))).status).toBe(200)
    await W.settle()

    expect(await W.shape('base')).toEqual(await W.shape('ctrl'))
    expect(await W.phaseTypes('base')).toEqual([{ phase_type: 'baseline' }])
  })

  it('a finish sent while the read is lost, for a workout that is stored, is refused with the retryable 503 and stores nothing', async () => {
    const p = W.payload('base')
    who.id = W.U.base
    expect((await LOG(post(p))).status).toBe(200)
    const before = await W.dump('base')
    W.loseRead(1)
    const finished = await COMPLETE(post({ workoutSessionId: p.workoutSessionId, completedAtMs: Date.now() }))
    expect(finished.status).toBe(503)
    await W.settle()
    expect(await W.dump('base')).toEqual(before)
    expect(await W.completedAt(p.workoutSessionId as string)).toBeNull()
  })
})
