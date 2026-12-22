// #5008 — the phone's strap queue against the real route and database: a backlog that mixes new and
// late samples uploads, and what the server refuses stays on the phone for Sync health.
//
// Needs a real Postgres (DATABASE_URL); skips without one.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-000000050082'

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: '00000000-0000-4000-8000-000000050082', timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: vi.fn(() => true) }))

const DAY = 86_400_000

// The root type check leaves `mobile/` out (it has its own), so the queue is loaded by a path the
// compiler does not follow, and typed here by what this test uses.
const QUEUE = '../../../../mobile/src/features/devices/strap/HrOutbox'
type Queue = {
  append(samples: { at: number; bpm: number; rr: number[] }[]): Promise<void>
  sync(): Promise<void>
  pending(): number
  failed(): { error: string }[]
}
type QueueClass = new (
  storage: { get(k: string): Promise<string | null>; set(k: string, v: string): Promise<void>; remove(k: string): Promise<void> },
  connection: { origin: string; userId: string; post(path: string, body: unknown): Promise<unknown> },
) => Queue

describe.skipIf(!canRun)('the phone strap queue against /api/hr-ingest (#5008)', () => {
  let pool: import('pg').Pool
  let POST: typeof import('@/app/api/hr-ingest/route').POST

  beforeAll(async () => {
    pool = (await import('@/lib/data/postgres/client')).getPool()
    ;({ POST } = await import('@/app/api/hr-ingest/route'))
    await pool.query(
      `INSERT INTO users (id, email, name, timezone) VALUES ($1, 'hr-queue-5008@local.dev', 'Queue', 'Australia/Brisbane') ON CONFLICT (id) DO NOTHING`,
      [USER])
  })
  afterAll(async () => { await pool.query('DELETE FROM users WHERE id = $1', [USER]) })

  it('stores 6, 8 and 100 days old, and keeps the 200-day-old and the future one aside', async () => {
    const values = new Map<string, string>()
    const storage = {
      get: async (k: string) => values.get(k) ?? null,
      set: async (k: string, v: string) => { values.set(k, v) },
      remove: async (k: string) => { values.delete(k) },
    }
    const { HrOutbox } = await import(/* @vite-ignore */ QUEUE) as { HrOutbox: QueueClass }
    const outbox = new HrOutbox(storage, {
      origin: 'https://example.test',
      userId: USER,
      post: async (path: string, body: unknown) => {
        const res = await POST(new Request(`http://x${path}`, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
        }))
        expect(res.status).toBe(200)
        return res.json()
      },
    })
    const at = (ms: number) => ({ at: Date.now() + ms, bpm: 120, rr: [500] })
    await outbox.append([at(-200 * DAY), at(-100 * DAY), at(-8 * DAY), at(-6 * DAY), at(0), at(DAY)])
    await outbox.sync()

    const { rows } = await pool.query<{ n: string }>('SELECT count(*) AS n FROM oura_heartrate WHERE user_id = $1', [USER])
    expect(Number(rows[0].n)).toBe(4)
    expect(outbox.pending()).toBe(0)
    expect(outbox.failed().map(x => x.error)).toEqual([
      '1 sample is older than the server keeps. Discard removes it.',
      "1 sample is dated ahead: the phone's clock was wrong. Once that time has passed, Retry saves it at that wrong time. Discard removes it.",
    ])
    const saved = JSON.parse(values.get('strap-hr-outbox.v1')!)
    expect(saved.samples).toEqual([])
    expect(saved.held.map((x: { samples: unknown[] }) => x.samples.length)).toEqual([1, 1])
  })
})
