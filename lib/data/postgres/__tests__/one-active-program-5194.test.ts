// #5194: after the active program is deleted, every reader names the same program the Home screen
// uses (the oldest remaining), and Undo brings them all back to the first one. Needs DATABASE_URL.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { shiftDateStr, todayInTz, weekStartForDay } from '@trainingai/shared/date-utils'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const USER = '00000000-0000-4000-8000-000000519401'
const id = (n: number) => `00000000-0000-4000-8000-0000005194${String(n).padStart(2, '0')}`
// The oldest (not switched on), and the one switched on that gets deleted.
const OLD = id(10), LIVE = id(20)
const LIFTS = ['Chest Fly', 'Incline Bench Press'] as const
const whose = (lift: string) => lift.includes(LIFTS[0]) ? 'Older Block' : lift.includes(LIFTS[1]) ? 'Newer Block' : lift

const authState = vi.hoisted(() => ({ userId: '' }))
// The leaderboard and the achievements both hand the schedule they read to this one function; its day
// count says whose schedule it was (the older program trains one day a week, the newer two).
const schedules = vi.hoisted(() => ({ days: [] as number[] }))
vi.mock('@trainingai/shared/workout/day-streak', async importOriginal => {
  const real = await importOriginal<typeof import('@trainingai/shared/workout/day-streak')>()
  return {
    ...real,
    streakRestGapFor: (s: Parameters<typeof real.streakRestGapFor>[0]) => {
      if (s) schedules.days.push(s.days?.length ?? 0)
      return real.streakRestGapFor(s)
    },
  }
})

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: authState.userId, timezone: 'Australia/Brisbane' } }) }))

