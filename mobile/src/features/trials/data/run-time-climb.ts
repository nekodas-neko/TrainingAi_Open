import { normalizeDateParamIso, shiftDateStr, weekStartForDay, formatDateDisplay } from '@trainingai/shared/date-utils';
import { formatCount } from '@trainingai/shared/format/number';
import { plural } from '@trainingai/shared/format/plural';
import { formatHoursMinutes } from '@trainingai/shared/format/units';
import { raceRunsSpec } from './race-trial';

/**
 * Weekly time and climb: the last 12 weeks, local Monday to Sunday, as the time on the run and the metres of
 * climb the runs saved. It reads the 90-day run list Weekly run mileage and Race times already read, so it adds
 * no read. A run that saved no time, or no climb, adds nothing to that figure and is counted beside it
 * ("2 of 3 runs"); a week where no run saved a figure says it was not recorded, never zero. A week with no
 * run at all is none. Nothing is compared, ranked or advised.
 */
export const TIME_CLIMB_WEEKS = 12;
export const timeClimbRunsSpec = raceRunsSpec;

type Log = { date: string; activityType: string; durationMin?: number | null; elevationGainM?: number | null };

export type WeekTimeClimb = {
  /** The Monday of the week, `yyyy-MM-dd`. */
  weekStart: string;
  runs: number;
  /** How many of those runs saved a time, and the minutes of those. Null when none did. */
  timedRuns: number;
  minutes: number | null;
  /** How many saved a climb (a flat 0 m counts), and the metres of those. Null when none did. */
  climbRuns: number;
  climbM: number | null;
};

const usable = (value: number | null | undefined, min: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min;

/** The weeks, newest first. A run in the future, or before the 12 weeks, is left out. */
export function weeklyTimeClimb(logs: readonly Log[], today: string): WeekTimeClimb[] {
  const thisWeek = weekStartForDay(today);
  const starts = Array.from({ length: TIME_CLIMB_WEEKS }, (_, i) => shiftDateStr(thisWeek, -7 * i));
  const weeks = new Map<string, WeekTimeClimb>(
    starts.map((weekStart) => [weekStart, { weekStart, runs: 0, timedRuns: 0, minutes: null, climbRuns: 0, climbM: null }]),
  );
  for (const log of logs) {
    if (log.activityType !== 'run') continue;
    const date = normalizeDateParamIso(log.date);
    if (!date || date > today) continue;
    const week = weeks.get(weekStartForDay(date));
    if (!week) continue;
    week.runs += 1;
    if (usable(log.durationMin, 0) && log.durationMin > 0) {
      week.timedRuns += 1;
      week.minutes = (week.minutes ?? 0) + log.durationMin;
    }
    if (usable(log.elevationGainM, 0)) {
      week.climbRuns += 1;
      week.climbM = (week.climbM ?? 0) + log.elevationGainM;
    }
  }
  return starts.map((start) => weeks.get(start)!);
}

const ofRuns = (have: number, runs: number) => (have < runs ? ` (${have} of ${plural(runs, 'run', 'runs')})` : '');

/** "3h 05m", "3h 05m (2 of 3 runs)", or "Time not recorded". */
export const timeText = (week: WeekTimeClimb) =>
  week.minutes === null ? 'Time not recorded' : `${formatHoursMinutes(week.minutes)}${ofRuns(week.timedRuns, week.runs)}`;

/** "240 m climbed", "240 m climbed (2 of 3 runs)", or "Climb not recorded". */
export const climbText = (week: WeekTimeClimb) =>
  week.climbM === null ? 'Climb not recorded' : `${formatCount(week.climbM)} m climbed${ofRuns(week.climbRuns, week.runs)}`;

/** One week as a row: its title, the figures lines, and the whole thing read for TalkBack as one stop. */
export function timeClimbRow(week: WeekTimeClimb, isThisWeek: boolean) {
  const title = `${isThisWeek ? 'This week, from ' : 'Week of '}${formatDateDisplay(week.weekStart, 'short')}`;
  const lines = week.runs === 0 ? ['No runs'] : [plural(week.runs, 'run', 'runs'), timeText(week), climbText(week)];
  return { key: week.weekStart, title, lines, label: `${title}: ${lines.join(', ')}` };
}

/** The line over the list: this week so far. */
export function timeClimbSummary(weeks: readonly WeekTimeClimb[]): string {
  const now = weeks[0];
  if (!now) return '';
  if (now.runs === 0) return 'This week no runs yet.';
  return `This week ${plural(now.runs, 'run', 'runs')}: ${timeText(now).toLowerCase()}, ${climbText(now).toLowerCase()}.`;
}

export const TIME_CLIMB_NOTE =
  'Weeks run Monday to Sunday in your time zone. This week is counted so far. Time and climb are added up as each run saved them; a run that saved neither adds nothing, and the weeks say when it did not. It shows the figures and nothing more: no target, and nothing in your training changes.';
