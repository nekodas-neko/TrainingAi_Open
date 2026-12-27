import { NextRequest, NextResponse } from "next/server";
import { READ } from '@trainingai/shared/health/read-names';
import { dailyProteinG } from '@trainingai/shared/health/daily-protein';
import { auth } from "@/auth";
import { getRepository } from "@/lib/data";
import { formatInTimeZone, toZonedTime, fromZonedTime } from "date-fns-tz";
import { DEFAULT_TZ, startOfWeekInTz, ageFromDob, shiftDateStr } from "@trainingai/shared/date-utils";
import { BodyMetadataPostSchema, WeightTrendDaysQuerySchema } from "@trainingai/shared/validation/body-metrics";
import { ingestDayRejection } from "@trainingai/shared/validation/ingest-clock";
import { sessionActiveMin, type Sex } from "@trainingai/shared/health/workout-energy";
import { computeActiveEnergy } from "@trainingai/shared/health/daily-energy";
import { activityStepsForDayCount, withIndoorSteps } from "@trainingai/shared/health/activity-steps";
import { weightTrendWindowStart, WEIGHT_TREND_WINDOW_DAYS } from "@trainingai/shared/health/long-term-goal-progress";
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { correctBodyFatPct, type BodyFatCalibration } from '@trainingai/shared/health/body-fat-calibration'
import { invalidBodyResponse, tooManyRequests } from '@/lib/api/route-errors'
import { measuredLatest, type MetricRow } from '@trainingai/shared/profile/measured-overview'
import { bodyRecentFromDay, BODY_RECENT_DAYS } from '@trainingai/shared/health/body-recent-window'
import { latestWeightKg as latestWeightOnOrBefore } from '@trainingai/shared/health/latest-weight'
import { countedIntakeKcal } from '@trainingai/shared/nutrition/counted-intake';
import { countedEstimatesForRange, sharedEstimateReads } from '@/lib/health/energy-balance-service'
import { budgetMovement } from "@/lib/health/oura-budget-activities";
import { rateLimit } from '@/lib/rate-limit';
import { withNoStore } from '@/lib/api/no-store'

// One day's body metadata.
const MAX_BODY_BYTES = 16 * 1024

// (The local MAX_PLAUSIBLE_SESSION_MIN that stood here was declared and never read — LA-21. The
// bound that actually governs this route is applied inside `computeActiveEnergy`.)

export interface BodyMetaRow {
  date: string;
  weightKg: number | null;
  /**
   * The RAW stored reading, and it must stay raw. The health screen's log sheet seeds its input
   * from this field and POSTs the value back at source `manual`, a rank that outranks `scale_ble` —
   * so a corrected value here would let the user overwrite their own measurement by saving a field
   * they never touched, and collapse the next DEXA calibration toward zero (BF-2).
   */
  bodyFat: number | null;
  /**
   * What to DISPLAY: the DEXA-corrected reading, or the raw one where no calibration applies.
   *
   * Optional because the client builds `BodyMetaRow` literals for its own optimistic paint after a
   * log, and those genuinely carry no calibration — a manual entry is not the instrument the DEXA
   * was compared against. Absent is the truthful value there, not a fabricated one.
   */
  bodyFatCorrected?: number | null;
  /**
   * Whether a calibration was applied to this reading. **Not derivable from the two values above** —
   * an offset can round to zero, and two thirds of the owner's history is on instruments the
   * calibration does not cover, so a chart has to mark where the calibrated span begins rather than
   * draw an unexplained step at the boundary.
   */
  bodyFatIsCorrected?: boolean;
  calories: number | null;
  protein: number | null;
  carb: number | null;
  fat: number | null;
  /** The day's step count: the device's own plus indoor activity steps (`dayStepCount`). */
  steps: number | null;
  /**
   * The device's own count before indoor activity steps were added; set on today's row only when
   * they were. The Log value sheet pre-fills from it: seeding the combined figure and saving it
   * unchanged would write the treadmill's steps into body_metrics, and the next read would add them
   * again (#3095). Absent means `steps` already is the device's count.
   */
  deviceSteps?: number | null;
  stepsSource?: string;
  stepsDevice?: number;
  distanceKm: number | null;
  restingHeartRate: number | null;
  hrvMs: number | null;
  spo2Pct: number | null;
  waterMl: number | null;
  waistCm: number | null;
  chestCm: number | null;
  armCm: number | null;
  thighCm: number | null;
  hipCm: number | null;
  neckCm: number | null;
  // Direct-BLE scale composition (migration 155) — only ever set by a scale weigh-in.
  skeletalMusclePct: number | null;
  fatFreeMassKg: number | null;
  subcutaneousFatPct: number | null;
  visceralFatIndex: number | null;
  bodyWaterPct: number | null;
  muscleMassKg: number | null;
  boneMassKg: number | null;
  proteinPct: number | null;
  bmrKcal: number | null;
  metabolicAge: number | null;
}

