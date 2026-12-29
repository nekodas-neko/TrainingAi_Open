import { NextResponse } from 'next/server'
import { READ } from '@trainingai/shared/health/read-names'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { describePersonalRecord } from '@trainingai/shared/1rm'
import { formatInTimeZone } from 'date-fns-tz'
import { DEFAULT_TZ, todayInTz, todayMidnightUtc, startOfWeekInTz, shiftDateStr } from '@trainingai/shared/date-utils'
import { rateLimit } from '@/lib/rate-limit'
import { projectWeeklyWeightChangeKg, stepsPaceToWeeklyGoal } from '@trainingai/shared/health/daily-digest-context'
import { resolveSessionPhase } from '@trainingai/shared/workout/read-session'
import { MIN_LOGGED_DAYS, DEFAULT_WINDOW_DAYS } from '@trainingai/shared/nutrition/adaptive-tdee'
import { computeEnergyBalance, countedEstimatesFor, sharedEstimateReads, INTAKE_READS } from '@/lib/health/energy-balance-service'
import { countedEstimateTotal, countedIntakeKcal } from '@trainingai/shared/nutrition/counted-intake'
import { dayStepCount, dayStepCountsByDate } from '@trainingai/shared/health/activity-steps'
import { readIndoorSteps } from '@/lib/health/indoor-steps'
import { lostReads, unreadResponse } from '@/lib/degraded-reads'
import { buildDailyDigestText, digestHasNothing, type DigestFacts } from '@trainingai/shared/health/daily-digest-text'

