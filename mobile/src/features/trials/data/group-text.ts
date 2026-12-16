import { MIN_GROUP_N } from '@trainingai/shared/health/correlation';
import { notEnough, notEnoughInline } from './not-enough';
import { formatCount } from '@trainingai/shared/format/number';
import { formatBpm, formatMs } from '@trainingai/shared/format/units';
import { plural } from '@trainingai/shared/format/plural';
import type { GroupFigure } from '@trainingai/shared/health/grouped-comparison';

/**
 * The words the grouped trials (#4738) share, so a figure always reads with its group's count beside it and a
 * withheld one says so the same way everywhere. Percentages are whole; a figure with too few days has no number.
 */
export const withheldText = (n: number, noun: string, need = MIN_GROUP_N) => notEnoughInline(noun, n, need);
/** The same, as a line of its own. */
export const withheldLine = (n: number, noun: string, need = MIN_GROUP_N) => notEnough(noun, n, need);

/** "4% above your usual", "3% below your usual", "in line with your usual"; the sign is in the words. */
export function aboveUsual(pct: number): string {
  const r = Math.round(pct);
  return r === 0 ? 'in line with your usual' : `${formatCount(Math.abs(r))}% ${r > 0 ? 'above' : 'below'} your usual`;
}

/** One figure with its count: "118 bpm (9 days)", or "not enough days yet: 3 of at least 5". `render` words a number. */
export function figureText(figure: GroupFigure, noun: [string, string], render: (mean: number) => string): string {
  if (figure.mean === null) return withheldText(figure.n, noun[1]);
  return `${render(figure.mean)} (${plural(figure.n, noun[0], noun[1])})`;
}

export const bpm = formatBpm;
export const ms = formatMs;
export const minutes = (n: number) => `${formatCount(n)} min`;

