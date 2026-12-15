import { formatDateDisplay, normalizeDateParamIso, shiftDateStr, toAestDay } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { feedSpec } from '../../social/data/models';
import { SESSION_EVENT_NAME } from './friends-progress';

/**
 * Together days (#4754): on a friend's profile, the days in the last 8 weeks you both trained. It is built from
 * two reads the app already makes and nothing else: the dates of the friend's finished sessions in
 * `/api/friends/feed` (which the server sends only for accepted friends) and your own trained days
 * (`/api/streak-data`, the read Home's streak uses). A day is a local day in your time zone on both sides. No
 * health value is read, nothing about the friend is saved on the phone, and the section is drawn only while the
 * two of you are accepted friends.
 */
export const TOGETHER_WEEKS = 8;
export const TOGETHER_DAYS = TOGETHER_WEEKS * 7;

/**
 * The friend feed under a key of its own, saved nowhere: the trial's copy lives in memory for the screen and
 * is gone with it. (A saved copy of the feed is Community's own, under the plain `feedSpec` key.)
 */
export const togetherFeedSpec = { ...feedSpec, partition: 'together-days', cache: () => false };

type FeedEventLike = {
  type: string;
  userId: string;
  occurredAt: string;
  eventKind?: string;
  payload: { achievementName?: string; [other: string]: unknown };
};

/** A finished session: the server's `session` event, or by its wording from a server that predates the kind. */
const isSession = (event: FeedEventLike) =>
  event.eventKind === 'session' || (event.eventKind === undefined && event.type === 'achievement' && event.payload.achievementName === SESSION_EVENT_NAME);

/** The local days (in `timezone`) inside the window on which this friend finished a session, from the feed's events. */
export function friendDays(events: readonly FeedEventLike[], friendId: string, today: string, timezone: string | null | undefined): Set<string> {
  const from = shiftDateStr(today, -(TOGETHER_DAYS - 1));
  const days = new Set<string>();
  for (const event of events) {
    if (event.userId !== friendId || !isSession(event)) continue;
    const at = new Date(event.occurredAt);
    if (Number.isNaN(at.getTime())) continue;
    const day = toAestDay(at, timezone ?? undefined);
    if (day >= from && day <= today) days.add(day);
  }
  return days;
}

/** Your own trained days (the keys of `trainedDays`) inside the window; a key holding no session is not a day. */
export function ownDays(trainedDays: Readonly<Record<string, readonly string[]>>, today: string): Set<string> {
  const from = shiftDateStr(today, -(TOGETHER_DAYS - 1));
  const days = new Set<string>();
  for (const [key, sessions] of Object.entries(trainedDays)) {
    const day = normalizeDateParamIso(key);
    if (day && sessions.length > 0 && day >= from && day <= today) days.add(day);
  }
  return days;
}

export type Together = {
  both: string[];
  yours: number;
  theirs: number;
  line: string;
  /** The days you both trained, newest first, as dates; empty when there are none. */
  daysText: string;
  /** What the feed cannot say: it carries only the latest events, so an older day may be missing. */
  note: string;
  spoken: string;
};

export function together(mine: ReadonlySet<string>, theirs: ReadonlySet<string>, friendName: string): Together {
  const both = [...mine].filter((day) => theirs.has(day)).sort();
  const line = `You trained on the same day ${plural(both.length, 'time', 'times')} in the last ${TOGETHER_WEEKS} weeks.`;
  const counts = `You trained on ${plural(mine.size, 'day', 'days')} and ${friendName} on ${plural(theirs.size, 'day', 'days')}.`;
  const daysText = [...both].reverse().map((day) => formatDateDisplay(day, 'short')).join(', ');
  return {
    both,
    daysText,
    yours: mine.size,
    theirs: theirs.size,
    line,
    note: 'The friend feed carries only the latest sessions of all your friends together, so a busy stretch can leave out older days.',
    spoken: `Together days with ${friendName}. ${line} ${counts}${daysText ? ` Days: ${daysText}.` : ''}`,
  };
}

