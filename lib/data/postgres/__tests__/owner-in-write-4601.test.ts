// #4601 — the owner is in the write itself. Each write below proves ownership in an earlier read and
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
const A = '00000000-0000-4000-8000-0000046010a1'
const B = '00000000-0000-4000-8000-0000046010b2'
const id = (n: number) => `00000000-0000-4000-9000-${String(4601_000 + n).padStart(12, '0')}`

describe.skipIf(!canRun)('the owner is in the write (#4601)', () => {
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
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x','Australia/Brisbane')`, [u, `owner-write-4601-${n}@example.com`])
    }
  })
  afterAll(async () => { arm.on = null; if (pool) for (const u of [A, B]) await pool.query(`DELETE FROM users WHERE id = $1`, [u]) })
  beforeEach(() => { arm.on = null })

  // ── the exercise-log and set-log upserts in logExerciseAndSets ──────────────────────────────────
  describe('logExerciseAndSets', () => {
    const WS = id(1), EL = id(2), S1 = id(3)
    const log = (reps: number) => ({
      exerciseLogId: EL, workoutSessionId: WS, exerciseName: 'Owner Squat 4601', muscleGroups: ['quads'],
      loggedAt: new Date('2026-12-01T01:00:00Z'), volume: reps * 100, avgReps: reps,
    }) as never
    const sets = (reps: number) => [{ id: S1, setNumber: 1, weightKg: 100, reps, useFor1rm: true }] as never
    const state = async () => `${await dump(`SELECT id, workout_session_id, exercise_name, volume, avg_reps FROM exercise_logs WHERE id = $1`, [EL])}|${await dump(`SELECT id, exercise_log_id, set_number, weight_kg, reps FROM set_logs WHERE id = $1`, [S1])}`

    beforeEach(async () => {
      await pool.query(`DELETE FROM workout_sessions WHERE id = $1`, [WS])
      await pool.query(`INSERT INTO workout_sessions (id, user_id, session_name, started_at) VALUES ($1,$2,'Owner Day','2026-12-01T00:00:00Z')`, [WS, A])
    })

    const flipSession = (t: { execute: (q: unknown) => Promise<unknown> }) => t.execute(sql`UPDATE workout_sessions SET user_id = ${B} WHERE id = ${WS}`) as Promise<void>

    it('healthy: the owner writes and rewrites; rows and answer are as before', async () => {
      const { PostgresWorkoutRepository } = await import('@/lib/data/postgres/adapter')
      const repo = new PostgresWorkoutRepository()
      const first = await repo.logExerciseAndSets(A, log(5), sets(5))
      expect(first.exerciseLog.id).toBe(EL)
      expect(first.setLogs.map(x => x.id)).toEqual([S1])
      const second = await repo.logExerciseAndSets(A, log(6), sets(6))
      expect(second.inserted).toBe(false)
      expect(await state()).toContain('"avg_reps":6')
      expect(await state()).toContain('"reps":6')
    })

    it("the exercise log's row changes hands before its upsert: nothing is written", async () => {
      const { PostgresWorkoutRepository } = await import('@/lib/data/postgres/adapter')
      const repo = new PostgresWorkoutRepository()
      await repo.logExerciseAndSets(A, log(5), sets(5))
      const before = await state()
      arm.on = { op: 'insert', table: schema.exerciseLogs, flip: flipSession }
      await expect(repo.logExerciseAndSets(A, log(9), sets(9))).rejects.toThrow('exercise log not owned by user')
      expect(await state()).toBe(before)
    })

    it("the set's row changes hands before its upsert: nothing is written to it", async () => {
      const { PostgresWorkoutRepository } = await import('@/lib/data/postgres/adapter')
      const repo = new PostgresWorkoutRepository()
      await repo.logExerciseAndSets(A, log(5), sets(5))
      const before = await dump(`SELECT id, exercise_log_id, set_number, weight_kg, reps FROM set_logs WHERE id = $1`, [S1])
      arm.on = { op: 'insert', table: schema.setLogs, flip: flipSession }
      await expect(repo.logExerciseAndSets(A, log(5), sets(9))).rejects.toThrow('set log not owned by user')
      expect(await dump(`SELECT id, exercise_log_id, set_number, weight_kg, reps FROM set_logs WHERE id = $1`, [S1])).toBe(before)
    })

    it("another account's ids are refused as before and write nothing", async () => {
      const { PostgresWorkoutRepository } = await import('@/lib/data/postgres/adapter')
      const repo = new PostgresWorkoutRepository()
      await repo.logExerciseAndSets(A, log(5), sets(5))
      const before = await state()
      await expect(repo.logExerciseAndSets(B, log(9), sets(9))).rejects.toThrow('exercise log not owned by user')
      expect(await state()).toBe(before)
    })
  })

  // ── the Coach's undo of a removed session exercise ──────────────────────────────────────────────
  describe("the Coach's undo of a removed session exercise", () => {
    const PROG_A = id(11), PROG_B = id(12), SESS = id(13), EX = id(14)
    const read = () => dump(`SELECT id, session_id, position, deleted_at IS NULL AS live FROM session_exercises WHERE id = $1`, [EX])
    beforeEach(async () => {
      await pool.query(`DELETE FROM programs WHERE id = ANY($1::uuid[])`, [[PROG_A, PROG_B]])
      for (const [p, u] of [[PROG_A, A], [PROG_B, B]]) {
        await pool.query(`INSERT INTO programs (id, user_id, name, phase_mode, is_active, training_goal) VALUES ($1,$2,'Owner Program','manual',false,'strength')`, [p, u])
      }
      await pool.query(`INSERT INTO program_sessions (id, program_id, name, position) VALUES ($1,$2,'Day',0)`, [SESS, PROG_A])
      await pool.query(`INSERT INTO session_exercises (id, session_id, exercise_name, position, exercise_role, muscle_groups, deleted_at) VALUES ($1,$2,'Owner Press 4601',0,'primary',ARRAY['chest'], now())`, [EX, SESS])
    })
    const undo = async (user: string) => {
      const { sessionExerciseHandler } = await import('@/lib/coach/domains/session-exercise')
      return getDb().transaction(tx => sessionExerciseHandler.undo(tx as never, user, EX, { removed: { sessionId: SESS } } as never))
    }

    it('healthy: the owner lifts the tombstone', async () => {
      expect(await undo(A)).toEqual({ ok: true })
      expect(await read()).toContain('"live":true')
    })
    it("the session changes hands before the write: the tombstone stays", async () => {
      const before = await read()
      arm.on = {
        op: 'update', table: schema.sessionExercises, match: v => (v as { deletedAt?: unknown }).deletedAt === null,
        flip: t => t.execute(sql`UPDATE program_sessions SET program_id = ${PROG_B} WHERE id = ${SESS}`) as Promise<void>,
      }
      // #4620 review: refused, not reported as an undo that happened.
      expect(await undo(A)).toMatchObject({ ok: false, reason: 'invalid' })
      expect(await read()).toBe(before)
    })
    it("a removal: the session changes hands before the write: refused as not found, the exercise stays", async () => {
      await pool.query(`UPDATE session_exercises SET deleted_at = NULL WHERE id = $1`, [EX])
      const before = await read()
      arm.on = {
        op: 'update', table: schema.sessionExercises, match: v => (v as { deletedAt?: unknown }).deletedAt instanceof Date,
        flip: t => t.execute(sql`UPDATE program_sessions SET program_id = ${PROG_B} WHERE id = ${SESS}`) as Promise<void>,
      }
      const { sessionExerciseHandler } = await import('@/lib/coach/domains/session-exercise')
      const changes = [{ field: 'removed', from: false, to: true }]
      const res = await sessionExerciseHandler.apply(getDb() as never, A, { targetId: EX, changes } as never, changes as never)
      expect(res).toEqual({ ok: false, reason: 'not_found' })
      expect(await read()).toBe(before)
    })
    it('a removal by the owner is applied', async () => {
      await pool.query(`UPDATE session_exercises SET deleted_at = NULL WHERE id = $1`, [EX])
      const { sessionExerciseHandler } = await import('@/lib/coach/domains/session-exercise')
      const changes = [{ field: 'removed', from: false, to: true }]
      const res = await sessionExerciseHandler.apply(getDb() as never, A, { targetId: EX, changes } as never, changes as never)
      expect(res.ok).toBe(true)
      expect(await read()).toContain('"live":false')
    })
    it("another account's id lifts nothing", async () => {
      const before = await read()
      await undo(B)
      expect(await read()).toBe(before)
    })
  })

  // ── the two meal-plan writes ─────────────────────────────────────────────────────────────────────
  describe('meal plans', () => {
    const PLAN = id(21), VAR = id(22), MEAL = id(23)
    const snap = () => dump(`SELECT 'v' k, id::text, meal_plan_id::text r FROM meal_plan_variants WHERE meal_plan_id = $1 UNION ALL SELECT 'm', id::text, name FROM meal_plan_meals WHERE variant_id = $2 ORDER BY 1,2`, [PLAN, VAR])
    beforeEach(async () => {
      await pool.query(`DELETE FROM meal_plans WHERE id = $1`, [PLAN])
      await pool.query(`INSERT INTO meal_plans (id, user_id, name, meals_per_day, target_calories, target_protein_g, target_carbs_g, target_fat_g) VALUES ($1,$2,'Owner Plan',1,1800,150,180,60)`, [PLAN, A])
      await pool.query(`INSERT INTO meal_plan_variants (id, meal_plan_id, day_type, target_calories, target_protein_g, target_carbs_g, target_fat_g) VALUES ($1,$2,'all',1800,150,180,60)`, [VAR, PLAN])
      await pool.query(`INSERT INTO meal_plan_meals (id, variant_id, position, name, target_calories, target_protein_g, target_carbs_g, target_fat_g) VALUES ($1,$2,0,'Original meal',600,50,60,20)`, [MEAL, VAR])
    })
    const flipPlan = (t: { execute: (q: unknown) => Promise<unknown> }) => t.execute(sql`UPDATE meal_plans SET user_id = ${B} WHERE id = ${PLAN}`) as Promise<void>

    it('healthy: the owner edits a meal', async () => {
      const { updateMealPlanMeal } = await import('@/lib/data/postgres/slices/meal-plans')
      const m = await updateMealPlanMeal(getDb(), MEAL, A, { name: 'Edited meal' })
      expect(m?.name).toBe('Edited meal')
    })
    it('a meal edit: the plan changes hands before the write, nothing is written', async () => {
      const { updateMealPlanMeal } = await import('@/lib/data/postgres/slices/meal-plans')
      const before = await snap()
      arm.on = { op: 'update', table: schema.mealPlanMeals, flip: flipPlan }
      expect(await updateMealPlanMeal(getDb(), MEAL, A, { name: 'Stolen edit' })).toBeNull()
      expect(await snap()).toBe(before)
    })
    it("another account's meal id is refused and writes nothing", async () => {
      const { updateMealPlanMeal } = await import('@/lib/data/postgres/slices/meal-plans')
      const before = await snap()
      expect(await updateMealPlanMeal(getDb(), MEAL, B, { name: 'Stolen edit' })).toBeNull()
      expect(await snap()).toBe(before)
    })

    const structure = () => ({
      mealsPerDay: 2, trainingTime: null, targetCalories: 2000, targetProteinG: 160, targetCarbsG: 200, targetFatG: 70,
      variants: [{ dayType: 'all' as const, targetCalories: 2000, targetProteinG: 160, targetCarbsG: 200, targetFatG: 70,
        meals: [{ position: 0, name: 'New meal', targetCalories: 1000, targetProteinG: 80, targetCarbsG: 100, targetFatG: 35 }] }],
    })
    it('healthy: the owner rebuilds the structure', async () => {
      const { replaceMealPlanStructure } = await import('@/lib/data/postgres/slices/meal-plans')
      const p = await replaceMealPlanStructure(getDb(), PLAN, A, structure() as never)
      expect(p?.id).toBe(PLAN)
      expect(await dump(`SELECT count(*)::int n FROM meal_plan_variants WHERE id = $1`, [VAR])).toBe('[{"n":0}]')
    })
    it('a rebuild: the plan changes hands before its first write, the old structure stays and nothing is added', async () => {
      const { replaceMealPlanStructure } = await import('@/lib/data/postgres/slices/meal-plans')
      const before = await snap()
      arm.on = { op: 'update', table: schema.mealPlans, flip: flipPlan }
      expect(await replaceMealPlanStructure(getDb(), PLAN, A, structure() as never)).toBeNull()
      expect(await snap()).toBe(before)
    })
    it("a rebuild: the plan changes hands just before the variants' delete, the old variants are not deleted", async () => {
      const { replaceMealPlanStructure } = await import('@/lib/data/postgres/slices/meal-plans')
      arm.on = { op: 'delete', table: schema.mealPlanVariants, flip: flipPlan }
      // The delete matches nothing, so the rebuild's own insert meets the old variant and the whole
      // transaction rolls back: the old structure is whole, and no second one was added.
      await expect(replaceMealPlanStructure(getDb(), PLAN, A, structure() as never)).rejects.toThrow()
      expect(await dump(`SELECT count(*)::int n FROM meal_plan_variants WHERE meal_plan_id = $1`, [PLAN])).toBe('[{"n":1}]')
      expect(await dump(`SELECT name FROM meal_plan_meals WHERE variant_id = $1`, [VAR])).toBe('[{"name":"Original meal"}]')
    })
    it("another account's plan id is refused and writes nothing", async () => {
      const { replaceMealPlanStructure } = await import('@/lib/data/postgres/slices/meal-plans')
      const before = await snap()
      expect(await replaceMealPlanStructure(getDb(), PLAN, B, structure() as never)).toBeNull()
      expect(await snap()).toBe(before)
    })
  })

  // ── other writes of the same shape, found while searching (slices/programs.ts) ──────────────────
  describe('programs: a session exercise removal and the phase-set writes', () => {
    const PROG = id(31), SESS = id(32), EX = id(33), PSET = id(34), PPH = id(35), PROG_B = id(36)
    const exRow = () => dump(`SELECT id, deleted_at IS NULL AS live FROM session_exercises WHERE id = $1`, [EX])
    const setRow = () => dump(`SELECT s.name, (SELECT count(*)::int FROM program_phases WHERE phase_set_id = s.id) n FROM phase_sets s WHERE s.id = $1`, [PSET])
    beforeEach(async () => {
      await pool.query(`DELETE FROM programs WHERE id = ANY($1::uuid[])`, [[PROG, PROG_B]])
      await pool.query(`DELETE FROM phase_sets WHERE id = $1`, [PSET])
      await pool.query(`INSERT INTO programs (id, user_id, name, phase_mode, is_active, training_goal) VALUES ($1,$2,'Owner Prog',  'manual',false,'strength'), ($3,$4,'Other Prog','manual',false,'strength')`, [PROG, A, PROG_B, B])
      await pool.query(`INSERT INTO program_sessions (id, program_id, name, position) VALUES ($1,$2,'Day',0)`, [SESS, PROG])
      await pool.query(`INSERT INTO session_exercises (id, session_id, exercise_name, position, exercise_role, muscle_groups) VALUES ($1,$2,'Owner Row 4601',0,'primary',ARRAY['back'])`, [EX, SESS])
      await pool.query(`INSERT INTO phase_sets (id, user_id, name) VALUES ($1,$2,'Owner Set 4601')`, [PSET, A])
      await pool.query(`INSERT INTO program_phases (id, phase_set_id, position, name, duration_cycles) VALUES ($1,$2,0,'Old phase',2)`, [PPH, PSET])
    })
    const flipPhaseSet = (t: { execute: (q: unknown) => Promise<unknown> }) => t.execute(sql`UPDATE phase_sets SET user_id = ${B} WHERE id = ${PSET}`) as Promise<void>

    it('healthy: the owner removes an exercise', async () => {
      const { removeSessionExercise } = await import('@/lib/data/postgres/slices/programs')
      expect(await removeSessionExercise(getDb(), A, EX)).toBe(true)
      expect(await exRow()).toContain('"live":false')
    })
    it('a removal: the session changes hands before the write, the exercise stays', async () => {
      const { removeSessionExercise } = await import('@/lib/data/postgres/slices/programs')
      arm.on = { op: 'update', table: schema.sessionExercises, flip: t => t.execute(sql`UPDATE program_sessions SET program_id = ${PROG_B} WHERE id = ${SESS}`) as Promise<void> }
      expect(await removeSessionExercise(getDb(), A, EX)).toBe(false)
      expect(await exRow()).toContain('"live":true')
    })
    it("another account's exercise id is refused as before", async () => {
      const { removeSessionExercise } = await import('@/lib/data/postgres/slices/programs')
      expect(await removeSessionExercise(getDb(), B, EX)).toBe(false)
      expect(await exRow()).toContain('"live":true')
    })

    it('a phase-set rename: the set changes hands before the write, nothing is renamed or replaced', async () => {
      const { updatePhaseSet } = await import('@/lib/data/postgres/slices/programs')
      const before = await setRow()
      arm.on = { op: 'update', table: schema.phaseSets, flip: flipPhaseSet }
      await expect(updatePhaseSet(getDb(), PSET, A, 'Stolen name', [])).rejects.toThrow(/Phase set/)
      expect(await setRow()).toBe(before)
    })
    it('a phase-set delete: the set changes hands before the write, it is not deleted', async () => {
      const { deletePhaseSet } = await import('@/lib/data/postgres/slices/programs')
      arm.on = { op: 'delete', table: schema.phaseSets, flip: flipPhaseSet }
      await deletePhaseSet(getDb(), PSET, A)
      expect(await dump(`SELECT count(*)::int n FROM phase_sets WHERE id = $1`, [PSET])).toBe('[{"n":1}]')
    })
    it('healthy: the owner renames and deletes a phase set', async () => {
      const { updatePhaseSet, deletePhaseSet } = await import('@/lib/data/postgres/slices/programs')
      const r = await updatePhaseSet(getDb(), PSET, A, 'Renamed 4601', [])
      expect(r.name).toBe('Renamed 4601')
      await deletePhaseSet(getDb(), PSET, A)
      expect(await dump(`SELECT count(*)::int n FROM phase_sets WHERE id = $1`, [PSET])).toBe('[{"n":0}]')
    })
  })
})
