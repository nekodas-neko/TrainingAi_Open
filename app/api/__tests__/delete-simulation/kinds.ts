/**
 * Every kind of thing the apps can delete, and how each is made, deleted, written to late, undone
 * and made again (#5197, simulation 5). Weigh-ins, body measurements, mood logs and check-ins have no
 * delete on any route or upload domain, so they are not here. A Google Calendar event is only ever
 * created, and Trials day notes are kept on the phone and never sent.
 */
import { dateStrMidnightInTz, shiftDateStr } from '@trainingai/shared/date-utils'
import { mergeLookAlikeFoods } from '@/lib/nutrition/merge-look-alike-foods'
import { TZ, type Account, type Answer, type Kind, type Thing } from './sim'

const uuid = () => crypto.randomUUID()
const at = (day: string, hour: number) => dateStrMidnightInTz(day, TZ).getTime() + hour * 3600_000
const iso = (ms: number) => new Date(ms).toISOString()
const must = (answer: Answer, what: string) => {
  if (!answer.accepted) throw new Error(`${what}: ${answer.status} ${answer.error}`)
  return answer
}
const count = async (a: Account, sql: string, params: unknown[]) =>
  Number((await a.env.pool.query(sql, params)).rows[0].n)
/** Rows of one table that are still live, by id. */
const liveIn = (table: string) => (a: Account, ids: unknown[]) =>
  count(a, `SELECT COUNT(*) AS n FROM ${table} WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL`, [ids])

// ── Workouts ────────────────────────────────────────────────────────────────

interface Log { id: string; exercise: string; setIds: string[]; weights: number[] }

const newLog = (exercise: string, weights: number[]): Log =>
  ({ id: uuid(), exercise, weights, setIds: weights.map(() => uuid()) })

/** Each workout starts in its own minute, the same one however often it is sent: two at one instant
 *  have no "latest" of the two. */
const starts = new Map<string, number>()
function startOf(workoutSessionId: string, day: string) {
  if (!starts.has(workoutSessionId)) starts.set(workoutSessionId, at(day, 7) + starts.size % 180 * 60_000)
  return starts.get(workoutSessionId)!
}

function logPayload(a: Account, workoutSessionId: string, log: Log, editedAt: number, sessionId = a.program.dayA, sessionName = 'Day A', day = a.today) {
  return {
    sessionName, sessionId, workoutSessionId, exerciseLogId: log.id, setLogIds: log.setIds,
    exercise: log.exercise, weights: log.weights, sets: log.weights.length, reps: log.weights.map(() => 5),
    localDate: day, workoutStartedAt: startOf(workoutSessionId, day), editedAt,
  }
}

const logExercise = async (a: Account, workout: string, log: Log, sessionId?: string, sessionName?: string) =>
  must(await a.push('workout_log', logPayload(a, workout, log, a.tick(), sessionId, sessionName)), `log ${log.exercise}`)

const finish = async (a: Account, workoutSessionId: string) =>
  must(await a.push('complete_workout', { workoutSessionId, completedAtMs: at(a.today, 11) }), 'finish')

async function workout(a: Account, logs: Log[], sessionId = a.program.dayA, sessionName = 'Day A') {
  const id = uuid()
  for (const log of logs) await logExercise(a, id, log, sessionId, sessionName)
  await finish(a, id)
  return id
}

const workoutLive = (a: Account, workoutId: unknown) => count(a,
  `SELECT (SELECT COUNT(*) FROM workout_sessions WHERE id = $1 AND deleted_at IS NULL)
        + (SELECT COUNT(*) FROM exercise_logs WHERE workout_session_id = $1 AND deleted_at IS NULL)
        + (SELECT COUNT(*) FROM set_logs sl JOIN exercise_logs el ON el.id = sl.exercise_log_id
            WHERE el.workout_session_id = $1 AND sl.deleted_at IS NULL) AS n`, [workoutId])

const exerciseLive = (a: Account, logId: unknown) => count(a,
  `SELECT (SELECT COUNT(*) FROM exercise_logs WHERE id = $1 AND deleted_at IS NULL)
        + (SELECT COUNT(*) FROM set_logs WHERE exercise_log_id = $1 AND deleted_at IS NULL) AS n`, [logId])

const removeExercise = (a: Account, exerciseLogId: unknown, phone: 0 | 1) => phone === 0
  ? a.push('exercise_log_delete', { exerciseLogId, editedAt: a.now() })
  : a.call('DELETE', 'workout-entry', { body: { exerciseLogId } })

const editSets = (a: Account, exerciseLogId: string, weights: number[], editedAt: number) =>
  a.push('exercise_log_edit', { exerciseLogId, weights, reps: weights.map(() => 5), editedAt })

const WORKOUT_READS = ['dayLog', 'calendar', 'streak', 'records', 'week', 'muscleSets', 'year', 'history', 'weights', 'progress', 'workoutData', 'timeline', 'pull'] as const

const workoutKind: Kind = {
  name: 'workout',
  reads: [...WORKOUT_READS, 'achievements'],
  make: async a => {
    const logs = [newLog('Made-up Press', [61.5, 62.5]), newLog('Made-up Row', [63.5])]
    const id = await workout(a, logs)
    return { markers: [id, ...logs.map(l => l.id)], id, logs }
  },
  remove: (a, t, phone) => phone === 0
    ? a.push('workout_session_delete', { workoutSessionId: t.id })
    : a.call('DELETE', 'workout-sessions', { body: { workoutSessionId: t.id } }),
  late: [
    {
      name: 'a new exercise into it',
      send: (a, t, when) => {
        t.extra = newLog('Made-up Extra', [27.5])
        return a.push('workout_log', logPayload(a, t.id as string, t.extra as Log, when))
      },
      adds: t => (t.extra as Log).id,
    },
    { name: 'one of its exercises sent again', send: (a, t, when) => a.push('workout_log', logPayload(a, t.id as string, (t.logs as Log[])[0], when)) },
    { name: 'an edit of its sets', send: (a, t, when) => editSets(a, (t.logs as Log[])[0].id, [64.5, 65.5], when) },
    { name: 'its rating', send: (a, t) => a.push('session_rpe', { workoutSessionId: t.id, sessionRpe: 7 }) },
    { name: 'its finish sent again', send: (a, t) => a.push('complete_workout', { workoutSessionId: t.id, completedAtMs: at(a.today, 11) }) },
  ],
  live: (a, t) => workoutLive(a, t.id),
  remake: async a => {
    const logs = [newLog('Made-up Press', [56.5])]
    const id = await workout(a, logs)
    return { markers: [id, logs[0].id] }
  },
}

