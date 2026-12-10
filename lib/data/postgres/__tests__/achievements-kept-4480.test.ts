// #4480 step 2. The finished achievements result is kept per user until a write to anything it reads.
//
// Pinned here, on a real Postgres:
//   · a second read with nothing written in between runs no query;
//   · for each writer below (the repository methods every route and sync handler calls) the read after
//     the write already reflects it: the kept result is gone and a new read equals an uncached one;
//   · a write inside a transaction empties the kept result at COMMIT, so a read that ran before the
//     commit cannot keep its old answer;
//   · a read that started before a write and finishes after it does not put its old result back;
//   · a result kept at 23:59 local is not served at 00:01, nor after five minutes;
//   · every table the read touches is on the watch list (a table added to the read without a watch
//     fails here);
//   · the workout-finish flow: the read after the upload returns the new XP.
//
// Skips without DATABASE_URL. All fixtures are made up.
import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest'
import { getTableName, is } from 'drizzle-orm'
import { PgTable } from 'drizzle-orm/pg-core'
import { todayInTz, shiftDateStr } from '@trainingai/shared/date-utils'
import { setUserReadMemosEnabled } from '../user-read-memo'
import { ACHIEVEMENT_SOURCE_TABLES, ACHIEVEMENT_DERIVED_TABLES, achievementsMemo } from '../achievements-memo'

const canRun = !!process.env.DATABASE_URL
const U = '00000000-0000-4000-8000-000000448101'
const OTHER = '00000000-0000-4000-8000-000000448102'
const TZ = 'Australia/Brisbane'

