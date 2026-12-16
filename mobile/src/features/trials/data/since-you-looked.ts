import { daysBetweenDateStrs, formatDateDisplay, midnightDaysAgoInTz, toAestDay, WEEKDAY_NAMES } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { ReactionSinceSchema } from '@trainingai/shared/validation/friend-reactions';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import { readStored } from './damaged.ts';

/**
 * Since you last looked (#4845): one line on what arrived since the person last opened the page, from
 * three reads the app already makes: the friends feed, the new-reaction count and the challenge list. It
 * counts and names no one. The time it was last opened is kept on this phone only, under its own key.
 */
export const SINCE_KEY = 'trials.since-you-looked.v1';
/** With no earlier visit, the page counts back this many days, from the person's own midnight. */
export const FIRST_VISIT_DAYS = 7;

export type SinceStamp = { at: string | null };

/** A stored time that is not an ISO instant reads as "no earlier visit"; it never reads as a failure. */
export function parseStamp(raw: string | null): SinceStamp {
  if (!raw) return { at: null };
  try {
    const at: unknown = (JSON.parse(raw) as { at?: unknown } | null)?.at;
    return { at: typeof at === 'string' && ReactionSinceSchema.safeParse(at).success && !Number.isNaN(Date.parse(at)) ? at : null };
  } catch {
    return { at: null };
  }
}
export const serialiseStamp = (value: SinceStamp) => JSON.stringify(value);

/** Through `readStored`: a stamp that is damaged is kept as a copy and reads as a failure, never as "first visit". */
export const readStamp = (storage: ScopedStorage) => readStored(storage, SINCE_KEY, parseStamp, undefined, serialiseStamp);
export const saveStamp = (storage: ScopedStorage, value: SinceStamp) => storage.set(SINCE_KEY, serialiseStamp(value));

/** The instant the counts start from: the stamp, or the person's local midnight a week ago. */
export function sinceInstant(stamp: SinceStamp, timezone: string | null | undefined, now: Date = new Date()): string {
  return stamp.at ?? midnightDaysAgoInTz(timezone ?? 'Australia/Brisbane', FIRST_VISIT_DAYS, now).toISOString();
}

export type FeedEvent = { userId: string; occurredAt: string; eventKind?: 'pr' | 'session'; eventId?: string };

export type SinceCounts = { records: number; sessions: number; cheers: number; invites: number };

/**
 * The friends' new records and finished sessions after `since`. The person's own are left out; an event
 * seen twice (same kind and id) counts once. Older servers send no kind: those events are not counted.
 */
export function friendEventCounts(events: readonly FeedEvent[], since: string, selfId: string | null | undefined) {
  const after = Date.parse(since);
  const seen = new Set<string>();
  let records = 0;
  let sessions = 0;
  for (const event of events) {
    if (!event.eventKind) continue;
    if (selfId && event.userId === selfId) continue;
    const at = Date.parse(event.occurredAt);
    if (Number.isNaN(at) || at <= after) continue;
    if (event.eventId) {
      const key = `${event.eventKind}:${event.eventId}`;
      if (seen.has(key)) continue;
      seen.add(key);
    }
    if (event.eventKind === 'pr') records += 1;
    else sessions += 1;
  }
  return { records, sessions };
}

/** Invites still waiting for an answer. */
export const inviteCount = (challenges: readonly { myState: 'invited' | 'accepted'; finished: boolean }[]) =>
  challenges.filter((c) => c.myState === 'invited' && !c.finished).length;

/** "Since Sunday", "Since yesterday", "Since 3 Dec"; with no earlier visit, "In the last 7 days". */
export function sincePrefix(stamp: SinceStamp, today: string, timezone: string | null | undefined): string {
  if (!stamp.at) return `In the last ${FIRST_VISIT_DAYS} days`;
  const day = toAestDay(new Date(stamp.at), timezone ?? undefined);
  const ago = daysBetweenDateStrs(day, today);
  if (ago <= 0) return 'Since earlier today';
  if (ago === 1) return 'Since yesterday';
  if (ago < 7) {
    const [y, m, d] = day.split('-').map(Number);
    return `Since ${WEEKDAY_NAMES[new Date(y, m - 1, d).getDay()]}`;
  }
  return `Since ${formatDateDisplay(day, 'short')}`;
}

/** The count parts in the order shown; a zero is left out. */
export function sinceParts(counts: SinceCounts) {
  const friends: string[] = [];
  if (counts.records > 0) friends.push(plural(counts.records, 'new record', 'new records'));
  if (counts.sessions > 0) friends.push(plural(counts.sessions, 'session', 'sessions'));
  return {
    friends: friends.length > 0 ? `${friends.join(' and ')} from friends` : null,
    cheers: counts.cheers > 0 ? `${plural(counts.cheers, 'cheer', 'cheers')} on you` : null,
    invites: inviteWord(counts.invites),
  };
}
const inviteWord = (n: number) => (n > 0 ? `${plural(n, 'challenge invite', 'challenge invites')} waiting` : null);

/** The one line: "Since Sunday: 4 new records and 6 sessions from friends, 2 cheers on you, 1 challenge invite waiting." */
export function sinceLine(counts: SinceCounts, prefix: string): string {
  const parts = sinceParts(counts);
  const said = [parts.friends, parts.cheers, parts.invites].filter((part): part is string => !!part);
  return said.length === 0 ? `${prefix}: nothing new.` : `${prefix}: ${said.join(', ')}.`;
}

export type SinceItem = { key: 'records' | 'sessions' | 'cheers' | 'invites'; text: string; spoken: string; opens: 'friends' | 'reactions' | 'challenges' };

/** One tappable item for each count above zero. Each says where it opens, for TalkBack. */
export function sinceItems(counts: SinceCounts): SinceItem[] {
  const items: SinceItem[] = [];
  if (counts.records > 0) {
    const text = plural(counts.records, 'new record', 'new records');
    items.push({ key: 'records', text, spoken: `${text} from friends. Opens Friends.`, opens: 'friends' });
  }
  if (counts.sessions > 0) {
    const text = plural(counts.sessions, 'session', 'sessions');
    items.push({ key: 'sessions', text, spoken: `${text} from friends. Opens Friends.`, opens: 'friends' });
  }
  if (counts.cheers > 0) {
    const text = plural(counts.cheers, 'cheer', 'cheers');
    items.push({ key: 'cheers', text, spoken: `${text} on you. Opens Friends’ reactions.`, opens: 'reactions' });
  }
  if (counts.invites > 0) {
    const text = plural(counts.invites, 'challenge invite', 'challenge invites');
    items.push({ key: 'invites', text, spoken: `${text} waiting. Opens Friends’ challenges.`, opens: 'challenges' });
  }
  return items;
}

export const SINCE_NOTE =
  'Counts only. It names no one, sends nothing, and keeps the time you last looked on this phone alone. Tap a count to open its list.';
