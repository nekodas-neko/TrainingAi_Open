import { CLOCK_MESSAGE, isClockFailure } from '../../../core/sync/clock.ts';
import { z } from 'zod';
import { AssignProgramBodySchema, RequestTraineeBodySchema, type AssignProgramBody } from '@trainingai/shared/validation/trainer';
import type { WorkoutResources } from '../../workouts/data/WorkoutResources.ts';
import { programSpec } from '../../workouts/data/models.ts';
import { ApiError } from '../../account/api/client.ts';
import {
  assignedAnswerSchema,
  assignedToMeSpec,
  relationshipsSpec,
  trainerRelationshipSchema,
  type TrainerRelationshipRow,
} from './trainer-models.ts';
import { announceEnded } from './trainer-stores.ts';

export type TrainerAct = 'request' | 'accept' | 'decline' | 'revoke' | 'assign';

/** A refusal made on the phone before anything was sent; its text is already plain words. */
export class TrainerRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TrainerRefusal';
  }
}

/**
 * A failure that does not say whether the write happened: no answer at all (offline, a timeout, a
 * connection dropped after the server committed), an answer that could not be read, or a server
 * error. "Nothing was changed" would be a guess, so these never say it.
 */
export function unconfirmed(error: unknown): boolean {
  if (isClockFailure(error)) return false;
  if (error instanceof TrainerRefusal) return false;
  if (!(error instanceof ApiError)) return true;
  // A gateway's 408 may have passed the request on before it gave up.
  return (error.status >= 500 || error.status === 408) && !error.busy;
}

/** The client's own refusals, raised before anything leaves the phone: these surely changed nothing. */
export const NOT_SENT_MESSAGES: Record<string, string> = {
  'Sign in before contacting TrainingAi.': 'You’re signed out. Sign in again, then try again. Nothing was changed.',
  'Expected a relative /api/ path.': 'That couldn’t be sent. Nothing was changed.',
  'This account connection does not support this action.': 'That couldn’t be sent. Nothing was changed.',
};

const UNCONFIRMED: Record<TrainerAct, string> = {
  request: 'Couldn’t confirm the request was sent. It may have gone through: pull down to check the list before asking again.',
  accept: 'Couldn’t confirm that went through. Pull down to check the list before trying again.',
  decline: 'Couldn’t confirm that went through. Pull down to check the list before trying again.',
  revoke: 'Couldn’t confirm that went through. Pull down to check the list before trying again.',
  assign: 'Couldn’t confirm the program was sent. It may have arrived in their account: check with them before sending it again.',
};

/**
 * What a refused or failed call says, in plain words. The server's own answers are short and for
 * developers ("Forbidden", "User not found"); the person reads these. A refusal says nothing
 * changed, because on a refusal nothing did; a failure that cannot tell says so instead.
 */
export function trainerRefusalText(error: unknown, act: TrainerAct): string {
  if (isClockFailure(error)) return CLOCK_MESSAGE;
  if (error instanceof TrainerRefusal) return error.message;
  if (unconfirmed(error)) return UNCONFIRMED[act];
  const { status } = error as ApiError;
  if ((error as ApiError).busy) return 'The server was busy. Nothing was changed. Try again in a moment.';
  if (status === 401) return 'Your sign-in has run out. Sign in again, then try again. Nothing was changed.';
  if (status === 429) return 'Too many tries in a short time. Wait a few minutes, then try again. Nothing was changed.';
  if (status === 413) return 'That is too big to send. Nothing was changed.';
  const said = ((error as ApiError).serverMessage ?? '').toLowerCase();
  switch (act) {
    case 'request':
      if (status === 400 && said.includes('yourself')) return 'You can’t ask yourself to be your own trainee.';
      return 'That doesn’t look like an email or a friend code. Nothing was sent.';
    case 'accept':
      return status === 403 || status === 404
        ? 'That request isn’t there any more. It may have been taken back. Nothing was changed.'
        : 'Couldn’t accept that request. Nothing was changed.';
    case 'decline':
    case 'revoke':
      return status === 403 || status === 404
        ? 'That has already ended, or isn’t there any more. Nothing was changed.'
        : 'Couldn’t end that. Nothing was changed.';
    case 'assign':
      if (status === 403 || status === 404) return 'This person hasn’t accepted you as their trainer, or has ended it. Nothing was sent.';
      if (status === 409 && said.includes('already exists')) return 'They already have a program with that name. Rename yours, then send it again. Nothing was sent.';
      if (status === 400 && said.includes('styleid')) return 'A progression set in this program couldn’t be used. Nothing was sent.';
      return 'The server couldn’t take this program as built. Nothing was sent.';
  }
}

/**
 * The writes of the Training others trial. Every call goes through the account's own connection and
 * names the viewer's rows only; an answer about another account is refused, and a refusal leaves the
 * saved views as they were.
 */
export class TrainerActions {
  private running = false;
  /** Programs whose send got no answer, by trainee and name: a later "already exists" is most likely that send. */
  private unanswered = new Set<string>();
  constructor(private resources: WorkoutResources) {}

  private get userId() {
    return this.resources.connection.userId;
  }

  private async once<T>(act: () => Promise<T>): Promise<T> {
    if (this.running) throw new TrainerRefusal('Another change is still being sent. Wait a moment.');
    this.running = true;
    try {
      return await act();
    } catch (error) {
      // The write may have happened: read the list again, so what the screen shows is the server's.
      if (unconfirmed(error)) await this.reread();
      throw error;
    } finally {
      this.running = false;
    }
  }

