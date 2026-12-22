// Server-side assembly for "calories in vs calories out". The API route and the AI coach tool
// both call this — a second copy would be a second answer to "how much should I eat today", and
// the coach contradicting the widget is worse than either being slightly wrong.

import { countedEstimates } from '@trainingai/shared/nutrition/meal-estimate'
import { READ } from '@trainingai/shared/health/read-names'
import { countedIntakeKcal, countedEstimateTotal, type CountedEstimateRow } from '@trainingai/shared/nutrition/counted-intake'
import { unrecordedMealEstimatesAllowed } from '@trainingai/shared/nutrition/meal-logging-status'
import { foodLoggingCoverage } from '@/lib/nutrition/logging-completeness'
import { shiftDateStr, ageFromDob, dateStrMidnightInTz } from '@trainingai/shared/date-utils'
import { stepEnergyKcal, SEDENTARY_MULTIPLIER, STEP_BASE_CREDIT } from '@trainingai/shared/health/daily-energy'
import { type Sex } from '@trainingai/shared/health/workout-energy'
import {
  budgetMetricsStart, dayBody, missingBudgetProfileFields, restingRateFor, budgetDeficitFor, activeEnergyForDay,
} from '@trainingai/shared/nutrition/day-budget'
import {
  computeCalorieBalance, targetFromMaintenance, GOAL_DAILY_DELTA, scaleMacrosForEarnedKcal,
  macrosForKcal, budgetProvenance,
} from '@trainingai/shared/nutrition/calorie-balance'
import { ownTargetFromGoals } from '@trainingai/shared/nutrition/calorie-budget'
import {
  resolveMaintenance, maintenanceGapMessage, activityFactor, MAX_WINDOW_DAYS, type MaintenanceDay,
} from '@trainingai/shared/nutrition/adaptive-tdee'
import {
  doseChangesInWindow, doseChangeCaveat, DOSE_HISTORY_LOOKBACK_DAYS,
} from '@trainingai/shared/health/dose-change-caveat'
import type { FitnessGoal } from '@trainingai/shared/types/user'
import type { RestingRateSource } from '@trainingai/shared/nutrition/resting-rate-source'
import type { WorkoutRepository } from '@/lib/data/repository'
import { budgetMovement } from '@/lib/health/oura-budget-activities'

