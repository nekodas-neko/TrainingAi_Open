import { normalizeDateParamIso } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import type { GroupFigure } from '@trainingai/shared/health/grouped-comparison';
import { withheldLine, withheldText } from './group-text';
import { durationText } from './sleep-debt';
import { TAG_MIN_MORNINGS, tagLabel, type TagComparison } from './tagged-mornings';
import { usableNightsOf, type WeekNight } from './weekday-weekend';

/**
 * What affects my night (#4612): one row per group of nights, with its name, its sleep hours and how many nights it
 * holds. The groups and their figures are the old three Trials' own; this file only lays one of them out as a row.
 */
export type NightRow = { key: string; title: string; count: string; value: string | null; note: string | null; label: string };

/** Each date's sleep in hours, from the nights the sleep figures count (not provisional, not partial). */
export function hoursByDate(nights: readonly WeekNight[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const night of usableNightsOf(nights)) {
    const date = normalizeDateParamIso(night.date);
    const hours = night.durationHours;
    if (date && typeof hours === 'number' && Number.isFinite(hours) && hours > 0 && !out.has(date)) out.set(date, hours);
  }
  return out;
}

const row = (key: string, title: string, count: string, value: string | null, note: string | null): NightRow => ({
  key,
  title,
  count,
  value,
  note,
  label: `${[title, count, value ? `sleep ${value}` : null, note].filter(Boolean).join(', ')}.`,
});

/** A meal or session group. `read` is false while the sleep nights are not in: no sleep figure and no count of it. */
export function groupRow(key: string, title: string, group: { days: number; enough: boolean }, sleep: GroupFigure, read: boolean): NightRow {
  const count = plural(group.days, 'night', 'nights');
  if (!group.enough) return row(key, title, count, null, withheldLine(group.days, 'nights'));
  if (!read) return row(key, title, count, null, null);
  if (sleep.mean === null) return row(key, title, count, null, `Sleep: ${withheldText(sleep.n, 'nights')}`);
  return row(key, title, count, durationText(Math.round(sleep.mean * 60)), sleep.n === group.days ? null : `Sleep from ${plural(sleep.n, 'night', 'nights')}`);
}

/** A tag's two groups: the tagged mornings and the others, each with its median time asleep. */
export function tagRows(c: TagComparison, read: boolean): NightRow[] {
  return (['tagged', 'others'] as const).map((side) => {
    const title = side === 'tagged' ? `After “${tagLabel(c.tag)}”` : `Other mornings, beside “${tagLabel(c.tag)}”`;
    const count = plural(side === 'tagged' ? c.tagged : c.others, 'morning', 'mornings');
    const asleep = c.figures.asleep[side];
    const key = `${c.tag}:${side}`;
    if (!c.enough) return row(key, title, count, null, withheldLine(side === 'tagged' ? c.tagged : c.others, 'mornings', TAG_MIN_MORNINGS));
    if (!read) return row(key, title, count, null, null);
    if (asleep.median === null) return row(key, title, count, null, `Sleep: ${withheldText(asleep.n, 'mornings', TAG_MIN_MORNINGS)}`);
    return row(key, title, count, durationText(asleep.median), asleep.n === (side === 'tagged' ? c.tagged : c.others) ? null : `Sleep from ${plural(asleep.n, 'morning', 'mornings')}`);
  });
}
