import { STREAK_LOOKBACK_DAYS } from '@trainingai/shared/workout/streak-window'
// PS-39 — `GET /api/friends/leaderboard`, against real rows.
//
// **This route was deliberately left uncovered earlier in the PS-39 sweep**, and the reasoning was
// recorded at the time: its scoping lives inside `inArray(allIds)` across five queries, where a
// mock cannot see it, and a stub would pin canned rows and read as coverage without being any.
// That was right about mocking and wrong as a conclusion — the DB-backed pattern the sweep has
// since established can see exactly that, so the omission is closed here rather than left standing.
//
// The property that made it worth coming back for is a privacy one: **a non-friend must never
// appear on your leaderboard**, and nothing in the codebase checked it. The rest:
//
//   · a friend with no workouts still appears, with zeros — the user list drives the output, not
//     the workout rows;
//   · soft-deleted sessions, exercise logs and set logs are excluded from both totals;
//   · the weekly window starts on Monday in the CALLER's timezone;
//   · `isSelf` marks the caller and nobody else;
//   · BF-122a — the streak's rest allowance is read from each user's OWN schedule, not a hardcoded
//     1. A literal 1 was right only for a rotation: someone training Mon+Tue is compliant across a
//     five-day hole, and their leaderboard streak broke every week.
//
// Two notes from the mutation pass, so the next reader is not misled:
//
//   · **The soft-delete filters are written out TWICE**, once in the weekly query and once in the
//     all-time one. A change that drops only one copy is invisible to a test that checks only the
//     other, which is what the first draft here did — so both totals are asserted wherever one is.
//   · **`maxCompliantRestGapFor`'s rotation early-return is an equivalent mutant.** Deleting it
//     changes no answer: a rotation then falls past the weekly branch (which its own type guard
//     excludes it from) to the same `return 1` at the bottom. It is worth keeping as a statement of
//     intent, and it is not testable through this route.
//
// Runs only against a real local dev Postgres — skips in CI, like its siblings here.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import { todayInTz, shiftDateStr, weekStartForDay, dateStrMidnightInTz } from '@trainingai/shared/date-utils'

const canRun = !!process.env.DATABASE_URL

const ME = '00000000-0000-4000-8000-0000000000e6'
const FRIEND = '00000000-0000-4000-8000-0000000000e7'
const STRANGER = '00000000-0000-4000-8000-0000000000e8'
const TZ = 'Australia/Brisbane'

let sessionUser: { id: string; timezone?: string } | null = { id: ME, timezone: TZ }
// The route allows 30 calls a minute per user; this file makes more than that, and the limiter is not what it tests.
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/auth', () => ({ auth: async () => (sessionUser ? { user: sessionUser } : null) }))

