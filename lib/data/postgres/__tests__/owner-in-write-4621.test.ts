// #4621 — the owner is in the write itself, second round. Same method as owner-in-write-4601.test.ts:
// the owner is in the write itself. Each write below proves ownership in an earlier read and
// then writes by a bare id. Here the row changes hands BETWEEN the read and the write (done on the same
// connection, right before the write runs), which is the one case the earlier read cannot cover: the
// write must then touch nothing. Real Postgres, two made-up accounts, no model call.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'

// The write under test is armed from the test body; the proxy lets the earlier read through untouched.
const arm = vi.hoisted(() => ({ on: null as null | { op: 'insert' | 'update' | 'delete'; table: unknown; match?: (v: unknown) => boolean; flip: (target: { execute: (q: unknown) => Promise<unknown> }) => Promise<void> } }))

function spyDb<T extends object>(target: T): T {
  const lazy = (builder: object, armed: boolean, flip: () => Promise<void>): object => new Proxy(builder, {
    get(b, p) {
      if (p === 'then' && armed) {
        return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => flip().then(() => (b as PromiseLike<unknown>).then(res, rej), rej)
      }
      // `.catch(...)` on a query runs the builder's own `then`, past this proxy; route it through the armed `then`.
      if (p === 'catch' && armed) {
        return (rej: (e: unknown) => unknown) => flip().then(() => (b as PromiseLike<unknown>).then(undefined, rej), rej)
      }
      const v = Reflect.get(b, p)
      if (typeof v !== 'function') return v
      return (...a: unknown[]) => {
        const out = v.apply(b, a)
        if (out && typeof out === 'object' && typeof (out as { then?: unknown }).then === 'function') {
          let ok = armed
          if (p === 'set' && arm.on?.match) ok = ok && arm.on.match(a[0])
          return lazy(out, ok, flip)
        }
        return out
      }
    },
  })
  return new Proxy(target, {
    get(t, p) {
      const v = Reflect.get(t, p)
      if (p === 'transaction') return (cb: (tx: unknown) => unknown, ...r: unknown[]) => (v as (...a: unknown[]) => unknown).call(t, (tx: object) => cb(spyDb(tx)), ...r)
      if (p === 'insert' || p === 'update' || p === 'delete') {
        return (table: unknown) => {
          const builder = (v as (...a: unknown[]) => unknown).call(t, table)
          const a = arm.on
          const armed = !!a && a.op === p && a.table === table
          const flip = async () => { if (arm.on === a && a) { arm.on = null; await a.flip(t as never) } }
          return lazy(builder as object, armed, flip)
        }
      }
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(t) : v
    },
  })
}

vi.mock('@/lib/data/postgres/client', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/data/postgres/client')>()
  return { ...actual, getDb: () => spyDb(actual.getDb()) }
})

const canRun = !!process.env.DATABASE_URL
const A = '00000000-0000-4000-8000-0000046210a1'
const B = '00000000-0000-4000-8000-0000046210b2'
const id = (n: number) => `00000000-0000-4000-9000-${String(4621_000 + n).padStart(12, '0')}`
type Flip = (t: { execute: (q: unknown) => Promise<unknown> }) => Promise<void>