const exerciseKind: Kind = {
  name: 'exercise',
  reads: [...WORKOUT_READS],
  prepare: async a => {
    const workoutId = await workout(a, [newLog('Made-up Press', [41.5])])
    return { markers: [], workoutId }
  },
  make: async (a, p) => {
    const log = newLog('Made-up Row', [71.5, 72.5])
    await logExercise(a, p.workoutId as string, log)
    return { markers: [log.id], log }
  },
  remove: (a, t, phone) => removeExercise(a, (t.log as Log).id, phone),
  late: [
    { name: 'the exercise sent again', send: (a, t, when) => a.push('workout_log', logPayload(a, t.workoutId as string, t.log as Log, when)) },
    { name: 'an edit of its sets', send: (a, t, when) => editSets(a, (t.log as Log).id, [73.5], when) },
  ],
  live: (a, t) => exerciseLive(a, (t.log as Log).id),
  remake: async (a, t) => {
    const log = newLog('Made-up Row', [46.5])
    await logExercise(a, t.workoutId as string, log)
    return { markers: [log.id] }
  },
}

const onlyExerciseKind: Kind = {
  name: 'only exercise of a workout',
  reads: [...WORKOUT_READS],
  make: async a => {
    const log = newLog('Made-up Row', [74.5])
    const workoutId = await workout(a, [log])
    return { markers: [log.id], log, workoutId }
  },
  remove: (a, t, phone) => removeExercise(a, (t.log as Log).id, phone),
  late: [
    { name: 'the exercise sent again', send: (a, t, when) => a.push('workout_log', logPayload(a, t.workoutId as string, t.log as Log, when)) },
    { name: 'the workout’s finish sent again', send: (a, t) => a.push('complete_workout', { workoutSessionId: t.workoutId, completedAtMs: at(a.today, 11) }) },
    {
      name: 'another exercise into the workout',
      send: (a, t, when) => {
        t.extra = newLog('Made-up Extra', [28.5])
        return a.push('workout_log', logPayload(a, t.workoutId as string, t.extra as Log, when))
      },
      adds: t => (t.extra as Log).id,
    },
  ],
  live: (a, t) => exerciseLive(a, (t.log as Log).id),
}

/** A third set of a finished exercise, taken off again by an edit: the only way a set is deleted. */
const setKind: Kind = {
  name: 'set',
  reads: ['dayLog', 'records', 'week', 'muscleSets', 'year', 'history', 'weights', 'pull'],
  prepare: async a => {
    const log = newLog('Made-up Press', [31.5, 32.5])
    const workoutId = await workout(a, [log])
    return { markers: [], log, workoutId }
  },
  make: async (a, p) => {
    const log = p.log as Log
    must(await editSets(a, log.id, [31.5, 32.5, 33.25], a.tick()), 'add the set')
    return { markers: ['33.25'] }
  },
  remove: (a, t) => editSets(a, (t.log as Log).id, [31.5, 32.5], a.now()),
  late: [
    {
      name: 'the three sets sent again',
      send: (a, t, when) => {
        // Decided after the delete this would be the person adding the set back, so it is always older.
        const older = Math.min(when, a.now() - 3600_000)
        return editSets(a, (t.log as Log).id, [31.5, 32.5, 33.25], older)
      },
    },
  ],
  live: (a, t) => count(a, `SELECT COUNT(*) AS n FROM set_logs WHERE exercise_log_id = $1 AND set_number > 2 AND deleted_at IS NULL`, [(t.log as Log).id]),
}

// ── Programs ────────────────────────────────────────────────────────────────

interface SavedProgram { id: string; name: string; updatedAt: string; sessions: { id: string; name: string; position: number; exercises: { id: string; exerciseName: string }[] }[] }

async function programs(a: Account): Promise<SavedProgram[]> {
  return must(await a.call('GET', 'workout-templates'), 'programs').body.programs as SavedProgram[]
}

const sessionBody = (a: Account, name: string, position: number, lift: string) => ({
  id: uuid(), name, position,
  exercises: [{ id: uuid(), exerciseName: lift, position: 0, muscleGroups: ['chest'], styleId: a.styleId }],
})

async function saveProgram(a: Account, program: Record<string, unknown>): Promise<SavedProgram> {
  const answer = must(await a.call('POST', 'workout-templates', { body: { program } }), 'save program')
  return answer.body.program as SavedProgram
}

const programLive = (a: Account, id: unknown) => count(a, `SELECT COUNT(*) AS n FROM programs WHERE id = $1 AND deleted_at IS NULL`, [id])

/** A whole program with one workout trained in it. History keeps the workout; the program goes. */
function programKind(name: string, isActive: boolean): Kind {
  const title = `Marker plan ${isActive ? 'active' : 'idle'}`
  const make = async (a: Account, lift: string) => {
    const sessions = [sessionBody(a, 'Day M', 0, lift), sessionBody(a, 'Day N', 1, 'Made-up Spare')]
    const saved = await saveProgram(a, { name: title, isActive, sessions })
    return saved
  }
  return {
    name,
    reads: ['programs', 'workoutData'],
    keeps: ['dayLog', 'calendar', 'records', 'history', 'year'],
    compare: 'markers',
    make: async a => {
      const saved = await make(a, 'Made-up Press')
      const log = newLog('Made-up Press', [isActive ? 36.5 : 37.5])
      await workout(a, [log], saved.sessions[0].id, 'Day M')
      return { markers: [saved.id, saved.sessions[0].id, title], saved }
    },
    // A session taken off before the delete stays off after Undo (rule 4).
    apart: async (a, t) => {
      const saved = t.saved as SavedProgram
      t.saved = await saveProgram(a, { ...saved, sessions: saved.sessions.filter(s => s.name !== 'Day N'), updatedAt: undefined })
    },
    remove: (a, t) => a.call('DELETE', 'workout-templates', { body: { id: (t.saved as SavedProgram).id } }),
    undo: (a, t) => a.call('POST', 'workout-templates/restore', { body: { id: (t.saved as SavedProgram).id } }),
    late: [
      { name: 'a save of it from the other phone', send: (a, t) => a.call('POST', 'workout-templates', { body: { program: { ...(t.saved as SavedProgram), name: `${title} edited`, updatedAt: undefined } } }) },
    ],
    live: (a, t) => programLive(a, (t.saved as SavedProgram).id),
    remake: async a => {
      const saved = await make(a, 'Made-up Press')
      return { markers: [saved.id, title] }
    },
  }
}