export interface EnergyBalanceResult {
  date: string
  balance: {
    intakeKcal: number
    loggedIntakeKcal: number
    estimatedKcal: number
    /** #2863. The estimates behind `estimatedKcal`, one per counted plan meal, so a client holding a
     *  log the server has not seen yet can drop the one it supersedes (`countedIntakeKcal`). Optional
     *  so a payload cached before it existed still types; absent reads as no estimate. */
    estimatedMeals?: CountedEstimateRow[]
    expenditureKcal: number
    restingBaseKcal: number
    activeKcal: number
    netKcal: number
    targetNetKcal: number
    deviationKcal: number
    remainingKcal: number
    projectedWeeklyKg: number
    /** BF-152. The resting rate that anchors the budget — the measured RMR re-scaled onto today's
     *  fat-free mass when there is one, a prediction otherwise. Null when no profile supports one. */
    restingRateKcal: number | null
    /** #2413. Which branch produced `restingRateKcal`. Optional so a payload cached before this
     *  existed still types; a reader that finds it absent must not claim either. */
    restingRateSource?: RestingRateSource
    /** The test date, when `restingRateSource` is 'measured'. The rate is that test re-scaled onto
     *  today's fat-free mass, so word it "carried forward from", never as the test's own figure. */
    restingRateMeasuredOn?: string | null
    /** #2071. The goal's deficit (kcal/day, positive = below the burn) the budget was built with.
     *  Optional so a payload cached before it existed still types — `budgetProvenance` then returns
     *  the budget that payload's `remainingKcal` was computed against. */
    deficitKcal?: number | null
    /** #2071. The step credit taken out of the 20% (see `calorieBudget`). Optional for old payloads. */
    stepCreditKcal?: number | null
    /** #2071. THE day's budget, `budgetProvenance(balance).total`, for server readers to quote. */
    budgetKcal?: number
    /** Issue 2622. The user's own target when one is set; `budgetKcal` IS this number then. */
    ownTargetKcal?: number | null
    /** #2071 (b). The weight the deficit was computed from, to 0.1 kg, and which one it was: the
     *  smoothed 30-day trend, or the latest weigh-in when there is no trend yet. */
    deficitWeightKg?: number | null
    deficitWeightSource?: 'trend' | 'latest' | null
    zone: string
    zoneLabel: string
    zoneColor: string
  } | null
  maintenance: {
    kcal: number
    source: 'calibrated' | 'formula'
    confidence: 'low' | 'medium' | 'high' | null
    daysLogged: number
    daysInWindow: number
    weightRateKgPerWeek: number | null
    gapMessage: string | null
    /**
     * LB-50 — the activity factor, for the activity-level picker (BF-102). Two figures, kept apart
     * on purpose: `calibrated` is `maintenance / bmr` and is **null until the calibration clears
     * its gates** — `gapMessage` says why — so it never silently becomes a guess. `measuredMovement`
     * is `(restingBase + average daily movement) / bmr` over the movement window, the measured
     * equivalent that exists from the first day. Each carries the window it was averaged over.
     */
    activityFactor: {
      calibrated: { factor: number; windowDays: number } | null
      measuredMovement: { factor: number; windowDays: number } | null
      gapMessage: string | null
    }
    /**
     * #2184. A plain sentence when a logged supplement or medication started, stopped or changed
     * dose inside the window this calibrated figure was learned from — weight moved by a drug is
     * not metabolism. **Text only: no number above reads it.** Null on the formula path, which does
     * not read the scale. Optional so a payload cached before this existed still types.
     */
    doseCaveat?: string | null
  } | null
  target: {
    recommendedKcal: number | null
    currentKcal: number | null
    driftsFromRecommendation: boolean
  }
  /**
   * The day's macro grams once today's movement has grown the budget (Q-323), or null when the user
   * has no stored macro target to grow.
   *
   * **Computed here rather than on the client** — the client already has `activeKcal` and the stored
   * targets, so it could do this itself, and that is exactly the second implementation the
   * one-formula rule exists to prevent. `base` is what `nutrition_targets` stores (the rest-day
   * floor); `scaled` is what the day actually calls for. They are equal when nothing was earned.
   */
  macroTargets: {
    base:   { proteinG: number; carbsG: number; fatG: number }
    scaled: { proteinG: number; carbsG: number; fatG: number }
    earnedKcal: number
  } | null
  activeBreakdown: {
    workoutKcal: number
    activityKcal: number
    stepsKcal: number
    /** The exact addends of `workoutKcal`, per strength session (Q-391). Unrounded — see
     *  `computeActiveEnergy`. Join on `workoutSessionId` from `/api/day-log`. */
    workoutKcalBySession: { id: string; kcal: number; source: 'hr' | 'met' }[]
  }
  goal: FitnessGoal | null
  missingProfileFields: string[]
}

/**
 * Reads a caller doing several days in one request can share between them (`/api/body-metadata` does
 * a week): the plan and meal types are the same for every day, so they are fetched once, lazily, and
 * only if some day has an "estimated" answer. `logsFor` returns a day's food logs where the caller
 * already holds them (today's), or undefined to read them.
 */
export interface SharedEstimateReads {
  plan: () => Promise<Awaited<ReturnType<WorkoutRepository['getActiveMealPlan']>>>
  mealTypes: () => Promise<Awaited<ReturnType<WorkoutRepository['listMealTypes']>>>
  logsFor?: (date: string) => Promise<{ mealTypeId: string }[]> | undefined
}

export function sharedEstimateReads(
  repo: WorkoutRepository, userId: string, logsFor?: SharedEstimateReads['logsFor'],
): SharedEstimateReads {
  let plan: ReturnType<SharedEstimateReads['plan']> | undefined
  let mealTypes: ReturnType<SharedEstimateReads['mealTypes']> | undefined
  return {
    plan: () => (plan ??= repo.getActiveMealPlan(userId)),
    mealTypes: () => (mealTypes ??= repo.listMealTypes(userId)),
    logsFor,
  }
}

/**
 * The read names (as `onReadFailure` gives them) that the day's intake is built from: logged food and
 * the counted plan-meal estimates. A caller that only needs "eaten" can keep `intakeKcal` when some
 * other read failed, and must not when one of these did (#4516, the daily digest).
 */
