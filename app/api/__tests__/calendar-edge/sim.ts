/**
 * Simulation 4 of #5197: the calendar edges. One made-up account lives two to three weeks around an
 * edge (New Year, 29 February, a clock change, a time-zone move), doing ordinary things at awkward
 * hours, some of them uploaded late.
 *
 * What is real: every write goes through the phone's upload route (`/api/sync/push`) and the weekly
 * check-in's routes, and every read through the routes the screens call, all on a real Postgres. What
 * is made up: the person and the phone's upload queue. The clock is held, the date only.
 *
 * The ledger says what the person did and on which local day. A workout is an instant, and the app
 * reads it on the day that instant falls on in the zone the account is in NOW (`getDayLog`,
 * `getRecentTrainedDays`, weekly stats); everything else is stored under its date. The workout rules
 * are checked against that, and rule 7 reports a workout that has left the day it was done.
 */
import { NextRequest } from 'next/server'
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz'
import { vi } from 'vitest'
import {
  dateStrMidnightInTz, isCalendarDate, shiftDateStr, toAestDay, todayInTz, weekStartForDay,
} from '@trainingai/shared/date-utils'
import { computeDayStreak } from '@trainingai/shared/workout/day-streak'
import { drain, type Env as YearEnv } from '../ai-plan-year/sim'
import { rng } from '../two-phone/rng'
import type { Scenario } from './scenarios'

type Handler = (req: NextRequest) => Promise<Response>
export interface Routes {
  push: Handler
  dayLog: Handler
  calendar: Handler
  streak: () => Promise<Response>
  weeklyStats: () => Promise<Response>
  weekWindow: Handler
  monthWindow: Handler
  bodyMetadata: Handler
  foodLogs: Handler
  weeklyNutrition: () => Promise<Response>
  dayCheckin: Handler
  mood: Handler
  supplements: () => Promise<Response>
  activityLogs: Handler
  sleepSessions: Handler
  progress: () => Promise<Response>
  nextSession: () => Promise<Response>
  programWeek: () => Promise<Response>
  checkinState: Handler
  checkinSave: Handler
}

export interface Env {
  pool: YearEnv['pool']
  repo: YearEnv['repo']
  pending: YearEnv['pending']
  routes: Routes
  signInAs: (userId: string, tz: string) => void
}

export interface Violation { rule: number; code: string; day: string; detail: string; trace: string[] }
export interface RunResult { scenario: string; violations: Violation[]; counts: Record<string, number> }

export const KNOWN_CODES = {
  calendarDot: 'rule 1: the calendar dots a day whose day sheet does not list the workout',
  nightMoved: 'rule 1: a night uploaded after a time-zone move is filed on another day than it was slept',
  nightTwice: 'rule 1: a second night woken on the same date replaces the first',
  nightRelisted: 'rule 7: the sleep list puts a stored night on another day after a time-zone move',
  moved: 'rule 7: a stored workout is on another day after a time-zone move',
}

interface Mutation { id: string; domain: string; date: string; payload: Record<string, unknown> }
interface Workout {
  id: string
  /** The local day it was started on, in the zone the person was in. */
  day: string
  startedAt: number
  completedAt: number
  sessionName: string
  sessionId: string
  logIds: string[]
  sets: number
  uploaded: boolean
}

const AWKWARD = ['23:50', '00:10', '01:30', '02:30', '12:00', '18:00']
const KCAL = 100
const WATER_ML = 250

export const request = (path: string, body?: unknown) => new NextRequest(`http://localhost${path}`,
  body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

/** Every date-shaped string in an answer that is not a date that exists. */
function badDates(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') {
    if (/^\d{4}[-/]\d{2}[-/]\d{2}$/.test(value) && !isCalendarDate(value)) out.push(value)
    if (value === 'Invalid Date') out.push(value)
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) { badDates(k, out); badDates(v, out) }
  }
  return out
}

const dash = (d: string) => d.replace(/\//g, '-')
const sorted = (list: Iterable<string>) => [...list].sort()
const same = (a: Iterable<string>, b: Iterable<string>) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b))