// Calendar week-to-date sums (Monday in the user's timezone through today).
// Add a new field here + the corresponding `body_metrics` column to extend
// to other weekly-tracked metrics.
/**
 * One weigh-in inside the Weight Trend window (`WEIGHT_TREND_WINDOW_DAYS`, local days, today
 * included). Its own field rather than a wider `recent`: `recent` feeds the sparkline, the
 * composition cards and six metric sheets, all of which stay on 7 days (#2480).
 */
export interface WeightTrendPoint {
  date: string;
  weightKg: number;
}

export interface WeekToDate {
  steps: number;
  calories: number;
  waterMl: number;
}

function toRow(m: { date: string; weightKg?: number; bodyFatPct?: number; bodyFatSource?: string; calories?: number; proteinG?: number; carbsG?: number; fatG?: number; steps?: number; distanceKm?: number; restingHeartRate?: number; hrvMs?: number; spo2Pct?: number; waterMl?: number; stepsSource?: string; stepsDevice?: number; waistCm?: number; chestCm?: number; armCm?: number; thighCm?: number; hipCm?: number; neckCm?: number; skeletalMusclePct?: number; fatFreeMassKg?: number; subcutaneousFatPct?: number; visceralFatIndex?: number; bodyWaterPct?: number; muscleMassKg?: number; boneMassKg?: number; proteinPct?: number; bmrKcal?: number; metabolicAge?: number }, calibration: BodyFatCalibration | null): BodyMetaRow {
  const corrected = correctBodyFatPct(m.bodyFatPct ?? null, m.bodyFatSource ?? null, calibration);
  return {
    date:             m.date,
    weightKg:         m.weightKg         ?? null,
    bodyFat:          m.bodyFatPct        ?? null,
    bodyFatCorrected: corrected?.pct      ?? null,
    bodyFatIsCorrected: corrected?.corrected ?? false,
    calories:         m.calories          ?? null,
    protein:          m.proteinG          ?? null,
    carb:             m.carbsG            ?? null,
    fat:              m.fatG              ?? null,
    steps:            m.steps             ?? null,
    // #5238: whose count it is, and the devices' own under a typed one, for the Log steps sheet.
    ...(m.stepsSource ? { stepsSource: m.stepsSource } : {}),
    ...(m.stepsDevice != null ? { stepsDevice: m.stepsDevice } : {}),
    distanceKm:       m.distanceKm        ?? null,
    restingHeartRate: m.restingHeartRate  ?? null,
    hrvMs:            m.hrvMs             ?? null,
    spo2Pct:          m.spo2Pct           ?? null,
    waterMl:          m.waterMl          ?? null,
    waistCm:          m.waistCm          ?? null,
    chestCm:          m.chestCm          ?? null,
    armCm:            m.armCm            ?? null,
    thighCm:          m.thighCm          ?? null,
    hipCm:            m.hipCm            ?? null,
    neckCm:           m.neckCm           ?? null,
    skeletalMusclePct:  m.skeletalMusclePct  ?? null,
    fatFreeMassKg:      m.fatFreeMassKg      ?? null,
    subcutaneousFatPct: m.subcutaneousFatPct ?? null,
    visceralFatIndex:   m.visceralFatIndex   ?? null,
    bodyWaterPct:       m.bodyWaterPct       ?? null,
    muscleMassKg:       m.muscleMassKg       ?? null,
    boneMassKg:         m.boneMassKg         ?? null,
    proteinPct:         m.proteinPct         ?? null,
    bmrKcal:            m.bmrKcal            ?? null,
    metabolicAge:       m.metabolicAge       ?? null,
  };
}

