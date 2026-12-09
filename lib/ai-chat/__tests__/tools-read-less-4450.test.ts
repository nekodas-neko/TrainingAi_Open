// #4450 item 1: getMilestones, getProgressVsPast and getDayOfWeekTrends took every exercise and set
// row to add up a few numbers. They now read each workout's SQL total. Every figure must stay put:
// the expected JSON here is computed by the code these tools ran before (the hydrated sessions and
// the same reducers), over one made-up person with deleted, unfinished, pounds, bodyweight, empty
// and long-ago workouts, and compared byte for byte.
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest'

// A spy left behind by a failed assertion must not reach the next test: restore after every test,
// not only on the lines that follow the expects.
afterEach(() => { vi.restoreAllMocks() })
import { formatInTimeZone } from 'date-fns-tz'

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-000000004450'
const TZ = 'Australia/Brisbane'
const uid = (kind: number, n: number) => `00000000-0000-4000-80${kind}0-00000000${String(n).padStart(4, '0')}`

describe.skipIf(!canRun)('Coach summing tools read totals, not sets (#4450)', () => {
  let pool: import('pg').Pool
  const midday = (daysAgo: number) => { const d = new Date(Date.now() - daysAgo * 86_400_000); d.setUTCHours(2, 0, 0, 0); return d }
  const cleanup = async () => { await pool.query(`DELETE FROM workout_sessions WHERE user_id = $1`, [USER]) }

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    pool = getPool()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', $3) ON CONFLICT (id) DO NOTHING`,
      [USER, `read-less-${USER}@example.com`, TZ])
    await cleanup()
    // [days ago, finished?, deleted?, per-exercise [volume|null, weightKg per set, exercise type], ...]
    type Ex = { vol: number | null; kg: number[]; type?: string; gone?: boolean }
    const sessions: { ago: number; done: boolean; deleted?: boolean; ex: Ex[] }[] = [
      { ago: 1, done: true, ex: [{ vol: 1234.1, kg: [60, 60] }, { vol: 0.7, kg: [0] }, { vol: 333.3, kg: [45.36] }] },   // 45.36 = a 100 lb set
      { ago: 1, done: true, ex: [{ vol: 880.2, kg: [50] }, { vol: null, kg: [10], type: 'bodyweight' }] },
      { ago: 5, done: false, ex: [{ vol: 412.4, kg: [40] }] },                                                          // never finished
      { ago: 9, done: true, ex: [] },                                                                                  // no exercise logs
      { ago: 12, done: true, deleted: true, ex: [{ vol: 9999, kg: [100] }] },                                          // deleted workout
      { ago: 20, done: true, ex: [{ vol: 2750.55, kg: [80] }, { vol: 777, kg: [70], gone: true }] },                  // a removed exercise log
      { ago: 33, done: true, ex: [{ vol: null, kg: [] }] },                                                            // one log, no volume
      { ago: 47, done: true, ex: [{ vol: 150.15, kg: [30] }, { vol: 0.35, kg: [5] }, { vol: 99.9, kg: [20] }] },
      { ago: 75, done: true, ex: [{ vol: 3100.3, kg: [90] }] },
      { ago: 100, done: true, ex: [{ vol: 640.64, kg: [55] }] },
      { ago: 190, done: true, ex: [{ vol: 1200.12, kg: [65] }] },
      { ago: 420, done: true, ex: [{ vol: 800.8, kg: [48] }] },
      { ago: 2000, done: true, ex: [{ vol: 500.5, kg: [40] }] },
    ]
    let n = 0
    for (const sess of sessions) {
      n++
      const started = midday(sess.ago)
      await pool.query(
        `INSERT INTO workout_sessions (id, user_id, session_name, started_at, completed_at, deleted_at, phase_type)
         VALUES ($1, $2, 'Push', $3, $4, $5, 'peak')`,
        [uid(1, n), USER, started, sess.done ? new Date(started.getTime() + 3_000_000) : null, sess.deleted ? new Date() : null])
      for (const [i, ex] of sess.ex.entries()) {
        const elId = uid(2, n * 10 + i)
        await pool.query(
          `INSERT INTO exercise_logs (id, workout_session_id, exercise_name, logged_at, volume, deleted_at) VALUES ($1, $2, $3, $4, $5, $6)`,
          [elId, uid(1, n), `Lift ${i}`, new Date(started.getTime() + i * 60_000), ex.vol, ex.gone ? new Date() : null])
        for (const [k, kg] of ex.kg.entries()) {
          await pool.query(
            `INSERT INTO set_logs (id, exercise_log_id, set_number, weight_kg, reps) VALUES ($1, $2, $3, $4, 8)`,
            [uid(3, n * 100 + i * 10 + k), elId, k + 1, kg])
        }
      }
    }
  })
  afterAll(async () => {
    if (!canRun) return
    await cleanup()
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
  })

  const run = async (repoOverride?: (repo: import('@/lib/data/repository').WorkoutRepository) => void) => {
    const repo = await (await import('@/lib/data')).getRepositoryAsync()
    repoOverride?.(repo)
    const { buildChatTools } = await import('../tools')
    const { toAestDay } = await import('@trainingai/shared/date-utils')
    const tools = buildChatTools(repo, USER, TZ, toAestDay(new Date(), TZ)) as unknown as Record<string, { execute: (a: unknown, o: unknown) => Promise<unknown> }>
    const call = (name: string, args: unknown) => tools[name].execute(args, { toolCallId: 't', messages: [] })
    return { repo, call, todayIso: toAestDay(new Date(), TZ) }
  }

  /** What the three tools returned before: the hydrated sessions through the old reducers. */
  const before = async () => {
    const { repo, todayIso } = await run()
    const { shiftDateStr, dateStrMidnightInTz, todayMidnightUtc } = await import('@trainingai/shared/date-utils')
    const { summarizePeriod } = await import('../period-comparison')
    const { averageByDayOfWeek } = await import('../analytics')
    const daysAgo = (k: number) => dateStrMidnightInTz(shiftDateStr(todayIso, -k), TZ)
    const out: Record<string, unknown> = {}
    const all = await repo.getWorkoutSessionsFrom(USER, daysAgo(3650))
    const trained = all.filter(ws => ws.exercises.length > 0)
    const records = await repo.listPersonalRecords(USER)
    const jan1 = dateStrMidnightInTz(`${todayIso.slice(0, 4)}-01-01`, TZ)
    const prs = await repo.listRecentPersonalRecords(USER, jan1, new Date())
    out.getMilestones = {
      totalWorkouts: trained.length,
      totalVolumeKg: Math.round(trained.reduce((s, ws) => s + ws.exercises.reduce((e, ex) => e + (ex.volume ?? 0), 0), 0)),
      prCount: records.size, prsThisYear: prs.length,
    }
    out.getDayOfWeekTrends = {
      avgVolumeByWeekday: averageByDayOfWeek(
        (await repo.getWorkoutSessionsFrom(USER, daysAgo(90))).filter(ws => ws.exercises.length > 0).map(ws => ({
          date: formatInTimeZone(ws.startedAt, TZ, 'yyyy-MM-dd'),
          value: ws.exercises.reduce((s, ex) => s + (ex.volume ?? 0), 0),
        }))),
    }
    for (const period of ['month', 'quarter'] as const) {
      const w = period === 'month' ? 30 : 90
      const sessions = await repo.getWorkoutSessionsFrom(USER, daysAgo(w * 2))
      out[`getProgressVsPast:${period}`] = {
        period,
        current: summarizePeriod(sessions, daysAgo(w), todayMidnightUtc(TZ)),
        past: summarizePeriod(sessions, daysAgo(w * 2), daysAgo(w)),
      }
    }
    return out
  }

  it('returns the same JSON, to the byte, as the hydrated read', async () => {
    const expected = await before()
    const { call } = await run()
    const got = {
      getMilestones: await call('getMilestones', {}),
      getDayOfWeekTrends: await call('getDayOfWeekTrends', {}),
      'getProgressVsPast:month': await call('getProgressVsPast', { period: 'month' }),
      'getProgressVsPast:quarter': await call('getProgressVsPast', { period: 'quarter' }),
    }
    expect(JSON.stringify(got)).toBe(JSON.stringify(expected))
    // Not an empty comparison: the fixture reaches every branch.
    expect((expected.getMilestones as { totalWorkouts: number }).totalWorkouts).toBe(11)
    expect((got['getProgressVsPast:quarter'] as { past: { sessionCount: number } }).past.sessionCount).toBeGreaterThan(0)
  })

  it('answers with a repository whose getWorkoutSessionsFrom throws', async () => {
    const { call } = await run(repo => {
      vi.spyOn(repo, 'getWorkoutSessionsFrom').mockRejectedValue(new Error('hydrated read'))
    })
    await expect(call('getMilestones', {})).resolves.toBeTruthy()
    await expect(call('getProgressVsPast', { period: 'month' })).resolves.toBeTruthy()
    await expect(call('getDayOfWeekTrends', {})).resolves.toBeTruthy()
    vi.restoreAllMocks()
  })

  // Item 4: the nutrition day and the energy balance of one date share one balance per turn.
  it('reads the energy balance once for a nutrition day and an energy balance of the same date, and not again for a failed one', async () => {
    const { repo, call, todayIso } = await run()
    const reads = vi.spyOn(repo, 'getWorkoutSessionsFrom')
    await Promise.all([call('getNutritionDay', { date: null }), call('getEnergyBalance', { date: null })])
    expect(reads).toHaveBeenCalledTimes(1)
    await call('getEnergyBalance', { date: todayIso })
    expect(reads).toHaveBeenCalledTimes(1) // the same date, later in the turn
    await call('getEnergyBalance', { date: '2020-01-01' })
    expect(reads).toHaveBeenCalledTimes(2) // another date is its own read
    reads.mockRestore()

    // A read that failed (answered empty inside the balance) is not kept for the next call.
    const flaky = await run()
    const f = vi.spyOn(flaky.repo, 'getWorkoutSessionsFrom').mockRejectedValueOnce(new Error('boom'))
    await flaky.call('getEnergyBalance', { date: null })
    await flaky.call('getNutritionDay', { date: null })
    expect(f).toHaveBeenCalledTimes(2)
    await flaky.call('getEnergyBalance', { date: null }) // the second was whole, so it is kept
    expect(f).toHaveBeenCalledTimes(2)
    f.mockRestore()
  })

  // Item 2: the Plateau report named its lifts from 180 days of hydrated workouts.
  it('names the lifts of the last 180 days in the order the hydrated read gave, and getPlateauReport needs no sessions', async () => {
    const { repo, call, todayIso } = await run()
    const { shiftDateStr, dateStrMidnightInTz } = await import('@trainingai/shared/date-utils')
    const from = dateStrMidnightInTz(shiftDateStr(todayIso, -180), TZ)
    const old = [...new Set((await repo.getWorkoutSessionsFrom(USER, from)).flatMap(ws => ws.exercises.map(el => el.exerciseName)))]
    expect(old.length).toBeGreaterThan(1)
    expect(await repo.listExerciseNamesFrom(USER, from)).toEqual(old)
    const hydrate = vi.spyOn(repo, 'getWorkoutSessionsFrom').mockRejectedValue(new Error('hydrated read'))
    await expect(call('getPlateauReport', {})).resolves.toEqual({ exercises: [] })
    hydrate.mockRestore()
  })
})

