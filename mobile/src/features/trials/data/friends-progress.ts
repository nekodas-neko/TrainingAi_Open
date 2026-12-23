import { daysBetweenDateStrs, toAestDay, weekStartForDay } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';

/** The parts of a leaderboard entry these trials read (`leaderboardSpec`); no new field. */
export type EntryLike = {
  userId: string;
  displayName: string;
  avatar: string | null;
  isSelf: boolean;
  weeklySessions: number;
  weeklyStreak: number;
  allTimeStreak: number;
  /** Sent by newer servers (#4635); absent from an older one, so every read has a fallback. */
  currentStreak?: number;
  lastTrainedDate?: string | null;
};
/** The parts of a feed event they read (`feedSpec`). */
export type EventLike = {
  type: string;
  userId: string;
  occurredAt: string;
  payload: { exerciseName?: string; achievementName?: string; [other: string]: unknown };
};

/** The feed's line for a finished session: the server sends it as an `achievement` event with this name. */
export const SESSION_EVENT_NAME = 'Workout completed';

export type WeekCard = {
  /** Friends with the most sessions this week; empty when no friend trained. */
  mostSessions: { names: string[]; sessions: number };
  /** Friends who set a personal record this week, most records first. */
  records: { userId: string; name: string; count: number }[];
  /** The longest streaks among friends, longest first, at most three: current ones when the server sends them, else the best. */
  streaks: { userId: string; name: string; days: number }[];
  /** True when `streaks` are current streaks (newer server), false when they are best streaks (older server). */
  streaksAreCurrent: boolean;
  /** Where you stand this week: place among everyone who trained, or null when you have not. */
  you: { sessions: number; place: number; of: number; tied: boolean } | null;
  /** True when no friend has a session this week. */
  quiet: boolean;
};

/**
 * Friends' week, from the leaderboard and feed exactly as they are sent. The week is the local one,
 * Monday to Sunday in `timezone`: a record counts when the day it was set (in that zone) is this week's
 * Monday or later. The feed holds only the latest 50 events, so a very busy week can be longer than it.
 */
export function weekCard(
  entries: readonly EntryLike[],
  events: readonly EventLike[],
  today: string,
  timezone: string | null | undefined,
): WeekCard {
  const monday = weekStartForDay(today);
  const friends = entries.filter((entry) => !entry.isSelf);
  const self = entries.find((entry) => entry.isSelf) ?? null;
  const top = Math.max(0, ...friends.map((entry) => entry.weeklySessions));
  const mostSessions = {
    names: top > 0 ? friends.filter((entry) => entry.weeklySessions === top).map((entry) => entry.displayName) : [],
    sessions: top,
  };
  const names = new Map(friends.map((entry) => [entry.userId, entry.displayName]));
  const counts = new Map<string, number>();
  for (const event of events) {
    if (event.type !== 'pr' || !names.has(event.userId) || !event.payload.exerciseName?.trim()) continue;
    const at = new Date(event.occurredAt);
    if (Number.isNaN(at.getTime())) continue;
    const day = toAestDay(at, timezone ?? undefined);
    if (day < monday || day > today) continue;
    counts.set(event.userId, (counts.get(event.userId) ?? 0) + 1);
  }
  const records = [...counts].map(([userId, count]) => ({ userId, name: names.get(userId) ?? '', count }));
  records.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  // A server that sends currentStreak sends it on every row; one that does not, on none.
  const streaksAreCurrent = friends.some((entry) => typeof entry.currentStreak === 'number');
  const streakOf = (entry: EntryLike) => (streaksAreCurrent ? (entry.currentStreak ?? 0) : entry.allTimeStreak);
  const streaks = friends
    .filter((entry) => streakOf(entry) > 0)
    .map((entry) => ({ userId: entry.userId, name: entry.displayName, days: streakOf(entry) }))
    .sort((a, b) => b.days - a.days || a.name.localeCompare(b.name))
    .slice(0, 3);
  let you: WeekCard['you'] = null;
  if (self && self.weeklySessions > 0) {
    const trained = entries.filter((entry) => entry.weeklySessions > 0);
    const place = 1 + trained.filter((entry) => entry.weeklySessions > self.weeklySessions).length;
    const tied = trained.some((entry) => !entry.isSelf && entry.weeklySessions === self.weeklySessions);
    you = { sessions: self.weeklySessions, place, of: trained.length, tied };
  }
  return { mostSessions, records, streaks, streaksAreCurrent, you, quiet: top === 0 };
}

