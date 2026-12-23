import { z } from 'zod'
import { answeredMorningScales } from '@trainingai/shared/health/self-report'
import { VS_QUESTION, type DayCheckin } from '@trainingai/shared/types/day-checkin'
import { isOwnReadinessSource, liveReadinessByDayOnCurrentScale } from '@trainingai/shared/health/live-readiness'
import { BASELINE_CONTRIBUTOR_KEYS, READINESS_MIN_CORE_INPUTS, type BaselineContributorKey } from '@trainingai/shared/health/readiness-composite'
import type { OuraDailyDerivedRow } from '@/lib/data/repository'
import { isPartialNight, withoutPartialDuration } from '@trainingai/shared/health/partial-night'
import { mergeByDate, type SleepRow } from '@/lib/sleep/merge-sessions'
import { defineTool, rangeInput, pageInput, resolveRange, paginate, MAX_DETAIL_DAYS, MAX_SUMMARY_DAYS, type ToolContext, type ToolResult } from '../tool'
import { meanRecords, periodStart } from '../group'

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null)
const instant = (s: string | null | undefined) => (s ? new Date(s) : null)

/** Why a day has no readiness, where the row can say. Undefined: nothing was recorded. */
function readinessGap(row: OuraDailyDerivedRow | undefined): string | undefined {
  if (!row) return undefined
  if (row.readinessScore != null) {
    return isOwnReadinessSource(row.readinessSource)
      ? 'scored on an older scale that cannot be converted to the current one'
      : 'the stored score is not this app\'s own'
  }
  // #4260: the composite stores its contributors and no score when too few of them had a value.
  const contributors = row.readinessContributors as Partial<Record<BaselineContributorKey, { gap?: unknown }>> | null | undefined
  if (!contributors) return undefined
  const inputs = BASELINE_CONTRIBUTOR_KEYS.filter(k => contributors[k] && contributors[k].gap !== 'no_input').length
  return inputs < READINESS_MIN_CORE_INPUTS ? 'withheld: too few inputs that night' : undefined
}

/** One night per wake date, assembled exactly as the sleep screen and the Sleep Score assemble it. */
async function nights(ctx: ToolContext, from: string, to: string) {
  const rows = await ctx.repo.listSleepSessions(ctx.userId, from, to)
  return mergeByDate(rows.map(r => ({
    ...r,
    ouraId: r.ouraId ?? null,
    durationHours: r.durationHours ?? null,
    restlessPeriods: r.computedAwakenings ?? r.restlessPeriods ?? null,
    sleepStart: iso(r.sleepStart),
    sleepEnd: iso(r.sleepEnd),
    manualSleepStart: iso(r.manualSleepStart),
    partialNightAt: iso(r.partialNightAt),
    onsetAt: iso(r.onsetAt),
    finalWakeAt: iso(r.finalWakeAt),
  }) as unknown as SleepRow), ctx.tz)
}

const NIGHT_MEANS = [
  'sleep_hours', 'deep_hours', 'rem_hours', 'light_hours', 'awake_hours', 'efficiency_pct',
  'hrv_ms', 'resting_heart_rate_bpm', 'lowest_heart_rate_bpm', 'breaths_per_minute', 'blood_oxygen_pct',
  'estimated_sleep_score', 'estimated_readiness_score', 'estimated_body_battery_high', 'estimated_body_battery_low',
] as const

