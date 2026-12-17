import type { AssignProgramBody } from '@trainingai/shared/validation/trainer';
import { ApiError } from '../../account/api/client.ts';
import { TrainerRefusal, trainerRefusalText, unconfirmed, type TrainerActions } from './trainer-actions.ts';
import type { TrainerRelationshipRow } from './trainer-models.ts';

/**
 * Send one program to several people (#4876): one send through `TrainerActions` per person, one at a time. Each
 * person gets only what a single send gives (the same route, the same body) and is never told who else got it.
 * One person's refusal never stops the rest; a send that got no answer is never repeated by this code.
 */
export type SendOutcome = 'sent' | 'exists' | 'not-accepted' | 'no-answer' | 'refused';
export type SendResult = { outcome: SendOutcome; text: string };

/** The most people one send goes to: the route allows 20 an hour, which leaves room for a retry. */
export const SEND_MAX_PEOPLE = 10;

export const OUTCOME_TEXT: Record<Exclude<SendOutcome, 'refused'>, string> = {
  sent: 'Sent',
  exists: 'Already has a program with that name',
  'not-accepted': 'Not accepted any more',
  'no-answer': 'No answer: check before sending again',
};

/** What a person is told when an earlier refusal said "too many tries" and nothing was sent to them. */
export const THROTTLED_TEXT = 'Not sent: too many tries, try later';
const NOT_ACCEPTED_REFUSAL = 'You can only send programs to someone who has accepted you.';
const EARLIER_SEND_REFUSAL = 'Your earlier send looks to have gone through';

/** What a failed send means for that person, in the words the result row shows. */
export function classifyFailure(error: unknown): SendResult {
  if (unconfirmed(error)) return { outcome: 'no-answer', text: OUTCOME_TEXT['no-answer'] };
  if (error instanceof TrainerRefusal) {
    if (error.message === NOT_ACCEPTED_REFUSAL) return { outcome: 'not-accepted', text: OUTCOME_TEXT['not-accepted'] };
    if (error.message.startsWith(EARLIER_SEND_REFUSAL)) return { outcome: 'exists', text: OUTCOME_TEXT.exists };
    return { outcome: 'refused', text: error.message };
  }
  if (error instanceof ApiError) {
    if (error.status === 403 || error.status === 404) return { outcome: 'not-accepted', text: OUTCOME_TEXT['not-accepted'] };
    if (error.status === 409 && (error.serverMessage ?? '').toLowerCase().includes('already exists')) {
      return { outcome: 'exists', text: OUTCOME_TEXT.exists };
    }
  }
  return { outcome: 'refused', text: trainerRefusalText(error, 'assign') };
}

/** A result that locks the person for this program: they were sent it, or it may have arrived. */
export const locksPerson = (result: SendResult | undefined) => result?.outcome === 'sent' || result?.outcome === 'no-answer';

type Assigner = Pick<TrainerActions, 'assign'>;

/**
 * Sends `body` to each of `recipients` in turn. `current` answers with the person's row as the relationship list
 * stands now, or null when they are not accepted any more (nothing is sent to them). A person who already has a
 * result that locks them (`prior`) is skipped, so a second tap never repeats a send that went through or got no
 * answer. After a 429 (too many tries) nobody else is sent to: the rest are marked not sent and may be tried
 * again later. `onSent` runs for each send that was answered with a success, and only for those.
 */
export async function sendToSeveral(args: {
  actions: Assigner;
  recipients: readonly TrainerRelationshipRow[];
  body: AssignProgramBody;
  current: (traineeId: string) => TrainerRelationshipRow | null;
  prior?: Readonly<Record<string, SendResult>>;
  onResult: (traineeId: string, result: SendResult) => void;
  onSent?: (row: TrainerRelationshipRow) => void;
}): Promise<void> {
  const { actions, recipients, body, current, prior = {}, onResult, onSent } = args;
  let throttled = false;
  for (const person of recipients.slice(0, SEND_MAX_PEOPLE)) {
    const id = person.traineeId;
    if (!id || locksPerson(prior[id])) continue;
    // After "too many tries" the rest would only meet the same refusal: nothing more is sent this run.
    if (throttled) {
      onResult(id, { outcome: 'refused', text: THROTTLED_TEXT });
      continue;
    }
    const row = current(id);
    if (!row) {
      onResult(id, { outcome: 'not-accepted', text: OUTCOME_TEXT['not-accepted'] });
      continue;
    }
    try {
      await actions.assign(row, body);
    } catch (error) {
      onResult(id, classifyFailure(error));
      if (error instanceof ApiError && error.status === 429) throttled = true;
      continue;
    }
    try {
      onSent?.(row);
    } catch {
      // Keeping a record is the other Trial's job: its failure never changes what happened to this person or stops the rest.
    }
    onResult(id, { outcome: 'sent', text: OUTCOME_TEXT.sent });
  }
}
