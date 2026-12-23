import { z } from 'zod';
import { formatCount } from '@trainingai/shared/format/number';
import { plural } from '@trainingai/shared/format/plural';
import { MIN_GROUP_N } from '@trainingai/shared/health/correlation';
import { median } from '@trainingai/shared/stats';
import { withheldText } from './group-text';
import { formatSessionLength, spokenDurations } from '@trainingai/shared/format/units';

/**
 * Where the session time goes (#4767): for the latest 20 completed lifting sessions, the total minutes, the minutes
 * under load, resting between sets, between exercises and everything else, with the median of each, and for each
 * lift the median rest you took beside the rest your plan set. `/api/trials/session-time` does the splitting with
 * the admin Time Audit's own arithmetic (pauses taken off, a runaway timer dropped), so the phone only takes
 * medians and words them. A median needs 5 sessions (or 5 rests) before it shows. Descriptive: it compares nothing
 * to a standard and advises nothing.
 */
export const SESSIONS = 20;

const minute = z.number().finite().nonnegative();
export const sessionTimeSpec = {
  path: '/api/trials/session-time',
  query: { sessions: String(SESSIONS) },
  ttl: 300_000,
  // The sessions are this trial's own read: held in memory, never saved on the phone.
  cache: () => false,
  schema: z.object({
    sessions: z.array(
      z.object({
        date: z.string(),
        startedAt: z.string(),
        totalMin: minute,
        loadMin: minute,
        restMin: minute,
        betweenMin: minute,
        otherMin: minute,
      }),
    ),
    lifts: z.array(
      z.object({
        exerciseName: z.string(),
        restSets: z.number().int().nonnegative(),
        medianRestSec: z.number().finite().nullable(),
        plannedSets: z.number().int().nonnegative(),
        medianPlannedSec: z.number().finite().nullable(),
      }),
    ),
    considered: z.number().int().nonnegative(),
    runaway: z.number().int().nonnegative(),
  }),
};
export type SessionTime = z.infer<typeof sessionTimeSpec.schema>;
export type TimedSession = SessionTime['sessions'][number];
export type LiftRest = SessionTime['lifts'][number];

const PARTS = [
  { key: 'totalMin', label: 'Total time' },
  { key: 'loadMin', label: 'Under load' },
  { key: 'restMin', label: 'Resting between sets' },
  { key: 'betweenMin', label: 'Between exercises' },
  { key: 'otherMin', label: 'Everything else' },
] as const;

export type Figure = { key: (typeof PARTS)[number]['key']; label: string; median: number | null; text: string };

export type SessionTimeView = {
  sessions: number;
  enough: boolean;
  figures: Figure[];
  /** One plain line of the medians; null while there are too few sessions. */
  summary: string | null;
  /** The card's TalkBack label: every figure with its label and the count. */
  label: string;
  /** "2 sessions left out: a set or a rest timer ran on." or null. */
  leftOut: string | null;
};


export function sessionTimeView(data: SessionTime): SessionTimeView {
  const n = data.sessions.length;
  const enough = n >= MIN_GROUP_N;
  const count = plural(n, 'session', 'sessions');
  const figures: Figure[] = PARTS.map(({ key, label }) => {
    const m = enough ? median(data.sessions.map((s) => s[key])) : null;
    return { key, label, median: m, text: m === null ? withheldText(n, 'sessions') : `${formatSessionLength(m)} (${count})` };
  });
  const [total, load, rest, between, other] = figures;
  const summary = enough
    ? `The median session ran ${formatSessionLength(total.median!)}: ${formatSessionLength(load.median!)} under load, ${formatSessionLength(rest.median!)} resting between sets, ${formatSessionLength(between.median!)} between exercises and ${formatSessionLength(other.median!)} for everything else.`
    : null;
  const label = spokenDurations(enough
    ? `Median of your last ${count}. ${figures.map((f) => `${f.label}: ${f.text}`).join('. ')}.`
    : `Median of your last ${count}: ${withheldText(n, 'sessions')}.`);
  const leftOut =
    data.runaway > 0 ? `${plural(data.runaway, 'session', 'sessions')} left out: a set or a rest timer ran on.` : null;
  return { sessions: n, enough, figures, summary, label, leftOut };
}

/** "45 s", "2 min", "2 min 30 s". */
export function restText(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${formatCount(s)} s`;
  const minutes = Math.floor(s / 60);
  const rest = s % 60;
  return rest === 0 ? `${formatCount(minutes)} min` : `${formatCount(minutes)} min ${rest} s`;
}

export type LiftLine = { key: string; name: string; text: string; label: string };

/** Each lift's median rest beside its planned rest, with the count of sets behind each; a median under 5 sets shows no number. */
export function liftLines(lifts: readonly LiftRest[]): LiftLine[] {
  return lifts.map((l) => {
    const actual =
      l.medianRestSec !== null && l.restSets >= MIN_GROUP_N
        ? `${restText(l.medianRestSec)} (${plural(l.restSets, 'set', 'sets')})`
        : withheldText(l.restSets, 'sets');
    const planned =
      l.medianPlannedSec !== null && l.plannedSets >= MIN_GROUP_N
        ? `${restText(l.medianPlannedSec)} (${plural(l.plannedSets, 'set', 'sets')})`
        : l.plannedSets === 0
          ? 'none set'
          : withheldText(l.plannedSets, 'sets');
    return {
      key: l.exerciseName,
      name: l.exerciseName,
      text: `Rest: ${actual}, planned: ${planned}`,
      label: `${l.exerciseName}, median rest: ${actual}. Planned rest: ${planned}.`,
    };
  });
}

/** Whether there is anything to show; none is an empty state the screen words itself. */
export const hasSessions = (data: SessionTime) => data.sessions.length > 0;