async function getHandler(req: NextRequest) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const tz = session.user.timezone ?? DEFAULT_TZ;
  const now = new Date();
  const today = formatInTimeZone(now, tz, "yyyy-MM-dd");
  // Calendar arithmetic on the local date, never `now − N × 86,400,000`: across a DST change the
  // millisecond form lands on the wrong local day for the hour either side of midnight.
  const from = bodyRecentFromDay(today);
  // Wider window purely to recover the LAST-KNOWN weight when nothing was logged in the last
  // 7 days — the card used to show "—" (7-day window) even though an older reading exists.
  // The same read supplies the Weight Trend slope's 30 days (#2480) — a subset, so no extra query.
  // `overview=1` keeps the year of rows for the frozen web app; `overview=latest` (the phone) asks for
  // the newest value per metric instead (#4481). Both widen the read to 366 days.
  const overviewParam = req?.nextUrl.searchParams.get('overview');
  const includeOverview = overviewParam === '1' || overviewParam === 'latest';
  // `?days=N` widens only the `weightTrend` series (#2179); absent keeps today's 30.
  const daysParam = req?.nextUrl.searchParams.get('days') ?? null;
  const parsedDays = daysParam === null ? null : WeightTrendDaysQuerySchema.safeParse(daysParam);
  if (parsedDays && !parsedDays.success) {
    return NextResponse.json({ error: "days must be a whole number of at least 1" }, { status: 400, headers: { "Cache-Control": "private, no-store" } });
  }
  const trendDays = parsedDays?.success ? parsedDays.data : WEIGHT_TREND_WINDOW_DAYS;
  const trendFrom = weightTrendWindowStart(today, trendDays);
  const from180 = [shiftDateStr(today, includeOverview ? -366 : -180), trendFrom].sort()[0];

  // Start of today in the user's timezone (UTC instant) — for today's completed workouts.
  const todayStartZoned = toZonedTime(now, tz);
  todayStartZoned.setHours(0, 0, 0, 0);
  const todayStartUtc = fromZonedTime(todayStartZoned, tz);

  const repo = await getRepository();
  const weekStartForFetch = startOfWeekInTz(tz);
  let weightHistoryFailed = false;
  // #4517. The reads this route answers with an empty value when they fail. Each is named in
  // `degraded` so the phone can tell a lower figure from a settled one; the figures themselves are
  // unchanged. A name is added once however many times it fails.
  const failed = new Set<string>();
  const soft = <T,>(read: string, empty: T) => (): T => { failed.add(read); return empty };
  const [metrics, foodLogs, activityLogs, weekFoodSummary, weightHistory, todayWorkouts, bodyFatCalibration] = await Promise.all([
    repo.listBodyMetrics(userId, from, today),
    repo.listFoodLogs(userId, today).catch(soft(READ.food, [] as Awaited<ReturnType<typeof repo.listFoodLogs>>)),
    // From the earlier of the week's start and the 7-day `recent` window: both fold indoor steps (#3095).
    repo.listActivityLogs(userId, [weekStartForFetch, from].sort()[0], today).catch(soft(READ.activity, [] as Awaited<ReturnType<typeof repo.listActivityLogs>>)),
    repo.listFoodLogsSummary(userId, weekStartForFetch, today).catch(soft(READ.weeklyFood, [] as Awaited<ReturnType<typeof repo.listFoodLogsSummary>>)),
    repo.listBodyMetrics(userId, from180, today).catch(() => { weightHistoryFailed = true; failed.add(READ.weightHistory); return [] as Awaited<ReturnType<typeof repo.listBodyMetrics>>; }),
    repo.getWorkoutSessionsFrom(userId, todayStartUtc).catch(soft(READ.workouts, [] as Awaited<ReturnType<typeof repo.getWorkoutSessionsFrom>>)),
    repo.getBodyFatCalibration(userId).catch(soft(READ.bodyFat, null as Awaited<ReturnType<typeof repo.getBodyFatCalibration>>)),
  ]);
  // #2863. The plan meals counted as estimated, per day of the week so far, so today's Calories and
  // the week's total add the same estimates the Nutrition ring and the energy balance do. One
  // round trip a day, in parallel; only a day with an "estimated" answer goes further, and those
  // share one read of the plan and meal types, and today's already-fetched logs (`sharedEstimateReads`).
  const weekDates: string[] = [];
  for (let d = weekStartForFetch; d <= today; d = shiftDateStr(d, 1)) weekDates.push(d);
  const shared = sharedEstimateReads(repo, userId, d => (d === today ? Promise.resolve(foodLogs) : undefined));
  const estimatesByDate = await countedEstimatesForRange(repo, userId, weekDates, shared, read => { failed.add(read) });
  const todayEstimates = estimatesByDate.get(today) ?? [];

  // Newest row (by date) that actually carries a weight — the last-known value, however old.
  const latestWeightRow = [...weightHistory]
    .filter(m => m.weightKg != null)
    .sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  const latestWeightKg = latestWeightRow?.weightKg ?? null;
  const latestWeightDate = latestWeightRow?.date ?? null;

  // Null, not [], when the read failed: an empty array says "no weigh-ins this month" and the card
  // would print "Need more data" over a history that exists. Null tells the client to fall back.
  const weightTrend: WeightTrendPoint[] | null = weightHistoryFailed ? null : weightHistory
    .flatMap(m => (m.weightKg != null && m.date >= trendFrom ? [{ date: m.date, weightKg: m.weightKg }] : []));

  // Profile inputs for the active-energy estimator (below, after today's activity logs are in scope).
  // The fallback (the 180-day read failed) picks by date too, not by the order `metrics` arrives in (#3771).
  const bodyWeightForEnergy = latestWeightKg ?? latestWeightOnOrBefore(metrics, today);
  const ageYears = ageFromDob(session.user.dateOfBirth ?? null, now);
  const userSex = (session.user.sex === 'male' || session.user.sex === 'female') ? session.user.sex as Sex : null;

  // Steps logged against an indoor activity (a treadmill walk) live in activity_logs, separate from
  // the pedometer/Health-Connect steps in body_metrics, so they are folded into the day/week totals
  // and count toward the steps goal. An outdoor walk's stored steps are already in body_metrics
  // (#3090): `activityStepsForDayCount` holds which types fold.
  const todayActivityLogs = activityLogs.filter(a => a.date === today);
  const todayActivitySteps = activityStepsForDayCount(todayActivityLogs);
  const weekActivitySteps = activityStepsForDayCount(activityLogs.filter(a => a.date >= weekStartForFetch));

  const todayMetric = metrics.find(m => m.date === today);
  // Newest first, at most BODY_RECENT_DAYS rows: `listBodyMetrics` is ordered by date descending, and
  // the local-store seed in Health builds the same window from the same helper (#2505).
  // #3095: each day's steps include its indoor (treadmill) steps, as today's do — Health's Steps
  // history and Home's sparkline read these rows.
  const recent = metrics.slice(0, BODY_RECENT_DAYS)
    .map(m => withIndoorSteps(toRow(m, bodyFatCalibration), activityLogs.filter(a => a.date === m.date)));

  // Total active energy to add to the energy budget's "burned" — strength workouts + logged
  // activities (walk/run/cycle/…) + passive steps above a sedentary baseline, all net-of-rest via
  // the shared MET/Schofield estimator, de-duplicated so nothing is counted twice (see daily-energy).
  // Q-421: batch the HR lookup for today's sessions; absent = no usable HR, and the MET estimate
  // stands in for that session.
  const avgBpmBySession = await repo
    .getAvgBpmBySession(userId, todayWorkouts.filter(w => w.completedAt != null).map(w => w.id))
    .catch(soft(READ.heartRate, new Map<string, number>()));

  // #3044: a Health Connect copy of an in-app workout is not paid twice, and #3087: Oura's own
  // workouts the app did not log count too. Every loaded log is offered for both checks, not only
  // today's: a 23:30-00:30 log is yesterday's, and must still keep out a copy of it that starts after
  // midnight.
  const movement = await budgetMovement(repo, userId, today, today, tz, { activityLogs, sessions: todayWorkouts }, () => { failed.add(READ.movement) });
  const activeEnergy = computeActiveEnergy({
    profile: { ageYears, weightKg: bodyWeightForEnergy, sex: userSex },
    strengthSessions: todayWorkouts
      .filter(ws => ws.completedAt != null)
      // Q-419: the session's own RPE decides the intensity tier, matching the done screen. Without it
      // this route reported a different burn for the same workout than the screen that logged it.
      // Q-421: and `avgBpm` takes precedence over the tier where the strap was worn.
      .map(ws => ({ durationMin: sessionActiveMin(ws.startedAt, ws.completedAt!, ws.pausedSec), rpe: ws.sessionRpe ?? null, avgBpm: avgBpmBySession.get(ws.id) ?? null })),
    activities: [
      ...movement.logs.filter(a => a.date === today).map(a => ({ activityType: a.activityType, durationMin: a.durationMin ?? null, distanceKm: a.distanceKm ?? null, steps: a.steps ?? null })),
      ...movement.oura,
    ],
    pedometerSteps: todayMetric?.steps ?? null,
  });
  const activeEnergyKcalToday = activeEnergy.total;

  // Option 3: prefer food_logs totals for today if any entries exist,
  // otherwise fall back to body_metrics (Health Connect / MFP). A day with a counted plan-meal
  // estimate is an in-app day too, even before anything is logged (#2863) — unless an import already
  // holds that day's calories: an estimate is the app ASSUMING a meal nobody recorded, and the import
  // (MFP, Health Connect) is a measurement that may well include that very meal. Replacing the
  // measurement with the assumption, or adding the two, would put an invented figure on top of a
  // recorded one, so the import stands until something is actually logged. The ring reads logged food
  // and estimates only and never body_metrics, so on such a day it and this field can differ; that
  // is the pre-existing split between in-app and imported intake, not a new one.
  let todayRow: BodyMetaRow | null = todayMetric ? toRow(todayMetric, bodyFatCalibration) : null;
  const todayImportedKcal = todayRow?.calories ?? 0;
  if (foodLogs.length > 0 || (todayEstimates.length > 0 && !(todayImportedKcal > 0))) {
    const totals = foodLogs.reduce(
      (acc, l) => ({
        calories: acc.calories + l.calories,
        protein:  acc.protein  + l.proteinG,
        carb:     acc.carb     + l.carbsG,
        fat:      acc.fat      + l.fatG,
      }),
      { calories: 0, protein: 0, carb: 0, fat: 0 },
    );
    todayRow = {
      ...(todayRow ?? { date: today, weightKg: null, bodyFat: null, steps: null, distanceKm: null, restingHeartRate: null, hrvMs: null, spo2Pct: null, waterMl: null, waistCm: null, chestCm: null, armCm: null, thighCm: null, hipCm: null, neckCm: null, skeletalMusclePct: null, fatFreeMassKg: null, subcutaneousFatPct: null, visceralFatIndex: null, bodyWaterPct: null, muscleMassKg: null, boneMassKg: null, proteinPct: null, bmrKcal: null, metabolicAge: null }),
      // #2863. Logged food plus the counted estimates — the ring's figure, from the shared rule.
      // Macros stay logged-only: an estimate carries calories, and nothing reads its macros here.
      calories: countedIntakeKcal({ loggedKcal: totals.calories, estimates: todayEstimates }),
      protein:  dailyProteinG(totals.protein, null),
      carb:     Math.round(totals.carb     * 10) / 10,
      fat:      Math.round(totals.fat      * 10) / 10,
    };
  }

  // Fold today's activity steps into the today row (surface them even when there's
  // no body_metrics row yet for the day). `deviceSteps` keeps the unfolded count for the Log value
  // sheet, which must not write the treadmill's steps back into body_metrics (#3095).
  if (todayActivitySteps > 0) {
    todayRow = todayRow
      ? withIndoorSteps(todayRow, todayActivityLogs)
      : { date: today, weightKg: null, bodyFat: null, calories: null, protein: null,
          carb: null, fat: null, steps: todayActivitySteps, deviceSteps: null, distanceKm: null,
          restingHeartRate: null, hrvMs: null, spo2Pct: null, waterMl: null,
          waistCm: null, chestCm: null, armCm: null, thighCm: null, hipCm: null, neckCm: null,
          skeletalMusclePct: null, fatFreeMassKg: null, subcutaneousFatPct: null, visceralFatIndex: null,
          bodyWaterPct: null, muscleMassKg: null, boneMassKg: null, proteinPct: null, bmrKcal: null, metabolicAge: null };
  }

  // Monday of this week is always within the `metrics` range (it's at most
  // 6 days before `today`, and `metrics` covers the last 7 days).
  const weekStart = weekStartForFetch;
  const weekRows = metrics.filter(m => m.date >= weekStart);

  // Use food_logs for weekly calorie total (accurate for in-app food logging).
  // For days without food_logs data, fall back to body_metrics (Health Connect).
  // #2863: each in-app day counts its plan-meal estimates as well, through the same shared sum.
  const loggedByDate = new Map(weekFoodSummary.map(r => [r.date, r.calories]));
  // An estimate-only day counts as in-app only where no import holds that day's calories (see the
  // note on today's row above); a day with logs is in-app regardless.
  const importedDates = new Set(weekRows.filter(r => (r.calories ?? 0) > 0).map(r => r.date));
  const inAppDates = new Set([
    ...loggedByDate.keys(),
    ...weekDates.filter(d => (estimatesByDate.get(d) ?? []).length > 0 && !importedDates.has(d)),
  ]);
  const foodLogCalories = [...inAppDates].reduce(
    (sum, d) => sum + countedIntakeKcal({ loggedKcal: loggedByDate.get(d) ?? 0, estimates: estimatesByDate.get(d) ?? [] }),
    0,
  );
  const metricsOnlyCalories = weekRows
    .filter(r => !inAppDates.has(r.date))
    .reduce((sum, r) => sum + (r.calories ?? 0), 0);

  const weekToDate: WeekToDate = {
    steps: weekRows.reduce((sum, r) => sum + (r.steps ?? 0), 0) + weekActivitySteps,
    waterMl: weekRows.reduce((sum, r) => sum + (r.waterMl ?? 0), 0),
    calories: foodLogCalories + metricsOnlyCalories,
  };

  // Deliberate no-store, not the sibling SWR header: this payload folds live today
  // food/activity totals that must never be served stale — do not "fix" to SWR.
  return NextResponse.json(
    {
      today: todayRow, recent, weekToDate, activeEnergyKcalToday,
      latestWeightKg, latestWeightDate, weightTrend,
      ...(includeOverview && overviewParam === '1' ? { measuredOverview: weightHistoryFailed ? null : weightHistory.map(m => toRow(m, bodyFatCalibration)) } : {}),
      ...(overviewParam === 'latest' ? { measuredLatest: weightHistoryFailed ? null : measuredLatest(weightHistory.map(m => toRow(m, bodyFatCalibration)) as unknown as MetricRow[], from) } : {}),
      // The owner asked to be shown the offset, not just its effect. `pairCount` is what says how
      // much to trust it: at one pair an offset and a ratio are the same number, so the UI must not
      // present it as a settled calibration.
      bodyFatCalibration: bodyFatCalibration
        ? { offsetPct: bodyFatCalibration.offsetPct, pairCount: bodyFatCalibration.pairs.length, source: bodyFatCalibration.source }
        : null,
      // Only when a read failed, so an answer with nothing missing is byte-for-byte what it was.
      ...(failed.size > 0 ? { degraded: [...failed].sort() } : {}),
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export async function POST(req: NextRequest) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!rateLimit(`${userId}:body-metadata`, 60, 60_000)) return tooManyRequests();

  const read = await readJsonLimited(req, MAX_BODY_BYTES);
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: "Request too large" }, { status: 413 })
      : NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = BodyMetadataPostSchema.safeParse(read.body);
  if (!parsed.success) {
    return invalidBodyResponse(parsed.error);
  }
  const body = parsed.data;

  const postTz = session?.user?.timezone ?? DEFAULT_TZ;
  const postToday = formatInTimeZone(new Date(), postTz, "yyyy-MM-dd");
  const date = body.localDate ? body.localDate.replace(/\//g, "-") : postToday;

  // Both POST clients send `todayInTz(tz)`, so a future day is a broken or tampered client rather
  // than clock drift — and one accepted row in the year 3026 captures every "most recent weight"
  // read permanently, which no later write can outrank (Q-494, measured again here on 2026-09-25).
  const dayReason = ingestDayRejection(date, postToday);
  if (dayReason) return NextResponse.json({ error: `Invalid localDate: ${dayReason}` }, { status: 400 });

  const repo = await getRepository();
  await repo.upsertBodyMetrics(userId, [{
    date,
    weightKg:   body.weightKg   ?? undefined,
    bodyFatPct: body.bodyFat    ?? undefined,
    calories:   body.calories   ?? undefined,
    proteinG:   body.protein    ?? undefined,
    carbsG:     body.carb       ?? undefined,
    fatG:       body.fat        ?? undefined,
    steps:      body.steps      ?? undefined,
    stepsDevice: body.stepsDevice,
    distanceKm: body.distanceKm ?? undefined,
    waistCm:    body.waistCm    ?? undefined,
    chestCm:    body.chestCm    ?? undefined,
    armCm:      body.armCm      ?? undefined,
    thighCm:    body.thighCm    ?? undefined,
    hipCm:      body.hipCm      ?? undefined,
    neckCm:     body.neckCm     ?? undefined,
  }], 'manual');

  return NextResponse.json({ success: true, date });
}

export const GET = withNoStore(getHandler)
