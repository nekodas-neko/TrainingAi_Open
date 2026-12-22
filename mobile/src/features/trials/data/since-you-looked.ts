import { DEFAULT_TZ, daysBetweenDateStrs, formatDateDisplay, midnightDaysAgoInTz, toAestDay, WEEKDAY_NAMES } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { ReactionSinceSchema } from '@trainingai/shared/validation/friend-reactions';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import { damagedKey, isJson, readStored, removeWithCopies } from './damaged.ts';

/**
 * Since you last looked (#4845): one line on what arrived since the person last opened the page, from
 * reads the app already makes: the friends feed, the new-reaction count and the challenge list. It counts
 * and names no one. What it remembers is kept on this phone only, under its own key, and none of it comes
 * from the phone's clock: the reactions cursor is the server's own `asOf`, and the feed is remembered as the
 * ids of the events already seen, because a friend's `occurredAt` is set on the friend's device and a session
 * synced late lands before any time you looked.
 */
export const SINCE_KEY = 'trials.since-you-looked.v2';
/** With no earlier visit, the page counts back this many days, from the person's own midnight. */
export const FIRST_VISIT_DAYS = 7;
/** The friends feed holds this many events at most, so the seen set never needs to hold more. */
export const FEED_CAP = 50;

/** `at`: the server's `asOf` from the reactions read at the last look. `seen`: `kind:id` of the feed events already seen. */
export type SinceStamp = { at: string | null; seen: string[] | null };

/** A stored value that is not this shape reads as "no earlier visit"; it never reads as a failure. */
export function parseStamp(raw: string | null): SinceStamp {
  const first: SinceStamp = { at: null, seen: null };
  if (!raw) return first;
  try {
    const parsed = JSON.parse(raw) as { at?: unknown; seen?: unknown } | null;
    const at = parsed?.at;
    const seen = parsed?.seen;
    return {
      at: typeof at === 'string' && ReactionSinceSchema.safeParse(at).success && !Number.isNaN(Date.parse(at)) ? at : null,
      seen: Array.isArray(seen) ? seen.filter((k): k is string => typeof k === 'string').slice(0, FEED_CAP) : null,
    };
  } catch {
    return first;
  }
}
export const serialiseStamp = (value: SinceStamp) => JSON.stringify(value);

/** Through `readStored`: a stamp that is damaged is kept as a copy and reads as a failure, never as "first visit". */
export const readStamp = (storage: ScopedStorage) => readStored(storage, SINCE_KEY, parseStamp, undefined, serialiseStamp);
export const saveStamp = (storage: ScopedStorage, value: SinceStamp) => storage.set(SINCE_KEY, serialiseStamp(value));

/** The instant the counts start from: the server's cursor, or the person's local midnight a week ago. */
export function sinceInstant(stamp: SinceStamp, timezone: string | null | undefined, now: Date = new Date()): string {
  return stamp.at ?? midnightDaysAgoInTz(timezone ?? DEFAULT_TZ, FIRST_VISIT_DAYS, now).toISOString();
}

export type FeedEvent = { userId: string; occurredAt: string; eventKind?: 'pr' | 'session'; eventId?: string };

export type SinceCounts = { records: number; sessions: number; cheers: number; invites: number; capped?: boolean };

const eventKey = (event: FeedEvent) => `${event.eventKind}:${event.eventId}`;

/**
 * The seen set to keep: the feed's own events that carry an id, at most the feed's size. With `friendIds` (the
 * person's current accepted friends), only those friends' events are kept, so an unfriended friend's ids do not
 * stay on the phone (#4854).
 */
export const seenKeys = (events: readonly FeedEvent[], friendIds: ReadonlySet<string> | null = null): string[] =>
  [...new Set(events.filter((e) => e.eventKind && e.eventId && (!friendIds || friendIds.has(e.userId))).map(eventKey))].slice(0, FEED_CAP);

/** The ids of the people the person is currently friends with, from the friends list. */
export const acceptedFriendIds = (friendships: readonly { status: string; otherUser: { id: string } }[]): Set<string> =>
  new Set(friendships.filter((f) => f.status === 'accepted').map((f) => f.otherUser.id));

