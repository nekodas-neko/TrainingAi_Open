// #5256: the server skipped an activity edit because the activity was deleted elsewhere. It no
// longer bumps the row, so no pull would remove the web app's copy: the upload engine does.
//
// Real SQLite (node:sqlite, in memory) for the store, the real sync engine around it.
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
vi.mock('@/lib/cache-groups', () => ({ invalidateActivityWrites: invalidate }))

import { SQLiteLocalStore } from '../sqlite-backend'
import { pushMutations, _resetSyncBackoff } from '../sync-engine'

const USER = 'u-5256'
const DAY = '2026-12-01'
let store: SQLiteLocalStore

const row = (id: string) => db.current!.prepare(`SELECT sync_status, deleted_at FROM activity_logs WHERE id = ?`).get(id) as Record<string, unknown>
const queued = () => db.current!.prepare(`SELECT id FROM mutations_outbox`).all().length
const queue = (payload: Record<string, unknown>) => store.queueMutation({ userId: USER, domain: 'activity_logs', date: DAY, payload })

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
          .map(m => ({ id: m.id, warning: 'skipped: the activity was deleted' })),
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
    CREATE TABLE activity_logs (id TEXT PRIMARY KEY, date TEXT, updated_at TEXT, deleted_at TEXT, sync_status TEXT);
    INSERT INTO activity_logs (id, date, sync_status) VALUES ('act-a', '${DAY}', 'pending'), ('act-b', '${DAY}', 'pending');
  `)
  store = new SQLiteLocalStore()
  holder.store = new Proxy(store, {
    get(target, key, receiver) {
      if (key === 'getStrandedPendingWorkouts') return async () => []
      if (key === 'requeueStrandedFoodItems' || key === 'requeueStrandedFoodTombstones') return async () => 0
      // Only the columns this table has.
      if (key === 'getActivityLogs') return async () => db.current!.prepare(`SELECT id FROM activity_logs WHERE deleted_at IS NULL`).all()
      if (key === 'upsertActivityLog') return async () => {}
      const v = Reflect.get(target, key, receiver)
      return typeof v === 'function' ? v.bind(target) : v
    },
  })
})
afterEach(() => { vi.unstubAllGlobals() })

describe('an activity edit the server skipped as deleted (#5256)', () => {
  it('takes that activity off the phone, keeps the others, and says so once', async () => {
    server(['act-a'])
    await queue({ id: 'act-a', title: 'One' })
    await queue({ id: 'act-a', title: 'Two' })
    await queue({ id: 'act-b', title: 'Other' })

    await pushMutations(USER)

    expect(queued()).toBe(0)
    expect(row('act-a')).toMatchObject({ sync_status: 'synced' })
    expect(row('act-a').deleted_at).not.toBeNull()
    expect(row('act-b').deleted_at).toBeNull()
    await vi.waitFor(() => expect(toast.info).toHaveBeenCalledTimes(1))
    expect(toast.info.mock.calls[0][0]).toBe('An activity you changed had been deleted, so the change was not saved.')
    expect(invalidate).toHaveBeenCalled()
  })

  it('says nothing when this phone is deleting the activity anyway', async () => {
    server(['act-a'])
    await queue({ id: 'act-a', title: 'One' })
    await queue({ id: 'act-a', deleted: true })

    await pushMutations(USER)

    expect(queued()).toBe(0)
    await vi.waitFor(() => expect(invalidate).toHaveBeenCalled())
    expect(toast.info).not.toHaveBeenCalled()
  })
})