// Item 3 pins the output of the shared hydrate: the Map grouping must give each workout and each
// exercise exactly the rows, in exactly the order, the two filters gave. Callers: getDayLog,
// getWorkoutSessionsFrom and getWorkoutSessionDetail. (A pin of unchanged output: it cannot fail on
// `main`; the speed-up was measured with a micro-benchmark, not asserted.)
describe.skipIf(!canRun)('buildWorkoutSessions groups rows without changing them (#4450)', () => {
  const U = '00000000-0000-4000-8000-000000044501'
  const id = (k: number, n: number) => `00000000-0000-4000-80${k}0-0000000${String(n).padStart(5, '0')}`
  let pool: import('pg').Pool
  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    pool = getPool()
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane') ON CONFLICT (id) DO NOTHING`, [U, `hydrate-${U}@example.com`])
    await pool.query(`DELETE FROM workout_sessions WHERE user_id = $1`, [U])
    const base = Date.now() - 20 * 86_400_000
    for (let w = 0; w < 4; w++) {
      await pool.query(`INSERT INTO workout_sessions (id, user_id, session_name, started_at) VALUES ($1, $2, 'Pull', $3)`, [id(1, w), U, new Date(base + w * 3_600_000)])
    }
    // Logs of different workouts interleave in time; sets are inserted out of order.
    let n = 0
    for (let i = 0; i < 3; i++) for (let w = 0; w < 4; w++) {
      const el = id(2, ++n)
      await pool.query(`INSERT INTO exercise_logs (id, workout_session_id, exercise_name, logged_at, volume) VALUES ($1, $2, $3, $4, 100)`,
        [el, id(1, w), `Lift ${i}`, new Date(base + (i * 4 + w) * 60_000)])
      for (const sn of [3, 1, 2]) {
        await pool.query(`INSERT INTO set_logs (id, exercise_log_id, set_number, weight_kg, reps) VALUES ($1, $2, $3, 50, 5)`, [id(3, n * 10 + sn), el, sn])
      }
    }
  })
  afterAll(async () => {
    if (!canRun) return
    await pool.query(`DELETE FROM workout_sessions WHERE user_id = $1`, [U])
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
  })

  it('gives each workout its own exercises in logged order and each exercise its sets in set order', async () => {
    const repo = await (await import('@/lib/data')).getRepositoryAsync()
    const got = await repo.getWorkoutSessionsFrom(U, new Date(Date.now() - 30 * 86_400_000))
    expect(got.map(w => w.id)).toEqual([0, 1, 2, 3].map(w => id(1, w)))
    for (const [w, ws] of got.entries()) {
      expect(ws.exercises.map(e => e.exerciseName)).toEqual(['Lift 0', 'Lift 1', 'Lift 2'])
      expect(ws.exercises.every(e => e.workoutSessionId === ws.id)).toBe(true)
      expect(ws.exercises.map(e => e.id)).toEqual([0, 1, 2].map(i => id(2, i * 4 + w + 1)))
      for (const e of ws.exercises) {
        expect(e.sets.map(x => x.setNumber)).toEqual([1, 2, 3])
        expect(e.sets.every(x => x.exerciseLogId === e.id)).toBe(true)
      }
    }
    expect((await repo.getWorkoutSessionDetail(U, id(1, 2)))?.exercises).toEqual(got[2].exercises)
  })
})
