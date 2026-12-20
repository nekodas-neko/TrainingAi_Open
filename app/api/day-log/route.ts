import { NextRequest, NextResponse } from "next/server";
import { READ } from '@trainingai/shared/health/read-names';
import { auth } from "@/auth";
import { getRepository } from "@/lib/data";
import { fmtAest, DEFAULT_TZ, normalizeDateParam, dateStrMidnightInTz, shiftDateStr, todayInTz, wallClockMinuteReader } from "@trainingai/shared/date-utils";
import { beforeSourceSwitch } from '@trainingai/shared/health/source-rank'
import { isPreRekey } from '@/lib/oura/cloud-freshness'
import { isTemperatureBaselineCentred } from '@trainingai/shared/health/temperature-baseline-health'
import { toZonedTime } from "date-fns-tz";
import type { ActivityLog } from "@trainingai/shared/types";
import { nightSessions } from '@trainingai/shared/health/sleep-night'
import { reportServerError } from '@/lib/observability'
import { activityDayBodyMetricsWindow, loadActivityDay } from '@trainingai/shared/health/activity-day-load'
import { metricsInDateRange } from '@trainingai/shared/health/metrics-in-date-range'
import { correctBodyFatPct } from '@trainingai/shared/health/body-fat-calibration'
import { dayStepCount } from '@trainingai/shared/health/activity-steps'
import { lostReads } from '@/lib/degraded-reads';
import { readSwitchDay, SWITCH_DAY_READ } from '@trainingai/shared/health/switch-day-read';
import { sessionActiveMin } from '@trainingai/shared/workout/active-duration'
import { withNoStore } from '@/lib/api/no-store'

export interface DayExercise {
  name: string;
  sessionName: string;
  /** `exercise_library.exercise_type`, or null. Pass to `isBodyweightType` so a chin-up does not
   *  read "0 kg" (RV-219). */
  exerciseType: string | null;
  weightKg: number | null;
  setWeights: number[];
  sets: number | null;
  reps: number[];
  /** The stored exercise volume (kg): the figure the weekly review and the scores read, which prices
   *  a bodyweight set by body mass. A client must show this, not recompute it from `setWeights`
   *  (#4255). Null when the log carries none. */
  volume: number | null;
  timeToCompleteSet: number | null;
  loggedAt: string | null;
  exerciseLogId: string;
  workoutSessionId: string;
}

export interface DayBodyMeta {
  weightKg: number | null;
  /** The RAW stored reading — see `BodyMetaRow.bodyFat` for why it must stay raw (BF-2). */
  bodyFat: number | null;
  /** What to DISPLAY: the DEXA-corrected reading, or the raw one where no calibration applies. */
  bodyFatCorrected?: number | null;
  /** Whether a calibration applied. Not derivable from the two values — an offset can round to 0. */
  bodyFatIsCorrected?: boolean;
  calories: number | null;
  protein: number | null;
  carb: number | null;
  fat: number | null;
  steps: number | null;
  distanceKm: number | null;
  // Scale composition (migration 155). `listBodyMetrics` has always returned these; the route
  // simply never mapped them, so the day sheet showed three of eleven available numbers.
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
  restingHeartRate: number | null;
  hrvMs: number | null;
  spo2Pct: number | null;
}

export interface DaySleep {
  durationHours: number | null;
  deepSleepHours: number | null;
  remSleepHours: number | null;
  lightSleepHours: number | null;
  awakeHours: number | null;
  efficiency: number | null;
  onsetLatencySec: number | null;
  averageHrvMs: number | null;
  avgHeartRate: number | null;
  lowestHeartRate: number | null;
  sleepScore: number | null;
  sleepStart: string | null;
  sleepEnd: string | null;
  /** 5-min stage codes, for the hypnogram. */
  sleepPhase5Min: string | null;
}

export interface DayScores {
  readiness: number | null;
  sleep: number | null;
  activity: number | null;
}