describe.skipIf(!canRun)('achievements kept until a write (#4480 step 2)', () => {
  let pool: import('pg').Pool
  let ach: typeof import('@/lib/achievements')
  let repo: Awaited<ReturnType<typeof import('@/lib/data').getRepository>>
  let mealType: string
  let foodItem: string
  const today = todayInTz(TZ)

  const queries = () => vi.spyOn(pool, 'query')
  /** Fill the memo, run the write, and check the next read is the truth. */
  async function afterWrite(write: () => Promise<unknown>): Promise<{ before: Awaited<ReturnType<typeof ach.computeAchievements>>; after: Awaited<ReturnType<typeof ach.computeAchievements>> }> {
    const before = await ach.computeAchievements(U, TZ)
    expect(achievementsMemo.size()).toBe(1)
    await write()
    expect(achievementsMemo.size()).toBe(0)
    const after = await ach.computeAchievements(U, TZ)
    expect(after).toEqual(await ach.computeAchievementsUncached(U, TZ))
    return { before, after }
  }

  beforeAll(async () => {
    pool = (await import('@/lib/data/postgres/client')).getPool()
    ach = await import('@/lib/achievements')
    repo = await (await import('@/lib/data')).getRepository()
    setUserReadMemosEnabled(true)
    await pool.query(`DELETE FROM users WHERE id = ANY($1)`, [[U, OTHER]])
    for (const [id, email] of [[U, 'ach-4480-kept@example.com'], [OTHER, 'ach-4480-other@example.com']]) {
      await pool.query(
        `INSERT INTO users (id, email, password_hash, timezone, height_cm, date_of_birth, sex, fitness_goal, target_weight_kg)
         VALUES ($1,$2,'x',$3,180,'1990-01-01','male','lose',75)`, [id, email, TZ])
    }
    mealType = (await pool.query(`INSERT INTO meal_types (user_id, name) VALUES ($1,'Lunch') RETURNING id`, [U])).rows[0].id
    foodItem = (await pool.query(`INSERT INTO food_items (user_id, name, calories, source) VALUES ($1,'Test food',2000,'manual') RETURNING id`, [U])).rows[0].id
    await pool.query(`INSERT INTO body_metrics (user_id, date, weight_kg) VALUES ($1,$2,80)`, [U, shiftDateStr(today, -2)])
  }, 60_000)

  afterAll(async () => {
    vi.useRealTimers()
    await pool?.query(`DELETE FROM users WHERE id = ANY($1)`, [[U, OTHER]])
    setUserReadMemosEnabled(null)
  })
  beforeEach(() => { achievementsMemo.clear() })
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

  it('runs no query for a second read with nothing written in between', async () => {
    const first = await ach.computeAchievements(U, TZ)
    const spy = queries()
    const second = await ach.computeAchievements(U, TZ)
    expect(spy).not.toHaveBeenCalled()
    expect(second).toEqual(first)
    const edited = await ach.computeAchievements(U, TZ)
    edited.achievements[0].name = 'changed by a caller'
    expect((await ach.computeAchievements(U, TZ)).achievements[0].name).not.toBe('changed by a caller')
  })

  it('answers each timezone and each user from their own entry', async () => {
    await ach.computeAchievements(U, TZ)
    const spy = queries()
    await ach.computeAchievements(U, 'America/Los_Angeles')
    expect(spy).toHaveBeenCalled()
    spy.mockClear()
    await ach.computeAchievements(OTHER, TZ)
    expect(spy).toHaveBeenCalled()
  })

  describe('each writer, through the repository method every route and sync handler calls', () => {
    it('food: create and delete a food log', async () => {
      let id = ''
      const { before, after } = await afterWrite(async () => {
        const log = await repo.createFoodLog(U, { date: today, mealTypeId: mealType, foodItemId: foodItem, quantityMultiplier: 1 })
        id = log.id
      })
      expect(after.achievements.find(a => a.id === 'food_first')!.unlocked).toBe(true)
      expect(before.achievements.find(a => a.id === 'food_first')!.unlocked).toBe(false)
      const { after: gone } = await afterWrite(() => repo.deleteFoodLog(id, U))
      expect(gone.achievements.find(a => a.id === 'food_first')!.unlocked).toBe(false)
    })

    it('body metrics: a weigh-in and a day of steps', async () => {
      const { after } = await afterWrite(() => repo.upsertBodyMetrics(U, [{ date: today, weightKg: 79, steps: 12_000 } as never], 'manual'))
      expect(after.achievements.find(a => a.id === 'steps_10k')!.unlocked).toBe(true)
    })

    it('sleep: a night saved', async () => {
      const wake = new Date(`${today}T20:00:00Z`)
      const { after } = await afterWrite(() => repo.saveSleepSession(U, {
        date: today, sleepStart: new Date(wake.getTime() - 8 * 3_600_000), sleepEnd: wake, durationHours: 8,
      } as never, 'manual'))
      expect(after.achievements.find(a => a.id === 'sleep_first')!.unlocked).toBe(true)
    })

    it('activity: a logged run and its removal', async () => {
      let id = ''
      const { after } = await afterWrite(async () => {
        id = (await repo.saveActivityLog(U, { date: today, activityType: 'run', title: 'Run', durationMin: 30, distanceKm: 5 } as never)).id
      })
      expect(after.lifetimeStats.totalDistanceKm).toBe(5)
      const { after: gone } = await afterWrite(() => repo.deleteActivityLog(U, id))
      expect(gone.lifetimeStats.totalDistanceKm).toBe(0)
    })

    it('profile, goals, nutrition target and measured RMR', async () => {
      await afterWrite(() => repo.updateUserGoals(U, { targetWeightKg: 70 }))
      await afterWrite(() => repo.upsertNutritionTargets(U, { calories: 2100 } as never))
      await afterWrite(() => repo.saveMeasuredRmr(U, { measuredOn: today, rmrKcal: 1800 }))
    })

    it('the workout-finish flow: the read after the upload returns the new XP', async () => {
      // The phone reads, uploads the session and reads again (`mobile/.../rewards/data/xp.ts`). The
      // server side of that: a session created, logged and completed, one read before and one after.
      const started = new Date(Date.now() - 3_600_000)
      const before = await ach.computeAchievements(U, TZ)
      const ws = await repo.createWorkoutSession(U, undefined, 'Push day', started)
      await repo.logExerciseAndSets(U, {
        workoutSessionId: ws.id, exerciseName: 'Test Press', muscleGroups: [], loggedAt: started, volume: 1200,
      } as never, [1, 2, 3].map(n => ({ setNumber: n, weightKg: 40, reps: 10, useForOneRm: true, useFor1rm: true })) as never)
      // Mid-upload (not yet complete) the result still reflects the stored rows.
      expect(await ach.computeAchievements(U, TZ)).toEqual(await ach.computeAchievementsUncached(U, TZ))
      await repo.completeWorkoutSession(ws.id, U, new Date())
      const spy = queries()
      const after = await ach.computeAchievements(U, TZ)
      expect(spy).toHaveBeenCalled() // a true read, not the one kept from before the upload
      const unlockedNow = after.achievements.filter(a => a.unlocked && !before.achievements.find(b => b.id === a.id)!.unlocked).map(a => a.id)
      expect(unlockedNow).toContain('first_session')
      expect(after.xp).toBeGreaterThan(before.xp)
      expect(after).toEqual(await ach.computeAchievementsUncached(U, TZ))
      await afterWrite(() => repo.deleteWorkoutSession?.(U, ws.id) ?? pool.query(`UPDATE workout_sessions SET deleted_at = now() WHERE id = $1`, [ws.id]))
    })
  })

  describe('every watched table, by the three ways a statement reaches the database', () => {
    it.each(ACHIEVEMENT_SOURCE_TABLES)('%s', async table => {
      const fill = async () => { await ach.computeAchievements(U, TZ); expect(achievementsMemo.size()).toBe(1) }
      await fill()
      await pool.query(`DELETE FROM ${table} WHERE false`) // pool.query: autocommit
      expect(achievementsMemo.size()).toBe(0)

      await fill()
      const { getDb } = await import('@/lib/data/postgres/client')
      const { sql } = await import('drizzle-orm')
      await getDb().transaction(async tx => { await tx.execute(sql.raw(`DELETE FROM ${table} WHERE false`)) }) // drizzle transaction
      expect(achievementsMemo.size()).toBe(0)

      await fill()
      const c = await pool.connect() // a held client, BEGIN ... COMMIT
      try {
        await c.query('BEGIN')
        await c.query(`DELETE FROM ${table} WHERE false`)
        await ach.computeAchievements(U, TZ) // a read before the commit keeps its (pre-commit) answer ...
        await c.query('COMMIT')
      } finally { c.release() }
      expect(achievementsMemo.size()).toBe(0) // ... and COMMIT puts it out
    })
  })

  it('a read that started before a write and ends after it does not put its old result back', async () => {
    let release!: (v: Awaited<ReturnType<typeof ach.computeAchievements>>) => void
    const stale = { level: 0 } as never
    const slow = achievementsMemo.get(U, 'k', () => new Promise(r => { release = r as never }))
    await pool.query(`UPDATE body_metrics SET steps = steps WHERE user_id = $1`, [U])
    release(stale)
    expect(await slow).toBe(stale) // the reader that began earlier gets what it read
    const fresh = { level: 1 } as never
    expect(await achievementsMemo.get(U, 'k', async () => fresh)).toBe(fresh) // everyone after it reads again
  })

  it('does not serve a result across local midnight, or after five minutes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-10T13:59:00Z')) // 23:59 Brisbane
    await ach.computeAchievements(U, TZ)
    const spy = queries()
    vi.setSystemTime(new Date('2026-12-10T13:59:30Z'))
    await ach.computeAchievements(U, TZ)
    expect(spy).not.toHaveBeenCalled() // same minute, same local day: kept
    vi.setSystemTime(new Date('2026-12-10T14:01:00Z')) // 00:01 Brisbane, 12/11
    await ach.computeAchievements(U, TZ)
    expect(spy).toHaveBeenCalled()
    spy.mockClear()
    await ach.computeAchievements(U, TZ)
    expect(spy).not.toHaveBeenCalled()
    vi.setSystemTime(new Date('2026-12-10T14:01:00Z').getTime() + 5 * 60_000 + 1000)
    await ach.computeAchievements(U, TZ)
    expect(spy).toHaveBeenCalled() // the backstop
  })

  it('on a seeded year the kept result equals an uncached one, byte for byte, across writes of every kind', async () => {
    const first = shiftDateStr(today, -364)
    const mt = (await pool.query(`INSERT INTO meal_types (user_id, name) VALUES ($1,'Lunch') RETURNING id`, [OTHER])).rows[0].id
    const fi = (await pool.query(`INSERT INTO food_items (user_id, name, calories, source) VALUES ($1,'Test food',2300,'manual') RETURNING id`, [OTHER])).rows[0].id
    await pool.query(
      `INSERT INTO food_logs (user_id, date, meal_type_id, food_item_id, logged_at)
       SELECT $1, to_char(d,'YYYY-MM-DD'), $2, $3, d + interval '2 hours' FROM generate_series($4::date, $5::date, '1 day') d`,
      [OTHER, mt, fi, first, today])
    await pool.query(
      `INSERT INTO body_metrics (user_id, date, weight_kg, body_fat_pct, steps)
       SELECT $1, d::date, 82 - (extract(epoch from d - $2::date)/86400)*0.01, 20, 6000 + (extract(doy from d)::int % 7) * 500
       FROM generate_series($2::date, $3::date, '1 day') d`, [OTHER, first, today])
    await pool.query(
      `INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at, session_rpe)
       SELECT $1, 'Session ' || n, $2::timestamptz + (n * interval '41 hours'), $2::timestamptz + (n * interval '41 hours') + interval '55 minutes', 5 + n % 5
       FROM generate_series(0, 205) n WHERE $2::timestamptz + (n * interval '41 hours') < now()`, [OTHER, `${first}T00:30:00Z`])
    await pool.query(
      `INSERT INTO exercise_logs (workout_session_id, exercise_name, logged_at, volume)
       SELECT id, 'Bench Press ' || e, started_at, 1000 FROM workout_sessions ws, generate_series(1,3) e WHERE ws.user_id = $1`, [OTHER])
    await pool.query(
      `INSERT INTO set_logs (exercise_log_id, set_number, weight_kg, reps)
       SELECT id, s, 60, 8 FROM exercise_logs, generate_series(1,4) s
       WHERE workout_session_id IN (SELECT id FROM workout_sessions WHERE user_id = $1)`, [OTHER])
    const same = async () => {
      const kept = JSON.stringify(await ach.computeAchievements(OTHER, TZ))
      const again = JSON.stringify(await ach.computeAchievements(OTHER, TZ))
      expect(again).toBe(kept)
      expect(kept).toBe(JSON.stringify(await ach.computeAchievementsUncached(OTHER, TZ)))
      return kept
    }
    const start = await same()
    expect(JSON.parse(start).lifetimeStats.sessions).toBeGreaterThan(100)
    await repo.upsertBodyMetrics(OTHER, [{ date: today, weightKg: 70, steps: 31_000 } as never], 'manual')
    const afterBody = await same(); expect(afterBody).not.toBe(start)
    await repo.updateUserGoals(OTHER, { targetWeightKg: 65 }); await same()
    await repo.saveActivityLog(OTHER, { date: today, activityType: 'run', title: 'Run', durationMin: 30, distanceKm: 8 } as never)
    const afterRun = await same(); expect(afterRun).not.toBe(afterBody)
    await pool.query(`UPDATE workout_sessions SET deleted_at = now() WHERE id = (SELECT id FROM workout_sessions WHERE user_id = $1 ORDER BY started_at LIMIT 1)`, [OTHER])
    expect(await same()).not.toBe(afterRun)
  }, 120_000)

  it('every table the read touches is watched', async () => {
    const schema = await import('@/lib/data/postgres/schema')
    const known = new Set(Object.values(schema).filter(v => is(v, PgTable)).map(t => getTableName(t as PgTable)))
    const spy = queries()
    setUserReadMemosEnabled(true)
    await ach.computeAchievementsUncached(U, TZ)
    const text = spy.mock.calls.map(c => String(typeof c[0] === 'string' ? c[0] : (c[0] as { text: string }).text)).join('\n')
    const read = new Set<string>()
    for (const m of text.matchAll(/\b(?:from|join)\s+"?(?:public"?\.)?"?(\w+)"?/gi)) if (known.has(m[1])) read.add(m[1])
    const covered = new Set([...ACHIEVEMENT_SOURCE_TABLES, ...ACHIEVEMENT_DERIVED_TABLES])
    expect([...read].filter(t => !covered.has(t))).toEqual([])
    expect(read.size).toBeGreaterThan(8)
  })
})
