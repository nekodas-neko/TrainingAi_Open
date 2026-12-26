import { tool } from 'ai'
import { promptSafeLine } from '@trainingai/shared/ai/untrusted-text'
import { z } from 'zod'
import { formatInTimeZone } from 'date-fns-tz'
import type { WorkoutRepository } from '@/lib/data/repository'
import { pearsonCorrelation, averageByDayOfWeek, type TrendClassification } from './analytics'
import { summarizeVolumes } from './period-comparison'
import { computeVolumeAcwr, trainingLoadBand, acwrBandByKey } from '@trainingai/shared/ai-periodization/acwr'
import { projectRm, isRmPlateau } from '@trainingai/shared/health/strength-projection'
import { aggregateExerciseHrTrend, summarizeHrByExercise } from '@trainingai/shared/workout/exercise-hr-trend'
import { computeHrRecoveryProfile } from '@trainingai/shared/health/compute-hr-recovery-profile'
import { liveReadinessByDay, liveReadinessByDayOnCurrentScale } from '@trainingai/shared/health/live-readiness'
import { beforeSourceSwitch } from '@trainingai/shared/health/source-rank'
import { resilienceLevelToBand } from '@/lib/health/stress-resilience'
import { isBodyweightType, bodyweightRepMax } from '@trainingai/shared/1rm'
import { todayMidnightUtc, shiftDateStr, dateStrMidnightInTz, normalizeDateParamIso, daysBetweenDateStrs } from '@trainingai/shared/date-utils'
import { nightSessions } from '@trainingai/shared/health/sleep-night'
import { budgetProvenance } from '@trainingai/shared/nutrition/calorie-balance'
import { answeredMorningScales } from '@trainingai/shared/health/self-report'
import type { DayCheckin } from '@trainingai/shared/types/day-checkin'
import { dayStepCountsByDate } from '@trainingai/shared/health/activity-steps'
import { readIndoorSteps } from '@/lib/health/indoor-steps'
import { createTurnEnergy, EnergyCapReached } from './turn-energy'
import { trendSeries, trendSeriesInput, TREND_METRICS, type TrendMetric } from './trend-series'
import { ouraDaytimeHighStress, ouraResilienceLevels, ouraTemperatureDeviations } from '@/lib/oura/cloud/readiness-signals-map'

/**
 * A morning check-in as the Coach may read it: the two scales only where the person moved them
 * (null otherwise, #4251), the retired columns (wakeMood, motivation, restingSoreness) and the
 * touched flags dropped. Stored direction, 1 = best, is stated in the tool description.
 */
export function morningForCoach(row: DayCheckin) {
  const { wakeMood: _w, motivation: _m, restingSoreness: _r, perceivedRecoveryTouched: _pt, sleepQualityFeelTouched: _st, ...rest } = row
  return { ...cleanJournal(rest), ...answeredMorningScales(row) }
}

/** The person's own journal text, one cleaned line, before it reaches the model (#4757). */
function cleanJournal<T extends { journal?: string | null }>(row: T): T {
  return typeof row.journal === 'string' ? { ...row, journal: promptSafeLine(row.journal) } : row
}

/**
 * The tool's one-sentence brief, kept short because it is sent on every Coach call (#4412 item 2).
 */
export const TREND_SERIES_DESCRIPTION =
  'Read this for any average, total, or per-week or per-month figure: it computes the series, so never work those numbers out yourself, and chart its rows. ' +
  'One metric per call; no goals, targets or change between two dates. A total covers only the days with data (daysWithData says how many; on byMuscle rows 1 = had volume that week). ' +
  'byMuscle: muscles can share a chart.'

/** #4449: the longest range `getRecoveryData` reads in one call, in days, both ends counted. */
export const RECOVERY_MAX_DAYS = 90

