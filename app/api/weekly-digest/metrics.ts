// The recap week's numbers, computed once and shared by both handlers (RV-201).
//
// Everything here is deterministic and already ran before the model ever did — which is why the
// GET can serve it with no model, no rate limit and no cache, and why the week page's charts can
// paint offline. It was inline in the POST handler until RV-201; nothing about the computation
// changed in the move.

import { getRepository } from '@/lib/data'
import { READ } from '@trainingai/shared/health/read-names'
import { formatInTimeZone } from 'date-fns-tz'
import { dateStrMidnightInTz, shiftDateStr, todayInTz, todayDayOfWeek } from '@trainingai/shared/date-utils'
import { normalizeMuscle, roleWeight } from '@trainingai/shared/muscles'
import { liveReadinessByDayOnCurrentScale } from '@trainingai/shared/health/live-readiness'
import { resilienceLevelToBand } from '@/lib/health/stress-resilience'
import { latestIllnessFromDerived } from '@trainingai/shared/health/illness-radar'
import { nightSessions, canonicalNightsByDate, recordsSleep } from '@trainingai/shared/health/sleep-night'
import { isPartialNight } from '@trainingai/shared/health/partial-night'
import { describePersonalRecord } from '@trainingai/shared/1rm'
import { beforeSourceSwitch } from '@trainingai/shared/health/source-rank'
import { isPreRekey } from '@/lib/oura/cloud-freshness'
import { ouraDaytimeHighStress } from '@/lib/oura/cloud/readiness-signals-map'
import {
  weekDays,
  type DailyPoint,
  type WeeklyDigestMetrics,
} from '@trainingai/shared/health/weekly-digest-metrics'
import { lostReads } from '@/lib/degraded-reads'

export interface WeeklyDigestComputation {
  isoWeekKey: string
  metrics: WeeklyDigestMetrics
  /** The reads this answer lost and fell back on, sorted; present only when one failed (#4547). */
  degraded?: string[]
}

