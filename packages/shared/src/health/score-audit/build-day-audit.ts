import { DEFAULT_TZ, dateStrMidnightInTz, shiftDateStr, ageFromDob } from '@trainingai/shared/date-utils'
import { READ } from '../read-names'
import { mean } from '@trainingai/shared/stats'
import { latestWeightKg } from '@trainingai/shared/health/latest-weight'
import { finalisedPreTaper } from '@trainingai/shared/health/activity-day'
import { loadActivityDay } from '@trainingai/shared/health/activity-day-load'
import { excludeLowWearDays, wearByDate, isLowWearDay } from '@trainingai/shared/health/wear-confidence'
import { BASELINE_MIN_NIGHTS } from '@trainingai/shared/health/readiness-composite'
import type { WorkoutRepository } from '@/lib/data/repository'
import { sleepFeelLabel } from '@trainingai/shared/health/sleep-feel-calibration'
import { nightSessions, canonicalNightsByDate } from '@trainingai/shared/health/sleep-night'
import { ouraDailyWear, ouraTemperatureDeviations } from '@/lib/oura/cloud/readiness-signals-map'
import { buildSleepAudit } from './sleep'
import { onSourceAverageHrv } from '../sleep-score'
import { buildReadinessAudit } from './readiness'
import { buildActivityAudit } from './activity'
import { buildHeartRateAudit } from './heart-rate'
import type { DayAudit, PillarAudit } from './types'
import { answeredMorningScales } from '../self-report'
import { readSwitchDay, SWITCH_DAY_READ } from '../switch-day-read'
import { stopsAStoredRow } from '../stored-row-reads'

/** Trailing history fetched so the 28-day baselines and the ACWR chronic window are complete. */
export const AUDIT_HISTORY_DAYS = 28

/** Minimum qualifying days before a 28-day HRV/resting-HR mean is trusted (mirrors the live route). */
const BASELINE_MIN_SAMPLE_DAYS = 5

export interface BuildDayAuditOptions {
  repo: WorkoutRepository
  userId: string
  /** Local day to audit, YYYY-MM-DD. */
  date: string
  tz?: string
  /**
   * #4548: what to do with a read that fails. Left out, a failed read that a stored row is built on
   * (`STORED_ROW_READS`) FAILS the audit (as the rest of the batch does), so a caller that stores from it (`scoreFinishedDayReadiness`, the admin backfill)
   * never stores a night built on an empty stand-in: the day waits for a clean pass. A caller that only
   * displays passes this and keeps answering: each lost read is named to it, the stand-in is used as
   * before, and `DayAudit.degraded` lists them.
   */
  onDegraded?: (name: string) => void
}

/**
 * Assemble the full per-pillar audit for one local day.
 *
 * Every score here is produced by the SAME compute function the app serves from
 * (`computeSleepScore` / `computeActivityScore` / `computeReadinessComposite`) and every model
 * constant is read from that module's exported spec — this file gathers inputs for an arbitrary
 * date, it does not re-implement any formula. Where a recompute disagrees with the value persisted
 * for that day, the pillar reports `storedMatchesRecompute: false` rather than silently picking one.
 */
