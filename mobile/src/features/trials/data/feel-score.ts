import { formatCount } from '@trainingai/shared/format/number';
import { plural } from '@trainingai/shared/format/plural';
import { groupedComparison, type GroupResult } from '@trainingai/shared/health/grouped-comparison';
import { storedOrderLabels } from '@trainingai/shared/types/day-checkin';
import { figureText, withheldLine } from './group-text';

/**
 * Feel against score (#4879): the mornings the person tapped a recovery answer, grouped by that answer, each group with
 * the readiness number the app stored that day and its count. The answer is the 1 to 5 as it sits on the screen (5 is
 * "Recovered"); it is stored the other way round (1 is best), so it is turned back here with `6 − stored`, the same way
 * the scale selector maps it. Only a tapped answer counts: a prefill the person never touched is not their answer, so
 * it is left out and counted. The readiness is the day's stored score on the current scale, as `/api/behaviour-days`
 * returns it; nothing here works a score out, and no group is right or wrong. The grouping, the average and the
 * 5-morning floor are `groupedComparison`.
 */
export const FEEL_POSITIONS = ['1', '2', '3', '4', '5'] as const;
export type FeelPosition = (typeof FEEL_POSITIONS)[number];

export type FeelDay = {
  date: string;
  perceivedRecovery?: number | null;
  perceivedRecoveryTouched?: boolean | null;
  readinessScore?: number | null;
};

export type FeelView = {
  groups: GroupResult<FeelPosition, 'readiness'>[];
  /** Mornings with a tapped answer. */
  counted: number;
  /** Mornings with an answer the person never tapped: left out. */
  untouched: number;
};

const isStored = (value: unknown): value is 1 | 2 | 3 | 4 | 5 => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5;

export function feelView(days: readonly FeelDay[]): FeelView {
  const rows: { group: FeelPosition; values: { readiness: number | null } }[] = [];
  const seen = new Set<string>();
  let untouched = 0;
  for (const day of days) {
    if (seen.has(day.date) || !isStored(day.perceivedRecovery)) continue;
    seen.add(day.date);
    if (day.perceivedRecoveryTouched !== true) {
      untouched += 1;
      continue;
    }
    const score = day.readinessScore;
    rows.push({
      group: String(6 - day.perceivedRecovery) as FeelPosition,
      values: { readiness: typeof score === 'number' && Number.isFinite(score) && score > 0 ? score : null },
    });
  }
  return { groups: groupedComparison(rows, FEEL_POSITIONS, ['readiness'] as const), counted: rows.length, untouched };
}

/** The word on the scale for a position: 1 "Wrecked" to 5 "Recovered". */
export const positionWord = (position: FeelPosition) => storedOrderLabels('perceivedRecovery')[5 - Number(position)];

export type FeelLines = { title: string; count: string; lines: string[]; label: string };

/** One group read whole, for the screen and for TalkBack. */
export function feelGroupLines(g: GroupResult<FeelPosition, 'readiness'>): FeelLines {
  const title = `Mornings you said ${g.group} of 5 (${positionWord(g.group)})`;
  const count = plural(g.days, 'morning', 'mornings');
  const lines = g.enough
    ? [`Readiness stored that morning: ${figureText(g.metrics.readiness, ['morning', 'mornings'], (v) => `averaged ${formatCount(Math.round(v))}`)}`]
    : [withheldLine(g.days, 'mornings')];
  return { title, count, lines, label: `${title}, ${count}. ${lines.join('. ')}.` };
}

/** The mornings left out, with the reason. */
export function feelLeftOut(view: FeelView): string[] {
  return view.untouched > 0
    ? [`${plural(view.untouched, 'morning', 'mornings')} left out: the answer was never tapped, so it is a suggestion on the screen, not your answer.`]
    : [];
}

export const FEEL_NOTE =
  'Each group shows the readiness number the app stored that morning, as stored. It does not change that number, and no group is the right or the wrong one. A group needs at least 5 mornings before an average is shown. This shows what happened, not what causes it.';
