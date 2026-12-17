import { formatDateDisplay, normalizeDateParamIso, shiftDateStr } from '@trainingai/shared/date-utils';
import { notEnoughInline } from './not-enough';
import { formatFixed } from '@trainingai/shared/format/number';
import { plural } from '@trainingai/shared/format/plural';
import { formatKg } from '@trainingai/shared/format/units';
import { yearRowsSpec } from './year-rows';

/**
 * Recomp lens (#4754): weight, waist and, from a scale, fat-free mass and skeletal muscle, over the last 8 and
 * 12 weeks side by side. It reads the year of body rows the Tape trial reads (one saved view) and adds no
 * derivation: fat-free mass and skeletal muscle are the scale's own stored readings (`fatFreeMassKg`,
 * `skeletalMusclePct`, as the Body screen's scale list shows them), never one worked out from weight and body
 * fat. A change is the first reading in the window to the last. Under two readings in a window that figure
 * says "not enough readings".
 */
export const RECOMP_WEEKS = [8, 12] as const;
export const recompRowsSpec = yearRowsSpec;
/** Weight within this of unchanged reads as "about the same". Scale noise day to day is larger. */
export const FLAT_WEIGHT_KG = 0.5;
/** A waist change smaller than this is not called a change. */
export const WAIST_DROP_CM = 1;

export type Row = { date: string; [field: string]: unknown };
type Reading = { date: string; value: number };

export const FIGURES = [
  { key: 'weightKg', label: 'Weight', scale: false },
  { key: 'waistCm', label: 'Waist', scale: false },
  { key: 'fatFreeMassKg', label: 'Fat-free mass', scale: true },
  { key: 'skeletalMusclePct', label: 'Skeletal muscle', scale: true },
] as const;
type FigureKey = (typeof FIGURES)[number]['key'];

export type Line = { key: FigureKey; label: string; text: string; change: number | null; readings: number };
export type Window = { weeks: number; title: string; count: string; lines: Line[]; note: string | null; spoken: string };

export const valueText = (key: FigureKey, value: number) =>
  key === 'weightKg' || key === 'fatFreeMassKg' ? formatKg(value) : key === 'waistCm' ? `${formatFixed(value, 1)} cm` : `${formatFixed(value, 1)}%`;
export const changeText = (key: FigureKey, diff: number) => {
  const text = valueText(key, Math.abs(diff)).replace(/^(.*)%$/, '$1 points');
  const shown = Number.parseFloat(text);
  return `${diff > 0 && shown !== 0 ? '+' : diff < 0 && shown !== 0 ? '−' : ''}${text}`;
};

/** One figure's readings inside the window: the last reading of each day, oldest first, leaving out an absent or impossible value. */
export function readingsOf(rows: readonly Row[], key: FigureKey, from: string, to: string): Reading[] {
  const byDay = new Map<string, number>();
  for (const row of rows) {
    const date = normalizeDateParamIso(row.date);
    const value = row[key];
    if (date && date >= from && date <= to && typeof value === 'number' && Number.isFinite(value) && value > 0) byDay.set(date, value);
  }
  return [...byDay.entries()].map(([date, value]) => ({ date, value })).sort((a, b) => a.date.localeCompare(b.date));
}

export function recomp(rows: readonly Row[], today: string): Window[] {
  return RECOMP_WEEKS.map((weeks) => {
    const from = shiftDateStr(today, -(weeks * 7 - 1));
    const lines: Line[] = [];
    for (const { key, label, scale } of FIGURES) {
      const readings = readingsOf(rows, key, from, today);
      // A scale figure with no reading at all is not a row: there is no scale in this window.
      if (readings.length === 0 && scale) continue;
      if (readings.length < 2) {
        lines.push({ key, label, text: `${label}: ${notEnoughInline('readings', readings.length, 2)}`, change: null, readings: readings.length });
        continue;
      }
      const first = readings[0];
      const last = readings[readings.length - 1];
      const change = last.value - first.value;
      lines.push({
        key,
        label,
        change,
        readings: readings.length,
        text: `${label}: ${changeText(key, change)}, ${valueText(key, first.value)} on ${formatDateDisplay(first.date, 'short')} to ${valueText(key, last.value)} on ${formatDateDisplay(last.date, 'short')} (${plural(readings.length, 'reading', 'readings')})`,
      });
    }
    const weight = lines.find((line) => line.key === 'weightKg')?.change;
    const waist = lines.find((line) => line.key === 'waistCm')?.change;
    const note =
      weight != null && waist != null && Math.abs(weight) <= FLAT_WEIGHT_KG && waist <= -WAIST_DROP_CM
        ? `Your weight is about the same (${changeText('weightKg', weight)}) and your waist is down ${valueText('waistCm', -waist)}.`
        : null;
    const title = `Last ${weeks} weeks`;
    const count = `${formatDateDisplay(from, 'short')} to ${formatDateDisplay(today, 'short')}`;
    return {
      weeks,
      title,
      count,
      lines,
      note,
      spoken: `${title}, ${count}. ${[...lines.map((line) => `${line.text}.`), ...(note ? [note] : [])].join(' ')}`,
    };
  });
}

export const RECOMP_EMPTY = 'No weight, waist or scale readings in the last 12 weeks, so there is nothing to compare yet.';
export const RECOMP_NOTE =
  'The change is the first reading in the window to the last. Fat-free mass and skeletal muscle are the figures your scale stored, so they appear only when you have weighed in on it. A figure with fewer than two readings in a window says "not enough readings" instead of a change. This compares readings; it does not say what caused them.';
