// #4145: the program routes on a tombstone, against a real Postgres (skips without DATABASE_URL).
// A deleted program cannot be edited, activated or restored by someone else, and every refusal is a
// 404/409 with a reason, never a 500. Made-up users and program names; no model call.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'

import { testId } from '@/lib/__tests__/test-ids'
const canRun = !!process.env.DATABASE_URL
const ME = testId('00000000-0000-4000-8000-000000004147')
const THEM = testId('00000000-0000-4000-8000-000000004148')
let caller = ME

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: caller } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/observability', () => ({ reportServerError: () => undefined }))

const json = (url: string, method: string, body: unknown) =>
  new Request(`http://localhost${url}`, {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }) as never

describe.skipIf(!canRun)('program routes with a tombstone (#4145)', () => {
  let pool: import('pg').Pool
  let route: typeof import('@/app/api/workout-templates/route')
  let restore: typeof import('@/app/api/workout-templates/restore/route')
  let programId = ''

  const program = (name: string, id = '') => ({
    program: {
      id, name, isActive: true, phaseMode: 'manual',
      sessions: [{ name: 'Day A', position: 0, exercises: [{ exerciseName: 'Tomb Route Press', muscleGroups: ['chest'], position: 0, exerciseRole: 'primary' }] }],
    },
  })

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    route = await import('@/app/api/workout-templates/route')
    restore = await import('@/app/api/workout-templates/restore/route')
    pool = getPool()
    for (const id of [ME, THEM]) {
      await pool.query(
        `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane') ON CONFLICT (id) DO NOTHING`,
        [id, `tombstone-routes-4145-${id}@example.com`],
      )
    }
    const res = await route.POST(json('/api/workout-templates', 'POST', program('Route Block')))
    expect(res.status).toBe(200)
    programId = (await res.json()).program.id
  })

  afterAll(async () => {
    if (!canRun) return
    await pool.query(`DELETE FROM users WHERE id = ANY($1)`, [[ME, THEM]])
  })

  it('delete tombstones, answers ok, and a repeat is still ok', async () => {
    caller = ME
    expect((await route.DELETE(json('/api/workout-templates', 'DELETE', { id: programId }))).status).toBe(200)
    expect((await route.DELETE(json('/api/workout-templates', 'DELETE', { id: programId }))).status).toBe(200)
    expect((await pool.query(`SELECT deleted_at FROM programs WHERE id = $1`, [programId])).rows[0].deleted_at).not.toBeNull()
    const list = await (await route.GET()).json()
    expect(list.programs.map((p: { id: string }) => p.id)).not.toContain(programId)
  })

  it("someone else's id: delete answers 200 with the same body as a real delete, restore is 404, and the row is not touched", async () => {
    caller = THEM
    const foreign = await route.DELETE(json('/api/workout-templates', 'DELETE', { id: programId }))
    const missing = await route.DELETE(json('/api/workout-templates', 'DELETE', { id: '00000000-0000-4000-8000-00000000dead' }))
    expect(foreign.status).toBe(200)
    expect(missing.status).toBe(200)
    expect(await foreign.json()).toEqual(await missing.json())
    expect((await restore.POST(json('/api/workout-templates/restore', 'POST', { id: programId }))).status).toBe(404)
    expect((await pool.query(`SELECT deleted_at FROM programs WHERE id = $1`, [programId])).rows[0].deleted_at).not.toBeNull()
  })

  it('a deleted program cannot be renamed, edited or activated: 404, not 500', async () => {
    caller = ME
    for (const edit of [{ name: 'Renamed' }, { isActive: true }]) {
      const res = await route.POST(json('/api/workout-templates', 'POST', { program: { ...program('Route Block', programId).program, ...edit } }))
      expect(res.status).toBe(404)
    }
    expect((await pool.query(`SELECT name FROM programs WHERE id = $1`, [programId])).rows[0].name).toBe('Route Block')
  })

  it('a phase-recalibration request for a deleted program writes nothing and does not fail', async () => {
    caller = ME
    const res = await route.POST(json('/api/workout-templates', 'POST', { recalibrateCycleAnchor: true, programId }))
    expect(res.status).toBe(200)
    expect((await pool.query(`SELECT cycle_anchor_at FROM programs WHERE id = $1`, [programId])).rows[0].cycle_anchor_at).toBeNull()
  })

  it('restore: a bad body is 400, unknown id 404, the owner gets the program back, a second restore is 404', async () => {
    caller = ME
    expect((await restore.POST(json('/api/workout-templates/restore', 'POST', { id: 'nope' }))).status).toBe(400)
    expect((await restore.POST(json('/api/workout-templates/restore', 'POST', { id: programId, extra: 1 }))).status).toBe(400)
    expect((await restore.POST(json('/api/workout-templates/restore', 'POST', { id: '00000000-0000-4000-8000-00000000dead' }))).status).toBe(404)
    const ok = await restore.POST(json('/api/workout-templates/restore', 'POST', { id: programId }))
    expect(ok.status).toBe(200)
    expect((await ok.json()).program.name).toBe('Route Block')
    expect((await restore.POST(json('/api/workout-templates/restore', 'POST', { id: programId }))).status).toBe(404)
    const list = await (await route.GET()).json()
    expect(list.programs.map((p: { id: string }) => p.id)).toContain(programId)
  })
})
