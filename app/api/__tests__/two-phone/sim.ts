/**
 * Simulation 2 of #5197: two phones on one account, uploads in random order.
 *
 * What is real: the `sync/push`, `sync/pull`, programs, restore, injuries and saved-meal route
 * handlers on a real Postgres; the Preview phone's queue rules (`send-order`, `retry-rule`,
 * `push-answer`, `set-aside`); and, for the program and the injuries, Preview's own `TrainingStore`.
 * What is made up: the two phones' screens, their clocks and the network between them and the server.
 *
 * The test file that drives this mocks only the session, the rate limit and error reporting.
 */
import { NextRequest } from 'next/server'
import type { Pool } from 'pg'
import { dateStrMidnightInTz, shiftDateStr, todayInTz } from '@trainingai/shared/date-utils'
import type { WorkoutRepository } from '@/lib/data/repository'
import { readyToSend } from '../../../../mobile/src/core/sync/send-order'
import { supersededOnRetry } from '../../../../mobile/src/core/sync/retry-rule'
import { readBatchAnswer, readPushAnswer, type PushVerdict } from '../../../../mobile/src/core/sync/push-answer'
import { countRefusal, deadLettered, type Rejection } from '../../../../mobile/src/core/sync/set-aside'
import { TrainingStore } from '../../../../mobile/src/features/workouts/data/TrainingStore'
import { injurySpec, programSpec, type SavedProgram } from '../../../../mobile/src/features/workouts/data/models'
import { ApiError } from '../../../../mobile/src/features/account/api/client'

export const TZ = 'Australia/Brisbane'

export type Handler = (req: NextRequest) => Promise<Response>
export interface Routes {
  push: Handler
  pull: Handler
  programs: { GET: () => Promise<Response>; POST: Handler; DELETE: Handler }
  restore: Handler
  injuries: Handler
  savedMeals: Handler
}
export interface Env {
  pool: Pool
  repo: WorkoutRepository
  routes: Routes
  /** Points the mocked session at this run's account. */
  signInAs: (userId: string) => void
}

/** `value` is one field of one row as a string, so every domain compares the same way. */
type Fields = Record<string, string>
interface Row { fields: Fields; deleted: boolean }
type Rows = Map<string, Row>

export interface Violation {
  rule: 1 | 2 | 3 | 4
  domain: string
  detail: string
}

interface Edit {
  no: number
  phone: number
  row: string
  kind: 'write' | 'delete' | 'undo'
  fields: Fields
  /** The made-up queue's mutation id; absent for an edit `TrainingStore` holds. */
  op?: string
  /** The server's answer, as far as this phone was told it. */
  told: 'pending' | 'stored' | 'refused'
}

interface Queued {
  id: string
  domain: string
  date: string
  payload: Record<string, unknown>
  row: string
  rejected?: Rejection
}

function rng(seed: number) {
  let a = seed >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    next,
    chance: (p: number) => next() < p,
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
    pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)],
  }
}

