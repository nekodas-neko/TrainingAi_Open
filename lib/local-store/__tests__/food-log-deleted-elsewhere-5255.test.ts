// #5255: the server skipped a food-log edit because that log was deleted elsewhere. The web app's
// upload engine confirms without reading back, so it has to take the food off this phone itself.
//
// Real SQLite (node:sqlite, in memory) for the store, the real sync engine around it; only the
// network, the toast, the cache eviction and the stranded-row sweeps are stubbed.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { DatabaseSync } from 'node:sqlite'

const db = { current: null as DatabaseSync | null }
vi.mock('@/lib/sqlite/sqlite-service', () => ({
  runSQL: vi.fn(async (sql: string, p: unknown[] = []) => { db.current!.prepare(sql).run(...(p as never[])) }),
  querySQL: vi.fn(async (sql: string, p: unknown[] = []) => db.current!.prepare(sql).all(...(p as never[]))),
  withTransaction: vi.fn(),
}))
const { holder, toast, invalidate } = vi.hoisted(() => ({
  holder: { store: null as unknown }, toast: { info: vi.fn(), error: vi.fn() }, invalidate: vi.fn(async () => {}),
}))
vi.mock('@/lib/local-store/index', () => ({ getLocalStore: () => holder.store }))
vi.mock('sonner', () => ({ toast }))
const { cancelReminder } = vi.hoisted(() => ({ cancelReminder: vi.fn(async () => {}) }))
vi.mock('@/lib/supplement-reminders', () => ({ cancelSupplementReminder: cancelReminder }))
vi.mock('@/lib/cache-groups', () => ({ invalidateNutritionWrite: invalidate, invalidateSupplements: invalidate }))

import { SQLiteLocalStore } from '../sqlite-backend'
import { pushMutations, _resetSyncBackoff } from '../sync-engine'
import { subscribeDroppedFoodLogs } from '../deleted-elsewhere-signal'

const USER = 'u-5255'
const DAY = '2026-12-01'
let store: SQLiteLocalStore
let dropped: string[][]
let unsubscribe: () => void

const rows = () => db.current!.prepare(`SELECT id, sync_status, deleted_at FROM food_logs ORDER BY id`).all() as Record<string, unknown>[]
const queued = () => db.current!.prepare(`SELECT id FROM mutations_outbox`).all().length
const edit = (id: string) => store.queueMutation({ userId: USER, domain: 'food_logs', date: DAY, payload: { id, quantityMultiplier: 2 } })

/** Answers every push, naming the edits of the `gone` logs as skipped. */
function server(gone: string[]) {
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => {
    const { mutations } = JSON.parse(init.body) as { mutations: { id: string; payload: { id: string; deleted?: boolean } }[] }
    return {
      ok: true,
      json: async () => ({
        processed: mutations.length,
        errors: [],
        warnings: mutations
          .filter(m => !m.payload.deleted && gone.includes(m.payload.id))
          .map(m => ({ id: m.id, warning: 'skipped: the food log was deleted' })),
      }),
    }
  }))
}

beforeEach(() => {
  _resetSyncBackoff()
  vi.clearAllMocks()
  db.current = new DatabaseSync(':memory:')
  db.current.exec(`
    CREATE TABLE sync_meta (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE mutations_outbox (
      id TEXT PRIMARY KEY, user_id TEXT, domain TEXT, date TEXT, payload TEXT, created_at TEXT,
      attempts INTEGER, last_error TEXT, status TEXT, next_retry_at TEXT);
    CREATE TABLE food_logs (
      id TEXT PRIMARY KEY, date TEXT, meal_type_id TEXT, food_item_id TEXT, saved_meal_id TEXT, meal_group_id TEXT,
      meal_group_name TEXT, quantity_multiplier REAL, logged_at TEXT, updated_at TEXT, deleted_at TEXT, sync_status TEXT);
    INSERT INTO food_logs (id, date, logged_at, sync_status) VALUES ('log-a', '${DAY}', '1', 'pending'), ('log-b', '${DAY}', '2', 'pending');
  `)
  store = new SQLiteLocalStore()
  holder.store = new Proxy(store, {
    get(target, key, receiver) {
      if (key === 'getStrandedPendingWorkouts') return async () => []
      if (key === 'requeueStrandedFoodItems' || key === 'requeueStrandedFoodTombstones') return async () => 0
      const v = Reflect.get(target, key, receiver)
      return typeof v === 'function' ? v.bind(target) : v
    },
  })
  dropped = []
  unsubscribe = subscribeDroppedFoodLogs(ids => dropped.push([...ids]))
})
afterEach(() => { unsubscribe(); vi.unstubAllGlobals() })

