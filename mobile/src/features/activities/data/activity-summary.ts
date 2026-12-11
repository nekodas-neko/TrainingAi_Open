import { computeHrZones, type HrZone } from '@trainingai/shared/health/hr-zones';
import { accumulateZoneSeconds } from '@trainingai/shared/health/zone-minutes';
import { estWorkoutKcalFromHr } from '@trainingai/shared/health/hr-energy';
import { strideLengthM } from '@trainingai/shared/health/stride';
import type { CadenceSeriesPoint } from '@trainingai/shared/health/cadence';
import { hrSamples, type HrWindow } from './hr-window.ts';
import type { CadenceLog, HrSample } from './walk-pace.ts';

export type ActivitySummaryInput = {
  /** The finished session: wall-clock start and end, and the seconds it was actually moving. */
  session: {
    startMs: number;
    endMs: number;
    activeSec: number;
    /** Each pause, wall clock; heart rate inside one is not time in a zone (#4253). */
    pausedRanges?: { startMs: number; endMs: number }[];
  };
  hr?: HrWindow | null;
  cadence?: CadenceLog | null;
  /** Steps Health Connect holds for the window, null when it has none or cannot be read. */
  healthConnectSteps?: number | null;
  profile?: {
    heightCm?: number | null;
    maxHr?: number | null;
    restingHr?: number | null;
    ageYears?: number | null;
    weightKg?: number | null;
    sex?: string | null;
  } | null;
  typedDistanceKm?: number | null;
  /** Today's step target from the plan, when it has one. */
  stepTargetPerDay?: number | null;
  /** Steps so far today; progress counts the session's own steps when this is absent. */
  stepsToday?: number | null;
};

type ZoneTime = { zone: HrZone; seconds: number };

export type ActivitySummary = {
  steps: number | null;
  stepsSource: 'strap' | 'health-connect' | null;
  distanceKm: number | null;
  distanceEstimated: boolean;
  paceSecPerKm: number | null;
  avgHr: number | null;
  maxHr: number | null;
  hrSeries: HrSample[] | null;
  zones: HrZone[] | null;
  timeInZoneSec: ZoneTime[] | null;
  kcal: number | null;
  cadenceSpm: number | null;
  cadenceSeries: CadenceSeriesPoint[] | null;
  stepTarget: { target: number; pct: number } | null;
};

const positive = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

/** Progress of `steps` towards a day's step target: null without a positive target, else 0 to 1. */
export function stepTargetProgress(
  steps: number | null | undefined,
  target: number | null | undefined,
): { target: number; pct: number } | null {
  if (!positive(target) || steps == null) return null;
  return { target, pct: Math.min(1, Math.max(0, steps / target)) };
}

/**
 * Seconds in each zone from the series. The gap rule is the shared one (`accumulateZoneSeconds`,
 * the activity-window cap of 5½ min, #3775). Readings are clamped to the session's own window, and
 * a pause is cut out of it: the series is split at each paused range and an interval is credited
 * only from moving time, so a resting heart rate in a pause is never a zone (#4253). It used to
 * count the whole window and scale the result down to `activeSec` evenly, which took minutes off
 * the zone the runner was actually working in.
 */
