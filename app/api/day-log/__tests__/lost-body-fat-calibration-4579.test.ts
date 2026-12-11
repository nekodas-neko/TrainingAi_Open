// #4579 — the day screen showed the uncorrected scale body fat, unmarked, when the calibration read failed,
// and the phone saved that answer as a good copy. Now the route names the read (`body fat`, the name the body
// metadata and the energy balance already use), the figure served is what `main` served for the same failure
// (`lost-body-fat-calibration-4579.expected.json`), and the phone's own spec reads the answer as one to hold
// its good copy against. A healthy read is the same answer with no `degraded` key.
//
// Real route over a real Postgres, made-up account, clock at local midday.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { NextRequest } from 'next/server'
import { failRead, healRead } from '@/lib/__tests__/helpers/fail-once-repo'
import { phoneParse, phoneSpec } from '@/lib/__tests__/helpers/phone-schemas'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
// The id carries the process id, so a second copy of this file running beside it (another run, another worker) never shares rows.
const U = `00000000-0000-4000-8${String(process.pid % 1000).padStart(3, '0')}-0000045795a1`
const DAY = '2026-12-09'
const NOW = new Date('2026-12-10T02:00:00.000Z')
const GOLDEN = new URL('./lost-body-fat-calibration-4579.expected.json', import.meta.url).pathname
const capturing = !!process.env.CAPTURE_4579_GOLDEN

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: U, timezone: TZ } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))
const plan = vi.hoisted(() => ({ method: null as string | null, times: 0, hits: 0, skip: 0, within: null as string | null }))
vi.mock('@/lib/data', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/data')>()
  const { wrapRepo } = await import('@/lib/__tests__/helpers/fail-once-repo')
  return { ...actual, getRepository: async () => wrapRepo(await actual.getRepository(), plan), getRepositoryAsync: async () => wrapRepo(await actual.getRepositoryAsync(), plan) }
})

type Body = { bodyMeta: { bodyFat: number | null; bodyFatCorrected: number | null; bodyFatIsCorrected: boolean } | null; degraded?: string[] }

describe.skipIf(!canRun)('the day screen names a lost body-fat calibration read (#4579)', () => {
  let pool: import('pg').Pool
  const captured: Record<string, unknown> = {}
  const golden = () => {
    const g = JSON.parse(readFileSync(GOLDEN, 'utf8')) as Record<string, Record<string, unknown>>
    expect(Object.keys(g).length, 'the golden is empty: re-capture it on main').toBeGreaterThanOrEqual(2)
    return g
  }
  const day = async () => {
    const { GET } = await import('../route')
    const res = await GET(new NextRequest(`http://t/api/day-log?date=${DAY}`))
    expect(res.status).toBe(200)
    return await res.json() as Body
  }

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
    const { getPool } = await import('@/lib/data/postgres/client')
    pool = getPool()
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone, sex, height_cm, date_of_birth) VALUES ($1,$2,'x',$3,'male',180,'1990-01-01')`, [U, `day-bf-4579-${U}@example.com`, TZ])
    await pool.query(`INSERT INTO body_metrics (user_id, date, weight_kg, body_fat_pct, source_map) VALUES ($1,$2,80,20.0,'{"body_fat_pct":"scale_ble"}'::jsonb)`, [U, DAY])
    await pool.query(`INSERT INTO dexa_scans (user_id, scanned_on, pct_fat, source) VALUES ($1,$2,24.0,'manual')`, [U, DAY])
  })
  afterAll(async () => {
    vi.useRealTimers()
    if (process.env.CAPTURE_4579_GOLDEN) writeFileSync(process.env.CAPTURE_4579_GOLDEN, JSON.stringify(captured, null, 2) + '\n')
    await pool?.query(`DELETE FROM dexa_scans WHERE user_id = $1`, [U])
    await pool?.query(`DELETE FROM users WHERE id = $1`, [U])
  })
  beforeEach(async () => {
    healRead(plan as never); plan.hits = 0
    const { reportServerError } = await import('@/lib/observability')
    vi.mocked(reportServerError).mockClear()
    const { resetLostReadReports } = await import('@/lib/lost-read-report')
    resetLostReadReports()
  })
  const reported = async () => {
    const { reportServerError } = await import('@/lib/observability')
    return vi.mocked(reportServerError).mock.calls.map(([err, where]) => `${(where as { url: string }).url} | ${(err as Error).message}`)
  }

  it('healthy: the corrected figure main served, no degraded key', async () => {
    const body = await day()
    expect('degraded' in body).toBe(false)
    expect(body.bodyMeta?.bodyFatIsCorrected).toBe(true)
    captured.healthy = body
    if (!capturing) expect(body).toEqual(golden().healthy)
  })

  it('calibration read lost: the same figures as main served, the answer names `body fat`', async () => {
    failRead(plan, 'getBodyFatCalibration', 1, 0)
    const body = await day()
    expect(plan.hits).toBe(1)
    expect(body.bodyMeta?.bodyFatIsCorrected).toBe(false) // the uncorrected scale figure, as on main
    const { degraded, ...served } = body
    captured.lost = served
    if (!capturing) {
      expect(served).toEqual(golden().lost)
      expect(degraded).toEqual(['body fat'])
    }
  })

  it('the phone reads the marked answer, holds its good copy against it, and a write still ends the hold', async () => {
    failRead(plan, 'getBodyFatCalibration', 1, 0)
    const marked = await day()
    await phoneParse('day-log', marked)
    const spec = await phoneSpec('day-log')
    expect(spec.degraded?.(marked)).toBe(true)
    healRead(plan as never)
    expect(spec.degraded?.(await day())).toBe(false)
    expect(spec.writeEndsHold).toBe(true)
  })

  // The loss is named on the answer and leaves one report; a healthy read leaves none.
  for (const [method, name] of [['getBodyFatCalibration', 'body fat'], ['listSleepSessions', 'sleep'], ['getDerivedScoresForDay', 'scores']] as const) {
    it(`${name} lost: reported once from the day screen, however often it is opened`, async () => {
      if (capturing) return
      failRead(plan, method, Infinity)
      const first = await day()
      await day()
      expect(first.degraded).toContain(name)
      const mine = (await reported()).filter(line => line.startsWith('day-log:lost-read') && line.includes(`read lost: ${name} (`))
      expect(mine).toEqual([`day-log:lost-read | read lost: ${name} (Error: connection terminated unexpectedly)`])
    })
  }

  it('a healthy day reports nothing', async () => {
    if (capturing) return
    await day()
    expect(await reported()).toEqual([])
  })
})
