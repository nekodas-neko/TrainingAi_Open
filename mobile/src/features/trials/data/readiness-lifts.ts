import { z } from 'zod';
import { normalizeDateParamIso, shiftDateStr } from '@trainingai/shared/date-utils';
import { formatCount } from '@trainingai/shared/format/number';
import { plural } from '@trainingai/shared/format/plural';
import { groupedComparison, type GroupResult } from '@trainingai/shared/health/grouped-comparison';
import { scoreBand, type ScoreBand } from '@trainingai/shared/health/score-band';
import { mean } from '@trainingai/shared/stats';
import { aboveUsual, bpm, figureText, withheldText } from './group-text';

/**
 * Does readiness predict my lifts? (#4738) The lifting days of the last 180, grouped by that morning's readiness
 * band (`scoreBand`, the labels the app already uses), with per band the days, the average session strength as
 * mean percent of the person's own one-rep-max baseline and the average set heart rate where recorded.
 * `/api/trials/lifting-sessions` gives each session's readiness, strength (`sessionMean1RmPct`) and set heart
 * rate; the grouping, the floor and the wording are here. A day with two sessions counts once, its figures the
 * mean of the two. Association only: it advises nothing and changes no score.
 */
export const LIFTING_DAYS = 180;

export const liftingSessionsSpec = {
  path: '/api/trials/lifting-sessions',
  query: { days: String(LIFTING_DAYS) },
  ttl: 300_000,
  // The sessions are this trial's own read: held in memory, never saved on the phone.
  cache: () => false,
  schema: z.object({
    sessions: z.array(
      z.object({
        startedAt: z.string(),
        date: z.string(),
        readiness: z.number().finite().nullable(),
        strengthPct: z.number().finite().nullable(),
        avgSetHr: z.number().finite().nullable(),
      }),
    ),
  }),
};
export type LiftingSession = z.infer<typeof liftingSessionsSpec.schema>['sessions'][number];

/** Best readiness first, as the app's bands read. */
export const BANDS = ['High', 'Moderate', 'Low'] as const satisfies readonly ScoreBand['label'][];
export type Band = (typeof BANDS)[number];
type Metric = 'strength' | 'hr';

export type ReadinessLifts = {
  groups: GroupResult<Band, Metric>[];
  /** Lifting days in the window. */
  liftingDays: number;
  /** Of those, days with no readiness score. */
  noReadiness: number;
  sentence: string;
};

export function readinessLifts(sessions: readonly LiftingSession[], today: string): ReadinessLifts {
  const from = shiftDateStr(today, -LIFTING_DAYS);
  const byDay = new Map<string, LiftingSession[]>();
  for (const s of sessions) {
    const date = normalizeDateParamIso(s.date);
    if (!date || date < from || date > today) continue;
    byDay.set(date, [...(byDay.get(date) ?? []), s]);
  }
  const rows: { group: Band; values: Record<Metric, number | null> }[] = [];
  let noReadiness = 0;
  for (const day of byDay.values()) {
    const readiness = day.find((s) => s.readiness !== null)?.readiness ?? null;
    if (readiness === null) {
      noReadiness += 1;
      continue;
    }
    rows.push({
      group: scoreBand(readiness).label,
      values: {
        strength: mean(day.map((s) => s.strengthPct).filter((v): v is number => v !== null)),
        hr: mean(day.map((s) => s.avgSetHr).filter((v): v is number => v !== null)),
      },
    });
  }
  const groups = groupedComparison(rows, BANDS, ['strength', 'hr'] as const);
  return { groups, liftingDays: byDay.size, noReadiness, sentence: sentenceOf(groups) };
}

/** The best band with a strength figure to show, or a plain "not enough days". */
function sentenceOf(groups: GroupResult<Band, Metric>[]): string {
  const g = groups.find((x) => x.metrics.strength.mean !== null);
  if (!g) return 'Not enough days in any readiness band yet.';
  return `On your ${g.group} readiness days your lifts ran ${aboveUsual(g.metrics.strength.mean!)} (${plural(g.metrics.strength.n, 'day', 'days')}).`;
}

export const bandName = (band: Band) => `${band} readiness`;

/** One band read whole, for the screen and for TalkBack: its name, its days, then each figure with its own count. */
export function bandLines(g: GroupResult<Band, Metric>): { title: string; lines: string[]; label: string } {
  const title = bandName(g.group);
  if (!g.enough) {
    const lines = [withheldText(g.days, 'days')];
    return { title, lines, label: `${title}: ${lines[0]}.` };
  }
  const lines = [
    `Lifts: ${figureText(g.metrics.strength, ['day', 'days'], aboveUsual)}`,
    `Average set heart rate: ${figureText(g.metrics.hr, ['day', 'days'], bpm)}`,
  ];
  return { title, lines, label: `${title}, ${plural(g.days, 'day', 'days')}. ${lines.join('. ')}.` };
}

export const leftOutText = (r: ReadinessLifts): string | null =>
  r.noReadiness === 0 ? null : `${formatCount(r.noReadiness)} lifting ${r.noReadiness === 1 ? 'day' : 'days'} left out: no readiness score.`;