export function timeInZones(
  series: HrSample[],
  zones: HrZone[],
  window: {
    startMs: number;
    endMs: number;
    activeSec?: number;
    pausedRanges?: { startMs: number; endMs: number }[];
  },
): ZoneTime[] {
  const paused = (window.pausedRanges ?? [])
    .filter((r) => r.endMs > window.startMs && r.startMs < window.endMs)
    .sort((a, b) => a.startMs - b.startMs);
  // The moving stretches of the window, between pauses.
  const stretches: { startMs: number; endMs: number }[] = [];
  let from = window.startMs;
  for (const r of paused) {
    if (r.startMs > from) stretches.push({ startMs: from, endMs: r.startMs });
    from = Math.max(from, r.endMs);
  }
  if (from < window.endMs) stretches.push({ startMs: from, endMs: window.endMs });
  const totals = zones.map(() => 0);
  for (const stretch of stretches) {
    const readings = series
      .filter((s) => s.at >= stretch.startMs && s.at <= stretch.endMs)
      .map((s) => ({ timestamp: s.at, bpm: s.bpm }));
    // The shared primitive credits an interval to the earlier reading; the last reading runs to the
    // end of the stretch, so close the series there.
    const last = readings[readings.length - 1];
    if (last && last.timestamp < stretch.endMs) readings.push({ timestamp: stretch.endMs, bpm: last.bpm });
    accumulateZoneSeconds(readings, zones, { windows: 'all' }).forEach((sec, i) => (totals[i] += sec));
  }
  // An activity paused before ranges were kept, still open on the phone, has none to cut out: fall
  // back to the old rule and scale down only when the total passes the seconds it was moving.
  if (window.pausedRanges === undefined && window.activeSec !== undefined) {
    const total = totals.reduce((a, b) => a + b, 0);
    const limit = Math.max(0, window.activeSec);
    if (total > limit && total > 0) {
      const scale = limit / total;
      return zones.map((zone, i) => ({ zone, seconds: Math.floor(totals[i] * scale) }));
    }
  }
  return zones.map((zone, i) => ({ zone, seconds: Math.floor(totals[i]) }));
}

/**
 * Everything the Activity complete screen can show for a finished free activity. Pure: a field is
 * null when its input is missing, and nothing is guessed (a step count only ever comes from the
 * strap or Health Connect; an estimate of distance is flagged).
 */
export function activitySummary(input: ActivitySummaryInput): ActivitySummary {
  const { session } = input;
  const profile = input.profile ?? {};
  const activeSec = Math.max(0, session.activeSec);

  const strapSteps = input.cadence ? (input.cadence.payload(activeSec).steps ?? null) : null;
  const cadenceFields = input.cadence ? input.cadence.fields() : null;
  const hcSteps = positive(input.healthConnectSteps) ? Math.round(input.healthConnectSteps) : null;
  const steps = strapSteps ?? hcSteps;
  const stepsSource = strapSteps !== null ? 'strap' : hcSteps !== null ? 'health-connect' : null;

  const typed = positive(input.typedDistanceKm) ? input.typedDistanceKm : null;
  const stride = strideLengthM(profile.heightCm);
  const estimate = steps !== null && stride !== null ? (steps * stride) / 1000 : null;
  const distanceKm = typed ?? estimate;
  const paceSecPerKm =
    distanceKm !== null && distanceKm > 0 && activeSec > 0 ? Math.round(activeSec / distanceKm) : null;

  const series = hrSamples(input.hr);
  const hrSeries = series.length > 0 ? series : null;
  const zones =
    positive(profile.maxHr) && positive(profile.restingHr)
      ? computeHrZones({ maxHr: profile.maxHr, restingHr: profile.restingHr })
      : null;
  const avgHr = input.hr?.avgHr != null ? Math.round(input.hr.avgHr) : null;
  const sex = profile.sex === 'male' || profile.sex === 'female' ? profile.sex : null;
  const kcal = estWorkoutKcalFromHr({
    durationMin: activeSec / 60,
    avgBpm: avgHr,
    ageYears: profile.ageYears,
    weightKg: profile.weightKg,
    sex,
  });

  return {
    steps,
    stepsSource,
    distanceKm,
    distanceEstimated: distanceKm !== null && typed === null,
    paceSecPerKm,
    avgHr,
    maxHr: input.hr?.maxHr != null ? Math.round(input.hr.maxHr) : null,
    hrSeries,
    zones,
    timeInZoneSec:
      zones && hrSeries
        ? timeInZones(hrSeries, zones, {
            startMs: session.startMs,
            endMs: session.endMs,
            activeSec,
            pausedRanges: session.pausedRanges,
          })
        : null,
    kcal: kcal === null ? null : Math.round(kcal),
    cadenceSpm: cadenceFields?.cadenceSpm ?? null,
    cadenceSeries: cadenceFields?.cadenceSeries ?? null,
    stepTarget: stepTargetProgress(input.stepsToday ?? steps, input.stepTargetPerDay),
  };
}
