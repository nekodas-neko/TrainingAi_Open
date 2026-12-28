"use client";

import React, { useEffect, useLayoutEffect, useState, useCallback, useMemo } from "react";
import { SwipeCarousel } from "@/components/ui/swipe-carousel";
import { SectionHeader } from "@/components/health/section-header";
import { getHealthSections } from "@/app/health/health-sections";
import { useGoalSeeds } from "@/app/health/use-goal-seeds";
import { useSearchParams } from "next/navigation";
import { useTransitionRouter } from "@/lib/view-transition";
import { useTabVisibility } from "@/components/shell/tab-visibility";
import { SegmentedTabs } from "@/components/ui/segmented-tabs";
import { ScreenHeader } from "@/components/shell/screen-header";
import { todayInTz, shiftDateStr } from "@trainingai/shared/date-utils";
import { pickSleepCardNight, currentSleepScore } from "@trainingai/shared/health/sleep-card-night";
import { weightTrendWindowStart } from "@trainingai/shared/health/long-term-goal-progress";
import { getLocalStore } from "@/lib/local-store";
import { withIndoorSteps } from "@trainingai/shared/health/activity-steps";
import { logSeedValue } from "@/components/health/log-seed-value";
import { knownDeviceSteps } from "@trainingai/shared/health/day-steps";
import { localSleepRowsAsNights } from "@/lib/sleep/merge-sessions";
import { sleepReplyWithPending } from "@/lib/sleep/manual-night-view";
import { pushMutations, pullDelta } from "@/lib/local-store/sync-engine";
import { PullToSync } from "@/components/pull-to-sync";
import type { BodyMetaRow, WeekToDate, WeightTrendPoint } from "@/app/api/body-metadata/route";
import { latestDisplayedBodyFat, type BodyFatCalibrationMeta } from "@/components/health/body-fat-display";
import { cachedFetch, readCacheSync, setCached, cachedFetchToday, readTodayCacheSync, isBodyMetadataFresh } from "@/lib/sqlite/cache";
import { useDayRolloverRefresh } from '@/components/shell/local-day-provider';
import { useUserTimezone } from '@/components/shell/user-timezone-provider';
import { runWithConcurrency } from "@/lib/async/run-with-concurrency";
import { invalidateReadinessInputs, invalidateOuraSync, invalidateBiometrics, invalidateHealthTrends, invalidateBodyMetricWrite, invalidatePulledDomains } from "@/lib/cache-groups";
import { TTL_MEDIUM, TTL_LONG, READINESS_SCORE_TTL, MUSCLE_RECOVERY_TTL, HEALTH_TRENDS_SUMMARY_TTL, TRAINING_LOAD_TTL } from '@trainingai/shared/cache-ttl';
import type { HealthTrendsResponse } from "@/app/api/health/trends/route";
import type { SleepDetailReading } from "@/components/health-metric-sheet";
import { MetricSheets } from "@/components/health/metric-sheets";
import { WaterLogSheet } from '@/components/profile/water-log-sheet'
import { MetricLogSheet, type LogField, type LogState } from '@/components/health/metric-log-sheet'
import type { Injury } from "@trainingai/shared/types/injury";
import type { WeeklyStatsResponse } from "@/app/api/weekly-stats/route";
import type { MuscleSetsEntry } from "@/app/api/weekly-muscle-sets/route";
import type { StrengthTrendEntry } from "@/app/api/strength-trend/route";
import type { ProgressSummaryResponse } from "@/app/api/progress-summary/route";
import type { ProgramSession } from "@trainingai/shared/types/program";
import type { UserGoals } from "@/lib/data/repository";
import type { ActivityLevel } from '@trainingai/shared/types/user'
import type { ReadinessScoreResponse } from '@/app/api/readiness-score/route'
import { useBmiClassification, useWeightTrend, useEnergyBalanceToday } from "@/app/health/hooks/use-health-calcs";
import { useInvalidationRefetch } from "@/lib/hooks/use-invalidation-refetch";
import { DEFAULT_WATER_GOAL_ML } from '@trainingai/shared/nutrition/goal-recommendation';
import { recentBodyRows } from '@trainingai/shared/health/body-recent-window';

type Tab = "body" | "training" | "progress";

// Labelled groups for the Body tab — replaces the old flat 14-card scroll, which scattered
// heart data across 4 positions and left sleep far from its correlation card.
type BodyGroup = { header: string; cards: string[] };
const BODY_GROUPS: BodyGroup[] = [
  { header: "Body",              cards: ["bodyWeight", "weightTrend", "bodyFat", "leanMass", "bodyComposition", "caloriesBurned"] },
  { header: "Sleep",             cards: ["sleep"] },
  { header: "Heart & recovery",  cards: ["rhr", "measureHr", "hrDay", "hrvBaseline", "trainingLoad", "timeInZone", "sleepVsPerformance", "hrRecoveryProfile"] },
  { header: "Activity & intake", cards: ["energyBudget", "steps", "waterIntake", "nutritionActivityTrends"] },
  { header: "Ring",              cards: ["ouraSection"] },
  // "injury" (the Muscle Status body-map card) is intentionally NOT here — it's pinned first
  // at the top of the Body panel as the tab's main attraction (see the pinned hero below).
];
const TRAINING_ORDER = ["calendar","weekInReview","weeklyStats","aiPeriodization","muscleSets","movementBalance","activityHistory","workoutDensity"];
const PROGRESS_ORDER = ["strengthTrend","trends","strengthProgress","goalsProgress"];

