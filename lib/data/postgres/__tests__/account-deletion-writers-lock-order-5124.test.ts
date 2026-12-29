/**
 * #5124: account writes that run several statements in one transaction, against an account deletion.
 *
 * A deletion holds the person's `users` row `FOR UPDATE` and then takes their rows table by table. A writer
 * that held one of those rows and then needed the `users` row (a foreign key to it), or a row the cascade had
 * already reached, made a cycle: Postgres ended it with 40P01, usually by stopping the deletion. Each writer
 * below now takes the account row first (`lockAccountRow`).
 *
 * Each case runs the real writer and the real `deleteAccount` on two connections. The writer is paused before
 * its first statement, then before its second, and so on; at each point the deletion is started and runs
 * until it waits or finishes. One more round has the deletion hold the account row before the writer starts,
 * for a cycle that forms inside a single statement.
 *
 * Real Postgres only (DATABASE_URL). A fresh account per round, made-up names.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomBytes, randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { todayInTz } from '@trainingai/shared/date-utils'

vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const TODAY = todayInTz(TZ)

/** Counts the statements one writer sends, and holds it before the `at`th. */
type Gate = { n: number; at: number; reached: () => void; release: Promise<void> }
const gate = new AsyncLocalStorage<Gate>()
const send = Client.prototype.query as unknown as (...args: unknown[]) => unknown
function gatedQuery(this: Client, ...args: unknown[]): unknown {
  const g = gate.getStore()
  if (!g || ++g.n !== g.at) return send.apply(this, args)
  g.reached()
  if (typeof args[args.length - 1] === 'function') { void g.release.then(() => send.apply(this, args)); return }
  return g.release.then(() => send.apply(this, args))
}

