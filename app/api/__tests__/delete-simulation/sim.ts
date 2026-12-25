/**
 * Simulation 5 of #5197: deletes against everything.
 *
 * What is real: every route handler and `sync/push` branch named in `kinds.ts`, the screens' reads
 * and `sync/pull`, on a real Postgres. What is made up: the account, the clock (the date only) and
 * the order in which a phone's writes arrive.
 *
 * Each kind of thing is made, deleted and then written to late, in a seeded order, all on one
 * account. The test is what the screens read: before the thing existed, with it, after the delete
 * and after Undo. A second account holds one of the same things throughout and must not change.
 */
import { NextRequest } from 'next/server'
import type { Pool } from 'pg'
import { vi } from 'vitest'
import { dateStrMidnightInTz, shiftDateStr } from '@trainingai/shared/date-utils'
import type { WorkoutRepository } from '@/lib/data/repository'
import { rng } from '../two-phone/rng'
import { drain } from '../ai-plan-year/sim'
import { KINDS, seedAccount } from './kinds'

export const TZ = 'Australia/Brisbane'
/** A Wednesday. A fixed past year, so no date in a run ever expires. */
export const TODAY = '2025-03-12'

export type Handler = (req: NextRequest, ctx?: unknown) => Promise<Response>
/** `[route module, verb]` as the test file imported it, keyed by the path under `app/api`. */
export type Routes = Record<string, Partial<Record<'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', Handler>>>

export interface Env {
  pool: Pool
  repo: WorkoutRepository
  routes: Routes
  signInAs: (userId: string) => void
  pending: Set<Promise<unknown>>
}

/** What a write was told. `status` is the HTTP status of the request that carried it. */
export interface Answer {
  status: number
  accepted: boolean
  error?: string
  retryable?: boolean
  warning?: string
  body: Record<string, unknown>
}

export interface Account {
  env: Env
  userId: string
  /** Made-up other people (friends, a trainer) this account brought in, removed with it. */
  others: string[]
  today: string
  mealType: string
  otherMealType: string
  foodId: string
  riceId: string
  styleId: string
  /** The program every account starts with, active, and its two session ids. */
  program: { id: string; dayA: string; dayB: string; lifts: Record<string, string> }
  /** Sends one outbox mutation, as a phone does. */
  push: (domain: string, payload: Record<string, unknown>, date?: string, mutationId?: string) => Promise<Answer>
  /** Calls one route handler. `id` fills the `[id]` segment. */
  call: (verb: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', route: string, opts?: {
    query?: string; body?: unknown; id?: string
  }) => Promise<Answer>
  /** Milliseconds now, on the held clock. */
  now: () => number
  /** Moves the held clock on by a minute. */
  tick: () => number
}

/** A read of one screen, by the name a kind lists it under. */
export type ReadName = keyof typeof READS

const day = (n: number) => shiftDateStr(TODAY, n)

