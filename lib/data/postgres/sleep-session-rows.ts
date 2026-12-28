/**
 * Stored sleep rows, with their Cloud period's detail, as the `SleepSession`s every reader scores.
 * Also which row is a day's main period. Pure, so the server and the offline count of a scoring
 * change (#3374) build a night the same way.
 */
import type { SleepSession } from '@trainingai/shared/types/body'
import { preferDeviceNights, isNightWindow } from '@trainingai/shared/health/sleep-night'
import { fillMissingNightSources } from '@trainingai/shared/health/per-device-normal'
import { sleepShapeFromHypnogram } from '@trainingai/shared/health/oura-sleep-detail'
import { restlessnessFromMovement } from '@trainingai/shared/health/sleep-recording'
import { ouraMovementSeries, ouraRecordingIncomplete, ouraAlgorithmVersion } from '@/lib/oura/cloud/sleep-recording-map'
import type { sleepSessions } from './schema'

/**
 * #3075 stage 3. The real onset, final wake and awakenings of an Oura Cloud row, from its period's
 * 30-second hypnogram. Nothing for a row with no usable hypnogram (a ring, manual or Health Connect
 * row joins no period), so those rows are exactly what they were; `sleepStart` and `sleepEnd` stay the bed window.
 */
export function cloudNightShape(r: { sleepPhase30Sec: string | null; bedtimeStart: Date | null }): { onsetAt?: Date; finalWakeAt?: Date; computedAwakenings?: number } {
  const shape = sleepShapeFromHypnogram(r.sleepPhase30Sec, r.bedtimeStart)
  return shape ? { onsetAt: shape.sleepOnset, finalWakeAt: shape.finalWake, computedAwakenings: shape.awakenings } : {}
}

/**
 * #3075 stages 4 and 5. The Oura connector's part: map the period's movement series, low-battery flag
 * and algorithm version into the generic night fields (`lib/oura/cloud/sleep-recording-map.ts`), and
 * count restlessness inside the sleep window (`window`: onset to final wake where the hypnogram gives
 * them, else the bed window). Each field is added only when the period gave one, so a ring, manual or
 * Health Connect row, which joins no period, is exactly what it was.
 */
export function cloudNightRecording(
  r: { movement30Sec: string | null; bedtimeStart: Date | null; lowBatteryAlert: boolean | null; sleepAlgorithmVersion: string | null },
  window: { from: Date; to: Date },
) {
  const restless = restlessnessFromMovement(ouraMovementSeries(r.movement30Sec, r.bedtimeStart), window)
  const version = ouraAlgorithmVersion(r.sleepAlgorithmVersion)
  return {
    ...(restless ? { restlessMin: restless.restlessMin, movementMeasuredMin: restless.measuredMin } : {}),
    ...(ouraRecordingIncomplete(r.lowBatteryAlert) ? { recordingIncomplete: true } : {}),
    ...(version != null ? { sourceAlgorithmVersion: version } : {}),
  }
}

export type SleepSessionRow = typeof sleepSessions.$inferSelect & {
  ouraSleepType: string | null
  sleepPhase30Sec: string | null
  bedtimeStart: Date | null
  movement30Sec: string | null
  lowBatteryAlert: boolean | null
  sleepAlgorithmVersion: string | null
}

export function toSleepSessions<T extends SleepSessionRow>(rows: T[], switchDay: string | null): SleepSession[] {
  const nightSources = (r: T) => {
    if (r.manualEntry) {
      return { durationSource: 'manual', respiratoryRateSource: 'manual', hrvSource: 'manual', avgHeartRateSource: 'manual' }
    }
    return fillMissingNightSources(r.date, {
      durationSource: r.sourceMap?.duration_hours ?? undefined,
      respiratoryRateSource: r.sourceMap?.respiratory_rate ?? undefined,
      hrvSource: r.sourceMap?.average_hrv_ms ?? undefined,
      avgHeartRateSource: r.sourceMap?.avg_heart_rate ?? undefined,
    }, switchDay)
  }
  return preferDeviceNights(rows).map(r => {
    const shape = cloudNightShape(r)
    return {
      id: r.id, userId: r.userId, date: r.date,
      sleepStart:      r.sleepStart,
      sleepEnd:        r.sleepEnd,
      durationHours:   r.durationHours   ?? undefined,
      deepSleepHours:  r.deepSleepHours  ?? undefined,
      remSleepHours:   r.remSleepHours   ?? undefined,
      lightSleepHours: r.lightSleepHours ?? undefined,
      awakHours:       r.awakHours       ?? undefined,
      createdAt:       r.createdAt,
      ouraId:          r.ouraId          ?? null,
      efficiency:      r.efficiency      ?? undefined,
      onsetLatencySec: r.onsetLatencySec ?? undefined,
      averageHrvMs:    r.averageHrvMs    ?? undefined,
      overnightHrvMs:  r.overnightHrvMs  ?? undefined,
      avgHeartRate:    r.avgHeartRate    ?? undefined,
      lowestHeartRate: r.lowestHeartRate ?? undefined,
      restlessPeriods: r.restlessPeriods ?? undefined,
      // `sleep_score` is not read (#3011): nothing of ours writes it, so a value there could only
      // be Oura's sleep score, and Oura's scores are never ours (scoring doc, rule 5).
      respiratoryRate: r.respiratoryRate ?? undefined,
      sleepPhase5Min:  r.sleepPhase5Min  ?? undefined,
      timeInBedHours:  r.timeInBedHours  ?? undefined,
      manualSleepStart: r.manualSleepStart ?? null,
      manualEntry:     r.manualEntry,
      partialNightAt:  r.partialNightAt ?? null,
      ...nightSources(r),
      ouraSleepType:   r.ouraSleepType   ?? null,
      ...shape,
      ...cloudNightRecording(r, { from: shape.onsetAt ?? r.sleepStart, to: shape.finalWakeAt ?? r.sleepEnd }),
    }
  })
}

/** A stored row with its Cloud period's type, as the main-period rule reads it. */
export interface MainSleepRow {
  date: string
  sleep_type: string | null
  sleep_start: Date | string
  sleep_end: Date | string
  duration_hours: number | null
}

export const mainWindowOf = (r: MainSleepRow) =>
  ({ sleepStart: new Date(r.sleep_start), sleepEnd: new Date(r.sleep_end), durationHours: r.duration_hours })

/**
 * The rule behind `getOuraMainSleepPeriods`, over rows already read: one row per date, the longest
 * `long_sleep`, else the longest `sleep` that is a night window. Also run over an export when a change
 * to the night's figure is counted (#3374).
 */
export function pickMainSleepRows<T extends MainSleepRow>(rows: readonly T[], tz: string): T[] {
  const long = (r: T) => (r.sleep_type === 'long_sleep' ? 1 : 0)
  const ordered = [...rows].sort((a, b) =>
    long(b) - long(a) || (b.duration_hours ?? -1) - (a.duration_hours ?? -1) ||
    new Date(a.sleep_start).getTime() - new Date(b.sleep_start).getTime())
  const out = new Map<string, T>()
  for (const r of ordered) {
    if (out.has(r.date) || (r.sleep_type !== 'long_sleep' && r.sleep_type !== 'sleep')) continue
    if (r.sleep_type !== 'long_sleep' && !isNightWindow(mainWindowOf(r), tz)) continue
    out.set(r.date, r)
  }
  return [...out.values()]
}
