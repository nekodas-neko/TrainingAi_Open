import { formatDateDisplay, shiftDateStr } from '@trainingai/shared/date-utils';
import { formatCount } from '@trainingai/shared/format/number';
import { activityStepsForDayCount, dayStepCount } from '@trainingai/shared/health/activity-steps';
import { plural } from '@trainingai/shared/format/plural';
import { activityHistorySpec } from '../../health/data/models';
import { yearRowsSpec } from './year-rows';

/**
 * Where your steps came from (#4861): for each of the last 4 weeks of whole days, the day's step count beside the part
 * the device counted and the part that comes from logged treadmill sessions. The steps goal counts a day the same way
 * (`dayStepCount`: the device's steps plus the indoor sessions' steps), so this explains a day that hit it.
 *
 * No step formula of its own: the device figure is the body row's `steps` as stored (the overview rows are the
 * device's own count), the logged figure is `activityStepsForDayCount` over that day's activity logs and the total is
 * `dayStepCount`. A day with neither is "no steps recorded", never zero. The window ends yesterday, since today's
 * steps are still being counted.
 */
export const STEPS_WEEKS = 4;
export const STEPS_DAYS = STEPS_WEEKS * 7;

/** One rule for every steps screen (#4874): said in each one's note line. */
export const ZERO_STEPS_RULE = 'A day stored as 0 steps counts as a recorded day of 0; a day with no row is not recorded.';

/** The year of body rows, the read Streaks and the other body Trials share. */
export const stepRowsSpec = yearRowsSpec;
/** The 30 days of activity logs the app reads for Health; the 28-day window sits inside it. */
export const stepLogsSpec = activityHistorySpec;

export type StepRow = { date: string; steps?: number | null };
export type StepLog = { date: string; activityType: string; steps?: number | null };

export type StepDay = {
  date: string;
  total: number | null;
  device: number | null;
  logged: number;
};

export type StepsView = {
  from: string;
  to: string;
  days: StepDay[];
  /** Days with any steps recorded. */
  withSteps: number;
  /** Days whose total includes logged treadmill steps. */
  withLogged: number;
};

const dateOf = (raw: string) => raw.replace(/\//g, '-');
const count = (value: number | null | undefined) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

export function stepsWindow(today: string) {
  return { from: shiftDateStr(today, -STEPS_DAYS), to: shiftDateStr(today, -1) };
}

/** Each of the 28 days, newest first, from the body rows and the activity logs the phone already holds. */
export function stepsView(rows: readonly StepRow[], logs: readonly StepLog[], today: string): StepsView {
  const { from, to } = stepsWindow(today);
  const device = new Map<string, number | null>();
  for (const row of rows) device.set(dateOf(row.date), count(row.steps));
  const logsByDate = new Map<string, StepLog[]>();
  for (const log of logs) logsByDate.set(dateOf(log.date), [...(logsByDate.get(dateOf(log.date)) ?? []), log]);
  const days: StepDay[] = [];
  for (let back = 1; back <= STEPS_DAYS; back += 1) {
    const date = shiftDateStr(today, -back);
    const dayLogs = logsByDate.get(date) ?? [];
    const deviceSteps = device.get(date) ?? null;
    days.push({ date, device: deviceSteps, logged: activityStepsForDayCount(dayLogs), total: dayStepCount(deviceSteps, dayLogs) });
  }
  return {
    from,
    to,
    days,
    withSteps: days.filter((d) => d.total !== null).length,
    withLogged: days.filter((d) => d.logged > 0).length,
  };
}

export const dayLabel = (day: StepDay) => formatDateDisplay(day.date, 'weekday-date');

const steps = (value: number) => `${formatCount(value)} ${value === 1 ? 'step' : 'steps'}`;

/** "9,420 steps: 8,100 from the device, 1,320 from treadmill sessions"; one source says so; no figure says that. */
export function dayText(day: StepDay): string {
  if (day.total === null) return 'No steps recorded';
  if (day.logged === 0) return `${steps(day.total)}, all from the device`;
  if (day.device === null) return `${steps(day.total)}, all from treadmill sessions`;
  return `${steps(day.total)}: ${formatCount(day.device)} from the device, ${formatCount(day.logged)} from treadmill sessions`;
}

export function summaryLine(view: StepsView): string {
  return `${view.withLogged} of ${plural(STEPS_DAYS, 'day', 'days')} include treadmill steps.`;
}
