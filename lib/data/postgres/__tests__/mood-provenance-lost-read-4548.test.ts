// #4548 (left by #4551) — `saveMoodLog` stores which sore ticks were suggestions, derived from the last
// seven days' workouts. A failed read was caught and answered `[]`, and `[]` was stored: "checked, none
// were suggestions", which is a claim the read never made. A pass that lost the read now stores none, and
// a re-save leaves the provenance already stored as it was. Real Postgres only (DATABASE_URL); made-up data.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-0000045484a1'
const TZ = 'Australia/Brisbane'
const DAY = '2026-09-17'

describe.skipIf(!canRun)('mood log provenance is not written from a lost read (#4548)', () => {
  let pool: import('pg').Pool
  let repo: Awaited<ReturnType<typeof import('@/lib/data').getRepositoryAsync>>

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    pool = client.getPool()
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,'mood-4548@example.com','x',$2)`, [USER, TZ])
    repo = await (await import('@/lib/data')).getRepositoryAsync()
  })
  afterAll(async () => { await pool?.query(`DELETE FROM users WHERE id = $1`, [USER]) })
  beforeEach(async () => {
    vi.restoreAllMocks()
    await pool.query(`DELETE FROM mood_logs WHERE user_id = $1`, [USER])
  })

  const stored = async () => (await pool.query(`SELECT sore_muscles, suggested_sore_muscles FROM mood_logs WHERE user_id = $1 AND log_date = $2`, [USER, DAY])).rows[0]
  const save = (sore: string[], suggested?: string[]) => repo.saveMoodLog(USER, {
    logDate: DAY, energyLevel: 'ok', sleepQuality: 'ok', bodyState: [], soreMuscles: sore, ...(suggested ? { suggestedSoreMuscles: suggested } : {}),
  }, TZ)
  const lose = () => vi.spyOn(repo, 'getWorkoutSessionsFrom').mockRejectedValueOnce(new Error('connection terminated unexpectedly'))

  it('healthy: a person with no workouts stores [] as before, and the next save is identical', async () => {
    await save(['quadriceps'])
    expect((await stored()).suggested_sore_muscles).toEqual([])
  })

  it('read lost on a first save: no provenance is stored (unknown), not []; the next clean save stores what a never-failed one does', async () => {
    lose()
    const saved = await save(['quadriceps'])
    expect(saved.suggestedSoreMuscles).toBeNull()
    const row = await stored()
    expect(row.sore_muscles).toEqual(['quadriceps'])
    expect(row.suggested_sore_muscles).toBeNull()
    await save(['quadriceps'])
    expect((await stored()).suggested_sore_muscles).toEqual([])
  })

  it('read lost on a re-save: the ticks update, the provenance already stored stays', async () => {
    await save(['quadriceps', 'chest'], ['quadriceps'])
    lose()
    await save(['quadriceps', 'chest', 'back'])
    const row = await stored()
    expect(row.sore_muscles).toEqual(['quadriceps', 'chest', 'back'])
    expect(row.suggested_sore_muscles).toEqual(['quadriceps'])
  })

  it('a caller-supplied list never reads, so a lost read cannot touch it', async () => {
    const spy = vi.spyOn(repo, 'getWorkoutSessionsFrom').mockRejectedValue(new Error('should not be called'))
    await save(['quadriceps'], ['quadriceps'])
    expect(spy).not.toHaveBeenCalled()
    expect((await stored()).suggested_sore_muscles).toEqual(['quadriceps'])
  })

  it('no sore muscles at all never reads and stores []', async () => {
    const spy = vi.spyOn(repo, 'getWorkoutSessionsFrom').mockRejectedValue(new Error('should not be called'))
    await save([])
    expect(spy).not.toHaveBeenCalled()
    expect((await stored()).suggested_sore_muscles).toEqual([])
  })
})