  private async reread() {
    // Invalidate first: a read already in flight started before the write and may not include it.
    this.resources.invalidate([relationshipsSpec.path]);
    await this.resources.load(relationshipsSpec, true).catch(() => undefined);
  }

  /** The write itself. A failure the client raised before sending is turned into a plain refusal. */
  private async send(...args: Parameters<WorkoutResources['write']>): Promise<unknown> {
    try {
      return await this.resources.write(...args);
    } catch (error) {
      const said = error instanceof Error && !(error instanceof ApiError) ? NOT_SENT_MESSAGES[error.message] : undefined;
      if (said) throw new TrainerRefusal(said);
      throw error;
    }
  }

  /**
   * Ask someone, by friend code or email as typed, to be your trainee. #4942: the server answers every
   * request the same way, whether or not that account exists, so the answer is its one sentence and
   * says nothing about the other person. The list is read again: that is where a request that was
   * made shows up, and where one that was not made does not.
   */
  request(emailOrCode: string) {
    return this.once(async () => {
      const body = RequestTraineeBodySchema.safeParse({ emailOrCode });
      if (!body.success) throw new TrainerRefusal('Type an email or a friend code first.');
      const answer = await this.send('POST', '/api/trainer/relationships', body.data, [relationshipsSpec.path]);
      const message = z.object({ message: z.string().min(1) }).parse(answer).message;
      await this.reread();
      return message;
    });
  }

  /** The trainee says yes (accept), or either side ends it (revoke; a pending request you decline is one too). */
  respond(act: 'accept' | 'decline' | 'revoke', row: TrainerRelationshipRow) {
    return this.once(async () => {
      const mine = row.trainerId === this.userId || row.traineeId === this.userId;
      if (!mine || row.status === 'revoked') throw new TrainerRefusal('That isn’t one of your current requests. Pull down to refresh.');
      if (act === 'accept' && (row.traineeId !== this.userId || row.status !== 'pending')) {
        throw new TrainerRefusal('Only the person being asked can accept.');
      }
      if (act === 'decline' && (row.traineeId !== this.userId || row.status !== 'pending')) {
        throw new TrainerRefusal('Only the person being asked can decline.');
      }
      const rowId = z.uuid().safeParse(row.id);
      if (!rowId.success) throw new TrainerRefusal('That isn’t one of your current requests. Pull down to refresh.');
      const answer = await this.send(
        'PATCH',
        `/api/trainer/relationships/${rowId.data}`,
        { action: act === 'accept' ? 'accept' : 'revoke' },
        [relationshipsSpec.path],
      );
      const changed = z.object({ relationship: trainerRelationshipSchema }).parse(answer).relationship;
      if (changed.id !== row.id) throw new Error('The answer was for a different request.');
      // Ended on the server: whatever the trainer kept on this phone for it goes now, even if the re-read below fails.
      if (act !== 'accept') announceEnded(row.id);
      await this.reread();
      return changed;
    });
  }

  /** Build the trainee's copy of a program from `body` and assign it; it arrives switched off. */
  assign(row: TrainerRelationshipRow, body: AssignProgramBody) {
    return this.once(async () => {
      if (row.trainerId !== this.userId || row.status !== 'accepted' || !row.traineeId) {
        throw new TrainerRefusal('You can only send programs to someone who has accepted you.');
      }
      const trainee = z.uuid().safeParse(row.traineeId);
      if (!trainee.success) throw new TrainerRefusal('You can only send programs to someone who has accepted you.');
      const traineeId = trainee.data;
      const checked = AssignProgramBodySchema.safeParse(body);
      if (!checked.success) throw new TrainerRefusal('This program can’t be sent as it is built. Nothing was sent.');
      const key = `${traineeId}\u0000${checked.data.program.name}`;
      try {
        const answer = await this.send('POST', `/api/trainer/trainees/${traineeId}/programs`, checked.data);
        const parsed = assignedAnswerSchema.parse(answer);
        this.unanswered.delete(key);
        return parsed;
      } catch (error) {
        if (unconfirmed(error)) this.unanswered.add(key);
        else if (
          this.unanswered.has(key) &&
          error instanceof ApiError &&
          error.status === 409 &&
          (error.serverMessage ?? '').toLowerCase().includes('already exists')
        ) {
          this.unanswered.delete(key);
          throw new TrainerRefusal('Your earlier send looks to have gone through: they already have a program with this name. Nothing new was sent.');
        }
        throw error;
      }
    });
  }
}

/**
 * Reads the trainee's program list and received list again from the server. An assign changes the
 * trainee's own `programs` rows from another account, so the phone's saved list of programs (a view
 * of `/api/workout-templates`, kept for a long time) is out of date until it is read again.
 */
export async function refreshProgramViews(resources: Pick<WorkoutResources, 'invalidate' | 'load'>) {
  resources.invalidate([programSpec.path, assignedToMeSpec.path]);
  await Promise.allSettled([resources.load(programSpec, true), resources.load(assignedToMeSpec, true)]);
}

/** Runs one call and turns any failure into an Error whose message is the plain-words refusal. */
export async function withRefusalText<T>(act: TrainerAct, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    throw new Error(trainerRefusalText(error, act));
  }
}