export const INTAKE_READS: readonly string[] = [READ.food, READ.mealEstimates]

/**
 * The day's counted plan-meal estimates (#2122 step 8′(3)), one row per meal. Exported for the other
 * server route that reports the day's intake (`/api/body-metadata`), so it adds the same estimates
 * rather than its own reading of them (#2863). A failed read is no estimate, never an error; a caller
 * that needs to tell the two apart (the Coach's trend series) passes `onReadFailure` and is told.
 */
export async function countedEstimatesFor(
  repo: WorkoutRepository, userId: string, date: string, shared?: SharedEstimateReads,
  onReadFailure?: (read: string) => void,
): Promise<CountedEstimateRow[]> {
  try {
    // The two per-day reads are independent, so a day with no estimate costs one round trip, not two.
    const [tracking, answers] = await Promise.all([
      repo.listMealLoggingStatuses(userId, date), repo.listPlanMealAnswers(userId, date),
    ])
    return await estimatesForDay(repo, userId, date, tracking, answers, shared)
  } catch {
    onReadFailure?.(READ.mealEstimates)
    return []
  }
}

/**
 * `countedEstimatesFor` for the days `from`..`to` at once: the answers and the tracking rows are one
 * range read each, so a Sunday costs the same two reads as a Monday. Only a day that holds an
 * "estimated" answer reads further (the plan and meal types once, through `shared`; that day's logs).
 * A failed read is no estimate for the days it covered, as in the single-day version, and is reported
 * through `onReadFailure` when the caller passes one.
 */
export async function countedEstimatesForRange(
  repo: WorkoutRepository, userId: string, dates: readonly string[], shared?: SharedEstimateReads,
  onReadFailure?: (read: string) => void,
): Promise<Map<string, CountedEstimateRow[]>> {
  const out = new Map<string, CountedEstimateRow[]>(dates.map(d => [d, []]))
  if (dates.length === 0) return out
  try {
    const from = dates[0], to = dates[dates.length - 1]
    const [tracking, answers] = await Promise.all([
      repo.listMealLoggingStatusesRange(userId, from, to), repo.listPlanMealAnswersRange(userId, from, to),
    ])
    await Promise.all(dates.map(async d => {
      const dayAnswers = answers.filter(a => a.logDate === d)
      if (!dayAnswers.some(a => a.answer === 'estimated')) return
      try {
        out.set(d, await estimatesForDay(repo, userId, d, tracking.filter(t => t.date === d), dayAnswers, shared))
      } catch { onReadFailure?.(READ.mealEstimates) /* this day counts no estimate */ }
    }))
  } catch { onReadFailure?.(READ.mealEstimates) /* no estimates for the window */ }
  return out
}

async function estimatesForDay(
  repo: WorkoutRepository, userId: string, date: string,
  tracking: readonly { explicit?: boolean }[],
  answers: Awaited<ReturnType<WorkoutRepository['listPlanMealAnswers']>>,
  shared?: SharedEstimateReads,
): Promise<CountedEstimateRow[]> {
  if (!unrecordedMealEstimatesAllowed(tracking)) return []
  if (!answers.some(a => a.answer === 'estimated')) return []
  const [plan, mealTypes, logs] = await Promise.all([
    shared ? shared.plan() : repo.getActiveMealPlan(userId),
    shared ? shared.mealTypes() : repo.listMealTypes(userId),
    shared?.logsFor?.(date) ?? repo.listFoodLogs(userId, date),
  ])
  if (!plan) return []
  return countedEstimates({
    answers,
    planMeals: plan.variants.flatMap(v => v.meals),
    mealTypes,
    loggedMealTypeIds: new Set(logs.map(l => l.mealTypeId)),
  }).map(e => ({ mealTypeId: e.mealTypeId, kcal: e.kcal }))
}

