import { formatDateDisplay, shiftDateStr } from '@trainingai/shared/date-utils';
import { formatMinutes } from '@trainingai/shared/format/units';
import { plural } from '@trainingai/shared/format/plural';
import { MIN_GROUP_N } from '@trainingai/shared/health/correlation';
import { zoneSpec } from '../../health/data/models';
import { zoneWindowDays } from '../../health/data/zone-rows';
import { withheldLine } from './group-text';
import { spokenCard } from './spoken';
import { trainedDays } from './training-days';

/**
 * Zones by kind of day (#4865): over 12 weeks ending yesterday, the average minutes in zones 1 to 2 and in zones 3 to 5
 * on days you lifted, days you logged a run and every other day. The minutes are the zone-minutes read the Time in
 * Zones card uses; the route takes any range (it answers from a per-day cache and reaches back past 12 weeks), so the
 * window is asked for whole. A day's kind comes from `trainedDays`, the same reading of the lifting sessions and the
 * logged runs as Training days versus rest days. A day with a lift and a run counts in both the Lifting and the Run
 * row and not in Other, so the first two rows can add to more days than the window has. A day with no heart rate is left
 * out of every average, never counted as zero minutes. Counts and averages only; there is no ideal split.
 */
export const ZONE_WEEKS = 12;
export const ZONE_DAYS = ZONE_WEEKS * 7;

/** The 12 weeks ending yesterday; today is partial. Held in memory only: the window moves every day. */
export const zonesByDaySpec = (today: string) => ({ ...zoneSpec(shiftDateStr(today, -ZONE_DAYS), shiftDateStr(today, -1)), cache: () => false });

type Kind = 'lifting' | 'run' | 'other';
const KINDS: readonly Kind[] = ['lifting', 'run', 'other'];
const KIND_LABEL: Record<Kind, string> = { lifting: 'Lifting days', run: 'Run days', other: 'Other days' };

type ZoneDay = { day: string; seconds: readonly number[] };

export type KindRow = {
  kind: Kind;
  title: string;
  /** Days of this kind with heart rate. */
  days: number;
  /** Average minutes in zones 1 to 2 and in zones 3 to 5, or null under the floor. */
  low: number | null;
  high: number | null;
  text: string;
  label: string;
};

export type ZonesByDay = {
  rows: KindRow[];
  /** Days in the window that have heart rate, of the window's length. */
  covered: number;
  length: number;
  /** The first day with heart rate, or null with none. */
  first: string | null;
  coverage: string;
};

/** "41 min in zones 1 to 2, 9 min in zones 3 to 5". */
const zonesText = (low: number, high: number) => `${formatMinutes(low)} in zones 1 to 2, ${formatMinutes(high)} in zones 3 to 5`;

export function zonesByDay(
  today: string,
  zoneDays: readonly ZoneDay[],
  lifts: readonly { date: string }[],
  runs: readonly { date: string; activityType: string }[],
): ZonesByDay {
  const yesterday = shiftDateStr(today, -1);
  const window = zoneWindowDays(yesterday, ZONE_DAYS, zoneDays);
  const lifted = trainedDays(lifts, []);
  const ran = trainedDays([], runs);
  const sums: Record<Kind, { days: number; low: number; high: number }> = {
    lifting: { days: 0, low: 0, high: 0 },
    run: { days: 0, low: 0, high: 0 },
    other: { days: 0, low: 0, high: 0 },
  };
  let covered = 0;
  let first: string | null = null;
  for (const entry of window) {
    if (!entry.hasData) continue;
    covered += 1;
    first ??= entry.day;
    const [z1, z2, z3, z4, z5] = entry.seconds;
    const kinds: Kind[] = [];
    if (lifted.has(entry.day)) kinds.push('lifting');
    if (ran.has(entry.day)) kinds.push('run');
    if (kinds.length === 0) kinds.push('other');
    for (const kind of kinds) {
      sums[kind].days += 1;
      sums[kind].low += (z1 + z2) / 60;
      sums[kind].high += (z3 + z4 + z5) / 60;
    }
  }
  const rows = KINDS.map((kind): KindRow => {
    const { days, low, high } = sums[kind];
    const title = KIND_LABEL[kind];
    const enough = days >= MIN_GROUP_N;
    const text = enough ? zonesText(low / days, high / days) : withheldLine(days, 'days');
    return {
      kind,
      title,
      days,
      low: enough ? low / days : null,
      high: enough ? high / days : null,
      text,
      label: `${title}, ${plural(days, 'day', 'days')}. ${spokenCard(text)}`,
    };
  });
  const coverage =
    covered === 0
      ? ''
      : `Heart rate is on ${covered} of the last ${ZONE_DAYS} days${covered < ZONE_DAYS && first ? `, the first on ${formatDateDisplay(first, 'short')}` : ''}. Days without it are left out, not counted as zero.`;
  return { rows, covered, length: ZONE_DAYS, first, coverage };
}

export const ZONES_NOTE = `Averages for each kind of day over the ${ZONE_WEEKS} weeks before today, from the days with heart rate. A day with a lift and a run counts in both Lifting days and Run days; Other days are the rest. A kind needs at least ${MIN_GROUP_N} days before its averages show. No split is better than another, and nothing in the app reads this.`;