/** A workout trained under a program that was deleted while the phone still held the upload. */
const lateProgramWorkoutKind: Kind = {
  name: 'a deleted program’s held workout',
  reads: ['programs', 'workoutData'],
  keeps: ['dayLog'],
  compare: 'markers',
  make: async a => {
    const saved = await saveProgram(a, { name: 'Marker plan held', isActive: false, sessions: [sessionBody(a, 'Day H', 0, 'Made-up Press')] })
    return { markers: [saved.id, 'Marker plan held'], saved }
  },
  remove: (a, t) => a.call('DELETE', 'workout-templates', { body: { id: (t.saved as SavedProgram).id } }),
  undo: (a, t) => a.call('POST', 'workout-templates/restore', { body: { id: (t.saved as SavedProgram).id } }),
  late: [
    {
      name: 'a workout of it',
      send: (a, t, when) => {
        t.log = newLog('Made-up Press', [38.5])
        t.workoutId = uuid()
        return a.push('workout_log', logPayload(a, t.workoutId as string, t.log as Log, when, (t.saved as SavedProgram).sessions[0].id, 'Day H'))
      },
      adds: t => (t.log as Log).id,
    },
  ],
  live: (a, t) => programLive(a, (t.saved as SavedProgram).id),
}

const receivedProgramKind: Kind = {
  name: 'received program',
  reads: ['programs', 'workoutData'],
  compare: 'markers',
  prepare: async a => {
    const trainer = await a.env.pool.query(
      `INSERT INTO users (id, email, password_hash, is_active, timezone) VALUES (gen_random_uuid(), $1, 'x', true, $2) RETURNING id`,
      [`delete-sim-trainer-${uuid()}@example.com`, TZ])
    const trainerId = trainer.rows[0].id as string
    a.others.push(trainerId)
    await a.env.pool.query(`INSERT INTO trainer_relationships (trainer_id, trainee_id, status) VALUES ($1, $2, 'accepted')`, [trainerId, a.userId])
    return { markers: [], trainerId }
  },
  make: async (a, p) => {
    const assign = () => a.env.repo.assignProgramToTrainee(p.trainerId as string, a.userId, {
      name: 'Marker plan received', sessions: [{ name: 'Day T', position: 0, exercises: [{ exerciseName: 'Made-up Press', muscleGroups: [] }] }],
    } as never)
    const { program } = await assign()
    return { markers: [program.id, 'Marker plan received'], id: program.id, assign }
  },
  remove: (a, t) => a.call('DELETE', 'workout-templates', { body: { id: t.id } }),
  undo: (a, t) => a.call('POST', 'workout-templates/restore', { body: { id: t.id } }),
  live: (a, t) => programLive(a, t.id),
  remake: async (_a, t) => {
    const { program } = await (t.assign as () => Promise<{ program: { id: string } }>)()
    return { markers: [program.id, 'Marker plan received'] }
  },
}

/** A session, or one lift, taken off the program every account starts with. */
function programPartKind(name: 'program session' | 'program lift'): Kind {
  const lift = name === 'program session' ? 'Made-up Marker Squat' : 'Made-up Marker Curl'
  const base = async (a: Account) => (await programs(a)).find(p => p.id === a.program.id)!
  const without = (program: SavedProgram, t: Thing) => ({
    ...program,
    sessions: name === 'program session'
      ? program.sessions.filter(s => s.id !== t.sessionId)
      : program.sessions.map(s => ({ ...s, exercises: s.exercises.filter(e => e.id !== t.liftId) })),
  })
  const add = async (a: Account) => {
    const program = await base(a)
    const session = sessionBody(a, 'Day P', program.sessions.length, lift)
    const extra = sessionBody(a, 'unused', 0, lift).exercises[0]
    const sessions = name === 'program session'
      ? [...program.sessions, session]
      : program.sessions.map(s => (s.id === a.program.dayB ? { ...s, exercises: [...s.exercises, { ...extra, position: s.exercises.length }] } : s))
    const saved = await saveProgram(a, { ...program, sessions, updatedAt: undefined })
    const sessionId = name === 'program session' ? session.id : a.program.dayB
    const liftId = name === 'program session' ? session.exercises[0].id : extra.id
    return { markers: name === 'program session' ? [sessionId, liftId, lift] : [liftId, lift], sessionId, liftId, saved }
  }
  return {
    name,
    reads: ['programs', 'workoutData'],
    compare: 'markers',
    make: add,
    remove: async (a, t) => a.call('POST', 'workout-templates', { body: { program: { ...without(await base(a), t), updatedAt: undefined } } }),
    late: [
      // What the other phone holds: the program before the delete, with the version it read.
      { name: 'a save made from the old copy', send: (a, t) => { const old = t.saved as SavedProgram; return a.call('POST', 'workout-templates', { body: { program: { ...old, updatedAt: undefined }, editedFrom: old.updatedAt } }) } },
      {
        name: 'a check-in answer for the deleted lift',
        send: async (a, t) => {
          const review = await a.call('GET', 'weekly-checkin', { query: '' })
          const weekStart = (review.body.weekStart ?? (review.body.review as { weekStart?: string } | undefined)?.weekStart ?? '2025-03-10') as string
          return a.call('POST', 'weekly-checkin/save', { body: { weekStart, lifts: [{ sessionExerciseId: t.liftId, answer: 'right' }], pain: null, swap: null, daysOff: null, shorterSessionMin: null } })
        },
      },
    ],
    live: (a, t) => name === 'program session'
      ? liveIn('program_sessions')(a, [t.sessionId])
      : liveIn('session_exercises')(a, [t.liftId]),
    remake: add,
  }
}