export async function POST(_req: Request) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // No request body is read: the digest is rebuilt from the day's own figures every time, so the
  // old `{ force }` flag (which skipped a cache that no longer exists) is ignored. With no cache in
  // front of it, every open of the End of Day card reaches this limit, and no model call sits behind
  // it any more, so the limit only guards the database reads.
  if (!rateLimit(`${userId}:daily-digest`, 20, 60_000)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  const tz = session.user?.timezone ?? DEFAULT_TZ
  const todayIso = todayInTz(tz)
  const repo = await getRepository()

  const [sessionsToday, weekPrs, program, foodLogs, nutritionTargets, morningCheckin, userGoals, bodyMetricsToday, exerciseLibrary] = await Promise.all([
    // getDaySessionSummaries takes a slash-formatted date ("YYYY/MM/DD"), not the
    // hyphenated todayIso — matches the same conversion app/api/workout-sessions/day/route.ts uses.
    repo.getDaySessionSummaries(userId, todayIso.replace(/-/g, '/'), tz),
    repo.listRecentPersonalRecords(userId, new Date(todayMidnightUtc(tz).getTime()), new Date()),
    repo.getActiveProgram(userId),
    repo.listFoodLogs(userId, todayIso),
    repo.getNutritionTargets(userId),
    repo.getDayCheckin(userId, todayIso, 'morning'),
    repo.getUserGoals(userId),
    repo.listBodyMetrics(userId, todayIso, todayIso),
    repo.listExerciseNameTypes(),
  ])
  // #4318. The day's counted intake and budget come from the energy balance, as the ring's do, and
  // are read whether or not a targets row exists. The balance is a heavy read, so only a day that has
  // food or an "estimated" plan-meal answer pays for it. A failed read costs the figures, not the digest.
  // #4579: each lost read is named in the answer's `degraded`, and a lost plan-meal-answers read is not
  // "nothing to report": with nothing else to say, the answer is a retryable 503 (below), never `digest: null`.
  const reads = lostReads({ userId, route: 'daily-digest', tz })
  const hasEstimatedAnswer = foodLogs.length > 0
    ? false
    : await reads.settle(READ.planMealAnswers,
      () => repo.listPlanMealAnswers(userId, todayIso).then(rows => rows.some(a => a.answer === 'estimated')),
      false,
    )
  // #4516. A balance that lost a read is a lower budget, and the digest would quote it as the day's
  // budget, so any lost read leaves the budget (and the projection built on it) off. "Eaten" needs
  // only the food and estimate reads: it is kept unless one of those was lost, in which case the
  // logged total stands in, as it does when the balance fails outright.
  const balanceLost = new Set<string>()
  const energy = foodLogs.length > 0 || hasEstimatedAnswer
    ? await computeEnergyBalance(repo, userId, tz, todayIso, read => { balanceLost.add(read); reads.lost(read) })
      .catch(err => { reads.lost(READ.energyBalance, err); return null })
    : null
  const budgetLost = balanceLost.size > 0
  const intake = INTAKE_READS.some(read => balanceLost.has(read)) ? null : energy?.balance ?? null
  // #4532. With no balance (no weight or no profile, or the read failed) or with its intake dropped, the
  // day's counted estimates are read on their own, as `/api/body-metadata` reads them, and added to the
  // logged total: 1,500 logged and a counted 600 is 2,100 eaten, not 1,500. If that read fails too the
  // logged total stands. Only the intake is recovered: the budget stays off in every one of these cases.
  const fallbackEstimates = intake == null && (foodLogs.length > 0 || hasEstimatedAnswer)
    ? await countedEstimatesFor(repo, userId, todayIso, sharedEstimateReads(repo, userId, () => Promise.resolve(foodLogs)))
    : []
  // Plan-meal estimates count as eaten, so a day holding only an estimate still has a nutrition line.
  const hasEstimate = (intake?.estimatedKcal ?? 0) > 0 || countedEstimateTotal(fallbackEstimates) > 0

  // A day that reads as empty only because the plan-meal answers could not be read is not an empty day.
  const answersLost = reads.names()?.includes(READ.planMealAnswers) ?? false
  if (sessionsToday.length === 0 && foodLogs.length === 0 && !hasEstimate && !morningCheckin) {
    if (answersLost) return unreadResponse('Could not read the day’s summary just now', reads.names())
    return NextResponse.json({ digest: null, date: todayIso, cached: false })
  }

  // The facts the digest is written from. There is no model call (#3286), so nothing here is
  // cached either: the text is rebuilt from the day's own figures on every open.
  const facts: DigestFacts = { training: null, prs: [], nutrition: null, steps: null, checkin: null, phase: null }

  if (sessionsToday.length > 0) {
    const exLogs = await repo.getWorkoutSessionsFrom(userId, new Date(todayMidnightUtc(tz).getTime()))
    const todaySession = exLogs.find(ws => ws.startedAt >= todayMidnightUtc(tz))
    const exCount = todaySession?.exercises.length ?? 0
    const volume = Math.round(todaySession?.exercises.reduce((s, ex) => s + (ex.volume ?? 0), 0) ?? 0)
    facts.training = { name: sessionsToday[0].sessionName, exercises: exCount, volumeKg: volume }
  }

  if (weekPrs.length > 0) {
    const typeByName = new Map(exerciseLibrary.map(e => [e.name, e.exerciseType]))
    facts.prs = weekPrs.map(pr => describePersonalRecord(pr.exerciseName, pr.estimated1rm, typeByName.get(pr.exerciseName)))
  }

  // A day with food (or an estimated meal) but no targets row still gets the eaten-so-far line,
  // without a protein target to set it against.
  if (foodLogs.length > 0 || hasEstimate) {
    const totals = foodLogs.reduce((acc, l) => ({
      calories: acc.calories + l.calories, proteinG: acc.proteinG + l.proteinG,
      carbsG: acc.carbsG + l.carbsG, fatG: acc.fatG + l.fatG,
    }), { calories: 0, proteinG: 0, carbsG: 0, fatG: 0 })
    // #2071 / #4318. "Eaten" is the ring's figure: logged food plus the day's counted estimates
    // (`balance.intakeKcal`), set against the day's budget, never the typed goal. If the balance could
    // not be read, the logged total stands in and the budget is left off.
    const eatenKcal = intake?.intakeKcal ?? countedIntakeKcal({ loggedKcal: totals.calories, estimates: fallbackEstimates })
    const dayBudgetKcal = budgetLost ? null : energy?.balance?.budgetKcal ?? null
    const weeklyKg = dayBudgetKcal != null ? projectWeeklyWeightChangeKg(eatenKcal - dayBudgetKcal) : null

    // Q-303: a single logged day looks exactly like a representative one, so the digest says how
    // thin the history is. Reuse Q-302's own gate (MIN_LOGGED_DAYS over a 14-day window) rather
    // than inventing a second coverage floor.
    const windowStart = shiftDateStr(todayIso, -(DEFAULT_WINDOW_DAYS - 1))
    const nutritionWindow = await repo.listFoodLogsSummary(userId, windowStart, todayIso)
    facts.nutrition = {
      kcal: eatenKcal,
      budgetKcal: dayBudgetKcal,
      proteinG: totals.proteinG,
      proteinTargetG: nutritionTargets?.proteinG ?? null,
      weeklyKg,
      loggedDays: nutritionWindow.length,
      windowDays: DEFAULT_WINDOW_DAYS,
      sparse: nutritionWindow.length < MIN_LOGGED_DAYS,
    }
  }

  // #3095: the day's steps through the shared builder, so the digest quotes the figure Home shows on a
  // treadmill day. Only read when a step goal makes the line appear.
  const indoor = userGoals.stepsGoal != null
    ? await readIndoorSteps(repo, userId, startOfWeekInTz(tz), todayIso)
    : { logs: [], ok: true, error: undefined }
  if (!indoor.ok) reads.lost(READ.treadmillSteps, indoor.error)
  const stepActivities = indoor.logs
  const todaySteps = dayStepCount(bodyMetricsToday[0]?.steps, stepActivities.filter(a => a.date === todayIso))
  if (userGoals.stepsGoal != null && todaySteps != null) {
    if (userGoals.stepsGoalType === 'weekly') {
      // stepsGoal is always stored as a DAILY figure (matches home-card-widget.tsx's
      // `goalDisplay = stepsGoal * 7`) — the weekly target is 7x it, not the raw value.
      const weeklyTarget = userGoals.stepsGoal * 7
      const weekStart = startOfWeekInTz(tz)
      const weekMetrics = await repo.listBodyMetrics(userId, weekStart, todayIso)
      const stepsThisWeek = [...dayStepCountsByDate(weekMetrics, stepActivities).values()].reduce((s, n) => s + n, 0)
      const todayDow = parseInt(formatInTimeZone(new Date(), tz, 'i'), 10) // 1=Mon..7=Sun
      const daysLeft = 7 - todayDow
      const pace = stepsPaceToWeeklyGoal(weeklyTarget, stepsThisWeek, daysLeft)
      facts.steps = { today: todaySteps, weeklyTarget, pacePerDay: pace, daysLeft }
    } else {
      facts.steps = { today: todaySteps, dailyGoal: userGoals.stepsGoal }
    }
  }

  if (morningCheckin) {
    const tiredness = morningCheckin.physicalTiredness ?? null
    if (tiredness != null || morningCheckin.soreMuscles.length > 0) {
      facts.checkin = { tiredness, soreMuscles: morningCheckin.soreMuscles }
    }
  }

  if (sessionsToday.length > 0 && program && program.phaseMode === 'automatic') {
    const trainedName = sessionsToday[0].sessionName
    const programSession = program.sessions.find(s => s.name === trainedName)
    if (programSession) {
      const { phases, sessionCounts } = await repo.getProgramPhaseState(userId, program.id)
      const status = resolveSessionPhase({
        program, todayStr: todayIso, allPhases: phases,
        thisSessionCount: sessionCounts.get(programSession.id) ?? 0, periodization: null,
      }).phaseStatus
      // #5196: between blocks there is no phase to count through.
      if (status && !status.blockComplete) {
        facts.phase = { name: status.phase.name, cycleInPhase: status.cycleInPhase, totalPhaseCycles: status.totalPhaseCycles }
      }
    }
  }

  // Nothing to report once the optional reads are folded in (a check-in with no answered scales,
  // say): say nothing rather than render a sentence about an empty day.
  if (digestHasNothing(facts)) {
    if (answersLost) return unreadResponse('Could not read the day’s summary just now', reads.names())
    return NextResponse.json({ digest: null, date: todayIso, cached: false })
  }

  return NextResponse.json({ digest: buildDailyDigestText(facts), date: todayIso, cached: false, ...reads.mark() })
}
