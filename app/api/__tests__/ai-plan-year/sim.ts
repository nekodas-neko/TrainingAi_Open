/**
 * Simulation 3 of #5197: a year on an AI-planned program, the clock stepped day by day.
 *
 * What is real: the workout upload and finish (`logExerciseWithRepo`, `completeWorkoutWithRepo`),
 * both delete paths, the AI plan's routes (session, warm, transition, respond), the four screens'
 * reads, the program save and the injury routes, all on a real Postgres. What is made up: the model
 * (`model.ts`), the person and the phone's upload queue.
 *
 * The server stamps a few rows with its own clock. The run is in a past year, so those are the
 * stamps later than `realFloor`; the one that is compared with workout times
 * (`prescription_shadow.created_at`, the phase vote) is put back on the simulated clock.
 */
import { NextRequest } from 'next/server'
import type { Pool } from 'pg'
import { vi } from 'vitest'
import { dateStrMidnightInTz, shiftDateStr, toAestDay, weekStartForDay } from '@trainingai/shared/date-utils'
import { prescribedBar } from '@trainingai/shared/workout/load-rounding'
import { logExerciseWithRepo } from '@trainingai/shared/workout/log-exercise-core'
import { completeWorkoutWithRepo } from '@trainingai/shared/workout/complete-workout-core'
import { LogExerciseUploadSchema } from '@trainingai/shared/workout/log-payload'
import { CompleteWorkoutPayloadSchema } from '@trainingai/shared/workout/complete-payload'
import { NEXT_PROGRAM_PHASE } from '@trainingai/shared/ai-periodization/program-phase'
import { phaseLongLabel } from '@trainingai/shared/ai-periodization/status-labels'
import { intensityZoneForRole } from '@trainingai/shared/ai-periodization/prompt'
import { DELOAD_LOWER_PCT } from '@trainingai/shared/ai-periodization/deload-constants'
import type { PeriodizationPhase } from '@trainingai/shared/types/ai-periodization'
import type { WorkoutRepository } from '@/lib/data/repository'
import { deleteExerciseLogWithRepo } from '@/lib/workout/exercise-log-edits-core'
import { deleteWorkoutSessionAndReconcileWithRepo } from '@/lib/workout/delete-session-reconcile-core'
import { rng } from '../two-phone/rng'
import { makeModel, type ModelMood, type ModelStats } from './model'

export const TZ = 'Australia/Brisbane'
/** A Monday. A fixed past year, so no date in a run ever expires. */
export const FIRST_DAY = '2025-01-06'

/** How a report of #5210 ends; the test lists it as known. */
export const STALE_STAMP = ', on a plan stamped with an earlier phase’s weeks'

type Params = { params: Promise<{ sessionId: string }> }
type SessionHandler = (req: NextRequest, params: Params) => Promise<Response>

export interface Routes {
  push: (req: NextRequest) => Promise<Response>
  sessionState: SessionHandler
  warm: SessionHandler
  transition: SessionHandler
  respond: SessionHandler
  workoutData: (req: NextRequest) => Promise<Response>
  nextSession: () => Promise<Response>
  nextPrescription: () => Promise<Response>
  planProgress: (req: Request) => Promise<Response>
  overview: () => Promise<Response>
  saveProgram: (req: NextRequest) => Promise<Response>
  addInjury: (req: NextRequest) => Promise<Response>
}

export interface Env {
  pool: Pool
  repo: WorkoutRepository
  routes: Routes
  signInAs: (userId: string) => void
  /** Points the mocked model at this run's stand-in. */
  useModel: (answer: (prompt: string) => unknown) => void
  /** Work the app starts and does not wait for, so the run can wait for it. */
  pending: Set<Promise<unknown>>
}

export interface Violation { rule: number; code: string; day: number; detail: string; trace: string[] }

export interface RunResult {
  seed: number
  violations: Violation[]
  counts: Record<string, number>
  model: ModelStats
}

/** Track every repository call, so what a route fires and forgets can be waited for. */
export function trackRepo(repo: WorkoutRepository, pending: Set<Promise<unknown>>) {
  const proto = Object.getPrototypeOf(repo) as Record<string, unknown>
  const target = repo as unknown as Record<string, unknown>
  for (const name of Object.getOwnPropertyNames(proto)) {
    const own = Object.getOwnPropertyDescriptor(proto, name)?.value
    if (name === 'constructor' || typeof own !== 'function') continue
    target[name] = (...args: unknown[]) => {
      const out = (own as (...a: unknown[]) => unknown).apply(repo, args)
      if (out instanceof Promise) {
        const done = out.then(() => {}, () => {}).finally(() => pending.delete(done))
        pending.add(done)
      }
      return out
    }
  }
}