export async function computeEnergyBalance(
  repo: WorkoutRepository,
  userId: string,
  tz: string,
  date: string,
  /** Called with the read's name when one of the reads below fails and is answered with its empty value. Optional; the result is the same either way. */
  onReadFailure?: (read: string) => void,
): Promise<EnergyBalanceResult> {
  // A failed read still costs only its own part of the balance; the caller that cares (the Coach's trend series) learns of it here.
  const soft = <T>(read: string, empty: T) => (): T => { onReadFailure?.(read); return empty }
  // MAX_WINDOW_DAYS of COMPLETED days ending yesterday — `date` is excluded from the calibration
  // (see windowDays below), so the window starts one day further back than the span it covers.
  const windowStart = shiftDateStr(date, -MAX_WINDOW_DAYS)
  // #2071 (b). The deficit reads the Body screen's 30-day Weight Trend, whose window starts a day or
  // two before the calibration window, so the weigh-ins are read from whichever starts first.
  const metricsStart = budgetMetricsStart(date)

  // The whole window is fetched, not just the requested day: a calibrated maintenance needs the
  // window's average movement to separate resting burn from habitual movement (see below).
  const [metrics, foodSummary, activityLogs, workouts, targets, userGoals, profile, dayCheckins, bodyFatCalibration, measuredRmr] = await Promise.all([
    repo.listBodyMetrics(userId, metricsStart, date).catch(soft(READ.bodyMetrics, [])),
    repo.listFoodLogsSummary(userId, windowStart, date).catch(soft(READ.food, [])),
    repo.listActivityLogs(userId, windowStart, date).catch(soft(READ.activity, [])),
    repo.getWorkoutSessionsFrom(userId, dateStrMidnightInTz(windowStart, tz)).catch(soft(READ.workouts, [])),
    repo.getNutritionTargets(userId).catch(soft(READ.targets, null)),
    repo.getUserGoals(userId).catch(soft(READ.goals, null)),
    repo.getUserById(userId).catch(soft(READ.profile, null)),
    // Q-387: which days the user marked "I have finished logging". Only those may enter the
    // maintenance mean — a day abandoned after lunch is indistinguishable from a completed light
    // one, and counting it dragged the estimate 86 kcal lower per partial day.
    repo.listDayCheckins(userId, windowStart, date, 'evening').catch(soft(READ.checkIns, [])),
    repo.getBodyFatCalibration(userId).catch(soft(READ.bodyFat, null)),
    repo.getLatestMeasuredRmr(userId).catch(soft(READ.restingRate, null)),
  ])
  // #2184. Read beside the window, never into it: the caveat names a dose change, and nothing the
  // estimator computes sees this. Wrapped so a repository without the method (a test double) or a
  // failed read costs the sentence, never the balance.
  const doseHistoryP = (async () =>
    repo.listDoseHistory(userId, shiftDateStr(windowStart, -DOSE_HISTORY_LOOKBACK_DAYS), date))()
    .catch(() => ({ logs: [], courses: [] }))

  // Q-421: one batch read for the whole window rather than a query per session. Sessions with no
  // usable HR are absent from the map and fall back to the MET estimate inside `computeActiveEnergy`.
  const avgBpmBySession = await repo
    .getAvgBpmBySession(userId, workouts.filter(w => w.completedAt != null).map(w => w.id))
    .catch(soft(READ.heartRate, new Map<string, number>()))

  const intakeByDate = new Map(foodSummary.map(r => [r.date, r.calories]))
  const { complete: loggingCompleteByDate, zeroIntake } = await foodLoggingCoverage(repo, userId, windowStart, date,
    dayCheckins.filter(c => c.foodLoggingCompletedAt != null).map(c => c.logDate),
    () => onReadFailure?.(READ.loggingCompleteness))
  const metricByDate = new Map(metrics.map(m => [m.date, m]))

  // Last known weight in the window, however old — a stale weight still beats having no BMR at all.
  // #2690: assembled in `day-budget.ts`, which the achievements read for every past day too.
  const body = dayBody(metrics, bodyFatCalibration)
  const latestWeightKg = body.latestWeightKg

  const heightCm = profile?.heightCm ?? null
  const ageYears = ageFromDob(profile?.dateOfBirth ?? null, new Date())
  const sex: Sex | null = profile?.sex === 'male' || profile?.sex === 'female' ? profile.sex : null
  const goal = (profile?.fitnessGoal ?? null) as FitnessGoal | null

  const energyProfile = { ageYears, weightKg: latestWeightKg, sex }
  // `/api/day-log` already exposes `workoutSessionId` per exercise, so the day screen's Training card
  // joins `workoutKcalBySession` on it without keying by session NAME — which is not identity here
  // and breaks outright for two same-named sessions in one day.
  // #3087: Oura's own workouts the app did not log count too, costed like a logged activity.
  // #3044: a Health Connect copy of an in-app workout is not paid twice.
  const movement = await budgetMovement(repo, userId, windowStart, date, tz, { activityLogs, sessions: workouts },
    () => onReadFailure?.(READ.movement))
  const budgetActivities = [...movement.logs, ...movement.oura]
  const activeEnergyFor = (day: string) => activeEnergyForDay({
    day, dayStartUtc: dateStrMidnightInTz(day, tz), dayEndUtc: dateStrMidnightInTz(shiftDateStr(day, 1), tz), profile: energyProfile,
    workouts, avgBpmBySession, activities: budgetActivities, steps: metricByDate.get(day)?.steps ?? null,
  })
  const activeEnergy = activeEnergyFor(date)
  const activeBreakdown = {
    workoutKcal: activeEnergy.workoutKcal,
    activityKcal: activeEnergy.activityKcal,
    stepsKcal: activeEnergy.stepsKcal,
    workoutKcalBySession: activeEnergy.workoutKcalBySession,
  }

  const loggedIntakeKcal = Math.round(intakeByDate.get(date) ?? 0)
  const estimatedMeals = await countedEstimatesFor(repo, userId, date, undefined, onReadFailure)
  const estimatedKcal = countedEstimateTotal(estimatedMeals)
  const intakeKcal = countedIntakeKcal({ loggedKcal: loggedIntakeKcal, estimates: estimatedMeals })
  // The RECOMMENDATION's offset (`target.recommendedKcal`, the TDEE nudge). Unchanged by #2071: it is
  // what turns the maintenance estimate into a suggested stored goal, and the maintenance estimate is
  // explicitly not this change's to move.
  const goalDeltaKcal = goal ? GOAL_DAILY_DELTA[goal] : 0
  // #2071. The BUDGET's deficit, derived from the goal and the weight — never typed. Rounded here so
  // the figure on the wire is exactly the one the budget was built with (see `computeCalorieBalance`).
  //
  // (b) The weight is the SMOOTHED 30-day trend — the Body screen's Weight Trend line read at its
  // latest weigh-in (`computeTrendWeightKg`, the same fit as that card's rate, never a second
  // smoothing). Fallback, stated: with fewer than three weigh-ins in the window there is no trend, and
  // the latest weigh-in is used instead. The RMR keeps the latest weigh-in, as before.
  const { deficitKcal, deficitWeightKg, deficitWeightSource } = budgetDeficitFor({
    metrics, date, latestWeightKg, goal, targetWeightKg: userGoals?.targetWeightKg ?? null,
  })

  const missingProfileFields = missingBudgetProfileFields(latestWeightKg, { heightCm, ageYears, sex })

  /**
   * Q-323. `earned` is today's measured movement — the same figure the budget on screen adds to the
   * rest-day floor — so the grams and the calories move together instead of the card asking for
   * 300 more kcal without saying of what. Null when there is no stored macro target to grow.
   *
   * **BF-154: `budgetBaseKcal` is what the grams are fitted to, and the owner chose it.** The stored
   * grams were entered against the stored calorie goal; BF-152 moved the budget onto the measured
   * resting rate, and the two then disagreed permanently — ~1,660 against ~1,294 on his figures.
   * His answer: *"Can we have it dynamically sized for my calories? I.e before excercise its 1 value
   * and after its another if calories increase?"* So both halves are re-fitted rather than only
   * grown: `base` is the zero-movement split and `scaled` the same split at `budgetBase + earned`.
   * The gap the card used to explain is now zero by construction.
   *
   * Null `budgetBaseKcal` means there is no budget to fit to — the missing-profile path below, where
   * the BMR the anchor needs cannot be computed. The stored grams stand there, unchanged, because a
   * target a human typed beats one fitted to a number that does not exist.
   */
  const macroTargetsFor = (earned: number, budgetBaseKcal: number | null) => {
    if (targets?.proteinG == null || targets.carbsG == null || targets.fatG == null) return null
    const stored = { proteinG: targets.proteinG, carbsG: targets.carbsG, fatG: targets.fatG }
    const base = budgetBaseKcal == null ? stored : macrosForKcal(stored, budgetBaseKcal)
    const scaled = budgetBaseKcal == null
      ? scaleMacrosForEarnedKcal(stored, earned)
      : macrosForKcal(stored, budgetBaseKcal + Math.max(0, earned))
    return { base, scaled, earnedKcal: Math.round(earned) }
  }

  if (missingProfileFields.length > 0) {
    return {
      date, balance: null, maintenance: null,
      target: { recommendedKcal: null, currentKcal: targets?.calories ?? null, driftsFromRecommendation: false },
      // Still populated: a missing height does not stop the stored macros being real, and the
      // measured movement is independent of the BMR formula that is blocked.
      macroTargets: macroTargetsFor(activeEnergy.total, null),
      activeBreakdown, goal, missingProfileFields,
    }
  }

  // Katch-McArdle with a plausible body fat, Mifflin otherwise, and a measured RMR (BF-42) above
  // both, re-scaled onto today's DEXA-corrected fat-free mass — `restingRateFor` carries the reasons.
  const { measuredBmr, bmr } = restingRateFor(body, { heightCm, ageYears, sex }, measuredRmr)
  // Sedentary base only — measured movement is added explicitly, so a higher activity multiplier
  // here would double-count it. See daily-energy.ts.
  //
  // **⚠ This value has TWO consumers and BF-88 changed only one of them.** It is the resting base on
  // the formula path *and* the maintenance estimate when the calibration is not ready. The step
  // credit comes off the **base**, below — not off this, and not off maintenance. Maintenance means
  // "what a typical day costs", and a typical day is ~3,000 steps, which after the shift still adds
  // back exactly what the credit removed. Subtracting it here instead would quietly cut the user's
  // recommended intake by the credit every day, which is a different change from the one that was
  // approved.
  const formulaBaseline = Math.round(bmr * SEDENTARY_MULTIPLIER)

  // Every COMPLETED day in the window, so unlogged days read as gaps rather than zero-calorie
  // days. `date` itself is deliberately excluded: a day in progress has only part of its food
  // logged, so including it drags the mean intake down and the calibration would report a lower
  // maintenance every morning, recovering each evening. Same partial-day trap as the Oura
  // `wornHours` mistake — a running total must never be compared against completed-day values.
  const windowDays: MaintenanceDay[] = []
  for (let d = windowStart; d < date; d = shiftDateStr(d, 1)) {
    windowDays.push({
      date: d,
      intakeKcal: intakeByDate.get(d) ?? (zeroIntake.has(d) ? 0 : null),
      loggingComplete: loggingCompleteByDate.has(d),
      zeroIntakeConfirmed: zeroIntake.has(d),
      weightKg: metricByDate.get(d)?.weightKg ?? null,
    })
  }

  // Q-517: the BMR floor. A calibrated maintenance below the user's own resting burn is impossible
  // by definition, and the universal 1000 kcal clamp inside the estimator does not catch it — the
  // owner's worst artefact was 1052. `bmr` above is the right number to hand it: it is the MEASURED
  // resting rate when one exists (BF-42), so the floor tracks the same value the body-composition
  // card renders rather than a second prediction of it.
  //
  // This is not the floor two lines below on `restingBaseKcal`. That one protects what the balance
  // DISPLAYS; this protects the maintenance itself — the number `targetFromMaintenance` turns into
  // the recommendation, and that `TdeeAdaptationCard` writes into the user's calorie goal.
  // The user's habitual daily movement, averaged over every window day INCLUDING zero-movement ones,
  // because the calibration averages over those days too.
  //
  // **Hoisted above `resolveMaintenance` for TN-29**, where it used to sit below and be gated on
  // `source === 'calibrated'`. It has two jobs now and the second one has to happen first: the
  // ceiling the calibration is judged against is built from it, so it cannot depend on whether the
  // calibration was accepted.
  const avgActiveOverWindow = windowDays.length > 0
    ? windowDays.reduce((sum, d) => sum + activeEnergyFor(d.date).total, 0) / windowDays.length
    : 0

  // TN-29 — the app computes two independent maintenance estimates on every request and compared
  // them never. This is the second one: resting base plus the movement actually measured. It fails
  // in unrelated ways to the intake/weight calibration, which is exactly what makes it a usable
  // check on it. For the owner on 2026-09-09 it read 1,895 against a calibrated 2,245.
  //
  // **#2474: built on the CREDITED base, not `formulaBaseline`.** `formulaBaseline` still holds the
  // energy of the first 3,000 steps, and since BF-88 the movement total counts steps from the first
  // one, so the same walking was in both terms and this read about one credit (~100 kcal for the
  // owner) high, which made the `above_measured_movement` ceiling that much looser. The credited
  // base is what the measured activity factor below already uses. The 1.15 ratio is unchanged, and
  // the owner signed it off on 2026-10-06 with 0 of 41 days moving.
  const stepBaseCreditKcal = stepEnergyKcal(energyProfile, STEP_BASE_CREDIT)
  const formulaRestingBaseKcal = Math.max(Math.round(bmr), formulaBaseline - stepBaseCreditKcal)
  const measuredMovementMaintenance = Math.round(formulaRestingBaseKcal + avgActiveOverWindow)

  const { maintenanceKcal, source, estimate } =
    resolveMaintenance(windowDays, formulaBaseline, bmr, measuredMovementMaintenance)

  // A calibrated maintenance measures TOTAL expenditure, so it already contains however much the
  // user habitually moves. Expenditure is "resting base + today's measured movement", so habitual
  // movement has to come out of the base first — otherwise a typical day reads as a surplus purely
  // from being counted twice. Zero on the formula path, where the base is not a measurement and has
  // nothing double-counted in it.
  const avgActiveKcal = source === 'calibrated' ? avgActiveOverWindow : 0

  // Resting burn can never fall below BMR, whatever the arithmetic says — and BF-42 is about WHICH
  // number that floor uses. It was the prediction even when a measurement existed, so for this
  // owner it sat 156 kcal above the measured resting rate (1481 predicted vs 1325 measured) and
  // clamped the calibrated maintenance up to it: the calibration could not report the truth even
  // when the data said so. `bmr` is the measurement when there is one, so the floor is too.
  // BF-88. Steps now count from the first one, so the energy the base used to assume for the first
  // 3,000 has to come back out of it — otherwise every day is counted twice for the same walking.
  //
  // **Computed for this user, never a constant.** ~102 kcal for the owner; a lighter or heavier
  // account gets a different figure, and hardcoding one mis-bases every other user.
  //
  // **Formula path only, and this is the half an implementer gets wrong.** On the calibrated path
  // the base is `maintenance − avgActiveKcal` where `maintenance` is MEASURED: lowering the step
  // floor raises `avgActiveKcal`, so the subtraction already happens there. Applying the credit to
  // both double-subtracts it.
  // (`stepBaseCreditKcal` is computed above the ceiling, which needs the same credited base.)

  // Floored at BMR for the same reason the calibrated branch is: a resting burn below BMR is not a
  // number this model is allowed to report, whatever the credit arithmetic says. It only binds for
  // a profile whose credit exceeds 0.2 × BMR, which no plausible one does — but "no plausible one"
  // is not a guarantee, and this is the cheaper half of being wrong.
  const restingBaseKcal = source === 'calibrated'
    ? Math.max(Math.round(bmr), Math.round(maintenanceKcal - avgActiveKcal))
    : formulaRestingBaseKcal

  const currentKcal = targets?.calories ?? userGoals?.calorieGoal ?? null

  // BF-152. `bmr` anchors the budget (`budgetProvenance`), and it is carried on the balance so every
  // surface reads one number instead of re-deriving it. This is deliberately `bmr` and NOT
  // `restingBaseKcal`: on the calibrated path the latter is `maintenance − avgActiveKcal`, which
  // carries the maintenance estimator's inflation (BF-137) — the thing BF-150 was escaping when it
  // anchored to the stored target instead. `bmr` is the measured RMR re-scaled onto today's fat-free
  // mass when there is one and a prediction otherwise, so the anchor tracks the body without
  // tracking the estimator. The stored target goes back to being a target (`target.currentKcal`).
  // #2071: the goal's net is the budget's deficit (`targetNetKcal = −deficit`), so the coach's
  // "target net" and the budget are one decision rather than the recommender's −200 beside it.
  const balance = computeCalorieBalance({
    restingBaseKcal, activeKcal: activeEnergy.total, intakeKcal, goalDeltaKcal: 0 - deficitKcal, deficitKcal,
    // (a) The first 3,000 steps' energy, out of the 20% — the same per-user credit the formula
    // resting base above already takes, so the two halves of the energy model agree on it.
    stepCreditKcal: stepBaseCreditKcal,
    // Rounded here rather than only inside `budgetProvenance`: this number goes on the wire, and a
    // float labelled kcal invites a consumer to print 1815.2992 where the card says 1,815.
    restingRateKcal: Math.round(bmr),
    // Issue 2622. The override rides into the single budget function, so every number below
    // (`budgetKcal`, `remainingKcal`, the zone, the macro fit) is measured against it.
    ownTargetKcal: ownTargetFromGoals(userGoals),
  })

  const recommendedKcal = targetFromMaintenance(maintenanceKcal, goalDeltaKcal)

  // LB-50. The measured factor uses the FORMULA-path resting base on both paths, so it stays
  // independent of the calibration: on the calibrated path `restingBaseKcal` is derived from the
  // maintenance itself and would just hand the calibrated factor back. Since #2474 it is the same
  // base the ceiling (`measuredMovementMaintenance`) is built on, so the two cannot disagree about
  // the step credit.
  const gapMessage = source === 'formula' ? maintenanceGapMessage(estimate) : null
  // #2184. Over the days the ACCEPTED estimate actually used — the long or the short window, both
  // ending yesterday — so a change only the 28-day window saw is not blamed on a 14-day figure.
  // The formula path reads no weight, so a dose change has nothing to caveat there.
  const doseHistory = await doseHistoryP
  const doseCaveat = source === 'calibrated'
    ? doseChangeCaveat(doseChangesInWindow(
        doseHistory.logs, doseHistory.courses,
        shiftDateStr(date, -estimate.daysInWindow), shiftDateStr(date, -1),
      ))
    : null
  const calibratedFactor = source === 'calibrated' ? activityFactor(maintenanceKcal, bmr) : null
  const measuredFactor = windowDays.length > 0
    ? activityFactor(formulaRestingBaseKcal + avgActiveOverWindow, bmr)
    : null

  return {
    date,
    balance: {
      ...balance, intakeKcal, loggedIntakeKcal, estimatedKcal, estimatedMeals, restingBaseKcal, activeKcal: activeEnergy.total,
      restingRateSource: measuredBmr != null ? 'measured' : 'formula',
      restingRateMeasuredOn: measuredBmr != null ? measuredRmr?.measuredOn ?? null : null,
      deficitWeightKg: deficitWeightKg == null ? null : Math.round(deficitWeightKg * 10) / 10,
      deficitWeightSource,
    },
    maintenance: {
      kcal: maintenanceKcal,
      source,
      confidence: estimate.confidence,
      daysLogged: estimate.daysLogged,
      daysInWindow: estimate.daysInWindow,
      weightRateKgPerWeek: estimate.weightRateKgPerWeek,
      gapMessage,
      activityFactor: {
        calibrated: calibratedFactor == null ? null : { factor: calibratedFactor, windowDays: estimate.daysInWindow },
        measuredMovement: measuredFactor == null ? null : { factor: measuredFactor, windowDays: windowDays.length },
        gapMessage,
      },
      doseCaveat,
    },
    target: {
      recommendedKcal,
      currentKcal,
      driftsFromRecommendation: currentKcal != null && Math.abs(currentKcal - recommendedKcal) > 100,
    },
    // The SAME inputs `computeCalorieBalance` was handed, so the grams are fitted to the very
    // budget the card prints rather than to a second derivation of it.
    // An own target does not grow with movement, so no earned kcal are added to the grams either.
    macroTargets: macroTargetsFor(balance.ownTargetKcal != null ? 0 : activeEnergy.total, budgetProvenance({
      restingBaseKcal, activeKcal: activeEnergy.total,
      targetNetKcal: balance.targetNetKcal, restingRateKcal: Math.round(bmr),
      deficitKcal: balance.deficitKcal, stepCreditKcal: balance.stepCreditKcal,
      ownTargetKcal: balance.ownTargetKcal,
    }).base),
    activeBreakdown,
    goal,
    missingProfileFields: [],
  }
}
