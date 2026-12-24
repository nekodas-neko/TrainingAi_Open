// #4155: the phone's own upload payloads, posted to the real sync push route on a real Postgres (skips
// without DATABASE_URL). The payloads are the ones `mobile/tests/set-effort-4155.test.ts` builds from its
// journal and pins: sets answered and then edited, sets swapped away from a lift, and a lift done again.
// Reordering and removing sets are applied to those payloads here. Then: the per-set answers change
// nothing the plan reads. The model is never called (0 requests); made-up users and lifts only.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { NextRequest } from 'next/server'

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-000000004155'
const TZ = 'Australia/Brisbane'

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: USER, timezone: TZ } })) }))

type Effort = { vsPlan: number; source: 'tapped' | 'default' } | null
type Payload = {
  workoutSessionId: string; exerciseLogId: string; setLogIds: string[]; exercise: string
  weights: number[]; reps: number[]; sets: number; effort?: Effort; setEfforts?: Effort[]
  [key: string]: unknown
}
const fixture = JSON.parse(readFileSync('mobile/tests/fixtures/set-effort-payloads-4155.json', 'utf8')) as Record<string, Payload[]>

/** The same payloads under fresh ids, so runs and scenarios never share a row. */
function fresh(payloads: Payload[]): Payload[] {
  const ids = new Map<string, string>()
  const id = (old: string) => ids.get(old) ?? ids.set(old, randomUUID()).get(old)!
  return payloads.map(p => ({
    ...p, workoutSessionId: id(p.workoutSessionId), exerciseLogId: id(p.exerciseLogId), setLogIds: p.setLogIds.map(id),
  }))
}

/** A payload with its sets taken in `order`: every per-set list moves together. */
function arranged(p: Payload, order: number[]): Payload {
  const out: Payload = { ...p, sets: order.length }
  for (const [key, value] of Object.entries(p)) {
    if (key !== 'muscleGroups' && Array.isArray(value) && value.length === p.sets) out[key] = order.map(i => value[i])
  }
  return out
}

describe.skipIf(!canRun)('the phone\'s per-set answers through the upload (#4155)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    pool = getPool()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', $3) ON CONFLICT (id) DO NOTHING`,
      [USER, 'set-effort-phone-4155@example.com', TZ],
    )
  })

  afterAll(async () => {
    if (!canRun) return
    await pool.query(`DELETE FROM workout_sessions WHERE user_id = $1`, [USER])
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
  })

  async function push(payloads: Payload[]) {
    const { POST } = await import('@/app/api/sync/push/route')
    for (const payload of payloads) {
      const res = await POST(new NextRequest('http://localhost/api/sync/push', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mutations: [{ id: randomUUID(), domain: 'workout_log', date: '2026-11-20', payload }] }),
      }))
      expect(res.status).toBe(200)
      expect((await res.json()).errors).toEqual([])
    }
  }
  const stored = async (p: Payload) => (await pool.query(
    `SELECT id, weight_kg, effort_vs_plan, effort_source FROM set_logs WHERE exercise_log_id = $1 AND deleted_at IS NULL`,
    [p.exerciseLogId])).rows as { id: string; weight_kg: number; effort_vs_plan: number | null; effort_source: string | null }[]
  /** Each set's stored answer, in the order the payload lists the sets. */
  const answers = async (p: Payload) => {
    const rows = await stored(p)
    return p.setLogIds.map(id => {
      const row = rows.find(r => r.id === id)!
      return row.effort_vs_plan === null ? null : { vsPlan: row.effort_vs_plan, source: row.effort_source }
    })
  }
  const lift = async (p: Payload) => (await pool.query(
    `SELECT effort_vs_plan, effort_source FROM exercise_logs WHERE id = $1`, [p.exerciseLogId])).rows[0]

  it.each(Object.keys(fixture))('%s: every set keeps its own answer and the lift keeps the last one\'s', async name => {
    const payloads = fresh(fixture[name])
    await push(payloads)
    for (const p of payloads) {
      expect(await answers(p)).toEqual(p.setEfforts)
      expect(await lift(p)).toEqual({
        effort_vs_plan: p.effort?.vsPlan ?? null, effort_source: p.effort?.source ?? null,
      })
    }
  })

  it('sent again with its sets reordered, or with one removed, each answer stays with its set', async () => {
    const [p] = fresh(fixture.edited)
    await push([p])
    const byId = new Map(p.setLogIds.map((id, i) => [id, p.setEfforts![i]]))
    for (const order of [[2, 0, 1], [0, 2]]) {
      const next = arranged(p, order)
      expect(next.setEfforts).toHaveLength(order.length)
      await push([next])
      expect(await answers(next)).toEqual(next.setLogIds.map(id => byId.get(id)))
    }
  })

  it('a set added to a log already stored carries its own answer, the others keep theirs', async () => {
    const [p] = fresh(fixture.edited)
    await push([arranged(p, [0, 1])])
    await push([p])
    expect(await answers(p)).toEqual(p.setEfforts)
  })

  it('what the plan reads is the same with the per-set answers and without them', async () => {
    const read = async (strip: boolean, name: string) => {
      const payloads = fresh(fixture[name]).map(p => (strip ? { ...p, setEfforts: undefined } : p))
      await push(payloads)
      const lifts = [...new Set(payloads.map(p => p.exercise))]
      const efforts = await repo.getLatestExerciseEfforts!(USER, [payloads[0].workoutSessionId], lifts)
      return { efforts: [...efforts].sort(), lifts: await Promise.all(payloads.map(lift)) }
    }
    for (const name of Object.keys(fixture)) {
      expect(await read(false, name)).toEqual(await read(true, name))
    }
  })
})