/** The stamp's own shape: an object of only `at` (text or null) and `seen` (a list of text or null), both optional. */
function isStampShape(raw: string): boolean {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return false;
    const { at, seen, ...rest } = parsed as Record<string, unknown>;
    return (
      Object.keys(rest).length === 0 &&
      (at === undefined || at === null || typeof at === 'string') &&
      (seen === undefined || seen === null || (Array.isArray(seen) && seen.every((k) => typeof k === 'string')))
    );
  } catch {
    return false;
  }
}

/**
 * Switching the Trial off forgets which friends' events were seen (#4854) and keeps the server's own time, which
 * names no one. Its `.damaged` copies go with it (#4854). A value that is not JSON, or not this stamp's shape, is left as it is, never rewritten or deleted here.
 */
export async function forgetSeen(storage: ScopedStorage): Promise<void> {
  const raw = await storage.get(SINCE_KEY);
  // A value whose shape this does not recognise may be a newer app's stamp: it is kept as it is, never deleted.
  if (raw && isJson(raw) && isStampShape(raw)) {
    const stamp = parseStamp(raw);
    if (stamp.at === null) {
      // Nothing worth keeping: the stamp goes with its damaged copies.
      await removeWithCopies(storage, SINCE_KEY);
      return;
    }
    if (stamp.seen !== null) await saveStamp(storage, { ...stamp, seen: null });
  }
  // A damaged copy of the stamp holds the raw seen ids, so it goes too; a stamp that is not JSON, or not its shape, stays as it is.
  await storage.remove(damagedKey(SINCE_KEY));
}

/**
 * The friends' new records and finished sessions. An event is new when its id is not in the seen set; with no
 * seen set (a first visit), or an event an older server sent without an id, it is new when its time is after
 * `since`. The person's own are left out; an event seen twice counts once. Events with no kind are not counted.
 * `capped`: the feed was full and its oldest event is still new, so older new ones may have fallen off it.
 */
export function friendEventCounts(
  events: readonly FeedEvent[],
  since: string,
  selfId: string | null | undefined,
  seen: readonly string[] | null = null,
) {
  const after = Date.parse(since);
  const known = seen ? new Set(seen) : null;
  const isNew = (event: FeedEvent) => {
    if (known && event.eventKind && event.eventId) return !known.has(eventKey(event));
    const at = Date.parse(event.occurredAt);
    return !Number.isNaN(at) && at > after;
  };
  const counted = new Set<string>();
  let records = 0;
  let sessions = 0;
  for (const event of events) {
    if (!event.eventKind) continue;
    if (selfId && event.userId === selfId) continue;
    if (!isNew(event)) continue;
    if (event.eventId) {
      const key = eventKey(event);
      if (counted.has(key)) continue;
      counted.add(key);
    }
    if (event.eventKind === 'pr') records += 1;
    else sessions += 1;
  }
  const times = events.map((e) => Date.parse(e.occurredAt)).filter((t) => !Number.isNaN(t));
  const oldest = times.length > 0 ? events.find((e) => Date.parse(e.occurredAt) === Math.min(...times)) : undefined;
  const capped = events.length >= FEED_CAP && !!oldest && isNew(oldest);
  return { records, sessions, capped };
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
    friends: friends.length > 0 ? `${counts.capped ? 'at least ' : ''}${friends.join(' and ')} from friends` : null,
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
  const atLeast = counts.capped ? 'at least ' : '';
  if (counts.records > 0) {
    const text = `${atLeast}${plural(counts.records, 'new record', 'new records')}`;
    items.push({ key: 'records', text, spoken: `${text} from friends. Opens Friends.`, opens: 'friends' });
  }
  if (counts.sessions > 0) {
    const text = `${atLeast}${plural(counts.sessions, 'session', 'sessions')}`;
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
  'Counts only. It names no one, sends nothing, and keeps what you last saw on this phone alone. Friends’ activity is counted from the events you have not seen; a server that sends no event ids is counted by time instead. It reads the 50 newest events, so a busy week reads “at least”. Tap a count to open its list.';
