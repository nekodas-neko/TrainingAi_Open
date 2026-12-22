import { daysBetweenDateStrs, toAestDay } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { timeAgo } from '@trainingai/shared/format/time-ago';
import { AddReactionBodySchema, type ReactionEventKind } from '@trainingai/shared/validation/friend-reactions';
import { myCheer, reactionRefusalText, type FriendReaction } from './friend-reactions.ts';

/**
 * The Cheer queue (#4795): the friends' records and finished workouts from the last 7 days that you have
 * not cheered, newest first. It is the friends feed minus the cheers you already gave; nothing is read
 * that Friends does not read, and a cheer is the existing one (`FriendReactionActions.add`).
 */
export const QUEUE_DAYS = 7;

/** The parts of a feed event the queue reads (`feedSpec`); no new field. */
export type QueueEvent = {
  userId: string;
  displayName: string;
  occurredAt: string;
  payload: { exerciseName?: string; [other: string]: unknown };
  eventKind?: ReactionEventKind;
  eventId?: string;
};

export type QueueItem = {
  eventKind: ReactionEventKind;
  eventId: string;
  userId: string;
  name: string;
  /** "Sam, Squat record" or "Sam, finished workout". */
  what: string;
  occurredAt: string;
  /** "2 days ago". */
  when: string;
};

/**
 * What can be cheered. An event with no id (an older server) or an id the reaction body would refuse is
 * hidden, never guessed at. `friendIds` is the accepted friends when that list has been read: a friend who
 * is removed drops out at once, before the feed is read again. `selfId` is never cheered.
 */
export function cheerQueue(
  events: readonly QueueEvent[],
  reactions: readonly FriendReaction[],
  today: string,
  timezone: string | null | undefined,
  options: { friendIds?: ReadonlySet<string> | null; selfId?: string | null; now?: Date; names?: Readonly<Record<string, string>> } = {},
): QueueItem[] {
  const now = options.now ?? new Date();
  const seen = new Set<string>();
  const items: QueueItem[] = [];
  for (const event of events) {
    if (!event.eventKind || !event.eventId) continue;
    if (!AddReactionBodySchema.safeParse({ eventKind: event.eventKind, eventId: event.eventId, kind: 'cheer' }).success) continue;
    if (options.selfId && event.userId === options.selfId) continue;
    if (options.friendIds && !options.friendIds.has(event.userId)) continue;
    const at = new Date(event.occurredAt);
    if (Number.isNaN(at.getTime())) continue;
    const age = daysBetweenDateStrs(toAestDay(at, timezone ?? undefined), today);
    if (age < 0 || age >= QUEUE_DAYS) continue;
    if (myCheer(reactions, event.eventKind, event.eventId)) continue;
    const key = `${event.eventKind}:${event.eventId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const name = (options.names?.[event.userId] ?? event.displayName).trim() || 'A friend';
    const what =
      event.eventKind === 'pr' ? `${name}, ${event.payload.exerciseName?.trim() || 'exercise'} record` : `${name}, finished workout`;
    items.push({
      eventKind: event.eventKind,
      eventId: event.eventId,
      userId: event.userId,
      name,
      what,
      occurredAt: event.occurredAt,
      when: timeAgo(at, now) ?? '',
    });
  }
  items.sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt));
  return items;
}

/** What a row says aloud: "Sam, Squat record, 2 days ago". */
export const itemSpoken = (item: QueueItem) => (item.when ? `${item.what}, ${item.when}` : item.what);

/** The confirm's question: it names the count, so nobody sends forty cheers by a stray tap. */
export const cheerAllQuestion = (count: number) =>
  `Send ${plural(count, 'cheer', 'cheers')}? Each goes to the friend whose record or workout it is, one at a time.`;

export type CheerAllResult = {
  sent: number;
  /** How many were asked for. */
  of: number;
  /** The plain words for the refusal that stopped it, or null when every one went. */
  problem: string | null;
  /** The batch was stopped because the screen was left or the Trial switched off. */
  stopped?: boolean;
  /** Cheers skipped because the friend's event or friendship is gone; counted as not sent, and the batch went on. */
  skipped?: number;
};

/** "Sent 3 of 8 cheers. …" / "Sent 8 cheers." */
export function cheerAllSummary(result: CheerAllResult): string {
  if (!result.problem) {
    if (!result.skipped) return `Sent ${plural(result.sent, 'cheer', 'cheers')}.`;
    return `Sent ${result.sent} of ${plural(result.of, 'cheer', 'cheers')}. ${plural(result.skipped, 'cheer was', 'cheers were')} no longer in your friend’s activity, so not sent.`;
  }
  // The refusal text speaks for the one cheer that failed; after some went, "Nothing was changed" is not
  // true of the batch, so it says what was not sent instead (#4798).
  const why = result.sent > 0 ? result.problem.replace(/\s*Nothing was changed\./g, '').trim() : result.problem;
  const rest = result.of - result.sent;
  const tail = result.sent > 0 && rest > 0 ? ` The other ${plural(rest, 'cheer was', 'cheers were')} not sent.` : '';
  return `Sent ${result.sent} of ${plural(result.of, 'cheer', 'cheers')}. ${why}${tail}`;
}

/**
 * Sends the cheers one at a time, awaiting each, and stops at the first refusal, except a cheer whose event is gone (404): that one is skipped, counted as not sent, and the rest go on. `add` is the existing
 * cheer action. `already` holds the events cheered in this run, so a second call while the first is
 * running, or a repeat after it, never sends one twice. A second call while running does nothing.
 */
export class CheerAll {
  private running = false;
  private cancelled = false;
  private readonly done = new Set<string>();
  constructor(private add: (kind: ReactionEventKind, id: string) => Promise<void>) {}

  get busy() {
    return this.running;
  }

  /** Stops a running batch before its next cheer: the screen was left or the Trial switched off (#4798). */
  cancel() {
    this.cancelled = true;
  }

  async run(items: readonly QueueItem[]): Promise<CheerAllResult | null> {
    if (this.running) return null;
    this.running = true;
    this.cancelled = false;
    const todo = items.filter((item) => !this.done.has(`${item.eventKind}:${item.eventId}`));
    let sent = 0;
    let skipped = 0;
    const counts = () => (skipped > 0 ? { skipped } : {});
    try {
      for (const item of todo) {
        if (this.cancelled) return { sent, of: todo.length, problem: null, stopped: true, ...counts() };
        try {
          await this.add(item.eventKind, item.eventId);
        } catch (error) {
          if ((error as { status?: number } | null)?.status === 404) {
            skipped += 1;
            continue;
          }
          return { sent, of: todo.length, problem: reactionRefusalText(error, 'add'), ...counts() };
        }
        this.done.add(`${item.eventKind}:${item.eventId}`);
        sent += 1;
      }
      return { sent, of: todo.length, problem: null, ...counts() };
    } finally {
      this.running = false;
    }
  }
}