describe('a food-log edit the server skipped as deleted (#5255)', () => {
  it('takes that food off the phone, keeps the others, and says so once', async () => {
    server(['log-a'])
    await edit('log-a')
    await edit('log-a')
    await edit('log-b')

    await pushMutations(USER)

    expect(queued()).toBe(0)
    expect((await store.getFoodLogs(DAY)).map(r => r.id)).toEqual(['log-b'])
    expect(rows()[0]).toMatchObject({ id: 'log-a', sync_status: 'synced' })
    expect(rows()[0].deleted_at).not.toBeNull()
    await vi.waitFor(() => expect(toast.info).toHaveBeenCalledTimes(1))
    expect(toast.info.mock.calls[0][0]).toBe('A food you changed had been deleted, so the change was not saved.')
    expect(dropped).toEqual([['log-a']])
    expect(invalidate).toHaveBeenCalled()
  })

  it('says nothing when this phone is deleting the food anyway', async () => {
    server(['log-a'])
    await edit('log-a')
    await store.queueMutation({ userId: USER, domain: 'food_logs', date: DAY, payload: { id: 'log-a', deleted: true } })

    await pushMutations(USER)

    expect(queued()).toBe(0)
    expect((await store.getFoodLogs(DAY)).map(r => r.id)).toEqual(['log-b'])
    await vi.waitFor(() => expect(dropped).toHaveLength(1))
    expect(toast.info).not.toHaveBeenCalled()
  })

  it('takes a deleted supplement off the phone and says so', async () => {
    db.current!.exec(`
      CREATE TABLE supplements (id TEXT PRIMARY KEY, active INTEGER, deleted_at TEXT, updated_at TEXT, sync_status TEXT);
      INSERT INTO supplements VALUES ('sup-a', 1, NULL, '1', 'pending');
    `)
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => {
      const { mutations } = JSON.parse(init.body) as { mutations: { id: string }[] }
      return { ok: true, json: async () => ({ processed: 1, errors: [], warnings: [{ id: mutations[0].id, warning: 'skipped: the supplement was deleted' }] }) }
    }))
    await store.queueMutation({ userId: USER, domain: 'supplements', date: DAY, payload: { id: 'sup-a', name: 'Test tablet' } })

    await pushMutations(USER)

    expect(queued()).toBe(0)
    const row = db.current!.prepare(`SELECT active, deleted_at, sync_status FROM supplements`).get() as Record<string, unknown>
    expect(row).toMatchObject({ active: 0, sync_status: 'synced' })
    expect(row.deleted_at).not.toBeNull()
    await vi.waitFor(() => expect(toast.info).toHaveBeenCalledTimes(1))
    expect(toast.info.mock.calls[0][0]).toBe('A supplement you changed had been deleted, so the change was not saved.')
    // Today's reminder for it was already scheduled.
    await vi.waitFor(() => expect(cancelReminder).toHaveBeenCalledWith('sup-a'))
  })

  it('is as before against a server that says nothing', async () => {
    server([])
    await edit('log-a')

    await pushMutations(USER)

    expect(queued()).toBe(0)
    expect((await store.getFoodLogs(DAY)).map(r => r.id)).toEqual(['log-a', 'log-b'])
    expect(toast.info).not.toHaveBeenCalled()
    expect(dropped).toEqual([])
  })
})