const domainOf = (row: string) => row.slice(0, row.indexOf(':'))
const idOf = (row: string) => row.slice(row.indexOf(':') + 1)
const json = async (res: Response) => (await res.json()) as Record<string, unknown>
const get = (path: string) => new NextRequest(`http://localhost${path}`)
const send = (path: string, body: unknown, method = 'POST') =>
  new NextRequest(`http://localhost${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

// ── Reading rows ────────────────────────────────────────────────────────────
// One extractor per domain, used for the server's table rows and for what a phone is served, so
// the two are compared field for field. Both arrive with camelCase keys.

type Raw = Record<string, unknown>
const str = (v: unknown) => (v == null ? '' : String(v))
const gone = (r: Raw) => r.deletedAt != null

function rowsFrom(delta: {
  dayCheckins: Raw[]; moodLogs: Raw[]; foodLogs: Raw[]; supplements: Raw[]; supplementLogs: Raw[]
  injuries: Raw[]; exerciseLogs: Raw[]; setLogs: Raw[]; savedMeals: Raw[]
}): Rows {
  const rows: Rows = new Map()
  const put = (key: string, fields: Fields, deleted: boolean) => rows.set(key, { fields, deleted })
  for (const r of delta.dayCheckins) put(`day_checkins:${str(r.phase)}`, { journal: str(r.journal) }, gone(r))
  for (const r of delta.moodLogs) put('mood_logs:day', { sore: str((r.soreMuscles as string[] | null)?.[0]) }, gone(r))
  for (const r of delta.foodLogs) put(`food_logs:${str(r.id)}`, { quantity: str(r.quantityMultiplier) }, gone(r))
  for (const r of delta.supplements) put(`supplements:${str(r.id)}`, { dose: str(r.dose) }, gone(r))
  for (const r of delta.supplementLogs) {
    put(`supplement_logs:${str(r.supplementId)}`, { taken: gone(r) ? 'no' : str(r.amount) }, false)
  }
  for (const r of delta.injuries) {
    put(`injuries:${str(r.id)}`, { notes: str(r.notes), resolved: str(r.resolvedDate).slice(0, 10) }, gone(r))
  }
  for (const r of delta.savedMeals) put(`saved_meals:${str(r.id)}`, { name: str(r.name) }, gone(r))
  for (const r of delta.exerciseLogs) {
    const weights = delta.setLogs
      .filter(set => set.exerciseLogId === r.id && !gone(set))
      .sort((a, b) => Number(a.setNumber) - Number(b.setNumber))
      .map(set => str(set.weightKg))
    put(`sets:${str(r.id)}`, { weights: weights.join('/') }, gone(r))
  }
  return rows
}

async function serverRows(pool: Pool, userId: string): Promise<Rows> {
  const q = async (sql: string) => (await pool.query(sql, [userId])).rows as Raw[]
  return rowsFrom({
    dayCheckins: await q(`SELECT phase, journal, deleted_at AS "deletedAt" FROM day_checkins WHERE user_id = $1`),
    moodLogs: await q(`SELECT sore_muscles AS "soreMuscles", deleted_at AS "deletedAt" FROM mood_logs WHERE user_id = $1`),
    foodLogs: await q(`SELECT id, quantity_multiplier AS "quantityMultiplier", deleted_at AS "deletedAt" FROM food_logs WHERE user_id = $1`),
    supplements: await q(`SELECT id, dose, deleted_at AS "deletedAt" FROM supplements WHERE user_id = $1`),
    supplementLogs: await q(`SELECT supplement_id AS "supplementId", amount, deleted_at AS "deletedAt" FROM supplement_logs WHERE user_id = $1`),
    injuries: await q(`SELECT id, notes, resolved_date::text AS "resolvedDate", deleted_at AS "deletedAt" FROM injuries WHERE user_id = $1`),
    savedMeals: await q(`SELECT id, name, deleted_at AS "deletedAt" FROM saved_meals WHERE user_id = $1`),
    exerciseLogs: await q(`SELECT el.id, el.deleted_at AS "deletedAt" FROM exercise_logs el
      JOIN workout_sessions ws ON ws.id = el.workout_session_id WHERE ws.user_id = $1`),
    setLogs: await q(`SELECT sl.exercise_log_id AS "exerciseLogId", sl.set_number AS "setNumber", sl.weight_kg AS "weightKg", sl.deleted_at AS "deletedAt"
      FROM set_logs sl JOIN exercise_logs el ON el.id = sl.exercise_log_id
      JOIN workout_sessions ws ON ws.id = el.workout_session_id WHERE ws.user_id = $1`),
  })
}

/** Everything a phone is served, from the beginning: the pull, plus saved meals, which it does not carry. */
async function readBack(env: Env): Promise<Rows> {
  const pulled: Record<string, Map<string, Raw>> = {}
  const tables = ['dayCheckins', 'moodLogs', 'foodLogs', 'supplements', 'supplementLogs', 'injuries', 'exerciseLogs', 'setLogs'] as const
  for (const t of tables) pulled[t] = new Map()
  let since = new Date(0).toISOString()
  for (let page = 0; page < 20; page++) {
    const res = await env.routes.pull(get(`/api/sync/pull?since=${encodeURIComponent(since)}`))
    if (res.status !== 200) throw new Error(`pull answered ${res.status}`)
    const delta = await json(res)
    for (const t of tables) for (const r of delta[t] as Raw[]) pulled[t].set(str(r.id ?? r.logDate) + str(r.phase), r)
    if (!delta.hasMore) break
    since = delta.syncedAt as string
  }
  const meals = (await (await env.routes.savedMeals(get('/api/nutrition/saved-meals'))).json()) as Raw[]
  const delta = Object.fromEntries(tables.map(t => [t, [...pulled[t].values()]])) as Omit<Parameters<typeof rowsFrom>[0], 'savedMeals'>
  return rowsFrom({ ...delta, savedMeals: meals })
}

// ── One run ─────────────────────────────────────────────────────────────────

interface Phone {
  no: number
  queue: Queued[]
  /** What the phone's screens show: the last read, with its own unsent edits on top. */
  view: Rows
  store: TrainingStore
  online: boolean
  /** The program as this phone deleted it, for Undo. */
  deletedProgram?: SavedProgram
}

export interface RunResult {
  seed: number
  edits: number
  violations: Violation[]
  /** Edits the server refused and the phone was told about. Not counted against rule 4. */
  refused: number
}

export interface Account {
  userId: string
  /** Yesterday at local midday: always in the past, so no edit stamp is clamped, and never expiring. */
  day: string
  noon: number
  mealType: string
  foodId: string
}

/** A made-up account with a meal type, a food and a one-day program, removed afterwards. */
export async function withAccount<T>(env: Env, work: (account: Account) => Promise<T>): Promise<T> {
  const userId = crypto.randomUUID()
  env.signInAs(userId)
  const { pool } = env
  const day = shiftDateStr(todayInTz(TZ), -1)
  const noon = dateStrMidnightInTz(day, TZ).getTime() + 12 * 3600_000
  await pool.query(
    `INSERT INTO users (id, email, password_hash, is_active, timezone) VALUES ($1, $2, 'x', true, $3)`,
    [userId, `two-phones-${userId}@example.com`, TZ])
  try {
    const mealType = (await pool.query(
      `INSERT INTO meal_types (user_id, name) VALUES ($1, 'Lunch') RETURNING id`, [userId])).rows[0].id as string
    const food = await env.repo.createFoodItem(userId, {
      name: 'Made-up oats', brand: undefined, servingSizeG: 100, calories: 100, proteinG: 5, carbsG: 10,
      fatG: 2, source: 'manual', region: 'AU',
    } as never)
    await env.repo.saveProgram(userId, {
      id: '', userId, name: 'Plan 0', isActive: true, createdAt: new Date(), updatedAt: new Date(),
      totalWeeks: 1,
      sessions: [{ name: 'Day A', position: 0, exercises: [{ exerciseName: 'Made-up Press', position: 0, muscleGroups: [] }] }],
    } as never)
    return await work({ userId, day, noon, mealType, foodId: food.id })
  } finally {
    // Meals and logs first: they hold the food rows the account cascade would delete.
    for (const table of ['food_logs', 'saved_meals', 'users']) {
      await pool.query(`DELETE FROM ${table} WHERE ${table === 'users' ? 'id' : 'user_id'} = $1`, [userId])
    }
  }
}

export function runSeed(env: Env, seed: number): Promise<RunResult> {
  return withAccount(env, async ({ userId, day, noon, mealType, foodId }) => {
    const r = rng(seed)
    const { pool } = env
    let clock = noon

    const workoutSessionId = crypto.randomUUID()
    const supplementId = crypto.randomUUID()
    const injuryId = crypto.randomUUID()
    const mealId = crypto.randomUUID()
    const foodLogId = crypto.randomUUID()
    /** Each exercise log keeps its set ids, as the phone that logged it does. */
    const setIds = new Map<string, string[]>()
    const setIdsFor = (logId: string, count: number) => {
      const ids = setIds.get(logId) ?? []
      while (ids.length < count) ids.push(crypto.randomUUID())
      setIds.set(logId, ids)
      return ids.slice(0, count)
    }

    const edits: Edit[] = []
    let no = 0
    // `TrainingStore` folds program saves into one queued change, so its edits are marked here
    // rather than by mutation id: stored when a save carrying their value is taken, refused when
    // the save still holding them is set aside (it can leave the queue again, replaced by a delete).
    const refusedOps = new Set<string>()
    const programWrites = (phone: Phone) =>
      edits.filter(e => e.phone === phone.no && e.row === 'programs:plan' && e.kind === 'write')
    function programSaved(phone: Phone, posted: Record<string, unknown>) {
      for (const e of programWrites(phone)) {
        if (Object.entries(e.fields).every(([field, value]) => str(posted[field]) === value)) e.told = 'stored'
      }
    }
    function noteRefused(phone: Phone) {
      for (const op of phone.store.getSnapshot().operations) {
        // A later save folds into a refused one and keeps its id, so each refusal is its own.
        const refusal = `${op.id}:${op.rejected?.at}`
        if (!deadLettered(op) || refusedOps.has(refusal)) continue
        refusedOps.add(refusal)
        if (op.kind !== 'program_save') continue
        for (const e of programWrites(phone)) if (e.told === 'pending') e.told = 'refused'
      }
    }

    // ── The mutations each kind of edit queues ──
    const workoutLog = (logId: string, weights: number[]) => ({
      domain: 'workout_log',
      payload: {
        sessionName: 'Day A', workoutSessionId, exerciseLogId: logId, setLogIds: setIdsFor(logId, weights.length),
        exercise: `Made-up Lift ${[...setIds.keys()].indexOf(logId) + 1}`,
        weights, sets: weights.length, reps: weights.map(() => 5), localDate: day, editedAt: clock,
      },
    })
    const mutationFor = (row: string, fields: Fields, kind: Edit['kind']) => {
      const mutation = shapeOf(row, fields, kind)
      // Every edit carries its decision time, as a phone that stamped it would, so a server that
      // starts reading it for another domain is seen here.
      return { ...mutation, payload: { ...mutation.payload, editedAt: clock } }
    }
    const shapeOf = (row: string, fields: Fields, kind: Edit['kind']): { domain: string; payload: Record<string, unknown> } => {
      const id = idOf(row)
      const deleted = kind === 'delete'
      switch (domainOf(row)) {
        case 'sets': {
          if (deleted) return { domain: 'exercise_log_delete', payload: { exerciseLogId: id, editedAt: clock } }
          const weights = fields.weights.split('/').map(Number)
          return { domain: 'exercise_log_edit', payload: { exerciseLogId: id, weights, reps: weights.map(() => 5), editedAt: clock } }
        }
        case 'food_logs':
          return { domain: 'food_logs', payload: deleted ? { id, deleted: true } : {
            id, mealTypeId: mealType, foodItemId: foodId, quantityMultiplier: Number(fields.quantity),
            loggedAt: new Date(noon).toISOString(),
          } }
        case 'day_checkins':
          return { domain: 'day_checkins', payload: {
            phase: id, journal: fields.journal, wakeMood: 3, motivation: 3,
            physicalTiredness: 3, eveningAnswered: ['physicalTiredness'],
          } }
        case 'mood_logs':
          return { domain: 'mood_logs', payload: { energyLevel: 'ok', soreMuscles: [fields.sore], suggestedSoreMuscles: [] } }
        case 'supplements':
          return { domain: 'supplements', payload: deleted ? { id, deleted: true } : { id, name: 'Made-up tablet', dose: fields.dose, active: true } }
        case 'supplement_logs':
          return { domain: 'supplement_logs', payload: fields.taken === 'no'
            ? { supplementId: id, logDate: day, deleted: true }
            : { supplementId: id, logDate: day, amount: Number(fields.taken), unit: 'mg', takenAt: new Date(clock).toISOString() } }
        case 'saved_meals':
          return { domain: 'saved_meals', payload: deleted ? { id, deleted: true } : { id, name: fields.name, items: [{ foodItemId: foodId, quantityMultiplier: 1 }] } }
        default:
          throw new Error(`no mutation for ${row}`)
      }
    }

    // ── Phones ──
    const gate = { loseAnswers: true }
    /** The network between a phone and the server: it can be down, repeat a request or lose the answer. */
    async function carry<T>(phone: Phone, request: () => Promise<T>): Promise<T> {
      if (!phone.online) throw new Error('offline')
      if (gate.loseAnswers && r.chance(0.05)) await request()
      const answer = await request()
      if (gate.loseAnswers && r.chance(0.15)) throw new Error('answer lost')
      return answer
    }
    const answered = async (path: string, res: Response) => {
      const body = await json(res)
      if (res.ok) return body
      const error = typeof body.error === 'string' ? body.error : undefined
      const code = error && /^[a-z_]{1,64}$/.test(error) ? error : undefined
      throw new ApiError(res.status, code, undefined, path, !!error, error)
    }

    function makePhone(n: number): Phone {
      const phone = { no: n, queue: [], view: new Map(), online: false } as unknown as Phone
      const saved = new Map<string, string>()
      const storage = {
        get: async (key: string) => saved.get(key) ?? null,
        set: async (key: string, value: string) => { saved.set(key, value) },
      }
      const connection = {
        origin: 'http://localhost', userId, timezone: TZ,
        get: (path: string) => carry(phone, async () => {
          if (path === programSpec.path) return answered(path, await env.routes.programs.GET())
          if (path === injurySpec.path) return answered(path, await env.routes.injuries(get(path)))
          throw new Error(`no route for ${path}`)
        }),
        post: (path: string, body: unknown) => carry(phone, async () => {
          const route = path === '/api/sync/push' ? env.routes.push
            : path === programSpec.path ? env.routes.programs.POST : env.routes.restore
          const res = await route(send(path, body))
          if (res.ok && path === programSpec.path) programSaved(phone, (body as { program: Record<string, unknown> }).program)
          return answered(path, res)
        }),
        delete: (path: string, body: unknown) => carry(phone, async () =>
          answered(path, await env.routes.programs.DELETE(send(path, body, 'DELETE')))),
      }
      phone.store = new TrainingStore(storage as never, connection as never, () => crypto.randomUUID(), () => {}, () => clock)
      phone.store.subscribe(() => noteRefused(phone))
      return phone
    }

    /** The program and injuries screens read the server, with the phone's unsent changes kept on top. */
    async function refreshStore(phone: Phone) {
      for (const [path, route] of [
        [programSpec.path, () => env.routes.programs.GET()],
        [injurySpec.path, () => env.routes.injuries(get(injurySpec.path))],
      ] as const) {
        const revision = phone.store.revision(path)
        await phone.store.mergeRemote(path, await (await route()).json(), revision)
      }
    }
    const programOf = (phone: Phone) =>
      (phone.store.data(programSpec.path) as { programs: SavedProgram[] } | undefined)?.programs[0]

    async function pull(phone: Phone) {
      const served = await readBack(env)
      const unsent = new Set(phone.queue.filter(op => !deadLettered(op)).map(op => op.row))
      for (const [key, row] of served) if (!unsent.has(key)) phone.view.set(key, structuredClone(row))
      // A read that no longer lists a saved meal is how this phone learns it was deleted.
      for (const [key, row] of phone.view) if (domainOf(key) === 'saved_meals' && !served.has(key) && !unsent.has(key)) row.deleted = true
      await refreshStore(phone)
    }

    async function upload(phone: Phone) {
      if (!phone.online) return
      const ready = readyToSend(phone.queue, clock, (a, b) => a.row === b.row)
      // A batch carries one change per row, so a later change never travels with the one it follows.
      const rows = new Set<string>()
      const batch = ready.filter(op => !rows.has(op.row) && !!rows.add(op.row)).slice(0, r.int(1, 6))
      if (batch.length) {
        const mutations = batch.map(({ id, domain, date, payload }) => ({ id, domain, date, payload }))
        let body: Record<string, unknown> | null = null
        try {
          body = await carry(phone, async () =>
            answered('/api/sync/push', await env.routes.push(send('/api/sync/push', { mutations }))))
        } catch (failure) {
          if (!(failure instanceof Error) || failure.message !== 'answer lost') throw failure
        }
        if (body) {
          const verdicts: Map<string, PushVerdict> = batch.length === 1
            ? new Map([[batch[0].id, readPushAnswer({ ...batch[0], attempts: batch[0].rejected?.attempts }, body)]])
            : readBatchAnswer(batch, body)
          for (const op of batch) settle(phone, op, verdicts.get(op.id)!)
        }
      }
      await phone.store.sync()
    }

    function settle(phone: Phone, op: Queued, verdict: PushVerdict) {
      const edit = edits.find(e => e.op === op.id)
      if (verdict.kind === 'accepted') {
        phone.queue.splice(phone.queue.indexOf(op), 1)
        // A skip for a deleted saved meal is not "stored": the delete stands.
        if (edit) edit.told = verdict.deletedMeal ? 'refused' : 'stored'
      } else if (verdict.kind === 'refused') {
        op.rejected = countRefusal(op.rejected, verdict.error, clock)
        if (edit && deadLettered(op)) edit.told = 'refused'
      }
    }

    /** The person taps Retry on one set-aside change in Sync health. */
    async function retry(phone: Phone) {
      const failed = phone.queue.filter(deadLettered)
      if (failed.length) {
        const op = r.pick(failed)
        if (supersededOnRetry(phone.queue, op.id, (a, b) => a.row === b.row)) {
          phone.queue.splice(phone.queue.indexOf(op), 1)
        } else {
          delete op.rejected
          const edit = edits.find(e => e.op === op.id)
          if (edit) edit.told = 'pending'
        }
      }
      const theirs = phone.store.failed()
      if (theirs.length) await phone.store.retryRejected(r.pick(theirs).id)
    }

    const record = (phone: Phone, row: string, kind: Edit['kind'], fields: Fields, op?: string) =>
      edits.push({ no, phone: phone.no, row, kind, fields, op, told: 'pending' })

    function queueEdit(phone: Phone, row: string, kind: Edit['kind'], fields: Fields, mutation = mutationFor(row, fields, kind)) {
      const id = `s${seed}-${no}-${phone.no}`
      phone.queue.push({ id, date: day, row, ...mutation })
      record(phone, row, kind, fields, id)
      const shown = phone.view.get(row)
      phone.view.set(row, { fields: { ...shown?.fields, ...fields }, deleted: kind === 'delete' })
    }

    /** One edit made on one phone's screen. */
    async function edit(phone: Phone) {
      no++
      clock += 1000
      const shown = (domain: string) => [...phone.view].filter(([k, row]) => domainOf(k) === domain && !row.deleted)
      const what = r.pick(['sets', 'sets', 'sets', 'food_logs', 'food_logs', 'day_checkins', 'mood_logs',
        'supplement_logs', 'supplements', 'injuries', 'injuries', 'saved_meals', 'programs', 'programs'])
      const weights = () => Array.from({ length: r.int(1, 3) }, (_, i) => 20 + no + i * 0.5)

      if (what === 'sets') {
        const logs = shown('sets')
        if (!logs.length || (logs.length < 4 && r.chance(0.2))) {
          const logId = crypto.randomUUID()
          const w = weights()
          queueEdit(phone, `sets:${logId}`, 'write', { weights: w.join('/') }, workoutLog(logId, w))
        } else {
          const [row] = r.pick(logs)
          const del = r.chance(0.15)
          queueEdit(phone, row, del ? 'delete' : 'write', del ? {} : { weights: weights().join('/') })
        }
      } else if (what === 'food_logs') {
        const logs = shown('food_logs')
        const quantity = String((100 + no) / 100)
        if (!logs.length || r.chance(0.25)) queueEdit(phone, `food_logs:${crypto.randomUUID()}`, 'write', { quantity })
        else {
          const [row] = r.pick(logs)
          const del = r.chance(0.25)
          queueEdit(phone, row, del ? 'delete' : 'write', del ? {} : { quantity })
        }
      } else if (what === 'day_checkins') {
        queueEdit(phone, `day_checkins:${r.pick(['morning', 'evening'])}`, 'write', { journal: `note ${no}` })
      } else if (what === 'mood_logs') {
        queueEdit(phone, 'mood_logs:day', 'write', { sore: `m${no}` })
      } else if (what === 'supplement_logs') {
        const row = `supplement_logs:${supplementId}`
        // The screen offers a tick or an untick. Unticking a deleted supplement's dose is not offered.
        if (phone.view.get(`supplements:${supplementId}`)?.deleted) return
        const ticked = phone.view.get(row) && phone.view.get(row)!.fields.taken !== 'no'
        queueEdit(phone, row, 'write', { taken: ticked && r.chance(0.5) ? 'no' : String(no) })
      } else if (what === 'supplements') {
        const list = shown('supplements')
        if (!list.length) return
        const [row] = r.pick(list)
        const del = r.chance(0.1)
        queueEdit(phone, row, del ? 'delete' : 'write', del ? {} : { dose: `${no} mg` })
      } else if (what === 'saved_meals') {
        const list = shown('saved_meals')
        if (!list.length || r.chance(0.2)) queueEdit(phone, `saved_meals:${crypto.randomUUID()}`, 'write', { name: `Meal ${no}` })
        else {
          const [row] = r.pick(list)
          const del = r.chance(0.2)
          queueEdit(phone, row, del ? 'delete' : 'write', del ? {} : { name: `Meal ${no}` })
        }
      } else if (what === 'injuries') {
        const list = (phone.store.data(injurySpec.path) as { id: string; muscleName: string; severity: 'mild'; notes: string | null; startedDate: string }[] | undefined) ?? []
        if (!list.length) return
        const injury = r.pick(list)
        const row = `injuries:${injury.id}`
        const roll = r.next()
        if (roll < 0.15) {
          record(phone, row, 'delete', {})
          await phone.store.changeInjury(injury.id)
        } else if (roll < 0.4) {
          const resolved = shiftDateStr(day, -(no % 28))
          record(phone, row, 'write', { resolved })
          await phone.store.changeInjury(injury.id, resolved)
        } else {
          // The save writes the whole row, with no resolved date.
          record(phone, row, 'write', { notes: `note ${no}`, resolved: '' })
          await phone.store.saveInjury({
            muscleName: injury.muscleName, severity: injury.severity, notes: `note ${no}`,
            startedDate: injury.startedDate.slice(0, 10),
          } as never, injury.id)
        }
        await phone.store.sync()
      } else {
        const program = programOf(phone)
        const row = 'programs:plan'
        if (!program) {
          if (!phone.deletedProgram) return
          record(phone, row, 'undo', {})
          await phone.store.restoreProgram(phone.deletedProgram)
          phone.deletedProgram = undefined
        } else if (r.chance(0.08)) {
          record(phone, row, 'delete', {})
          phone.deletedProgram = program
          await phone.store.deleteProgram(program.id)
        } else {
          const change = r.chance(0.5) ? { name: `Plan ${no}` } : { totalWeeks: (no % 52) + 1 }
          record(phone, row, 'write', Object.fromEntries(Object.entries(change).map(([k, v]) => [k, String(v)])))
          await phone.store.saveProgram({ ...program, ...change } as never)
        }
        await phone.store.sync()
      }
    }

    // ── Both phones start with the same rows, already synced ──
    const phones = [makePhone(0), makePhone(1)]
    const seeded: [string, Fields, ReturnType<typeof shapeOf>?][] = []
    for (let i = 0; i < 2; i++) {
      const logId = crypto.randomUUID()
      seeded.push([`sets:${logId}`, { weights: '20/20.5' }, workoutLog(logId, [20, 20.5])])
    }
    seeded.push(
      [`food_logs:${foodLogId}`, { quantity: '1' }],
      [`supplements:${supplementId}`, { dose: '0 mg' }],
      [`saved_meals:${mealId}`, { name: 'Meal 0' }],
      [`injuries:${injuryId}`, { notes: 'note 0', resolved: '' }, {
        domain: 'injuries',
        payload: { id: injuryId, muscleName: 'quads', severity: 'mild', notes: 'note 0', startedDate: day },
      }],
    )
    {
      const mutations = seeded.map(([row, fields, mutation], i) => ({
        id: `s${seed}-seed-${i}`, date: day, ...(mutation ?? mutationFor(row, fields, 'write')),
      }))
      const body = await json(await env.routes.push(send('/api/sync/push', { mutations })))
      if (body.processed !== mutations.length) throw new Error(`seeding failed: ${JSON.stringify(body)}`)
    }
    for (const phone of phones) {
      await phone.store.initialize()
      phone.online = true
      await pull(phone)
    }

    // ── The run ──
    const total = r.int(30, 60)
    const away = r.pick([0, 1])
    const awayFrom = r.int(5, 15)
    const awayTo = awayFrom + r.int(10, 30)
    while (no < total) {
      clock += 500
      const phone = r.pick(phones)
      phone.online = !(phone.no === away && no >= awayFrom && no < awayTo)
      const roll = r.next()
      if (roll < 0.55) await edit(phone)
      else if (roll < 0.85) await upload(phone)
      else if (roll < 0.97) { if (phone.online) await pull(phone) }
      else await retry(phone)
    }

    // ── Everything still queued goes up, then both phones read everything back ──
    gate.loseAnswers = false
    for (const phone of phones) phone.online = true
    const waiting = (phone: Phone) =>
      phone.queue.some(op => !deadLettered(op)) || phone.store.getSnapshot().operations.some(op => !deadLettered(op))
    for (let round = 0; phones.some(waiting); round++) {
      if (round > 400) throw new Error(`seed ${seed}: the queues never drained`)
      clock += 3600_000
      await upload(r.pick(phones))
    }

    // A change set aside is one the person was told about. They discard it, so the phone shows the server's copy.
    for (const phone of phones) {
      for (const item of phone.store.failed()) await phone.store.discardRejected(item.id)
      phone.queue = []
      phone.view = new Map()
    }
    const refused = edits.filter(e => e.told === 'refused').length

    const violations: Violation[] = []
    const fail = (rule: Violation['rule'], domain: string, detail: string) => violations.push({ rule, domain, detail })
    const server = await serverRows(pool, userId)
    const programs = (await pool.query(
      `SELECT id, name, total_weeks AS "totalWeeks", deleted_at AS "deletedAt", is_active FROM programs WHERE user_id = $1`, [userId])).rows
    const programRow: Row = {
      fields: { name: str(programs[0]?.name), totalWeeks: str(programs[0]?.totalWeeks) },
      deleted: programs[0]?.deletedAt != null,
    }

    // Rule 1: the server and both phones hold the same rows.
    for (const phone of phones) {
      await pull(phone)
      const same = (key: string, mine: Row | undefined, theirs: Row | undefined) => {
        // Saved meals are not in the pull: a deleted one is simply not served.
        const hidden = domainOf(key) === 'saved_meals' && theirs?.deleted && !mine
        if (!hidden && JSON.stringify(mine) !== JSON.stringify(theirs)) {
          fail(1, domainOf(key), `phone ${phone.no} holds ${JSON.stringify(mine)}, the server ${JSON.stringify(theirs)} (${key})`)
        }
      }
      for (const key of new Set([...server.keys(), ...phone.view.keys()])) same(key, phone.view.get(key), server.get(key))
      const held = programOf(phone)
      same('programs:plan', held && { fields: { name: held.name, totalWeeks: str(held.totalWeeks) }, deleted: false },
        programRow.deleted ? undefined : programRow)
      const injuries = (phone.store.data(injurySpec.path) as Raw[]).map(i =>
        `${str(i.id)} ${str(i.notes)} ${str(i.resolvedDate).slice(0, 10)}`).sort()
      const stored = [...server].filter(([k, row]) => domainOf(k) === 'injuries' && !row.deleted)
        .map(([k, row]) => `${idOf(k)} ${row.fields.notes} ${row.fields.resolved}`).sort()
      if (injuries.join() !== stored.join()) fail(1, 'injuries', `phone ${phone.no} lists ${injuries.join()}, the server ${stored.join()}`)
    }

    // Rule 2: nothing appears twice, and nothing a phone was told is stored is missing.
    const made = new Set([...seeded.map(([row]) => row), ...edits.map(e => e.row)])
    for (const key of server.keys()) if (!made.has(key)) fail(2, domainOf(key), `a row no phone made: ${key}`)
    for (const e of edits) {
      // A delete of a row that was never stored leaves nothing to be missing.
      if (e.told !== 'stored' || e.kind === 'delete' || e.row === 'programs:plan') continue
      // An untick of a dose that was never stored has nothing to leave behind.
      if (domainOf(e.row) === 'supplement_logs' && e.fields.taken === 'no') continue
      if (!server.has(e.row)) fail(2, domainOf(e.row), `edit ${e.no} was answered stored and ${e.row} is missing`)
    }
    const counted = (await pool.query(
      `SELECT
         (SELECT COUNT(*) FROM programs WHERE user_id = $1)::int AS programs,
         (SELECT COUNT(*) FROM supplement_logs WHERE user_id = $1)::int AS "doseRows",
         (SELECT COUNT(*) FROM (SELECT sl.exercise_log_id, sl.set_number FROM set_logs sl
            JOIN exercise_logs el ON el.id = sl.exercise_log_id JOIN workout_sessions ws ON ws.id = el.workout_session_id
            WHERE ws.user_id = $1 AND sl.deleted_at IS NULL GROUP BY 1, 2 HAVING COUNT(*) > 1) d)::int AS "doubleSets",
         (SELECT COUNT(*) FROM set_logs sl JOIN exercise_logs el ON el.id = sl.exercise_log_id
            JOIN workout_sessions ws ON ws.id = el.workout_session_id
            WHERE ws.user_id = $1 AND sl.deleted_at IS NULL AND el.deleted_at IS NULL)::int AS "liveSets",
         (SELECT total_sets FROM user_stats WHERE user_id = $1)::int AS "totalSets"`, [userId])).rows[0]
    if (counted.programs !== 1) fail(2, 'programs', `${counted.programs} program rows`)
    if (counted.doseRows > 1) fail(2, 'supplement_logs', `${counted.doseRows} rows for one dose on one day`)
    if (counted.doubleSets) fail(2, 'sets', `${counted.doubleSets} set numbers held twice`)
    // An exercise delete leaves this counter for `reconcileUserStats` to recompute before it is read,
    // so it is only held to the live sets in a run with no delete. A set counted twice shows here.
    const deletedSets = edits.some(e => e.kind === 'delete' && domainOf(e.row) === 'sets')
    if (!deletedSets && counted.totalSets !== counted.liveSets) fail(2, 'sets', `the set counter says ${counted.totalSets}, the live sets are ${counted.liveSets}`)

    // Rules 3 and 4, row by row, from the edits in the order they were decided.
    const final = new Map(server).set('programs:plan', programRow)
    for (const key of new Set(edits.map(e => e.row))) {
      const mine = edits.filter(e => e.row === key && e.told !== 'refused')
      const row = final.get(key)
      if (!row) continue
      const deletes = mine.filter(e => e.kind === 'delete')
      const undone = deletes.length && mine.some(e => e.kind === 'undo' && e.no > deletes[0].no)
      if (deletes.length && !undone) {
        if (!row.deleted) fail(3, domainOf(key), `deleted by edit ${deletes[0].no} and back (${key})`)
        continue
      }
      // A dose unticked last stays unticked (its row is its value, so it is checked as rule 3).
      const last = new Map<string, Edit>()
      for (const e of mine) for (const field of Object.keys(e.fields)) last.set(field, e)
      for (const [field, e] of last) {
        const kept = row.fields[field]
        if (kept === e.fields[field]) continue
        const rule = domainOf(key) === 'supplement_logs' && e.fields[field] === 'no' ? 3 : 4
        fail(rule, domainOf(key), `${field} decided last by edit ${e.no} as "${e.fields[field]}", kept "${kept}" (${key})`)
      }
      if (row.deleted && !deletes.length) fail(4, domainOf(key), `nobody deleted it and it is deleted (${key})`)
    }

    return { seed, edits: edits.length, violations, refused }
  })
}