export async function drain(env: Env) {
  for (let quiet = 0; quiet < 2;) {
    if (env.pending.size) { quiet = 0; await Promise.all([...env.pending]) } else quiet++
    await new Promise(resolve => setImmediate(resolve))
  }
}

const req = (path: string, body?: unknown, method = 'POST') => new NextRequest(`http://localhost${path}`,
  body === undefined ? undefined : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const json = async <T = Record<string, unknown>>(res: Response) => (await res.json()) as T

interface State {
  sessionId: string
  phase: PeriodizationPhase
  startedAt: number
  stored: number
  baselineComplete: boolean
  baseline: Record<string, { kg: number }>
  status: string
  action: string | null
  offered: PeriodizationPhase | null
  generatedAt: string | null
}

interface Served {
  name: string
  sessionExerciseId: string
  exerciseType: string
  equipment?: string[]
  estimated1rm: number | null
  exerciseRole?: string
  deloaded?: boolean
  progressionStyle: { pct: number; reps: number; restSec: number }[] | null
}

interface WorkoutData {
  exercises: Served[]
  phaseStatus: { phase: { name: string }; isDeloadActive: boolean; isBaseline: boolean; weekNumber?: number; windowWeeks?: number } | null
  aiPrescriptionPending: boolean
  prescriptionGeneratedAt?: string
  prescriptionPhase?: PeriodizationPhase
}

/** One workout as the phone holds it until it is uploaded. */
interface Upload {
  workoutSessionId: string
  sessionId?: string
  sessionName: string
  day: string
  startedAt: number
  logs: Record<string, unknown>[]
  finish: Record<string, unknown> | null
  deload: boolean
  due: number
}

export interface SimOptions { days?: number; trace?: boolean }

export async function runSeed(env: Env, seed: number, opts: SimOptions = {}): Promise<RunResult> {
  const r = rng(seed)
  const { pool, repo, routes } = env
  const model = makeModel(seed)
  const userId = crypto.randomUUID()
  env.signInAs(userId)
  env.useModel(model.answer)
  const realFloor = new Date(vi.getRealSystemTime() - 86_400_000)

  const days = opts.days ?? 365
  const goal = r.pick(['strength', 'hypertrophy', 'powerbuilding'])
  const typeCount = r.int(3, 4)
  let today = 0
  let clock = 0
  const dayStr = (n: number) => shiftDateStr(FIRST_DAY, n)
  const at = (n: number, hour: number) => dateStrMidnightInTz(dayStr(n), TZ).getTime() + hour * 3600_000
  const setClock = (ms: number) => { clock = ms; vi.setSystemTime(ms) }
  const tick = (minutes: number) => setClock(clock + minutes * 60_000)

  const trace: string[] = []
  const did = (what: string) => { trace.push(`d${today} ${what}`); if (trace.length > 40) trace.shift() }
  const violations: Violation[] = []
  const seen = new Set<string>()
  const fail = (rule: number, code: string, detail: string) => {
    if (seen.has(code)) return
    seen.add(code)
    violations.push({ rule, code, day: today, detail, trace: trace.slice(-16) })
  }
  const counts: Record<string, number> = {}
  const count = (what: string, by = 1) => { counts[what] = (counts[what] ?? 0) + by }

  // ── The account and its program ──
  setClock(at(0, 5))
  await pool.query(
    `INSERT INTO users (id, email, password_hash, is_active, timezone, created_at) VALUES ($1, $2, 'x', true, $3, $4)`,
    [userId, `ai-year-${userId}@example.com`, TZ, new Date(clock)])

  const types = Array.from({ length: typeCount }, (_, i) => ({
    name: `Day ${'ABCD'[i]}`,
    position: i,
    timeBudgetMinutes: 60,
    exercises: (['primary', 'secondary', 'accessory'] as const).slice(0, r.int(2, 3)).map((role, j) => ({
      exerciseName: `Made-up Lift ${'ABCD'[i]}${j + 1}`,
      position: j,
      exerciseRole: role,
      muscleGroups: [['quads', 'chest', 'back', 'shoulders'][i], 'core'].slice(0, j === 2 ? 2 : 1),
    })),
  }))
  /** What the made-up person can lift once, per lift name. */
  const strength = new Map<string, number>()
  const strengthOf = (name: string) => {
    if (!strength.has(name)) strength.set(name, r.int(40, 140))
    return strength.get(name)!
  }

  try {
    // The editor never leaves a lift without a style (`defaultStyleIdForSlot`), and the style's sets are
    // what the plan falls back to when the model gives no answer.
    const style = await repo.saveProgressionStyle(userId, {
      id: '', userId, name: 'Made-up 3x8',
      sets: [1, 2, 3].map(setNumber => ({ id: '', styleId: '', setNumber, pct: 72, reps: 8, restSec: 120, useFor1rm: true })),
    })
    const saved = await repo.saveProgram(userId, {
      id: '', userId, name: 'Made-up plan', isActive: true, createdAt: new Date(clock), updatedAt: new Date(clock),
      totalWeeks: 52, trainingGoal: goal,
      sessions: types.map(t => ({ ...t, exercises: t.exercises.map(e => ({ ...e, styleId: style.id })) })),
    } as never)
    await repo.updateProgramPhaseSettings(saved.id, userId, { phaseMode: 'ai_dynamic' })
    await pool.query(`UPDATE programs SET auto_apply_prescriptions = true, created_at = $2 WHERE id = $1`, [saved.id, new Date(clock)])
    const program = async () => (await repo.getActiveProgram(userId))!

    // ── Reading the rows ──
    const states = async (): Promise<State[]> => (await pool.query(
      `SELECT sp.program_session_id AS "sessionId", sp.phase, sp.phase_started_at AS "startedAt",
              sp.sessions_in_phase AS stored, sp.baseline_complete AS "baselineComplete",
              COALESCE(sp.baseline_1rm, '{}') AS baseline, sp.prescription_status AS status,
              sp.prescription->>'phaseAction' AS action, sp.prescription->>'phase' AS offered,
              sp.prescription_generated_at AS "generatedAt"
         FROM session_periodization sp JOIN program_sessions ps ON ps.id = sp.program_session_id
        WHERE sp.user_id = $1 AND ps.deleted_at IS NULL ORDER BY ps.position`, [userId]))
      .rows.map(row => ({ ...row, startedAt: (row.startedAt as Date).getTime() }))
    const phased = (rows: State[]) => rows.filter(s => s.baselineComplete && s.phase !== 'baseline')
    const stamp = (rows: State[]) => phased(rows).map(s => `${s.sessionId.slice(0, 4)}:${s.phase}@${s.startedAt}`).join(' ')

    const completions = async () => (await pool.query(
      `SELECT ws.session_id AS "sessionId", ws.completed_at AS "completedAt", ws.plan_phase AS "planPhase",
              ws.phase_type AS "phaseType"
         FROM workout_sessions ws
        WHERE ws.user_id = $1 AND ws.deleted_at IS NULL AND ws.completed_at IS NOT NULL AND ws.session_id IS NOT NULL
          AND EXISTS (SELECT 1 FROM exercise_logs el WHERE el.workout_session_id = ws.id AND el.deleted_at IS NULL)`,
      [userId])).rows as { sessionId: string; completedAt: Date; planPhase: string | null; phaseType: string | null }[]

    // ── Rules 1 and 2 ──
    async function checkRows(when: 'before any read' | 'after the screens') {
      const rows = await states()
      const done = await completions()
      for (const s of rows) {
        const counted = done.filter(c => c.sessionId === s.sessionId && c.completedAt.getTime() >= s.startedAt
          && (c.planPhase == null || c.planPhase === s.phase))
        if (counted.length === s.stored) continue
        // On purpose between the finish and the next read: a type joining the program when its baseline
        // completes "starts at 0 and the next reconcile counts it" (`joiningPhase`, periodization.ts).
        const baseline = counted.filter(c => c.phaseType === 'baseline').length
        if (when === 'before any read' && s.stored >= counted.length - baseline && s.stored < counted.length) continue
        fail(1, `rule 1: counter differs from a recount, ${when}`, `${s.phase}: stored ${s.stored}, recount ${counted.length}`)
      }
      const tuples = new Set(phased(rows).map(s => `${s.phase}@${s.startedAt}`))
      if (tuples.size > 1) fail(2, `rule 2: session types on different phases, ${when}`, stamp(rows))
    }


    // ── Rule 4: a move goes one step, and only once ──
    let known = new Map<string, { phase: PeriodizationPhase; startedAt: number }>()
    /** After a step the app took by itself (`tapped` absent) or a phase the person picked. */
    async function followPhase(how: string, tapped?: PeriodizationPhase) {
      const rows = await states()
      for (const s of phased(rows)) {
        const before = known.get(s.sessionId)
        if (before && before.startedAt !== s.startedAt) {
          const expected = tapped ?? NEXT_PROGRAM_PHASE[before.phase]
          if (s.phase !== expected) fail(4, `rule 4: a move went to another phase than ${tapped ? 'the one tapped' : 'the next one'}`, `${how}: ${before.phase} to ${s.phase}`)
          else if (s.sessionId === phased(rows)[0].sessionId) count(`move to ${s.phase}`)
        }
      }
      known = new Map(phased(rows).map(s => [s.sessionId, { phase: s.phase, startedAt: s.startedAt }]))
    }
    /** A repeat of something already done leaves every phase and count where it was. */
    async function unchangedBy(what: string, repeat: () => Promise<unknown>) {
      const before = await states()
      await repeat()
      await drain(env)
      const after = await states()
      const shape = (rows: State[]) => `${stamp(rows)} | ${rows.map(s => s.stored).join(',')}`
      if (shape(before) !== shape(after)) fail(4, `rule 4: ${what} changed the plan`, `${shape(before)} then ${shape(after)}`)
    }

    // ── Server-clock rows that are compared with workout times ──
    const restamp = () => pool.query(
      `UPDATE prescription_shadow SET created_at = $2 WHERE user_id = $1 AND created_at > $3`,
      [userId, new Date(clock), realFloor])

    // ── The screens ──
    const params = (sessionId: string) => ({ params: Promise.resolve({ sessionId }) })
    async function openSession(sessionId: string): Promise<WorkoutData> {
      await routes.sessionState(req(`/api/ai-periodization/session/${sessionId}`), params(sessionId))
      await routes.warm(req(`/api/ai-periodization/session/${sessionId}/warm`, {}), params(sessionId))
      await drain(env)
      await restamp()
      await followPhase('warm')
      let data = await json<WorkoutData>(await routes.workoutData(req(`/api/workout-data?tab=${sessionId}`)))
      await drain(env)
      if (data.aiPrescriptionPending) {
        data = await json<WorkoutData>(await routes.workoutData(req(`/api/workout-data?tab=${sessionId}&poll=1`)))
        await drain(env)
      }
      await restamp()
      await followPhase('opening the workout')
      return data
    }


    async function compareScreens(sessionId: string, data: WorkoutData) {
      const rows = await states()
      const mine = rows.find(s => s.sessionId === sessionId)
      const progress = (await json<{ progress: { timeline: { currentPhase: string; weekNumber: number; windowWeeks: number } | null } | null }>(
        await routes.planProgress(req('/api/ai-periodization/plan-progress')))).progress
      const overview = await json<{ sessions: { sessionId: string; state: { phase: string; sessionsInPhase: number } | null }[] }>(await routes.overview())
      const all = await json<{ perSession: Record<string, WorkoutData> }>(await routes.workoutData(req('/api/workout-data?tab=all')))
      const card = await json<{ sessionName?: string; source?: string; exercises?: { sessionExerciseId: string; sets: { reps: number }[] }[] }>(await routes.nextPrescription())
      await drain(env)
      await followPhase('reading the screens')

      for (const o of overview.sessions) {
        const s = rows.find(x => x.sessionId === o.sessionId)
        if (s && o.state && o.state.phase !== s.phase) fail(5, 'rule 5: program overview names another phase', `${o.state.phase}, stored ${s.phase}`)
      }
      const shared = phased(rows)[0]
      const line = progress?.timeline
      if (shared && line && line.currentPhase !== shared.phase) fail(5, 'rule 5: plan progress names another phase', `${line.currentPhase}, stored ${shared.phase}`)
      if (!mine) return
      for (const [screen, view] of [['workout screen', data], ['workout list', all.perSession[sessionId]]] as const) {
        const status = view?.phaseStatus
        if (!status) continue
        const expected = !mine.baselineComplete ? 'Baseline' : phaseLongLabel(mine.phase)
        if (status.phase.name !== expected) fail(5, `rule 5: ${screen} names another phase`, `"${status.phase.name}", stored ${mine.phase}`)
        if (line && status.weekNumber != null && (status.weekNumber !== line.weekNumber || status.windowWeeks !== line.windowWeeks)) {
          fail(5, `rule 5: ${screen} and plan progress count the weeks differently`,
            `week ${status.weekNumber} of ${status.windowWeeks}, plan progress ${line.weekNumber} of ${line.windowWeeks}`)
        }
      }
      // The card previews the next session: compared only when it is the one just opened.
      const name = (await program()).sessions.find(s => s.id === sessionId)?.name
      if (card.sessionName === name && card.source === 'driving' && !data.exercises.some(e => e.deloaded)) {
        for (const lift of card.exercises ?? []) {
          const same = data.exercises.find(e => e.sessionExerciseId === lift.sessionExerciseId)?.progressionStyle
          const reps = (list: { reps: number }[]) => list.map(s => s.reps).join('/')
          if (same && reps(same) !== reps(lift.sets)) fail(5, 'rule 5: next-workout card and workout screen plan different reps', `${reps(lift.sets)} against ${reps(same)}`)
        }
      }
    }


    // ── Rules 3 and 6, on the plan a workout is about to be trained on ──
    /** Per lift, the top set's bar as a share of the 1RM it was worked out from. */
    const lastShare = new Map<string, number>()
    function checkPlan(data: WorkoutData) {
      for (const ex of data.exercises) {
        if (ex.exerciseType === 'bodyweight' || !ex.progressionStyle?.length) continue
        const basis = ex.estimated1rm
        if (basis == null) continue
        const role = ex.exerciseRole ?? 'primary'
        const zones = (['accumulation', 'intensification', 'realisation', 'deload'] as const).map(p => intensityZoneForRole(goal, p, role))
        // A compound: the phase zones, down to autoregulation's 10% back-off. An accessory is loaded from
        // an effort target instead, held to 40-85% (`settleAccessory`).
        const lowest = role === 'accessory' ? 40 : Math.min(DELOAD_LOWER_PCT[goal], ...zones.map(z => z.pctMin * 0.9))
        const highest = role === 'accessory' ? 85 : Math.max(...zones.map(z => z.pctMax))
        for (const set of ex.progressionStyle) {
          const bar = prescribedBar(basis, set.pct, ex.equipment)
          if (bar == null || !Number.isFinite(bar) || bar <= 0) fail(6, 'rule 6: a planned weight is zero, negative or not a number', `${bar} from ${basis} at ${set.pct}%`)
          if (!(set.pct >= lowest - 0.5 && set.pct <= highest + 0.5)) {
            fail(6, 'rule 6: a planned load is outside every zone', `${ex.name} ${role} ${set.pct}% (${lowest} to ${highest})`)
          }
        }
        const top = Math.max(...ex.progressionStyle.map(s => prescribedBar(basis, s.pct, ex.equipment) ?? 0))
        const before = lastShare.get(ex.name)
        if (before) {
          // Between two workouts: the zones' own span, with room for a plate step. The 1RM itself
          // follows what was last lifted, which the app bounds nowhere, so it is divided out.
          const span = (highest / lowest) * 1.05
          const ratio = top / basis / before
          if (ratio > span || ratio < 1 / span) fail(6, 'rule 6: the planned weight jumps further than the zones allow', `${ex.name}: ${Math.round(before * 100)}% of the 1RM to ${Math.round(100 * top / basis)}%`)
        }
        lastShare.set(ex.name, top / basis)
      }
    }

    async function checkDeloadEnds(sessionId: string) {
      const rows = await states()
      const s = rows.find(x => x.sessionId === sessionId)
      if (!s || s.phase !== 'deload') return
      // The program's limit is one training week. A week counts when a workout was finished in it
      // after the deload began; the week it began in counts only if nothing was done before it did.
      const done = await completions()
      const week = (ms: number) => weekStartForDay(toAestDay(new Date(ms), TZ))
      const startWeek = week(s.startedAt)
      const weeks = new Set(done.filter(c => c.completedAt.getTime() >= s.startedAt).map(c => week(c.completedAt.getTime())))
      if (done.some(c => c.completedAt.getTime() < s.startedAt && week(c.completedAt.getTime()) === startWeek)) weeks.delete(startWeek)
      const full = [...weeks].filter(w => w < week(clock)).length
      if (full < 1) return
      // #5210: the plan that moved the program here carries the week count of the phase it left. Only
      // such a plan has a count at all in the deload's first week.
      const plan = (await pool.query(
        `SELECT (prescription->>'programWeeksDoneAtPlan')::int AS weeks, prescription_generated_at AS at
           FROM session_periodization
          WHERE user_id = $1 AND program_session_id = $2 AND prescription_status <> 'consumed'`, [userId, sessionId])).rows[0]
      const stale = plan?.weeks > 0 && week((plan.at as Date).getTime()) === startWeek
      fail(3, `rule 3: a deload outlived its one training week${stale ? STALE_STAMP : ''}`,
        `${full} full weeks, started ${toAestDay(new Date(s.startedAt), TZ)}`)
    }

    /** A one-day deload is for one workout. */
    const trainedDeloads = new Set<string>()

    // ── The phone ──
    const records = async () => (await pool.query(
      `SELECT exercise_name, estimated_1rm FROM personal_records WHERE user_id = $1 ORDER BY 1`, [userId]))
      .rows.map(x => `${x.exercise_name}=${Number(x.estimated_1rm)}`).join(', ')

    async function sendLog(u: Upload, payload: Record<string, unknown>) {
      const parsed = LogExerciseUploadSchema.parse(payload)
      const isDeload = u.deload || parsed.exerciseDeloaded === true
      const basis = async () => (await repo.getLastRealOneRmBatch(userId, [parsed.exercise])).get(parsed.exercise)?.estimated1rm
      const before = isDeload ? { records: await records(), states: await states(), basis: await basis() } : null
      const out = await logExerciseWithRepo(repo, userId, parsed, TZ)
      await drain(env)
      if (!before) return
      const what = `${parsed.exercise}, ${u.deload ? 'deload workout' : 'deloaded lift'}`
      if (out.isPR || (await records()) !== before.records) fail(7, 'rule 7: a deload set a personal record', what)
      if ((await basis()) !== before.basis) fail(7, 'rule 7: a deload changed the 1RM the next plan loads from', `${what}: ${before.basis} to ${await basis()}`)
      for (const s of await states()) {
        const old = before.states.find(x => x.sessionId === s.sessionId)?.baseline ?? {}
        for (const [id, entry] of Object.entries(old)) {
          if (!(s.baseline[id]?.kg >= entry.kg)) fail(7, 'rule 7: a deload lowered a baseline', `${what}: ${entry.kg} to ${s.baseline[id]?.kg}`)
        }
      }
    }

    async function sendFinish(u: Upload) {
      if (!u.finish) return
      try {
        await completeWorkoutWithRepo(repo, userId, CompleteWorkoutPayloadSchema.parse(u.finish))
      } catch (err) {
        // A workout deleted before its finish arrived.
        if (!(err instanceof Error) || err.name !== 'NotFoundError') throw err
        count('finish of a deleted workout')
      }
      await drain(env)
    }

    async function upload(u: Upload) {
      did(`upload ${u.sessionName} of ${u.day} (${u.logs.length} exercises${u.finish ? ', finish' : ', never finished'})`)
      for (const log of u.logs) {
        await sendLog(u, log)
        if (r.chance(0.04)) { did('the same exercise sent twice'); await unchangedBy('a repeated exercise upload', () => sendLog(u, log)) }
      }
      await sendFinish(u)
      if (u.finish && r.chance(0.08)) { did('finish sent twice'); await unchangedBy('a second finish', () => sendFinish(u)) }
      await followPhase('an upload')
    }


    const queue: Upload[] = []

    async function train(sessionId: string) {
      const session = (await program()).sessions.find(s => s.id === sessionId)!
      setClock(Math.max(clock, at(today, 17)))
      let data = await openSession(sessionId)
      did(`open ${session.name}: ${data.phaseStatus?.phase.name ?? 'no phase'}`)
      await compareScreens(sessionId, data)

      // The person and a proposed (or picked) phase: hold it, take it, tap twice, or ignore it.
      const state = (await states()).find(s => s.sessionId === sessionId)
      const offer = state && (state.action === 'transition_recommended' || state.action === 'deload_recommended') ? state.offered : null
      if (state?.baselineComplete && r.chance(offer ? 0.35 : 0.015)) {
        const roll = r.next()
        if (roll < 0.35) {
          const action = r.pick(['accept', 'dismiss'])
          did(`${action} the plan, twice`)
          const answer = () => routes.respond(req(`/api/ai-periodization/session/${sessionId}/respond`, { action }), params(sessionId))
          await answer(); await drain(env)
          await followPhase('answering the plan')
          await unchangedBy('a second answer to a plan', answer)
          count(`plan ${action}ed`)
        } else {
          const newPhase = offer && r.chance(0.8) ? offer : r.pick(['accumulation', 'intensification', 'realisation', 'deload'] as const)
          const force = !offer || newPhase !== offer
          const together = r.chance(0.5)
          did(`move to ${newPhase}${force ? ' from the phase list' : ''}, tapped twice${together ? ' at once' : ''}`)
          const tap = () => routes.transition(req(`/api/ai-periodization/session/${sessionId}/transition`, { newPhase, force }), params(sessionId))
          if (together) await Promise.all([tap(), tap()])
          else await tap()
          await drain(env)
          await followPhase('a tapped move', newPhase)
          await unchangedBy('a second tap on a phase move', tap)
          count('phase move tapped')
        }
        data = await openSession(sessionId)
        await compareScreens(sessionId, data)
      }

      await checkDeloadEnds(sessionId)
      checkPlan(data)
      const phase = (await states()).find(s => s.sessionId === sessionId)
      const deload = phase?.phase === 'deload' || data.phaseStatus?.isDeloadActive === true
      if (phase?.phase !== 'deload' && data.prescriptionGeneratedAt && data.exercises.every(e => e.deloaded)) {
        if (trainedDeloads.has(data.prescriptionGeneratedAt)) fail(3, 'rule 3: one one-day deload drove two workouts', data.prescriptionGeneratedAt)
        trainedDeloads.add(data.prescriptionGeneratedAt)
      }
      count(deload ? 'deload workouts' : 'workouts')

      const startedAt = clock
      const effort = r.pick([-1, 0, 0, 0, 1])
      const u: Upload = {
        workoutSessionId: crypto.randomUUID(), sessionId, sessionName: session.name,
        day: dayStr(today), startedAt, logs: [], finish: null, deload, due: today,
      }
      for (const [i, ex] of data.exercises.entries()) {
        const style = ex.progressionStyle?.length ? ex.progressionStyle : null
        const true1rm = strengthOf(ex.name)
        const sets = style?.length ?? 3
        const weights = Array.from({ length: sets }, (_, n) => {
          const planned = style && ex.estimated1rm ? prescribedBar(ex.estimated1rm, style[n].pct, ex.equipment) : null
          return planned && planned > 0 ? Math.min(planned, 500) : Math.max(5, Math.round(true1rm * 0.7 / 2.5) * 2.5)
        })
        const reps = Array.from({ length: sets }, (_, n) => {
          const planned = style?.[n].reps ?? 6
          return Math.min(100, Math.max(1, planned + (r.chance(0.12) ? -r.int(1, 2) : r.chance(0.1) ? 1 : 0)))
        })
        const start = startedAt + (i * 10 + 5) * 60_000
        u.logs.push({
          sessionName: session.name, sessionId, workoutSessionId: u.workoutSessionId,
          exerciseLogId: crypto.randomUUID(), setLogIds: weights.map(() => crypto.randomUUID()),
          exercise: ex.name, weights, sets, reps, localDate: u.day, workoutStartedAt: startedAt,
          setStartTimes: weights.map((_, n) => start + n * 120_000),
          setEndTimes: weights.map((_, n) => start + n * 120_000 + 40_000),
          ...(style && { progressionStyle: style.map(s => ({ pct: s.pct, reps: s.reps, restSec: s.restSec })), plannedWeights: weights }),
          rpeValues: weights.map(() => Math.min(10, Math.max(5, 8 + effort))),
          ...(deload && { intensityMode: 'deload' }),
          ...(ex.deloaded && { exerciseDeloaded: true }),
          editedAt: start,
        })
        // The person gets a little stronger, or loses a little after a gap.
        strength.set(ex.name, true1rm * (1 + 0.004 * r.next()))
      }
      const neverFinished = r.chance(0.04)
      if (!neverFinished) {
        u.finish = {
          workoutSessionId: u.workoutSessionId, completedAtMs: startedAt + 55 * 60_000,
          planGeneratedAt: data.prescriptionGeneratedAt ?? null,
          ...(data.prescriptionPhase && { planPhase: data.prescriptionPhase }),
        }
      } else count('never finished')
      tick(60)
      if (r.chance(0.08)) {
        u.due = today + r.int(1, 8)
        queue.push(u)
        count('uploaded late')
        did(`${session.name} stays on the phone until day ${u.due}`)
      } else await upload(u)
    }

    async function emptyWorkout() {
      const id = crypto.randomUUID()
      const u: Upload = {
        workoutSessionId: id, sessionName: 'Empty workout', day: dayStr(today), startedAt: clock, deload: false, due: today,
        logs: [{
          sessionName: 'Empty workout', workoutSessionId: id, exerciseLogId: crypto.randomUUID(), setLogIds: [crypto.randomUUID()],
          exercise: 'Made-up Extra', weights: [10], sets: 1, reps: [10], localDate: dayStr(today), workoutStartedAt: clock, noProgram: true,
        }],
        finish: { workoutSessionId: id, completedAtMs: clock + 20 * 60_000 },
      }
      tick(30)
      count('empty workouts')
      await upload(u)
    }

    async function deleteSomething() {
      const rows = (await pool.query(
        `SELECT el.id AS log, ws.id AS workout, el.exercise_name AS name FROM exercise_logs el
           JOIN workout_sessions ws ON ws.id = el.workout_session_id
          WHERE ws.user_id = $1 AND el.deleted_at IS NULL ORDER BY ws.started_at DESC, el.logged_at DESC LIMIT 12`,
        [userId])).rows as { log: string; workout: string; name: string }[]
      if (!rows.length) return
      const row = r.chance(0.5) ? rows[0] : r.pick(rows)
      if (r.chance(0.5)) {
        did(`delete the workout holding ${row.name}`)
        await deleteWorkoutSessionAndReconcileWithRepo(repo, userId, row.workout)
        count('workouts deleted')
      } else {
        did(`delete the exercise ${row.name}`)
        await deleteExerciseLogWithRepo(repo, userId, row.log)
        count('exercises deleted')
      }
      // The made-up person's history lost a row, so the next bar may rightly differ.
      lastShare.clear()
      await drain(env)
    }

    async function editProgram() {
      const current = await program()
      const sessions = current.sessions.map(s => ({ ...s, exercises: s.exercises.map(e => ({ ...e })) }))
      const session = r.pick(sessions)
      if (r.chance(0.5)) {
        const lift = r.pick(session.exercises)
        const name = `Made-up Swap ${today}`
        did(`swap ${lift.exerciseName} for ${name}`)
        lift.exerciseName = name
        count('lifts swapped')
      } else {
        session.timeBudgetMinutes = session.timeBudgetMinutes === 60 ? 45 : 60
        did(`edit ${session.name}: ${session.timeBudgetMinutes} minutes`)
        count('program edits')
      }
      const res = await routes.saveProgram(req('/api/workout-templates', { program: { ...current, sessions } }))
      if (!res.ok) throw new Error(`program save answered ${res.status}: ${await res.text()}`)
      await drain(env)
      await followPhase('a program edit')
    }

    let injuryUntil = 0
    let injuryId = ''
    async function injuryAndSoreness() {
      if (injuryId && today >= injuryUntil) {
        await repo.updateInjury(injuryId, userId, { resolvedDate: dayStr(today) } as never)
        did('the injury is resolved')
        injuryId = ''
        lastShare.clear()
      }
      if (!injuryId && r.chance(0.008)) {
        const muscleName = r.pick(['quads', 'chest', 'back', 'shoulders'])
        const res = await routes.addInjury(req('/api/injuries', { muscleName, severity: 'mild', startedDate: dayStr(today) }))
        if (!res.ok) throw new Error(`injury answered ${res.status}`)
        injuryId = (await json<{ id: string }>(res)).id
        injuryUntil = today + r.int(7, 25)
        count('injuries')
        did(`injury: ${muscleName}`)
        lastShare.clear()
      }
      if (r.chance(0.04)) {
        const sore = r.pick(['quads', 'chest', 'back', 'shoulders'])
        const res = await routes.push(req('/api/sync/push', { mutations: [{
          id: crypto.randomUUID(), date: dayStr(today), domain: 'mood_logs',
          payload: { energyLevel: 'ok', soreMuscles: [sore], suggestedSoreMuscles: [], editedAt: clock },
        }] }))
        if ((await json<{ processed: number }>(res)).processed !== 1) throw new Error('the soreness check-in was not stored')
        count('sore days')
        did(`sore: ${sore}`)
      }
    }

    // ── The year ──
    const breakFrom = r.int(60, 260)
    const breakTo = breakFrom + r.int(14, 30)
    let skippedWeek = false
    let mood: ModelMood = 'normal'
    let rotation = 0
    for (today = 0; today < days; today++) {
      setClock(at(today, 6))
      if (today % 7 === 0) {
        skippedWeek = today > 0 && r.chance(0.07)
        if (r.chance(0.18)) mood = r.pick(['normal', 'normal', 'deload-happy', 'move-happy', 'broken'] as const)
        model.setMood(mood)
      }
      const away = skippedWeek || (today >= breakFrom && today < breakTo)
      await injuryAndSoreness()
      if (r.chance(0.015)) await editProgram()
      if (!away) {
        const due = queue.filter(u => u.due <= today)
        while (due.length) {
          const [u] = due.splice(r.int(0, due.length - 1), 1)
          queue.splice(queue.indexOf(u), 1)
          setClock(Math.max(clock, at(today, 8)))
          await upload(u)
        }
        // About three a week.
        if (r.chance(0.44)) {
          const current = await program()
          setClock(Math.max(clock, at(today, 16)))
          const card = await json<{ session?: { id: string } }>(await routes.nextSession())
          await drain(env)
          const listed = current.sessions[rotation++ % current.sessions.length].id
          const suggested = card.session && current.sessions.some(s => s.id === card.session!.id) ? card.session.id : null
          await train(suggested && r.chance(0.6) ? suggested : listed)
          if (r.chance(0.02)) await emptyWorkout()
        }
      }
      setClock(Math.max(clock, at(today, 21)))
      if (r.chance(0.02)) await deleteSomething()
      // The end of the day: the rows as the writes left them, then as a reader leaves them.
      await checkRows('before any read')
      await routes.overview()
      await drain(env)
      await followPhase('the end of the day')
      await checkRows('after the screens')
    }

    count('days', days)
    return { seed, violations, counts, model: model.stats }
  } finally {
    await drain(env)
    await pool.query(`DELETE FROM ai_call_log WHERE user_id = $1`, [userId])
    await pool.query(`DELETE FROM users WHERE id = $1`, [userId])
  }
}
