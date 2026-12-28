/**
 * #5264/#5265. Two phones and the web on one account: activities saved at the same few minutes,
 * edited, deleted, with answers lost and apps restarted, in an order drawn from a seed. Sometimes an
 * edit is changed again between a phone's upload and its read-back; that phone must not send it again.
 *
 * Real: the `sync/push`, `sync/pull`, `day-log` and `activity-logs` routes on Postgres, and the
 * native app's own `ActivityStore` with its queue and read-back. Made up: the screens, the delete
 * queue (one change at a time) and the network. A phone's rows are what it pulled.
 *
 * A longer run: ACTIVITY_SIM_SEEDS=2000 (ACTIVITY_SIM_FIRST_SEED to start elsewhere). Needs
 * DATABASE_URL; skips without it.
 */
import { describe, it, expect, beforeAll, vi } from 'vitest'
import { NextRequest } from 'next/server'
import type { Pool } from 'pg'
import { shiftDateStr, todayInTz } from '@trainingai/shared/date-utils'
import { rng } from './two-phone/rng'

const canRun = !!process.env.DATABASE_URL
const session = vi.hoisted(() => ({ userId: '' }))

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: session.userId, timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true, rateLimitRetryAfterSeconds: () => 1 }))
vi.mock('@/lib/observability', () => ({ reportServerError: () => {} }))
vi.mock('@/lib/observability/log-error', () => ({ logError: () => {} }))
vi.mock('@/lib/native-builds/record-sighting', () => ({ recordNativeBuildSighting: async () => {} }))
vi.mock('@/lib/health/walking-plan-service', () => ({ settleWalkingPlanSoon: () => {} }))

// Loaded by a path tsc does not follow: the store's imports reach React Native's types, which
// replace Node's timer types for the whole test type check.
const STORE = '../../../mobile/src/features/activities/data/ActivityStore'
interface Store {
  initialize(): Promise<unknown>
  sync(): Promise<unknown>
  cancel(): void
  saveRecord(payload: unknown, held?: object): Promise<void>
  noteDeleting(id: string): Promise<unknown>
  getSnapshot(): {
    error: string | null
    rows: { pending: boolean; payload: { title: string }; rejected?: { error: string; attempts: number } }[]
  }
}
interface StoreModule {
  ActivityStore: new (
    storage: object, connection: object, uuid: () => string, invalidate: () => void, now: () => number,
  ) => Store
  deadLettered: (row: object) => boolean
}

const TZ = 'Australia/Brisbane'
const SEEDS = Number(process.env.ACTIVITY_SIM_SEEDS ?? 15)
const FIRST = Number(process.env.ACTIVITY_SIM_FIRST_SEED ?? 1)
const STEPS = 30
const MINUTES = ['07:00', '07:01']

type Raw = Record<string, unknown>
type Handler = (req: NextRequest) => Promise<Response>
interface Routes { push: Handler; pull: Handler; dayLog: Handler; create: Handler; remove: Handler }

const get = (path: string) => new NextRequest(`http://localhost${path}`)
const send = (path: string, body: unknown, method = 'POST') => new NextRequest(`http://localhost${path}`, {
  method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})

