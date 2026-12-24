import { normalizeDateParamIso, shiftDateStr, weekStartForDay, formatDateDisplay } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { formatDistanceKm } from '@trainingai/shared/format/units';
import { raceRunsSpec } from './race-trial';
import { weeklyTimeClimb } from './run-time-climb';

/**
 * Weekly run mileage (#4788): the last 12 weeks, local Monday to Sunday, as kilometres, number of runs and
 * longest run, with the change from the week before as a plain difference. It reads the 90-day run list
 * Race times already reads (`raceRunsSpec`), which covers 12 weeks, so it adds no read. Day strings only:
 * a week is cut by `weekStartForDay`, which is pure calendar arithmetic, so a daylight-saving change in
 * the week cannot move a run to another one. No percent rule, no colour, no advice.
 */
export const MILEAGE_WEEKS = 12;
export const mileageRunsSpec = raceRunsSpec;

type Log = { date: string; activityType: string; distanceKm?: number | null };

export type WeekMileage = {
  /** The Monday of the week, `yyyy-MM-dd`. */
  weekStart: string;
  km: number;
  /** The runs that saved a distance; `km` and `longestKm` are theirs. */
  runs: number;
  /** Every run of the week, with a distance or without. */
  allRuns: number;
  longestKm: number;
  /**
   * Kilometres minus the week before's. Null for the oldest week shown, which has no week before in view, and
   * when either week ran but saved no distance, so there is nothing to subtract.
   */
  changeKm: number | null;
};

/** The weeks, newest first, each with at least a zero. Runs in the future are left out; one with no distance only adds to `allRuns`. */
export function weeklyMileage(logs: readonly Log[], today: string): WeekMileage[] {
  const thisWeek = weekStartForDay(today);
  const starts = Array.from({ length: MILEAGE_WEEKS }, (_, i) => shiftDateStr(thisWeek, -7 * i));
  const byWeek = new Map(starts.map((start) => [start, { km: 0, runs: 0, longestKm: 0 }]));
  for (const log of logs) {
    if (log.activityType !== 'run') continue;
    const km = log.distanceKm;
    if (typeof km !== 'number' || !Number.isFinite(km) || km <= 0) continue;
    const date = normalizeDateParamIso(log.date);
    if (!date || date > today) continue;
    const week = byWeek.get(weekStartForDay(date));
    if (!week) continue;
    week.km += km;
    week.runs += 1;
    week.longestKm = Math.max(week.longestKm, km);
  }
  const all = weeklyTimeClimb(logs, today);
  const weeks = starts.map((weekStart, i) => ({ weekStart, ...byWeek.get(weekStart)!, allRuns: all[i].runs }));
  return weeks.map((week, i) => {
    const before = weeks[i + 1];
    return { ...week, changeKm: before && !unmeasured(week) && !unmeasured(before) ? week.km - before.km : null };
  });
}

const unmeasured = (week: { runs: number; allRuns: number }) => week.allRuns > 0 && week.runs === 0;

/** "21.40 km in 3 runs", or "8.00 km from 1 of 2 runs" when some runs saved no distance. */
const distanceText = (week: WeekMileage) =>
  week.runs < week.allRuns
    ? `${formatDistanceKm(week.km)} from ${week.runs} of ${plural(week.allRuns, 'run', 'runs')}`
    : `${formatDistanceKm(week.km)} in ${plural(week.runs, 'run', 'runs')}`;

/**
 * The distance half of the summary, after `timeClimbSummary`, which has already said how many runs this week has:
 * "Distance 21.40 km, longest 10.20 km; last week 18.00 km."
 */
export function mileageSummary(weeks: readonly WeekMileage[]): string {
  const [now, last] = weeks;
  if (!now) return '';
  const head =
    now.allRuns === 0
      ? null
      : now.runs === 0
        ? 'Distance not recorded'
        : `Distance ${now.runs < now.allRuns ? distanceText(now) : formatDistanceKm(now.km)}, longest ${formatDistanceKm(now.longestKm)}`;
  const before = !last
    ? null
    : last.allRuns === 0
      ? 'no runs'
      : last.runs === 0
        ? 'distance not recorded'
        : last.runs < last.allRuns
          ? distanceText(last)
          : formatDistanceKm(last.km);
  if (before === null) return head ? `${head}.` : '';
  return head ? `${head}; last week ${before}.` : `Last week ${before}.`;
}

/** The difference from the week before as words: "3.40 km more", "same", "1.20 km less"; null when there is no week to compare. */
export function changeText(week: WeekMileage): string | null {
  if (week.changeKm === null) return null;
  const rounded = Math.round(Math.abs(week.changeKm) * 100) / 100;
  if (rounded === 0) return 'same as the week before';
  return `${formatDistanceKm(rounded)} ${week.changeKm > 0 ? 'more' : 'less'} than the week before`;
}

/** One week as a row: its title, the figures line, and the whole thing read for TalkBack. */
export function weekRow(week: WeekMileage, isThisWeek: boolean) {
  const title = `${isThisWeek ? 'This week, from ' : 'Week of '}${formatDateDisplay(week.weekStart, 'short')}`;
  const figures =
    week.allRuns === 0
      ? 'No runs'
      : week.runs === 0
        ? `${plural(week.allRuns, 'run', 'runs')}, distance not recorded`
        : `${distanceText(week)}, longest ${formatDistanceKm(week.longestKm)}`;
  const change = changeText(week);
  return {
    key: week.weekStart,
    title,
    figures,
    change,
    label: `${title}: ${figures}${change ? `, ${change}` : ''}`,
  };
}

export const MILEAGE_NOTE =
  'Weeks run Monday to Sunday in your time zone. This week is counted so far. A run with no distance adds nothing to the distance, and the week says when one did not. Treadmill sessions are not counted. It shows the figures and nothing more: no target, and nothing in your training changes.';