async function nightRecords(ctx: ToolContext, from: string, to: string, dropPartialDurations: boolean) {
  const [merged, body, scores, battery] = await Promise.all([
    nights(ctx, from, to),
    ctx.repo.listBodyMetrics(ctx.userId, from, to),
    ctx.repo.getOuraDailyDerived(ctx.userId, from, to),
    ctx.repo.getBodyBatteryHistory(ctx.userId, from, to),
  ])
  const bodyBy = new Map(body.map(b => [b.date, b]))
  const scoreBy = new Map(scores.map(s => [s.day, s]))
  const nightBy = new Map(merged.map(n => [n.date, n]))
  const batteryBy = new Map(battery.map(x => [x.date, x]))
  // The app's own readiness, every day on the current scale, as its trends show it.
  const readiness = liveReadinessByDayOnCurrentScale(scores)
  const dates = new Set<string>(nightBy.keys())
  for (const b of body) if (b.hrvMs != null || b.restingHeartRate != null || b.spo2Pct != null) dates.add(b.date)
  for (const s of scores) if (s.sleepScore != null || s.readinessScore != null || readinessGap(s)) dates.add(s.day)
  for (const x of battery) dates.add(x.date)

  return [...dates].filter(d => d >= from && d <= to).sort((a, b) => b.localeCompare(a)).map(date => {
    const night = nightBy.get(date)
    // A night marked partial keeps its physiology and loses its hours from any average.
    const n = night && dropPartialDurations ? withoutPartialDuration(night) : night
    const b = bodyBy.get(date)
    const s = scoreBy.get(date)
    return {
      date,
      bed_at: instant(n?.sleepStart),
      got_up_at: instant(n?.sleepEnd),
      fell_asleep_at: instant(n?.onsetAt),
      sleep_hours: n?.durationHours ?? null,
      deep_hours: n?.deepSleepHours ?? null,
      rem_hours: n?.remSleepHours ?? null,
      light_hours: n?.lightSleepHours ?? null,
      awake_hours: n?.awakHours ?? null,
      efficiency_pct: n?.efficiency ?? null,
      partial_night: night ? isPartialNight(night) : null,
      typed_in_by_hand: night ? night.manualEntry === true : null,
      // The night's HRV the app's HRV card shows.
      hrv_ms: b?.hrvMs ?? null,
      resting_heart_rate_bpm: b?.restingHeartRate ?? null,
      lowest_heart_rate_bpm: n?.lowestHeartRate ?? null,
      breaths_per_minute: n?.respiratoryRate ?? null,
      blood_oxygen_pct: b?.spo2Pct ?? null,
      estimated_sleep_score: s?.sleepScore ?? null,
      estimated_readiness_score: readiness.get(date) ?? null,
      ...(!readiness.has(date) && readinessGap(s) ? { estimated_readiness_score_missing_because: readinessGap(s) } : {}),
      estimated_body_battery_high: batteryBy.get(date)?.dayMax ?? null,
      estimated_body_battery_low: batteryBy.get(date)?.dayMin ?? null,
    }
  })
}

/**
 * Per period, how many of its days have a reading but no readiness for the mean, by reason. One pass
 * over the days: looking them up again for each period held the server for seconds on a long range.
 */
export function daysWithoutScore(
  days: readonly { date: string; estimated_readiness_score_missing_because?: string }[], group: 'week' | 'month',
): Map<string, Record<string, number>> {
  const out = new Map<string, Record<string, number>>()
  for (const { date, estimated_readiness_score_missing_because: why } of days) {
    if (!why) continue
    const start = periodStart(date, group)
    const counts = out.get(start) ?? {}
    counts[why] = (counts[why] ?? 0) + 1
    out.set(start, counts)
  }
  return out
}

/** The better / same / worse answer, under the question it replied to, and only when it was tapped. */
function comparison(c: DayCheckin): Record<string, string | null> {
  const answer = c.vsNormalTouched === true ? c.vsNormal : null
  return answer !== null && c.vsQuestion === VS_QUESTION.YESTERDAY
    ? { compared_with_yesterday: answer }
    : { compared_with_usual: answer }
}