const phaseSetKind: Kind = {
  name: 'phase set',
  reads: ['phaseSets', 'programs'],
  make: async a => {
    const body = { name: 'Marker phases', phases: [{ name: 'Marker block', durationCycles: 4, phaseType: 'normal', primaryStyleId: a.styleId }] }
    const made = must(await a.call('POST', 'phase-sets', { body }), 'phase set').body.phaseSet as { id: string }
    return { markers: [made.id, 'Marker phases'], id: made.id, body }
  },
  remove: (a, t) => a.call('DELETE', 'phase-sets/[id]', { id: t.id as string }),
  late: [{ name: 'an edit of it', send: (a, t) => a.call('PUT', 'phase-sets/[id]', { id: t.id as string, body: t.body }) }],
  live: (a, t) => count(a, `SELECT COUNT(*) AS n FROM phase_sets WHERE id = $1`, [t.id]),
  remake: async (a, t) => {
    const made = must(await a.call('POST', 'phase-sets', { body: t.body }), 'phase set again').body.phaseSet as { id: string }
    return { markers: [made.id, 'Marker phases'] }
  },
}

const styleKind: Kind = {
  name: 'progression style',
  reads: ['styles', 'programs'],
  make: async a => {
    const style = { name: 'Marker style', sets: [{ setNumber: 1, pct: 71, reps: 7, restSec: 90, useFor1rm: true }] }
    const made = must(await a.call('POST', 'progression-styles', { body: { style } }), 'style').body.style as { id: string }
    return { markers: [made.id, 'Marker style'], id: made.id, style }
  },
  remove: (a, t) => a.call('DELETE', 'progression-styles', { body: { id: t.id } }),
  late: [{ name: 'an edit of it', send: (a, t) => a.call('POST', 'progression-styles', { body: { style: { ...(t.style as object), id: t.id } } }) }],
  live: (a, t) => count(a, `SELECT COUNT(*) AS n FROM progression_styles WHERE id = $1`, [t.id]),
  remake: async (a, t) => {
    const made = must(await a.call('POST', 'progression-styles', { body: { style: t.style } }), 'style again').body.style as { id: string }
    return { markers: [made.id, 'Marker style'] }
  },
}

// ── Food ────────────────────────────────────────────────────────────────────

const FOOD_READS = ['foodLogs', 'nutritionWeek', 'energy', 'countedDays', 'timeline', 'body', 'pull'] as const

interface FoodLogRow { id: string; mealTypeId: string; quantity: number; foodId: string }

const foodLogPayload = (a: Account, row: FoodLogRow, editedAt: number) => ({
  id: row.id, mealTypeId: row.mealTypeId, foodItemId: row.foodId, quantityMultiplier: row.quantity,
  loggedAt: iso(at(a.today, 12)), editedAt,
})
const logFood = (a: Account, row: FoodLogRow, editedAt = a.now()) => a.push('food_logs', foodLogPayload(a, row, editedAt))

const foodLogKind: Kind = {
  name: 'food log',
  reads: [...FOOD_READS],
  make: async a => {
    const row = { id: uuid(), mealTypeId: a.mealType, quantity: 1.37, foodId: a.foodId }
    must(await logFood(a, row), 'food log')
    return { markers: [row.id], row }
  },
  remove: (a, t, phone) => {
    delete t.undone
    return phone === 0
      ? a.push('food_logs', { id: (t.row as FoodLogRow).id, deleted: true })
      : a.call('DELETE', 'nutrition/food-logs/[id]', { id: (t.row as FoodLogRow).id })
  },
  // Preview's Undo puts the log back under a NEW id (`removeFood` in `NutritionScreen.tsx`:
  // `recovery = logs.map(log => ({ ...log, id: randomUUID() }))`). Sending it again is the same id.
  undo: (a, t) => {
    if (!t.undone) {
      const old = (t.row as FoodLogRow).id
      const id = uuid()
      t.row = { ...(t.row as FoodLogRow), id }
      t.markers.push(id)
      t.aliases = [[id, (t.aliases?.[0]?.[1]) ?? old], ...(t.aliases ?? [])]
      t.undone = true
    }
    return logFood(a, t.row as FoodLogRow)
  },
  late: [{ name: 'an edit of its quantity', send: (a, t, when) => logFood(a, { ...(t.row as FoodLogRow), quantity: 2.11 }, when) }],
  live: (a, t) => liveIn('food_logs')(a, [(t.row as FoodLogRow).id]),
  remake: async a => {
    const row = { id: uuid(), mealTypeId: a.mealType, quantity: 0.63, foodId: a.foodId }
    must(await logFood(a, row), 'food log again')
    return { markers: [row.id] }
  },
}

/** A food is deleted only by the look-alike merge (#2417), which retires the extra copy. */
const foodKind: Kind = {
  name: 'food',
  reads: ['foods'],
  keeps: ['foodLogs', 'nutritionWeek', 'energy'],
  compare: 'markers',
  // The merge moves the retired copy's logs to the keeper on purpose (`merge-look-alike-foods.ts`,
  // `foodItemId: g.keeperId`); their numbers must not move.
  ignore: [/\.foodItem\.id$/, /\.foodItemId$/],
  prepare: async a => {
    const make = async () => (await a.env.repo.createFoodItem(a.userId, {
      name: 'Marker bar', servingSizeG: 40, calories: 180, proteinG: 8, carbsG: 20, fatG: 6, source: 'manual', region: 'AU',
    } as never)).id
    const keeper = await make()
    // The keeper is the more used of the two.
    for (const quantity of [1, 1]) must(await logFood(a, { id: uuid(), mealTypeId: a.otherMealType, quantity, foodId: keeper }), 'keeper log')
    return { markers: [], keeper, make }
  },
  make: async (a, p) => {
    const extra = await (p.make as () => Promise<string>)()
    must(await logFood(a, { id: uuid(), mealTypeId: a.mealType, quantity: 1.5, foodId: extra }), 'extra log')
    return { markers: [extra], extra }
  },
  remove: async (a, t) => {
    const merged = await mergeLookAlikeFoods((a.env.repo as unknown as { db: Parameters<typeof mergeLookAlikeFoods>[0] }).db, a.userId, { dryRun: false, only: 'exact' })
    if (!merged.ok) return { status: 400, accepted: false, error: merged.error, body: {} }
    void t
    return { status: 200, accepted: true, body: {} }
  },
  late: [{
    name: 'a log of the deleted food',
    send: (a, t, when) => {
      t.log = uuid()
      return logFood(a, { id: t.log as string, mealTypeId: a.mealType, quantity: 1.25, foodId: t.extra as string }, when)
    },
    adds: t => t.log as string,
  }],
  live: (a, t) => liveIn('food_items')(a, [t.extra]),
}

