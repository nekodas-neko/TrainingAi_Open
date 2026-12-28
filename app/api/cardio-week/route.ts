import { NextResponse } from 'next/server'
import { READ } from '@trainingai/shared/health/read-names'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'
import { DEFAULT_TZ, todayInTz, startOfWeekInTz, shiftDateStr, dateStrMidnightInTz, toAestDay, ageFromDob } from '@trainingai/shared/date-utils'
import { resolveHrProfile, hasHrSource } from '@trainingai/shared/health/hr-profile'
import { EMPTY_OBSERVED_HR } from '@trainingai/shared/health/observed-hr'
import { getDailyGoals } from '@trainingai/shared/health/daily-goals'
import { latestWeightKg } from '@trainingai/shared/health/latest-weight'
import { resolveFitnessSnapshot } from '@trainingai/shared/running/fitness-snapshot'
import { meanRestingHr } from '@trainingai/shared/health/resting-hr-mean'
import { nightAlgorithmVersion } from '@trainingai/shared/health/per-device-normal'
import { weeklyZoneTargets } from '@trainingai/shared/running/zone-targets'
import { computeZoneQuota, weekWindow } from '@trainingai/shared/health/zone-quota'
import { activityStepsForDayCount, dayStepCount } from '@trainingai/shared/health/activity-steps'
import { metricsInDateRange } from '@trainingai/shared/health/metrics-in-date-range'
import { lostReads } from '@/lib/degraded-reads'
import { withNoStore } from '@/lib/api/no-store'

// The Cardiovascular hub's week payload: HR profile + per-zone quota + steps.
// Server-derived read only — no user writes here, so no outbox/local-store domain (spec D-9).
const OBSERVED_WINDOW_DAYS = 30
const WEIGHT_LOOKBACK_DAYS = 28