describe.skipIf(!canRun)('one answer to which program is active (#5194)', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  let repo: Awaited<ReturnType<typeof import('@/lib/data').getRepositoryAsync>>

  beforeAll(async () => {
    const { getPool, getDb } = await import('@/lib/data/postgres/client')
    pool = getPool()
    db = getDb()
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    authState.userId = USER
    for (const u of [USER]) {
      await pool.query(`DELETE FROM users WHERE id = $1`, [u])
      await pool.query(
        `INSERT INTO users (id, email, password_hash, timezone, is_active) VALUES ($1, $2, 'x', 'Australia/Brisbane', true)`,
        [u, `one-active-5194-${u}@example.com`])
    }
    // Weekly schedules with a different number of days, so the leaderboard and achievements answers differ.
    for (const [prog, name, active, created] of [
      [OLD, 'Older Block', false, '2026-01-01'], [LIVE, 'Newer Block', true, '2026-02-01'],
    ] as const) {
      const n = prog === OLD ? 1 : 2
      await pool.query(
        `INSERT INTO programs (id, user_id, name, is_active, phase_mode, created_at) VALUES ($1, $2, $3, $4, 'automatic', $5)`,
        [prog, USER, name, active, created])
      await pool.query(`INSERT INTO program_sessions (id, program_id, name, position) VALUES ($1, $2, $3, 0)`,
        [id(30 + n), prog, `${name} day`])
      // Two library chest exercises, so an injury filter can tell the programs apart.
      await pool.query(
        `INSERT INTO session_exercises (id, session_id, exercise_name, exercise_role, muscle_groups, position)
         VALUES ($1, $2, $3, 'primary', '{}', 0)`,
        [id(40 + n), id(30 + n), LIFTS[prog === OLD ? 0 : 1]])
      const sched = await pool.query(`INSERT INTO schedules (program_id, type) VALUES ($1, 'weekly') RETURNING id`, [prog])
      for (let d = 0; d < n; d++) {
        await pool.query(`INSERT INTO schedule_days (schedule_id, day_of_week, session_id) VALUES ($1, $2, $3)`,
          [sched.rows[0].id, d, id(30 + n)])
      }
    }
  })

  afterAll(async () => {
    if (!canRun) return
    for (const u of [USER]) await pool.query(`DELETE FROM users WHERE id = $1`, [u])
  })

  async function named() {
    const { listProgramLifts } = await import('@/lib/data/postgres/slices/weekly-checkin')
    const { programPhaseHandler } = await import('@/lib/coach/domains/program-phase')
    const { earlyDeloadHandler } = await import('@/lib/coach/domains/early-deload')
    const { injuryHandler } = await import('@/lib/coach/domains/injury')
    const { programsTool } = await import('@/lib/assistant/tools/programs')
    const { computeAchievements } = await import('@/lib/achievements')
    const { GET } = await import('@/app/api/friends/leaderboard/route')
    // A preview answers with a target only for a card drawn for the program it takes as active.
    const drawnFor = async (preview: (patch: never) => Promise<{ target: { label: string } | null }>, domain: string) => {
      const answers = await Promise.all([OLD, LIVE].map(targetId => preview({ domain, targetId, changes: [] } as never)))
      return answers.map(x => x.target?.label).filter(Boolean).join()
    }
    const injury = await injuryHandler(todayInTz(TZ)).preview(db, USER, {
      domain: 'injury', changes: [{ id: 'c1', field: 'muscleName', to: 'chest' }],
    } as never)
    const tool = await programsTool.run({ repo, userId: USER, tz: TZ } as never, { current_only: true })
    const byDays = (days: number[]) => days.map(d => (d === 1 ? 'Older Block' : 'Newer Block')).join()
    schedules.days.length = 0
    await computeAchievements(USER, TZ)
    const achievements = byDays(schedules.days)
    schedules.days.length = 0
    expect((await GET(new Request('http://x/api/friends/leaderboard'))).status).toBe(200)
    const leaderboard = byDays([...new Set(schedules.days)])
    return {
      home: (await repo.getActiveProgram(USER))?.name,
      checkin: (await listProgramLifts(db, USER)).map(l => whose(l.exerciseName)).join(),
      phase: await drawnFor(p => programPhaseHandler.preview(db, USER, p), 'program_phase'),
      earlyDeload: await drawnFor(p => earlyDeloadHandler(todayInTz(TZ), TZ).preview(db, USER, p), 'early_deload'),
      injury: whose(injury.consequences.map(c => c.text).find(x => x.includes('in your program')) ?? 'none'),
      assistant: (tool.data.programs as { name: string; current: boolean }[]).map(p => `${p.name}:${p.current}`).join(),
      achievements,
      leaderboard,
    }
  }
  const all = (name: string) => ({
    home: name, checkin: name, phase: name, earlyDeload: name, injury: name, assistant: `${name}:true`,
    achievements: name, leaderboard: name,
  })

  it('names the switched-on program, then the oldest once it is deleted, then it again after Undo', async () => {
    expect(await named()).toEqual(all('Newer Block'))
    await repo.deleteProgram(USER, LIVE)
    expect(await named()).toEqual(all('Older Block'))
    await repo.restoreProgram(USER, LIVE)
    expect(await named()).toEqual(all('Newer Block'))
  })

  it('keeps a confirmed early week and an open check-in with their program across delete and Undo', async () => {
    const { readCheckinState } = await import('@/lib/weekly-checkin/engine')
    // Yesterday's week: on a Monday the card still open is last week's (the grace day).
    const week = weekStartForDay(shiftDateStr(todayInTz(TZ), -1))
    await pool.query(`UPDATE programs SET early_deload_week_start = $2 WHERE id = $1`, [LIVE, weekStartForDay(todayInTz(TZ))])
    await pool.query(
      `INSERT INTO weekly_checkins (user_id, week_start, applies_week_start) VALUES ($1, $2, $3)`,
      [USER, week, shiftDateStr(week, 7)])
    const { earlyDeloadHandler } = await import('@/lib/coach/domains/early-deload')
    const read = async () => {
      const state = await readCheckinState({ db, repo, userId: USER, tz: TZ })
      const deload = await earlyDeloadHandler(todayInTz(TZ), TZ).currentState(db, USER, undefined as never)
      return { lifts: state.lifts.map(l => whose(l.exerciseName)).join(), weekStart: state.weekStart, open: state.checkin != null, deloadNow: deload?.deloadNow }
    }
    const before = { lifts: 'Newer Block', weekStart: week, open: true, deloadNow: true }
    expect(await read()).toEqual(before)
    await repo.deleteProgram(USER, LIVE)
    expect(await read()).toEqual({ lifts: 'Older Block', weekStart: week, open: true, deloadNow: false })
    await repo.restoreProgram(USER, LIVE)
    expect(await read()).toEqual(before)
    const rows = await pool.query(`SELECT status FROM weekly_checkins WHERE user_id = $1`, [USER])
    expect(rows.rows).toEqual([{ status: 'offered' }])
  })
})
