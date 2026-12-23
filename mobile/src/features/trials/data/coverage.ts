import { normalizeDateParamIso } from '@trainingai/shared/date-utils';
import { MIN_DAYS_EACH_SIDE } from '@trainingai/shared/health/behaviour-insights';
import { MIN_GROUP_N } from '@trainingai/shared/health/correlation';
import { COVERAGE_DAYS, coverageWindow } from '@trainingai/shared/health/input-coverage';
import { plural } from '@trainingai/shared/format/plural';
import { MIN_WEIGH_INS } from '@trainingai/shared/nutrition/adaptive-tdee';
import type { BehaviourDayRow } from './behaviour-trial';
import { REGULARITY_MIN_NIGHTS } from './sleep-regularity';
import {
  MIN_DAYS,
  finitePositive,
  usableNightsOf,
  type WeekBodyRow,
  type WeekCountedDay,
  type WeekNight,
} from './weekday-weekend';

/**
 * Data coverage (#4762): for the last 30 days, how many days have each input the other Trials lean on. It only
 * counts. Every count is made from a read the Trial that needs it already makes (the 56 counted days and
 * the 56 nights Weekday versus weekend reads, the year of body rows, the 90 days of evening check-ins the
 * Behaviour trials read, the lifting sessions Readiness and lifts reads), with the rule that Trial counts a day
 * by: food logging counts on days marked complete, a night is a measured night as the sleep averages
 * count one, and so on. The 30 days end yesterday, as the other Trials' windows do. The morning check-in, rated
 * set and how-it-felt rows are counts the server makes (#4766, `coverage` on `/api/behaviour-days`): they come
 * from rows no Trial reads, so there is no other read to count them from.
 */
export { COVERAGE_DAYS };
export const coverageRange = coverageWindow;

export type CoverageKey = 'food' | 'weighIn' | 'sleep' | 'checkin' | 'morning' | 'rated' | 'felt' | 'liftHr';
/**
 * What a Trial asks of an input. `rule` is how it asks when that is not just "this many days": a Trial that
 * withholds a group under its floor needs the floor in each group, and a Trial that counts per week needs it
 * in each week, so the overall `floor` is necessary and not always enough. `floor` is the least overall
 * count that could meet the rule.
 */
type Need = { trial: string; floor: number; rule?: string };

const eachOfTwoGroups = (per: number): Need['rule'] => `at least ${per} days in each group (${per * 2} or more in all)`;
const eachGroup = (per: number): Need['rule'] => `at least ${per} days in each group it compares`;

type Def = {
  key: CoverageKey;
  label: string;
  /** What a day counts on, in words. */
  basis: string;
  /** The Trials that read it, each with the days it needs. */
  needs: readonly Need[];
};

const DEFS: readonly Def[] = [
  {
    key: 'food',
    label: 'Food logging marked complete',
    basis: 'days food logging was marked complete',
    needs: [
      { trial: 'Day comparisons, training days', floor: MIN_GROUP_N * 2, rule: eachOfTwoGroups(MIN_GROUP_N) },
      { trial: 'Day comparisons, weekends', floor: MIN_DAYS * 2, rule: eachOfTwoGroups(MIN_DAYS) },
    ],
  },
  {
    key: 'weighIn',
    label: 'A weigh-in',
    basis: 'days with a weight',
    needs: [
      { trial: 'Weight and shape, weekly reality check', floor: MIN_WEIGH_INS, rule: `at least ${MIN_WEIGH_INS} weigh-ins in each week it shows` },
    ],
  },
  {
    key: 'sleep',
    label: 'A measured sleep night',
    basis: 'mornings with a measured night’s sleep',
    needs: [
      { trial: 'Day comparisons, training days', floor: MIN_GROUP_N * 2, rule: eachOfTwoGroups(MIN_GROUP_N) },
      { trial: 'Day comparisons, weekends', floor: MIN_DAYS * 2, rule: eachOfTwoGroups(MIN_DAYS) },
      { trial: 'Bed and wake times', floor: REGULARITY_MIN_NIGHTS },
    ],
  },
  {
    key: 'checkin',
    label: 'An evening check-in',
    basis: 'days with an evening check-in answer',
    needs: [
      { trial: 'What affects my mornings, habits', floor: MIN_DAYS_EACH_SIDE * 2, rule: `at least ${MIN_DAYS_EACH_SIDE} days on each side of your usual (${MIN_DAYS_EACH_SIDE * 2} or more in all)` },
      { trial: 'What affects my mornings, a test', floor: MIN_DAYS_EACH_SIDE * 2, rule: `at least ${MIN_DAYS_EACH_SIDE} days before and ${MIN_DAYS_EACH_SIDE} during the experiment (${MIN_DAYS_EACH_SIDE * 2} or more in all)` },
    ],
  },
  {
    key: 'morning',
    label: 'A morning check-in',
    basis: 'days with a saved morning check-in',
    needs: [],
  },
  {
    key: 'rated',
    label: 'A rated set',
    basis: 'days with a set whose effort you rated',
    needs: [],
  },
  {
    key: 'felt',
    label: 'A “how it felt” answer',
    basis: 'days with an answer you tapped to how an exercise felt',
    needs: [],
  },
  {
    key: 'liftHr',
    label: 'Heart rate on lifting sessions',
    basis: 'lifting days with a heart rate on a set',
    needs: [
      { trial: 'What moves my lifts', floor: MIN_GROUP_N, rule: eachGroup(MIN_GROUP_N) },
    ],
  },
];