export const READS = {
  dayLog: (a: Account) => a.call('GET', 'day-log', { query: `date=${a.today}` }),
  calendar: (a: Account) => a.call('GET', 'calendar-data', { query: 'year=2025&month=3' }),
  streak: (a: Account) => a.call('GET', 'streak-data'),
  records: (a: Account) => a.call('GET', 'personal-records'),
  week: (a: Account) => a.call('GET', 'weekly-stats'),
  muscleSets: (a: Account) => a.call('GET', 'weekly-muscle-sets'),
  year: (a: Account) => a.call('GET', 'year-review'),
  achievements: (a: Account) => a.call('GET', 'achievements'),
  timeline: (a: Account) => a.call('GET', 'day-timeline', { query: `date=${a.today}` }),
  history: (a: Account) => a.call('GET', 'exercise-history', { query: 'name=Made-up%20Press' }),
  weights: (a: Account) => a.call('GET', 'weights-summary'),
  progress: (a: Account) => a.call('GET', 'progress-summary'),
  workoutData: (a: Account) => a.call('GET', 'workout-data', { query: 'tab=all' }),
  programs: (a: Account) => a.call('GET', 'workout-templates'),
  phaseSets: (a: Account) => a.call('GET', 'phase-sets'),
  styles: (a: Account) => a.call('GET', 'progression-styles'),
  foodLogs: (a: Account) => a.call('GET', 'nutrition/food-logs', { query: `date=${a.today}` }),
  foods: (a: Account) => a.call('GET', 'nutrition/food-items'),
  nutritionWeek: (a: Account) => a.call('GET', 'nutrition/weekly-summary'),
  energy: (a: Account) => a.call('GET', 'nutrition/energy-balance', { query: `date=${a.today}` }),
  countedDays: (a: Account) => a.call('GET', 'nutrition/counted-days', { query: 'days=14' }),
  savedMeals: (a: Account) => a.call('GET', 'nutrition/saved-meals'),
  mealTypes: (a: Account) => a.call('GET', 'nutrition/meal-types'),
  mealPlans: (a: Account) => a.call('GET', 'nutrition/meal-plans'),
  planAnswers: (a: Account) => a.call('GET', 'nutrition/plan-meal-answers', { query: `date=${a.today}` }),
  body: (a: Account) => a.call('GET', 'body-metadata', { query: 'days=30' }),
  supplements: (a: Account) => a.call('GET', 'supplements'),
  activities: (a: Account) => a.call('GET', 'activity-logs', { query: 'days=30' }),
  sleep: (a: Account) => a.call('GET', 'sleep-sessions', { query: 'days=30' }),
  injuries: (a: Account) => a.call('GET', 'injuries'),
  bloodPanels: (a: Account) => a.call('GET', 'blood-panel'),
  fitnessTests: (a: Account) => a.call('GET', 'fitness-tests', { query: 'days=365' }),
  friends: (a: Account) => a.call('GET', 'friends'),
  feed: (a: Account) => a.call('GET', 'friends/feed'),
  challenges: (a: Account) => a.call('GET', 'friends/challenges'),
  goals: (a: Account) => a.call('GET', 'user/goals'),
  restDays: (a: Account) => a.call('GET', 'log-rest-day', { query: `from=${day(-30)}&to=${a.today}` }),
  reactions: (a: Account) => a.call('GET', 'friends/reactions'),
  behaviourDays: (a: Account) => a.call('GET', 'behaviour-days', { query: 'days=14' }),
  pull: (a: Account) => a.call('GET', 'sync/pull', { query: `since=${new Date(0).toISOString()}` }),
}

// ── Snapshots ───────────────────────────────────────────────────────────────

/** Stamps of when a row or an answer was written, which a delete and an Undo are meant to move. */
const STAMPS = new Set(['answeredAt', 'updatedAt', 'createdAt', 'syncedAt', 'generatedAt', 'deletedAt', 'computedAt', 'asOf', 'serverTime', 'clientEditedAt'])
export type Snapshot = Map<string, string>

function flatten(value: unknown, path: string, out: Snapshot) {
  if (Array.isArray(value)) {
    // A tombstone in a pull is how a phone learns of a delete: it shows nothing.
    const live = value.filter(v => !(v && typeof v === 'object' && (v as { deletedAt?: unknown }).deletedAt != null))
    // A saved meal's items are deleted and inserted again on every save (`updateSavedMeal`), so their
    // ids say nothing: they are read by position.
    const remade = /^savedMeals\b.*\.items$/.test(path)
    const field = (v: unknown, name: string) => (v && typeof v === 'object' ? (v as Record<string, unknown>)[name] : undefined)
    // A list with no ids (personal records) is read by exercise name, so a changed order says nothing.
    const key = (remade ? [] : ['id', 'exerciseName', 'exerciseLogId', 'name']).find(name => {
      const values = live.map(v => field(v, name))
      return values.every(v => typeof v === 'string') && new Set(values).size === values.length
    })
    // Two events at one minute have no order of their own.
    // The session names trained on one day come in no particular order.
    if (/\.(trained|completed)Days\.|^pull\.programRoster$/.test(path)) live.sort()
    if (path === 'timeline.events') live.sort((x, y) => String(field(x, 'title')).localeCompare(String(field(y, 'title'))))
    live.forEach((v, i) => {
      const item = remade && v && typeof v === 'object' ? { ...(v as object), id: undefined } : v
      flatten(item, `${path}[${key ? field(v, key) : i}]`, out)
    })
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) if (!STAMPS.has(k)) flatten(v, `${path}.${k}`, out)
  } else if (value != null && value !== '') {
    out.set(path, String(value))
  }
}

