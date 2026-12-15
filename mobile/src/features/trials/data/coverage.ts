import { normalizeDateParamIso, shiftDateStr } from '@trainingai/shared/date-utils';
import { MIN_GROUP_N } from '@trainingai/shared/health/correlation';
import { plural } from '@trainingai/shared/format/plural';
import { MIN_WEIGH_INS } from '@trainingai/shared/nutrition/adaptive-tdee';
import type { BehaviourDayRow } from './behaviour-trial';
import {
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
 * count one, and so on. It adds no route. The 30 days end yesterday, as the other Trials' windows do.
 */
export const COVERAGE_DAYS = 30;

export const coverageRange = (today: string) => ({ from: shiftDateStr(today, -COVERAGE_DAYS), to: shiftDateStr(today, -1) });

export type CoverageKey = 'food' | 'weighIn' | 'sleep' | 'checkin' | 'liftHr';
type Need = { trial: string; floor: number };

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
      { trial: 'Training days versus rest days', floor: MIN_GROUP_N },
      { trial: 'Weekday versus weekend', floor: MIN_GROUP_N },
    ],
  },
  {
    key: 'weighIn',
    label: 'A weigh-in',
    basis: 'days with a weight',
    needs: [
      { trial: 'Weekly reality check', floor: MIN_WEIGH_INS },
    ],
  },
  {
    key: 'sleep',
    label: 'A measured sleep night',
    basis: 'mornings with a measured night’s sleep',
    needs: [
      { trial: 'Training days versus rest days', floor: MIN_GROUP_N },
      { trial: 'Weekday versus weekend', floor: MIN_GROUP_N },
      { trial: 'Sleep regularity', floor: MIN_GROUP_N },
    ],
  },
  {
    key: 'checkin',
    label: 'An evening check-in',
    basis: 'days with an evening check-in answer',
    needs: [
      { trial: 'Behaviour insights', floor: MIN_GROUP_N },
      { trial: 'Self-experiments', floor: MIN_GROUP_N },
    ],
  },
  {
    key: 'liftHr',
    label: 'Heart rate on lifting sessions',
    basis: 'lifting days with a heart rate on a set',
    needs: [
      { trial: 'Readiness and lifts', floor: MIN_GROUP_N },
      { trial: 'Best time to train', floor: MIN_GROUP_N },
    ],
  },
];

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
  const counts: Record<CoverageKey, { count: number; of: number }> = {
    food: { count: food.size, of: COVERAGE_DAYS },
    weighIn: { count: weighIn.size, of: COVERAGE_DAYS },
    sleep: { count: sleep.size, of: COVERAGE_DAYS },
    checkin: { count: checkin.size, of: COVERAGE_DAYS },
    liftHr: { count: liftHr.size, of: liftingDays.size },
  };
  return DEFS.map((def) => {
    const { count, of } = counts[def.key];
    const unit = def.key === 'liftHr' ? ['lifting day', 'lifting days'] : ['day', 'days'];
    const text = `${count} of ${of} ${of === 1 ? unit[0] : unit[1]}`;
    const lines = def.needs.map((need) => needLine(need, count));
    return {
      key: def.key,
      label: def.label,
      count,
      of,
      text,
      share: of === 0 ? 0 : Math.min(1, count / of),
      lines,
      spoken: `${def.label}: ${text}. ${lines.join(' ')}`,
    };
  });
}

/** "Weekday versus weekend needs 5 days: has them." or "…: 3 days, under the 5 it needs." */
export function needLine(need: Need, count: number): string {
  const days = (n: number) => plural(n, 'day', 'days');
  return count >= need.floor
    ? `${need.trial} needs ${days(need.floor)}: has ${days(count)}.`
    : `${need.trial} needs ${days(need.floor)}: has ${days(count)}, under the floor.`;
}

export const NOT_COUNTED =
  'Not counted here: the morning check-in, rated sets and how a session felt. No Trial reads them yet, so there is nothing to count them from.';
export const COVERAGE_NOTE = `The last ${COVERAGE_DAYS} days, ending yesterday. A Trial needs its days in each group it compares, so a count above its floor is necessary but not always enough. Heart rate on lifting sessions is counted out of your lifting days. Counts only: nothing here changes a score or a plan, and nothing in the app reads it.`;
