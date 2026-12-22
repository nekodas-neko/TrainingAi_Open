import { normalizeDateParamIso, shiftDateStr, weekStartForDay, formatDateDisplay } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { formatDistanceKm } from '@trainingai/shared/format/units';
import { raceRunsSpec } from './race-trial';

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
  runs: number;
  longestKm: number;
  /** Kilometres minus the week before's; null for the oldest week shown, which has no week before in view. */
  changeKm: number | null;
};

/** The weeks, newest first, each with at least a zero. Runs with no distance, or in the future, are left out. */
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
  return starts.map((weekStart, i) => {
    const week = byWeek.get(weekStart)!;
    const before = byWeek.get(starts[i + 1] ?? '');
    return { weekStart, ...week, changeKm: before ? week.km - before.km : null };
  });
}

const runsText = (week: WeekMileage) => (week.runs === 0 ? 'no runs' : `${formatDistanceKm(week.km)} in ${plural(week.runs, 'run', 'runs')}`);

/** "This week 21.4 km in 3 runs, longest 10.2 km; last week 18.0 km." */
export function mileageSummary(weeks: readonly WeekMileage[]): string {
  const [now, last] = weeks;
  if (!now) return '';
  const head = now.runs === 0 ? 'This week no runs yet' : `This week ${runsText(now)}, longest ${formatDistanceKm(now.longestKm)}`;
  return last ? `${head}; last week ${last.runs === 0 ? 'no runs' : formatDistanceKm(last.km)}.` : `${head}.`;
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
  const figures = week.runs === 0 ? 'No runs' : `${runsText(week)}, longest ${formatDistanceKm(week.longestKm)}`;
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
  'Weeks run Monday to Sunday in your time zone. This week is counted so far. Runs with no distance are not counted. It shows the figures and nothing more: no target, and nothing in your training changes.';
