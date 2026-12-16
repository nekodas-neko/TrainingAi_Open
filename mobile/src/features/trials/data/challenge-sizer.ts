import { z } from 'zod';
import { shiftDateStr, weekStartForDay } from '@trainingai/shared/date-utils';
import { formatCount, formatVolumeKg } from '@trainingai/shared/format/number';
import { plural } from '@trainingai/shared/format/plural';
import { CHALLENGE_DAYS } from '@trainingai/shared/validation/friend-challenges';
import { TEAM_TARGET_MAX, TEAM_WEEK_MAX_INVITEES } from './friend-challenges.ts';

/**
 * Challenge sizer (#4829): a read-only page for choosing a team week's target with real figures in view. Your
 * last four finished weeks, each friend's week so far from the leaderboard, and the two added together. It starts
 * nothing, sends nothing and suggests no number.
 *
 * Your weeks come from the year review's windowed read (`/api/year-review?from=&to=`, the read Your month uses),
 * whose session count and volume are the app's own sums over finished workouts: the volume is the stored
 * `exercise_logs.volume`, the sum a challenge scores. Nothing is worked out again here. The leaderboard's
 * weekly figures are for the local Monday-to-Sunday week so far, the same week the windows below end before.
 */
export const SIZER_WEEKS = 4;

export type SizerWindow = { from: string; to: string };

/** The four local weeks before this one, oldest first, each Monday to Sunday. */
export function sizerWindows(today: string): SizerWindow[] {
  const thisMonday = weekStartForDay(today);
  return Array.from({ length: SIZER_WEEKS }, (_, index) => {
    const from = shiftDateStr(thisMonday, -7 * (SIZER_WEEKS - index));
    return { from, to: shiftDateStr(from, 6) };
  });
}

/** One finished week's read. Held in memory only, so switching the Trial off leaves nothing saved to forget. */
export const sizerWeekSpec = (window: SizerWindow) => ({
  path: '/api/year-review',
  query: { from: window.from, to: window.to },
  ttl: 1_800_000,
  cache: () => false,
  schema: z.object({
    sessionCount: z.number().finite(),
    totalVolumeKg: z.number().finite(),
    window: z.object({ from: z.string(), to: z.string() }).nullish(),
  }),
});

export type OwnWeek = { sessions: number; volumeKg: number };

/**
 * The answer, only if it is for this week. A server that predates the window ignores `from` and `to` and answers
 * the whole year with no `window`: that is dropped here rather than shown as a week.
 */
export function ownWeek(
  window: SizerWindow,
  answer: { sessionCount: number; totalVolumeKg: number; window?: { from: string; to: string } | null } | null | undefined,
): OwnWeek | null {
  if (!answer?.window || answer.window.from !== window.from || answer.window.to !== window.to) return null;
  return { sessions: answer.sessionCount, volumeKg: answer.totalVolumeKg };
}

/** The parts of a leaderboard entry the sizer reads (`leaderboardSpec`); no new field. */
export type SizerEntry = { userId: string; displayName: string; isSelf: boolean; weeklySessions: number; weeklyVolumeKg: number };

export type SizerMetric = 'sessions' | 'volume';
export type SizerLine = { key: string; heading: string; text: string };
export type SizerSection = { metric: SizerMetric; title: string; lines: SizerLine[]; spoken: string };

const figure = (metric: SizerMetric, value: number) => (metric === 'sessions' ? formatCount(value) : formatVolumeKg(value));
const total = (metric: SizerMetric, value: number) => (metric === 'sessions' ? plural(value, 'session', 'sessions') : formatVolumeKg(value));
const entryValue = (metric: SizerMetric, entry: SizerEntry) => (metric === 'sessions' ? entry.weeklySessions : entry.weeklyVolumeKg);
const ownValue = (metric: SizerMetric, week: OwnWeek) => (metric === 'sessions' ? week.sessions : week.volumeKg);

/**
 * The page's text for one measure. Plain sums and plain lists, no "we think" and no target.
 * `own` is your four finished weeks, oldest first. Friends are listed A to Z, you last.
 */
export function sizerSection(metric: SizerMetric, own: readonly OwnWeek[], entries: readonly SizerEntry[]): SizerSection {
  const friends = entries.filter((entry) => !entry.isSelf).sort((a, b) => a.displayName.localeCompare(b.displayName));
  const self = entries.find((entry) => entry.isSelf) ?? null;
  const weeks = own.map((week) => figure(metric, ownValue(metric, week)));
  const lines: SizerLine[] = [
    {
      key: 'own',
      heading: `Your last ${SIZER_WEEKS} weeks`,
      text: `${weeks.join(', ')}${metric === 'sessions' ? ' sessions' : ''}`,
    },
  ];
  if (friends.length === 0) {
    lines.push({ key: 'week', heading: 'This week so far', text: 'No friends yet, so there is nobody to set beside you.' });
  } else {
    const parts = [...friends, ...(self ? [self] : [])].map((entry) => `${entry.isSelf ? 'you' : entry.displayName} ${figure(metric, entryValue(metric, entry))}`);
    lines.push({ key: 'week', heading: 'This week so far', text: parts.join(', ') });
    const together = [...friends, ...(self ? [self] : [])].reduce((sum, entry) => sum + entryValue(metric, entry), 0);
    lines.push({ key: 'together', heading: 'Added together this week so far', text: total(metric, together) });
  }
  const title = metric === 'sessions' ? 'Workout sessions' : 'Lifting volume';
  return { metric, title, lines, spoken: `${title}. ${lines.map((line) => `${line.heading}: ${line.text}.`).join(' ')}` };
}

/** The limits a team week is started within, from the constants the start sheet uses. */
export function sizerLimits(): string {
  return `A team week runs ${CHALLENGE_DAYS} days with up to ${plural(TEAM_WEEK_MAX_INVITEES, 'friend', 'friends')}. Its target can be 1 to ${formatCount(TEAM_TARGET_MAX.sessions)} sessions or up to ${formatVolumeKg(TEAM_TARGET_MAX.volume)}.`;
}

/** Said under the figures: what they are, and that nothing here starts or sends anything. */
export const SIZER_NOTE =
  'Your weeks are Monday to Sunday and finished weeks only. Friends’ figures are the week so far that your friends already see on the leaderboard; last week’s are not available. A finished workout with no exercise logged counts here but not in a challenge. Nothing here starts a challenge or sends anything.';