export async function computeWeeklyDigestMetrics(
  userId: string,
  tz: string,
): Promise<WeeklyDigestComputation> {
  const repo = await getRepository()

  // The last completed Mon–Sun week in the user's timezone. currentWeekStart is this
  // week's Monday (00:00); the recap week is the full 7 days before it, and the prior
  // week is the 7 days before that — so every comparison is full-week vs full-week.
  // Counted in local calendar days: a 23- or 25-hour day at a daylight-saving change would move a
  // 24-hour step off midnight and, in the 25-hour case, give the wrong week key.
  const currentWeekStartStr = shiftDateStr(todayInTz(tz), -todayDayOfWeek(tz))
  const recapWeekStartStr = shiftDateStr(currentWeekStartStr, -7)
  const priorWeekStartStr = shiftDateStr(recapWeekStartStr, -7)
  const currentWeekStart = dateStrMidnightInTz(currentWeekStartStr, tz)
  const recapWeekStart = dateStrMidnightInTz(recapWeekStartStr, tz)
  const recapWeekEnd   = currentWeekStart // exclusive — start of the current, in-progress week
  const priorWeekStart = dateStrMidnightInTz(priorWeekStartStr, tz)
  const isoWeekKey = recapWeekStartStr


  // Q-293: the cache check used to sit here and serve the first digest written for the week for
  // the rest of it. The recap week is closed, so its inputs mostly are too — but a late ring
  // back-fill or a corrected weigh-in still changes them, and there was no way to notice.

  // Last day of the recap week = the Sunday just gone (recapWeekEnd is the exclusive
  // start of the current week, so step back 1 ms to land on that Sunday's date).
  const recapWeekEndIso = shiftDateStr(currentWeekStartStr, -1)
  const priorWeekEndIso = shiftDateStr(recapWeekStartStr, -1)
  const from14dIso = priorWeekStartStr

  // #4547: wear and the switch day were answered empty on a failed read; the loss is named on the answer.
  const reads = lostReads({ userId, route: 'weekly-digest', tz })
  const [sessions, bodyMetrics, sleepSessions, weekPrs, derivedRows, exerciseLibrary, ouraRows, switchDay] = await Promise.all([
    repo.getWorkoutSessionsFrom(userId, priorWeekStart),
    repo.listBodyMetrics(userId, from14dIso, recapWeekEndIso),
    repo.listSleepSessions(userId, from14dIso, recapWeekEndIso),
    repo.listRecentPersonalRecords(userId, recapWeekStart, recapWeekEnd),
    repo.getOuraDailyDerived(userId, from14dIso, recapWeekEndIso),
    repo.listExerciseNameTypes(),
    reads.settle(READ.wear, repo.getOuraDaily(userId, from14dIso, recapWeekEndIso), [] as Awaited<ReturnType<typeof repo.getOuraDaily>>),
    // #3206: a failed lookup reads as no switch, so the ring's value stands, as before the switch existed.
    reads.settle(READ.switchDay, (async () => repo.getOuraCloudSwitchDay(userId))(), null as Awaited<ReturnType<typeof repo.getOuraCloudSwitchDay>>),
  ])
  // A bodyweight PR is BW_REF-relative — never announce it as a weight (finding Q-19).
  const exerciseTypeByName = new Map(exerciseLibrary.map(e => [e.name, e.exerciseType]))

  const recapWeekSessions = sessions.filter(ws => ws.startedAt >= recapWeekStart && ws.startedAt < recapWeekEnd && ws.exercises.length > 0)
  const priorWeekSessions = sessions.filter(ws => ws.startedAt >= priorWeekStart && ws.startedAt < recapWeekStart && ws.exercises.length > 0)

  const sumVol = (arr: typeof sessions) =>
    arr.reduce((s, ws) => s + ws.exercises.reduce((e, ex) => e + (ex.volume ?? 0), 0), 0)

  const recapWeekVol = Math.round(sumVol(recapWeekSessions))
  const priorWeekVol = Math.round(sumVol(priorWeekSessions))
  const volumeChangePct = priorWeekVol > 0
    ? Math.round((recapWeekVol - priorWeekVol) / priorWeekVol * 100)
    : null

  const recapDays = weekDays(isoWeekKey)
  const meanOrNull = (vals: number[]) => vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : null
  const seriesFrom = (pairs: [string, number][]): DailyPoint[] =>
    recapDays.map(date => ({ date, value: meanOrNull(pairs.filter(([d]) => d === date).map(([, v]) => v)) }))
  const rounded = (s: DailyPoint[]): DailyPoint[] =>
    s.map(p => ({ date: p.date, value: p.value == null ? null : Math.round(p.value) }))

  // Bucketed by the user's LOCAL day: a session started 08:00 Brisbane is 22:00 UTC the day
  // before, so a UTC bucket draws it on the wrong bar and, at a week edge, outside the week.
  const trainingByDay = recapDays.map(date => {
    const onDay = recapWeekSessions.filter(ws => formatInTimeZone(ws.startedAt, tz, 'yyyy-MM-dd') === date)
    return { date, volumeKg: Math.round(sumVol(onDay)), sessions: onDay.length }
  })

  // Per-muscle weighted set volume for the recap week (main = 1.0, secondary = 0.5 —
  // same weighting as the periodization engine)
  const exerciseNames = [...new Set(recapWeekSessions.flatMap(ws => ws.exercises.map(ex => ex.exerciseName)))]
  const muscleAssignments = exerciseNames.length > 0
    ? await repo.getExerciseMuscleAssignments(exerciseNames)
    : {}
  const muscleSets: Record<string, number> = {}
  for (const ws of recapWeekSessions) {
    for (const ex of ws.exercises) {
      for (const ma of muscleAssignments[ex.exerciseName] ?? []) {
        const weight = roleWeight(ma.role)
        const muscle = normalizeMuscle(ma.muscle)
        muscleSets[muscle] = (muscleSets[muscle] ?? 0) + ex.sets.length * weight
      }
    }
  }
  const muscleSetsSorted = Object.entries(muscleSets)
    .sort((a, b) => b[1] - a[1])
    .map(([muscle, sets]) => ({ muscle, sets }))

  const recentWeights = bodyMetrics.filter(m => m.weightKg != null).sort((a, b) => b.date.localeCompare(a.date))
  const weightChangeKg = recentWeights.length >= 2
    ? recentWeights[0].weightKg! - recentWeights[recentWeights.length - 1].weightKg!
    : null

  // One night per date, the night the Sleep score and the sleep card grade (#3661): naps and
  // daytime rests never enter, and a split night counts once, joined.
  const nightByDate = new Map(canonicalNightsByDate(nightSessions(sleepSessions, tz), tz).map(n => [n.date, n]))
  // #2265: a night marked partial has no hours to count. A night that recorded nothing is missing, not 0.
  const sleepHoursPairs: [string, number][] = [...nightByDate]
    .filter(([, n]) => !isPartialNight(n) && recordsSleep(n.durationHours))
    .map(([d, n]) => [d, n.durationHours!])
  const sleepHoursOf = (from: string, to: string) =>
    meanOrNull(sleepHoursPairs.filter(([d]) => d >= from && d <= to).map(([, v]) => v))

  // Our own Sleep score per day, as stored (`oura_daily_derived.sleep_score`) and as the Day screen
  // and the trend show it. Re-scoring the nights here judged each one on the 14 days this route
  // fetches, against the stored score's 28, so a recap week could disagree with the days in it (#3661).
  const scoredPairs = derivedRows
    .filter(r => r.sleepScore != null)
    .map(r => [r.day, r.sleepScore!] as [string, number])
  const sleepScoreOf = (from: string, to: string) =>
    meanOrNull(scoredPairs.filter(([d]) => d >= from && d <= to).map(([, v]) => v))

  // HRV: the night's HRV as `body_metrics.hrv_ms` holds it, the number the HRV card and readiness use
  // (#4254). Oura's own average on the sleep row (`average_hrv_ms`) is a different measure (#3075) and
  // is not read here: a week that took it for some nights and the stored series for others mixed the
  // ring era and Oura's averages in one week-over-week change. One source, so `source` is 'overnight'
  // whenever the recap week has a reading.
  const hrvOf = (from: string, to: string) =>
    meanOrNull(bodyMetrics.filter(m => m.date >= from && m.date <= to && m.hrvMs != null).map(m => m.hrvMs!))
  const hrvBmRecap = bodyMetrics.filter(m => m.date >= isoWeekKey && m.date <= recapWeekEndIso && m.hrvMs != null)
  const hrvSource: 'overnight' | null = hrvBmRecap.length > 0 ? 'overnight' : null
  const hrvPairs: [string, number][] = hrvBmRecap.map(m => [m.date, m.hrvMs!])

  // Readiness: the app's own BLE-derived composite (the frozen Cloud column is dead since the
  // 2026-07-07 re-key, so the digest's readiness line silently vanished — F8). Recap-week avg vs
  // the week before.
  // #3824: every day on the current scale, so a recap whose two weeks straddle #3778 compares the
  // person, not the two scales. A pre-v18 row with no contributor map is left out.
  const readinessByDay = liveReadinessByDayOnCurrentScale(derivedRows)
  const readinessEntries = [...readinessByDay.entries()]
  const readinessOf = (from: string, to: string) =>
    meanOrNull(readinessEntries.filter(([d]) => d >= from && d <= to).map(([, v]) => v))

  const latestIllness = latestIllnessFromDerived(derivedRows)

  // Daytime stress (derived, dHRV): avg minutes of high stress per measured day. From the day the user
  // switched to the Oura API the ring's rows are partial leftovers and stand no longer; a day with no
  // ring value takes Oura's, as the coach does (#3077). Display only, never a score input.
  const ringStressPairs = derivedRows
    .filter(r => r.stressHighMinutes != null && beforeSourceSwitch(r.day, switchDay))
    .map(r => [r.day, r.stressHighMinutes!] as [string, number])
  const ringStressDays = new Set(ringStressPairs.map(([d]) => d))
  // Read through the generic shape (#3620), which carries minutes. The re-key gate stays on the rows.
  const ouraStressPairs = ouraDaytimeHighStress(ouraRows.filter(r => !isPreRekey(r.date)))
    .filter(s => !ringStressDays.has(s.date))
    .map(s => [s.date, Math.round(s.minutes)] as [string, number])
  const stressPairs = [...ringStressPairs, ...ouraStressPairs]
  const stressOf = (from: string, to: string) =>
    meanOrNull(stressPairs.filter(([d]) => d >= from && d <= to).map(([, v]) => v))

  // F9: the own stress-resilience level + whole-day training-stress (OTS) — computed and stored,
  // but never previously surfaced in the digest.
  const latestResilience = [...derivedRows].reverse().find(r => r.day <= recapWeekEndIso && r.resilienceLevel != null)
  const otsVals = derivedRows.filter(r => r.day >= isoWeekKey && r.day <= recapWeekEndIso && r.trainingLoadOts != null).map(r => r.trainingLoadOts!)
  const otsHigh = derivedRows.some(r => r.day >= isoWeekKey && r.day <= recapWeekEndIso && r.trainingLoadHigh)

  let friendCount: number | null = null
  try {
    const friendIds = await repo.getFriendIds(userId)
    if (friendIds.length > 0) friendCount = friendIds.length
  } catch { /* non-fatal */ }

  const roundOrNull = (v: number | null) => v == null ? null : Math.round(v)

  const metrics: WeeklyDigestMetrics = {
    weekStart: isoWeekKey,
    weekEnd: recapWeekEndIso,
    priorWeekStart: from14dIso,
    training: {
      sessions: recapWeekSessions.length,
      priorSessions: priorWeekSessions.length,
      volumeKg: recapWeekVol,
      priorVolumeKg: priorWeekVol,
      volumeChangePct,
      byDay: trainingByDay,
    },
    muscleSets: muscleSetsSorted,
    prs: weekPrs.map(pr => ({
      exerciseName: pr.exerciseName,
      estimated1rm: pr.estimated1rm,
      description: describePersonalRecord(pr.exerciseName, pr.estimated1rm, exerciseTypeByName.get(pr.exerciseName)),
    })),
    hrv: {
      week: roundOrNull(hrvOf(isoWeekKey, recapWeekEndIso)),
      priorWeek: roundOrNull(hrvOf(from14dIso, priorWeekEndIso)),
      byDay: rounded(seriesFrom(hrvPairs)),
      source: hrvSource,
    },
    readiness: {
      week: roundOrNull(readinessOf(isoWeekKey, recapWeekEndIso)),
      priorWeek: roundOrNull(readinessOf(from14dIso, priorWeekEndIso)),
      byDay: rounded(seriesFrom(readinessEntries.filter(([d]) => d >= isoWeekKey && d <= recapWeekEndIso))),
    },
    sleepScore: {
      week: roundOrNull(sleepScoreOf(isoWeekKey, recapWeekEndIso)),
      priorWeek: roundOrNull(sleepScoreOf(from14dIso, priorWeekEndIso)),
      byDay: rounded(seriesFrom(scoredPairs.filter(([d]) => d >= isoWeekKey && d <= recapWeekEndIso))),
    },
    sleepHours: {
      week: sleepHoursOf(isoWeekKey, recapWeekEndIso),
      priorWeek: sleepHoursOf(from14dIso, priorWeekEndIso),
      byDay: seriesFrom(sleepHoursPairs),
    },
    stressHighMinutes: {
      week: roundOrNull(stressOf(isoWeekKey, recapWeekEndIso)),
      priorWeek: roundOrNull(stressOf(from14dIso, priorWeekEndIso)),
      byDay: rounded(seriesFrom(stressPairs.filter(([d]) => d >= isoWeekKey && d <= recapWeekEndIso))),
    },
    illness: latestIllness
      ? { flag: latestIllness.flag, biomarkers: (latestIllness.biomarkers ?? null) as Record<string, { z: number }> | null }
      : null,
    resilience: latestResilience?.resilienceLevel != null
      ? {
          level: latestResilience.resilienceLevel,
          band: resilienceLevelToBand(latestResilience.resilienceLevel),
          asOf: latestResilience.day,
        }
      : null,
    ots: otsVals.length > 0
      ? { avg: otsVals.reduce((a, b) => a + b, 0) / otsVals.length, hasHighLoadDay: otsHigh }
      : null,
    weightChangeKg,
    friendCount,
  }


  return { isoWeekKey, metrics, ...reads.mark() }
}