/** `drain` reads only `pending` from the other simulation's env. */
const settle = (env: Env) => drain(env as unknown as Parameters<typeof drain>[0])

export async function snapshot(a: Account, reads: readonly ReadName[]): Promise<Snapshot> {
  const out: Snapshot = new Map()
  for (const name of reads) {
    const answer = await READS[name](a)
    if (answer.status !== 200) out.set(`${name}.status`, String(answer.status))
    else flatten(answer.body, name, out)
  }
  await settle(a.env)
  return out
}

/** The paths that differ, with both values. */
export function diff(before: Snapshot, after: Snapshot, ignore: readonly RegExp[] = []): string[] {
  const out: string[] = []
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    if (before.get(key) === after.get(key) || ignore.some(r => r.test(key))) continue
    out.push(`${key}: ${before.get(key) ?? '—'} → ${after.get(key) ?? '—'}`)
  }
  return out.sort()
}

/** The paths whose value holds one of the thing's own words or numbers. */
export function marked(snap: Snapshot, markers: readonly string[]): string[] {
  return [...snap].filter(([k, v]) => markers.some(m => k.includes(m) || v.includes(m))).map(([k, v]) => `${k}: ${v}`)
}

/** A snapshot with each new id an Undo made written as the id it replaced. */
function aliased(snap: Snapshot, thing: Thing): Snapshot {
  const rename = (text: string) => (thing.aliases ?? []).reduce((out, [now, was]) => out.replaceAll(now, was), text)
  return new Map([...snap].map(([k, v]) => [rename(k), rename(v)]))
}

// ── Accounts ────────────────────────────────────────────────────────────────

export async function makeAccount(env: Env): Promise<Account> {
  const userId = crypto.randomUUID()
  env.signInAs(userId)
  let clock = dateStrMidnightInTz(TODAY, TZ).getTime() + 12 * 3600_000
  vi.setSystemTime(clock)
  await env.pool.query(
    `INSERT INTO users (id, email, password_hash, is_active, timezone, created_at, display_name, friend_code)
     VALUES ($1, $2, 'x', true, $3, $4, $5, $6)`,
    [userId, `delete-sim-${userId}@example.com`, TZ, new Date(clock - 90 * 86_400_000), `Made-up ${userId.slice(0, 6)}`, userId.slice(0, 8).toUpperCase()])

  const answer = async (res: Response): Promise<Answer> => {
    const text = await res.text()
    let body: Record<string, unknown> = {}
    try { body = text ? JSON.parse(text) : {} } catch { body = { error: text.slice(0, 200) } }
    return { status: res.status, accepted: res.status < 300, error: typeof body.error === 'string' ? body.error : undefined, body }
  }

  const account: Account = {
    env,
    userId,
    others: [],
    today: TODAY,
    mealType: '', otherMealType: '', foodId: '', riceId: '', styleId: '',
    program: { id: '', dayA: '', dayB: '', lifts: {} },
    now: () => clock,
    tick: () => { clock += 60_000; vi.setSystemTime(clock); return clock },
    async call(verb, route, opts = {}) {
      env.signInAs(userId)
      const handler = env.routes[route]?.[verb]
      if (!handler) throw new Error(`no handler for ${verb} ${route}`)
      const path = route.replace(/\[\w+\]/, opts.id ?? '')
      const req = new NextRequest(`http://localhost/api/${path}${opts.query ? `?${opts.query}` : ''}`, {
        method: verb,
        ...(opts.body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(opts.body) }),
      })
      try {
        const out = await answer(await handler(req, { params: Promise.resolve({ id: opts.id, vialId: opts.id }) }))
        await settle(env)
        return out
      } catch (err) {
        // A handler that throws is a 500 to the phone.
        return { status: 500, accepted: false, error: String((err as Error).message).slice(0, 200), body: {} }
      }
    },
    async push(domain, payload, date = TODAY, id = crypto.randomUUID()) {
      const out = await account.call('POST', 'sync/push', { body: { mutations: [{ id, date, domain, payload }] } })
      if (out.status !== 200) return out
      const errors = (out.body.errors ?? []) as { error: string; retryable?: boolean }[]
      const warnings = (out.body.warnings ?? []) as { warning: string }[]
      return {
        ...out,
        accepted: out.body.processed === 1 && errors.length === 0,
        error: errors[0]?.error,
        retryable: errors[0]?.retryable,
        warning: warnings[0]?.warning,
      }
    },
  }
  await seedAccount(account, day)
  return account
}