interface Meal { id: string; name: string; image?: string | null }
const PHOTO = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]).toString('base64')}`
const saveMeal = (a: Account, meal: Meal) => a.push('saved_meals', {
  id: meal.id, name: meal.name, items: [{ foodItemId: a.foodId, quantityMultiplier: 1 }],
  ...(meal.image !== undefined && { imageDataUri: meal.image }),
})

const savedMealKind: Kind = {
  name: 'saved meal',
  reads: ['savedMeals', 'mealPlans'],
  keeps: ['foodLogs', 'nutritionWeek', 'energy'],
  compare: 'markers',
  make: async a => {
    const meal = { id: uuid(), name: 'Marker meal' }
    must(await saveMeal(a, meal), 'meal')
    must(await a.push('food_logs', { ...foodLogPayload(a, { id: uuid(), mealTypeId: a.mealType, quantity: 1, foodId: a.foodId }, a.now()), savedMealId: meal.id }), 'meal log')
    return { markers: [meal.id, meal.name], meal }
  },
  remove: (a, t, phone) => phone === 0
    ? a.push('saved_meals', { id: (t.meal as Meal).id, deleted: true })
    : a.call('DELETE', 'nutrition/saved-meals/[id]', { id: (t.meal as Meal).id }),
  late: [{ name: 'a rename', send: (a, t) => saveMeal(a, { ...(t.meal as Meal), name: 'Marker meal renamed' }) }],
  live: (a, t) => liveIn('saved_meals')(a, [(t.meal as Meal).id]),
  remake: async a => {
    const meal = { id: uuid(), name: 'Marker meal' }
    must(await saveMeal(a, meal), 'meal again')
    return { markers: [meal.id, meal.name] }
  },
}

/** A saved meal's picture, taken off; the meal stays. */
const photoKind: Kind = {
  name: 'saved meal photo',
  reads: ['savedMeals'],
  make: async a => {
    const meal = { id: uuid(), name: 'Meal with photo' }
    must(await saveMeal(a, meal), 'meal')
    return { markers: [], meal }
  },
  prepare: undefined,
  remove: (a, t) => saveMeal(a, { ...(t.meal as Meal), image: null }),
  live: (a, t) => count(a, `SELECT COUNT(*) AS n FROM saved_meals WHERE id = $1 AND image_data_uri IS NOT NULL`, [(t.meal as Meal).id]),
}
// The photo is the thing, so the meal exists before it.
photoKind.prepare = async a => {
  const meal = { id: uuid(), name: 'Meal with photo' }
  must(await saveMeal(a, meal), 'meal')
  return { markers: [], meal }
}
photoKind.make = async (a, p) => {
  must(await saveMeal(a, { ...(p.meal as Meal), image: PHOTO }), 'photo')
  return { markers: [PHOTO] }
}

const mealTypeKind: Kind = {
  name: 'meal slot',
  reads: ['mealTypes', 'foodLogs', 'countedDays', 'pull'],
  make: async a => {
    const body = { name: 'Marker slot', emoji: 'x', sortOrder: 9, timeStartHour: 14, timeEndHour: 15 }
    const made = must(await a.call('POST', 'nutrition/meal-types', { body }), 'slot').body as { id: string }
    return { markers: [made.id, 'Marker slot'], id: made.id, body }
  },
  remove: (a, t) => a.call('DELETE', 'nutrition/meal-types/[id]', { id: t.id as string }),
  late: [{
    name: 'a food log in the deleted slot',
    send: (a, t, when) => {
      t.log = uuid()
      return logFood(a, { id: t.log as string, mealTypeId: t.id as string, quantity: 1.19, foodId: a.foodId }, when)
    },
    adds: t => t.log as string,
  }],
  live: (a, t) => liveIn('meal_types')(a, [t.id]),
  remake: async (a, t) => {
    const made = must(await a.call('POST', 'nutrition/meal-types', { body: t.body }), 'slot again').body as { id: string }
    return { markers: [made.id, 'Marker slot'] }
  },
}

const planBody = (a: Account, name = 'Marker food plan') => ({
  name, mealsPerDay: 1, targetCalories: 2000, targetProteinG: 100, targetCarbsG: 200, targetFatG: 70,
  variants: [{ dayType: 'all', targetCalories: 2000, targetProteinG: 100, targetCarbsG: 200, targetFatG: 70,
    meals: [{ mealTypeId: a.mealType, position: 0, name: 'Marker plan meal', targetCalories: 500, targetProteinG: 30, targetCarbsG: 50, targetFatG: 15 }] }],
  activate: false,
})
interface Plan { id: string; variants: { meals: { id: string }[] }[] }
async function makePlan(a: Account, name?: string): Promise<Plan> {
  const answer = must(await a.call('POST', 'nutrition/meal-plans', { body: planBody(a, name) }), 'meal plan')
  return (answer.body.plan ?? answer.body) as unknown as Plan
}

const mealPlanKind: Kind = {
  name: 'meal plan',
  reads: ['mealPlans', 'planAnswers', 'pull'],
  // The pull keeps a deleted plan's variants and meals; the phone builds a plan from `meal_plans
  // WHERE deleted_at IS NULL` (`getActiveMealPlan`) and reads them only under it.
  ignore: [/^pull\.mealPlan(Variants|Meals)\b/],
  make: async a => {
    const plan = await makePlan(a)
    return { markers: [plan.id, 'Marker food plan'], id: plan.id, mealId: plan.variants[0].meals[0].id }
  },
  remove: (a, t) => a.call('DELETE', 'nutrition/meal-plans/[id]', { id: t.id as string }),
  late: [
    { name: 'a rename', send: (a, t) => a.call('PATCH', 'nutrition/meal-plans/[id]', { id: t.id as string, body: { name: 'Marker food plan renamed' } }) },
    {
      name: 'an answer for one of its meals',
      send: (a, t) => {
        t.answer = uuid()
        return a.push('plan_meal_answers', { id: t.answer, planMealId: t.mealId, logDate: a.today })
      },
      adds: t => t.answer as string,
    },
  ],
  live: (a, t) => liveIn('meal_plans')(a, [t.id]),
  remake: async a => ({ markers: [(await makePlan(a)).id, 'Marker food plan'] }),
}

