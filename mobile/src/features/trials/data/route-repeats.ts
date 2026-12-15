import { formatDateDisplay, normalizeDateParamIso, shiftDateStr } from '@trainingai/shared/date-utils';
import { groupRouteRepeats, type RouteRunInput } from '@trainingai/shared/activity/route-groups';
import { plural } from '@trainingai/shared/format/plural';
import { formatBpm, formatDistanceKm } from '@trainingai/shared/format/units';
import { formatPace } from '@trainingai/shared/health/vdot';
import { MAX_PACE_SEC_PER_KM } from '@trainingai/shared/validation/plausibility';
import { MIN_PACE_SEC_PER_KM, RACE_DAYS, raceRunsSpec } from './race-trial';

/**
 * Same-route repeats (#4785): your runs of the last 90 days grouped by where they start and finish (within about
 * 100 m) and by distance (within 5%), with each group's runs listed oldest first. It reads the 90 days of runs Race
 * times reads, and the list already carries each run's saved route, so there is no new read. The grouping is
 * `groupRouteRepeats` in the shared package; this file only picks the runs and words the result. Groups are worked
 * out on the phone each time the screen opens: nothing about a group is saved or sent, no map is drawn, and no
 * friend, trainer or team surface reads it.
 */
export const routeRepeatsSpec = raceRunsSpec;

type Log = {
  id?: string;
  date: string;
  startTime?: string | null;
  activityType: string;
  distanceKm?: number | null;
  durationMin?: number | null;
  avgPaceSecPerKm?: number | null;
  avgHr?: number | null;
  routePolyline?: string | null;
};

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export type RepeatRun = {
  key: string;
  date: string;
  /** Whole seconds per kilometre, or null when the run saved no usable pace. */
  paceSec: number | null;
  avgHr: number | null;
  fastest: boolean;
  latest: boolean;
};

export type RepeatGroup = {
  /** The group's length, from its first run. */
  distanceKm: number;
  runs: RepeatRun[];
  summary: string;
};

export type RouteRepeats = {
  /** Runs in the 90 days, with or without a route. */
  considered: number;
  groups: RepeatGroup[];
  /** Runs left out because they have no usable route or no distance. */
  leftOut: number;
  /** Runs with a route that match no other run. */
  alone: number;
};

function paceOf(log: Log): number | null {
  const sec = num(log.avgPaceSecPerKm) && log.avgPaceSecPerKm > 0
    ? log.avgPaceSecPerKm
    : num(log.durationMin) && log.durationMin > 0 && num(log.distanceKm) && log.distanceKm > 0
      ? (log.durationMin * 60) / log.distanceKm
      : null;
  // A pace under the GPS-glitch limit or over the slowest a run can be is not shown or ranked.
  return sec !== null && sec >= MIN_PACE_SEC_PER_KM && sec < MAX_PACE_SEC_PER_KM ? Math.round(sec) : null;
}

/** "6 runs: 5:41/km to 5:18/km", the first run's pace to the latest; "6 runs" when either has no pace. */
export function groupSummary(runs: readonly RepeatRun[]): string {
  const count = plural(runs.length, 'run', 'runs');
  const first = runs[0]?.paceSec ?? null;
  const last = runs[runs.length - 1]?.paceSec ?? null;
  return first !== null && last !== null ? `${count}: ${formatPace(first)} to ${formatPace(last)}` : count;
}

export function routeRepeats(logs: readonly Log[], today: string): RouteRepeats {
  const oldest = shiftDateStr(today, -(RACE_DAYS - 1));
  const byKey = new Map<string, { log: Log; date: string }>();
  const inputs: RouteRunInput[] = [];
  logs.forEach((log, index) => {
    const date = normalizeDateParamIso(log.date);
    if (log.activityType !== 'run' || !date || date > today || date < oldest) return;
    const key = log.id ?? `${date}-${index}`;
    byKey.set(key, { log, date });
    inputs.push({ key, date, distanceKm: log.distanceKm, routePolyline: log.routePolyline });
  });
  const grouping = groupRouteRepeats(inputs);
  const groups = grouping.groups.map((group): RepeatGroup => {
    const rows = group.keys.map((key) => {
      const { log, date } = byKey.get(key)!;
      return { key, date, paceSec: paceOf(log), avgHr: num(log.avgHr) && log.avgHr > 0 ? Math.round(log.avgHr) : null };
    });
    const best = rows.reduce<number | null>((min, r) => (r.paceSec !== null && (min === null || r.paceSec < min) ? r.paceSec : min), null);
    // The first run at the best pace is the fastest; with a tie the earlier one is not shown as faster than the later.
    const fastestKey = best === null ? null : rows.find((r) => r.paceSec === best)!.key;
    const runs = rows.map((r, i): RepeatRun => ({ ...r, fastest: r.key === fastestKey, latest: i === rows.length - 1 }));
    return { distanceKm: group.distanceKm, runs, summary: groupSummary(runs) };
  });
  return { considered: inputs.length, groups, leftOut: grouping.leftOut, alone: grouping.alone };
}

export type RepeatLine = { key: string; title: string; lines: string[]; label: string };

/** One run of a group as it shows and as TalkBack reads it: its day, its pace and heart rate, and any mark. */
export function repeatLine(run: RepeatRun): RepeatLine {
  const marks = [run.fastest ? 'Fastest' : null, run.latest ? 'Latest' : null].filter((m): m is string => m !== null);
  const title = formatDateDisplay(run.date, 'weekday-date');
  const pace = `Pace ${run.paceSec === null ? 'not saved' : formatPace(run.paceSec)}`;
  const hr = `Average heart rate ${run.avgHr === null ? 'not saved' : formatBpm(run.avgHr)}`;
  const lines = [pace, hr, ...(marks.length > 0 ? [marks.join(' and ')] : [])];
  return { key: run.key, title, lines, label: `${title}. ${lines.join('. ')}.` };
}

/** The group's heading and how TalkBack reads it with its run count. */
export function groupTitle(group: RepeatGroup): { title: string; label: string } {
  const title = `About ${formatDistanceKm(group.distanceKm)}`;
  return { title, label: `${title}. ${group.summary}.` };
}

export function leftOutLines(r: RouteRepeats): string[] {
  const out: string[] = [];
  if (r.leftOut > 0) out.push(`${plural(r.leftOut, 'run', 'runs')} left out: no saved route or distance.`);
  if (r.alone > 0) out.push(`${plural(r.alone, 'run', 'runs')} with a route that no other run matched.`);
  return out;
}

export const ROUTE_NOTE =
  'Runs are matched when they start within about 100 m of each other, finish within about 100 m of each other and are within 5% in length; the same road run the other way round is a different route. Groups are worked out on this phone when you open this and are not saved or sent anywhere. No map is drawn. This describes your own runs; it does not rank them. Nothing in the app reads it.';