/** One bucket of the day's HR trace. Deliberately coarse — see DAY_HR_BUCKET_MIN. */
export interface DayHrPoint {
  /** Local wall-clock minute of the day (0–1439) at the START of the bucket. On a 25-hour day the
   *  repeated hour's readings share one bucket (their mean); a 23-hour day has none for its missing hour. */
  minute: number;
  bpm: number;
}

export interface WorkoutDuration {
  start: string;
  end: string;
  minutes: number;
}

/**
 * LB-25 — body temperature for the day.
 *
 * `meanC` is a measurement and is always given when the ring recorded one. **`devC` is not**: it is
 * a deviation from a baseline the app has demonstrably not centred, so it is gated on the same
 * condition the readiness ladder uses (see below) and reads `null` while that gate is shut.
 */
export interface DayBodyTemp {
  /** Mean skin temperature for the night, °C. */
  meanC: number | null;
  /** Deviation from the rolling baseline, °C. Null while the baseline is uncentred — see TN-6a. */
  devC: number | null;
  /** Where the figure came from: the ring's own rollup, or Oura's API from the switch day. */
  source: 'ble' | 'oura_cloud';
}

export interface DayLogResult {
  date: string;
  exercises: DayExercise[];
  bodyMeta: DayBodyMeta | null;
  /** Keyed by `workout_sessions.id` — the identity that cannot collide (Q-362a). */
  workoutDurationsById: Record<string, WorkoutDuration | null>;
  activityLogs: ActivityLog[];
  sleep: DaySleep | null;
  scores: DayScores | null;
  bodyTemp: DayBodyTemp | null;
  /** Whole-day HR, bucketed. Empty when the day has no HR samples. */
  hr: DayHrPoint[];
  /** The reads this answer lost and fell back on, sorted; present only when one failed (#4547). */
  degraded?: string[];
}

/**
 * Bucket width for the day's HR trace, in minutes.
 *
 * The raw series is per-minute (~1,440 points/day). At the width this renders — a ~380dp strip —
 * that is roughly four samples per pixel, so the extra resolution is invisible and the payload is
 * ~30x larger than it needs to be on a screen the user swipes between days. 15 minutes gives 96
 * points, which still shows the shape of a workout and the overnight trough.
 */
// Not exported: a Next.js route module may only export its handlers and a fixed set of config
// fields, and a stray value export fails the build (`"X" is not a valid Route export field`).
// Nothing outside this file needs the number — the client renders whatever buckets it is given.
const DAY_HR_BUCKET_MIN = 15;

const fmtMs = fmtAest;