const planAnswerKind: Kind = {
  name: 'meal plan answer',
  reads: ['planAnswers', 'countedDays', 'pull'],
  prepare: async a => {
    const plan = await makePlan(a, 'Answer plan')
    return { markers: [], mealId: plan.variants[0].meals[0].id }
  },
  make: async (a, p) => {
    const id = uuid()
    must(await a.push('plan_meal_answers', { id, planMealId: p.mealId, logDate: a.today }), 'answer')
    return { markers: [id], id }
  },
  remove: (a, t) => a.push('plan_meal_answers', { planMealId: t.mealId, logDate: a.today, deleted: true }),
  // Declining the meal again is how the answer comes back.
  undo: (a, t) => a.push('plan_meal_answers', { id: t.id, planMealId: t.mealId, logDate: a.today }),
  live: (a, t) => count(a, `SELECT COUNT(*) AS n FROM plan_meal_answers WHERE plan_meal_id = $1 AND deleted_at IS NULL`, [t.mealId]),
}

// ── Supplements ─────────────────────────────────────────────────────────────

const tablet = (id: string, name = 'Marker tablet') => ({ id, name, dose: '1 mg', defaultAmount: 1, unit: 'mg', active: true })
const dose = (a: Account, supplementId: unknown, amount: number) =>
  a.push('supplement_logs', { supplementId, logDate: a.today, amount, unit: 'mg', takenAt: iso(at(a.today, 8)) })

const supplementKind: Kind = {
  name: 'supplement',
  reads: ['supplements', 'timeline', 'pull'],
  // Past days go on counting a deleted supplement's doses (#4648, in `behaviour-days`).
  keeps: ['behaviourDays'],
  // The pull keeps the ticks of a deleted supplement: a dose taken stays a logged fact, and
  // `deleteSupplement` tombstones the definition alone. No screen lists them without it.
  ignore: [/^pull\.supplementLogs\b/],
  make: async a => {
    const id = uuid()
    must(await a.push('supplements', tablet(id)), 'supplement')
    must(await dose(a, id, 1), 'dose')
    return { markers: [id, 'Marker tablet'], id }
  },
  remove: (a, t, phone) => phone === 0
    ? a.push('supplements', { id: t.id, deleted: true })
    : a.call('DELETE', 'supplements/[id]', { id: t.id as string }),
  late: [
    { name: 'a change of its dose', send: (a, t) => a.push('supplements', tablet(t.id as string)) },
    {
      // Yesterday's, so the count of that day is the dose's own.
      name: 'a dose of it ticked',
      send: (a, t) => a.push('supplement_logs', { supplementId: t.id, logDate: shiftDateStr(a.today, -1), amount: 2, unit: 'mg', takenAt: iso(at(shiftDateStr(a.today, -1), 8)) }),
      counted: async a => {
        const days = (await a.call('GET', 'behaviour-days', { query: 'days=14' })).body.days as { date: string; supplementsTaken: number }[]
        return days.some(d => d.date === shiftDateStr(a.today, -1) && d.supplementsTaken > 0)
      },
    },
  ],
  live: (a, t) => liveIn('supplements')(a, [t.id]),
  remake: async a => {
    const id = uuid()
    must(await a.push('supplements', tablet(id)), 'supplement again')
    return { markers: [id, 'Marker tablet'] }
  },
}

const supplementLogKind: Kind = {
  name: 'supplement log',
  reads: ['supplements', 'timeline', 'pull'],
  prepare: async a => {
    const id = uuid()
    must(await a.push('supplements', tablet(id, 'Daily tablet')), 'supplement')
    return { markers: [], id }
  },
  make: async (a, p) => {
    must(await dose(a, p.id, 4.25), 'dose')
    return { markers: ['4.25'] }
  },
  remove: (a, t) => a.push('supplement_logs', { supplementId: t.id, logDate: a.today, deleted: true }),
  undo: (a, t) => dose(a, t.id, 4.25),
  live: (a, t) => count(a, `SELECT COUNT(*) AS n FROM supplement_logs WHERE supplement_id = $1 AND deleted_at IS NULL`, [t.id]),
}

const vialKind: Kind = {
  name: 'supplement vial',
  reads: ['supplements', 'timeline', 'pull'],
  prepare: async a => {
    const id = uuid()
    must(await a.push('supplements', tablet(id, 'Vial tablet')), 'supplement')
    // A tick today, so the day sheet states the dose's standing in its vial.
    must(await dose(a, id, 1), 'dose')
    return { markers: [], id }
  },
  make: async (a, p) => {
    const body = { strengthMg: 7.75, waterMl: 2, syringeUnitsPerMl: 100, openedOn: a.today }
    const made = must(await a.call('POST', 'supplements/[id]/vials', { id: p.id as string, body }), 'vial').body
    const vialId = ((made.vial ?? made) as { id: string }).id
    return { markers: [vialId], vialId }
  },
  remove: (a, t) => a.call('DELETE', 'supplements/[id]/vials/[vialId]', { id: t.vialId as string }),
  live: (a, t) => liveIn('supplement_vials')(a, [t.vialId]),
}

// ── The rest ────────────────────────────────────────────────────────────────

/** Water has no row of its own: an Undo is the same amount taken off again. */
const waterKind: Kind = {
  name: 'water',
  reads: ['body', 'timeline', 'pull'],
  make: async a => {
    must(await a.push('body_metrics', { waterMlDelta: 437 }), 'water')
    return { markers: [] }
  },
  // Water is an increment, so a repeat is the same outbox item sent again (`applied_mutations`).
  remove: (a, t) => {
    if (!t.removeId) { t.removeId = uuid(); delete t.undoId }
    return a.push('body_metrics', { waterMlDelta: -437 }, a.today, t.removeId as string)
  },
  undo: (a, t) => {
    if (!t.undoId) { t.undoId = uuid(); delete t.removeId }
    return a.push('body_metrics', { waterMlDelta: 437 }, a.today, t.undoId as string)
  },
  live: async () => 0,
}

const activity = (id: string, title: string) => ({ id, activityType: 'walk', title, startTime: '07:15', durationMin: 23, distanceKm: 1.9 })

