import { ageFromDob, formatTimeOfDay, toAestDay, formatDateDisplay } from '@trainingai/shared/date-utils';
import { formatCount } from '@trainingai/shared/format/number';
import { formatDistanceKm, formatSessionLength } from '@trainingai/shared/format/units';
import { formatPaceValue } from '@trainingai/shared/health/vdot';
import type { HrZone } from '@trainingai/shared/health/hr-zones';
import type { CadenceSeriesPoint } from '@trainingai/shared/health/cadence';
import { stepTargetProgress, type ActivitySummary } from './activity-summary.ts';
import type { HrSample } from './walk-pace.ts';

/** One figure in a row of three. A tile exists only when it has a value: never a blank or a dash. */
export type CardTile = { label: string; value: string; unit?: string };

export type StepsHero = { value: number; source: string };

/**
 * The steps the done screen leads with: the number the save will carry, and where it came from.
 * `savedSteps` is the typed-distance estimate the screen hands `store.save`; it wins in the payload,
 * so it wins here. Otherwise the summary's own steps (the strap's, which the store saves, or Health
 * Connect's). Null when there is nothing to show; never a guess.
 */
export function stepsHero(
  savedSteps: number | null,
  summary: Pick<ActivitySummary, 'steps' | 'stepsSource'> | null,
): StepsHero | null {
  if (savedSteps !== null) return { value: savedSteps, source: 'est. from distance' };
  if (summary?.steps == null) return null;
  return {
    value: summary.steps,
    source: summary.stepsSource === 'strap' ? 'from your strap' : 'from your phone',
  };
}

/** The day and the time range in the user's timezone, from the shared formatters. */
export function sessionWhen(startMs: number, endMs: number, timezone: string): string {
  const day = formatDateDisplay(toAestDay(new Date(startMs), timezone), 'short');
  return `${day} · ${formatTimeOfDay(startMs, timezone)} – ${formatTimeOfDay(endMs, timezone)}`;
}

export type ZoneLegend = { zone: HrZone; minutes: number; seconds: number; label: string };
/** Zones with any time in them, each as whole minutes (floored, so the legend never out-adds the session) or "<1 min". */
export function zoneLegend(timeInZoneSec: ActivitySummary['timeInZoneSec']): ZoneLegend[] | null {
  const rows = (timeInZoneSec ?? [])
    .filter((row) => row.seconds > 0)
    .map((row) => {
      const minutes = Math.floor(row.seconds / 60);
      return { zone: row.zone, seconds: row.seconds, minutes, label: minutes < 1 ? '<1 min' : `${minutes} min` };
    });
  return rows.length ? rows : null;
}

export type HrChart = {
  points: { label: string; value: number; x: number }[];
  domain: [number, number];
  xDomain: [number, number];
  bands: { from: number; to: number; zone: HrZone }[];
  axisLabels: [string, string, string];
};
function hrChart(series: HrSample[], zones: HrZone[] | null, startMs: number, endMs: number): HrChart | null {
  const inside = series.filter((s) => s.at >= startMs && s.at <= endMs);
  if (inside.length < 2) return null;
  const spanMin = Math.max(1, (endMs - startMs) / 60_000);
  const lo = Math.floor(Math.min(...inside.map((s) => s.bpm)) / 5) * 5 - 5;
  const hi = Math.ceil(Math.max(...inside.map((s) => s.bpm)) / 5) * 5 + 5;
  const bands = (zones ?? []).flatMap((zone) => {
    const from = Math.max(zone.minBpm, lo);
    const to = Math.min(zone.maxBpm, hi);
    return to > from ? [{ from, to, zone }] : [];
  });
  const minutes = (min: number) => `${Math.round(min)} min`;
  return {
    points: inside.map((s) => ({ label: '', value: s.bpm, x: (s.at - startMs) / 60_000 })),
    domain: [lo, hi],
    xDomain: [0, spanMin],
    bands,
    axisLabels: ['0', minutes(spanMin / 2), minutes(spanMin)],
  };
}

export type ActivityCards = {
  title: string;
  when: string;
  /** The hero. Null when no steps are known. */
  steps: { value: string; source: string; target: { pct: number; line: string } | null } | null;
  /** Time, Distance, Pace: only the ones with a value. */
  tiles: CardTile[];
  heartRate: { tiles: CardTile[]; chart: HrChart | null; zones: ZoneLegend[] | null; note: string | null } | null;
  stepRate: { avgSpm: number; series: CadenceSeriesPoint[] } | null;
};