describe.skipIf(!canRun)('the owner is in the write, second round (#4621)', () => {
  let pool: import('pg').Pool
  let schema: typeof import('@/lib/data/postgres/schema')
  let sql: typeof import('drizzle-orm').sql
  let getDb: typeof import('@/lib/data/postgres/client').getDb
  const dump = async (q: string, p: unknown[] = []) => JSON.stringify((await pool.query(q, p)).rows)

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool(); getDb = client.getDb
    schema = await import('@/lib/data/postgres/schema')
    ;({ sql } = await import('drizzle-orm'))
    for (const [u, n] of [[A, 'a'], [B, 'b']]) {
      await pool.query(`DELETE FROM users WHERE id = $1`, [u])
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x','Australia/Brisbane')`, [u, `owner-write-4621-${n}@example.com`])
    }
  })
  afterAll(async () => {
    arm.on = null
    if (!pool) return
    await pool.query(`DELETE FROM exercise_library WHERE name = ANY($1::text[])`, [['Owner Curl 4621', 'Owner Curl Renamed 4621']])
    for (const u of [A, B]) await pool.query(`DELETE FROM users WHERE id = $1`, [u])
  })
  beforeEach(() => { arm.on = null })

  // ── renameExercise ───────────────────────────────────────────────────────────────────────────────
  describe('renameExercise', () => {
    const LIB = id(1), WS = id(2), EL = id(3)
    const NAME = 'Owner Curl 4621', NEW = 'Owner Curl Renamed 4621'
    const state = async () => `${await dump(`SELECT name, created_by FROM exercise_library WHERE id = $1`, [LIB])}|${await dump(`SELECT exercise_name FROM exercise_logs WHERE id = $1`, [EL])}`
    beforeEach(async () => {
      await pool.query(`DELETE FROM exercise_library WHERE id = $1 OR name = ANY($2::text[])`, [LIB, [NAME, NEW]])
      await pool.query(`DELETE FROM workout_sessions WHERE id = $1`, [WS])
      await pool.query(`INSERT INTO exercise_library (id, name, created_by) VALUES ($1,$2,$3)`, [LIB, NAME, A])
      await pool.query(`INSERT INTO workout_sessions (id, user_id, session_name, started_at) VALUES ($1,$2,'Owner Day','2026-12-01T00:00:00Z')`, [WS, A])
      await pool.query(`INSERT INTO exercise_logs (id, workout_session_id, exercise_name, logged_at, muscle_groups) VALUES ($1,$2,$3,'2026-12-01T01:00:00Z',ARRAY['biceps'])`, [EL, WS, NAME])
    })
    const flip: Flip = t => t.execute(sql`UPDATE exercise_library SET created_by = ${B} WHERE id = ${LIB}`) as Promise<void>

    it('healthy: the creator renames; the library row and the log follow', async () => {
      const { PostgresWorkoutRepository } = await import('@/lib/data/postgres/adapter')
      const r = await new PostgresWorkoutRepository().renameExercise(A, LIB, NEW)
      expect(r.name).toBe(NEW)
      expect(await state()).toContain(NEW)
    })
    it('the library row changes hands before the write: refused as not found, and the log rename rolls back', async () => {
      const { PostgresWorkoutRepository } = await import('@/lib/data/postgres/adapter')
      const before = await state()
      arm.on = { op: 'update', table: schema.exerciseLibrary, flip }
      await expect(new PostgresWorkoutRepository().renameExercise(A, LIB, NEW)).rejects.toMatchObject({ name: 'NotFoundError' })
      // The hand-over ran inside the same transaction, so it rolls back with the rename.
      expect(await state()).toBe(before)
    })
    it("another account's exercise is refused as before", async () => {
      const { PostgresWorkoutRepository } = await import('@/lib/data/postgres/adapter')
      const before = await state()
      await expect(new PostgresWorkoutRepository().renameExercise(B, LIB, NEW)).rejects.toThrow('Not authorized')
      expect(await state()).toBe(before)
    })
  })

  // ── the program save ─────────────────────────────────────────────────────────────────────────────
  describe('the program save', () => {
    const PROG = id(11), PROG_B = id(12), S1 = id(13), S2 = id(14), E1 = id(15), E2 = id(16), SCHED = id(17), WS = id(18)
    const snap = () => dump(`SELECT 'p' k, name::text v FROM programs WHERE id = $1
      UNION ALL SELECT 's', id::text || ':' || (deleted_at IS NULL)::text || ':' || name FROM program_sessions WHERE program_id = $1
      UNION ALL SELECT 'e', id::text || ':' || (deleted_at IS NULL)::text FROM session_exercises WHERE session_id = ANY($2::uuid[])
      UNION ALL SELECT 'd', day_of_week::text || ':' || coalesce(session_id::text, '-') FROM schedule_days WHERE schedule_id = $3
      UNION ALL SELECT 'w', coalesce(session_id::text, '-') FROM workout_sessions WHERE id = $4 ORDER BY 1, 2`, [PROG, [S1, S2], SCHED, WS])
    beforeEach(async () => {
      await pool.query(`DELETE FROM programs WHERE id = ANY($1::uuid[])`, [[PROG, PROG_B]])
      await pool.query(`DELETE FROM workout_sessions WHERE id = $1`, [WS])
      await pool.query(`INSERT INTO programs (id, user_id, name, phase_mode, is_active, training_goal) VALUES ($1,$2,'Owner Prog','manual',false,'strength'), ($3,$4,'Other Prog','manual',false,'strength')`, [PROG, A, PROG_B, B])
      await pool.query(`INSERT INTO program_sessions (id, program_id, name, position) VALUES ($1,$3,'Day one',0), ($2,$3,'Day two',1)`, [S1, S2, PROG])
      await pool.query(`INSERT INTO session_exercises (id, session_id, exercise_name, position, exercise_role, muscle_groups) VALUES ($1,$3,'Owner Row 4621',0,'primary',ARRAY['back']), ($2,$4,'Owner Press 4621',0,'primary',ARRAY['chest'])`, [E1, E2, S1, S2])
      await pool.query(`INSERT INTO schedules (id, program_id, type) VALUES ($1,$2,'weekly')`, [SCHED, PROG])
      await pool.query(`INSERT INTO schedule_days (schedule_id, day_of_week, session_id) VALUES ($1,1,$2), ($1,3,$3)`, [SCHED, S1, S2])
      await pool.query(`INSERT INTO workout_sessions (id, user_id, session_name, started_at, session_id) VALUES ($1,$2,'Logged day','2026-12-01T00:00:00Z',$3)`, [WS, A, S1])
    })
    const flipProgram: Flip = t => t.execute(sql`UPDATE programs SET user_id = ${B} WHERE id = ${PROG}`) as Promise<void>
    const input = (opts: { keep?: string[]; schedule?: unknown } = {}) => ({
      id: PROG, name: 'Owner Prog', isActive: false, phaseMode: 'manual', trainingGoal: 'strength',
      sessions: [
        { id: S1, name: 'Day one', position: 0, exercises: [{ id: E1, exerciseName: 'Owner Row 4621', muscleGroups: ['back'], position: 0, exerciseRole: 'primary' }] },
        ...((opts.keep ?? [S1, S2]).includes(S2) ? [{ id: S2, name: 'Day two', position: 1, exercises: [{ id: E2, exerciseName: 'Owner Press 4621', muscleGroups: ['chest'], position: 0, exerciseRole: 'primary' }] }] : []),
      ],
      ...(opts.schedule !== undefined ? { schedule: opts.schedule } : {}),
    }) as never

    it('healthy: the owner saves with a session removed, one replaced and the schedule cleared', async () => {
      const { saveProgram } = await import('@/lib/data/postgres/slices/programs')
      await saveProgram(getDb(), A, input({ keep: [S1], schedule: null }))
      const rows = await snap()
      expect(rows).toContain(`${S2}:false`)   // removed: tombstoned
      expect(rows).toContain(`${S1}:true`)
      expect(rows).not.toContain('"k":"d"')   // schedule days gone
      expect(rows).toContain(`"k":"w","v":"${S1}"`) // the logged workout is still linked
    })
    it('a removed session: the program changes hands before the tombstone write, the whole save rolls back', async () => {
      const { saveProgram } = await import('@/lib/data/postgres/slices/programs')
      const before = await snap()
      arm.on = { op: 'update', table: schema.programSessions, flip: flipProgram }
      await expect(saveProgram(getDb(), A, input({ keep: [S1] }))).rejects.toMatchObject({ name: 'NotFoundError' })
      expect(await snap()).toBe(before)
    })
    it('a replaced session: the program changes hands before the delete, the whole save rolls back', async () => {
      const { saveProgram } = await import('@/lib/data/postgres/slices/programs')
      const before = await snap()
      arm.on = { op: 'delete', table: schema.programSessions, flip: flipProgram }
      await expect(saveProgram(getDb(), A, input())).rejects.toMatchObject({ name: 'NotFoundError' })
      expect(await snap()).toBe(before)
    })
    it("a removed session's exercises and schedule days are not written when the program has changed hands", async () => {
      const { saveProgram } = await import('@/lib/data/postgres/slices/programs')
      const before = await snap()
      arm.on = { op: 'update', table: schema.scheduleDays, flip: flipProgram }
      await expect(saveProgram(getDb(), A, input({ keep: [S1] }))).rejects.toThrow()
      expect(await snap()).toBe(before)
    })
    it('the schedule is cleared: the program changes hands before the schedule days delete, nothing is deleted', async () => {
      const { saveProgram } = await import('@/lib/data/postgres/slices/programs')
      const before = await snap()
      arm.on = { op: 'delete', table: schema.scheduleDays, flip: flipProgram }
      await expect(saveProgram(getDb(), A, input({ schedule: null }))).rejects.toThrow()
      expect(await snap()).toBe(before)
    })
    it('the workout re-link: the logged workout changes hands before the write, it is not re-pointed', async () => {
      const { saveProgram } = await import('@/lib/data/postgres/slices/programs')
      arm.on = { op: 'update', table: schema.workoutSessions, flip: t => t.execute(sql`UPDATE workout_sessions SET user_id = ${B} WHERE id = ${WS}`) as Promise<void> }
      await expect(saveProgram(getDb(), A, input())).rejects.toMatchObject({ name: 'NotFoundError' })
      expect(await dump(`SELECT session_id FROM workout_sessions WHERE id = $1`, [WS])).toBe(`[{"session_id":"${S1}"}]`)
    })
    it('the workout re-link: a logged workout hard-deleted before the write is skipped and the save goes through (#4634 review)', async () => {
      const { saveProgram } = await import('@/lib/data/postgres/slices/programs')
      arm.on = { op: 'update', table: schema.workoutSessions, flip: t => t.execute(sql`DELETE FROM workout_sessions WHERE id = ${WS}`) as Promise<void> }
      await expect(saveProgram(getDb(), A, input())).resolves.toBeTruthy()
      expect(await dump(`SELECT count(*)::int AS n FROM workout_sessions WHERE id = $1`, [WS])).toBe('[{"n":0}]')
      expect(await dump(`SELECT count(*)::int AS n FROM program_sessions WHERE program_id = $1 AND deleted_at IS NULL`, [PROG])).toBe('[{"n":2}]')
    })
    it("another account's program id is refused as before", async () => {
      const { saveProgram } = await import('@/lib/data/postgres/slices/programs')
      const before = await snap()
      await expect(saveProgram(getDb(), B, input({ keep: [S1] }))).rejects.toThrow()
      expect(await snap()).toBe(before)
    })
  })

  // ── the Coach's session-exercise writes ──────────────────────────────────────────────────────────
  describe('the Coach session-exercise writes', () => {
    const PROG_A = id(21), PROG_B = id(22), SESS = id(23), EX1 = id(24), EX2 = id(25), CHANGE = id(26)
    const positions = () => dump(`SELECT id, position, deleted_at IS NULL AS live FROM session_exercises WHERE session_id = $1 ORDER BY id`, [SESS])
    const flipSession: Flip = t => t.execute(sql`UPDATE program_sessions SET program_id = ${PROG_B} WHERE id = ${SESS}`) as Promise<void>
    beforeEach(async () => {
      await pool.query(`DELETE FROM coach_changes WHERE id = $1`, [CHANGE])
      await pool.query(`DELETE FROM programs WHERE id = ANY($1::uuid[])`, [[PROG_A, PROG_B]])
      for (const [p, u] of [[PROG_A, A], [PROG_B, B]]) {
        await pool.query(`INSERT INTO programs (id, user_id, name, phase_mode, is_active, training_goal) VALUES ($1,$2,'Owner Program','manual',false,'strength')`, [p, u])
      }
      await pool.query(`INSERT INTO program_sessions (id, program_id, name, position) VALUES ($1,$2,'Day',0)`, [SESS, PROG_A])
      await pool.query(`INSERT INTO session_exercises (id, session_id, exercise_name, position, exercise_role, muscle_groups) VALUES ($1,$3,'Owner First 4621',0,'primary',ARRAY['chest']), ($2,$3,'Owner Second 4621',1,'secondary',ARRAY['chest'])`, [EX1, EX2, SESS])
    })
    const move = async (to: number) => {
      const { sessionExerciseHandler } = await import('@/lib/coach/domains/session-exercise')
      const changes = [{ field: 'position', from: 1, to }]
      return sessionExerciseHandler.apply(getDb() as never, A, { targetId: EX2, changes } as never, changes as never)
    }

    it('healthy: the owner moves an exercise and the program is bumped', async () => {
      const t0 = await dump(`SELECT updated_at FROM programs WHERE id = $1`, [PROG_A])
      expect((await move(0)).ok).toBe(true)
      expect(await positions()).toBe(JSON.stringify([{ id: EX1, position: 1, live: true }, { id: EX2, position: 0, live: true }]))
      expect(await dump(`SELECT updated_at FROM programs WHERE id = $1`, [PROG_A])).not.toBe(t0)
    })
    it('a move: the session changes hands before the first position write, nothing moves', async () => {
      const before = await positions()
      arm.on = { op: 'update', table: schema.sessionExercises, match: v => typeof (v as { position?: unknown }).position === 'number', flip: flipSession }
      expect(await move(0)).toEqual({ ok: false, reason: 'not_found' })
      expect(await positions()).toBe(before)
    })
    // #4620 review gap: the apply's non-removal branch was traced, not tested.
    it('a move whose own row write touches no row rolls the move back', async () => {
      const before = await positions()
      arm.on = { op: 'update', table: schema.sessionExercises, match: v => !('position' in (v as object)), flip: flipSession }
      expect(await move(0)).toEqual({ ok: false, reason: 'not_found' })
      expect(await positions()).toBe(before)
    })
    it('a move: the program changes hands before its bump, the move rolls back', async () => {
      const before = await positions()
      arm.on = { op: 'update', table: schema.programs, flip: flipSession }
      expect(await move(0)).toEqual({ ok: false, reason: 'not_found' })
      expect(await positions()).toBe(before)
    })
    it('a removal: the program changes hands before its bump, the removal rolls back', async () => {
      const { sessionExerciseHandler } = await import('@/lib/coach/domains/session-exercise')
      const before = await positions()
      arm.on = { op: 'update', table: schema.programs, flip: flipSession }
      const changes = [{ field: 'removed', from: false, to: true }]
      expect(await sessionExerciseHandler.apply(getDb() as never, A, { targetId: EX1, changes } as never, changes as never)).toEqual({ ok: false, reason: 'not_found' })
      expect(await positions()).toBe(before)
    })

    // #4620 review gap: a refused removal-undo must roll back the room it made for the exercise.
    it('a refused removal-undo leaves the sibling where it was', async () => {
      const { undoCoachChange } = await import('@/lib/coach/apply')
      // EX1 was removed from slot 0; the live sibling has since been moved into slot 0.
      await pool.query(`UPDATE session_exercises SET deleted_at = now() WHERE id = $1`, [EX1])
      await pool.query(`UPDATE session_exercises SET position = 0 WHERE id = $1`, [EX2])
      await pool.query(`INSERT INTO coach_changes (id, user_id, domain, target_id, patch, accepted_ids, before_state, summary)
        VALUES ($1,$2,'session_exercise',$3,$4,ARRAY[]::text[],$5,'Removed')`,
        [CHANGE, A, EX1, JSON.stringify({ domain: 'session_exercise', targetId: EX1, changes: [] }), JSON.stringify({ removed: { sessionId: SESS } })])
      const before = await positions()
      arm.on = { op: 'update', table: schema.sessionExercises, match: v => (v as { deletedAt?: unknown }).deletedAt === null, flip: flipSession }
      const res = await undoCoachChange(getDb() as never, A, CHANGE)
      expect(res).toMatchObject({ ok: false, reason: 'invalid' })
      expect(await positions()).toBe(before)
      expect(await dump(`SELECT undone_at IS NULL AS open FROM coach_changes WHERE id = $1`, [CHANGE])).toBe('[{"open":true}]')
    })
    it('a refused undo of a move: the program changes hands before the bump, the restored values roll back', async () => {
      const { undoCoachChange } = await import('@/lib/coach/apply')
      await pool.query(`INSERT INTO coach_changes (id, user_id, domain, target_id, patch, accepted_ids, before_state, summary)
        VALUES ($1,$2,'session_exercise',$3,$4,ARRAY[]::text[],$5,'Moved')`,
        [CHANGE, A, EX2, JSON.stringify({ domain: 'session_exercise', targetId: EX2, changes: [] }), JSON.stringify({ position: 0 })])
      const before = await positions()
      arm.on = { op: 'update', table: schema.programs, flip: flipSession }
      expect(await undoCoachChange(getDb() as never, A, CHANGE)).toMatchObject({ ok: false, reason: 'invalid' })
      expect(await positions()).toBe(before)
    })
  })

  // ── the unit repair ──────────────────────────────────────────────────────────────────────────────
  describe('the lbs-to-kg repair', () => {
    const WS = id(31), EL = id(32), S1 = id(33), S2 = id(34)
    const NAME = 'Owner Bench 4621'
    const rows = () => dump(`SELECT id, weight_kg FROM set_logs WHERE exercise_log_id = $1 ORDER BY set_number`, [EL])
    beforeEach(async () => {
      await pool.query(`DELETE FROM workout_sessions WHERE id = $1`, [WS])
      await pool.query(`INSERT INTO workout_sessions (id, user_id, session_name, started_at) VALUES ($1,$2,'Old day','2026-01-05T01:00:00Z')`, [WS, A])
      await pool.query(`INSERT INTO exercise_logs (id, workout_session_id, exercise_name, logged_at, estimated_1rm, target_80, volume, muscle_groups) VALUES ($1,$2,$3,'2026-01-05T01:00:00Z',250,200,2000,ARRAY['chest'])`, [EL, WS, NAME])
      await pool.query(`INSERT INTO set_logs (id, exercise_log_id, set_number, weight_kg, reps) VALUES ($1,$3,1,200,5), ($2,$3,2,200,5)`, [S1, S2, EL])
    })
    const apply = async (user: string) => {
      const { PostgresWorkoutRepository } = await import('@/lib/data/postgres/adapter')
      return new PostgresWorkoutRepository().applyLbsToKgFix(user, [NAME], '2026-06-01', 'Australia/Brisbane')
    }
    it('healthy: the owner converts the old sets', async () => {
      const r = await apply(A)
      expect(r.logs.length).toBe(1)
      expect(await rows()).not.toContain('"weight_kg":200')
    })
    it('a set changes hands before its write: the fix is refused and the log is not left half converted', async () => {
      const before = await rows()
      const logBefore = await dump(`SELECT estimated_1rm, unit_fix_applied_at FROM exercise_logs WHERE id = $1`, [EL])
      arm.on = { op: 'update', table: schema.setLogs, flip: t => t.execute(sql`UPDATE workout_sessions SET user_id = ${B} WHERE id = ${WS}`) as Promise<void> }
      await expect(apply(A)).rejects.toMatchObject({ name: 'NotFoundError' })
      expect(await rows()).toBe(before)
      expect(await dump(`SELECT estimated_1rm, unit_fix_applied_at FROM exercise_logs WHERE id = $1`, [EL])).toBe(logBefore)
    })
    it("another account's repair converts nothing", async () => {
      const before = await rows()
      expect((await apply(B)).logs).toEqual([])
      expect(await rows()).toBe(before)
    })
  })

  // ── the volume-target replace (found by the search for more bare-id writes) ───────────────────────
  describe('replaceVolumeTargets', () => {
    const PROG = id(51)
    const rows = () => dump(`SELECT muscle_group, target_sets_per_week FROM program_volume_targets WHERE program_id = $1 ORDER BY muscle_group`, [PROG])
    beforeEach(async () => {
      await pool.query(`DELETE FROM programs WHERE id = $1`, [PROG])
      await pool.query(`INSERT INTO programs (id, user_id, name, phase_mode, is_active, training_goal) VALUES ($1,$2,'Volume Prog 4621','manual',false,'strength')`, [PROG, A])
      await pool.query(`INSERT INTO program_volume_targets (program_id, muscle_group, target_sets_per_week) VALUES ($1,'chest',10), ($1,'back',12)`, [PROG])
    })
    it('healthy: the owner replaces the targets', async () => {
      const { replaceVolumeTargets } = await import('@/lib/data/postgres/slices/periodization')
      await replaceVolumeTargets(getDb(), A, PROG, [{ muscleGroup: 'quads', targetSetsPerWeek: 8 }])
      expect(await rows()).toBe('[{"muscle_group":"quads","target_sets_per_week":8}]')
    })
    it('the program changes hands before the delete: refused, the old targets stay and none are added', async () => {
      const { replaceVolumeTargets } = await import('@/lib/data/postgres/slices/periodization')
      const before = await rows()
      arm.on = { op: 'delete', table: schema.programVolumeTargets, flip: t => t.execute(sql`UPDATE programs SET user_id = ${B} WHERE id = ${PROG}`) as Promise<void> }
      await expect(replaceVolumeTargets(getDb(), A, PROG, [{ muscleGroup: 'quads', targetSetsPerWeek: 8 }])).rejects.toMatchObject({ name: 'NotFoundError' })
      expect(await rows()).toBe(before)
    })
    it("another account's program is refused as before", async () => {
      const { replaceVolumeTargets } = await import('@/lib/data/postgres/slices/periodization')
      const before = await rows()
      await expect(replaceVolumeTargets(getDb(), B, PROG, [{ muscleGroup: 'quads', targetSetsPerWeek: 8 }])).rejects.toThrow()
      expect(await rows()).toBe(before)
    })
  })

  // ── a refused exercise-log write is a typed refusal ──────────────────────────────────────────────
  describe('a refused exercise-log write', () => {
    it('answers with a not-found refusal the routes already map to 404, not a plain error', async () => {
      const { isNotFoundError } = await import('@trainingai/shared/errors')
      const WS = id(41), EL = id(42)
      await pool.query(`DELETE FROM workout_sessions WHERE id = $1`, [WS])
      await pool.query(`INSERT INTO workout_sessions (id, user_id, session_name, started_at) VALUES ($1,$2,'Other day','2026-12-01T00:00:00Z')`, [WS, B])
      await pool.query(`INSERT INTO exercise_logs (id, workout_session_id, exercise_name, logged_at, muscle_groups) VALUES ($1,$2,'Owner Fly 4621','2026-12-01T01:00:00Z',ARRAY['chest'])`, [EL, WS])
      const { PostgresWorkoutRepository } = await import('@/lib/data/postgres/adapter')
      const err = await new PostgresWorkoutRepository().logExerciseAndSets(A, {
        exerciseLogId: EL, workoutSessionId: WS, exerciseName: 'Owner Fly 4621', muscleGroups: ['chest'],
        loggedAt: new Date('2026-12-01T01:00:00Z'), volume: 100, avgReps: 5,
      } as never, []).catch(e => e)
      expect(isNotFoundError(err)).toBe(true)
    })
  })
})