const activityKind: Kind = {
  name: 'activity',
  reads: ['activities', 'dayLog', 'calendar', 'streak', 'week', 'timeline', 'pull'],
  make: async a => {
    const id = uuid()
    must(await a.push('activity_logs', { ...activity(id, 'Marker walk'), notes: 'Marker old note' }), 'activity')
    return { markers: [id, 'Marker walk', 'Marker old note'], id }
  },
  remove: (a, t, phone) => phone === 0
    ? a.push('activity_logs', { id: t.id, deleted: true })
    : a.call('DELETE', 'activity-logs', { body: { id: t.id } }),
  late: [{ name: 'an edit of it', send: (a, t) => a.push('activity_logs', activity(t.id as string, 'Marker walk edited')) }],
  live: (a, t) => liveIn('activity_logs')(a, [t.id]),
  // A new activity at a deleted one's minute takes over its row and keeps its id (DV-19, in
  // `saveActivityLog`); the phone drops its own copy (`sqlite-backend.ts`, DV-19). Every field is the new one's.
  remake: async (a, t) => {
    const id = uuid()
    must(await a.push('activity_logs', activity(id, 'Marker walk')), 'activity again')
    return { markers: [id, t.id as string, 'Marker walk'] }
  },
}

/** A night typed by hand: the only night a person can delete. */
const night = (a: Account, id: string, wakeHour: number) =>
  ({ id, sleepStart: iso(at(a.today, wakeHour - 8)), sleepEnd: iso(at(a.today, wakeHour)) })

const nightKind: Kind = {
  name: 'night',
  reads: ['sleep', 'timeline', 'body', 'pull'],
  make: async a => {
    const id = uuid()
    must(await a.push('manual_sleep', night(a, id, 6)), 'night')
    return { markers: [id], id }
  },
  remove: (a, t, phone) => phone === 0
    ? a.push('manual_sleep', { id: t.id, deleted: true })
    : a.call('DELETE', 'sleep-sessions/manual', { body: { id: t.id } }),
  late: [{ name: 'an edit of its times', send: (a, t) => a.push('manual_sleep', night(a, t.id as string, 7)) }],
  live: (a, t) => liveIn('sleep_sessions')(a, [t.id]),
  // Typed again for the same date, the removed row is revived and keeps its id (issue 2606, in
  // `saveManualSleepNight`), with the new times.
  remake: async (a, t) => {
    const id = uuid()
    must(await a.push('manual_sleep', night(a, id, 5)), 'night again')
    return { markers: [id, t.id as string] }
  },
}

const injury = (a: Account, id: string, notes: string) =>
  ({ id, muscleName: 'quads', severity: 'mild', notes, startedDate: a.today })

const injuryKind: Kind = {
  name: 'injury',
  reads: ['injuries', 'workoutData', 'pull'],
  make: async a => {
    const id = uuid()
    must(await a.push('injuries', injury(a, id, 'Marker injury')), 'injury')
    return { markers: [id, 'Marker injury'], id }
  },
  remove: (a, t, phone) => phone === 0
    ? a.push('injuries', { id: t.id, deleted: true })
    : a.call('DELETE', 'injuries/[id]', { id: t.id as string }),
  late: [
    { name: 'an edit of its note', send: (a, t) => a.push('injuries', injury(a, t.id as string, 'Marker injury edited')) },
    { name: 'marking it resolved', send: (a, t) => a.push('injuries', { id: t.id, resolvedDate: a.today }) },
  ],
  live: (a, t) => liveIn('injuries')(a, [t.id]),
  remake: async a => {
    const id = uuid()
    must(await a.push('injuries', injury(a, id, 'Marker injury')), 'injury again')
    return { markers: [id, 'Marker injury'] }
  },
}

/** A chosen rest day. Choosing it is the thing; taking it back is the delete. */
const restDayKind: Kind = {
  name: 'rest day',
  reads: ['restDays', 'calendar', 'streak', 'week', 'timeline', 'pull'],
  make: async a => {
    must(await a.push('rest_days', { resting: true }), 'rest day')
    return { markers: [] }
  },
  remove: a => a.push('rest_days', { resting: false }),
  undo: a => a.push('rest_days', { resting: true }),
  live: a => count(a, `SELECT COUNT(*) AS n FROM rest_days WHERE user_id = $1 AND deleted_at IS NULL`, [a.userId]),
}

const goalKind: Kind = {
  name: 'goal',
  reads: ['goals', 'body', 'week'],
  make: async a => {
    must(await a.call('PATCH', 'user/goals', { body: { stepsGoal: 8765, stepsGoalType: 'daily' } }), 'goal')
    return { markers: ['8765'] }
  },
  remove: a => a.call('PATCH', 'user/goals', { body: { stepsGoal: null, stepsGoalType: null } }),
  live: a => count(a, `SELECT COUNT(*) AS n FROM users WHERE id = $1 AND steps_goal = 8765`, [a.userId]),
}

/** A made-up second person who is, or asks to be, the account's friend. */
async function buddy(a: Account) {
  const id = uuid()
  await a.env.pool.query(
    `INSERT INTO users (id, email, password_hash, is_active, timezone, display_name, friend_code) VALUES ($1, $2, 'x', true, $3, $4, $5)`,
    [id, `delete-sim-friend-${id}@example.com`, TZ, `Marker friend ${id.slice(0, 6)}`, id.slice(0, 8).toUpperCase()])
  a.others.push(id)
  return { id, name: `Marker friend ${id.slice(0, 6)}` }
}
const befriend = async (a: Account, friendId: string) => (await a.env.pool.query(
  `INSERT INTO friendships (requester_id, addressee_id, status) VALUES ($1, $2, 'accepted') RETURNING id`, [friendId, a.userId])).rows[0].id as string

const friendKind: Kind = {
  name: 'friend',
  reads: ['friends', 'feed', 'challenges'],
  make: async a => {
    const friend = await buddy(a)
    const id = await befriend(a, friend.id)
    return { markers: [friend.id, friend.name], id, friend }
  },
  remove: (a, t) => a.call('DELETE', 'friends/[id]', { id: t.id as string }),
  live: (a, t) => count(a, `SELECT COUNT(*) AS n FROM friendships WHERE $1 IN (requester_id, addressee_id) AND $2 IN (requester_id, addressee_id)`, [a.userId, (t.friend as { id: string }).id]),
}

