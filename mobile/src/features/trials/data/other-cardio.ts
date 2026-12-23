import { formatDateDisplay, normalizeDateParamIso, shiftDateStr, weekStartForDay } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { formatDistanceKm, formatHoursMinutes } from '@trainingai/shared/format/units';
import { raceRunsSpec } from './race-trial';
import { spokenCard } from './spoken';

/**
 * Other cardio by type (#4865): the last 12 weeks, local Monday to Sunday, of every recorded activity that is not a run or a strength session,
 * counted by its stored type: how many sessions, the minutes and the distance the activity logs already hold. It reads
 * the 90-day activity list Race times and Weekly run mileage read (`raceRunsSpec`, which covers 12 weeks), so it adds
 * no read, and it adds no duration or distance formula: the figures are sums of the stored ones, worded by
 * `formatHoursMinutes` and `formatDistanceKm`. Weeks are cut by `weekStartForDay`, pure calendar arithmetic, so a
 * daylight-saving change cannot move a session to another week. No comparison between types, no route, no advice.
 */
export const CARDIO_WEEKS = 12;
export const otherCardioSpec = raceRunsSpec;

/**
 * Every id the activity catalogue defines (`activity_types`: migration 058, then `treadmill` in 094 and `strength` in
 * 202610200318), worded as the catalogue words it. A run is the other Trials'; strength is a workout, not cardio, and
 * is left out below. An id the catalogue does not define reads as Other.
 */
const TYPE_LABEL: Record<string, string> = {
  walk: 'Walk',
  cycle: 'Cycle',
  hike: 'Hike',
  swim: 'Swim',
  yoga: 'Yoga',
  stretch: 'Stretching',
  hiit: 'HIIT',
  treadmill: 'Treadmill',
  other: 'Other',
};
const OTHER = 'Other';

type Log = { date: string; activityType: string; durationMin?: number | null; distanceKm?: number | null };

export type TypeFigures = { type: string; sessions: number; minutes: number; km: number; text: string };
export type CardioWeek = {
  /** The Monday of the week, `yyyy-MM-dd`. */
  weekStart: string;
  types: TypeFigures[];
  sessions: number;
};
export type OtherCardio = { weeks: CardioWeek[]; total: TypeFigures[]; sessions: number };

const positive = (value: number | null | undefined): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;

/** "5 sessions, 3h 10m, 14.20 km": the minutes and the distance only when some session has them. */
function figuresText(sessions: number, minutes: number, km: number): string {
  return [plural(sessions, 'session', 'sessions'), minutes > 0 ? formatHoursMinutes(minutes) : null, km > 0 ? formatDistanceKm(km) : null]
    .filter((part): part is string => part !== null)
    .join(', ');
}

type Sum = { sessions: number; minutes: number; km: number };
function figures(sums: ReadonlyMap<string, Sum>): TypeFigures[] {
  return [...sums.entries()]
    .map(([type, s]) => ({ type, ...s, text: `${type}: ${figuresText(s.sessions, s.minutes, s.km)}` }))
    .sort((a, b) => b.sessions - a.sessions || a.type.localeCompare(b.type));
}

/** The weeks, newest first, and the 12-week total by type. Runs, future days and days before the 12 weeks are left out. */
export function otherCardio(logs: readonly Log[], today: string): OtherCardio {
  const thisWeek = weekStartForDay(today);
  const starts = Array.from({ length: CARDIO_WEEKS }, (_, i) => shiftDateStr(thisWeek, -7 * i));
  const byWeek = new Map(starts.map((start) => [start, new Map<string, Sum>()]));
  const total = new Map<string, Sum>();
  const add = (into: Map<string, Sum>, type: string, log: Log) => {
    const sum = into.get(type) ?? { sessions: 0, minutes: 0, km: 0 };
    sum.sessions += 1;
    if (positive(log.durationMin)) sum.minutes += log.durationMin;
    if (positive(log.distanceKm)) sum.km += log.distanceKm;
    into.set(type, sum);
  };
  for (const log of logs) {
    if (log.activityType === 'run' || log.activityType === 'strength') continue;
    const date = normalizeDateParamIso(log.date);
    if (!date || date > today) continue;
    const week = byWeek.get(weekStartForDay(date));
    if (!week) continue;
    const type = TYPE_LABEL[log.activityType] ?? OTHER;
    add(week, type, log);
    add(total, type, log);
  }
  const weeks = starts.map((weekStart): CardioWeek => {
    const types = figures(byWeek.get(weekStart)!);
    return { weekStart, types, sessions: types.reduce((n, t) => n + t.sessions, 0) };
  });
  return { weeks, total: figures(total), sessions: weeks.reduce((n, w) => n + w.sessions, 0) };
}

/** One week as a card: its title, a line per type, and the whole thing read for TalkBack. */
export function weekCard(week: CardioWeek, isThisWeek: boolean) {
  const title = `${isThisWeek ? 'This week, from ' : 'Week of '}${formatDateDisplay(week.weekStart, 'short')}`;
  const lines = week.types.length === 0 ? ['Nothing logged'] : week.types.map((t) => t.text);
  return { key: week.weekStart, title, lines, label: `${title}. ${spokenCard(...lines)}` };
}

/** The 12-week total as a card. */
export function totalCard(total: readonly TypeFigures[]) {
  const title = `Last ${CARDIO_WEEKS} weeks`;
  const lines = total.map((t) => t.text);
  return { title, lines, label: `${title}. ${spokenCard(...lines)}` };
}

export const CARDIO_NOTE =
  'Every recorded activity that is not a run, by the type it is stored under; a type the app does not list shows as Other. Strength sessions are not counted here; they are in your workouts. Weeks run Monday to Sunday in your time zone, and this week is counted so far. Minutes and distance are added up only from sessions that have them. It compares nothing and nothing in your training changes.';

export const BAR_WEEKS = 8;

/**
 * One type's last 8 weeks for the bars, oldest first. The bars show distance when any session of the type has one, else
 * minutes, else how many sessions there were, so a type with neither is not drawn as a row of zeros.
 */
export function typeBars(result: OtherCardio, type: string) {
  const all = result.total.find((t) => t.type === type);
  const metric = !all ? 'sessions' : all.km > 0 ? 'km' : all.minutes > 0 ? 'minutes' : 'sessions';
  const unit = metric === 'minutes' ? 'min' : metric;
  const weeks = result.weeks
    .slice(0, BAR_WEEKS)
    .reverse()
    .map((week) => {
      const value = week.types.find((t) => t.type === type)?.[metric] ?? 0;
      // A count carries its own noun, so TalkBack never says "1 sessions".
      return { weekStart: week.weekStart, value, spoken: metric === 'sessions' ? plural(value, 'session', 'sessions') : undefined };
    });
  const what = metric === 'km' ? 'distance' : metric === 'minutes' ? 'time' : 'sessions';
  return { metric, unit, what, weeks };
}
