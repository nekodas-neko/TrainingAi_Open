// #4928: blood oxygen and breathing rate that arrived through an aggregator (Health Connect, Apple
// Health) are stored and shown, and move no score, rest check or plan. All numbers are made up.
import { describe, it, expect } from 'vitest'
import { resolveReadinessNightInputs, illnessNightFields, compositeNightFields } from '@/lib/health/readiness-night-inputs'
import { computeIllnessRadar, applyIllnessSuppression } from '@trainingai/shared/health/illness-radar'
import { spo2TrendReading } from '@trainingai/shared/health/recovery-trends'
import { decideDailyRest } from '@trainingai/shared/ai-periodization/daily-rest-decision'
import { prepareShadowHistory, type ShadowRawHistory } from '@trainingai/shared/health/shadow-readiness/assemble'
import { nightSessions, canonicalNightsByDate } from '@trainingai/shared/health/sleep-night'
import { AGGREGATOR_SOURCES } from '@trainingai/shared/health/source-rank'
import { shiftDateStr } from '@trainingai/shared/date-utils'
import type { BodyMetrics, SleepSession } from '@trainingai/shared/types/body'

const TZ = 'Australia/Brisbane'
const TODAY = '2030-01-30'
const days = Array.from({ length: 30 }, (_, i) => shiftDateStr(TODAY, i - 29))

function night(date: string, over: Partial<SleepSession> = {}): SleepSession {
  const wake = new Date(`${date}T06:30:00+10:00`)
  return {
    id: `n-${date}`, userId: 'u1', date, createdAt: wake,
    sleepStart: new Date(wake.getTime() - 8 * 3_600_000), sleepEnd: wake, durationHours: 8,
    ...over,
  }
}

function readiness(source: string, breathing: ((i: number) => number | null) | null) {
  const last = (i: number) => i === days.length - 1
  const night_ = resolveReadinessNightInputs({
    today: TODAY,
    summaries: [],
    bodyMetrics: days.map((date, i) => ({
      date, restingHeartRate: last(i) ? 66 : 60 + (i % 2), restingHeartRateSource: source,
      hrvMs: 40 + (i % 2), hrvSource: source,
    })),
    nights: days.map((date, i) => ({
      date, durationHours: 7, durationSource: source,
      respiratoryRate: breathing?.(i) ?? null, respiratoryRateSource: breathing ? source : null,
    })),
    temperatureDeviations: [],
    recoveryContributors: [],
  })
  const radar = computeIllnessRadar(illnessNightFields(night_))
  return {
    composite: compositeNightFields(night_),
    radar,
    score: applyIllnessSuppression(70, radar.readinessSuppression),
  }
}

const raisedLast = (i: number) => (i === days.length - 1 ? 20 : 14 + (i % 2) * 0.4)

function rest(rows: BodyMetrics[]) {
  return decideDailyRest({
    today: TODAY, readinessScore: 80, readinessModelVersion: null, sleepTrend: null, hrvTrend: null,
    spo2Trend: spo2TrendReading(rows, []),
    consecutiveTrainingDays: 0, temperatureDeviation: null, temperatureBaselineDays: 0,
    temperatureTrusted: false, illnessFlag: null, selfReportedSick: false, energyLevel: null,
  })
}

const oxygen = (date: string, spo2Pct: number, spo2Source: string) =>
  ({ date, spo2Pct, spo2Source }) as BodyMetrics
/** Lower on the last three days than before them. */
const falling = (source: string) => days.map((d, i) => oxygen(d, i >= days.length - 3 ? 91 : 97, source))

describe('the aggregator tier', () => {
  it('is the bottom of the source ladder, whichever app it came through', () => {
    expect([...AGGREGATOR_SOURCES].sort()).toEqual(['apple_health', 'health_connect', 'health_connect_native'])
  })
})