/** `trendMetrics`: the metrics the conversation's scope may read (all of them when omitted). */
export function buildChatTools(repo: WorkoutRepository, userId: string, tz: string, todayIso: string, trendMetrics: readonly TrendMetric[] = TREND_METRICS) {
  // User-local midnight, shared by every lookback window below — never Date.now(), which
  // straddles two AEST days depending on time of day (CLAUDE.md Date Arithmetic).
  const todayMid = todayMidnightUtc(tz)
  const daysAgo = (n: number) => dateStrMidnightInTz(shiftDateStr(todayIso, -n), tz)

  // Which exercises are bodyweight. Their stored 1RM is BW_REF-relative — an internal index, not a
  // weight anyone lifted — so it must reach the model as a rep max or it gets quoted at the user as
  // kilograms (finding Q-19). Fetched once per chat turn, and only if a 1RM-bearing tool runs.
  let typesPromise: Promise<Map<string, string>> | null = null
  const exerciseTypes = () => {
    typesPromise ??= repo.listExerciseNameTypes().then(lib => new Map(lib.map(e => [e.name, e.exerciseType])))
    return typesPromise
  }
  // One energy balance per date for the whole turn (#4450, #4496): the food tools and the trend series
  // share the memo, the cap and the in-flight limit in `turn-energy.ts`, which also holds the rules for a
  // failed read (rejects, logged once, forgotten when it settles so the next step reads again, #4445).
  const turnEnergy = createTurnEnergy(repo, userId, tz)
  const energyFor = turnEnergy.energyFor
  const ENERGY_ERROR = 'Could not read the energy balance just now. Say so; do not estimate it.'
  /** The stored estimate rendered in the unit that means something for this exercise.
   *
   *  BF-164: `bodyweightRepMax`, not `repMaxFromOneRm`. Stored bodyweight estimates go through
   *  `calcAmrap1RM`, so inverting the unscaled formula handed the model a rep max short by the
   *  amrap discount — 8 where the lifter had logged 11. A number the model then reasons from and
   *  quotes back is worse than a wrong label on a card. */
  const oneRmFields = (oneRm: number | null | undefined, type: string | undefined) => {
    if (oneRm == null || oneRm <= 0) return { estimated1rm: null }
    return isBodyweightType(type)
      ? { estimated1rm: bodyweightRepMax({ oneRm }), unit: 'reps (bodyweight — a rep max, NOT kilograms)' }
      : { estimated1rm: oneRm, unit: 'kg' }
  }

  return {
    getWorkoutsByExercise: tool({
      description: 'Set-by-set history for one exercise: date, session, weights (kg), reps, estimated 1RM and volume per occurrence. Use for progression questions, charts, and PR checks on a specific lift.',
      inputSchema: z.object({
        exerciseName: z.string().describe('Exact or close exercise name, e.g. "Barbell Bench Press"'),
        days: z.number().int().min(7).max(365).nullable().describe('Lookback window in days; null = 90'),
      }),
      execute: async ({ exerciseName, days }) => {
        const from = daysAgo(days ?? 90)
        const [sessions, types] = await Promise.all([
          repo.getWorkoutSessionsFrom(userId, from),
          exerciseTypes(),
        ])
        const needle = exerciseName.toLowerCase()
        const entries: object[] = []
        for (const ws of sessions) {
          for (const el of ws.exercises) {
            if (!el.exerciseName.toLowerCase().includes(needle)) continue
            entries.push({
              date: formatInTimeZone(ws.startedAt, tz, 'yyyy-MM-dd'),
              session: promptSafeLine(ws.sessionName),
              exercise: promptSafeLine(el.exerciseName),
              weightsKg: el.sets.map(s => s.weightKg),
              reps: el.sets.map(s => s.reps),
              ...oneRmFields(el.estimated1rm, types.get(el.exerciseName)),
              volumeKg: el.volume ?? null,
            })
          }
        }
        return { exerciseName, matches: entries.slice(-30) }
      },
    }),

    getTrendSeries: tool({
      description: TREND_SERIES_DESCRIPTION,
      inputSchema: trendSeriesInput(trendMetrics),
      execute: input => trendSeries(repo, userId, tz, todayIso, input, turnEnergy),
    }),

    getRecoveryData: tool({
      description: 'Recovery data per day for a date range: the app\'s own readiness (every day on the current scale, where a normal day scores about 75; a day scored before the re-centring is converted, so it can read a few points above the number the user saw that day), sleep and activity scores (never Oura\'s own scores), temp deviation, sleep sessions (duration, efficiency, overnight HRV, lowest HR), body metrics (HRV, resting HR, SpO2, steps, weight), the app\'s illness-radar flag, daytime stress (dHRV level −1..+1, negative = stressed; minutes in high stress per day; each day says whether it is the app\'s own or Oura\'s, which has minutes only), stress-resilience level (the app\'s own 1–5, higher = more resilient; or Oura\'s own level word: limited, adequate, solid, strong, exceptional) and whole-day training-stress (OTS, with a HIGH flag). Use for recovery, sleep, HRV, SpO2, readiness, resilience, overtraining/training-load and "am I getting sick?" questions.',
      inputSchema: z.object({
        fromDate: z.string().describe('YYYY-MM-DD inclusive'),
        toDate: z.string().describe(`YYYY-MM-DD inclusive; at most ${RECOVERY_MAX_DAYS} days in all, both ends counted`),
      }),
      execute: async input => {
        // #4449: a year of this was about 168,000 characters, carried by every later step and turn. Both dates
        // are checked as real days (either separator), and the span is capped in the tool's own words.
        const fromDate = normalizeDateParamIso(input.fromDate)
        const toDate = normalizeDateParamIso(input.toDate)
        if (!fromDate || !toDate) return { error: 'fromDate and toDate must be real days, YYYY-MM-DD.' }
        const span = daysBetweenDateStrs(fromDate, toDate) + 1
        if (span > RECOVERY_MAX_DAYS) return { error: `That range is ${span} days; recovery data reads at most ${RECOVERY_MAX_DAYS}. Ask for a shorter range.` }
        const [oura, sleep, metrics, derived, indoor, switchDay] = await Promise.all([
          repo.getOuraDaily(userId, fromDate, toDate),
          repo.listSleepSessions(userId, fromDate, toDate),
          repo.listBodyMetrics(userId, fromDate, toDate),
          repo.getOuraDailyDerived(userId, fromDate, toDate),
          // #3095: indoor (treadmill) steps join each day's count, as on every app surface.
          readIndoorSteps(repo, userId, fromDate, toDate),
          repo.getOuraCloudSwitchDay(userId),
        ])
        // Readiness, sleep and activity scores are ours (oura_daily_derived). Oura's own scores are
        // never sent as ours (scoring doc rule 5, #3000); its temperature deviation is a reading.
        // #3824: a daily series the model compares across days, so every day is on the current scale.
        const readinessMap = liveReadinessByDayOnCurrentScale(derived)
        const derivedByDate = new Map(derived.map(d => [d.day, d]))
        const stepsByDate = dayStepCountsByDate(metrics, indoor.logs)
        // #2998: from the day the user switched to the Oura API the ring's rollup rows are partial
        // leftovers, so its stress and resilience stand only before that day; Oura's read from it.
        const ringDerived = derived.filter(d => beforeSourceSwitch(d.day, switchDay))
        const ringByDate = new Map(ringDerived.map(d => [d.day, d]))
        const tempByDate = new Map(ouraTemperatureDeviations(oura).map(t => [t.date, t.deviationC]))
        const days = [...new Set([...derivedByDate.keys(), ...oura.map(r => r.date)])].sort()
        return {
          daily: days.map(date => ({
            date, readiness: readinessMap.get(date) ?? null,
            sleepScore: derivedByDate.get(date)?.sleepScore ?? null,
            activityScore: derivedByDate.get(date)?.activityScore ?? null,
            tempDeviationC: tempByDate.get(date) ?? null,
          })),
          // Nights, not rows (Q-76): the model reads this as one row per night, so a same-day nap
          // arrives as a second "night" with a 0.1 h duration and its own efficiency.
          // #4254: `overnightHrvMs` is the night's `body_metrics.hrv_ms`, the number the HRV card
          // shows, not Oura's average off the sleep row. It is not `SleepSession.overnightHrvMs`, the
          // series column the Sleep Score reads (#3374), which is empty where there was no series.
          sleepSessions: nightSessions(sleep, tz).map(s => ({
            date: s.date, durationHours: s.durationHours ?? null, efficiencyPct: s.efficiency ?? null,
            overnightHrvMs: metrics.find(m => m.date === s.date)?.hrvMs ?? null, lowestHrBpm: s.lowestHeartRate ?? null,
          })),
          bodyMetrics: metrics.map(m => ({
            date: m.date, hrvMs: m.hrvMs ?? null, restingHrBpm: m.restingHeartRate ?? null,
            spo2Pct: m.spo2Pct ?? null,
            // #4547: without the treadmill logs a day's steps would read lower than they were, so they are left out.
            steps: indoor.ok ? stepsByDate.get(m.date) ?? null : null, weightKg: m.weightKg ?? null,
          })),
          illnessRadar: derived
            .filter(r => r.illnessFlag != null)
            .map(r => ({ date: r.day, flag: r.illnessFlag, score: r.illnessScore ?? null })),
          // The app's own (ring) stress first; Oura's `stress_high` for a day it has none (#3077: the
          // ring's rollup stopped when the ring moved to the Oura API). Oura gives minutes only.
          daytimeStress: [
            ...ringDerived
              .filter(d => d.daytimeStressScaled != null || d.stressHighMinutes != null)
              .map(d => ({ date: d.day, source: 'own' as const, level: d.daytimeStressScaled ?? null, highMinutes: d.stressHighMinutes ?? null })),
            // Read through the generic shape (#3620). The label stays the literal 'oura', not the
            // shape's `source`: that would change the tool's output text the model reads.
            ...ouraDaytimeHighStress(oura)
              .filter(s => ringByDate.get(s.date)?.stressHighMinutes == null && ringByDate.get(s.date)?.daytimeStressScaled == null)
              .map(s => ({ date: s.date, source: 'oura' as const, level: null, highMinutes: Math.round(s.minutes) })),
          ].sort((a, b) => a.date.localeCompare(b.date)),
          // Own stress-resilience level (1–5) + whole-day training-stress (OTS) — purpose-built
          // signals that were computed and stored but never surfaced to the chat (F9).
          resilience: ringDerived
            .filter(d => d.resilienceLevel != null)
            .map(d => ({ date: d.day, level: d.resilienceLevel, band: d.resilienceLevel != null ? resilienceLevelToBand(d.resilienceLevel) : null })),
          // #3077: Oura's own resilience level for a day the app has none, as Oura's word: it is not
          // the app's 1–5 scale and is not mapped onto it.
          ouraResilience: ouraResilienceLevels(oura)
            .filter(r => ringByDate.get(r.date)?.resilienceLevel == null)
            .map(r => ({ date: r.date, level: r.level })),
          trainingStress: derived
            .filter(d => d.trainingLoadOts != null)
            .map(d => ({ date: d.day, ots: d.trainingLoadOts, high: d.trainingLoadHigh ?? null })),
          ...(indoor.ok ? {} : { note: 'Could not read the treadmill (indoor) steps just now, so every day\'s `steps` is left out (null), not zero. Say the step counts could not be read; do not estimate them.' }),
        }
      },
    }),

    getPersonalRecords: tool({
      description:
        'All-time estimated-1RM personal record per exercise. Each entry carries its own unit: ' +
        'weighted lifts are in kg, bodyweight movements are a REP MAX in reps. Never present a ' +
        'bodyweight record as a weight. Use to answer "what is my PR" and to flag new PRs.',
      inputSchema: z.object({}),
      execute: async () => {
        const [records, types] = await Promise.all([repo.listPersonalRecords(userId), exerciseTypes()])
        return {
          records: Object.fromEntries(
            [...records].map(([name, oneRm]) => [name, oneRmFields(oneRm, types.get(name))]),
          ),
        }
      },
    }),

    getNutritionDay: tool({
      description: 'Food logs and daily targets for one date: per-item calories/protein/carbs/fat plus totals. ' +
        '`targets.calories` is the calorie BUDGET for the day — the same number every screen in the app shows — ' +
        'and `remainingKcal` is that budget minus what was eaten. `eatenKcal` is what was eaten: logged food plus ' +
        'the day\'s counted plan-meal estimates, the figure the ring shows (`loggedKcal` is the food log alone). Quote these; never recompute them.',
      inputSchema: z.object({
        date: z.string().nullable().describe('YYYY-MM-DD; null = today'),
      }),
      execute: async ({ date }) => {
        const d = date ?? todayIso
        // #2071. The calorie figure is the day's budget from the energy-balance service, never the
        // typed goal (`targets.calories`), which no screen shows as a budget any more. A failed
        // balance costs the budget and the eaten total, not the food log: the log is its own read,
        // and it still answers "what did I eat today" (#4445).
        const [logs, targets, energy] = await Promise.all([
          repo.listFoodLogs(userId, d),
          repo.getNutritionTargets(userId),
          energyFor(d).then(r => ({ ok: true as const, r }), (err: unknown) => ({ ok: false as const, err })),
        ])
        const totals = logs.reduce(
          (acc, l) => ({ calories: acc.calories + l.calories, proteinG: acc.proteinG + l.proteinG, carbsG: acc.carbsG + l.carbsG, fatG: acc.fatG + l.fatG }),
          { calories: 0, proteinG: 0, carbsG: 0, fatG: 0 },
        )
        const logged = {
          loggedKcal: Math.round(totals.calories),
          totals: { calories: Math.round(totals.calories), proteinG: Math.round(totals.proteinG), carbsG: Math.round(totals.carbsG), fatG: Math.round(totals.fatG) },
          items: logs.map(l => ({ name: promptSafeLine(l.foodItem.name), meal: l.mealTypeId, calories: Math.round(l.calories), proteinG: Math.round(l.proteinG) })),
        }
        // No `eatenKcal`, `remainingKcal` or targets: a balance that lost a read would show them too low.
        if (!energy.ok) {
          const why = energy.err instanceof EnergyCapReached ? `${energy.err.message} ` : 'Could not read the calorie budget or the eaten total just now. '
          return {
            date: d,
            error: `${why}The food log below is the logged food alone. Say the budget could not be read; do not estimate it.`,
            ...logged,
          }
        }
        const budgetKcal = energy.r.balance?.budgetKcal ?? null
        // The grams the Nutrition tab shows: re-fitted to that budget (BF-154) and grown by movement.
        const grams = energy.r.macroTargets?.scaled ?? (targets
          ? { proteinG: targets.proteinG ?? null, carbsG: targets.carbsG ?? null, fatG: targets.fatG ?? null }
          : null)
        return {
          date: d,
          targets: budgetKcal != null || grams != null
            ? { calories: budgetKcal, proteinG: grams?.proteinG ?? null, carbsG: grams?.carbsG ?? null, fatG: grams?.fatG ?? null }
            : null,
          // #4318. `eatenKcal` is the ring's figure (logged food plus counted plan-meal estimates), the
          // one `remainingKcal` is taken from; `loggedKcal` is the food-log part alone.
          eatenKcal: energy.r.balance ? Math.round(energy.r.balance.intakeKcal) : Math.round(totals.calories),
          loggedKcal: logged.loggedKcal,
          remainingKcal: energy.r.balance?.remainingKcal ?? null,
          totals: logged.totals,
          items: logged.items,
        }
      },
    }),

    getEnergyBalance: tool({
      description:
        'Calories in vs calories out for one date, and the user\'s CALIBRATED maintenance calories. ' +
        'Use this for any question about how much to eat, whether they are in a deficit or surplus, ' +
        'what their real TDEE/maintenance is, or how eating and training combine to hit a weight goal. ' +
        'The maintenance figure is measured from their own logged intake against their weight trend ' +
        'when `maintenance.source` is "calibrated" — prefer it over any formula. When it is "formula", ' +
        'say so and quote `maintenance.gapMessage`, which explains what is still needed to calibrate. ' +
        'When `maintenance.doseCaveat` is set, a logged supplement or medication started, stopped or ' +
        'changed dose inside the calibration window: quote it beside any maintenance figure or target ' +
        'you give, because weight moved by a dose change is not metabolism. ' +
        '`dailyBudgetKcal` is the calorie budget for the day — resting rate, minus the deficit for the goal, plus ' +
        'the 20% for daily living less the first 3,000 steps, plus measured movement (`budgetBreakdown`) — and is the ONE budget every ' +
        'screen shows; `kcalLeftToHitTarget` is measured against it. `ownTargetKcal` is set when the user chose their ' +
        'own daily target: it then IS `dailyBudgetKcal` (say "your own target"), and `workedOutBudgetKcal` is what the ' +
        'budget would be without it. `recommendedMaintenanceKcal` is the maintenance-based suggestion: never present it as the budget for today. ' +
        'Quote these numbers; never recompute them.',
      inputSchema: z.object({
        date: z.string().nullable().describe('YYYY-MM-DD; null = today'),
      }),
      execute: async ({ date }) => {
        const d = date ?? todayIso
        let r
        try { r = await energyFor(d) } catch (err) { return { date: d, error: err instanceof EnergyCapReached ? err.message : ENERGY_ERROR } }
        if (r.balance == null) {
          return { date: d, available: false, missingProfileFields: r.missingProfileFields }
        }
        return {
          date: d,
          available: true,
          goal: r.goal,
          eatenKcal: r.balance.intakeKcal,
          burnedKcal: r.balance.expenditureKcal,
          restingBurnKcal: r.balance.restingBaseKcal,
          movementKcal: r.balance.activeKcal,
          movementBreakdown: r.activeBreakdown,
          netKcal: r.balance.netKcal,
          targetNetKcal: r.balance.targetNetKcal,
          dailyBudgetKcal: r.balance.budgetKcal ?? null,
          budgetBreakdown: (() => {
            const p = budgetProvenance(r.balance)
            // With an own target the chain is what the budget WOULD be, not what the number is made
            // of, so it is not offered as a breakdown of it.
            return p.chain == null || p.ownTarget ? null : {
              restingRateKcal: p.chain.rmr, goalDeficitKcal: p.chain.deficit,
              // The 20% less the first 3,000 steps' energy, which movement already counts.
              dailyLivingKcal: p.chain.dailyLiving, movementKcal: p.chain.movement,
              floorSetTheTotal: p.chain.totalFloored,
              deficitFromWeightKg: r.balance.deficitWeightKg ?? null,
              deficitWeightSource: r.balance.deficitWeightSource ?? null,
            }
          })(),
          kcalLeftToHitTarget: r.balance.remainingKcal,
          standing: r.balance.zoneLabel,
          projectedWeeklyKg: r.balance.projectedWeeklyKg,
          maintenance: r.maintenance,
          ownTargetKcal: r.balance.ownTargetKcal ?? null,
          workedOutBudgetKcal: budgetProvenance(r.balance).workedOutTotal,
          recommendedMaintenanceKcal: r.target.recommendedKcal,
        }
      },
    }),

    getMealPlan: tool({
      description:
        "The user's active meal plan: its calorie/macro target, how many meals it splits into, and " +
        'each meal with its own targets. Use for "what should I eat tonight", "what is on my plan", ' +
        'or when suggesting a swap. Returns available:false when no plan is active — say so and ' +
        'offer to help them build one rather than inventing meals. Quote these numbers; never ' +
        'recompute them. If `staleDays` is set the plan is older than its review window, which is ' +
        'worth mentioning if their target has moved.',
      inputSchema: z.object({}),
      execute: async () => {
        const plan = await repo.getActiveMealPlan(userId)
        if (!plan) return { available: false }
        const reviewedAt = plan.lastReviewedAt ?? plan.generatedAt
        const ageDays = Math.floor((Date.now() - new Date(reviewedAt).getTime()) / 86_400_000)
        return {
          available: true,
          name: promptSafeLine(plan.name),
          mealsPerDay: plan.mealsPerDay,
          trainingTime: plan.trainingTime,
          // 'all' means one set of macros every day; otherwise a training/rest pair.
          variants: plan.variants.map(v => ({
            dayType: v.dayType,
            calories: v.targetCalories,
            proteinG: Math.round(v.targetProteinG),
            carbsG: Math.round(v.targetCarbsG),
            fatG: Math.round(v.targetFatG),
            meals: v.meals.map(m => ({
              name: promptSafeLine(m.name),
              notes: m.notes == null ? m.notes : promptSafeLine(m.notes),
              calories: m.targetCalories,
              proteinG: Math.round(m.targetProteinG),
              carbsG: Math.round(m.targetCarbsG),
              fatG: Math.round(m.targetFatG),
            })),
          })),
          // Restrictions are carried so the coach does not suggest a swap the plan excluded.
          restrictions: plan.restrictionsSnapshot,
          staleDays: ageDays > 28 ? ageDays : null,
        }
      },
    }),

    getDayCheckins: tool({
      description: 'The subjective morning and evening wellness check-ins for one date. Every 1-5 scale runs 1 = best, 5 = worst (evening: tiredness, mental drain, movement, hydration, late meal; morning: perceived recovery and sleep-quality feel), so a 4 is poor, not "4 out of 5". A null scale was not answered (an untouched pre-fill is not saved), so never rate it; older evening values may be pre-fills. Also sore muscles and the journal.',
      inputSchema: z.object({
        date: z.string().nullable().describe('YYYY-MM-DD; null = today'),
      }),
      execute: async ({ date }) => {
        const d = date ?? todayIso
        const [morning, evening] = await Promise.all([
          repo.getDayCheckin(userId, d, 'morning'),
          repo.getDayCheckin(userId, d, 'evening'),
        ])
        return { date: d, morning: morning ? morningForCoach(morning) : null, evening: evening ? cleanJournal(evening) : null }
      },
    }),

    getReadinessExplanation: tool({
      description: "The app's own next-session recommendation engine output: which session it recommends today, its weighted scoring components (recovery/balance/freshness) and recovery signals. Use when asked why a session was recommended or what to train today.",
      inputSchema: z.object({}),
      execute: async () => {
        const rec = await repo.getNextSession(userId, tz)
        return {
          isRestDay: rec.isRestDay,
          recommendedSession: rec.session?.name ? promptSafeLine(rec.session.name) : null,
          reason: rec.reason,
          weightedComponents: rec.weightedComponents ?? null,
          signals: rec.signals ?? null,
          deloadOrRestRecommended: rec.deloadOrRestRecommended ?? false,
          consecutiveTrainingDays: rec.consecutiveTrainingDays ?? 0,
        }
      },
    }),

    getRecoveryVsPerformance: tool({
      description: 'Correlates sleep/HRV/readiness and morning check-in soreness/energy against same-or-next-day training volume and RPE, with a computed correlation coefficient. Use for "does my sleep affect my lifting" type questions.',
      inputSchema: z.object({
        days: z.number().int().min(14).max(180).nullable().describe('Lookback window in days; null = 60'),
      }),
      execute: async ({ days }) => {
        const from = daysAgo(days ?? 60)
        const fromIso = formatInTimeZone(from, tz, 'yyyy-MM-dd')
        const [sessions, bodyRows, derivedRows] = await Promise.all([
          repo.getWorkoutSessionsFrom(userId, from),
          repo.listBodyMetrics(userId, fromIso, todayIso),
          repo.getOuraDailyDerived(userId, fromIso, todayIso),
        ])
        const sessionsByDate = new Map<string, { volume: number; avgRpe: number | null; rpeN: number }>()
        for (const ws of sessions) {
          if (ws.exercises.length === 0) continue
          const dateKey = formatInTimeZone(ws.startedAt, tz, 'yyyy-MM-dd')
          const volume = ws.exercises.reduce((s, ex) => s + (ex.volume ?? 0), 0)
          // #4310: two sessions on one day add up, as `getDayOfWeekTrends` counts each of them. Effort is the
          // mean of the day's rated sessions (that tool reads none, so there is no other rule to follow).
          const prev = sessionsByDate.get(dateKey)
          if (!prev) {
            sessionsByDate.set(dateKey, { volume, avgRpe: ws.sessionRpe ?? null, rpeN: ws.sessionRpe != null ? 1 : 0 })
          } else {
            const rpeN = prev.rpeN + (ws.sessionRpe != null ? 1 : 0)
            const rpeSum = (prev.avgRpe ?? 0) * prev.rpeN + (ws.sessionRpe ?? 0)
            sessionsByDate.set(dateKey, { volume: prev.volume + volume, avgRpe: rpeN > 0 ? rpeSum / rpeN : null, rpeN })
          }
        }
        // Overnight HRV per night: `body_metrics.hrv_ms`, one row per date, the number the HRV card
        // shows (#4254). Oura's average on the sleep row is a different measure and a nap's HRV is
        // not an overnight reading, so neither is read here.
        const hrvByDate = new Map(bodyRows.filter(m => m.hrvMs != null).map(m => [m.date, m.hrvMs!]))
        // Our readiness days, never Oura's (#3000).
        const readinessByDate = liveReadinessByDay(derivedRows)

        const hrvPairs: { hrv: number; volume: number }[] = []
        for (const [date, hrv] of hrvByDate) {
          const nextDay = shiftDateStr(date, 1)
          const same = sessionsByDate.get(date)
          const next = sessionsByDate.get(nextDay)
          if (same) hrvPairs.push({ hrv, volume: same.volume })
          else if (next) hrvPairs.push({ hrv, volume: next.volume })
        }
        const correlation = hrvPairs.length >= 3
          ? pearsonCorrelation(hrvPairs.map(p => p.hrv), hrvPairs.map(p => p.volume))
          : null

        return {
          pairedDays: hrvPairs.length,
          hrvVsVolumeCorrelation: correlation,
          readinessDatesAvailable: readinessByDate.size,
          note: correlation == null ? 'Not enough paired days yet for a reliable correlation.' : null,
        }
      },
    }),

    getDayOfWeekTrends: tool({
      description: 'Historical average training volume per weekday across all logged sessions. Use for "what day do I perform best" type questions.',
      inputSchema: z.object({}),
      execute: async () => {
        const from90d = daysAgo(90)
        // One SQL total per workout (#4450): the tool never needed the exercise and set rows.
        const sessions = await repo.getSessionVolumesFrom(userId, from90d)
        const entries = sessions
          .filter(ws => ws.exerciseCount > 0)
          .map(ws => ({
            date: formatInTimeZone(ws.startedAt, tz, 'yyyy-MM-dd'),
            value: ws.volume,
          }))
        return { avgVolumeByWeekday: averageByDayOfWeek(entries) }
      },
    }),

    getPlateauReport: tool({
      description: 'Per-exercise trend (improving/plateaued/declining) from the same estimated-1RM series the Strength trend card uses (baseline-test and deload sessions left out, last 180 days), plus days since each exercise\'s last PR. Use for "what\'s stalled" type questions.',
      inputSchema: z.object({}),
      execute: async () => {
        const from180d = daysAgo(180)
        const from10y = daysAgo(10 * 365)
        const [names, recentPrs] = await Promise.all([
          repo.listExerciseNamesFrom(userId, from180d),
          repo.listRecentPersonalRecords(userId, from10y, new Date()),
        ])
        // The names only name the lifts (one narrow read, #4450). The points come from the SAME repository series the
        // Strength trend card and the engine read (baseline sessions and deloads left out, one
        // point per local day), over a 180-day window, so the verdicts cannot differ (issue 2648).
        const history = await repo.getExercise1rmHistory(userId, names, tz, 180)
        // First-seen order, as before, so equal days-since-PR keep their order.
        const byExercise = new Map(names.filter(n => history[n]).map(n => [n, history[n]] as const))
        const recordDates = new Map(recentPrs.map(r => [r.exerciseName, r.achievedAt]))
        const now = Date.now()
        const report = [...byExercise.entries()]
          .filter(([, series]) => series.length >= 3)
          .map(([name, series]) => {
            // The plateau verdict is isRmPlateau, the same function the Health card badge and the
            // engine call. Only the improving/declining split of a non-plateau is the coach's own.
            const proj = projectRm(series)
            const trend: TrendClassification =
              !proj ? 'plateaued'
              : isRmPlateau(series) ? 'plateaued'
              : proj.slopePerWeek > 0 ? 'improving'
              : 'declining'
            const prDate = recordDates.get(name)
            const daysSincePr = prDate ? Math.round((now - prDate.getTime()) / 86_400_000) : null
            return { exerciseName: promptSafeLine(name), trend, sessionsAnalyzed: series.length, daysSinceLastPr: daysSincePr }
          })
          .sort((a, b) => (b.daysSinceLastPr ?? 0) - (a.daysSinceLastPr ?? 0))
        return { exercises: report }
      },
    }),

    getProgressVsPast: tool({
      description: 'Compares training volume/session count now vs. a month or quarter ago. Use for "how am I doing vs last month" type questions.',
      inputSchema: z.object({
        period: z.enum(['month', 'quarter']),
      }),
      execute: async ({ period }) => {
        const windowDays = period === 'month' ? 30 : 90
        const currentEnd = todayMid
        const currentStart = daysAgo(windowDays)
        const pastStart = daysAgo(windowDays * 2)
        const sessions = await repo.getSessionVolumesFrom(userId, pastStart)
        return {
          period,
          current: summarizeVolumes(sessions, currentStart, currentEnd),
          past: summarizeVolumes(sessions, pastStart, currentStart),
        }
      },
    }),

    getTrainingLoadRisk: tool({
      description: 'Current training-load risk band (ACWR — acute:chronic workload ratio) and HRV deviation from baseline. Use for "am I overtraining" type questions.',
      inputSchema: z.object({}),
      execute: async () => {
        // OR-210. The SAME 28-day window and the SAME band builder as the Health card, so the two
        // cannot disagree. This used to return a raw ratio over 56 days and leave the banding to the
        // model, which disagreed with the card on 32 of the owner's last 76 days.
        const from28d = daysAgo(28)
        const [loads, program] = await Promise.all([
          repo.getSessionLoadsFrom(userId, from28d),
          repo.getActiveProgram(userId),
        ])
        const load = computeVolumeAcwr(
          loads.map(l => ({ startedAt: l.startedAt, volumeKg: l.volume })),
          todayMid,
          { tz },
        )
        const band = trainingLoadBand(load, program, todayMid)
        const k = band.interpretation
        return { ...band, bandLabel: k === 'insufficient_data' || k === 'baselining' ? null : acwrBandByKey(k).label }
      },
    }),

    getWorkoutHrTrends: tool({
      description: 'Intra-workout heart-rate trends per exercise, from HR recorded during sets (CARDIOVASCULAR ONLY — how fast the heart settles between sets. NOT CNS/muscular readiness, NOT a training-load, overtraining or illness signal; never advise on rest sufficiency for recovery beyond the cardiovascular sense). With no exerciseName: a one-row-per-exercise overview (sessions, avg peak HR during sets, avgDrop60 = mean beats the HR falls in the 60s of rest after a set, %HR-reserve recovered by the next set, avg seconds to return to the pre-set HR) — use to COMPARE exercises, e.g. "which lift recovers slowest" (a SMALLER avgDrop60 = slower recovery). With exerciseName: the detailed trend for that lift — per-session avg/max peak HR and rest recovery over time, plus a breakdown by working weight (byIntensity: %1RM band → avgDrop60/avgPeakBpm), so you can say e.g. "at 90% HR drops ~X bpm/min vs ~Y at 70%". A LARGER 60s drop = faster recovery = generally better conditioning; a FALLING peak HR at the same weight over months can indicate improved fitness. Only sets recorded with a HR monitor (chest strap / ring) appear — a lift with no monitored sets returns empty.',
      inputSchema: z.object({
        exerciseName: z.string().nullable().describe('Exact or close exercise name for the detailed view; null = overview across all exercises'),
        days: z.number().int().min(7).max(365).nullable().describe('Lookback window in days; null = 180'),
      }),
      execute: async ({ exerciseName, days }) => {
        const since = daysAgo(days ?? 180)
        // #4636 review: stored exercise names are cleaned once, here, so neither view returns one as written.
        const rows = (await repo.getSetHrStatsSince(userId, since))
          .map(r => ({ ...r, exerciseName: promptSafeLine(r.exerciseName) }))
        if (exerciseName) {
          const needle = exerciseName.toLowerCase()
          const filtered = rows.filter(r => r.exerciseName.toLowerCase().includes(needle))
          return { exercise: promptSafeLine(exerciseName), ...aggregateExerciseHrTrend(filtered) }
        }
        return { byExercise: summarizeHrByExercise(rows) }
      },
    }),

    getHrRecoveryProfile: tool({
      description: 'Heart-rate recovery bucketed by the HR being recovered FROM ("peak bands": <90, 90-104, 105-119, 120-149, 150+), pooling EVERY monitored effort — weight-training rests AND completed-workout cooldowns (e.g. runs) — not just one exercise. This is CARDIOVASCULAR fitness only (never CNS/muscular readiness, never a training-load or overtraining signal). Use this instead of getWorkoutHrTrends when the question is intensity-normalised or cross-modal, e.g. "how does my recovery from a 150bpm effort compare to 180bpm", "is my cardio fitness improving", "am I recovering faster than a few months ago" — getWorkoutHrTrends is for comparing one exercise to itself/others, this tool is for comparing effort LEVEL regardless of what caused it. Returns `bands` (current snapshot per peak-HR band: medianRateBpmMin = bpm/min shed — HIGHER is better/faster recovery; medianSecToResting; recoveredPct; n; bySource = episode counts by origin, e.g. {set_rest: 5, run_cooldown: 2} — a band mixing sources should be described as such, since standing rests and workout cooldowns don\'t necessarily recover at the same rate) and `trend` (one array per band of {period: "yyyy-MM", medianRateBpmMin, n}, oldest first — compare early vs. recent periods to say whether recovery is trending faster). Bands below 105bpm (<90, 90-104) are intentionally excluded from bands/trend — barely-elevated HR is noise, not signal. Only the top bands are reachable by cardio cooldowns, so a top-band figure is a cardio figure — read bySource before describing it. Empty bands/trend means no monitored effort in that range yet.',
      inputSchema: z.object({
        days: z.number().int().min(30).max(730).nullable().describe('Lookback window in days; null = 180'),
      }),
      execute: async ({ days }) => {
        const { profile, trend } = await computeHrRecoveryProfile(repo, userId, tz, days ?? 180)
        return { ...profile, trend }
      },
    }),

    getMilestones: tool({
      description: 'All-time totals: workouts logged, total volume lifted, PRs this year, longest training streak. Use for "how much have I done overall" type questions.',
      inputSchema: z.object({}),
      execute: async () => {
        const from10y = daysAgo(10 * 365)
        const jan1ThisYear = dateStrMidnightInTz(`${todayIso.slice(0, 4)}-01-01`, tz)
        const [sessions, records, prsThisYear] = await Promise.all([
          repo.getSessionVolumesFrom(userId, from10y),
          repo.listPersonalRecords(userId),
          repo.listRecentPersonalRecords(userId, jan1ThisYear, new Date()),
        ])
        const trained = sessions.filter(ws => ws.exerciseCount > 0)
        const totalVolumeKg = Math.round(trained.reduce((s, ws) => s + ws.volume, 0))
        return {
          totalWorkouts: trained.length,
          totalVolumeKg,
          prCount: records.size,
          prsThisYear: prsThisYear.length,
        }
      },
    }),
  }
}
