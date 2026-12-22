// #4338: the day screen's body-temperature reads (the ring's 28-day summary, the day Oura Cloud took
// over, and that day's Oura Cloud row) used to start one after another once everything else had
// resolved. They now start with the first batch. The response must not move, so the whole JSON is
// pinned for a night on each side of the switch and for a switch lookup that fails.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const TZ = 'Australia/Brisbane'
const st = vi.hoisted(() => ({
  switchDay: null as string | null,
  switchFails: false,
  calls: [] as string[],
  gate: null as Promise<void> | null,
}))

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: 'u1', timezone: TZ } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/data', () => ({
  getRepository: async () => ({
    getDayLog: async () => [],
    listBodyMetrics: async () => [],
    getBodyFatCalibration: async () => null,
    // The first batch: held open by a test that wants to see what has started meanwhile.
    listSleepSessions: async () => { st.calls.push('listSleepSessions'); await st.gate; return [] },
    getDerivedScoresForDay: async () => null,
    getHrForWindow: async () => [],
    listActivityLogs: async () => [],
    getOuraCloudSwitchDay: async () => {
      st.calls.push('getOuraCloudSwitchDay')
      if (st.switchFails) throw new Error('db down')
      return st.switchDay
    },
    getOuraDailySummary: async (_u: string, from: string, to: string) => {
      st.calls.push(`getOuraDailySummary ${from}..${to}`)
      return [{ date: to, tempMeanC: 34.8, tempDevC: 0.1 }]
    },
    getOuraDaily: async (_u: string, from: string, to: string) => {
      st.calls.push(`getOuraDaily ${from}..${to}`)
      return [{ date: from, temperatureDeviation: -0.3 }]
    },
  }),
}))

import { GET } from '../route'

const get = async (date: string) => (await GET(new NextRequest(`http://localhost/api/day-log?date=${date}`))).json()

describe('/api/day-log body temperature reads start early (#4338)', () => {
  beforeEach(() => { st.switchDay = null; st.switchFails = false; st.calls = []; st.gate = null })

  it('returns the same JSON before the switch day, on it, and with no switch', async () => {
    st.switchDay = '2026-10-18'
    const before = await get('2026-10-16')
    const after = await get('2026-10-19')
    st.switchDay = null
    const none = await get('2026-10-19')
    expect(before).toEqual({
      date: '2026/10/16', exercises: [], bodyMeta: null, workoutDurationsById: {}, activityLogs: [],
      sleep: null, scores: null, hr: [],
      bodyTemp: { meanC: 34.8, devC: null, source: 'ble' },
    })
    expect(after.bodyTemp).toEqual({ meanC: null, devC: -0.3, source: 'oura_cloud' })
    expect({ ...after, bodyTemp: null }).toEqual({ ...before, date: '2026/10/19', bodyTemp: null })
    expect(none).toEqual({ ...before, date: '2026/10/19' })
  })

  it('treats a failed switch lookup as no switch, as before', async () => {
    st.switchFails = true
    expect((await get('2026-10-19')).bodyTemp).toEqual({ meanC: 34.8, devC: null, source: 'ble' })
  })

  it('has started all three reads before the first batch resolves', async () => {
    st.switchDay = '2026-10-18'
    let release!: () => void
    st.gate = new Promise<void>(r => { release = r })
    const pending = get('2026-10-19')
    await vi.waitFor(() => expect(st.calls).toContain('listSleepSessions'))
    await new Promise(r => setTimeout(r, 20))
    // The batch is still open, and the three reads are already under way.
    expect(st.calls).toEqual(expect.arrayContaining([
      'getOuraDailySummary 2026-09-22..2026-10-19', 'getOuraCloudSwitchDay', 'getOuraDaily 2026-10-19..2026-10-19',
    ]))
    release()
    expect((await pending).bodyTemp).toEqual({ meanC: null, devC: -0.3, source: 'oura_cloud' })
  })

  it('does not let a read that fails while the batch is open crash the request on an unused path', async () => {
    // Before the switch the Oura Cloud row is never used, so its failure must not fail the day.
    st.switchDay = '2026-10-18'
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    try {
      const body = await get('2026-10-16')
      await new Promise(r => setTimeout(r, 10))
      expect(body.bodyTemp.source).toBe('ble')
      expect(unhandled).not.toHaveBeenCalled()
    } finally { process.off('unhandledRejection', unhandled) }
  })
})