/** What was answered in the mood log and the morning and evening check-ins, one record per day. */
async function checkIns(ctx: ToolContext, from: string, to: string) {
  const [moods, morning, evening] = await Promise.all([
    ctx.repo.listMoodLogs(ctx.userId, from, to),
    ctx.repo.listDayCheckins(ctx.userId, from, to, 'morning'),
    ctx.repo.listDayCheckins(ctx.userId, from, to, 'evening'),
  ])
  const dates = [...new Set([...moods.map(m => m.logDate), ...morning.map(c => c.logDate), ...evening.map(c => c.logDate)])]
    .sort((a, b) => b.localeCompare(a))
  return dates.map(date => {
    const mood = moods.find(m => m.logDate === date)
    const am = morning.find(c => c.logDate === date)
    const pm = evening.find(c => c.logDate === date)
    // Only what was tapped: a scale saved as it was pre-filled is not an answer.
    const scales = am ? answeredMorningScales(am) : { perceivedRecovery: null, sleepQualityFeel: null }
    return {
      date,
      mood: mood
        ? { energy: mood.energyLevel, sleep_quality: mood.sleepQuality, body: mood.bodyState, sore_muscles: mood.soreMuscles }
        : null,
      morning: am
        ? {
          recovery_1_best_5_worst: scales.perceivedRecovery,
          sleep_quality_1_best_5_worst: scales.sleepQualityFeel,
          ...comparison(am),
          context: am.illnessContext,
          sore_muscles: am.soreMuscles,
          note: am.journal,
        }
        : null,
      evening: pm
        ? {
          physical_tiredness_1_fresh_5_drained: pm.physicalTiredness,
          mental_drain_1_clear_5_fried: pm.mentalDrain,
          movement_1_very_active_5_barely: pm.barelyMoved,
          hydration_1_well_5_barely: pm.hydration,
          late_heavy_meal_1_none_5_big: pm.lateHeavyMeal,
          context: pm.illnessContext,
          sore_muscles: pm.soreMuscles,
          note: pm.journal,
        }
        : null,
    }
  })
}

export const sleepAndRecoveryTool = defineTool({
  name: 'sleep_and_recovery',
  area: 'sleep_recovery',
  description: [
    'section "nights" (default): each night\'s sleep, HRV, resting heart rate, breathing, blood oxygen, scores and body battery,',
    'by day or as weekly or monthly means. A night\'s date is the day of waking. Sleep stages and scores are estimates from a wearable.',
    '"check_ins": the mood log and the morning and evening check-ins, with their notes. The evening scales open',
    'pre-filled from the day\'s data; one left as it opened is missing, though days saved before that rule',
    'may still hold filled-in values. Newest first.',
  ].join(' '),
  input: z.object({
    section: z.enum(['nights', 'check_ins']).optional(),
    group: z.enum(['day', 'week', 'month']).optional().describe('For nights. Use week or month for long ranges.'),
    ...rangeInput,
    ...pageInput,
  }).strict(),
  async run(ctx, args): Promise<ToolResult> {
    if (args.section === 'check_ins') {
      const { from, to } = resolveRange(ctx, args, { defaultDays: 90, maxDays: MAX_SUMMARY_DAYS })
      const { items, page } = paginate(await checkIns(ctx, from, to), args, 100, 30)
      return { data: { from, to, days: items, page }, rows: items.length, reasons: {
        mood: 'not logged', morning: 'no morning check-in', evening: 'no evening check-in',
        recovery_1_best_5_worst: 'not answered', sleep_quality_1_best_5_worst: 'not answered', compared_with_usual: 'not answered',
        physical_tiredness_1_fresh_5_drained: 'not answered', mental_drain_1_clear_5_fried: 'not answered',
        movement_1_very_active_5_barely: 'not answered', hydration_1_well_5_barely: 'not answered',
        late_heavy_meal_1_none_5_big: 'not answered',
      } }
    }
    const group = args.group ?? 'day'
    const { from, to } = resolveRange(ctx, args, group === 'day'
      ? { defaultDays: 30, maxDays: MAX_DETAIL_DAYS }
      : { defaultDays: MAX_SUMMARY_DAYS, maxDays: MAX_SUMMARY_DAYS })
    const days = await nightRecords(ctx, from, to, group !== 'day')
    const without = group === 'day' ? null : daysWithoutScore(days, group)
    const records = group === 'day' ? days : meanRecords(days, group, NIGHT_MEANS).map(r => {
      const counts = without?.get(r.period_start as string)
      return counts ? { ...r, readiness_days_without_score: counts } : r
    })
    const { items, page } = paginate(records, args, 200, 100)
    return {
      data: { from, to, group, records: items, page },
      rows: items.length,
      reasons: days.some(r => 'estimated_readiness_score_missing_because' in r)
        ? { estimated_readiness_score: 'estimated_readiness_score_missing_because or readiness_days_without_score says why, otherwise not recorded' }
        : {},
    }
  },
})