export async function removeAccount(env: Env, { userId, others }: Account) {
  await settle(env)
  // Meals and logs first: they hold the food rows the account cascade would delete.
  for (const table of ['food_logs', 'saved_meals', 'ai_call_log']) {
    await env.pool.query(`DELETE FROM ${table} WHERE user_id = $1`, [userId])
  }
  await env.pool.query(`DELETE FROM users WHERE id = ANY($1)`, [[userId, ...others]])
}

/** Every row the account owns directly, for the check that nobody else's delete touched it. */
export async function ownedRows(pool: Pool, userId: string): Promise<Snapshot> {
  const tables = (await pool.query(
    `SELECT table_name AS t FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'user_id'
        AND table_name IN (SELECT tablename FROM pg_tables WHERE schemaname = 'public')
        AND table_name NOT IN ('error_events', 'ai_call_log', 'native_build_sightings')
      ORDER BY 1`)).rows as { t: string }[]
  const out: Snapshot = new Map()
  for (const { t } of tables) {
    const rows = (await pool.query(`SELECT to_jsonb(x)::text AS row FROM "${t}" x WHERE user_id = $1 ORDER BY 1`, [userId])).rows
    out.set(t, rows.map(r => r.row).join('\n'))
  }
  return out
}

// ── Kinds ───────────────────────────────────────────────────────────────────

/** A write made after the delete reached the server, however long ago the phone decided it. */
export interface Late {
  name: string
  /** `decidedAt` is the phone's clock when the person made the change. */
  send: (a: Account, thing: Thing, decidedAt: number) => Promise<Answer>
  /**
   * Set for a write that adds something of its own under the deleted thing. Accepted with no
   * warning, it must then be somewhere a screen reads: this is the word or number to look for.
   */
  adds?: (thing: Thing) => string
  /** For a write that shows only as a count: whether the screen that counts it does. */
  counted?: (a: Account) => Promise<boolean>
}

export interface Thing {
  /** The thing's own names and numbers, which no screen may show once it is deleted. */
  markers: string[]
  /** Where an Undo brings it back under a new id: `[new, old]`, read as the same thing. */
  aliases?: [string, string][]
  [key: string]: unknown
}

export interface Kind {
  name: string
  /** Screens that must read as if the thing had never existed. */
  reads: ReadName[]
  /** Screens that keep it on purpose, and must read the same as before the delete. */
  keeps?: ReadName[]
  /** `before` compares with the reads from before it existed; `markers` looks for its own words. */
  compare?: 'before' | 'markers'
  /** Paths that may differ, each with the reason in the comment beside it. */
  ignore?: RegExp[]
  /** What exists before the thing, and survives it. */
  prepare?: (a: Account) => Promise<Thing>
  make: (a: Account, prepared: Thing) => Promise<Thing>
  /** Something of the thing's deleted on its own first; Undo must not bring it back. */
  apart?: (a: Account, thing: Thing) => Promise<void>
  /** Phone 0 is the outbox where the kind has one; phone 1 the other phone, or the web route. */
  remove: (a: Account, thing: Thing, phone: 0 | 1) => Promise<Answer>
  undo?: (a: Account, thing: Thing) => Promise<Answer>
  late?: Late[]
  /** How many of the thing's rows, and of what belongs to it, are still live. */
  live: (a: Account, thing: Thing) => Promise<number>
  /** A new thing with the same name, day or slot, made after the delete. */
  remake?: (a: Account, thing: Thing) => Promise<Thing>
}

export interface Violation { rule: number; kind: string; step: string; detail: string }
export interface RunResult { seed: number; violations: Violation[]; steps: number }