export async function buildDayAudit({ repo, userId, date, tz = DEFAULT_TZ, onDegraded }: BuildDayAuditOptions): Promise<DayAudit> {
  const warnings: string[] = []
  const lostNames = new Set<string>()
  // A read that fails: fail the audit (no `onDegraded`), or name it and use its stand-in (display).
  // #4548: a storing caller (no `onDegraded`) fails only on a read the payload's own table says a stored
  // row is built on (`STORED_ROW_READS`); the others (movement, goals, treadmill steps, doses, the heart
  // rate profile) feed only served figures, so they are named, as in a display audit.
  const lose = (name: string, cause?: unknown): void => {
    if (!onDegraded && stopsAStoredRow(name)) throw cause ?? new Error(`[day-audit] ${name} could not be read for ${date}`)
    lostNames.add(name)
    onDegraded?.(name)
  }
  const settle = <T>(name: string, read: Promise<T>, empty: T): Promise<T> =>
    read.catch(cause => { lose(name, cause); return empty })

  const dayMid = dateStrMidnightInTz(date, tz)
  const nextMid = dateStrMidnightInTz(shiftDateStr(date, 1), tz)
  const fromIso = shiftDateStr(date, -AUDIT_HISTORY_DAYS)
  const from7dIso = shiftDateStr(date, -7)
  const yesterdayIso = shiftDateStr(date, -1)

  const [
    bodyMetrics, sleepSessions, workoutSessions, ouraRows,
    hrRows, summaries, derivedRows, mood, user, activityLogsTwoDays, nutrition, morningCheckin, userGoals,
    recoveryContributors, switchDayRead, recoveryHours,
  ] = await Promise.all([
    repo.listBodyMetrics(userId, fromIso, date),
    // #4548: the nights' own device lookup is a switch-day read too.
    repo.listSleepSessions(userId, fromIso, date, { onSwitchDayUnread: () => lose(SWITCH_DAY_READ) }),
    // ACWR needs the full chronic window ending at the audited day, not at today.
    repo.getWorkoutSessionsFrom(userId, dateStrMidnightInTz(fromIso, tz)),
    repo.getOuraDaily(userId, fromIso, date),
    repo.getHrForWindow(userId, dayMid, nextMid),
    repo.getOuraDailySummary(userId, fromIso, date),
    repo.getOuraDailyDerived(userId, fromIso, date),
    repo.getMoodLog(userId, date),
    repo.getUserById(userId),
    // The audited day and the one before it: yesterday's treadmill steps feed the prev-day contributor (#3134).
    repo.listActivityLogs(userId, yesterdayIso, date),
    repo.listFoodLogsSummary(userId, date, date),
    // The morning check-in's own sleep rating. Deliberately NOT a scoring input (owner decision,
    // finding Q-16) — it sits in the audit context so "what the model said" and "what it felt
    // like" are readable side by side on the same day.
    repo.getDayCheckin(userId, date, 'morning'),
    // Q-524: the audit must score steps against the same goal the live route does.
    settle(READ.goals, repo.getUserGoals(userId), null),
    // #3077: a source's own recovery contributor, the one input with no underlying value (as the live score reads it).
    settle(READ.recoveryContributors, repo.getRecoveryContributors(userId, fromIso, date), [] as Awaited<ReturnType<typeof repo.getRecoveryContributors>>),
    // A failed lookup still reads as no switch (as the live payload does); #4548: it fails a storing audit.
    readSwitchDay(repo, userId),
    // #3075 stage 2: the live score's own-hours input, so the audit explains the same recovery index.
    settle(READ.overnightRecovery, repo.getOvernightRecoveryHours(userId, Array.from({ length: 8 }, (_, i) => shiftDateStr(date, -i)), tz), [] as Awaited<ReturnType<typeof repo.getOvernightRecoveryHours>>),
  ])

  if (!switchDayRead.ok) lose(SWITCH_DAY_READ)
  const switchDay = switchDayRead.day

  // Everything below is scoped to the audited day, never "today".
  const activityLogs = activityLogsTwoDays.filter(a => a.date === date)
  const sessionsUpToDay = workoutSessions.filter(ws => new Date(ws.startedAt).getTime() < nextMid.getTime())
  // #3668: wear in the generic shape the connector maps, as the live route reads it.
  const wear = wearByDate(ouraDailyWear(ouraRows))
  const ouraToday = ouraRows.find(r => r.date === date) ?? null
  const derivedForDay = derivedRows.find(r => r.day === date) ?? null
  const dayMetrics = bodyMetrics.find(m => m.date === date) ?? null

  const summariesUpToDay = summaries.filter(s => s.date <= date)
  const summary = summariesUpToDay.find(s => s.date === date) ?? null
  const priorSummary = [...summariesUpToDay].reverse().find(s => s.date < date) ?? null

  // ── Personal baselines (28-day, low-wear days excluded — the live route's rule) ──
  const hrvRows = excludeLowWearDays(bodyMetrics.filter(m => m.hrvMs != null && m.hrvMs > 0), wear)
  const rhrRows = excludeLowWearDays(bodyMetrics.filter(m => m.restingHeartRate != null && m.restingHeartRate > 0), wear)
  const recentHrvRows = bodyMetrics.filter(m => m.date >= from7dIso && m.date <= date && m.hrvMs != null && m.hrvMs > 0)
  const recentRhrRows = bodyMetrics.filter(m => m.date >= from7dIso && m.date <= date && m.restingHeartRate != null && m.restingHeartRate > 0)

  const baselineHrv = hrvRows.length >= BASELINE_MIN_SAMPLE_DAYS ? mean(hrvRows.map(m => m.hrvMs!)) : null
  const baselineRhr = rhrRows.length >= BASELINE_MIN_SAMPLE_DAYS ? mean(rhrRows.map(m => m.restingHeartRate!)) : null
  const recentHrv = mean(recentHrvRows.map(m => m.hrvMs!))
  const recentRhr = mean(recentRhrRows.map(m => m.restingHeartRate!))
  const lowWearExcluded =
    bodyMetrics.filter(m => m.hrvMs != null && m.hrvMs > 0).length - hrvRows.length

  // ── Goals + training load, anchored on the audited day ──
  const ageYears = ageFromDob(user?.dateOfBirth, dayMid)
  const goalProfile = {
    weightKg: latestWeightKg(bodyMetrics, date),
    heightCm: user?.heightCm ?? null,
    ageYears,
    sex: user?.sex ?? null,
    activityLevel: user?.activityLevel ?? null,
    stepsGoal: userGoals?.stepsGoal ?? null,
  }
  // The Activity pillar's inputs are the shared scorer's own (#2435): the audited day is scored by
  // `loadActivityDay`, the function the live screen and the finalise use, so `storedMatchesRecompute`
  // cannot disagree with them. The HR profile is resolved there too.
  // #4548: today's live path swallows its lost reads; they are named here (a display audit answers
  // marked, a storing one fails like the reads above). A finished day throws on them instead, except a
  // lost switch-day lookup for a display audit: that answers (as it did before this PR) and names `switch day`;
  // a storing audit (no `onDegraded`) still fails on it.
  const activityDay = await loadActivityDay(repo, userId, tz, date, { onDegraded: name => lose(name), allowLostSwitchDay: onDegraded !== undefined })
  if (activityDay.switchDayLost) lose(SWITCH_DAY_READ)
  const { load, signals } = activityDay
  const acwr = activityDay.acwr
  const acwrExcludedReason = acwr == null && load.acwr != null
    ? 'program is younger than 28 days, so the chronic-load baseline is not yet valid'
    : acwr == null
      ? 'not enough training history to form an acute:chronic ratio'
      : null

  const goals = activityDay.goals

  const pillars: PillarAudit[] = []
  const safe = (label: string, fn: () => PillarAudit) => {
    try {
      pillars.push(fn())
    } catch (err) {
      warnings.push(`${label} audit failed: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const sleep = (() => {
    try {
      return buildSleepAudit({ date, tz, sleepSessions, derived: derivedForDay })
    } catch (err) {
      warnings.push(`Sleep audit failed: ${err instanceof Error ? err.message : String(err)}`)
      return null
    }
  })()
  if (sleep) pillars.push(sleep)

  const activityInput = {
    date, goals, goalProfile,
    // The score's own step count, treadmill steps included (#3134).
    steps: signals.steps,
    activeCalories: dayMetrics?.activeCalories ?? null,
    zoneMinutes: signals.zoneMinutes, moveHours: signals.moveHours, moveHoursGoal: signals.moveHoursGoal,
    strengthSessionToday: signals.strengthSessionToday,
    sessions7d: signals.sessions7d,
    volume7dKg: signals.volume7dKg,
    typicalSessionVolumeKg: load.typicalSessionVolumeKg,
    acwr, acwrExcludedReason,
    derived: derivedForDay,
  }

  // #2435: readiness's activity balance is the previous COMPLETED day's score, as the live payload
  // reads it: the stored final value when that day was finalised, else that day scored from its own
  // inputs by the same loader the finalise stores from.
  const prevCompletedDayActivity = finalisedPreTaper(derivedRows.find(r => r.day === yesterdayIso)?.activityContributors)
    ?? (await loadActivityDay(repo, userId, tz, yesterdayIso, { allowLostSwitchDay: true }).catch(err => {
      lose("yesterday's activity", err)
      warnings.push(`Previous day's activity could not be scored: ${err instanceof Error ? err.message : String(err)}`)
      return null
    }).then(d => {
      // #4548: the figure stands (it is what the audit always showed); a storing caller fails on the loss.
      if (d?.switchDayLost) lose(SWITCH_DAY_READ)
      return d
    }))?.result?.preTaperScore
    ?? null

  const nightsAll = nightSessions(sleepSessions, tz)
  // #3374: readiness takes the Sleep Score on the source's average HRV, as the live payload does.
  const readinessSleepScore = sleep
    ? buildSleepAudit({ date, tz, sleepSessions: onSourceAverageHrv(sleepSessions), derived: derivedForDay }).score
    : null
  safe('Readiness', () => buildReadinessAudit({
    date, summary, priorSummary,
    sleepScore: readinessSleepScore,
    ...(sleep && readinessSleepScore !== sleep.score
      ? { sleepScoreSource: "computeSleepScore on the source's average HRV, so it differs from the Sleep pillar (#3374)" } : {}),
    activityScore: prevCompletedDayActivity,
    ouraDaily: ouraToday,
    derived: derivedForDay,
    switchDay,
    generic: {
      bodyMetrics,
      nights: canonicalNightsByDate(nightsAll, tz),
      temperatureDeviations: ouraTemperatureDeviations(ouraRows),
      recoveryContributors,
      recoveryHours,
    },
  }))

  safe('Activity', () => buildActivityAudit(activityInput))

  safe('Heart Rate', () => buildHeartRateAudit({
    date, hrRows, recentRhr, baselineRhr, recentHrv, baselineHrv, ageYears,
    rhrSampleDays: rhrRows.length,
    hrvSampleDays: hrvRows.length,
    lowWearDaysExcluded: Math.max(0, lowWearExcluded),
  }))

  const dayWorkouts = sessionsUpToDay.filter(ws => new Date(ws.startedAt).getTime() >= dayMid.getTime())
  const dayNutrition = nutrition.find(n => n.date === date) ?? null

  return {
    date,
    timezone: tz,
    generatedAt: new Date().toISOString(),
    historyWindowDays: AUDIT_HISTORY_DAYS,
    pillars,
    context: {
      checkin: mood
        ? {
            energyLevel: mood.energyLevel,
            sleepQuality: mood.sleepQuality,
            bodyState: mood.bodyState,
            soreMuscles: mood.soreMuscles,
            loggedAt: mood.createdAt.toISOString(),
          }
        : null,
      morningCheckin: morningCheckin
        ? (() => {
            // TN-57: the audit exists to show what the day's inputs actually were, so a scale the
            // lifter never moved reads as absent rather than as a neutral 3 they chose. Both the
            // value and its label go null together — a label derived from a seed is the same claim
            // in words.
            const answered = answeredMorningScales(morningCheckin)
            return {
              // Stored 1 = slept great … 5 = terrible (the on-screen selector reverses this).
              sleepQualityFeel: answered.sleepQualityFeel,
              sleepQualityFeelLabel:
                answered.sleepQualityFeel != null ? sleepFeelLabel(answered.sleepQualityFeel) : null,
              perceivedRecovery: answered.perceivedRecovery,
              motivation: morningCheckin.motivation,
              journal: morningCheckin.journal,
            }
          })()
        : null,
      workouts: dayWorkouts.map(ws => ({
        id: ws.id,
        startedAt: ws.startedAt.toISOString(),
        sessionName: ws.sessionName ?? null,
        exerciseCount: ws.exercises.length,
        volumeKg: Math.round(ws.exercises.reduce((s, ex) => s + (ex.volume ?? 0), 0)),
      })),
      activities: activityLogs.map(a => ({
        id: a.id, type: a.activityType, title: a.title,
        durationMin: a.durationMin ?? null, distanceKm: a.distanceKm ?? null,
        caloriesBurned: a.caloriesBurned ?? null, avgHr: a.avgHr ?? null, maxHr: a.maxHr ?? null,
        steps: a.steps ?? null,
      })),
      nutrition: dayNutrition
        ? { calories: dayNutrition.calories, proteinG: dayNutrition.proteinG, carbsG: dayNutrition.carbsG, fatG: dayNutrition.fatG }
        : null,
      bodyMetrics: dayMetrics
        ? {
            weightKg: dayMetrics.weightKg ?? null, bodyFatPct: dayMetrics.bodyFatPct ?? null,
            steps: dayMetrics.steps ?? null, activeCalories: dayMetrics.activeCalories ?? null,
            restingHeartRate: dayMetrics.restingHeartRate ?? null, hrvMs: dayMetrics.hrvMs ?? null,
            spo2Pct: dayMetrics.spo2Pct ?? null,
          }
        : null,
      // The night itself is already fully itemised under the Sleep pillar's `inputs` — not repeated here.
      sleepSession: null,
      dataQuality: {
        baselineNights: {
          value: summary?.nHistory ?? 0, unit: 'nights',
          note: `Readiness baselines mature at ${BASELINE_MIN_NIGHTS} nights; below that half the composite sits neutral.`,
        },
        hrvBaselineDays: { value: hrvRows.length, unit: 'days', note: `≥${BASELINE_MIN_SAMPLE_DAYS} required for a 28-day HRV baseline.` },
        rhrBaselineDays: { value: rhrRows.length, unit: 'days', note: `≥${BASELINE_MIN_SAMPLE_DAYS} required for a 28-day resting-HR baseline.` },
        intradayHrSamples: { value: hrRows.length, unit: 'samples', note: 'Drives zone-minutes, move-hours and the HR card.' },
        isLowWearDay: { value: isLowWearDay(wear.get(date)?.nonWearSec), note: 'Low-wear days are excluded from baselines and skew same-day readings.' },
        sleepNightsInWindow: { value: sleepSessions.length, unit: 'nights' },
        hasDailySummary: { value: summary != null, note: 'Without an oura_daily_summary row the readiness composite cannot run at all.' },
      },
    },
    warnings,
    ...(lostNames.size > 0 ? { degraded: [...lostNames].sort() } : {}),
  }
}