async function runSeed(pool: Pool, routes: Routes, app: StoreModule, seed: number): Promise<string[]> {
  const { next: random, pick } = rng(seed)
  const userId = crypto.randomUUID()
  session.userId = userId
  const date = shiftDateStr(todayInTz(TZ), -1)
  await pool.query(`INSERT INTO users (id, email, password_hash, is_active, timezone) VALUES ($1, $2, 'x', true, $3)`,
    [userId, `activity-sim-${userId}@example.com`, TZ])

  // What the server has held, by title (one title per activity), and what someone deleted.
  const stored = new Set<string>()
  const deleted = new Set<string>()
  const serverLive = async () => (await pool.query(
    `SELECT id, title, route_polyline AS route FROM activity_logs WHERE user_id = $1 AND deleted_at IS NULL`, [userId],
  )).rows as { id: string; title: string; route: string }[]
  const noteStored = async () => { for (const row of await serverLive()) stored.add(row.title) }
  const noteDelete = async (id: string) => {
    for (const row of await serverLive()) if (row.id === id) deleted.add(row.title)
  }

  // Edits changed by someone else before their phone read them back, and any sent a second time.
  const overtaken = new Set<string>()
  const resent: string[] = []

  let clock = Date.now()
  let made = 0
  let network = { up: true, loses: 0 }
  const phones = await Promise.all([0, 1].map(async () => {
    const disk = new Map<string, string>()
    const storage = {
      get: async (key: string) => disk.get(key) ?? null,
      set: async (key: string, value: string) => void disk.set(key, value),
      remove: async (key: string) => void disk.delete(key),
    }
    const connection = {
      origin: 'https://made-up.test', userId, timezone: TZ,
      get: async (_path: string, query?: Record<string, string>) => {
        if (!network.up) throw new Error('offline')
        return (await routes.dayLog(get(`/api/day-log?date=${query!.date}`))).json()
      },
      post: async (_path: string, body: unknown) => {
        if (!network.up) throw new Error('offline')
        const [{ payload }] = (body as { mutations: { payload: Raw }[] }).mutations
        const sent = JSON.stringify(payload)
        if (overtaken.has(sent)) resent.push(String(payload.routePolyline))
        const answer = await (await routes.push(send('/api/sync/push', body))).json()
        await noteStored()
        if (random() < network.loses) throw new Error('answer lost')
        const isEdit = !String(payload.routePolyline).endsWith('-0')
        if (isEdit && random() < 0.3 && (await serverLive()).some(row => row.id === payload.id)) {
          overtaken.add(sent)
          await routes.push(send('/api/sync/push', { mutations: [{
            id: crypto.randomUUID(), domain: 'activity_logs', date,
            payload: { ...payload, routePolyline: `${payload.title}-later-${++made}` },
          }] }))
        }
        return answer
      },
    }
    const open = async () => {
      const store = new app.ActivityStore(storage, connection, () => crypto.randomUUID(), () => {}, () => clock)
      await store.initialize()
      return store
    }
    return { store: await open(), open, deletes: [] as string[], rows: new Map<string, Raw>(), since: new Date(0).toISOString() }
  }))
  type Phone = (typeof phones)[number]

  const pull = async (phone: Phone) => {
    if (!network.up) return
    for (let page = 0; page < 20; page++) {
      const delta = await (await routes.pull(get(`/api/sync/pull?since=${encodeURIComponent(phone.since)}`))).json()
      for (const row of delta.activityLogs as Raw[]) {
        if (row.deletedAt) phone.rows.delete(String(row.id))
        else phone.rows.set(String(row.id), row)
      }
      phone.since = delta.syncedAt
      if (!delta.hasMore) break
    }
  }
  const sendDeletes = async (phone: Phone) => {
    while (network.up && phone.deletes.length) {
      const id = phone.deletes[0]
      await noteDelete(id)
      await routes.push(send('/api/sync/push', { mutations: [{ id: crypto.randomUUID(), domain: 'activity_logs', date, payload: { id, deleted: true } }] }))
      if (random() < network.loses) return
      phone.deletes.shift()
    }
  }
  const sync = async (phone: Phone) => {
    await phone.store.sync()
    await sendDeletes(phone)
    await pull(phone)
  }
  const create = () => {
    const title = `A${++made}`
    return { activityType: 'walk', title, date, startTime: pick(MINUTES), durationMin: 20, routePolyline: `${title}-0` }
  }
  // The activity as a screen would hand it to the editor: the pulled row, its empty fields left out.
  const editable = (row: Raw) => ({
    id: String(row.id), date, activityType: String(row.activityType), title: String(row.title),
    startTime: String(row.startTime).slice(0, 5), durationMin: Number(row.durationMin),
    routePolyline: String(row.routePolyline),
  })

  try {
    for (let step = 0; step < STEPS; step++) {
      clock += 60 * 60 * 1000
      // Usually a phone is offline when it is used, so its changes wait while others happen.
      network = { up: random() < 0.55, loses: 0.3 }
      const phone = pick(phones)
      const shown = [...phone.rows.values()].filter(row => row.startTime)
      const action = random()
      if (action < 0.25) {
        await phone.store.saveRecord({ id: crypto.randomUUID(), ...create() })
      } else if (action < 0.45 && shown.length) {
        const row = editable(pick(shown))
        await phone.store.saveRecord({ ...row, routePolyline: `${row.title}-${step}` }, row)
      } else if (action < 0.6 && shown.length) {
        const id = String(pick(shown).id)
        await phone.store.noteDeleting(id)
        phone.deletes.push(id)
        phone.rows.delete(id)
      } else if (action < 0.68) {
        network.up = true
        await routes.create(send('/api/activity-logs', create()))
        await noteStored()
      } else if (action < 0.76) {
        const rows = await serverLive()
        if (rows.length) {
          const { id } = pick(rows)
          await noteDelete(id)
          await routes.remove(send('/api/activity-logs', { id }, 'DELETE'))
        }
      } else if (action < 0.82) {
        phone.store.cancel()
        phone.store = await phone.open()
      }
      await sync(phone)
    }
    // Everything back online, past every back-off.
    network = { up: true, loses: 0 }
    for (let round = 0; round < 8; round++) {
      for (const phone of phones) {
        clock += 24 * 60 * 60 * 1000
        await sync(phone)
      }
    }
    for (const phone of phones) await pull(phone)

    const problems: string[] = resent.map(route => `${route} was sent again after a later change`)
    const live = await serverLive()
    const held = (rows: Raw[]) => rows.map(r => `${r.id} ${r.title} ${r.route ?? r.routePolyline}`).sort().join()
    for (const [no, phone] of phones.entries()) {
      for (const row of phone.store.getSnapshot().rows) {
        // A second activity at a taken minute is refused and listed for the person; that is all.
        if (!row.pending) continue
        if (!app.deadLettered(row) || !row.rejected!.error.includes('Another activity is already logged')) {
          problems.push(`phone ${no} still holds ${row.payload.title}: ${row.rejected?.error ?? "not sent " + phone.store.getSnapshot().error}`)
        }
      }
      if (held([...phone.rows.values()]) !== held(live)) problems.push(`phone ${no} and the server differ`)
    }
    for (const row of live) {
      if (!row.route.startsWith(`${row.title}-`)) problems.push(`${row.title} carries ${row.route}`)
      if (deleted.has(row.title)) problems.push(`${row.title} came back after its delete`)
    }
    for (const title of stored) {
      if (!deleted.has(title) && !live.some(row => row.title === title)) problems.push(`${title} was lost`)
    }
    return problems
  } finally {
    for (const phone of phones) phone.store.cancel()
    await pool.query(`DELETE FROM users WHERE id = $1`, [userId])
  }
}

describe.skipIf(!canRun)('two phones and the web saving activities', () => {
  let pool: Pool
  let routes: Routes
  let app: StoreModule

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    await (await import('@/lib/data')).getRepositoryAsync()
    const activityLogs = await import('@/app/api/activity-logs/route')
    pool = getPool()
    app = await import(/* @vite-ignore */ STORE)
    routes = {
      push: (await import('@/app/api/sync/push/route')).POST as never,
      pull: (await import('@/app/api/sync/pull/route')).GET as never,
      dayLog: (await import('@/app/api/day-log/route')).GET as never,
      create: activityLogs.POST,
      remove: activityLogs.DELETE,
    }
  })

  it(`ends with the same rows and nothing lost, seeds ${FIRST} to ${FIRST + SEEDS - 1}`, async () => {
    const failed: string[] = []
    for (let seed = FIRST; seed < FIRST + SEEDS; seed++) {
      const problems = await runSeed(pool, routes, app, seed)
      if (problems.length) failed.push(`seed ${seed}: ${problems.join('; ')}`)
    }
    expect(failed).toEqual([])
  }, 30_000 + SEEDS * 2_000)
})