const reactionKind: Kind = {
  name: 'reaction',
  reads: ['reactions'],
  prepare: async a => {
    const friend = await buddy(a)
    await befriend(a, friend.id)
    const { rows } = await a.env.pool.query(
      `INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at) VALUES ($1, 'Made-up day', $2, $3) RETURNING id`,
      [friend.id, new Date(a.now() - 3600_000), new Date(a.now() - 60_000)])
    return { markers: [], eventId: rows[0].id }
  },
  make: async (a, p) => {
    const body = { eventKind: 'session', eventId: p.eventId, kind: 'cheer' }
    const made = must(await a.call('POST', 'friends/reactions', { body }), 'reaction').body.reaction as { id: string }
    return { markers: [made.id], id: made.id, body }
  },
  remove: (a, t) => a.call('DELETE', 'friends/reactions/[id]', { id: t.id as string }),
  // Reacting again is how it comes back; the row is a new one or the old one revived.
  live: (a, t) => liveIn('friend_reactions')(a, [t.id]),
  remake: async (a, t) => {
    const made = must(await a.call('POST', 'friends/reactions', { body: t.body }), 'reaction again').body.reaction as { id: string }
    return { markers: [made.id] }
  },
}

const challengeKind: Kind = {
  name: 'challenge',
  reads: ['challenges'],
  prepare: async a => {
    const friend = await buddy(a)
    await befriend(a, friend.id)
    return { markers: [], friend }
  },
  make: async (a, p) => {
    must(await a.call('POST', 'friends/challenges', { body: { metric: 'volume', inviteeIds: [(p.friend as { id: string }).id] } }), 'challenge')
    const { rows } = await a.env.pool.query(`SELECT id FROM friend_challenges WHERE creator_id = $1 AND status = 'active'`, [a.userId])
    return { markers: [rows[0].id], id: rows[0].id }
  },
  remove: (a, t) => a.call('POST', 'friends/challenges/[id]/cancel', { id: t.id as string, body: {} }),
  live: (a, t) => count(a, `SELECT COUNT(*) AS n FROM friend_challenges WHERE id = $1 AND status = 'active'`, [t.id]),
}

const fitnessTestKind: Kind = {
  name: 'fitness test',
  reads: ['fitnessTests', 'pull'],
  make: async a => {
    const id = uuid()
    must(await a.push('fitness_tests', { id, testType: 'cooper12', distanceM: 2137, vo2maxEst: 36.5 }), 'test')
    return { markers: [id], id }
  },
  remove: (a, t) => a.call('DELETE', 'fitness-tests', { body: { id: t.id } }),
  late: [{ name: 'the test sent again', send: (a, t) => a.push('fitness_tests', { id: t.id, testType: 'cooper12', distanceM: 2137, vo2maxEst: 36.5 }) }],
  live: (a, t) => liveIn('fitness_tests')(a, [t.id]),
}

const bloodPanelKind: Kind = {
  name: 'blood panel',
  reads: ['bloodPanels'],
  make: async a => {
    const body = { collectedOn: a.today, labName: 'Marker lab', analytes: [{ label: 'Made-up value', valueNum: 3.3 }] }
    const answer = must(await a.call('POST', 'blood-panel', { body }), 'panel').body
    const { rows } = await a.env.pool.query(`SELECT id FROM blood_panels WHERE user_id = $1 AND deleted_at IS NULL`, [a.userId])
    void answer
    return { markers: [rows[0].id, 'Marker lab'], id: rows[0].id }
  },
  remove: (a, t) => a.call('DELETE', 'blood-panel', { query: `id=${t.id}` }),
  live: (a, t) => liveIn('blood_panels')(a, [t.id]),
}

export const KINDS: Kind[] = [
  workoutKind, exerciseKind, onlyExerciseKind, setKind,
  programKind('active program', true), programKind('inactive program', false), lateProgramWorkoutKind, receivedProgramKind,
  programPartKind('program session'), programPartKind('program lift'), phaseSetKind, styleKind,
  foodLogKind, foodKind, savedMealKind, photoKind, mealTypeKind, mealPlanKind, planAnswerKind,
  supplementKind, supplementLogKind, vialKind, waterKind,
  activityKind, nightKind, injuryKind, restDayKind, goalKind,
  friendKind, reactionKind, challengeKind, fitnessTestKind, bloodPanelKind,
]

/** What every account has before anything is deleted: two meal slots, two foods, a program, a week-old workout and a weigh-in. */
export async function seedAccount(a: Account, day: (n: number) => string) {
  const slot = async (name: string, start: number) => (await a.env.pool.query(
    `INSERT INTO meal_types (user_id, name, time_start_hour, time_end_hour) VALUES ($1, $2, $3, $4) RETURNING id`,
    [a.userId, name, start, start + 2])).rows[0].id as string
  a.mealType = await slot('Lunch', 11)
  a.otherMealType = await slot('Dinner', 18)
  const food = (name: string, calories: number) => a.env.repo.createFoodItem(a.userId, {
    name, servingSizeG: 100, calories, proteinG: 5, carbsG: 10, fatG: 2, source: 'manual', region: 'AU',
  } as never)
  a.foodId = (await food('Made-up oats', 100)).id
  a.riceId = (await food('Made-up rice', 130)).id
  a.styleId = (await a.env.repo.saveProgressionStyle(a.userId, {
    id: '', userId: a.userId, name: 'Made-up 3x5',
    sets: [1, 2, 3].map(setNumber => ({ id: '', styleId: '', setNumber, pct: 75, reps: 5, restSec: 120, useFor1rm: true })),
  })).id
  const session = (name: string, position: number, lifts: string[]) => ({
    id: uuid(), name, position,
    exercises: lifts.map((exerciseName, j) => ({ id: uuid(), exerciseName, position: j, muscleGroups: ['chest'], styleId: a.styleId })),
  })
  const sessions = [session('Day A', 0, ['Made-up Press', 'Made-up Row']), session('Day B', 1, ['Made-up Squat'])]
  const saved = await a.env.repo.saveProgram(a.userId, {
    id: '', userId: a.userId, name: 'Base plan', isActive: true, createdAt: new Date(a.now()), updatedAt: new Date(a.now()),
    totalWeeks: 12, sessions,
  } as never)
  const made = (name: string) => saved.sessions.find(s => s.name === name)!
  a.program = { id: saved.id, dayA: made('Day A').id!, dayB: made('Day B').id!, lifts: {} }
  const older = day(-7)
  const workoutId = uuid()
  for (const log of [newLog('Made-up Press', [50]), newLog('Made-up Row', [45])]) {
    must(await a.push('workout_log', logPayload(a, workoutId, log, at(older, 9), a.program.dayA, 'Day A', older), older), 'first workout')
  }
  must(await a.push('complete_workout', { workoutSessionId: workoutId, completedAtMs: at(older, 10) }, older), 'first finish')
  must(await a.push('body_metrics', { weightKg: 80 }), 'weigh-in')
}