const ordinal = (n: number) => {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`;
};

/** "You: 3 sessions, 2nd of 4 this week", or the plain line for a week with no session yet. */
export function youLine(you: WeekCard['you']): string {
  if (!you) return 'You have not trained yet this week.';
  const place = you.of > 1 ? `, ${you.tied ? 'level ' : ''}${ordinal(you.place)} of ${you.of} this week` : ' this week';
  return `You: ${plural(you.sessions, 'session', 'sessions')}${place}`;
}

/** "Sam and Ari" / "Sam, Ari and Lee". */
export function nameList(names: readonly string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export type StreakRow = {
  userId: string;
  name: string;
  avatar: string | null;
  /** The leaderboard's best day streak for this friend. */
  bestDays: number;
  /** The friend's current streak; null when the server is older and does not send it. */
  currentDays: number | null;
  /** Whole local days since their latest finished session; null when unknown (older server and none in the feed). */
  daysAgo: number | null;
  /** True only when the server says the friend has never finished a session. */
  neverTrained: boolean;
};

/**
 * Each friend's streaks and when they last trained. A newer server sends the current streak and the last
 * trained day; an older one sends neither, and then the best streak is shown, and "last trained" comes from
 * the feed's finished sessions (its latest 50 events), so a friend with none there reads as not in the recent
 * feed rather than as never. Latest first; those with no session in the feed last.
 */
export function streakRows(
  entries: readonly EntryLike[],
  events: readonly EventLike[],
  today: string,
  timezone: string | null | undefined,
): StreakRow[] {
  const latest = new Map<string, number>();
  for (const event of events) {
    if (event.type !== 'achievement' || event.payload.achievementName !== SESSION_EVENT_NAME) continue;
    const at = Date.parse(event.occurredAt);
    if (Number.isNaN(at)) continue;
    if (at > (latest.get(event.userId) ?? -Infinity)) latest.set(event.userId, at);
  }
  return entries
    .filter((entry) => !entry.isSelf)
    .map((entry) => {
      const at = latest.get(entry.userId);
      // The server's own last-trained day wins (it is not limited to the feed's 50 events); the feed is
      // the fallback for an older server that sends none.
      const fromServer = entry.lastTrainedDate;
      const lastDay =
        typeof fromServer === 'string' ? fromServer : at === undefined ? null : toAestDay(new Date(at), timezone ?? undefined);
      const daysAgo = lastDay === null ? null : Math.max(0, daysBetweenDateStrs(lastDay, today));
      return {
        userId: entry.userId,
        name: entry.displayName,
        avatar: entry.avatar,
        bestDays: entry.allTimeStreak,
        currentDays: typeof entry.currentStreak === 'number' ? entry.currentStreak : null,
        daysAgo,
        neverTrained: fromServer === null,
      };
    })
    .sort((a, b) => {
      if (a.daysAgo === null || b.daysAgo === null) {
        return a.daysAgo === b.daysAgo ? a.name.localeCompare(b.name) : a.daysAgo === null ? 1 : -1;
      }
      return a.daysAgo - b.daysAgo || a.name.localeCompare(b.name);
    });
}

export function lastTrainedText(daysAgo: number | null, neverTrained = false): string {
  if (daysAgo === null && neverTrained) return 'Has not trained yet';
  if (daysAgo === null) return 'No session in the recent feed';
  if (daysAgo === 0) return 'Trained today';
  if (daysAgo === 1) return 'Last trained yesterday';
  return `Last trained ${daysAgo} days ago`;
}

export const currentStreakText = (days: number) =>
  days > 0 ? `Current streak ${plural(days, 'day', 'days')}` : 'No current streak';
export const bestStreakText = (days: number) => (days > 0 ? `Best streak ${plural(days, 'day', 'days')}` : 'No streak yet');

export type WeekRow = StreakRow & { isSelf: boolean; sessions: number; records: number; place: number };

/**
 * Friends' week as one list: everyone on the leaderboard, you included, most sessions this week first. Each row
 * joins what the week card and the streak list said about that person; the place counts those who did more.
 */
export function weekRows(
  entries: readonly EntryLike[],
  events: readonly EventLike[],
  today: string,
  timezone: string | null | undefined,
): WeekRow[] {
  const records = new Map(weekCard(entries, events, today, timezone).records.map((row) => [row.userId, row.count]));
  const byId = new Map(entries.map((entry) => [entry.userId, entry]));
  return streakRows(entries.map((entry) => ({ ...entry, isSelf: false })), events, today, timezone)
    .map((row) => {
      const entry = byId.get(row.userId)!;
      return {
        ...row,
        name: entry.isSelf ? 'You' : row.name,
        isSelf: entry.isSelf,
        sessions: entry.weeklySessions,
        records: records.get(row.userId) ?? 0,
        place: 1 + entries.filter((other) => other.weeklySessions > entry.weeklySessions).length,
      };
    })
    .sort((a, b) => b.sessions - a.sessions || a.name.localeCompare(b.name));
}