async function getHandler(req: NextRequest) {
  // Auth first, then the parameter (Q-454). Answering "Missing date" to an anonymous caller tells
  // them the route's contract before it tells them they may not use it. No data leaked today —
  // the pre-auth code only read a search param — but the rule is that security checks fail first,
  // and it is cheap now and expensive the day a param handler above this line touches the DB.
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const rawDate = searchParams.get("date");
  if (!rawDate) return NextResponse.json({ error: "Missing date" }, { status: 400 });
  // Accept "YYYY-MM-DD" or "YYYY/MM/DD" and reject malformed dates with a 400 —
  // an unvalidated param reached getDayLog's date.split('/') and threw
  // "Invalid time value" (a 500) on any non-slash or impossible date.
  const date = normalizeDateParam(rawDate);
  if (!date) return NextResponse.json({ error: "Invalid date" }, { status: 400 });

  const repo = await getRepository();
  const userTz = session.user?.timezone ?? DEFAULT_TZ;
  const workoutSessions = await repo.getDayLog(userId, date, userTz);

  const exercises: DayExercise[] = workoutSessions.flatMap(ws =>
    ws.exercises.map(el => ({
      name: el.exerciseName,
      sessionName: ws.sessionName,
      exerciseType: el.exerciseType ?? null,
      weightKg: el.sets[0]?.weightKg ?? null,
      setWeights: el.sets.map(s => s.weightKg),
      sets: el.sets.length || null,
      reps: el.sets.map(s => s.reps),
      volume: el.volume ?? null,
      timeToCompleteSet: el.timeToComplete ?? null,
      loggedAt: el.loggedAt.toISOString(),
      exerciseLogId: el.id,
      workoutSessionId: ws.id,
    }))
  );

  // Per-session workout durations, keyed by session id — a name is not an identity, and two `Push`
  // sessions on one day left a single key holding only the later window (Q-362a). The name-keyed
  // record that used to sit beside this one is gone: Q-362b moved all three consumers to it, and
  // LA-15 removed the legacy half once they had (verified by reading them, not by the entry's
  // absence).
  const workoutDurationsById: Record<string, WorkoutDuration | null> = {};
  for (const ws of workoutSessions) {
    const timedExercises = ws.exercises
      .filter(e => e.loggedAt)
      .map(e => ({ t: e.loggedAt.getTime(), dur: (e.timeToComplete ?? 0) * 1000 }));
    if (timedExercises.length === 0) {
      workoutDurationsById[ws.id] = null;
      continue;
    }
    // Check if startedAt is more than 1 minute into the local day (not UTC midnight).
    // Old workouts stored aestMidnight (14:00 UTC) must not be treated as a real start.
    const tz = session.user.timezone ?? DEFAULT_TZ;
    const startedAtLocal = toZonedTime(ws.startedAt, tz);
    const minutesFromMidnight = startedAtLocal.getHours() * 60 + startedAtLocal.getMinutes();
    const isRealStart = minutesFromMidnight > 1;
    const startMs = isRealStart
      ? ws.startedAt.getTime()
      : Math.min(...timedExercises.map(x => x.t));
    // BF-155 (a). `completed_at` is the measured end of the session; the max below RECONSTRUCTS
    // one from per-exercise stamps, and a reconstruction is only as good as its inputs. When the
    // last set's end time was dropped (see `workout-screen.tsx`, fixed in the same PR) every
    // exercise fell back to `workoutStartedAt`, so this max returned start-plus-the-single-longest
    // exercise: a 38.3-minute session printed as 3 minutes while `completed_at` sat correct and
    // unread on the same row.
    //
    // Kept as a fallback rather than replaced, because a session still in progress has no
    // `completed_at` and the reconstruction is all there is. Guarded on being at or after the
    // start: a `completed_at` before `startMs` would render a negative duration, and the
    // reconstruction is the better answer there too.
    const reconstructedEndMs = Math.max(...timedExercises.map(x => x.t + x.dur));
    const completedMs = ws.completedAt?.getTime();
    const endMs = completedMs != null && completedMs >= startMs ? completedMs : reconstructedEndMs;
    workoutDurationsById[ws.id] = {
      // Display strings ("7:51 am") in the user's zone; without it every user got Brisbane's clock.
      start: fmtMs(startMs, tz),
      end:   fmtMs(endMs, tz),
      // Active time: the span less any pause (#3266), the same figure every other screen shows.
      minutes: Math.round(sessionActiveMin(new Date(startMs), new Date(endMs), ws.pausedSec)),
    };
  }

  const pgDate = date.replace(/\//g, "-");
  // #3793 ⑧: today's live Activity score (below) reads the day's activity logs and 28 days of body
  // metrics. This route reads the same logs and the one day of metrics, so for today each is read
  // once and shared. The `.catch` marks them handled: each is still awaited, and fails, where it was.
  const isToday = pgDate === todayInTz(session.user.timezone ?? DEFAULT_TZ);
  // From the day before as well (#3775): the live score lets an activity that started before
  // midnight cover today's first minutes, as the finalised score does. The day's own list below
  // keeps only today's.
  const sharedActivityLogs = isToday ? repo.listActivityLogs(userId, shiftDateStr(pgDate, -1), pgDate) : null;
  const sharedBodyMetrics = isToday ? repo.listBodyMetrics(userId, ...activityDayBodyMetricsWindow(pgDate)) : null;
  sharedActivityLogs?.catch(() => {});
  sharedBodyMetrics?.catch(() => {});

  // #4338: the body-temperature reads (28 days of the ring's summary, the day Oura Cloud took over,
  // and the day's Oura Cloud row) depend on nothing above, so they start with the first batch and the
  // `beforeSourceSwitch` check below decides which answer is used. They used to start one after
  // another once everything else had resolved. The `.catch` marks each handled: each is still awaited
  // where it was and fails there (the switch day still reads as no switch). The Oura Cloud row is
  // started whichever side of the switch the day is on, and is simply not used before it.
  const dateIso = date.replace(/\//g, '-');
  const tempWindowRead = repo.getOuraDailySummary(userId, shiftDateStr(dateIso, -27), dateIso);
  const switchDayRead = readSwitchDay(repo, userId);
  const cloudDayRead = repo.getOuraDaily(userId, dateIso, dateIso);
  tempWindowRead.catch(() => {});
  cloudDayRead.catch(() => {});

  // #4547: the settled reads below answer absence on a failure ("no night", no scores); the loss is named.
  const reads = lostReads({ userId, route: 'day-log', tz: session.user.timezone ?? DEFAULT_TZ });
  // Body metadata from Postgres
  let bodyMeta: DayBodyMeta | null = null;
  try {
    const [metricRows, bodyFatCalibration] = await Promise.all([
      sharedBodyMetrics
        ? sharedBodyMetrics.then(rows => metricsInDateRange(rows, pgDate, pgDate))
        : repo.listBodyMetrics(userId, pgDate, pgDate),
      reads.settle(READ.bodyFat, repo.getBodyFatCalibration(userId), null),
    ]);
    if (metricRows.length > 0) {
      const m = metricRows[0];
      const correctedBodyFat = correctBodyFatPct(m.bodyFatPct ?? null, m.bodyFatSource ?? null, bodyFatCalibration);
      bodyMeta = {
        weightKg:   m.weightKg   ?? null,
        bodyFat:    m.bodyFatPct ?? null,
        bodyFatCorrected:   correctedBodyFat?.pct ?? null,
        bodyFatIsCorrected: correctedBodyFat?.corrected ?? false,
        calories:   m.calories   ?? null,
        protein:    m.proteinG   ?? null,
        carb:       m.carbsG     ?? null,
        fat:        m.fatG       ?? null,
        steps:      m.steps      ?? null,
        distanceKm: m.distanceKm ?? null,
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
        restingHeartRate:   m.restingHeartRate   ?? null,
        hrvMs:              m.hrvMs              ?? null,
        spo2Pct:            m.spo2Pct            ?? null,
      };
    }
  } catch (e) { reads.lost(READ.bodyMetrics, e); /* no body metrics for this date */ }

  const tz = session.user.timezone ?? DEFAULT_TZ;

  // Sleep, scores and the HR trace are each independently optional — one missing source must
  // never blank the rest of the day, so they settle rather than reject.
  const dayMid = dateStrMidnightInTz(pgDate, tz);
  const nextMid = dateStrMidnightInTz(shiftDateStr(pgDate, 1), tz);

  // #2435: today's Activity score is no longer stored (a day is stored once it has ended), so for
  // today it is scored live, by the same function the Activity screen uses. Without this the Move
  // cell would be blank all day. It runs inside this batch (#3388), sharing the day's HR read with
  // the trace below instead of fetching it a second time.
  const hrRead = repo.getHrForWindow(userId, dayMid, nextMid);
  const liveRead = isToday && sharedActivityLogs && sharedBodyMetrics
    ? loadActivityDay(repo, userId, tz, pgDate, { hrRows: hrRead, activityLogs: sharedActivityLogs, bodyMetrics: sharedBodyMetrics, onDegraded: name => reads.lost(name) }).then(d => d.result?.score ?? null).catch(e => {
        // A failed live score falls back to the stored value, but must leave an error_events row.
        reportServerError(e, { userId, url: '/api/day-log' })
        reads.lost(READ.activityScore)
        return null
      })
    : Promise.resolve(null);
  const [[sleepRes, scoresRes, hrRes], liveActivity] = await Promise.all([
    Promise.allSettled([
      repo.listSleepSessions(userId, pgDate, pgDate),
      repo.getDerivedScoresForDay(userId, pgDate),
      hrRead,
    ]),
    liveRead,
  ]);

  if (sleepRes.status === 'rejected') reads.lost(READ.sleep, sleepRes.reason);
  if (scoresRes.status === 'rejected') reads.lost(READ.scores, scoresRes.reason);
  if (hrRes.status === 'rejected') reads.lost(READ.heartRateTrace, hrRes.reason);

  // Q-274: this was `sleepRes.value[0]`. `listSleepSessions` orders by DATE only, so within a date
  // the row order is whatever Postgres returns — and 15 dates in production carry two rows, a
  // daytime fragment plus the real night. The day log was picking between them by coin flip.
  // `nightSessions` is the one place that answers "which rows are the night": it drops
  // zero-duration rows, classifies naps out by circadian midpoint, and reassembles a fragmented
  // night. Longest wins among what survives, matching `nightForDate` — but chosen from the rows
  // this query already restricted to `pgDate`, rather than re-deriving the wake day, because
  // production carries rows whose stored date disagrees with their local wake day.
  const nights = sleepRes.status === "fulfilled" ? nightSessions(sleepRes.value, tz) : [];
  const sleepRow = nights.length
    ? nights.reduce((best, n) => ((n.durationHours ?? 0) > (best.durationHours ?? 0) ? n : best))
    : undefined;
  const derived = scoresRes.status === "fulfilled" ? scoresRes.value : null;
  const sleep: DaySleep | null = sleepRow
    ? {
        durationHours:   sleepRow.durationHours   ?? null,
        deepSleepHours:  sleepRow.deepSleepHours  ?? null,
        remSleepHours:   sleepRow.remSleepHours   ?? null,
        lightSleepHours: sleepRow.lightSleepHours ?? null,
        awakeHours:      sleepRow.awakHours       ?? null,
        efficiency:      sleepRow.efficiency      ?? null,
        onsetLatencySec: sleepRow.onsetLatencySec ?? null,
        averageHrvMs:    sleepRow.averageHrvMs    ?? null,
        avgHeartRate:    sleepRow.avgHeartRate    ?? null,
        lowestHeartRate: sleepRow.lowestHeartRate ?? null,
        // Our score for the day (`oura_daily_derived`), never `sleep_sessions.sleep_score`, which
        // can only ever hold Oura's (#3011).
        sleepScore:      derived?.sleepScore      ?? null,
        sleepStart:      sleepRow.sleepStart ? sleepRow.sleepStart.toISOString() : null,
        sleepEnd:        sleepRow.sleepEnd   ? sleepRow.sleepEnd.toISOString()   : null,
        sleepPhase5Min:  sleepRow.sleepPhase5Min  ?? null,
      }
    : null;

  const scores: DayScores | null = derived || liveActivity != null
    ? {
        readiness: derived?.readinessScore ?? null,
        sleep: derived?.sleepScore ?? null,
        activity: liveActivity ?? derived?.activityScore ?? null,
      }
    : null;

  // Bucket the per-minute series by mean bpm. Bucketing by mean, not by sample-at-boundary, so a
  // single spike can't become the whole bucket and a gap can't read as a drop to zero.
  const hr: DayHrPoint[] = [];
  if (hrRes.status === "fulfilled" && hrRes.value.length > 0) {
    const sums = new Map<number, { total: number; n: number }>();
    const wallMinute = wallClockMinuteReader(dayMid.getTime(), tz);
    for (const row of hrRes.value) {
      // The clock-face minute, not minutes elapsed: on a 23- or 25-hour day the two part ways by an
      // hour after the change, and the trace (and its x-axis) read the clock (#3428).
      const mins = wallMinute(row.timestamp.getTime());
      if (mins < 0 || mins >= 1440) continue;
      const bucket = Math.floor(mins / DAY_HR_BUCKET_MIN) * DAY_HR_BUCKET_MIN;
      const cur = sums.get(bucket) ?? { total: 0, n: 0 };
      cur.total += row.bpm; cur.n += 1;
      sums.set(bucket, cur);
    }
    for (const [minute, { total, n }] of [...sums.entries()].sort((a, b) => a[0] - b[0])) {
      hr.push({ minute, bpm: Math.round(total / n) });
    }
  }

  const activityLogs = sharedActivityLogs
    ? (await sharedActivityLogs).filter(a => a.date === pgDate)
    : await repo.listActivityLogs(userId, pgDate, pgDate);
  // #3095: the day's steps are the device's plus indoor (treadmill) steps — whether the ring already
  // counts some of those is unknown, pending #3112 —
  // the one builder Home and the cardio week use, so the day screen reads the same figure.
  if (bodyMeta) bodyMeta.steps = dayStepCount(bodyMeta.steps, activityLogs);

  // LB-25 — body temperature, from `oura_daily_summary` (the live BLE-derived values), never from
  // `oura_daily.temperature_deviation`: that Cloud column froze at the 2026-07-07 re-key and would
  // print a months-old figure as today's.
  //
  // **`devC` is gated, and the gate is not this route's invention.** The stored deviations are
  // positive on every night measured (39 of 39, min +0.14 °C) because the baseline sits ~0.36 °C
  // low, which is why TN-6a suspends the readiness temperature ladder over the same values. A
  // screen showing "+0.5 °C vs baseline" from a number the scoring engine refuses to score would
  // be the app contradicting itself, so this reuses `isTemperatureBaselineCentred` rather than
  // inventing a second notion of when the figure can be trusted. It self-clears: when TN-6 centres
  // the baseline, this field starts carrying `devC` with no further change here.
  //
  // `meanC` is NOT gated — an absolute skin temperature is a measurement, not a derivation from
  // the bad baseline, so nothing about the centring problem makes it wrong.
  //
  // One query, anchored on the REQUESTED day rather than today: the window that decides whether
  // the deviation was trustworthy is the one around the day being shown, and the day's own row is
  // inside it, so the window read serves both purposes.
  // **`date` here is the SLASH form.** `normalizeDateParam` returns `YYYY/MM/DD`, while
  // `oura_daily_summary` rows are dash-keyed and `shiftDateStr` splits on `-`. Feeding the slash
  // form to either is how zone-minutes and training-stress went feature-dead (J-8/J-9), and `tsc`
  // cannot catch it — both forms are `string`, so the `find` just never matches and the field is
  // silently always null. The helper's own comment in `date-utils.ts` says to use the ISO form for
  // exactly these two consumers.
  // (`dateIso` and the three reads are started above, with the first batch.) A failed switch-day
  // lookup reads as no switch, so the ring's value stands, as before the switch existed.
  const [tempWindow, switchDayResult] = await Promise.all([tempWindowRead, switchDayRead]);
  // #4548: a lookup that failed still reads as no switch, and is named in the answer.
  if (!switchDayResult.ok) reads.lost(SWITCH_DAY_READ);
  const switchDay = switchDayResult.day;
  const daySummary = tempWindow.find(r => r.date === dateIso) ?? null;
  const tempTrusted = isTemperatureBaselineCentred(tempWindow.map(r => r.tempDevC));
  let bodyTemp: DayBodyTemp | null =
    daySummary == null || (daySummary.tempMeanC == null && daySummary.tempDevC == null)
      ? null
      : { meanC: daySummary.tempMeanC ?? null, devC: tempTrusted ? daySummary.tempDevC ?? null : null, source: 'ble' };
  // From the switch day the ring's row is a partial leftover, so the night's deviation is Oura's own
  // (the value readiness v8 scores for temperature, `resolveReadinessNightInputs`). It is already
  // relative to Oura's baseline, so the ring-baseline gate above does not apply; Oura sends no mean.
  if (!beforeSourceSwitch(dateIso, switchDay)) {
    const cloud = (await cloudDayRead).find(r => r.date === dateIso);
    const dev = cloud != null && !isPreRekey(cloud.date) ? cloud.temperatureDeviation ?? null : null;
    bodyTemp = dev != null ? { meanC: null, devC: dev, source: 'oura_cloud' } : null;
  }

  const result: DayLogResult = { date, exercises, bodyMeta, workoutDurationsById, activityLogs, sleep, scores, hr, bodyTemp, ...reads.mark() };
  return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
}

export const GET = withNoStore(getHandler)
