// #5247 — a night's fingerprint changes only with what a score reads. All numbers are made up.
import { describe, expect, it } from 'vitest'
import type { SleepSession } from '@trainingai/shared/types/body'
import { changedNightDates, nightFingerprints } from '@/lib/health/rescore-nights'

const TZ = 'Australia/Brisbane'
const DAY = '2026-10-12'
const night = (respiratoryRate: number | undefined, source: string | undefined): SleepSession => ({
  id: 'n', userId: 'u', date: DAY, durationHours: 8,
  sleepStart: new Date('2026-10-11T12:00:00Z'), sleepEnd: new Date('2026-10-11T20:00:00Z'),
  createdAt: new Date('2026-10-11T21:00:00Z'), respiratoryRate, respiratoryRateSource: source,
})
const changed = (before: SleepSession, after: SleepSession) =>
  changedNightDates(nightFingerprints([before], TZ, DAY, DAY), nightFingerprints([after], TZ, DAY, DAY))

describe('a breathing rate on a night', () => {
  it.each(['health_connect', 'health_connect_native', 'apple_health'])('from %s changes nothing, as no score reads it', source => {
    expect(changed(night(undefined, undefined), night(14, source))).toEqual([])
    expect(changed(night(14, source), night(16, source))).toEqual([])
  })

  it.each(['oura_cloud', 'oura_ble'])('from %s is still a change', source => {
    expect(changed(night(undefined, undefined), night(14, source))).toEqual([DAY])
    expect(changed(night(14, source), night(16, source))).toEqual([DAY])
  })
})