export async function runScenario(env: Env, scenario: Scenario, seed: number): Promise<RunResult> {
  const r = rng(seed)
  const { pool, repo, routes } = env
  const userId = crypto.randomUUID()
  let tz = scenario.tz
  let clock = 0
  const setClock = (ms: number) => { clock = ms; vi.setSystemTime(ms) }
  /** The moment the wall clock reads `hhmm` on `day`: either one when the hour is repeated. */
  const instant = (day: string, hhmm: string) => {
    const first = fromZonedTime(`${day}T${hhmm}:00`, tz).getTime()
    const wall = (ms: number) => formatInTimeZone(new Date(ms), tz, 'yyyy-MM-dd HH:mm')
    const repeated = [first - 3600_000, first + 3600_000].find(other => wall(other) === wall(first))
    return repeated !== undefined && r.chance(0.5) ? repeated : first
  }

  const trace: string[] = []
  const did = (what: string) => { trace.push(`${todayInTz(tz)} ${tz} ${what}`); if (trace.length > 30) trace.shift() }
  const violations: Violation[] = []
  const seen = new Set<string>()
  const fail = (rule: number, code: string, detail: string) => {
    if (seen.has(code)) return
    seen.add(code)
    violations.push({ rule, code, day: todayInTz(tz), detail, trace: trace.slice(-12) })
  }
  const counts: Record<string, number> = {}
  const count = (what: string, by = 1) => { counts[what] = (counts[what] ?? 0) + by }

  // ── What the person did ──
  const workouts: Workout[] = []
  const food = new Map<string, string>()          // log id → day
  const water = new Map<string, number>()         // day → ml
  const steps = new Map<string, number>()
  const weights = new Map<string, number>()
  const activities = new Map<string, string>()    // id → day
  const nights = new Map<string, { start: number; end: number }>()  // wake day → the night
  /** Days whose stored night depends on the order of uploads, from a failure already filed. */
  const redated = new Set<string>()
  const supplemented = new Set<string>()
  const checkins = new Map<string, string>()      // `day|phase` → journal
  const moods = new Set<string>()
  /** Weekly check-ins saved, by the week they reviewed. */
  const savedWeeks = new Set<string>()

  // ── Routes ──
  async function read<T>(what: string, call: () => Promise<Response>): Promise<T | null> {
    const res = await call()
    await drain(env as unknown as YearEnv)
    const body = await res.json().catch(() => null)
    if (res.status >= 400 || body == null && what !== 'mood' && what !== 'day check-in') {
      fail(6, `rule 6: ${what} answered ${res.status}`, JSON.stringify(body).slice(0, 200))
      return null
    }
    const bad = badDates(body)
    if (bad.length) fail(6, `rule 6: ${what} names a date that does not exist`, bad.slice(0, 3).join(', '))
    const degraded = (body as { degraded?: string[] } | null)?.degraded
    if (degraded?.length) fail(6, `rule 6: ${what} lost a read`, degraded.join(', '))
    return body as T
  }

  /** `POST /api/sync/push` dates a typed night by its wake time in the zone of the upload. */
  const nightDay = (m: Mutation) => toAestDay(new Date(m.payload.sleepEnd as string), tz)
  const movedNight = (m: Mutation) => m.domain === 'manual_sleep' && nightDay(m) !== m.date
  async function push(mutations: Mutation[]) {
    for (const m of mutations.filter(movedNight)) {
      redated.add(m.date).add(nightDay(m))
      fail(1, KNOWN_CODES.nightMoved, `slept on ${m.date}, uploaded in ${tz} as ${nightDay(m)}`)
    }
    for (let i = 0; i < mutations.length; i += 100) {
      const batch = mutations.slice(i, i + 100)
      const answer = await read<{ processed: number; errors: { domain: string; date: string; error: string }[] }>(
        'the upload', () => routes.push(request('/api/sync/push', { mutations: batch })))
      if (!answer) continue
      // A second upload of such a night is refused: its id is already on the first date.
      for (const e of answer.errors.filter(e => !(e.domain === 'manual_sleep' && redated.has(e.date)))) fail(1, `rule 1: an upload was refused (${e.domain})`, `dated ${e.date}: ${e.error.slice(0, 160)}`)
    }
  }

  const account = async (zone: string) => {
    tz = zone
    env.signInAs(userId, zone)
    await pool.query(`UPDATE users SET timezone = $2 WHERE id = $1`, [userId, zone])
  }

  try {
    setClock(instant(scenario.from, '00:05'))
    await pool.query(
      `INSERT INTO users (id, email, password_hash, is_active, timezone, created_at) VALUES ($1, $2, 'x', true, $3, $4)`,
      [userId, `calendar-edge-${userId}@example.com`, tz, new Date(clock)])
    await account(tz)

    // ── The program, meal slot, food and supplement ──
    const style = await repo.saveProgressionStyle(userId, {
      id: '', userId, name: 'Made-up 3x8',
      sets: [1, 2, 3].map(setNumber => ({ id: '', styleId: '', setNumber, pct: 72, reps: 8, restSec: 120, useFor1rm: true })),
    })
    const saved = await repo.saveProgram(userId, {
      id: '', userId, name: 'Made-up plan', isActive: true, createdAt: new Date(clock), updatedAt: new Date(clock), totalWeeks: 52,
      sessions: ['A', 'B'].map((letter, position) => ({
        name: `Day ${letter}`, position, timeBudgetMinutes: 60,
        exercises: [{ exerciseName: `Made-up Lift ${letter}`, position: 0, exerciseRole: 'primary', muscleGroups: ['quads'], styleId: style.id }],
      })),
    } as never)
    const automatic = r.chance(0.5)
    if (automatic) {
      const [set] = await repo.listPhaseSets(userId)
      await repo.updateProgramPhaseSettings(saved.id, userId, { phaseMode: 'automatic', sessionsPerCycle: 3, phaseSetId: set?.id ?? null })
    }
    const sessions = (await repo.getActiveProgram(userId))!.sessions
    const mealType = (await repo.createMealType(userId, { name: 'Made-up meal', sortOrder: 0 } as never)).id
    const foodItem = crypto.randomUUID()
    const supplement = crypto.randomUUID()
    const mutation = (domain: string, date: string, payload: Record<string, unknown>): Mutation =>
      ({ id: crypto.randomUUID(), domain, date, payload })
    await push([
      mutation('food_items', scenario.from, { id: foodItem, name: 'Made-up food', calories: KCAL, proteinG: 25, carbsG: 0, fatG: 0, servingSizeG: 100, source: 'manual' }),
      mutation('supplements', scenario.from, { id: supplement, name: 'Made-up supplement', reminderEnabled: false, sortOrder: 0, active: true }),
    ])

    /** Everything uploaded so far, in the order it arrived, for the repeat at the end. */
    const sent: Mutation[] = []
    const queue: { due: number; mutations: Mutation[]; workout?: Workout }[] = []
    async function upload(mutations: Mutation[], workout?: Workout) {
      await push(mutations)
      sent.push(...mutations)
      if (workout) workout.uploaded = true
    }

    // ── One thing the person does ──
    /** Holds the clock at the moment, then uploads it now or leaves it on the phone. */
    async function act(index: number, make: () => { mutations: Mutation[]; workout?: Workout }) {
      const { mutations, workout } = make()
      if (r.chance(0.12)) {
        queue.push({ due: index + r.int(1, 3), mutations, workout })
        count('uploaded late')
      } else await upload(mutations, workout)
    }

    async function workoutOn(index: number, day: string) {
      const hhmm = r.pick(AWKWARD)
      const startedAt = instant(day, hhmm)
      setClock(startedAt + 55 * 60_000)
      const session = r.pick(sessions)
      const id = crypto.randomUUID()
      const sets = r.int(2, 3)
      const logId = crypto.randomUUID()
      const workout: Workout = {
        id, day: toAestDay(new Date(startedAt), tz), startedAt, completedAt: startedAt + 50 * 60_000,
        sessionName: session.name, sessionId: session.id, logIds: [logId], sets, uploaded: false,
      }
      workouts.push(workout)
      did(`workout ${session.name} at ${hhmm}`)
      count('workouts')
      await act(index, () => ({
        workout,
        mutations: [
          mutation('workout_log', day, {
            sessionName: session.name, sessionId: session.id, workoutSessionId: id, exerciseLogId: logId,
            setLogIds: Array.from({ length: sets }, () => crypto.randomUUID()), exercise: session.exercises[0].exerciseName,
            weights: Array(sets).fill(60), sets, reps: Array(sets).fill(8), localDate: day, workoutStartedAt: startedAt,
            setStartTimes: Array.from({ length: sets }, (_, n) => startedAt + (n * 10 + 1) * 60_000),
            setEndTimes: Array.from({ length: sets }, (_, n) => startedAt + (n * 10 + 2) * 60_000),
            editedAt: startedAt,
          }),
          mutation('complete_workout', day, { workoutSessionId: id, completedAtMs: workout.completedAt }),
        ],
      }))
    }

    async function ordinaryDay(index: number, day: string) {
      const at = (hhmm: string) => { setClock(instant(day, hhmm)); return hhmm }
      if (r.chance(0.7)) {
        at('23:55')
        const start = r.pick([instant(shiftDateStr(day, -1), '23:50'), instant(day, '00:10')])
        const end = instant(day, r.pick(['06:30', '07:00']))
        if (nights.has(day)) {
          redated.add(day)
          fail(1, KNOWN_CODES.nightTwice, `woke twice on ${day}: one night is stored`)
        }
        nights.set(day, { start, end })
        did(`slept from ${new Date(start).toISOString()}`)
        await act(index, () => ({ mutations: [mutation('manual_sleep', day, {
          id: crypto.randomUUID(), sleepStart: new Date(start).toISOString(), sleepEnd: new Date(end).toISOString(),
        })] }))
      }
      const moments = [r.pick(AWKWARD), r.pick(AWKWARD)]
      for (const moment of moments) {
        if (!r.chance(0.7)) continue
        at(moment)
        const id = crypto.randomUUID()
        food.set(id, day)
        did(`ate at ${moment}`)
        await act(index, () => ({ mutations: [mutation('food_logs', day, {
          id, mealTypeId: mealType, foodItemId: foodItem, quantityMultiplier: 1, loggedAt: new Date(clock).toISOString(),
        })] }))
      }
      for (const moment of [r.pick(AWKWARD), '23:50']) {
        if (!r.chance(0.7)) continue
        at(moment)
        water.set(day, (water.get(day) ?? 0) + WATER_ML)
        did(`water at ${moment}`)
        await act(index, () => ({ mutations: [mutation('body_metrics', day, { waterMlDelta: WATER_ML })] }))
      }
      if (r.chance(0.7)) {
        at('23:50')
        // Never lower than a number already sent for the day: a later upload of an older one is #5204's subject.
        const n = 1000 * (index + 1)
        steps.set(day, n)
        await upload([mutation('body_metrics', day, { steps: n })])
      }
      if (r.chance(0.5)) {
        at('00:10')
        const kg = 70 + index / 10
        weights.set(day, kg)
        await upload([mutation('body_metrics', day, { weightKg: kg })])
      }
      if (r.chance(0.5)) {
        const startTime = at(r.pick(['00:10', '12:00', '23:50']))
        const id = crypto.randomUUID()
        if (![...activities.values()].includes(day)) {
          activities.set(id, day)
          did(`walked at ${startTime}`)
          await act(index, () => ({ mutations: [mutation('activity_logs', day, {
            id, activityType: 'walk', title: 'Made-up walk', startTime, durationMin: 30, distanceKm: 2,
          })] }))
        }
      }
      if (r.chance(0.7)) {
        at('23:50')
        supplemented.add(day)
        await act(index, () => ({ mutations: [mutation('supplement_logs', day, {
          supplementId: supplement, logDate: day, takenAt: new Date(clock).toISOString(),
        })] }))
      }
      for (const [phase, hhmm] of [['morning', '02:30'], ['evening', '23:50']] as const) {
        if (!r.chance(0.6)) continue
        at(hhmm)
        const journal = `made-up ${phase} note ${index}`
        checkins.set(`${day}|${phase}`, journal)
        await upload([mutation('day_checkins', day, phase === 'morning'
          ? { phase, journal, perceivedRecovery: 3, perceivedRecoveryTouched: true }
          : { phase, journal, physicalTiredness: 3 })])
      }
      if (r.chance(0.5)) {
        at('00:10')
        moods.add(day)
        await upload([mutation('mood_logs', day, { energyLevel: 'ok', soreMuscles: [] })])
      }
    }

    // ── Reading back ──
    type DayLog = {
      exercises: { exerciseLogId: string; sets: number | null; volume: number | null }[]
      activityLogs: { id: string }[]
      bodyMeta: { steps: number | null; weightKg: number | null } | null
      sleep: { sleepStart: string | null } | null
    }
    const appDay = (w: Workout) => toAestDay(new Date(w.startedAt), tz)
    const uploaded = () => workouts.filter(w => w.uploaded)
    const dayLog = (day: string) => read<DayLog>('the day sheet', () => routes.dayLog(request(`/api/day-log?date=${day}`)))

    /** Rules 1 and 7 for one day. `late` uploads still on the phone are not expected. */
    async function checkDay(day: string) {
      const onPhone = new Set(queue.flatMap(q => q.mutations).map(m => `${m.domain}|${(m.payload.id as string) ?? m.date}`))
      const sheet = await dayLog(day)
      if (!sheet) return
      const expected = uploaded().filter(w => appDay(w) === day)
      const got = sheet.exercises.map(e => e.exerciseLogId)
      if (!same(got, expected.flatMap(w => w.logIds))) {
        fail(1, 'rule 1: the day sheet lists other workouts than the day had', `${day}: ${got.length} exercises, ${expected.length} done`)
      }
      const foods = await read<{ id: string }[]>('food logs', () => routes.foodLogs(request(`/api/nutrition/food-logs?date=${day}`)))
      const eaten = [...food].filter(([id, d]) => d === day && !onPhone.has(`food_logs|${id}`)).map(([id]) => id)
      if (foods && !same(foods.map(f => f.id), eaten)) fail(1, 'rule 1: food is on another day', `${day}: ${foods.length} shown, ${eaten.length} eaten`)
      const walked = [...activities].filter(([id, d]) => d === day && !onPhone.has(`activity_logs|${id}`)).map(([id]) => id)
      if (!same(sheet.activityLogs.map(a => a.id), walked)) fail(1, 'rule 1: an activity is on another day', `${day}: ${sheet.activityLogs.length} shown, ${walked.length} done`)
      if ((sheet.bodyMeta?.steps ?? null) !== (steps.get(day) ?? null)) fail(1, 'rule 1: steps are on another day', `${day}: ${sheet.bodyMeta?.steps} shown, ${steps.get(day)} walked`)
      if ((sheet.bodyMeta?.weightKg ?? null) !== (weights.get(day) ?? null)) fail(1, 'rule 1: a weigh-in is on another day', `${day}: ${sheet.bodyMeta?.weightKg} shown, ${weights.get(day)} weighed`)
      const nightQueued = queue.some(q => q.mutations.some(m => m.domain === 'manual_sleep' && m.date === day))
      const slept = nightQueued ? undefined : nights.get(day)?.start
      const shown = sheet.sleep?.sleepStart ? Date.parse(sheet.sleep.sleepStart) : undefined
      if (!redated.has(day) && shown !== slept) fail(1, 'rule 1: a night is on another day', `${day}: ${shown} shown, ${slept} slept`)
      for (const phase of ['morning', 'evening'] as const) {
        const row = await read<{ journal?: string } | null>('day check-in', () => routes.dayCheckin(request(`/api/day-checkin?date=${day}&phase=${phase}`)))
        const want = checkins.get(`${day}|${phase}`)
        if ((row?.journal ?? undefined) !== want) fail(1, 'rule 1: a check-in is on another day', `${day} ${phase}: ${row?.journal} shown, ${want} written`)
      }
      const mood = await read<{ energyLevel?: string } | null>('mood', () => routes.mood(request(`/api/mood?date=${day}`)))
      if (!!mood?.energyLevel !== moods.has(day)) fail(1, 'rule 1: a mood is on another day', `${day}: ${mood?.energyLevel}`)
    }

    /** The screens that answer about "today" and "this week", as the clock stands. */
    let lastCycle = 0
    let lastWeeks = -1
    let checkedAt = 0
    async function checkToday() {
      const today = todayInTz(tz)
      const monday = weekStartForDay(today)
      const week = Array.from({ length: 7 }, (_, i) => shiftDateStr(monday, i))
      const done = uploaded().filter(w => w.startedAt <= clock)
      const thisWeek = done.filter(w => week.includes(appDay(w)))
      const sum = (map: Map<string, number>, days: string[]) => days.reduce((n, d) => n + (map.get(d) ?? 0), 0)
      const queuedWater = queue.flatMap(q => q.mutations).filter(m => 'waterMlDelta' in m.payload)
      const onPhoneWater = (days: string[]) => queuedWater.filter(m => days.includes(m.date)).length * WATER_ML
      const queuedFood = new Set(queue.flatMap(q => q.mutations).filter(m => m.domain === 'food_logs').map(m => m.payload.id))
      const eatenOn = (day: string) => [...food].filter(([id, d]) => d === day && !queuedFood.has(id)).length * KCAL

      const stats = await read<{ days: { dateKey: string; volume: number; deloadVolume: number; sessions: string[] }[]; totalSessions: number; totalSets: number; totalVolumeKg: number }>(
        'weekly stats', () => routes.weeklyStats())
      const volumeOn = new Map<string, number>()
      for (const day of new Set(thisWeek.map(appDay))) {
        const sheet = await dayLog(day)
        volumeOn.set(day, sheet?.exercises.reduce((n, e) => n + (e.volume ?? 0), 0) ?? 0)
      }
      if (stats) {
        const keys = stats.days.map(d => dash(d.dateKey))
        if (JSON.stringify(keys) !== JSON.stringify(week)) fail(6, 'rule 6: weekly stats is not the seven days of this week', keys.join(' '))
        const trained = stats.days.filter(d => d.sessions.length).map(d => dash(d.dateKey))
        const expectedDays = new Set(thisWeek.map(appDay).filter(d => d <= today))
        if (!same(trained, expectedDays)) fail(2, 'rule 2: weekly stats marks other days trained', `${trained} against ${[...expectedDays]}`)
        const sets = thisWeek.reduce((n, w) => n + w.sets, 0)
        if (stats.totalSets !== sets) fail(2, 'rule 2: the week’s sets are not the sum of its days', `${stats.totalSets} against ${sets}`)
        const volume = [...volumeOn.values()].reduce((a, b) => a + b, 0)
        if (Math.abs(stats.totalVolumeKg - volume) > 1) fail(2, 'rule 2: the week’s volume is not the sum of its day sheets', `${stats.totalVolumeKg} against ${volume}`)
        const pairs = new Set(thisWeek.map(w => `${appDay(w)}|${w.sessionName}`)).size
        if (stats.totalSessions !== pairs) fail(3, 'rule 3: weekly stats counts other sessions this week', `${stats.totalSessions} against ${pairs}`)
      }

      const progress = await read<{ workouts: { completedThisWeek: number } }>('progress summary', () => routes.progress())
      const pairs = new Set(thisWeek.map(w => `${appDay(w)}|${w.sessionName}`)).size
      if (progress && progress.workouts.completedThisWeek !== pairs) fail(3, 'rule 3: "trained this week" gained or lost a day', `${progress.workouts.completedThisWeek} against ${pairs}`)

      const streak = await read<{ trainedDays: Record<string, string[]> }>('streak data', () => routes.streak())
      const expectedDays = [...new Set(done.map(appDay))].filter(d => d <= today)
      if (streak) {
        const got = Object.keys(streak.trainedDays).map(dash)
        if (!same(got, expectedDays)) fail(3, 'rule 3: the streak’s days are not the days trained', `${sorted(got)} against ${sorted(expectedDays)}`)
        const [a, b] = [computeDayStreak(got, today).current, computeDayStreak(expectedDays, today).current]
        if (a !== b) fail(3, 'rule 3: the streak broke or gained a day', `${a} against ${b}`)
      }

      const body = await read<{ recent: { date: string; waterMl: number | null }[]; weekToDate: { steps: number; waterMl: number; calories: number } }>(
        'body metadata', () => routes.bodyMetadata(request('/api/body-metadata')))
      if (body) {
        const soFar = week.filter(d => d <= today)
        if (body.weekToDate.steps !== sum(steps, soFar)) fail(2, 'rule 2: the week’s steps are not the sum of its days', `${body.weekToDate.steps} against ${sum(steps, soFar)}`)
        const drunk = sum(water, soFar) - onPhoneWater(soFar)
        if (body.weekToDate.waterMl !== drunk) fail(2, 'rule 2: the week’s water is not the sum of its days', `${body.weekToDate.waterMl} against ${drunk}`)
        const kcal = soFar.reduce((n, d) => n + eatenOn(d), 0)
        if (body.weekToDate.calories !== kcal) fail(2, 'rule 2: the week’s food is not the sum of its days', `${body.weekToDate.calories} against ${kcal}`)
        for (const row of body.recent) {
          const want = (water.get(row.date) ?? 0) - onPhoneWater([row.date])
          if ((row.waterMl ?? 0) !== want) fail(1, 'rule 1: water is on another day', `${row.date}: ${row.waterMl} against ${want}`)
        }
      }
      const nutrition = await read<{ date: string; calories: number; isToday: boolean }[]>('weekly nutrition', () => routes.weeklyNutrition())
      if (nutrition) {
        const days = Array.from({ length: 7 }, (_, i) => shiftDateStr(today, i - 6))
        if (nutrition.map(n => n.date).join() !== days.join()) fail(6, 'rule 6: weekly nutrition is not the last seven days', nutrition.map(n => n.date).join(' '))
        for (const n of nutrition) if (n.calories !== eatenOn(n.date)) fail(2, 'rule 2: weekly nutrition and the food log disagree', `${n.date}: ${n.calories} against ${eatenOn(n.date)}`)
      }

      const window = await read<{ days: { date: string; steps: number | null; weightKg: number | null; sessionVolumeKg: number | null }[] }>(
        'week window', () => routes.weekWindow(request(`/api/day-review/week-window?date=${today}`)))
      if (window) {
        const days = Array.from({ length: 8 }, (_, i) => shiftDateStr(today, i - 7))
        if (window.days.map(d => d.date).join() !== days.join()) fail(6, 'rule 6: the week window is not the eight days to today', window.days.map(d => d.date).join(' '))
        for (const d of window.days) {
          const trained = done.some(w => appDay(w) === d.date)
          if (d.steps !== (steps.get(d.date) ?? null) || d.weightKg !== (weights.get(d.date) ?? null) || (d.sessionVolumeKg != null) !== trained) {
            fail(2, 'rule 2: the week window and the days disagree', `${d.date}: ${JSON.stringify(d)}`)
          }
        }
      }
      const months = await read<{ weeks: { weekStart: string; sessionVolumeKg: number | null }[] }>(
        'month window', () => routes.monthWindow(request(`/api/weekly-review/month-window?weekStart=${today}`)))
      const thisBucket = months?.weeks.at(-1)
      if (months && (thisBucket?.weekStart !== monday || Math.abs((thisBucket.sessionVolumeKg ?? 0) - [...volumeOn.values()].reduce((a, b) => a + b, 0)) > 1)) {
        fail(2, 'rule 2: the five-week view and the week’s days disagree', JSON.stringify(thisBucket))
      }

      const supplements = await read<{ id: string; loggedToday: boolean }[]>('supplements', () => routes.supplements())
      // A day can be lived twice (a move west), so one tick may be in and a second still on the phone.
      const tookToday = sent.some(m => m.domain === 'supplement_logs' && m.date === today)
      if (supplements && supplements.find(s => s.id === supplement)?.loggedToday !== tookToday) {
        fail(1, 'rule 1: a supplement tick is on another day', `${today}: taken ${tookToday}`)
      }

      // Rule 4: what comes next, and the program's place.
      const next = await read<{ isRestDay: boolean; session?: { id: string } }>('next session', () => routes.nextSession())
      const newest = [...done].sort((a, b) => b.startedAt - a.startedAt)
      if (next && !next.isRestDay) {
        const lastDone = (id: string) => newest.find(w => w.sessionId === id)?.startedAt ?? -Infinity
        const want = newest[0] && appDay(newest[0]) === today ? newest[0].sessionId
          : [...sessions].sort((a, b) => lastDone(a.id) - lastDone(b.id) || a.position - b.position)[0].id
        if (next.session?.id !== want) fail(4, 'rule 4: the next session is not the one longest undone', `${today}`)
      }
      const place = await read<{ mode: string | null; sessionsCount?: number; cycleCurrent?: number; weeksRunning?: number }>('program week', () => routes.programWeek())
      if (place?.mode === 'cycle') {
        const anchored = uploaded().length
        if (place.sessionsCount !== anchored) fail(4, 'rule 4: the program counts other workouts than were done', `${place.sessionsCount} against ${anchored}`)
        if (place.cycleCurrent! < lastCycle) fail(4, 'rule 4: the program cycle went backwards', `${lastCycle} to ${place.cycleCurrent}`)
        lastCycle = place.cycleCurrent!
      } else if (place?.mode === 'tenure') {
        const elapsed = Math.ceil((clock - checkedAt) / (7 * 86_400_000))
        if (lastWeeks >= 0 && clock > checkedAt && (place.weeksRunning! < lastWeeks || place.weeksRunning! - lastWeeks > elapsed)) {
          fail(4, 'rule 4: the program week moved other than once a week', `${lastWeeks} to ${place.weeksRunning}`)
        }
        lastWeeks = place.weeksRunning!
      }
      checkedAt = clock

      await weeklyCheckin()
    }

    async function weeklyCheckin() {
      type State = { due: boolean; weekStart: string | null; checkin: { status: string; weekStart: string } | null }
      const ask = () => read<State>('weekly check-in', () => routes.checkinState(request('/api/weekly-checkin')))
      const state = await ask()
      if (!state?.weekStart) return
      if (weekStartForDay(state.weekStart) !== state.weekStart) fail(6, 'rule 6: the weekly check-in names a week that does not start on a Monday', state.weekStart)
      if (state.due && savedWeeks.has(state.weekStart)) fail(4, 'rule 4: a saved week’s check-in came due again', state.weekStart)
      if (!state.due || !r.chance(0.8)) return
      const save = () => routes.checkinSave(request('/api/weekly-checkin/save', {
        weekStart: state.weekStart, lifts: [], pain: null, swap: null, daysOff: null, shorterSessionMin: null,
      }))
      if (await read('saving the weekly check-in', save)) {
        savedWeeks.add(state.weekStart)
        count('weekly check-ins')
        did(`saved the check-in of week ${state.weekStart}`)
        const after = await ask()
        if (after?.due && after.weekStart === state.weekStart) fail(4, 'rule 4: a saved week’s check-in is still due', state.weekStart)
      }
    }

    async function checkMonth(month: string) {
      const [year, m] = month.split('-').map(Number)
      const calendar = await read<{ trainedDays: Record<string, string[]>; completedDays: Record<string, string[]>; activityDays: Record<string, string[]> }>(
        'the calendar', () => routes.calendar(request(`/api/calendar-data?year=${year}&month=${m}`)))
      if (!calendar) return
      const inMonth = (days: string[]) => [...new Set(days.filter(d => d.startsWith(month)))]
      const started = inMonth(uploaded().map(appDay))
      const got = Object.keys(calendar.trainedDays).map(dash)
      if (!same(got, started)) fail(2, 'rule 2: the month’s trained days are not the sum of its days', `${sorted(got)} against ${sorted(started)}`)
      const walked = inMonth([...activities.values()])
      const gotWalks = Object.keys(calendar.activityDays).map(dash)
      if (!same(gotWalks, walked)) fail(2, 'rule 2: the month’s activity days are not the sum of its days', `${sorted(gotWalks)} against ${sorted(walked)}`)
      // #4610: a dot is the day the workout was completed.
      const completed = inMonth(uploaded().map(w => toAestDay(new Date(w.completedAt), tz)))
      const dots = Object.keys(calendar.completedDays).map(dash)
      if (!same(dots, completed)) fail(2, 'rule 2: the calendar’s dots are not the days workouts were completed', `${sorted(dots)} against ${sorted(completed)}`)
      for (const w of uploaded()) {
        const dot = toAestDay(new Date(w.completedAt), tz)
        if (dot !== appDay(w) && dot.startsWith(month)) {
          const sheet = await dayLog(dot)
          if (sheet && !sheet.exercises.some(e => w.logIds.includes(e.exerciseLogId))) {
            fail(1, KNOWN_CODES.calendarDot, `started ${appDay(w)}, completed ${dot}`)
          }
        }
      }
    }

    /**
     * The list dates a night by its wake time in the zone the account is in now (`mergeByDate`), which
     * after a move is not always the day it is stored under, and two nights can land on one date.
     */
    function checkSleepList(rows: { date: string; sleepStart: string }[]) {
      const kept = [...nights].filter(([d]) => !redated.has(d)).map(([day, n]) => ({ day, ...n, now: toAestDay(new Date(n.end), tz) }))
      for (const night of kept) {
        const row = rows.find(x => Date.parse(x.sleepStart) === night.start)
        if (row?.date === night.day) continue
        const moved = row ? row.date === night.now : [...nights.values()].some(o => o.start !== night.start && toAestDay(new Date(o.end), tz) === night.now)
        if (moved) fail(7, KNOWN_CODES.nightRelisted, `slept on ${night.day}, ${row ? `listed on ${row.date}` : `left out: another night reads as ${night.now} too`} in ${tz}`)
        else fail(1, 'rule 1: the sleep list is not the nights slept', `${night.day}: ${row ? `listed on ${row.date}` : 'not listed'}`)
      }
    }

    function checkStoredDays() {
      for (const w of uploaded()) {
        if (appDay(w) !== w.day) fail(7, KNOWN_CODES.moved, `done ${w.day}, now read on ${appDay(w)} in ${tz}`)
      }
    }

    // ── The weeks ──
    let day = scenario.from
    for (let index = 0; index < scenario.days; index++) {
      const move = scenario.moves?.find(([at]) => at === index)
      if (move) {
        // Midday in the old zone; the date the person is living may repeat or be skipped.
        setClock(instant(day, '12:00'))
        await account(move[1])
        day = todayInTz(tz)
        did(`moved to ${move[1]}`)
        count('zone moves')
      }
      setClock(instant(day, '00:30'))
      for (let i = 0; i < queue.length; i++) {
        if (queue[i].due > index) continue
        const [item] = queue.splice(i--, 1)
        await upload(item.mutations, item.workout)
      }
      await ordinaryDay(index, day)
      if (r.chance(0.55)) await workoutOn(index, day)
      setClock(instant(day, '23:59'))
      await checkToday()
      checkStoredDays()
      // Just after midnight as well, where the new day opens a week, a month or another clock.
      const next = shiftDateStr(day, 1)
      const offset = (d: string) => formatInTimeZone(dateStrMidnightInTz(d, tz), tz, 'xxx')
      if (weekStartForDay(next) === next || next.endsWith('-01') || offset(day) !== offset(next)) {
        setClock(instant(next, '00:05'))
        await checkToday()
      }
      count('days')
      day = next
    }

    // ── After the edge: the late uploads arrive, then everything is sent a second time ──
    setClock(instant(day, '09:00'))
    for (const item of queue.splice(0)) await upload(item.mutations, item.workout)
    const first = shiftDateStr(scenario.from, -1)
    const all: string[] = []
    for (let d = first; d <= shiftDateStr(day, 1); d = shiftDateStr(d, 1)) all.push(d)
    for (const d of all) await checkDay(d)
    const months = [...new Set(all.map(d => d.slice(0, 7)))]
    for (const month of months) await checkMonth(month)
    await checkToday()
    checkStoredDays()

    const sleep = await read<{ date: string; sleepStart: string }[]>('the sleep list', () => routes.sleepSessions(request('/api/sleep-sessions')))
    if (sleep) checkSleepList(sleep)
    const listed = await read<{ activityLogs: { id: string }[] }>('the activity list', () => routes.activityLogs(request('/api/activity-logs?days=60')))
    if (listed && !same(listed.activityLogs.map(a => a.id), activities.keys())) {
      fail(1, 'rule 1: the activity list is not the activities done', `${listed.activityLogs.length} listed, ${activities.size} done`)
    }

    // ── Rule 5 ──
    const snapshot = async () => (await pool.query(
      `SELECT (SELECT json_agg(t ORDER BY t.id) FROM (SELECT id, started_at, completed_at, deleted_at FROM workout_sessions WHERE user_id = $1) t) AS workouts,
              (SELECT count(*) FROM exercise_logs el JOIN workout_sessions ws ON ws.id = el.workout_session_id WHERE ws.user_id = $1 AND el.deleted_at IS NULL) AS exercises,
              (SELECT count(*) FROM set_logs sl JOIN exercise_logs el ON el.id = sl.exercise_log_id JOIN workout_sessions ws ON ws.id = el.workout_session_id WHERE ws.user_id = $1 AND sl.deleted_at IS NULL) AS sets,
              (SELECT json_agg(t ORDER BY t.id) FROM (SELECT id, date, quantity_multiplier, deleted_at FROM food_logs WHERE user_id = $1) t) AS food,
              (SELECT json_agg(t ORDER BY t.date) FROM (SELECT date, weight_kg, steps, water_ml FROM body_metrics WHERE user_id = $1) t) AS body,
              (SELECT json_agg(t ORDER BY t.id) FROM (SELECT id, date, deleted_at FROM activity_logs WHERE user_id = $1) t) AS activities,
              (SELECT json_agg(t ORDER BY t.date) FROM (SELECT date, sleep_start, sleep_end, deleted_at FROM sleep_sessions WHERE user_id = $1) t) AS sleep,
              (SELECT count(*) FROM day_checkins WHERE user_id = $1) AS checkins,
              (SELECT count(*) FROM mood_logs WHERE user_id = $1) AS moods,
              (SELECT count(*) FROM supplement_logs WHERE user_id = $1 AND deleted_at IS NULL) AS supplements`,
      [userId])).rows[0] as Record<string, unknown>
    const before = await snapshot()
    // Nights of a day already reported (#5216, #5217), or that change date on this second upload, are
    // left out, with every other night of those days: which one is stored there depends on the order.
    const unsettled = new Set([...redated, ...sent.filter(movedNight).flatMap(m => [m.date, nightDay(m)])])
    await push(sent.filter(m => !(m.domain === 'manual_sleep' && (unsettled.has(m.date) || unsettled.has(nightDay(m))))))
    const after = await snapshot()
    for (const key of Object.keys(before)) {
      if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) fail(5, `rule 5: a repeated upload changed ${key}`, `${JSON.stringify(before[key]).slice(0, 120)}`)
    }
    count('mutations', sent.length)

    const weekRows = (await pool.query(
      `SELECT week_start::text AS w, count(*)::int AS n FROM weekly_checkins WHERE user_id = $1 AND deleted_at IS NULL GROUP BY 1`, [userId])).rows as { w: string; n: number }[]
    for (const row of weekRows) if (row.n > 1) fail(4, 'rule 4: a week has two check-ins', row.w)

    return { scenario: scenario.name, violations, counts }
  } finally {
    await drain(env as unknown as YearEnv)
    await pool.query(`DELETE FROM users WHERE id = $1`, [userId])
  }
}