/** Every input in the order it is shown, so a screen can name one whose read has not answered. */
export const COVERAGE_INPUTS: readonly { key: CoverageKey; label: string }[] = DEFS.map(({ key, label }) => ({ key, label }));

export type CoverageRow = {
  key: CoverageKey;
  label: string;
  count: number;
  /** The days it is out of: 30, or for the lifting row the lifting days in the window. */
  of: number;
  /** "22 of 30 days". */
  text: string;
  /** 0 to 1; 0 when `of` is 0. */
  share: number;
  /** One line per Trial that needs it, with whether it has the days that Trial asks for. */
  lines: string[];
  spoken: string;
};

/** The days of a read inside the window on which `has` holds, one per local day, dates read with either separator. */
const toDays = <T extends { date: string }>(rows: readonly T[], from: string, to: string, has: (row: T) => boolean): Set<string> => {
  const out = new Set<string>();
  for (const row of rows) {
    const date = normalizeDateParamIso(row.date);
    if (date && date >= from && date <= to && has(row)) out.add(date);
  }
  return out;
};

export type CoverageReads = {
  counted: readonly WeekCountedDay[];
  body: readonly (WeekBodyRow & { weightKg?: number | null })[];
  nights: readonly WeekNight[];
  checkins: readonly BehaviourDayRow[];
  lifts: readonly { date: string; avgSetHr: number | null }[];
  /** The server's counts for the rows no other read carries; null from a server that does not send them yet. */
  server?: { from: string; to: string; morningCheckinDays: number; ratedSetDays: number; feltDays: number } | null;
};

const answered = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

export function coverage(today: string, reads: CoverageReads): CoverageRow[] {
  const { from, to } = coverageRange(today);
  const food = toDays(reads.counted.filter((d) => !d.isToday), from, to, (d) => d.foodLoggingComplete);
  const weighIn = toDays(reads.body, from, to, (r) => finitePositive(r.weightKg));
  const sleep = toDays(usableNightsOf(reads.nights), from, to, (n) => finitePositive(n.durationHours));
  const checkin = toDays(
    reads.checkins,
    from,
    to,
    (d) => answered(d.lateHeavyMeal) || answered(d.hydration) || answered(d.barelyMoved),
  );
  const liftingDays = toDays(reads.lifts, from, to, () => true);
  const liftHr = toDays(reads.lifts, from, to, (s) => finitePositive(s.avgSetHr));
  // A count made for another window (a read held past midnight) is not this window's, so its rows are left off.
  const server = reads.server && reads.server.from === from && reads.server.to === to ? reads.server : null;
  const ofServer = (n: number) => ({ count: Math.min(COVERAGE_DAYS, Math.max(0, Math.trunc(n))), of: COVERAGE_DAYS });
  const counts: Partial<Record<CoverageKey, { count: number; of: number }>> = {
    food: { count: food.size, of: COVERAGE_DAYS },
    weighIn: { count: weighIn.size, of: COVERAGE_DAYS },
    sleep: { count: sleep.size, of: COVERAGE_DAYS },
    checkin: { count: checkin.size, of: COVERAGE_DAYS },
    ...(server && {
      morning: ofServer(server.morningCheckinDays),
      rated: ofServer(server.ratedSetDays),
      felt: ofServer(server.feltDays),
    }),
    liftHr: { count: liftHr.size, of: liftingDays.size },
  };
  return DEFS.flatMap((def) => {
    const found = counts[def.key];
    if (!found) return [];
    const { count, of } = found;
    const unit = def.key === 'liftHr' ? ['lifting day', 'lifting days'] : ['day', 'days'];
    const text = `${count} of ${of} ${of === 1 ? unit[0] : unit[1]}`;
    const lines = def.needs.length > 0 ? def.needs.map((need) => needLine(need, count)) : [NO_TRIAL_READS];
    return [{
      key: def.key,
      label: def.label,
      count,
      of,
      text,
      share: of === 0 ? 0 : Math.min(1, count / of),
      lines,
      spoken: `${def.label}: ${text}. ${lines.join(' ')}`,
    }];
  });
}

export const NO_TRIAL_READS = 'No Trial reads this yet.';

/**
 * "Weekday versus weekend needs at least 4 days in each group (8 or more in all): has 12 days." The rule is
 * named when the Trial withholds per group or per week; the count after it is the overall one, so a count at
 * or over the floor is necessary and not always enough.
 */
export function needLine(need: Need, count: number): string {
  const days = (n: number) => plural(n, 'day', 'days');
  const asks = need.rule ?? days(need.floor);
  return count >= need.floor
    ? `${need.trial} needs ${asks}: has ${days(count)}.`
    : `${need.trial} needs ${asks}: has ${days(count)}, under the floor.`;
}

/** Shown only when the server did not send the three counts (an older server). */
export const NOT_COUNTED =
  'Not counted here: the morning check-in, rated sets and how a session felt. Your server does not send those counts yet.';
export const COVERAGE_NOTE = `The last ${COVERAGE_DAYS} days, ending yesterday. A Trial needs its days in each group it compares, so a count above its floor is necessary but not always enough. Heart rate on lifting sessions is counted out of your lifting days. Counts only: nothing here changes a score or a plan, and nothing in the app reads it.`;
