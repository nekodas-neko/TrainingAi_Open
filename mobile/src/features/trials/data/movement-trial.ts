import { PATTERN_LABEL, movementBalance } from '@trainingai/shared/health/movement-balance';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import type { MovementPattern } from '@trainingai/shared/muscles';

/** The window the trial reads: today and the 27 days before it, four whole weeks. */
export const MOVEMENT_WINDOW_DAYS = 28;

export const movementWindow = (today: string) => ({
  from: shiftDateStr(today, -(MOVEMENT_WINDOW_DAYS - 1)),
  to: today,
});

// Whole numbers read as they are; a half set (a secondary muscle counts half) keeps its tenth.
export function setsText(sets: number) {
  const value = Math.round(sets * 10) / 10;
  return plural(value, 'set', 'sets');
}

const percentText = (value: number, total: number) =>
  total > 0 ? `${Math.round((value / total) * 100)}%` : '0%';

/**
 * Sets by push, pull and legs, and by upper and lower body, from the per-muscle sets the Training tab
 * already reads. The muscle-to-pattern mapping is `movementPattern` in the shared package, through
 * `movementBalance`; here upper is push plus pull and lower is legs. Core and lower back sit in
 * neither and are shown on their own. Numbers only: there is no target and no verdict.
 */
export function movementTrialView(muscles: readonly { muscle: string; sets: number }[]) {
  const { rows, total } = movementBalance([...muscles]);
  const by = Object.fromEntries(rows.map((row) => [row.pattern, row.sets])) as Record<MovementPattern, number>;
  const row = (key: string, label: string, sets: number) => ({
    key,
    label,
    sets,
    text: setsText(sets),
    percent: percentText(sets, total),
  });
  return {
    total,
    patterns: rows.map((entry) => row(entry.pattern, PATTERN_LABEL[entry.pattern], entry.sets)),
    halves: [
      row('upper', 'Upper body', by.push + by.pull),
      row('lower', 'Lower body', by.legs),
      row('core', PATTERN_LABEL.other, by.other),
    ],
  };
}
