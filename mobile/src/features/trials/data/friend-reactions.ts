import { CLOCK_MESSAGE, isClockFailure } from '../../../core/sync/clock.ts';
import { timeAgo } from '@trainingai/shared/format/time-ago';
import { AddReactionBodySchema, REACTION_KINDS, type ReactionEventKind } from '@trainingai/shared/validation/friend-reactions';
import { z } from 'zod';
import type { WorkoutResources } from '../../workouts/data/WorkoutResources.ts';
import { ApiError } from '../../account/api/client.ts';
import { TrainerRefusal, unconfirmed } from './trainer-actions.ts';

/**
 * The Friends' reactions trial (#4680): a tap on a friend's record or finished session, and the list of
 * who tapped on yours. The server decides who may see what; the phone holds only the list view, which
 * turning the trial off removes.
 */
export const reactionSchema = z.object({
  id: z.uuid(),
  eventKind: z.enum(['pr', 'session']),
  eventId: z.uuid(),
  kind: z.enum(REACTION_KINDS),
  createdAt: z.string(),
  direction: z.enum(['received', 'given']),
  otherUserId: z.string(),
  otherName: z.string(),
  event: z.object({ exerciseName: z.string().nullable(), occurredAt: z.string() }),
});
export type FriendReaction = z.infer<typeof reactionSchema>;

export const reactionsSpec = {
  path: '/api/friends/reactions',
  ttl: 30000,
  schema: z.object({ reactions: z.array(reactionSchema), asOf: z.string() }),
};

const UNSEEN_PATH = '/api/friends/reactions/unseen';
/** How many reactions on your own events arrived after `since` (every one, with none). */
export const unseenSpec = (since: string | null) => ({
  path: UNSEEN_PATH,
  ...(since ? { query: { since } } : {}),
  ttl: 60000,
  // `asOf` is the server's clock for this same read (#4851), so the cursor never skips a cheer made after the count. An
  // older server sends none, and the reactions read's `asOf` is used; any other key is ignored, as before.
  schema: z.object({ count: z.number().int().nonnegative(), asOf: z.string().optional() }),
});

/** The reaction the phone offers. The server knows more kinds; one tap is one cheer. */
export const CHEER = 'cheer' as const;

/** Your own live cheer on an event, if there is one. */
export function myCheer(reactions: readonly FriendReaction[], eventKind: ReactionEventKind, eventId: string) {
  return reactions.find((r) => r.direction === 'given' && r.kind === CHEER && r.eventKind === eventKind && r.eventId === eventId) ?? null;
}

/** Reactions on your own events, newest first. */
export const receivedReactions = (reactions: readonly FriendReaction[]) =>
  reactions.filter((r) => r.direction === 'received');

const VERB: Record<FriendReaction['kind'], string> = { cheer: 'cheered', strong: 'called strong', fire: 'called on fire' };

/** "Ben cheered your Squat record", "Ada cheered your finished workout". */
export function receivedLine(r: FriendReaction): string {
  const what = r.eventKind === 'pr' ? `your ${r.event.exerciseName ?? 'exercise'} record` : 'your finished workout';
  return `${r.otherName} ${VERB[r.kind]} ${what}`;
}

export const reactionWhen = (r: FriendReaction, now?: Date) => timeAgo(r.createdAt, now) ?? '';

/** The count on the Friends entry: nothing at zero, and a ceiling so a long absence stays one short word. */
export function unseenLabel(count: number): string {
  return count <= 0 ? '' : count > 99 ? '99+' : String(count);
}

/** What the Friends tab is called aloud: "(3)" alone means nothing to TalkBack. */
export function friendsTabSpoken(count: number): string {
  const label = unseenLabel(count);
  if (!label) return 'Friends';
  return `Friends, ${label === '99+' ? 'over 99' : label} new ${label === '1' ? 'reaction' : 'reactions'}`;
}

export type ReactionAct = 'add' | 'remove';

const NOT_SENT: Record<string, string> = {
  'Sign in before contacting TrainingAi.': 'You’re signed out. Sign in again, then try again. Nothing was changed.',
  'Expected a relative /api/ path.': 'That couldn’t be sent. Nothing was changed.',
  'This account connection does not support this action.': 'That couldn’t be sent. Nothing was changed.',
};

/**
 * What a refused or failed call says, in plain words. A refusal says nothing changed, because on a
 * refusal nothing did; a failure that cannot tell whether the server applied it says so instead.
 */
export function reactionRefusalText(error: unknown, act: ReactionAct): string {
  if (isClockFailure(error)) return CLOCK_MESSAGE;
  if (error instanceof TrainerRefusal) return error.message;
  if (unconfirmed(error)) return 'Couldn’t confirm that went through. Pull down to check before trying again.';
  const { status, busy } = error as ApiError;
  if (busy) return 'The server was busy. Nothing was changed. Try again in a moment.';
  if (status === 401) return 'Your sign-in has run out. Sign in again, then try again. Nothing was changed.';
  if (status === 429) return 'Too many tries in a short time. Wait a minute, then try again. Nothing was changed.';
  if (status === 404) {
    return act === 'add'
      ? 'That is no longer in your friend’s activity, or you are no longer friends. Nothing was changed.'
      : 'That reaction is already gone. Nothing was changed.';
  }
  return 'Couldn’t send that. Nothing was changed.';
}

/**
 * The trial's writes. One at a time; a failure that cannot say whether the write happened reads the list
 * again, so what the screen shows is the server's.
 */
export class FriendReactionActions {
  private running = false;
  constructor(private resources: WorkoutResources) {}

  private async once(act: () => Promise<void>): Promise<void> {
    if (this.running) throw new TrainerRefusal('Another reaction is still being sent. Wait a moment.');
    this.running = true;
    try {
      await act();
    } catch (error) {
      if (unconfirmed(error)) await this.reread();
      throw error;
    } finally {
      this.running = false;
    }
  }

  private async reread() {
    this.resources.invalidate([reactionsSpec.path, UNSEEN_PATH]);
    await this.resources.load(reactionsSpec, true).catch(() => undefined);
  }

  private async send(...args: Parameters<WorkoutResources['write']>): Promise<unknown> {
    try {
      return await this.resources.write(...args);
    } catch (error) {
      const said = error instanceof Error && !(error instanceof ApiError) ? NOT_SENT[error.message] : undefined;
      if (said) throw new TrainerRefusal(said);
      throw error;
    }
  }

  /** Cheer a friend's record or session. Names the event only: the server finds whose it is. */
  add(eventKind: ReactionEventKind, eventId: string) {
    return this.once(async () => {
      const body = AddReactionBodySchema.safeParse({ eventKind, eventId, kind: CHEER });
      if (!body.success) throw new TrainerRefusal('That can’t be reacted to. Nothing was sent.');
      await this.send('POST', reactionsSpec.path, body.data, [reactionsSpec.path, UNSEEN_PATH]);
      await this.resources.load(reactionsSpec, true);
    });
  }

  /** Take back your own cheer. */
  remove(reactionId: string) {
    return this.once(async () => {
      const id = z.uuid().safeParse(reactionId);
      if (!id.success) throw new TrainerRefusal('That reaction can’t be taken back. Nothing was changed.');
      await this.send('DELETE', `${reactionsSpec.path}/${id.data}`, undefined, [reactionsSpec.path, UNSEEN_PATH]);
      await this.resources.load(reactionsSpec, true);
    });
  }
}