/** Checks one write's answer: nothing may 500 or ask to be sent again for ever. */
function badAnswer(answer: Answer, again: () => Promise<Answer>): Promise<string | null> {
  return (async () => {
    if (answer.status >= 500) return `answered ${answer.status}: ${answer.error}`
    if (!answer.retryable) return null
    const second = await again()
    return second.retryable ? `asked to be sent again twice: ${second.error}` : null
  })()
}

export async function runSeed(env: Env, seed: number, only?: string): Promise<RunResult> {
  const r = rng(seed)
  const shuffle = <T>(list: T[]) => {
    const out = [...list]
    for (let i = out.length - 1; i > 0; i--) {
      const j = r.int(0, i)
      ;[out[i], out[j]] = [out[j], out[i]]
    }
    return out
  }
  const violations: Violation[] = []
  let steps = 0

  const kinds = shuffle(KINDS.filter(k => !only || k.name === only))
  const other = await makeAccount(env)
  let account: Account | undefined
  try {
    // The bystander holds one of each.
    const theirs = new Map<string, Thing>()
    for (const kind of kinds) {
      other.tick()
      const prepared = (await kind.prepare?.(other)) ?? { markers: [] }
      theirs.set(kind.name, { ...prepared, ...(await kind.make(other, prepared)) })
    }
    await settle(env)
    const untouched = await ownedRows(env.pool, other.userId)

    account = await makeAccount(env)
    const a = account
    for (const kind of kinds) {
      const fail = (rule: number, step: string, detail: string) => violations.push({ rule, kind: kind.name, step, detail })
      const some = (list: string[]) => `${list.length} paths, ${list.slice(0, 3).join('; ')}`
      const reads = [...kind.reads, ...(kind.keeps ?? [])]
      a.tick()
      const prepared = (await kind.prepare?.(a)) ?? { markers: [] }
      a.tick()
      const before = await snapshot(a, reads)
      const thing: Thing = { ...prepared, ...(await kind.make(a, prepared)) }
      if (kind.apart) { a.tick(); await kind.apart(a, thing) }
      a.tick()
      const withIt = await snapshot(a, reads)
      if (diff(before, withIt).length === 0) fail(0, 'make', 'no screen read shows it, so the run proves nothing')

      const only_ = (snap: Snapshot, names: ReadName[]) =>
        new Map([...snap].filter(([k]) => names.includes(k.split(/[.[]/)[0] as ReadName)))
      /** Rules 1 to 3, against the reads as the delete should leave them. */
      async function checkGone(step: string, after?: Snapshot, added = false): Promise<Snapshot> {
        const now = await snapshot(a, reads)
        steps++
        const gone = new Map([...only_(now, kind.reads)].filter(([k]) => !kind.ignore?.some(r => r.test(k))))
        const shown = marked(gone, thing.markers)
        if (shown.length) fail(2, step, `still shown: ${some(shown)}`)
        else if (!after && kind.compare !== 'markers') {
          const left = diff(only_(before, kind.reads), gone, kind.ignore)
          if (left.length) fail(2, step, `differs from before it existed: ${some(left)}`)
        }
        if (after) {
          const moved = diff(only_(after, kind.reads), gone, kind.ignore)
          if (moved.length) fail(1, step, `changed after the delete: ${some(moved)}`)
        } else if (kind.keeps && !added) {
          const lost = diff(only_(withIt, kind.keeps), only_(now, kind.keeps), kind.ignore)
          if (lost.length) fail(3, step, `history changed: ${some(lost)}`)
        }
        const left = await kind.live(a, thing)
        if (left) fail(1, step, `${left} rows still live`)
        return now
      }
      async function write(step: string, send: () => Promise<Answer>): Promise<Answer> {
        a.tick()
        const answer = await send()
        const bad = await badAnswer(answer, send)
        if (bad) fail(6, step, bad)
        return answer
      }
      const undoAndCheck = async (step: string) => {
        const answer = await write(step, () => kind.undo!(a, thing))
        const back = aliased(await snapshot(a, reads), thing)
        steps++
        const changed = diff(withIt, back, kind.ignore)
        if (changed.length) fail(5, step, `${answer.accepted ? 'accepted' : `refused (${answer.error})`}, not what was there: ${some(changed)}`)
        return changed.length === 0
      }

      const decidedBefore = a.tick()
      const first = r.int(0, 1) as 0 | 1
      const removed = await write('delete', () => kind.remove(a, thing, first))
      if (!removed.accepted) fail(6, 'delete', `the delete was refused: ${removed.status} ${removed.error}`)
      let gone = await checkGone('delete')

      if (kind.undo) {
        if (await undoAndCheck('undo')) {
          await undoAndCheck('undo again')
          await write('delete after undo', () => kind.remove(a, thing, first))
          gone = await checkGone('delete after undo')
        }
      }

      const ops: { name: string; run: () => Promise<void> }[] = []
      let added = false
      for (const phone of [first, first === 0 ? 1 : 0] as (0 | 1)[]) {
        const name = phone === first ? 'the same delete again' : 'the delete from the other phone'
        ops.push({ name, run: async () => { await write(name, () => kind.remove(a, thing, phone)); await checkGone(name, gone) } })
      }
      for (const late of kind.late ?? []) {
        const when = r.chance(0.5) ? 'before' : 'after'
        const name = `${late.name}, decided ${when} the delete`
        ops.push({ name, run: async () => {
          const at = when === 'before' ? decidedBefore : a.now() + 30_000
          const answer = await write(name, () => late.send(a, thing, at))
          const stored = !!(late.adds || late.counted) && answer.accepted
          added ||= stored
          if (stored && !answer.warning) {
            // `sync/pull` carries rows to a phone's store; it is not a screen.
            const screens = [...await snapshot(a, reads)].filter(([k]) => !k.startsWith('pull.'))
            const seen = late.counted ? await late.counted(a) : marked(new Map(screens), [late.adds!(thing)]).length > 0
            if (!seen) fail(6, name, 'answered as stored, and no screen reads it')
          }
          const found = violations.length
          const now = await checkGone(name, stored ? undefined : gone, stored)
          // A write that brought the thing back is reported once; the delete is sent again so the
          // steps after it start from a deleted thing.
          if (violations.length === found) gone = now
          else if (await kind.live(a, thing)) await write('delete again after it came back', () => kind.remove(a, thing, first))
        } })
      }
      for (const op of shuffle(ops)) await op.run()

      if (kind.undo) {
        await write('undo after the late writes', () => kind.undo!(a, thing))
        const back = aliased(await snapshot(a, reads), thing)
        steps++
        const changed = diff(withIt, back, kind.ignore)
        // A workout or log a late write added is meant to move the totals.
        if (changed.length && !added) fail(5, 'undo after the late writes', some(changed))
        await write('delete again', () => kind.remove(a, thing, first))
      }

      // The other account's thing, asked for by this one.
      const foreign = theirs.get(kind.name)!
      await write('delete of another account’s', () => kind.remove(a, foreign, first))
      for (const late of kind.late ?? []) await write(`${late.name} on another account’s`, () => late.send(a, foreign, a.now()))
      if (kind.undo) await write('undo of another account’s', () => kind.undo!(a, foreign))

      if (kind.remake) {
        a.tick()
        const made = await kind.remake(a, thing)
        const now = await snapshot(a, reads)
        steps++
        if (!marked(now, made.markers).length) fail(7, 'made again', 'the new one is not shown')
        const old = marked(only_(now, kind.reads), thing.markers.filter(m => !made.markers.includes(m)))
          .filter(line => !kind.ignore?.some(r => r.test(line.split(': ')[0])))
        if (old.length) fail(7, 'made again', `carries the old one’s: ${some(old)}`)
        if (kind.undo) {
          const answer = await write('undo over the new one', () => kind.undo!(a, thing))
          const after = await snapshot(a, reads)
          const lost = marked(now, made.markers).filter(line => !marked(after, made.markers).includes(line))
          if (lost.length) fail(7, 'undo over the new one', `${answer.status}, the new one lost: ${some(lost)}`)
        }
      }
    }

    await settle(env)
    const after = await ownedRows(env.pool, other.userId)
    for (const [table, rows] of after) {
      if (untouched.get(table) !== rows) violations.push({ rule: 8, kind: table, step: 'end', detail: 'the other account’s rows changed' })
    }
    return { seed, violations, steps }
  } finally {
    if (account) await removeAccount(env, account)
    await removeAccount(env, other)
  }
}