describe.skipIf(!canRun)('friends leaderboard — who appears and what they are credited', () => {
  let pool: import('pg').Pool
  let GET: typeof import('@/app/api/friends/leaderboard/route').GET

  const users = [ME, FRIEND, STRANGER]

  beforeAll(async () => {
    pool = (await import('@/lib/data/postgres/client')).getPool()
    ;({ GET } = await import('@/app/api/friends/leaderboard/route'))

    // Email and display name derived FROM the id, so changing an id cannot leave a stale one.
    for (const [id, label] of [[ME, 'Me'], [FRIEND, 'Friend'], [STRANGER, 'Stranger']] as const) {
      await pool.query(
        `INSERT INTO users (id, email, password_hash, timezone, display_name, is_active)
         VALUES ($1, $2, 'x', $3, $4, true) ON CONFLICT (id) DO NOTHING`,
        [id, `lb-${id}@example.com`, TZ, label])
    }
  })

  afterAll(async () => {
    await pool.query(`DELETE FROM workout_sessions WHERE user_id = ANY($1)`, [users])
    await pool.query(`DELETE FROM friendships WHERE requester_id = ANY($1) OR addressee_id = ANY($1)`, [users])
    await pool.query(`DELETE FROM programs WHERE user_id = ANY($1)`, [users])
    await pool.query(`DELETE FROM users WHERE id = ANY($1)`, [users])
  })

  beforeEach(async () => {
    sessionUser = { id: ME, timezone: TZ }
    await pool.query(`DELETE FROM workout_sessions WHERE user_id = ANY($1)`, [users])
    await pool.query(`DELETE FROM friendships WHERE requester_id = ANY($1) OR addressee_id = ANY($1)`, [users])
    await pool.query(`DELETE FROM programs WHERE user_id = ANY($1)`, [users])
    // The stranger is real and active — they simply are not a friend, which is the whole point.
    await pool.query(
      `INSERT INTO friendships (requester_id, addressee_id, status) VALUES ($1, $2, 'accepted')
       ON CONFLICT DO NOTHING`, [ME, FRIEND])
  })

  /** A completed session with one logged exercise and one set, at midday in the user's own zone. */
  const trained = async (userId: string, day: string, opts: {
    weightKg?: number; reps?: number
    sessionDeleted?: boolean; logDeleted?: boolean; setDeleted?: boolean
  } = {}) => {
    const at = new Date(`${day}T12:00:00+10:00`)
    const { rows: [ws] } = await pool.query(
      // #4315: only finished sessions count, so the fixture finishes its session an hour in.
      `INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at, deleted_at)
       VALUES ($1, 'Upper', $2, $2::timestamptz + interval '1 hour', $3) RETURNING id`,
      [userId, at, opts.sessionDeleted ? new Date() : null])
    const { rows: [el] } = await pool.query(
      // #4315: the leaderboard sums the STORED volume; a deleted set is a log whose edit left no volume.
      `INSERT INTO exercise_logs (workout_session_id, exercise_name, muscle_groups, logged_at, deleted_at, volume)
       VALUES ($1, 'Press', ARRAY['chest'], $2, $3, $4) RETURNING id`,
      [ws.id, at, opts.logDeleted ? new Date() : null, opts.setDeleted ? 0 : (opts.weightKg ?? 100) * (opts.reps ?? 10)])
    await pool.query(
      `INSERT INTO set_logs (exercise_log_id, set_number, weight_kg, reps, deleted_at)
       VALUES ($1, 1, $2, $3, $4)`,
      [el.id, opts.weightKg ?? 100, opts.reps ?? 10, opts.setDeleted ? new Date() : null])
  }

  const board = async () =>
    (await (await GET(new Request('http://localhost/api/friends/leaderboard'))).json()).entries as Record<string, unknown>[]
  const entryFor = async (id: string) => (await board()).find(e => e.userId === id)

  /** Today in the user's own zone, so a fixture never lands on the wrong side of a boundary. */
  const today = () => todayInTz(TZ)

  it('refuses without a session', async () => {
    sessionUser = null
    expect((await GET(new Request('http://localhost/api/friends/leaderboard'))).status).toBe(401)
  })

  // The property this file exists for. The stranger trains harder than either of us and must not
  // appear — their being active is what makes the case mean something.
  it('shows friends and self, and never a stranger', async () => {
    await trained(ME, today())
    await trained(FRIEND, today())
    await trained(STRANGER, today(), { weightKg: 500 })

    const ids = (await board()).map(e => e.userId)
    expect(ids).toHaveLength(2)
    expect(ids).toContain(ME)
    expect(ids).toContain(FRIEND)
    expect(ids).not.toContain(STRANGER)
  })

  it('counts one session once when it has several recorded sets', async () => {
    await trained(ME, today());
    await pool.query(`INSERT INTO set_logs (exercise_log_id,set_number,weight_kg,reps)
      SELECT el.id,2,100,10 FROM exercise_logs el JOIN workout_sessions ws ON ws.id=el.workout_session_id WHERE ws.user_id=$1`,[ME]);
    await pool.query(`UPDATE exercise_logs SET volume=2000 WHERE workout_session_id IN (SELECT id FROM workout_sessions WHERE user_id=$1)`,[ME]);
    const entry=(await entryFor(ME))!;
    expect(entry.weeklySessions).toBe(1);
    expect(entry.allTimeSessions).toBe(1);
    expect(entry.weeklyVolumeKg).toBe(2000);
    expect(entry.allTimeVolumeKg).toBe(2000);
  });
  it('includes local Monday midnight and excludes the preceding instant',async()=>{
    const monday=dateStrMidnightInTz(weekStartForDay(today()),TZ);
    await pool.query(`INSERT INTO workout_sessions(user_id,session_name,started_at,completed_at) VALUES ($1,'Before',$2,$2),($1,'After',$3,$3)`,[ME,new Date(monday.getTime()-1),new Date(monday.getTime()+1)]);
    const entry=(await entryFor(ME))!;
    expect(entry.weeklySessions).toBe(1);
    expect(entry.allTimeSessions).toBe(2);
  });

  it('marks only the caller as self', async () => {
    expect((await entryFor(ME))!.isSelf).toBe(true)
    expect((await entryFor(FRIEND))!.isSelf).toBe(false)
  })

  // The user list drives the output, so someone who has never trained still has a row.
  it('lists a friend who has never trained, at zero', async () => {
    await trained(ME, today())
    expect(await entryFor(FRIEND)).toMatchObject({
      weeklySessions: 0, weeklyVolumeKg: 0, allTimeSessions: 0, allTimeVolumeKg: 0,
    })
  })

  // #4315: unfinished sessions do not count, and volume is the stored figure, so a bodyweight set priced
  // at body mass is credited at that price rather than at raw weight x reps (zero for an unloaded set).
  it('leaves out an unfinished session, and credits the stored volume', async () => {
    await trained(ME, today(), { weightKg: 0, reps: 10 })
    await pool.query(`UPDATE exercise_logs SET volume = 800 WHERE workout_session_id IN (SELECT id FROM workout_sessions WHERE user_id = $1)`, [ME])
    await pool.query(`INSERT INTO workout_sessions (user_id, session_name, started_at) VALUES ($1, 'Unfinished', now())`, [ME])
    const me = (await entryFor(ME))!
    expect(me.allTimeSessions).toBe(1)
    expect(me.allTimeVolumeKg).toBe(800)
  })

  it('credits volume as weight times reps', async () => {
    await trained(ME, today(), { weightKg: 60, reps: 5 })
    expect((await entryFor(ME))!.allTimeVolumeKg).toBe(300)
  })

  it('excludes a soft-deleted session, exercise log and set log from the totals', async () => {
    await trained(ME, today(), { sessionDeleted: true })
    await trained(ME, today(), { logDeleted: true })
    await trained(ME, today(), { setDeleted: true })

    const me = (await entryFor(ME))!
    // The deleted SESSION is gone entirely; the deleted log and set leave their session counted
    // with no volume, which is what the left joins say and is worth pinning rather than assuming.
    expect(me.allTimeVolumeKg).toBe(0)
    expect(me.allTimeSessions).toBe(2)
    // Both totals, because the soft-delete filters are written out TWICE — once per query — and a
    // change that drops only one copy is invisible to a test that checks only the other. Not
    // hypothetical: the mutation pass removed the weekly copy and the first draft did not notice.
    expect(me.weeklyVolumeKg).toBe(0)
    expect(me.weeklySessions).toBe(2)
  })

  // A session from before this week counts all-time and not weekly — the one comparison that can
  // tell the two totals apart.
  it('separates this week from all time', async () => {
    await trained(ME, shiftDateStr(today(), -30))
    const me = (await entryFor(ME))!

    expect(me.allTimeSessions).toBe(1)
    expect(me.weeklySessions).toBe(0)
    expect(me.allTimeVolumeKg).toBe(1000)
    expect(me.weeklyVolumeKg).toBe(0)
  })

  it('falls back through display name, name, then Unknown', async () => {
    await pool.query(`UPDATE users SET display_name = NULL, name = 'Fallback Name' WHERE id = $1`, [FRIEND])
    expect((await entryFor(FRIEND))!.displayName).toBe('Fallback Name')

    await pool.query(`UPDATE users SET name = NULL WHERE id = $1`, [FRIEND])
    expect((await entryFor(FRIEND))!.displayName).toBe('Unknown')

    await pool.query(`UPDATE users SET display_name = 'Friend' WHERE id = $1`, [FRIEND])
  })

  /**
   * BF-122a — the rest allowance comes from each user's OWN schedule.
   *
   * Two days of training with a gap that a rotation would break on and a weekly plan would not.
   * The same days are used for both halves, so the schedule is the only thing that varies — which
   * is the only way to tell the allowance is being read rather than hardcoded.
   */
  it('reads the streak\'s rest allowance from the user\'s own schedule', async () => {
    const streakFor = async (type: 'rotation' | 'weekly', dows: number[]) => {
      await pool.query(`DELETE FROM programs WHERE user_id = $1`, [ME])
      const { rows: [p] } = await pool.query(
        `INSERT INTO programs (user_id, name, is_active) VALUES ($1, 'LB', true) RETURNING id`, [ME])
      const { rows: [ps] } = await pool.query(
        `INSERT INTO program_sessions (program_id, name, position) VALUES ($1, 'Upper', 0) RETURNING id`, [p.id])
      const { rows: [sch] } = await pool.query(
        `INSERT INTO schedules (program_id, type, rest_after_n) VALUES ($1, $2, 1) RETURNING id`, [p.id, type])
      for (const d of dows) {
        await pool.query(
          `INSERT INTO schedule_days (schedule_id, day_of_week, session_id) VALUES ($1, $2, $3)`,
          [sch.id, d, ps.id])
      }
      return (await entryFor(ME))!.allTimeStreak as number
    }

    // FOUR days apart — three rest days between them. The first draft used ADJACENT days, which no
    // allowance can tell apart: zero rest days clears every threshold, so both plans scored 2 and
    // the rule went untested. Three rest days sits above a rotation's allowance of 1 and below a
    // Mon+Tue weekly plan's 5, which is the only band where the two answers differ.
    await trained(ME, shiftDateStr(today(), -8))
    await trained(ME, shiftDateStr(today(), -4))

    // Same days, same rows — only the plan differs.
    const weekly = await streakFor('weekly', [1, 2])     // widest hole Tue→Mon = 5 rest days
    const rotation = await streakFor('rotation', [])     // one rest day, whatever restAfterN says

    // RV-216 changed the UNIT, not this rule. `allTimeStreak` is calendar days now, not a count
    // of sessions, so a joined streak reads as its span rather than as 2 — here the last trained
    // day is 4 days ago, inside the weekly plan's allowance of 5, so the streak is still running
    // and spans day -8 through today: 9. What this case exists to discriminate is untouched, and
    // both halves still carry it: the weekly plan JOINS the two days and the rotation BREAKS them.
    expect(weekly).toBe(9)     // the two days join into one streak, measured in days to today
    expect(rotation).toBe(1)   // …and break into two, so the best span is a single day
  })

  /**
   * LA-117 — a field called `allTimeStreak` could only ever report 90.
   *
   * The streak query was bounded at 90 days, so past that edge the number stopped describing the
   * lifter and started describing the window — the same defect BF-176 fixed on the home streak,
   * under a louder name. The fixture trains 121 consecutive days, which is longer than the old
   * bound by a margin no weekday alignment can close: against the unfixed route both assertions
   * below read the window (≈91 days, ≈14 weeks) rather than the history.
   *
   * `weeklyStreak` is asserted too because it reads the SAME clipped day list — the sibling surface
   * the entry did not name, found by reading the route rather than the entry.
   */
  it('reports a streak longer than the old 90-day bound', async () => {
    const DAYS = 121
    for (let i = 0; i < DAYS; i++) await trained(ME, shiftDateStr(today(), -i))

    const me = (await entryFor(ME))!

    // Every day trained, so the streak is the whole span. 91 is what the old window could return.
    expect(me.allTimeStreak).toBe(DAYS)

    // 121 consecutive days cover at least 17 whole weeks; the old window covered at most 14.
    // A floor rather than an equality, because the exact count depends on which weekday today is.
    expect(me.weeklyStreak as number).toBeGreaterThanOrEqual(17)
  })

  /**
   * The control, and it is meant to be equivalent: a history that fits entirely inside the old
   * 90-day bound must report exactly what it always did. Removing a filter is only safe if it
   * changes nothing for the rows the filter never excluded — without this case, a mutation that
   * broke short histories would still pass the case above.
   */
  it('reports the same streak as before for a history inside the old bound', async () => {
    for (let i = 0; i < 30; i++) await trained(ME, shiftDateStr(today(), -i))

    expect((await entryFor(ME))!.allTimeStreak).toBe(30)
  })

  /**
   * And the part dropping the bound must NOT do: a gap older than 90 days still breaks the streak.
   * The unbounded read makes more history visible; it does not make history contiguous. Two blocks
   * of 10 days sit 200 days apart, and the answer is 10 rather than 20 — a fix that returned the
   * total count of trained days would pass both cases above and fail here.
   */
  it('does not join two blocks of training across an old gap', async () => {
    for (let i = 0; i < 10; i++) await trained(ME, shiftDateStr(today(), -i))
    for (let i = 0; i < 10; i++) await trained(ME, shiftDateStr(today(), -(200 + i)))

    expect((await entryFor(ME))!.allTimeStreak).toBe(10)
  })

  // #4635 — `currentStreak` and `lastTrainedDate`, in the FRIEND's own timezone.
  describe('current streak and last trained (#4635)', () => {
    const NZ = 'Pacific/Auckland'
    afterEach(async () => {
      vi.useRealTimers()
      await pool.query(`UPDATE users SET timezone = $1 WHERE id = $2`, [TZ, FRIEND])
    })

    const trainedAt = async (userId: string, at: Date) => {
      const { rows: [ws] } = await pool.query(
        `INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at)
         VALUES ($1, 'Upper', $2, $2::timestamptz + interval '1 hour') RETURNING id`, [userId, at])
      await pool.query(
        `INSERT INTO exercise_logs (workout_session_id, exercise_name, muscle_groups, logged_at, volume)
         VALUES ($1, 'Press', ARRAY['chest'], $2, 100)`, [ws.id, at])
    }

    it('counts a friend\'s current streak over the same lookback their own Home reads (#4639 review)', async () => {
      // 400 days unbroken: the all-time streak is unbounded, the current one stops where Home's read does.
      for (let i = 0; i < 400; i++) await trained(FRIEND, shiftDateStr(today(), -i))
      const friend = (await entryFor(FRIEND))!
      expect(friend.allTimeStreak).toBe(400)
      expect(friend.currentStreak).toBe(STREAK_LOOKBACK_DAYS + 1)
    })

    it('reports 0 and null for a friend who never trained', async () => {
      expect(await entryFor(FRIEND)).toMatchObject({ currentStreak: 0, lastTrainedDate: null })
    })

    it('counts the streak and last day in the friend\'s own zone, at the edge of the local day', async () => {
      // Clock held at local midday in Auckland (UTC+12/13): 2026-03-10 12:00 NZDT = 2026-03-09 23:00Z.
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-03-09T23:00:00Z'))
      await pool.query(`UPDATE users SET timezone = $1 WHERE id = $2`, [NZ, FRIEND])
      // Local 00:30 on the 8th, 9th and 10th (= 11:30Z the day before). In UTC those are the 7th, 8th and
      // 9th, so a viewer-zone read would put the last day a day behind and the streak a day short.
      for (const d of ['2026-03-07', '2026-03-08', '2026-03-09']) await trainedAt(FRIEND, new Date(`${d}T11:30:00Z`))

      expect(await entryFor(FRIEND)).toMatchObject({ currentStreak: 3, lastTrainedDate: '2026-03-10' })
    })

    it('breaks the streak once the rest allowance is passed, and keeps the last day', async () => {
      await trained(FRIEND, shiftDateStr(today(), -6))
      expect(await entryFor(FRIEND)).toMatchObject({ currentStreak: 0, lastTrainedDate: shiftDateStr(today(), -6) })
    })

    it('uses the friend\'s own schedule: Mon/Tue trainer keeps a five-day hole', async () => {
      const { rows: [p] } = await pool.query(
        `INSERT INTO programs (user_id, name, is_active) VALUES ($1, 'LB', true) RETURNING id`, [FRIEND])
      const { rows: [ps] } = await pool.query(
        `INSERT INTO program_sessions (program_id, name, position) VALUES ($1, 'Upper', 0) RETURNING id`, [p.id])
      const { rows: [sch] } = await pool.query(
        `INSERT INTO schedules (program_id, type, rest_after_n) VALUES ($1, 'weekly', 1) RETURNING id`, [p.id])
      for (const d of [1, 2]) await pool.query(
        `INSERT INTO schedule_days (schedule_id, day_of_week, session_id) VALUES ($1, $2, $3)`, [sch.id, d, ps.id])
      await trained(FRIEND, shiftDateStr(today(), -9))
      await trained(FRIEND, shiftDateStr(today(), -5))
      // Allowance 5: the -9 → -5 hole (3 rest days) joins and -5 → today (4) is still inside it: span -9..today = 10.
      expect((await entryFor(FRIEND))!.currentStreak).toBe(10)
    })

    it('gives a pending or removed friend neither field, because they are not on the board', async () => {
      await pool.query(`DELETE FROM friendships WHERE requester_id = $1 OR addressee_id = $1`, [ME])
      await pool.query(`INSERT INTO friendships (requester_id, addressee_id, status) VALUES ($1, $2, 'pending')`, [ME, FRIEND])
      await trained(FRIEND, today())
      expect(await entryFor(FRIEND)).toBeUndefined()
      await pool.query(`DELETE FROM friendships WHERE requester_id = $1 OR addressee_id = $1`, [ME])
      expect(await entryFor(FRIEND)).toBeUndefined()
    })
  })

  it('answers no-store', async () => {
    const res = await GET(new Request('http://localhost/api/friends/leaderboard'))
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })
})
