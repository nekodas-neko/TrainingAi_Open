import { computeHrZones, type HrZone } from '@trainingai/shared/health/hr-zones';
import { accumulateZoneSeconds } from '@trainingai/shared/health/zone-minutes';
import { estWorkoutKcalFromHr } from '@trainingai/shared/health/hr-energy';
import { strideLengthM } from '@trainingai/shared/health/stride';
import type { CadenceSeriesPoint } from '@trainingai/shared/health/cadence';
import { hrSamples, type HrWindow } from './hr-window.ts';
import type { CadenceLog, HrSample } from './walk-pace.ts';

export type ActivitySummaryInput = {
  /** The finished session: wall-clock start and end, and the seconds it was actually moving. */
  session: { startMs: number; endMs: number; activeSec: number };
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

/**
 * Seconds in each zone from the series, never more than `activeSec` in total. The gap rule is the
 * shared one (`accumulateZoneSeconds`, the activity-window cap of 5½ min, #3775); this only clamps
 * the readings to the session's own window and the total to its active time.
 */
export function timeInZones(
  series: HrSample[],
  zones: HrZone[],
  window: { startMs: number; endMs: number; activeSec: number },
): ZoneTime[] {
  const readings = series
    .filter((s) => s.at >= window.startMs && s.at <= window.endMs)
    .map((s) => ({ timestamp: s.at, bpm: s.bpm }));
  // The shared primitive credits an interval to the earlier reading; the last reading runs to the
  // end of the window, so close the series there.
  const last = readings[readings.length - 1];
  if (last && last.timestamp < window.endMs) readings.push({ timestamp: window.endMs, bpm: last.bpm });
  const seconds = accumulateZoneSeconds(readings, zones, { windows: 'all' });
  const total = seconds.reduce((a, b) => a + b, 0);
  const limit = Math.max(0, window.activeSec);
  const scale = total > limit && total > 0 ? limit / total : 1;
  return zones.map((zone, i) => ({ zone, seconds: Math.floor(seconds[i] * scale) }));
}

/**
 * What the done screen's Steps tile shows: the number the save will carry, labelled by where it
 * came from. `savedSteps` is the estimate the screen passes to `store.save` (a typed treadmill
 * distance); it wins in the payload, so it wins here. Only when the save carries none does the
 * tile fall back to the summary's own steps (the strap's, which the store saves, or Health
 * Connect's, labelled "from your phone"). Null when there is nothing to show.
 */
export function stepsTile(
  savedSteps: number | null,
  summary: Pick<ActivitySummary, 'steps' | 'stepsSource'> | null,
): { value: number; label: string } | null {
  if (savedSteps !== null) return { value: savedSteps, label: 'Steps (est. from distance)' };
  if (summary?.steps == null) return null;
  return {
    value: summary.steps,
    label: summary.stepsSource === 'strap' ? 'Steps (from strap)' : 'Steps (from your phone)',
  };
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