/** The Postgres code in an error's cause chain, else what it says. */
const outcome = (e: unknown): string => {
  for (let x = e, i = 0; x && typeof x === 'object' && i < 6; x = (x as { cause?: unknown }).cause, i++) {
    const c = (x as { code?: unknown }).code
    if (typeof c === 'string') return c
  }
  return e instanceof Error ? `${e.name}: ${e.message.slice(0, 60)}` : String(e)
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

type Writer = () => Promise<unknown>
/** The account to delete, and the write made against it. */
type Case = () => Promise<[string, Writer]>

describe.skipIf(!canRun)('#5124: multi-statement account writes against an account deletion', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  let repo: import('@/lib/data/repository').WorkoutRepository
  let watch: Client
  const users: string[] = []
  const full = new Map<string, { lift: string; styleId: string; programId: string; sessions: string[]; workouts: string[]; logs: string[]; mealTypeId: string }>()
  const plan = () => ({ phase: 'accumulation', phaseAction: 'stay', reasoning: 'r', confidence: 0.9, deload: false,
    estimatedSessionDurationMin: 40, weeklyVolumeContribution: {}, exercises: [{ sessionExerciseId: randomUUID(), name: 'Q5124 Full Lift', sets: 3, reps: 5, pct: 71, restSec: 180 }] })
  const libraryIds: string[] = []
  const cases: Record<string, Case> = {}

  const rows = async (text: string, values: unknown[] = []) => (await pool.query(text, values)).rows
  const insert = async (table: string, row: Record<string, unknown>) => {
    const keys = Object.keys(row)
    const [r] = await rows(
      `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(',')}) RETURNING *`,
      keys.map(k => row[k]))
    return r
  }
  const account = async () => {
    const id = randomUUID()
    users.push(id)
    await rows(`INSERT INTO users (id, email, timezone, is_active) VALUES ($1,$2,$3,true)`, [id, `q5124-${id}@example.com`, TZ])
    full.set(id, await fill(id))
    return id
  }
  /** What an account in use holds. A bare one hides a cycle: the writer then has no row the cascade can meet. */
  const fill = async (userId: string) => {
    const lift = 'Q5124 Full Lift'
    const styleId = (await insert('progression_styles', { user_id: userId, name: 'Q5124 full' })).id as string
    const programId = (await insert('programs', { user_id: userId, name: 'Q5124 full', phase_mode: 'automatic', is_active: true, started_at: new Date() })).id as string
    const sessions: string[] = [], logs: string[] = [], workouts: string[] = []
    const schedule = await insert('schedules', { program_id: programId, type: 'weekly' })
    for (const position of [0, 1]) {
      const ses = (await insert('program_sessions', { program_id: programId, name: `Day ${position}`, position })).id as string
      sessions.push(ses)
      await insert('session_exercises', { session_id: ses, exercise_name: lift, position: 0, style_id: styleId })
      await insert('schedule_days', { schedule_id: schedule.id, day_of_week: position, session_id: ses })
      await insert('session_periodization', { user_id: userId, program_session_id: ses, phase: 'accumulation', phase_started_at: hoursAgo(72),
        sessions_in_phase: 5, baseline_complete: true, prescription: JSON.stringify(plan()), prescription_status: 'auto_applied',
        prescription_generated_at: new Date(), prescription_expires_at: tomorrow() })
      const w = (await insert('workout_sessions', { user_id: userId, session_id: ses, session_name: 'Day', started_at: hoursAgo(2), completed_at: hoursAgo(1) })).id as string
      workouts.push(w)
      const l = (await insert('exercise_logs', { workout_session_id: w, exercise_name: lift, logged_at: hoursAgo(1), muscle_groups: [], estimated_1rm: 100 })).id as string
      logs.push(l)
      const set = (await insert('set_logs', { exercise_log_id: l, set_number: 1, weight_kg: 100, reps: 5 })).id as string
      await insert('workout_hr_stats', { workout_session_id: w, user_id: userId })
      await insert('set_hr_stats', { set_log_id: set, user_id: userId, workout_session_id: w, exercise_name: lift, set_number: 1 })
    }
    await insert('personal_records', { user_id: userId, exercise_name: lift, estimated_1rm: 100 })
    await insert('exercise_estimates', { user_id: userId, exercise_name: lift, estimated_1rm: 100 })
    await insert('exercise_preferences', { user_id: userId, exercise_name: lift, source: 'coach', next_load_step: 'lighter', one_shot_set_at: hoursAgo(24 * 30) })
    await insert('program_volume_targets', { program_id: programId, muscle_group: 'chest', target_sets_per_week: 1 })
    const mt = await mealType(userId, 'full', 9)
    await insert('food_logs', { user_id: userId, date: TODAY, meal_type_id: mt, food_item_id: await food(userId, 'Q5124 Full Food') })
    await insert('activity_logs', { user_id: userId, date: TODAY, title: 'full', start_time: '05:00', activity_type: 'run' })
    await insert('sleep_sessions', { user_id: userId, date: '2020-01-01', sleep_start: new Date('2020-01-01T00:00:00Z'), sleep_end: new Date('2020-01-01T07:00:00Z') })
    await insert('body_metrics', { user_id: userId, date: TODAY })
    await insert('oura_daily_derived', { user_id: userId, day: TODAY })
    return { lift, styleId, programId, sessions, workouts, logs, mealTypeId: mt }
  }
  const liftName = async (creator: string) => {
    const name = `Q5124 Lift ${randomUUID().slice(0, 8)}`
    const row = await insert('exercise_library', { name, created_by: creator })
    libraryIds.push(row.id)
    return { id: row.id as string, name }
  }
  const workout = async (userId: string, name = 'Q5124 Lift') => {
    const w = await insert('workout_sessions', { user_id: userId, session_name: 'Day', started_at: new Date() })
    const l = await insert('exercise_logs', { workout_session_id: w.id, exercise_name: name, logged_at: new Date(), muscle_groups: [], estimated_1rm: 100 })
    const s = await insert('set_logs', { exercise_log_id: l.id, set_number: 1, weight_kg: 100, reps: 5 })
    return { w: w.id as string, l: l.id as string, s: s.id as string }
  }
  const program = async (userId: string) => {
    const p = await insert('programs', { user_id: userId, name: 'Q5124', phase_mode: 'automatic', is_active: true })
    const ses = await insert('program_sessions', { program_id: p.id, name: 'Day', position: 0 })
    await insert('session_exercises', { session_id: ses.id, exercise_name: 'Q5124 Lift', position: 0 })
    return p.id as string
  }
  const mealType = async (userId: string, name: string, order = 0) =>
    (await insert('meal_types', { user_id: userId, name, sort_order: order })).id as string
  const food = async (userId: string, name = 'Q5124 Food') =>
    (await insert('food_items', { user_id: userId, name, calories: 100, source: 'manual', serving_size_g: 100 })).id as string
  const macros = { targetCalories: 1, targetProteinG: 1, targetCarbsG: 1, targetFatG: 1 }
  const planInput = (mealTypeId: string, savedMealId?: string) => ({
    name: 'Q5124', mealsPerDay: 1, ...macros, activate: true, trainingTime: null,
    variants: [{ dayType: 'training' as const, ...macros,
      meals: [{ position: 0, name: 'm', mealTypeId, savedMealId, ...macros, ingredients: [] }] }],
  })
  const phase = (primaryStyleId: string) => ({ position: 0, name: 'a', durationCycles: 1, phaseType: 'normal' as const, primaryStyleId })
  const style = async (userId: string) => (await insert('progression_styles', { user_id: userId, name: 'Q5124' })).id as string
  const message = (text: string) => ({ role: 'user', parts: [{ type: 'text', text }] })
  const hash = () => randomBytes(32).toString('hex')
  const tomorrow = () => new Date(Date.now() + 86_400_000)
  const signIn = (userId: string) =>
    repo.createNativeRefreshToken({ userId, tokenHash: hash() as never, deviceLabel: 'd', deviceId: 'device-q5124', expiresAt: tomorrow() })
  const rotate = (userId: string, id: string) =>
    repo.rotateNativeRefreshToken({ userId, id, newTokenHash: hash() as never, expiresAt: tomorrow() })
  const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString()
  const record = (id: string, h: number, type = 'Steps') =>
    ({ id, type, start: hoursAgo(h), end: hoursAgo(h - 1), value: 10, sourcePackage: 'p', modifiedAt: hoursAgo(0) }) as never

  function defineCases(mods: {
    threads: typeof import('@/lib/coach/threads')
    edits: typeof import('@/lib/workout/exercise-log-edits-core')
    rederive: typeof import('@/lib/workout/rederive-styleless-one-rm')
    merge: typeof import('@/lib/nutrition/merge-look-alike-foods')
    oura: typeof import('@/lib/data/postgres/slices/oura')
  }) {
    cases['a workout log upload'] = async () => {
      const u = await account(); const w = await workout(u)
      return [u, () => repo.logExerciseAndSets(u, { workoutSessionId: w.w, exerciseName: 'Q5124 Lift', muscleGroups: [], loggedAt: new Date() } as never, [{ setNumber: 1, weightKg: 100, reps: 5 }] as never)]
    }
    cases['an activity edit onto a deleted minute'] = async () => {
      const u = await account()
      const a = await insert('activity_logs', { user_id: u, date: TODAY, title: 'a', start_time: '07:00', activity_type: 'run' })
      await insert('activity_logs', { user_id: u, date: TODAY, title: 'b', start_time: '08:00', activity_type: 'run', deleted_at: new Date() })
      return [u, () => repo.saveActivityLog(u, { id: a.id, date: TODAY, title: 'a', startTime: '08:00', activityType: 'run' } as never, { overwrite: true })]
    }
    cases['a rename by the exercise’s creator'] = async () => {
      const u = await account(); const lift = await liftName(u); await workout(u, lift.name)
      return [u, () => repo.renameExercise(u, lift.id, `${lift.name} X`)]
    }
    cases['an admin rename, deleting someone who holds the name'] = async () => {
      const creator = await account(); const holder = await account(); const lift = await liftName(creator)
      const w = await workout(holder, lift.name)
      await insert('exercise_preferences', { user_id: holder, exercise_name: lift.name, exercise_id: lift.id, source: 'coach' })
      await insert('set_hr_stats', { set_log_id: w.s, user_id: holder, workout_session_id: w.w, exercise_name: lift.name, set_number: 1 })
      return [holder, () => repo.adminUpdateExercise({ id: lift.id, name: `${lift.name} X`, muscles: [], equipment: [] })]
    }
    cases['the lbs-to-kg fix'] = async () => {
      const u = await account(); await workout(u)
      return [u, () => repo.applyLbsToKgFix(u, ['Q5124 Lift'], '2099-01-01', TZ)]
    }
    cases['a new active meal plan'] = async () => {
      const u = await account(); const mt = await mealType(u, 'a')
      await repo.createMealPlan(u, planInput(mt))
      return [u, () => repo.createMealPlan(u, planInput(mt))]
    }
    cases['switching the active meal plan'] = async () => {
      const u = await account()
      const plan = (is_active: boolean) => insert('meal_plans', { user_id: u, name: 'p', meals_per_day: 1, is_active,
        target_calories: 1, target_protein_g: 1, target_carbs_g: 1, target_fat_g: 1 })
      const next = await plan(false); await plan(true)
      return [u, () => repo.setMealPlanActive(next.id, u, true)]
    }
    cases['replacing a meal plan’s structure'] = async () => {
      const u = await account(); const mt = await mealType(u, 'a')
      const saved = await insert('saved_meals', { user_id: u, name: 's' })
      const plan = await repo.createMealPlan(u, planInput(mt, saved.id))
      return [u, () => repo.replaceMealPlanStructure(plan.id, u, planInput(mt, saved.id))]
    }
    cases['the dietary restriction set'] = async () => {
      const u = await account()
      const ids = (await rows(`SELECT id FROM dietary_restrictions LIMIT 2`)).map(r => r.id as string)
      await repo.replaceUserDietaryRestrictions(u, [{ restrictionId: ids[0], severity: 'allergy' }])
      return [u, () => repo.replaceUserDietaryRestrictions(u, ids.map(restrictionId => ({ restrictionId, severity: 'allergy' as const })))]
    }
    cases['moving a meal type’s logs and deleting it'] = async () => {
      const u = await account(); const a = await mealType(u, 'a'); const b = await mealType(u, 'b', 1)
      await insert('food_logs', { user_id: u, date: TODAY, meal_type_id: a, food_item_id: await food(u) })
      await repo.ensureMealLoggingDay(u, TODAY)
      return [u, () => repo.reassignAndDeleteMealType(u, a, b)]
    }
    cases['reordering meal types'] = async () => {
      const u = await account(); const a = await mealType(u, 'a'); const b = await mealType(u, 'b', 1)
      return [u, () => repo.reorderMealTypes(u, [b, a])]
    }
    cases['a saved meal edit'] = async () => {
      const u = await account(); const item = await food(u); const mt = await mealType(u, 'a')
      const meal = await repo.createSavedMeal(u, 'm', [{ foodItemId: item, quantityMultiplier: 1 }], undefined, 1, undefined, [mt])
      return [u, () => repo.updateSavedMeal(meal.id, u, 'n', [{ foodItemId: item, quantityMultiplier: 2 }], 1, undefined, [mt])]
    }
    cases['a new phase set taking a deleted program’s name'] = async () => {
      const u = await account(); const s = await style(u); const p = await program(u)
      await insert('phase_sets', { user_id: u, name: 'ps', owner_program_id: p })
      await rows(`UPDATE programs SET deleted_at = now() WHERE id = $1`, [p])
      return [u, () => repo.createPhaseSet(u, 'ps', [phase(s)])]
    }
    cases['a program’s own copy of a phase set'] = async () => {
      const u = await account(); const s = await style(u); const p = await program(u)
      const first = await repo.createOwnedPhaseSetClone(u, 'Template', 'Q5124', [phase(s)])
      await rows(`UPDATE phase_sets SET owner_program_id = $1 WHERE id = $2`, [p, first.id])
      await rows(`UPDATE programs SET deleted_at = now() WHERE id = $1`, [p])
      return [u, () => repo.createOwnedPhaseSetClone(u, 'Template', 'Q5124', [phase(s)])]
    }
    cases['a phase set edit'] = async () => {
      const u = await account(); const s = await style(u)
      const set = await repo.createPhaseSet(u, 'ps', [phase(s)])
      return [u, () => repo.updatePhaseSet(set.id, u, 'ps2', [phase(s)])]
    }
    cases['replacing volume targets'] = async () => {
      const u = await account(); const p = await program(u)
      await insert('program_volume_targets', { program_id: p, muscle_group: 'chest', target_sets_per_week: 1 })
      return [u, () => repo.replaceVolumeTargets(u, p, [{ muscleGroup: 'back', targetSetsPerWeek: 2 }])]
    }
    cases['a trainer’s program assignment'] = async () => {
      const trainer = await account(); const trainee = await account()
      await insert('trainer_relationships', { trainer_id: trainer, trainee_id: trainee, status: 'accepted' })
      const s = await style(trainer)
      return [trainee, () => repo.assignProgramToTrainee(trainer, trainee, { name: 'A', sessions: [{ name: 'D', exercises: [{ exerciseName: 'Q5124 Lift', styleId: s }] }], schedule: null } as never)]
    }
    cases['a full Coach chat save'] = async () => {
      const u = await account(); const saved = await mods.threads.saveThreadState(db, u, null, [message('a')])
      return [u, () => mods.threads.saveThreadState(db, u, saved.id, [message('a2'), message('b')])]
    }
    cases['a Coach chat delta save'] = async () => {
      const u = await account(); const saved = await mods.threads.saveThreadState(db, u, null, [message('a')])
      return [u, () => mods.threads.saveThreadDelta(db, u, { threadId: saved.id, base: { revision: saved.revision, count: 1 }, length: 2, changed: [{ index: 0, message: message('a2') }], append: [message('b')] } as never)]
    }
    cases['a Health Connect batch that moves a record to another day'] = async () => {
      const u = await account()
      await repo.applyHealthConnectBatch(u, { records: [record('a', 3)], deleted: [] }, TZ)
      return [u, () => repo.applyHealthConnectBatch(u, { records: [record('a', 100)], deleted: [] }, TZ)]
    }
    cases['an Apple Health batch of deletions'] = async () => {
      const u = await account(); const id = randomUUID(); const type = 'HKQuantityTypeIdentifierStepCount'
      await repo.applyAppleHealthBatch(u, { type, deleted: [], samples: [{ id, start: hoursAgo(3), end: hoursAgo(2), value: 1, sourceBundleId: 'b', sourceName: 'n', deviceName: null, deviceModel: null }] } as never, TZ)
      return [u, () => repo.applyAppleHealthBatch(u, { type, samples: [], deleted: [id, randomUUID()] } as never, TZ)]
    }
    cases['a native health rebuild that adds a night'] = async () => {
      const u = await account()
      await repo.applyHealthConnectBatch(u, { records: [record('a', 30)], deleted: [] }, TZ)
      await repo.rebuildHealthConnect(u, TZ)
      await repo.applyHealthConnectBatch(u, { deleted: [], records: [record('b', 30), { ...(record('s', 32, 'SleepSession') as object), end: hoursAgo(25), value: 0, stages: [] } as never] }, TZ)
      return [u, () => repo.rebuildHealthConnect(u, TZ)]
    }
    cases['a repeat native sign-in'] = async () => {
      const u = await account(); await signIn(u)
      return [u, () => signIn(u)]
    }
    cases['a sign-in token rotation'] = async () => {
      const u = await account(); const t = await signIn(u)
      return [u, () => rotate(u, t.id)]
    }
    cases['a sign-in token regrant'] = async () => {
      const u = await account(); const t = await signIn(u); await rotate(u, t.id)
      return [u, () => repo.regrantNativeRefreshToken({ userId: u, id: t.id, newTokenHash: hash() as never, expiresAt: tomorrow(), graceSeconds: 600 })]
    }
    const period = (ouraId: string, sleepType: string) => ({ ouraId, day: TODAY, bedtimeStart: new Date(), bedtimeEnd: new Date(), sleepType,
      heartRate: null, hrv: null, sleepPhase30Sec: null, movement30Sec: null, sleepAlgorithmVersion: null, lowBatteryAlert: null,
      sleepAnalysisReason: null, period: 0, ringId: null }) as never
    cases['Oura Cloud sleep periods'] = async () => {
      const u = await account()
      await insert('sleep_sessions', { user_id: u, date: TODAY, sleep_start: new Date(Date.now() - 3_600_000), sleep_end: new Date(), oura_id: 'a' })
      await repo.upsertOuraCloudSleepPeriods(u, [period('a', 'long_sleep')])
      return [u, () => repo.upsertOuraCloudSleepPeriods(u, [period('a', 'sleep'), period('b', 'sleep')])]
    }
    cases['a day of daytime stress'] = async () => {
      const u = await account(); const buckets = [{ bucketMid: new Date(), level: 1 }]
      await mods.oura.replaceDaytimeStressBuckets(db, u, TODAY, buckets)
      return [u, () => mods.oura.replaceDaytimeStressBuckets(db, u, TODAY, buckets)]
    }
    cases['the ring daily summary rebuild'] = async () => {
      const u = await account(); await insert('oura_daily_summary', { user_id: u, date: TODAY })
      return [u, () => repo.replaceOuraDailySummary(u, [{ date: TODAY }] as never)]
    }
    cases['per-set heart rate recovery'] = async () => {
      const u = await account(); const w = await workout(u)
      const second = (await insert('set_logs', { exercise_log_id: w.l, set_number: 2, weight_kg: 1, reps: 1 })).id as string
      for (const [n, id] of [w.s, second].entries()) await insert('set_hr_stats', { set_log_id: id, user_id: u, workout_session_id: w.w, exercise_name: 'Q5124 Lift', set_number: n + 1 })
      const update = (setLogId: string) => ({ setLogId, hrr1Bpm: 1, restAdequate: true, drop30s: 1, drop60s: 1, drop90s: 1, drop120s: 1 })
      return [u, () => repo.writeSetHrr1(u, [update(second), update(w.s)])]
    }
    cases['deleting an exercise log'] = async () => {
      const u = await account(); const w = await workout(u)
      await insert('personal_records', { user_id: u, exercise_name: 'Q5124 Lift', estimated_1rm: 100 })
      return [u, () => mods.edits.deleteExerciseLogWithRepo(repo, u, w.l)]
    }
    cases['the styleless 1RM rewrite'] = async () => {
      const u = await account(); const a = await workout(u); const b = await workout(u)
      return [u, () => mods.rederive.applyOneRmRewrite(u, [b, a].map(x => ({ exerciseLogId: x.l, before: { estimated1rm: 100 }, after: { estimated1rm: 110, target80: 88 }, sets: [{ setLogId: x.s, intensityPct: 80 }] })) as never)]
    }
    cases['merging look-alike foods'] = async () => {
      const u = await account(); const mt = await mealType(u, 'a')
      const a = await food(u, 'Same Oats'); const b = await food(u, 'Same Oats')
      for (const item of [a, b, b]) await insert('food_logs', { user_id: u, date: TODAY, meal_type_id: mt, food_item_id: item })
      await repo.createSavedMeal(u, 'm', [{ foodItemId: a, quantityMultiplier: 1 }, { foodItemId: b, quantityMultiplier: 1 }])
      return [u, () => mods.merge.mergeLookAlikeFoods(db, u, { dryRun: false })]
    }
  }

  /** The writers the first round left out or ran against a bare account, each on a filled one. */
  function defineFullCases() {
    const on = (name: string, make: (u: string, f: NonNullable<ReturnType<typeof full.get>>) => Writer | Promise<Writer>) => {
      cases[name] = async () => { const u = await account(); return [u, await make(u, full.get(u)!)] }
      NAMES.push(name)
    }
    const current = async (u: string) => (await repo.listPrograms(u))[0]
    const expires = () => new Date(Date.now() + 86_400_000)
    const moved = () => ({ phase: 'intensification' as const, phaseStartedAt: new Date(), pendingTransition: { programPhase: true } as never })
    const baseline = async (u: string) => { await rows(`UPDATE session_periodization SET phase = 'baseline', baseline_complete = false WHERE user_id = $1`, [u]) }

    on('saving an existing program', async (u) => { const p = await current(u); return () => repo.saveProgram(u, p) })
    on('saving an existing program and voiding its plans', async (u) => { const p = await current(u); return () => repo.saveProgram(u, { ...p, name: 'Q5124 renamed' }, { voidPrescriptions: true }) })
    on('saving a new active program', async (u) => {
      const { id: _id, ...p } = await current(u)
      return () => repo.saveProgram(u, { ...p, id: '', name: 'Q5124 second', phaseSetId: undefined, sessions: [], schedule: undefined } as never)
    })
    on('a program phase move', (u, f) => () => repo.setProgramPhase(u, f.programId, 'deload', new Date(), null))
    on('a program phase move on a read', (u, f) => () => repo.setProgramPhase(u, f.programId, 'deload', new Date(), null, { read: true }))
    on('a program phase realignment', (u, f) => () => repo.realignProgramPhase(u, f.programId, moved))
    on('a program phase realignment on a read', (u, f) => () => repo.realignProgramPhase(u, f.programId, moved, { read: true }))
    on('a scheduled program move', (u, f) => () => repo.setProgramPendingTransition(u, f.programId, () => ({ programPhase: true }) as never))
    on('a phase move from one session', (u, f) => () => repo.advanceProgramPhase(u, f.sessions[0], 'intensification'))
    on('clearing a program’s plans', (u, f) => () => repo.clearProgramPrescriptions(u, f.programId))
    on('completing a baseline', async (u, f) => { await baseline(u); return () => repo.setBaselineComplete(u, f.sessions[0], {}) })
    on('recording all baseline anchors', async (u, f) => { await baseline(u); return () => repo.recordBaselineAnchors(u, f.sessions[0], {}, true) })
    on('recording some baseline anchors', async (u, f) => { await baseline(u); return () => repo.recordBaselineAnchors(u, f.sessions[0], {}, false) })
    on('reverting an adopted baseline', (u, f) => () => repo.revertAutoAdoptedBaseline(u, f.sessions[0]))
    on('deleting a program', (u, f) => () => repo.deleteProgram(u, f.programId))
    on('restoring a program', async (u, f) => { await repo.deleteProgram(u, f.programId); return () => repo.restoreProgram(u, f.programId) })
    on('repairing the phase counts', (u, f) => () => repo.reconcileSessionsInPhase(u, f.programId))
    on('a preference read that clears a spent one-shot', (u, f) => () => repo.listExercisePreferences!(u, [f.lift]))
    on('using up a lift’s one-shot', async (u, f) => {
      const at = new Date()
      await rows(`UPDATE exercise_preferences SET one_shot_set_at = $2 WHERE user_id = $1`, [u, at])
      return () => repo.consumeLiftOneShot(u, f.lift, at)
    })
    on('voiding one plan', (u, f) => () => repo.voidSessionPrescription(u, f.sessions[0]))
    on('storing a plan', (u, f) => () => repo.storePrescription(u, f.sessions[0], plan() as never, expires(), 'auto_applied'))
    on('storing a generated plan', (u, f) => () => repo.storePrescriptionForCurrentPreferences!(u, f.sessions[0], plan() as never, expires(), 'auto_applied', undefined,
      { names: [f.lift], weekStart: TODAY, stamp: 'moved', finalize: p => p, restate: () => plan() as never }))
    on('leaving a deload', async (u, f) => {
      await rows(`UPDATE session_periodization SET phase = 'deload' WHERE user_id = $1`, [u])
      return () => repo.exitDeload(u, f.sessions[0], 'accumulation', new Date())
    })
    on('advancing one session’s phase', (u, f) => () => repo.advancePhase(u, f.sessions[0], 'intensification'))
    on('storing a pending move', (u, f) => () => repo.storePendingTransition(u, f.sessions[0], null))
    on('counting a finished workout', (u, f) => () => repo.incrementSessionsInPhase(u, f.sessions[0], f.workouts[0]))
    on('the last-session flag', (u, f) => () => repo.setLastSessionRanPrescription(u, f.sessions[0], true, new Date()))
    on('a plan’s status', (u, f) => () => repo.updatePrescriptionStatus(u, f.sessions[0], 'consumed'))
    on('a plan’s cached exercises', (u, f) => () => repo.updatePrescriptionExercisesCache(u, f.sessions[0], plan() as never))
    on('replacing an unchanged plan', async (u, f) => {
      const before = (await rows(`SELECT prescription FROM session_periodization WHERE program_session_id = $1`, [f.sessions[0]]))[0].prescription
      return () => repo.replacePrescriptionIfUnchanged!(u, f.sessions[0], before, plan() as never)
    })
    on('a program’s phase settings', (u, f) => () => repo.updateProgramPhaseSettings(f.programId, u, { phaseMode: 'automatic', sessionsPerCycle: 4 }))
    on('recalibrating the cycle anchor', (u, f) => () => repo.autoRecalibrateCycleAnchor(u, f.programId))
    on('confirming an early deload', (u, f) => () => repo.confirmEarlyDeload(u, f.programId, TODAY, TZ))
    on('a new personal record', (u, f) => () => repo.upsertPersonalRecordIfBetter(u, f.lift, 200, new Date(), f.logs[0]))
    on('a first personal record', (u) => () => repo.upsertPersonalRecordIfBetter(u, 'Q5124 other', 50, new Date()))
    on('a friend request', async (u) => { const other = await account(); return () => repo.sendFriendRequest(u, `q5124-${other}@example.com`) })
    cases['a friend request to the account being deleted'] = async () => {
      const u = await account(); const other = await account()
      return [u, () => repo.sendFriendRequest(other, `q5124-${u}@example.com`)]
    }
    NAMES.push('a friend request to the account being deleted')
    on('declining a friend request', async (u) => {
      const other = await account(); const r = await insert('friendships', { requester_id: other, addressee_id: u, status: 'pending' })
      return () => repo.declineFriendRequest(r.id, u)
    })
    on('removing a friend', async (u) => {
      const other = await account(); const r = await insert('friendships', { requester_id: other, addressee_id: u, status: 'accepted' })
      return () => repo.removeFriend(r.id, u)
    })
    // #4877. A pair's links are up to four rows: trainer and programs, each way.
    const linked = async (u: string, status = 'accepted') => {
      const other = await account()
      await insert('friendships', { requester_id: u, addressee_id: other, status: 'accepted' })
      const link = async (from: string, to: string, kind: string) =>
        (await insert('trainer_relationships', { trainer_id: from, trainee_id: to, status, kind })).id as string
      return { other, link }
    }
    // The programs row first, so the cascade reaches it before the row the writer updates first.
    on('ending an accepted trainer link that has a programs link beside it', async (u) => {
      const { other, link } = await linked(u)
      await link(u, other, 'programs'); const id = await link(u, other, 'trainer')
      return () => repo.revokeTrainerRelationship(id, u)
    })
    on('ending an accepted trainer link, by the trainee', async (u) => {
      const { other, link } = await linked(u)
      await link(other, u, 'programs'); const id = await link(other, u, 'trainer')
      return () => repo.revokeTrainerRelationship(id, u)
    })
    // The one who sent the friend request removes the friend, and the other account is deleted.
    for (const [name, deleted] of [['removing a friend you added, with programs links both ways', 'other'], ['removing a friend you added, while you are deleted', 'self']] as const) {
      cases[name] = async () => {
        const u = await account(); const { other, link } = await linked(u)
        await link(u, other, 'programs'); await link(other, u, 'programs')
        const [f] = await rows('SELECT id FROM friendships WHERE requester_id = $1 AND addressee_id = $2', [u, other])
        return [deleted === 'other' ? other : u, () => repo.removeFriend(f.id, u)]
      }
      NAMES.push(name)
    }
    on('ending a programs link', async (u) => {
      const { other, link } = await linked(u)
      const id = await link(other, u, 'programs')
      return () => repo.revokeProgramLink(id, u)
    })
    on('asking a friend to accept programs', async (u) => { const { other } = await linked(u); return () => repo.requestProgramLink(u, other) })
    on('accepting a programs request', async (u) => {
      const { other, link } = await linked(u, 'pending')
      const id = await link(other, u, 'programs')
      return () => repo.acceptProgramLink(id, u)
    })
    for (const [name, deleted] of [['a program sent through a programs link, to the account deleted', 'receiver'], ['a program sent through a programs link, by the account deleted', 'sender']] as const) {
      cases[name] = async () => {
        const sender = await account(); const { other: receiver, link } = await linked(sender)
        await link(sender, receiver, 'programs')
        const s = await style(sender)
        return [deleted === 'sender' ? sender : receiver, () => repo.assignProgramToTrainee(sender, receiver, { name: 'A', sessions: [{ name: 'D', exercises: [{ exerciseName: 'Q5124 Lift', styleId: s }] }], schedule: null } as never)]
      }
      NAMES.push(name)
    }
    on('a trainee request', async (u) => { const other = await account(); return () => repo.requestTrainee(u, `q5124-${other}@example.com`) })
    on('a partial night', async (u) => {
      const id = (await rows(`SELECT id FROM sleep_sessions WHERE user_id = $1`, [u]))[0].id as string
      return () => repo.setPartialNight(u, id, new Date('2020-01-01T03:00:00Z'))
    })
    on('deleting a manual night', async (u) => {
      const id = (await rows(`UPDATE sleep_sessions SET manual_entry = true WHERE user_id = $1 RETURNING id`, [u]))[0].id as string
      return () => repo.deleteManualSleepNight(u, id)
    })
    on('a water log', (u) => () => repo.incrementWaterLogOnce(u, TODAY, 250, randomUUID()))
    // #5238: the step write updates the day row a second time, which re-checks its key to the account. The day
    // is one that already has a row: inserting a new one locks the account first and hides the cycle.
    on('a step import', (u) => () => repo.upsertBodyMetrics(u, [{ date: TODAY, steps: 4000 }], 'health_connect'))
    on('a preference save', (u) => () => repo.updateUserPreferences(u, { restTimerSound: false }))
    const panel = { collectedOn: TODAY, datePrecision: 'day', labName: null, source: 'manual', analytes: [{ analyteKey: 'q', label: 'Q', unit: 'u', valueNum: 1, valueOperator: null, refLow: null, refHigh: null, flagText: null }] }
    on('a new blood panel', (u) => () => repo.saveBloodPanel(u, panel as never))
    on('an existing blood panel', async (u) => { const p = await repo.saveBloodPanel(u, panel as never); return () => repo.saveBloodPanel(u, { ...panel, id: p.id } as never) })
    const dexa = { scannedOn: TODAY, providerScanId: 'q5124', regions: [] }
    on('a repeated DEXA scan', async (u) => { await repo.saveDexaScan(u, dexa as never); return () => repo.saveDexaScan(u, dexa as never) })
    on('deleting a saved meal', async (u) => {
      const meal = await repo.createSavedMeal(u, 'm', [{ foodItemId: await food(u), quantityMultiplier: 1 }])
      return () => repo.deleteSavedMeal(meal.id, u)
    })
    on('setting a meal’s status', async (u) => { const empty = await mealType(u, 'empty', 8); return () => repo.setMealLoggingStatus(u, TODAY, empty, true, randomUUID()) })
    on('opening a day’s meal statuses', (u) => () => repo.ensureMealLoggingDay(u, TODAY))
    on('saving a progression style', async (u, f) => {
      const style = (await repo.listProgressionStyles(u)).find(x => x.id === f.styleId)!
      return () => repo.saveProgressionStyle(u, style)
    })
    cases['editing an exercise log'] = async () => {
      const u = await account(); const f = full.get(u)!
      const edits = await import('@/lib/workout/exercise-log-edits-core')
      return [u, () => edits.editExerciseLogWithRepo(repo, u, { exerciseLogId: f.logs[0], weights: [90, 90], reps: [5, 5] })]
    }
    NAMES.push('editing an exercise log')
    on('the heart-rate prune', async (u) => {
      // A workout old enough to be pruned, with a density verdict still to be stored before its readings go.
      const start = new Date(Date.now() - 500 * 86_400_000)
      const w = (await insert('workout_sessions', { user_id: u, session_name: 'old', started_at: start, completed_at: new Date(+start + 3_600_000) })).id as string
      await insert('workout_hr_stats', { workout_session_id: w, user_id: u })
      for (let m = 0; m < 5; m++) await insert('oura_heartrate', { user_id: u, timestamp: new Date(+start + m * 60_000), bpm: 90, source: 'ble' })
      const { pruneHeartrate } = await import('@/lib/data/postgres/slices/oura')
      return () => pruneHeartrate(db)
    })
    on('deleting a workout', async (u, f) => {
      const { deleteWorkoutSession } = await import('@/lib/workout/delete-session')
      return () => deleteWorkoutSession(u, f.workouts[0])
    })
  }

  const NAMES = [
    'a workout log upload', 'an activity edit onto a deleted minute', 'a rename by the exercise’s creator',
    'an admin rename, deleting someone who holds the name', 'the lbs-to-kg fix', 'a new active meal plan',
    'switching the active meal plan', 'replacing a meal plan’s structure', 'the dietary restriction set',
    'moving a meal type’s logs and deleting it', 'reordering meal types', 'a saved meal edit',
    'a new phase set taking a deleted program’s name', 'a program’s own copy of a phase set', 'a phase set edit',
    'replacing volume targets', 'a trainer’s program assignment', 'a full Coach chat save', 'a Coach chat delta save',
    'a Health Connect batch that moves a record to another day', 'an Apple Health batch of deletions',
    'a native health rebuild that adds a night', 'a repeat native sign-in', 'a sign-in token rotation',
    'a sign-in token regrant', 'Oura Cloud sleep periods', 'a day of daytime stress', 'the ring daily summary rebuild',
    'per-set heart rate recovery', 'deleting an exercise log', 'the styleless 1RM rewrite', 'merging look-alike foods',
  ]
  defineFullCases()

  it('has a case for every name listed', () => {
    expect(Object.keys(cases).sort()).toEqual([...NAMES].sort())
  })

  /** Waits until some statement on this database is queued on a lock, or `done` says there is no need. */
  async function untilBlocked(done: () => boolean) {
    for (let i = 0; i < 300 && !done(); i++) {
      const { rows: [r] } = await watch.query(
        `SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)
      if (r.n > 0) return
      await sleep(10)
    }
  }

  /** The writer held before statement `at`, with `other` started against it. Null when it has fewer statements. */
  async function meet(write: Writer, at: number, other: Writer) {
    let reached!: () => void, release!: () => void
    const atGate = new Promise<true>(r => { reached = () => r(true) })
    const g: Gate = { n: 0, at, reached: () => reached(), release: new Promise<void>(r => { release = r }) }
    const first = gate.run(g, write).then(() => 'ok', outcome)
    if (!await Promise.race([atGate, first.then(() => false)])) return null
    let settled = false
    const second = other().then(() => 'ok', outcome).finally(() => { settled = true })
    await untilBlocked(() => settled)
    release()
    return Promise.all([first, second])
  }

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    db = client.getDb()
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    defineCases({
      threads: await import('@/lib/coach/threads'),
      edits: await import('@/lib/workout/exercise-log-edits-core'),
      rederive: await import('@/lib/workout/rederive-styleless-one-rm'),
      merge: await import('@/lib/nutrition/merge-look-alike-foods'),
      oura: await import('@/lib/data/postgres/slices/oura'),
    })
    watch = new Client({ connectionString: process.env.DATABASE_URL })
    await watch.connect()
    Client.prototype.query = gatedQuery as never
  }, 60_000)

  afterAll(async () => {
    if (!canRun) return
    Client.prototype.query = send as never
    await watch?.end()
    for (const id of users) await repo.deleteAccount(id)
    await pool.query(`DELETE FROM exercise_library WHERE id = ANY($1::uuid[])`, [libraryIds])
  }, 60_000)

  it.each(NAMES)('%s never deadlocks with the deletion, which succeeds', async name => {
    const failures: string[] = []
    for (let at = 1; at < 80; at++) {
      const [victim, write] = await cases[name]()
      const met = await meet(write, at, async () => {
        if (!(await repo.deleteAccount(victim)).deleted) throw new Error('not deleted')
      })
      if (!met) break
      const [wrote, deleted] = met
      if (deleted !== 'ok' || wrote === '40P01' || wrote === '55P03') failures.push(`before statement ${at}: writer ${wrote}, deletion ${deleted}`)
    }

    // The deletion holds the account row first, as `slices/account-deletion.ts` does, then cascades.
    const [victim, write] = await cases[name]()
    const deletion = await pool.connect()
    try {
      await deletion.query('BEGIN')
      await deletion.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [victim])
      let settled = false
      const written = write().then(() => 'ok', outcome).finally(() => { settled = true })
      await untilBlocked(() => settled)
      const deleted = await deletion.query('SET CONSTRAINTS ALL DEFERRED')
        .then(() => deletion.query('DELETE FROM users WHERE id = $1', [victim]))
        .then(() => deletion.query('COMMIT'))
        .then(() => 'ok', outcome)
      await deletion.query('ROLLBACK')
      const wrote = await written
      if (deleted !== 'ok' || wrote === '40P01' || wrote === '55P03') failures.push(`deletion first: writer ${wrote}, deletion ${deleted}`)
    } finally {
      deletion.release()
    }

    expect(failures).toEqual([])
  }, 120_000)

  it('two meal type reorders in opposite orders both succeed', async () => {
    for (let at = 1; at < 80; at++) {
      const u = await account(); const a = await mealType(u, 'a'); const b = await mealType(u, 'b', 1)
      const met = await meet(() => repo.reorderMealTypes(u, [b, a]), at, () => repo.reorderMealTypes(u, [a, b]))
      if (!met) break
      expect(met, `second reorder started before statement ${at}`).toEqual(['ok', 'ok'])
    }
  }, 120_000)

  it.each(NAMES)('%s and a preference save at the same moment both succeed', async name => {
    // The preference save takes the account row `FOR UPDATE`, the one ordinary write the account lock waits on.
    for (let at = 1; at < 80; at++) {
      const [userId, write] = await cases[name]()
      const met = await meet(write, at, () => repo.updateUserPreferences(userId, { restTimerSound: false }))
      if (!met) break
      expect(met, `preference save started before statement ${at}`).toEqual(['ok', 'ok'])
    }
  }, 120_000)
})