export const CALORIES_UNTIL_SAVED =
  'Calories are an estimate until saved. The saved figure uses the activity and time, not heart rate.';

export function activityCards(input: {
  typeLabel: string;
  timezone: string;
  summary: ActivitySummary;
  session: { startMs: number; endMs: number; activeSec: number };
  /** The steps the save carries from a typed treadmill distance. */
  savedSteps: number | null;
  /** The GPS route's own figures, which replace the estimate on a recorded route. */
  route?: { distanceKm: number; avgPaceSecPerKm: number | null | undefined } | null;
  /** Today's walking step target from the Cardio Hub plan, when it has one. */
  stepTargetPerDay?: number | null;
}): ActivityCards {
  const { summary, session, route } = input;
  const hero = stepsHero(input.savedSteps, summary);
  // The hero's own (saved) steps against the target: this session's share, not the day's.
  const progress = hero ? stepTargetProgress(hero.value, input.stepTargetPerDay) : null;

  const tiles: CardTile[] = [];
  if (session.activeSec >= 60) tiles.push({ label: 'Time', value: formatSessionLength(session.activeSec / 60) });
  else if (session.activeSec > 0) tiles.push({ label: 'Time', value: '<1 min' });
  const distance = route ? route.distanceKm : summary.distanceKm;
  const estimated = !route && summary.distanceEstimated;
  if (distance != null && distance > 0) {
    tiles.push({ label: estimated ? 'Distance (est.)' : 'Distance', value: formatDistanceKm(distance, { unit: false }), unit: 'km' });
  }
  const pace = route ? route.avgPaceSecPerKm : summary.paceSecPerKm;
  if (pace != null && pace > 0) {
    tiles.push({ label: estimated ? 'Pace (est.)' : 'Pace', value: formatPaceValue(pace), unit: '/km' });
  }

  const hrTiles: CardTile[] = [];
  if (summary.avgHr != null) hrTiles.push({ label: 'Average', value: formatCount(summary.avgHr), unit: 'bpm' });
  if (summary.maxHr != null) hrTiles.push({ label: 'Max', value: formatCount(summary.maxHr), unit: 'bpm' });
  // #5345. From heart rate. The server works out its own figure from the activity and its time when
  // this is saved, so the two can differ and the card says which this is.
  const estimate = summary.kcal != null && summary.kcal > 0;
  if (estimate) hrTiles.push({ label: 'Calories (est.)', value: formatCount(summary.kcal), unit: 'kcal' });
  const chart = summary.hrSeries ? hrChart(summary.hrSeries, summary.zones, session.startMs, session.endMs) : null;
  const zones = zoneLegend(summary.timeInZoneSec);

  return {
    title: input.typeLabel,
    when: sessionWhen(session.startMs, session.endMs, input.timezone),
    steps: hero
      ? {
          value: formatCount(hero.value),
          source: hero.source,
          target: progress
            ? {
                pct: progress.pct,
                line: `This session: ${Math.round((hero.value / progress.target) * 100)}% of today's ${formatCount(progress.target)}-step target`,
              }
            : null,
        }
      : null,
    tiles,
    heartRate:
      hrTiles.length || chart || zones
        ? { tiles: hrTiles, chart, zones, note: estimate ? CALORIES_UNTIL_SAVED : null }
        : null,
    stepRate:
      summary.cadenceSpm != null && summary.cadenceSeries && summary.cadenceSeries.length > 1
        ? { avgSpm: Math.round(summary.cadenceSpm), series: summary.cadenceSeries }
        : null,
  };
}

/**
 * What the done screen feeds the summary and the cards from what is already cached: age from the
 * profile's date of birth, sex, the latest weight, and today's walking step target. Anything missing
 * stays null so its tile or line is left out, never defaulted.
 */
export function doneScreenInputs(input: {
  profile?: { user: { sex?: string | null; dateOfBirth?: string | null; heightCm?: number | null } } | null;
  latestWeightKg?: number | null;
  plan?: { walking?: { targets: { stepsPerDay?: number | null } } | null } | null;
  now: Date;
}) {
  const user = input.profile?.user;
  return {
    profile: {
      heightCm: user?.heightCm ?? null,
      sex: user?.sex ?? null,
      ageYears: ageFromDob(user?.dateOfBirth, input.now),
      weightKg: input.latestWeightKg ?? null,
    },
    stepTargetPerDay: input.plan?.walking?.targets.stepsPerDay ?? null,
  };
}
