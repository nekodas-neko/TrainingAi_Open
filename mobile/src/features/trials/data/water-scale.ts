import { normalizeDateParamIso, shiftDateStr } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { formatKg } from '@trainingai/shared/format/units';
import { median, roundTo } from '@trainingai/shared/stats';
import { notEnoughInline } from './not-enough';
import { yearRowsSpec } from './year-rows';

/**
 * Water and the scale (#4871): over the last 90 days, the change in the next morning's weigh-in on days with 2.5 litres
 * of water or more, beside days under 1.5 litres. Each figure is the middle value (the shared `median`) of those days'
 * changes, with its count, and a group of fewer than `WATER_MIN_DAYS` days shows no figure. It shows a link between two
 * logged things, never a cause, and sets no water target.
 *
 * Water is the body row's `waterMl`; a day with none logged (or zero, which is a day nothing was logged) is not in
 * either group. A weigh-in is the body row's `weightKg`. The change for a day is the next day's weigh-in minus that
 * day's own, so a day needs both, and a day with no next-morning weigh-in is left out and counted. Dates are local days.
 */
export const WATER_DAYS = 90;
export const WATER_MIN_DAYS = 8;
export const HIGH_ML = 2500;
export const LOW_ML = 1500;

/** The year of body rows, the read the other body Trials share. */
export const waterRowsSpec = yearRowsSpec;

type Row = { date: string; waterMl?: number | null; weightKg?: number | null };

export type WaterGroup = {
  key: 'high' | 'low';
  label: string;
  /** Days with a next-morning change. */
  n: number;
  /** The median change in kg (next morning minus that day), or null under the floor. */
  medianKg: number | null;
};

export type WaterView = {
  from: string;
  to: string;
  groups: [WaterGroup, WaterGroup];
  /** Days with water logged in the window, in either group. */
  waterDays: number;
  /** Of those, days left out because the day or the next morning has no weigh-in. */
  leftOut: number;
};

export const waterWindow = (today: string) => ({ from: shiftDateStr(today, -WATER_DAYS), to: shiftDateStr(today, -1) });

const positive = (value: number | null | undefined) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null);

export function waterView(rows: readonly Row[], today: string): WaterView {
  const { from, to } = waterWindow(today);
  const water = new Map<string, number>();
  const weight = new Map<string, number>();
  for (const row of rows) {
    const date = normalizeDateParamIso(row.date);
    if (!date) continue;
    const ml = positive(row.waterMl);
    const kg = positive(row.weightKg);
    if (ml !== null) water.set(date, ml);
    if (kg !== null) weight.set(date, kg);
  }
  const changes = { high: [] as number[], low: [] as number[] };
  let waterDays = 0;
  let leftOut = 0;
  for (const [date, ml] of water) {
    if (date < from || date > to) continue;
    const group = ml >= HIGH_ML ? 'high' : ml < LOW_ML ? 'low' : null;
    if (!group) continue;
    waterDays += 1;
    const before = weight.get(date);
    const after = weight.get(shiftDateStr(date, 1));
    if (before === undefined || after === undefined) leftOut += 1;
    else changes[group].push(after - before);
  }
  const group = (key: 'high' | 'low', label: string): WaterGroup => ({
    key,
    label,
    n: changes[key].length,
    medianKg: changes[key].length >= WATER_MIN_DAYS ? median(changes[key]) : null,
  });
  return {
    from,
    to,
    waterDays,
    leftOut,
    groups: [group('high', 'Days with 2.5 l or more of water'), group('low', 'Days under 1.5 l of water')],
  };
}

/** No day in either group has a pair of weigh-ins: there is nothing to compare. */
export const waterEmpty = (view: WaterView) => view.groups.every((g) => g.n === 0);

/** "a median of 0.3 kg above the day before"; the direction is in the words, and a zero reads as no change. */
export function changeText(kg: number): string {
  const r = roundTo(kg, 1);
  if (r === 0) return 'about the same as the day before';
  return `a median of ${formatKg(Math.abs(r))} ${r > 0 ? 'above' : 'below'} the day before`;
}

/** One group's line: its figure and count, or the count and the floor when it has too few days. */
export function groupText(group: WaterGroup): string {
  if (group.medianKg === null) return notEnoughInline('days', group.n, WATER_MIN_DAYS);
  return `the next morning’s weigh-in was ${changeText(group.medianKg)} (${plural(group.n, 'day', 'days')})`;
}

export const leftOutLine = (view: WaterView): string | null =>
  view.leftOut === 0 ? null : `${plural(view.leftOut, 'day', 'days')} left out: no weigh-in that day or the next morning.`;

export const WATER_NOTE = `The last ${WATER_DAYS} days, not counting today. Days between 1.5 and 2.5 l are in neither group, and a group needs at least ${WATER_MIN_DAYS} days before a figure shows. The figure is the middle change in your weigh-in from that day to the next morning. It shows two things that happened together, not why, and it sets no water target. Nothing in the app reads it.`;
