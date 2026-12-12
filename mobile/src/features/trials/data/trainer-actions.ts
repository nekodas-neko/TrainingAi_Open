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

export type TrainerAct = 'request' | 'accept' | 'decline' | 'revoke' | 'assign';

/** A refusal made on the phone before anything was sent; its text is already plain words. */
export class TrainerRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TrainerRefusal';
  }
}

/**
 * What a refused or failed call says, in plain words. The server's own answers are short and for
 * developers ("Forbidden", "User not found"); the person reads these. Every one says that nothing
 * changed, because on a refusal nothing did.
 */
export function trainerRefusalText(error: unknown, act: TrainerAct): string {
  if (error instanceof TrainerRefusal) return error.message;
  if (!(error instanceof ApiError)) return 'Couldn’t reach the server. Nothing was changed. Check your connection and try again.';
  const { status } = error;
  if (error.busy) return 'The server was busy. Nothing was changed. Try again in a moment.';
  if (status === 401) return 'Your sign-in has run out. Sign in again, then try again. Nothing was changed.';
  if (status === 429) return 'Too many tries in a short time. Wait a few minutes, then try again. Nothing was changed.';
  if (status === 413) return 'That is too big to send. Nothing was changed.';
  if (status >= 500) return 'Something went wrong on the server. Nothing was changed. Try again later.';
  const said = (error.serverMessage ?? '').toLowerCase();
  switch (act) {
    case 'request':
      if (status === 404) return 'No one has that email or friend code. Check it and try again. Nothing was sent.';
      if (status === 409) return 'You already have a request with this person: waiting for an answer, or already accepted.';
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
      if (status === 409) return 'They already have a program with that name. Rename yours, then send it again. Nothing was sent.';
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
  constructor(private resources: WorkoutResources) {}

  private get userId() {
    return this.resources.connection.userId;
  }

  private async once<T>(act: () => Promise<T>): Promise<T> {
    if (this.running) throw new TrainerRefusal('Another change is still being sent. Wait a moment.');
    this.running = true;
    try {
      return await act();
    } finally {
      this.running = false;
    }
  }

  private async reread() {
    await this.resources.load(relationshipsSpec, true).catch(() => undefined);
  }

  /** Ask someone, by friend code or email as typed, to be your trainee. */
  request(emailOrCode: string) {
    return this.once(async () => {
      const body = RequestTraineeBodySchema.safeParse({ emailOrCode });
      if (!body.success) throw new TrainerRefusal('Type an email or a friend code first.');
      const answer = await this.resources.write('POST', '/api/trainer/relationships', body.data, [relationshipsSpec.path]);
      const row = z.object({ relationship: trainerRelationshipSchema }).parse(answer).relationship;
      if (row.trainerId !== this.userId) throw new TrainerRefusal('That answer belongs to another account. Nothing was changed.');
      await this.reread();
      return row;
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
      const answer = await this.resources.write(
        'PATCH',
        `/api/trainer/relationships/${z.uuid().parse(row.id)}`,
        { action: act === 'accept' ? 'accept' : 'revoke' },
        [relationshipsSpec.path],
      );
      const changed = z.object({ relationship: trainerRelationshipSchema }).parse(answer).relationship;
      if (changed.id !== row.id) throw new TrainerRefusal('That answer was for a different request. Pull down to refresh.');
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
      const traineeId = z.uuid().parse(row.traineeId);
      const checked = AssignProgramBodySchema.safeParse(body);
      if (!checked.success) throw new TrainerRefusal('This program can’t be sent as it is built. Nothing was sent.');
      const answer = await this.resources.write('POST', `/api/trainer/trainees/${traineeId}/programs`, checked.data);
      return assignedAnswerSchema.parse(answer);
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
