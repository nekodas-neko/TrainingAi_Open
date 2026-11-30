import { computeHrZones, zoneForBpm, type HrZone } from '@trainingai/shared/health/hr-zones';
import { estWorkoutKcalFromHr } from '@trainingai/shared/health/hr-energy';
import { strideLengthM } from '@trainingai/shared/health/stride';
import type { CadenceSeriesPoint } from '@trainingai/shared/health/cadence';
import { hrSamples, type HrWindow } from './hr-window.ts';
import type { CadenceLog, HrSample } from './walk-pace.ts';

/** A reading counts for the gap to the next one, up to this long: a dropped strap is not time in a zone. */
export const ZONE_GAP_CAP_SEC = 120;

export type ActivitySummaryInput = {
  /** The finished session: wall-clock start and end, and the seconds it was actually moving. */
  session: { type: string; startMs: number; endMs: number; activeSec: number };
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

export type ZoneTime = { zone: HrZone; seconds: number };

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

/** Seconds in each zone from the series, never more than `activeSec` in total. */
export function timeInZones(
  series: HrSample[],
  zones: HrZone[],
  window: { startMs: number; endMs: number; activeSec: number },
): ZoneTime[] {
  const inside = series.filter((s) => s.at >= window.startMs && s.at <= window.endMs);
  const seconds = zones.map(() => 0);
  inside.forEach((sample, i) => {
    const next = inside[i + 1]?.at ?? window.endMs;
    const credit = Math.min(Math.max(0, (next - sample.at) / 1000), ZONE_GAP_CAP_SEC);
    seconds[zones.indexOf(zoneForBpm(sample.bpm, zones))] += credit;
  });
  const total = seconds.reduce((a, b) => a + b, 0);
  const limit = Math.max(0, window.activeSec);
  const scale = total > limit && total > 0 ? limit / total : 1;
  return zones.map((zone, i) => ({ zone, seconds: Math.floor(seconds[i] * scale) }));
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

  const target = positive(input.stepTargetPerDay) ? input.stepTargetPerDay : null;
  const progress = input.stepsToday ?? steps;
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
        ? timeInZones(hrSeries, zones, { startMs: session.startMs, endMs: session.endMs, activeSec })
        : null,
    kcal: kcal === null ? null : Math.round(kcal),
    cadenceSpm: cadenceFields?.cadenceSpm ?? null,
    cadenceSeries: cadenceFields?.cadenceSeries ?? null,
    stepTarget:
      target !== null && progress != null
        ? { target, pct: Math.min(1, Math.max(0, progress / target)) }
        : null,
  };
}