describe.each(AGGREGATOR_SOURCES)('a person whose only source is %s', source => {
  it('gets the same readiness with and without a raised breathing rate', () => {
    const without = readiness(source, null)
    expect(readiness(source, raisedLast)).toEqual(without)
    expect(without.score).toBe(70)
  })

  it('gets the same rest advice with and without lower blood oxygen', () => {
    expect(rest(falling(source))).toEqual(rest([]))
    expect(rest(falling(source)).recommended).toBe(false)
  })
})

describe('a ring or Oura user', () => {
  it('still has their own breathing and blood oxygen scored', () => {
    expect(readiness('oura_cloud', raisedLast).score).toBe(60)
    expect(rest(falling('oura_cloud')).restSignals).toEqual(['spo2Low'])
  })

  it('keeps their own blood-oxygen trend when Health Connect fills a day the ring missed', () => {
    // The ring missed today; the newest reading is Health Connect's, which must not take over.
    const ring = falling('oura_cloud').slice(0, -1)
    const mixed = [...ring, oxygen(TODAY, 99, 'health_connect_native')]
    expect(spo2TrendReading(mixed, [])).toEqual(spo2TrendReading(ring, []))
    expect(spo2TrendReading(mixed, [])).not.toBeNull()
  })

  it('does not take a Health Connect fragment of a night into their breathing rate', () => {
    const at = (time: string) => new Date(`${TODAY}T${time}:00+10:00`)
    const early = night(TODAY, { sleepStart: at('00:00'), sleepEnd: at('03:00'), durationHours: 3 })
    const late = night(TODAY, { id: 'late', sleepStart: at('03:30'), sleepEnd: at('07:30'), durationHours: 4 })
    const hc = { respiratoryRate: 22, respiratoryRateSource: 'health_connect_native' }
    const oura = { respiratoryRate: 14, respiratoryRateSource: 'oura_cloud' }
    for (const windows of [[{ ...early, ...oura }, { ...late, ...hc }], [{ ...early, ...hc }, { ...late, ...oura }]]) {
      const [merged] = canonicalNightsByDate(nightSessions(windows, TZ), TZ)
      expect(merged).toMatchObject({ respiratoryRate: 14, respiratoryRateSource: 'oura_cloud' })
    }
    // The source is the window the rate came from, not the first window's, which may have no rate.
    for (const source of ['health_connect_native', 'oura_cloud']) {
      const bare = { ...early, respiratoryRate: null, respiratoryRateSource: source }
      const [later] = nightSessions([bare, { ...late, respiratoryRate: 14, respiratoryRateSource: 'oura_ble' }], TZ)
      expect(later).toMatchObject({ respiratoryRate: 14, respiratoryRateSource: 'oura_ble' })
    }
    // Alone, it is still shown, under its own name.
    const [alone] = nightSessions([early, { ...late, ...hc }], TZ)
    expect(alone).toMatchObject(hc)
  })
})

describe('shadow readiness', () => {
  const raw = (sessions: SleepSession[], bodyMetrics: ShadowRawHistory['bodyMetrics']): ShadowRawHistory => ({
    tz: TZ, ageYears: 40, sleepSessions: sessions, bodyMetrics, dailySummaries: [], wear: [], derived: [],
    workouts: [], program: null, setHr: [], zoneSeconds: null, unwellDates: new Set(), fuel: new Map(), weightVsPlan: new Map(),
  })

  it('leaves both out of its series', () => {
    const series = prepareShadowHistory(raw(
      days.map(d => night(d, { respiratoryRate: 15, respiratoryRateSource: 'health_connect_native' })),
      falling('health_connect_native'),
    )).series
    expect(series['body.spo2']).toEqual([])
    expect(series['body.breathing_rate']).toEqual([])
  })

  it('keeps the ring\'s', () => {
    const series = prepareShadowHistory(raw(
      days.map(d => night(d, { respiratoryRate: 15, respiratoryRateSource: 'oura_cloud' })),
      falling('oura_cloud'),
    )).series
    expect(series['body.spo2']).toHaveLength(days.length)
    expect(series['body.breathing_rate']).toHaveLength(days.length)
  })
})