interface SleepRow {
  date: string;
  durationHours: number | null;
  deepSleepHours: number | null;
  remSleepHours: number | null;
  lightSleepHours: number | null;
  awakHours: number | null;
  efficiency: number | null;
  onsetLatencySec: number | null;
  averageHrvMs: number | null;
  avgHeartRate: number | null;
  lowestHeartRate: number | null;
  restlessPeriods: number | null;
  respiratoryRate: number | null;
  sleepPhase5Min: string | null;
  sleepStart: string | null;
  sleepEnd: string | null;
  phaseWindowStart?: string | null;
  phaseWindowEnd?: string | null;
  sleepTimeRecommendation?: string | null;
  /** See the note on `SleepRow` in `health-sections.tsx` — absent means "cannot tell", not "still
   *  filling", which is what the local-store fallback path returns. */
  provisional?: boolean;
}


interface HealthContentProps {
  userId?: string
  sex?: string | null
  heightCm?: number | null
  dateOfBirth?: string | null
  activityLevel?: ActivityLevel | null
}

export default function HealthContent({ userId, sex: sexProp, heightCm: heightCmProp }: HealthContentProps) {
  const tz = useUserTimezone();
  const searchParams = useSearchParams();
  const router = useTransitionRouter();
  const { epoch: tabEpoch } = useTabVisibility();
  const [tab, setTab] = useState<Tab>(() => {
    const p = searchParams.get('tab');
    return (p === 'body' || p === 'training' || p === 'progress') ? p as Tab : 'training';
  });
  useEffect(() => {
    const p = searchParams.get('tab');
    if (p === 'body' || p === 'training' || p === 'progress') setTab(p as Tab);
  }, [searchParams]);
  const [metaToday, setMetaToday] = useState<BodyMetaRow | null>(null);
  const [metaRecent, setMetaRecent] = useState<BodyMetaRow[]>([]);
  // The Weight Trend slope's 30 days (#2480). Null until a source supplies them; the slope then
  // falls back to `metaRecent` rather than reading "Need more data" over a week of weigh-ins.
  const [weightTrend, setWeightTrend] = useState<WeightTrendPoint[] | null>(null);
  const [metaLoading, setMetaLoading] = useState(true);
  // LA-45: the DEXA offset itself, so the body-fat card can show WHY its number differs from the
  // scale's. `pairCount` is what says how much to trust it — at one pair an offset and a ratio are
  // the same number, so the card must not present it as a settled calibration.
  const [bodyFatCalibration, setBodyFatCalibration] = useState<BodyFatCalibrationMeta | null>(null);
  const [sleepRows, setSleepRows] = useState<SleepRow[]>([]);
  const [readiness, setReadiness] = useState<ReadinessScoreResponse | null>(null);
  const [logState, setLogState] = useState<LogState | null>(null);
  const [waterLogOpen, setWaterLogOpen] = useState(false);
  const [openInfo, setOpenInfo] = useState<string | null>(null);
  const toggleInfo = (key: string) => setOpenInfo(v => v === key ? null : key);
  const [latestWeightMeta, setLatestWeightMeta] = useState<{ kg: number | null; date: string | null }>({ kg: null, date: null });
  const [activeEnergyKcalToday, setActiveEnergyKcalToday] = useState<number | null>(null);
  const [metricSheet, setMetricSheet] = useState<
    null | "weight" | "bodyFat" | "steps" | "sleep" | "restingHR" | "hrv" | "spo2"
  >(null);
  // Q-93-followup: a "Woke up"/"Fell asleep" timeline card deep-links here with the night's
  // date, pre-opening the sleep sheet straight to that night's detail view instead of the list.
  const [initialSleepDate, setInitialSleepDate] = useState<string | null>(null);
  useEffect(() => {
    const d = searchParams.get('openSleepDate');
    if (d) { setInitialSleepDate(d); setMetricSheet('sleep'); }
  }, [searchParams]);
  const [trainingLoad, setTrainingLoad] = useState<import('@/app/api/training-load/route').TrainingLoadResponse | null>(null);
  const [sleepCorr, setSleepCorr] = useState<import('@/app/api/sleep-performance-correlation/route').SleepCorrelationResponse | null>(null);

  const [weeklyStats, setWeeklyStats] = useState<WeeklyStatsResponse | null>(null);
  // `cachedFetchToday` swallows `!res.ok`, so without this the hub's `data === null` reads as
  // "still loading" and its skeleton runs forever on a failure (RV-215 ①).
  const [weeklyStatsError, setWeeklyStatsError] = useState(false);
  // LB-176. Without these, a FAILED read is indistinguishable from an empty account: `cachedFetch`
  // and `useCachedValue` both swallow `!res.ok` unless the caller passes `onError` (RV-150/Q-499), so
  // the value stays null, `metaLoading` clears, and every cell below prints "No data" — a claim about
  // his account made from a failed request.
  const [metaFailed, setMetaFailed] = useState(false);
  const [energyBalanceFailed, setEnergyBalanceFailed] = useState(false);
  const [trainingLoadFailed, setTrainingLoadFailed] = useState(false);
  const [sleepCorrFailed, setSleepCorrFailed] = useState(false);
  const [goalsInputFailed, setGoalsInputFailed] = useState(false);
  // Fetched once here and passed down to OuraSection/WorkoutDensityCard/NutritionActivityTrendsCard
  // (PERF-4) — those three previously each independently fetched the same key, and their
  // staggered dynamic-import mount times defeated cachedFetch's in-flight dedup.
  const [healthTrends, setHealthTrends] = useState<HealthTrendsResponse['trends'] | undefined>(undefined);
  const [muscleSets, setMuscleSets] = useState<MuscleSetsEntry[] | null>(null);
  const [strengthTrend, setStrengthTrend] = useState<StrengthTrendEntry[] | null>(null);
  const [activeSessions, setActiveSessions] = useState<ProgramSession[]>([]);
  // Q-305: the goal SCALES the volume landmark table, so a card measuring a week against MEV/MRV
  // without it reads the wrong row — which is how Q-305's own first pass inverted its finding.
  const [trainingGoal, setTrainingGoal] = useState<string | undefined>(undefined);

  // ONLY the first-paint seed (Q-241): `userGoals` below supersedes them the moment it loads. See
  // the hook for why it re-reads on tabEpoch rather than on mount alone (Q-260).
  const { waterGoalSeed, targetWeightSeed, targetBfSeed } = useGoalSeeds(tabEpoch);
  const [weekToDate, setWeekToDate] = useState<WeekToDate | null>(null);
  const [progressSummary, setProgressSummary] = useState<ProgressSummaryResponse | null>(null);
  const [userGoals, setUserGoals] = useState<UserGoals | null>(null);

  // Once the server payload exists it is the whole truth, including its nulls — falling back to the
  // seed per-field would let a goal the user cleared keep rendering from the device copy forever.
  const waterGoalMl = userGoals ? (userGoals.waterGoalMl ?? DEFAULT_WATER_GOAL_ML) : (waterGoalSeed ?? DEFAULT_WATER_GOAL_ML);
  const targetWeightKg = userGoals ? userGoals.targetWeightKg : targetWeightSeed;
  const targetBfPct = userGoals ? userGoals.targetBfPct : targetBfSeed;
  const [injuries, setInjuries] = useState<Injury[] | null>(null);
  const [recoveryMuscles, setRecoveryMuscles] = useState<import('@/app/api/muscle-recovery/route').MuscleRecoveryEntry[]>([]);

  // Carousel state
  const TABS: Tab[] = ['body', 'training', 'progress'];
  const tabIndex = TABS.indexOf(tab);

  // Paint the non-today-specific parts of a body-metadata payload (trend arrays, week-to-date)
  // immediately, even from a stale (not-today) cache entry — only `metaToday`/`activeEnergyKcalToday`
  // (today's tiles, which already render "—" for null) wait for a freshness-confirmed payload.
  const setMetaFromPayload = useCallback((data: { today: BodyMetaRow | null; recent: BodyMetaRow[]; weekToDate?: WeekToDate | null; activeEnergyKcalToday?: number | null; latestWeightKg?: number | null; latestWeightDate?: string | null; bodyFatCalibration?: BodyFatCalibrationMeta | null; weightTrend?: WeightTrendPoint[] | null } | null | undefined) => {
    if (!data) return;
    setMetaRecent(data.recent ?? []);
    // Absent on a payload cached before #2480, null when the server's read failed: either way keep
    // what the local seed supplied instead of blanking it.
    if (Array.isArray(data.weightTrend)) setWeightTrend(data.weightTrend);
    if (data.bodyFatCalibration !== undefined) setBodyFatCalibration(data.bodyFatCalibration ?? null);
    setWeekToDate(data.weekToDate ?? null);
    setMetaLoading(false);
    if (data.latestWeightKg !== undefined) setLatestWeightMeta({ kg: data.latestWeightKg ?? null, date: data.latestWeightDate ?? null });
    if (isBodyMetadataFresh(data, tz)) {
      setMetaToday(data.today ?? null);
      if (data.activeEnergyKcalToday !== undefined) setActiveEnergyKcalToday(data.activeEnergyKcalToday ?? null);
    }
  }, [tz]);

  // Seed from sessionStorage mirror synchronously before first paint
  useLayoutEffect(() => {
    const meta = readCacheSync<{ today: BodyMetaRow | null; recent: BodyMetaRow[]; weekToDate?: WeekToDate | null; bodyFatCalibration?: BodyFatCalibrationMeta | null }>('body-metadata');
    if (meta) setMetaFromPayload(meta);
    const sleep = readCacheSync<SleepRow[]>('sleep-sessions');
    if (sleep) setSleepRows(Array.isArray(sleep) ? sleep : []);
    const cached = readTodayCacheSync<ReadinessScoreResponse>('readiness-score');
    if (cached) setReadiness(cached);
    const progress = readTodayCacheSync<ProgressSummaryResponse>('progress-summary');
    if (progress) setProgressSummary(progress);
    const goals = readCacheSync<UserGoals>('user-goals');
    if (goals) setUserGoals(goals);
    // Seed active sessions synchronously so Training Load bars render with correct
    // palette colors on first paint instead of falling back to the hash function.
    const workoutMeta = readCacheSync<{ program?: { sessions?: ProgramSession[]; trainingGoal?: string } }>('workout-data:meta');
    if (workoutMeta?.program?.sessions?.length) setActiveSessions(workoutMeta.program.sessions);
    if (workoutMeta?.program?.trainingGoal) setTrainingGoal(workoutMeta.program.trainingGoal);
    // Seed training load so the card renders immediately without a skeleton.
    const trainingLoadCached = readTodayCacheSync<import('@/app/api/training-load/route').TrainingLoadResponse>('training-load');
    if (trainingLoadCached && trainingLoadCached.interpretation !== 'insufficient_data') setTrainingLoad(trainingLoadCached);
    // Seed the Training-tab cards (Muscle Volume, Muscle Status heatmap + injuries)
    // so they paint from cache instead of flashing a skeleton on every open.
    const muscleSetsCached = readCacheSync<{ muscles: MuscleSetsEntry[] }>('weekly-muscle-sets');
    if (muscleSetsCached?.muscles) setMuscleSets(muscleSetsCached.muscles);
    const recoveryCached = readCacheSync<{ muscles: import('@/app/api/muscle-recovery/route').MuscleRecoveryEntry[] }>('muscle-recovery');
    if (recoveryCached?.muscles) setRecoveryMuscles(recoveryCached.muscles);
    const injuriesCached = readCacheSync<Injury[]>('injuries');
    if (injuriesCached) setInjuries(Array.isArray(injuriesCached) ? injuriesCached : []);
    // Seed WeeklyStatsHub so it paints instantly on the repeat visit instead of skeleton.
    const ws = readTodayCacheSync<WeeklyStatsResponse>('weekly-stats');
    if (ws) setWeeklyStats(ws);
    const trendsCached = readTodayCacheSync<HealthTrendsResponse>('health-trends-summary');
    if (trendsCached?.trends) setHealthTrends(trendsCached.trends);
  }, [setMetaFromPayload]);

  const fetchMeta = useCallback(async () => {
    // Local-store read and the network fetches start together (not sequentially) — the
    // local-store seed lands first as a fast-path paint, network results (fresher) win
    // whenever they arrive, since both write through the same setters.
    const localSeedPromise = (async () => {
      if (!userId) return;
      const store = getLocalStore(userId);
      if (!store) return;
      // Calendar days on the local date, never `midnight − N × 86,400,000` (wrong day across DST).
      const cutoffStr = shiftDateStr(todayInTz(tz), -30);
      const [localMetrics, localSleep, localActivities] = await Promise.all([
        store.getBodyMetrics(cutoffStr),
        store.getSleepSessions(cutoffStr),
        store.getActivityLogs(cutoffStr),
      ]);
      if (localMetrics.length > 0) {
        const filtered = localMetrics.filter(m => !m.deletedAt);
        const toRow = (m: typeof filtered[number]): BodyMetaRow => ({
          date: m.date,
          weightKg: m.weightKg,
          bodyFat: m.bodyFatPct,
          calories: m.calories,
          protein: m.proteinG,
          carb: m.carbsG,
          fat: m.fatG,
          steps: m.steps,
          distanceKm: null,
          restingHeartRate: m.restingHeartRate,
          hrvMs: m.hrvMs,
          spo2Pct: m.spo2Pct,
          waterMl: m.waterMl,
          waistCm: m.waistCm,
          chestCm: m.chestCm,
          armCm: m.armCm,
          thighCm: m.thighCm,
          hipCm: m.hipCm,
          neckCm: m.neckCm,
          skeletalMusclePct: m.skeletalMusclePct,
          fatFreeMassKg: m.fatFreeMassKg,
          subcutaneousFatPct: m.subcutaneousFatPct,
          visceralFatIndex: m.visceralFatIndex,
          bodyWaterPct: m.bodyWaterPct,
          muscleMassKg: m.muscleMassKg,
          boneMassKg: m.boneMassKg,
          proteinPct: m.proteinPct,
          bmrKcal: m.bmrKcal,
          metabolicAge: m.metabolicAge,
        });
        // LA-45: the local store holds the RAW reading and no calibration, so a local row carries
        // no `bodyFatCorrected`. The two writers race — whichever lands second wins — so without
        // this the corrected value flickers back to the scale's number whenever the local seed
        // arrives after the network. Carry the correction forward per date; a local row genuinely
        // newer than the server's is still the one that supplies the raw value and everything else.
        // #2505: the SAME window the route calls `recent` — newest first, last 7 days — not the
        // store's oldest-first month. Every reader of `metaRecent` (the latest-weight tile, the
        // sparklines) assumes the network shape. The 30-day `filtered` below still feeds the weight
        // trend and today's tile, which have their own windows.
        // #3095: each row folds its own day's indoor (treadmill) steps, as the route's `recent` does.
        const liveActivities = localActivities.filter(a => !a.deletedAt);
        const withSteps = (m: typeof filtered[number]) =>
          withIndoorSteps(toRow(m), liveActivities.filter(a => a.date === m.date));
        setMetaRecent(prev => {
          const corrected = new Map(prev.map(r => [r.date, r]));
          return recentBodyRows(filtered, todayInTz(tz)).map(m => {
            const row = withSteps(m);
            const had = corrected.get(row.date);
            if (had?.bodyFatCorrected != null && had.bodyFat === row.bodyFat) {
              row.bodyFatCorrected = had.bodyFatCorrected;
              row.bodyFatIsCorrected = had.bodyFatIsCorrected;
            }
            return row;
          });
        });
        const trendFrom = weightTrendWindowStart(todayInTz(tz));
        setWeightTrend(filtered
          .filter((m): m is typeof m & { weightKg: number } => m.weightKg != null && m.date >= trendFrom)
          .map(m => ({ date: m.date, weightKg: m.weightKg })));
        // SYNC-R2: the local seed previously never set today's tile, so an offline fresh
        // app-open on Health left steps/weight blank until the network fetch landed —
        // mirrors session-select-content.tsx's Home fetchMeta pattern (SYNC-R1).
        const todayStr = todayInTz(tz);
        const todayRow = filtered.find(m => m.date === todayStr);
        // #3095: today's steps through the route's own fold, so a treadmill day does not paint the
        // ring's count and then jump when the network answer adds the session's steps.
        if (todayRow) setMetaToday(prev => {
          const row = withSteps(todayRow);
          if (prev?.date === row.date && prev.bodyFatCorrected != null && prev.bodyFat === row.bodyFat) {
            row.bodyFatCorrected = prev.bodyFatCorrected;
            row.bodyFatIsCorrected = prev.bodyFatIsCorrected;
          }
          return row;
        });
        setMetaLoading(false);
      }
      // #2414: one row per night, newest first, as the route returns — not the raw per-session
      // rows the store holds. Rows pulled before SQLite v50 carry no window and pass through
      // unmerged; see `localSleepRowsAsNights` for why merging those would invent a night.
      if (localSleep.length > 0) setSleepRows(localSleepRowsAsNights(localSleep, tz));
    })();
    const networkPromise = Promise.all([
      cachedFetch<{ today: BodyMetaRow | null; recent: BodyMetaRow[]; weekToDate?: WeekToDate | null; activeEnergyKcalToday?: number | null; bodyFatCalibration?: BodyFatCalibrationMeta | null }>(
        'body-metadata', '/api/body-metadata', TTL_MEDIUM,
        (data) => { setMetaFailed(false); setMetaFromPayload(data); },
        { onError: () => setMetaFailed(true) },
      ),
      cachedFetch<SleepRow[]>(
        'sleep-sessions', '/api/sleep-sessions', TTL_MEDIUM,
        // Issue 2667: the reply lags this device's own manual-night writes until the outbox pushes.
        (data) => { void sleepReplyWithPending<SleepRow>(data, userId, tz).then(setSleepRows); },
      ),
      cachedFetchToday<ReadinessScoreResponse>(
        'readiness-score', '/api/readiness-score', READINESS_SCORE_TTL,
        (data) => setReadiness(data),
      ),
    ]);
    await Promise.all([localSeedPromise, networkPromise]);
    setMetaLoading(false);
  }, [userId, setMetaFromPayload, tz]);

  // Q-91: a BLE drain settling or an admin Redecode both invalidate the 'sleep-sessions'
  // cache entry (invalidateOuraSync) but this screen, once mounted, never learned to
  // refetch it — the hypnogram/sleep cards looked "stuck missing" until the next
  // navigate-away/remount. fetchMeta already includes 'sleep-sessions' in its fetch set.
  // The three keys `fetchMeta` reads, not the one event that used to trigger it.
  useInvalidationRefetch(['body-metadata', 'sleep-sessions', 'readiness-score'], () => { fetchMeta(); });

  // Fetches all data shown on this screen. Called on mount and after pull-to-sync.
  // This screen has three sub-tabs and renders one at a time, but used to fetch
  // all three tabs' data on every mount — 13 requests to populate roughly a
  // third of them. The owner's device capture put Health at 53–85 requests, the
  // heaviest screen in the app by 2–3×.
  //
  // The fetches are now split by which tab consumes the state (derived from what
  // renderBodySection / renderTrainingSection / renderProgressSection actually
  // read, not guessed), and a tab's group fires when that tab is shown.
  //
  // No "already loaded" bookkeeping is needed: cachedFetch dedups in flight, and a tab revisit
  // repaints from cache immediately. It is NOT free, though — and this comment claimed it was
  // until 2026-09-25 (RV-67). `cachedFetch` honours a TTL only when the call site passes
  // `freshWithinTtl`, which 183 of 191 cached read sites do not: without it the cached value is
  // painted and the network fetch runs anyway. So re-firing a group here is a fast paint plus a
  // real request, not a cache hit. That is what keeps the tabEpoch refresh semantics intact — a
  // return to Health genuinely revalidates, one tab's worth.
  //
  // A key earns the flag with a written invalidation proof, per key, not in bulk: every write that
  // changes its payload, shown to be in a group that clears it. `nutrition-meal-types` has one.
  //
  // Concurrency stays capped so a burst can't demand more than the server's
  // 10-connection pool at once (each endpoint fans out 6–7 DB queries).

  // Consumed by more than one tab — always fetched.
  const fetchSharedHealthData = useCallback(async () => {
    await runWithConcurrency([
      () => fetchMeta(),
      () => cachedFetchToday<HealthTrendsResponse>(
        'health-trends-summary', '/api/health/trends', HEALTH_TRENDS_SUMMARY_TTL,
        d => { if (d?.trends) setHealthTrends(d.trends) },
      ),
      () => cachedFetchToday<ProgressSummaryResponse>(
        'progress-summary', '/api/progress-summary', TTL_MEDIUM,
        d => { if (d) { setProgressSummary(d); setGoalsInputFailed(false); } },
        // LB-176. The Goals card builds its rows from four reads and returns null when none survive,
        // so a failed one made the card leave the screen with nothing saying why. One flag covers the
        // two reads that are only consumed here; `metaFailed` covers the other two, which come from
        // the body-metadata payload.
        { onError: () => setGoalsInputFailed(true) },
      ),
      () => cachedFetch<{ muscles: import('@/app/api/muscle-recovery/route').MuscleRecoveryEntry[] }>(
        'muscle-recovery', '/api/muscle-recovery', MUSCLE_RECOVERY_TTL,
        d => { if (d?.muscles) setRecoveryMuscles(d.muscles) },
      ),
      // Shared, not Progress-only (Q-260): `waterIntake` is a BODY_GROUPS card, so while this sat in
      // fetchProgressHealthData the Body goal was fetched only by a tab the user may never open.
      () => cachedFetch<UserGoals>(
        'user-goals', '/api/user/goals', TTL_MEDIUM,
        d => { if (d) setUserGoals(d) },
        { onError: () => setGoalsInputFailed(true) },
      ),
    ], 4);
  }, [fetchMeta]);

  const fetchBodyHealthData = useCallback(async () => {
    await runWithConcurrency([
      () => cachedFetchToday<import('@/app/api/training-load/route').TrainingLoadResponse>(
        'training-load', '/api/training-load', TRAINING_LOAD_TTL,
        d => { setTrainingLoadFailed(false); if (d && d.interpretation !== 'insufficient_data') setTrainingLoad(d) },
        // LB-176. `trainingLoad` is left null for a SUCCESSFUL `insufficient_data` response as well as
        // for a failure, and the card's "Not enough data yet" is right for the first and wrong for the
        // second — so the card needs the cause, not just the null.
        { onError: () => setTrainingLoadFailed(true) },
      ),
      () => cachedFetch<import('@/app/api/sleep-performance-correlation/route').SleepCorrelationResponse>(
        'sleep-performance-correlation', '/api/sleep-performance-correlation', TTL_MEDIUM,
        d => { setSleepCorrFailed(false); if (d) setSleepCorr(d) },
        { onError: () => setSleepCorrFailed(true) },
      ),
      () => cachedFetch<Injury[]>(
        'injuries', '/api/injuries', TTL_MEDIUM,
        d => setInjuries(Array.isArray(d) ? d : []),
      ),
    ], 4);
    // Local-first: the on-device store wins over the server list once it has rows.
    if (userId) {
      const store = getLocalStore(userId);
      if (store) {
        store.getInjuries().then(local => {
          if (local.length > 0) {
            const mapped: Injury[] = local.map(r => ({
              id: r.id, userId, muscleName: r.muscleName, notes: r.notes,
              severity: r.severity, startedDate: r.startedDate,
              resolvedDate: r.resolvedDate, createdAt: r.createdAt, updatedAt: r.updatedAt,
            }));
            setInjuries(mapped);
            setCached('injuries', mapped, TTL_MEDIUM).catch(() => {});
          }
        }).catch(() => {});
      }
    }
  }, [userId]);

  const fetchTrainingHealthData = useCallback(async () => {
    await runWithConcurrency([
      () => cachedFetchToday<WeeklyStatsResponse>(
        'weekly-stats', '/api/weekly-stats', TTL_MEDIUM,
        d => { if (d) { setWeeklyStats(d); setWeeklyStatsError(false) } },
        { onError: () => setWeeklyStatsError(true) },
      ),
      () => cachedFetch<{ muscles: MuscleSetsEntry[] }>(
        'weekly-muscle-sets', '/api/weekly-muscle-sets', TTL_MEDIUM,
        d => { if (d) setMuscleSets(d.muscles) },
      ),
      () => cachedFetch<{ program?: { sessions?: ProgramSession[]; trainingGoal?: string } }>(
        'workout-data:meta', '/api/workout-data?tab=meta', TTL_LONG,
        d => {
          if (d?.program?.sessions?.length) setActiveSessions(d.program.sessions)
          if (d?.program?.trainingGoal) setTrainingGoal(d.program.trainingGoal)
        },
      ),
    ], 4);
  }, []);

  // Single fetch since `user-goals` moved to the shared group (Q-260), so no concurrency cap needed.
  const fetchProgressHealthData = useCallback(async () => {
    await cachedFetch<{ exercises: StrengthTrendEntry[] }>(
      'strength-trend', '/api/strength-trend', TTL_MEDIUM,
      d => { if (d) setStrengthTrend(d.exercises) },
    );
  }, []);

  const fetchActiveTabHealthData = useCallback(() => {
    if (tab === 'body') return fetchBodyHealthData();
    if (tab === 'training') return fetchTrainingHealthData();
    return fetchProgressHealthData();
  }, [tab, fetchBodyHealthData, fetchTrainingHealthData, fetchProgressHealthData]);

  /**
   * Re-fetch everything the user can currently see. Used after a sync invalidates
   * caches — the other two tabs don't need refetching here because their cache
   * entries were invalidated too, so they revalidate when next shown.
   */
  const refreshVisibleHealthData = useCallback(async () => {
    await Promise.all([fetchSharedHealthData(), fetchActiveTabHealthData()]);
  }, [fetchSharedHealthData, fetchActiveTabHealthData]);

  // BF-117, sibling surface: `tabEpoch` covers the user navigating back to this tab, but it does
  // not bump when the app simply resumes — so a phone left open on Health across midnight keeps
  // yesterday's readiness, trends and training load until something else moves. Same fix as Home's.
  useDayRolloverRefresh(() => { refreshVisibleHealthData().catch(() => {}); });

  useEffect(() => {
    fetchSharedHealthData();
  }, [fetchSharedHealthData, tabEpoch]);

  useEffect(() => {
    fetchActiveTabHealthData();
  }, [fetchActiveTabHealthData, tabEpoch]);

  // Local-first seed for strength trend — reads exercise 1RM history from local SQLite
  // before the network resolves. Server response overwrites once available.
  useEffect(() => {
    const store = userId ? getLocalStore(userId) : null;
    if (!store) return;
    const cutoffStr = shiftDateStr(todayInTz(tz), -90);
    Promise.all([store.getWorkoutHistory(cutoffStr), store.getExerciseLibrary().catch(() => [])])
      .then(([history, library]) => {
      const typeByName = new Map(library.map(e => [e.nameKey, e.exerciseType]));
      const byExercise = new Map<string, { date: string; rm: number }[]>();
      for (const { exerciseLogs } of history) {
        for (const el of exerciseLogs) {
          if (el.estimated1rm == null || el.estimated1rm <= 0) continue;
          const date = el.loggedAt.slice(0, 10);
          const arr = byExercise.get(el.exerciseName) ?? [];
          arr.push({ date, rm: el.estimated1rm });
          byExercise.set(el.exerciseName, arr);
        }
      }
      const localEntries: StrengthTrendEntry[] = [];
      for (const [name, hist] of byExercise) {
        hist.sort((a, b) => a.date.localeCompare(b.date));
        const rms = hist.map(h => h.rm);
        const currentRm = rms[rms.length - 1];
        const peakRm = Math.max(...rms);
        const startRm = rms[0] ?? null;
        const gainPct = hist.length >= 2 && startRm != null && startRm > 0
          ? Math.round(((currentRm - startRm) / startRm) * 100)
          : null;
        // Typed from the mirrored catalogue (Q-20) so a bodyweight movement renders as reps
        // offline instead of kg; 'weighted' remains the fallback for an exercise the mirror
        // hasn't seen yet.
        const exerciseType = typeByName.get(name.toLowerCase()) ?? 'weighted';
        localEntries.push({ name, exerciseType, history: hist, currentRm, peakRm, startRm, gainPct });
      }
      localEntries.sort((a, b) => {
        const aLast = a.history[a.history.length - 1]?.date ?? '';
        const bLast = b.history[b.history.length - 1]?.date ?? '';
        return bLast.localeCompare(aLast);
      });
      if (localEntries.length > 0) setStrengthTrend(prev => prev ?? localEntries);
    }).catch(() => {});
  }, [userId, tz]);

  const handlePullSync = useCallback(async () => {
    if (userId) await pushMutations(userId).catch(() => {});
    // The Oura Cloud half of this pull is gone (owner, 2026-08-13): the ring has been on our own
    // BLE key since the re-key, so the Cloud had nothing to hand back. The ring itself is drained
    // by the BLE service; a manual pull reconciles the outbox and re-reads local data.
    const pulled = userId ? await pullDelta(userId, true).catch(() => null) : null;
    // What the pull wrote, beyond this screen's own caches below (#2550).
    if (pulled) await invalidatePulledDomains(pulled.domains).catch(() => {});
    Promise.all([invalidateOuraSync(), invalidateBiometrics(), invalidateHealthTrends()])
      .then(() => refreshVisibleHealthData())
      .catch(() => {});
  }, [userId, refreshVisibleHealthData]);

  // Q-110: the calendar's day-tap opens the dedicated day screen, and since LB-3 that screen is the
  // ONLY place a logged day is read or written. The bottom sheet that used to live here could not
  // be opened by anything — `dayOverlay` started null and every setter was a `prev => prev ? … :
  // null` no-op — so it, its day-log fetch, its per-session HR loader and the three sheets it was
  // the only opener of are gone. The two worth keeping moved to `/health/day`.
  const handleDayClick = useCallback((date: string) => {
    router.push(`/health/day?date=${encodeURIComponent(date)}`);
  }, [router]);

  // Only treat sleep as "recent" if it's from last night or today — prevents
  // stale data from days ago showing on the card as if it's current.
  const todayStr = todayInTz(tz)
  // Which night the card shows, and its date label, are one shared rule (issue 2906).
  const { night: recentSleep, label: sleepNightLabel } = pickSleepCardNight(sleepRows, todayStr, tz)

  const openLog = (field: LogField, label: string, unit: string, step: number) => {
    // #3095: seeds the device's own steps, not the treadmill-inclusive figure.
    setLogState({ field, label, unit, step, value: logSeedValue(field, metaToday, metaRecent), deviceSteps: knownDeviceSteps(metaToday) });
  };

  // Hoisted so the 6 metaRecent-derived HealthMetricSheets below don't each re-reverse the
  // array on every render of this ~30-state-hook orchestrator.
  const metaRecentReversed = useMemo(() => [...metaRecent].reverse(), [metaRecent]);

  const latestWeight = metaToday?.weightKg ?? metaRecent.find(r => r.weightKg != null)?.weightKg ?? latestWeightMeta.kg ?? null;
  // Whether the displayed weight is a fall-back to an older reading (nothing in the last 7 days).
  const latestWeightIsStale = metaToday?.weightKg == null && metaRecent.find(r => r.weightKg != null)?.weightKg == null && latestWeightMeta.kg != null;
  const latestSteps  = metaToday?.steps ?? null;
  const latestDistanceKm = metaToday?.distanceKm ?? null;
  // The corrected value (LA-45). This feeds the BMI classification and the card's visibility gate,
  // both of which are derivations — the raw reading stays reachable through `metaToday.bodyFat`,
  // which is what `openLog` seeds from and must keep seeding from.
  // BF-113: the flag has to come from the row the value came from. `.map(displayBodyFat).find(...)`
  // gave the right number and threw away which reading produced it, so the card could not say whether
  // the band it draws rests on a calibrated figure — and two thirds of the history is on instruments
  // the calibration does not cover, so it genuinely varies row to row.
  const { value: latestBf, corrected: latestBfIsCorrected } = latestDisplayedBodyFat(metaRecentReversed);

  const todayWaterMl = (metaToday as (typeof metaToday & { waterMl?: number | null }) | null)?.waterMl ?? null;
  const bodyBaseline = progressSummary?.bodyBaseline ?? { weightKg: null, bodyFatPct: null };

  const heightCm = heightCmProp ?? null;

  const { bmi, bmiUsesBf, bmiLabel } = useBmiClassification(latestWeight, heightCm, latestBf, sexProp);
  const weightTrendKgPerWeek = useWeightTrend(weightTrend ?? metaRecent);
  const energyBalance = useEnergyBalanceToday({ onError: () => setEnergyBalanceFailed(true) });


  const { isSectionVisible, renderBodySection, renderTrainingSection, renderProgressSection } = getHealthSections({
    metaLoading, metaToday, metaRecent, latestWeight, latestWeightIsStale, latestWeightDate: latestWeightMeta.date, latestBf, latestSteps,
    latestDistanceKm, targetWeightKg, targetBfPct, openInfo, toggleInfo, openLog,
    setMetricSheet, setWaterLogOpen, recentSleep, sleepNightLabel, readiness,
    // #3667: the badge shows a score only for the night the card may show, never an older one.
    sleepScore: currentSleepScore(readiness, todayStr),
    todayWaterMl, waterGoalMl, activeEnergyKcalToday, bmi, bmiLabel, bmiUsesBf, latestBfIsCorrected,
    weightTrendKgPerWeek, energyBalance, trainingLoad, sleepCorr, injuries,
    setInjuries, userId, recoveryMuscles, handleDayClick, weeklyStats, weeklyStatsError,
    metaFailed: metaFailed && metaToday == null && metaRecent.length === 0,
    energyBalanceFailed: energyBalanceFailed && energyBalance == null,
    trainingLoadFailed: trainingLoadFailed && trainingLoad == null,
    sleepCorrFailed: sleepCorrFailed && sleepCorr == null,
    goalsFailed: (goalsInputFailed || metaFailed) && progressSummary == null,
    retryWeeklyStats: () => { setWeeklyStatsError(false); void fetchTrainingHealthData() },
    activeSessions, trainingGoal, muscleSets, strengthTrend, weekToDate, userGoals,
    progressSummary, bodyBaseline, healthTrends, bodyFatCalibration,
  });


  return (
    <div className="flex flex-col bg-page h-screen">
      <ScreenHeader
        title="Health"
        subtitle="Body & training"
      />

      <SegmentedTabs
        className="px-4 pt-3 pb-0 shrink-0"
        tabs={[
          { value: "body", label: "Body" },
          { value: "training", label: "Training" },
          { value: "progress", label: "Progress" },
        ] as const}
        value={tab}
        onValueChange={setTab}
      />

      {/* Carousel viewport */}
      <SwipeCarousel
        className="flex-1"
        index={tabIndex}
        onIndexChange={(i) => setTab(TABS[i])}
      >
        {[
          /* Body panel */
          <div key="body" className="h-full flex flex-col">
            <PullToSync
              onSync={handlePullSync}
              scrollKey="body"
              scrollClassName="flex-1 overflow-y-auto pb-nav-safe px-4 pt-4 space-y-4"
              className="flex-1 flex flex-col overflow-hidden"
            >
              <div className="space-y-6">
                {/* Muscle Status hero — the injury/recovery muscle map, pinned first (outside the
                    labelled groups) as the Body tab's main attraction. Moved up from the old
                    bottom "Injuries" section. */}
                <div className="space-y-3">
                  {renderBodySection("injury")}
                </div>
                {BODY_GROUPS.map(g => {
                  const visible = g.cards.filter(k => isSectionVisible(k));
                  if (visible.length === 0) return null;
                  return (
                    <div key={g.header} className="space-y-3">
                      <SectionHeader label={g.header} />
                      <div className="space-y-4">
                        {visible.map((k) => renderBodySection(k))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </PullToSync>
          </div>,

          /* Training panel */
          <div key="training" className="h-full flex flex-col">
            <PullToSync
              onSync={handlePullSync}
              scrollKey="training"
              scrollClassName="flex-1 overflow-y-auto pb-nav-safe px-4 pt-4 space-y-4"
              className="flex-1 flex flex-col overflow-hidden"
            >
              <div className="space-y-4">
                {TRAINING_ORDER.map((k) => renderTrainingSection(k))}
              </div>
            </PullToSync>
          </div>,

          /* Progress panel */
          <div key="progress" className="h-full flex flex-col">
            <PullToSync
              onSync={handlePullSync}
              scrollKey="progress"
              scrollClassName="flex-1 overflow-y-auto pb-nav-safe px-4 pt-4 space-y-4"
              className="flex-1 flex flex-col overflow-hidden"
            >
              <div className="space-y-4">
                {PROGRESS_ORDER.map((k) => renderProgressSection(k))}
              </div>
            </PullToSync>
          </div>,
        ]}
      </SwipeCarousel>

      <MetricLogSheet
        logState={logState}
        userId={userId}
        onClose={() => setLogState(null)}
        onSaved={(freshMeta) => {
          if (freshMeta) {
            setMetaToday(freshMeta);
            invalidateReadinessInputs().catch(() => {});
          } else {
            invalidateBodyMetricWrite();
            invalidateReadinessInputs();
            fetchMeta();
          }
        }}
      />
      <WaterLogSheet
        open={waterLogOpen}
        onOpenChange={setWaterLogOpen}
        onLogged={() => { fetchMeta(); }}
        userId={userId}
      />

      {/* ── Metric detail sheets ── */}
      <MetricSheets
        metricSheet={metricSheet}
        onClose={() => { setMetricSheet(null); setInitialSleepDate(null); }}
        metaRecentReversed={metaRecentReversed}
        sleepReadings={[...sleepRows] as SleepDetailReading[]}
        initialSleepDate={initialSleepDate}
      />

    </div>
  );
}