async function getHandler() {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${userId}:cardio-week`, 30, 60_000)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  const tz = session.user?.timezone ?? DEFAULT_TZ
  const repo = await getRepository()

  const today = todayInTz(tz)
  const { from, to } = weekWindow(today, startOfWeekInTz(tz))
  const from28dIso = shiftDateStr(today, -WEIGHT_LOOKBACK_DAYS)

  const observedTo = new Date()
  const observedFrom = dateStrMidnightInTz(shiftDateStr(today, -OBSERVED_WINDOW_DAYS), tz)
  // Rolling prior window (the 30 days immediately before the current one) — the baseline
  // the "how does this compare to last month" delta on the heart card is measured against.
  const priorTo = observedFrom
  const priorFrom = dateStrMidnightInTz(shiftDateStr(today, -2 * OBSERVED_WINDOW_DAYS), tz)
  const currentWindowFromIso = toAestDay(observedFrom, tz)
  const priorWindowFromIso = toAestDay(priorFrom, tz)
  const priorWindowToIso = toAestDay(priorTo, tz)

  // RV-181 — this route used to take the profile's 90-day rows and slice its own two windows out
  // of them (RV-73), because that pull was the heaviest query in the app and fetching the windows
  // separately paid it three times. Now that all three are database-side aggregates returning one
  // row each, there is nothing to share: each window is queried on its own terms, which also
  // restores the exact `preferStrapBuckets` behaviour per window that slicing could only
  // approximate at the boundaries. Both ends stay inclusive, so a reading landing exactly on
  // `observedFrom` counts in BOTH windows — as it did before.
  // #4547: each read that is caught and answered empty is named, so a lower figure is marked.
  const reads = lostReads({ userId, route: 'cardio-week', tz })
  // #5236: a 30-day window leaves a day above the expected maximum out only when the profile's 90
  // days did, so these two wait for the profile.
  const profile = await resolveHrProfile(repo, userId, tz)
  const expectedMax = profile.observed.aboveExpectedVouched ? undefined : profile.estimatedMax
  const [observed, observedPrior] = await Promise.all([
    // Guarded, because they used to be: both windows came out of the profile's one row fetch,
    // which was itself `.catch`ed, so a database fault left the card painting with an empty heart
    // section rather than 500ing the whole week.
    // #3774: with `tz`, each window's part before its last local midnight is kept for the day. The
    // three windows start at different instants, and a window's first rows are merged against its
    // own bounds, so they keep three parts rather than share the profile's one.
    reads.settle(READ.observedHeartRate, repo.getObservedHrProfile(userId, observedFrom, observedTo, tz, expectedMax), EMPTY_OBSERVED_HR),
    reads.settle(READ.observedHeartRate, repo.getObservedHrProfile(userId, priorFrom, priorTo, tz, expectedMax), EMPTY_OBSERVED_HR),
  ])

  // The four body-metric windows: the week, the 28 days weight is resolved over (weight isn't logged
  // daily, so the week alone is too narrow; mirrors readiness-score), and the two resting-HR windows.
  const metricWindows = {
    week: [from, to], lookback: [from28dIso, today], currentResting: [currentWindowFromIso, today],
    priorResting: [priorWindowFromIso, priorWindowToIso],
  } as const
  const metricsFrom = Object.values(metricWindows).map(w => w[0]).reduce((a, b) => (b < a ? b : a))
  const metricsTo = Object.values(metricWindows).map(w => w[1]).reduce((a, b) => (b > a ? b : a))
  const [days, user, allMetrics, plan, dayExercises, weekActivityLogs, userGoals, restingSleep] = await Promise.all([
    reads.settle(READ.zoneMinutes, repo.getZoneMinutesRange(userId, from, to, tz, profile), [] as Awaited<ReturnType<typeof repo.getZoneMinutesRange>>),
    // LA-82: the profile above already degrades on this read; this copy only feeds age and the step
    // goal's inputs, which all take null.
    reads.settle(READ.profile, repo.getUserById(userId), null),
    // #3793 ⑦: one read over the widest window, sliced below into the four the card uses.
    reads.settle(READ.bodyMetrics, repo.listBodyMetrics(userId, metricsFrom, metricsTo), [] as Awaited<ReturnType<typeof repo.listBodyMetrics>>),
    reads.settle(READ.runningPlan, repo.getActiveRunningPlan(userId), null),
    // "No dedicated workout today" (Q-88 lazy-day credit) reuses the same lightweight
    // lifting check progress-summary's trainedToday uses, plus any logged cardio/guided-walk
    // activity for today — either one means today isn't a lazy day.
    reads.settle(READ.todaysWorkouts, repo.getDayExerciseNames(userId, today.replace(/-/g, '/'), tz), [] as Awaited<ReturnType<typeof repo.getDayExerciseNames>>),
    // The week's, not just today's: the step totals below add its indoor (treadmill) steps (#3095).
    reads.settle(READ.treadmillSteps, repo.listActivityLogs(userId, from, to), [] as Awaited<ReturnType<typeof repo.listActivityLogs>>),
    // Q-524: the weekly steps target is the user's own goal × 7 when they set one.
    reads.settle(READ.goals, repo.getUserGoals(userId), null),
    // #3612: sleep over both resting-HR windows, for each reading's algorithm version. A failed read keys
    // the two means by source only, as before this read existed.
    reads.settle(READ.sleep, repo.listSleepSessions(userId, priorWindowFromIso, today), [] as Awaited<ReturnType<typeof repo.listSleepSessions>>),
  ])
  const [weekMetrics, lookbackMetrics, currentRestingMetrics, priorRestingMetrics] = [
    metricWindows.week, metricWindows.lookback, metricWindows.currentResting, metricWindows.priorResting,
  ].map(([lo, hi]) => metricsInDateRange(allMetrics, lo, hi))
  const todayActivityLogs = weekActivityLogs.filter((a) => a.date === today)
  const trainedToday = dayExercises.length > 0 || todayActivityLogs.length > 0

  // Zone targets: the active running plan's framework supplies the SHAPE; a resolved fitness
  // snapshot supplies the SIZE via weeklyBaseMinutes (spec D-11 — research split, personalised
  // volume). No fitness-test baseline lookup here — Phase 1 only needs a reasonable personalised
  // floor, not the exact running-plan volume; resolveFitnessSnapshot already floors it at 60min.
  // #3216, option A: the profile's 28-day mean, the resting HR this card's zone minutes are counted
  // with. This used to read the OLDEST reading in 28 days (`.reverse().find()` over date-DESC rows).
  const restingHr = profile.restingHr
  const ageYears = ageFromDob(user?.dateOfBirth, dateStrMidnightInTz(today, tz))
  const fitness = resolveFitnessSnapshot({ age: ageYears, restingHr, baseline: null })

  const targets = weeklyZoneTargets(plan?.frameworkKey ?? 'zone2-base', fitness.weeklyBaseMinutes)
  // #2337: a user with no ring, strap or Health Connect HR got "0 / 108 min" on every zone, read as
  // a week not yet trained rather than a week nothing could measure. The quota says which it is.
  const hrSource = hasHrSource(profile)
  const quota = computeZoneQuota(targets.perZone, days, { hasHrSource: hrSource })

  // Daily quota alongside the weekly one — the weekly-only view otherwise can't answer
  // "did I clear today's floor" without doing the division in your head.
  const dailyTargets = targets.perZone.map((t) => ({ zoneId: t.zoneId, minutes: t.minutes / 7 }))
  const dayQuota = computeZoneQuota(dailyTargets, days.filter((d) => d.day === today), { hasHrSource: hrSource })

  // #3612: each mean of its window's newest (source, algorithm version) group, as the profile's.
  const restingVersionOn = nightAlgorithmVersion(restingSleep)
  const restingHrNow = meanRestingHr(currentRestingMetrics, restingVersionOn)
  const restingHrPrior = meanRestingHr(priorRestingMetrics, restingVersionOn)
  const restingHrDeltaBpm = restingHrNow != null && restingHrPrior != null ? restingHrNow - restingHrPrior : null
  const avgHrDeltaBpm = observed.avg != null && observedPrior.avg != null ? observed.avg - observedPrior.avg : null
  const maxHrDeltaBpm = observed.isReliable && observedPrior.isReliable && observed.max != null && observedPrior.max != null
    ? observed.max - observedPrior.max
    : null

  const goals = getDailyGoals({
    weightKg: latestWeightKg(lookbackMetrics, today),
    heightCm: user?.heightCm ?? null,
    ageYears,
    sex: user?.sex ?? null,
    activityLevel: user?.activityLevel ?? null,
    stepsGoal: userGoals?.stepsGoal ?? null,
  })

  // #3095: the same builder as Home and the day screen, so a treadmill day reads one figure everywhere.
  const stepsToday = dayStepCount(weekMetrics.find((m) => m.date === today)?.steps, todayActivityLogs) ?? 0
  const stepsWeek = weekMetrics.reduce((s, m) => s + (m.steps ?? 0), 0) + activityStepsForDayCount(weekActivityLogs)
  const daysElapsed = days.length || 1

  return NextResponse.json(
    {
      week: { from, to },
      heart: {
        restingHr: restingHrNow ?? profile.restingHr,
        restingHrDeltaBpm,
        avgHr: observed.avg,
        avgHrDeltaBpm,
        maxHr: observed.max ?? profile.maxHr,
        maxHrDeltaBpm,
        isReliable: observed.isReliable,
        // LA-82: what the zone boundaries were computed from, so a default can be shown as one.
        maxHrSource: profile.maxHrSource,
        restingHrSource: profile.restingHrSource,
      },
      quota,
      dayQuota,
      guideline: {
        frameworkKey: targets.frameworkKey,
        totalMinutes: targets.totalMinutes,
        note: targets.guidelineNote,
        meets: targets.meetsActivityGuideline,
      },
      steps: {
        today: stepsToday,
        todayGoal: goals.stepGoal,
        week: stepsWeek,
        weekGoal: goals.stepGoal * 7,
        weekGoalSoFar: goals.stepGoal * daysElapsed,
      },
      hasRunningPlan: plan != null,
      trainedToday,
      ...reads.mark(),
    },
    { headers: { 'Cache-Control': 'private, no-store' } },
  )
}

export const GET = withNoStore(getHandler)
