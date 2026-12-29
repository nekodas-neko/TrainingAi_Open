import {
  MAX_MUTATION_ATTEMPTS,
  nextRetryDelayMs,
} from '@trainingai/shared/sync/push-retry';
import { z } from 'zod';
import { isAuthRefusal, isRefusedByServer } from '../../features/account/api/client.ts';

// What the server said when it refused a queued change, kept on the change itself. `attempts`
// counts answers that said something about this change only: a refusal in the push answer, our own
// JSON 4xx, or a read-back that came back and did not show it. A lost connection, a 5xx, a 429 or
// a failed read never counts. At MAX_MUTATION_ATTEMPTS the change is set aside: its queue passes
// over it, and it stays on the phone, with the server's words, for Sync health's Retry / Discard.
//
// One copy for every Preview outbox (#3130 built it for activities; #3638 moved it here).
export const rejectionSchema = z.object({
  error: z.string(),
  at: z.number(),
  attempts: z.number().int().positive(),
  retryAt: z.number().optional(),
});
export type Rejection = z.infer<typeof rejectionSchema>;

export function deadLettered(row: { rejected?: { attempts: number } }) {
  return (row.rejected?.attempts ?? 0) >= MAX_MUTATION_ATTEMPTS;
}

// The changes still on their way to the server: a set-aside one is listed in Sync health instead,
// so it neither shows as "waiting to upload" nor holds back what reads the server's copy.
export function waitingCount(rows: readonly { rejected?: { attempts: number } }[]) {
  return rows.filter((row) => !deadLettered(row)).length;
}

// The notices a Health or Home store keeps until the person has seen them (acknowledgeSetAside).
// A list, so a second notice does not overwrite a first one that has not been seen yet. A saved
// record from a build that kept one string reads as a list of one.
export const noticesSchema = z.preprocess(
  (value) => (typeof value === 'string' ? [value] : (value ?? [])),
  z.array(z.string()).catch([]),
);
const MAX_NOTICES = 5;
export function addNotice(notices: readonly string[], notice: string): string[] {
  return [...notices.filter((text) => text !== notice), notice].slice(-MAX_NOTICES);
}
// An older entry dropped because a newer one for the same record was accepted. Names the kind of
// entry ("weight", "mood", "a preference"), never a value.
export function replacedNotice(what: string) {
  return `An older ${what} was replaced by a newer entry and not sent.`;
}

// An edit the server answered with its `superseded` warning: accepted, but a newer server copy won.
// Never names a value.
export const SUPERSEDED_NOTICE = 'A newer copy on the server kept its version.';

// One more counted refusal. `retryAt` is the back-off every queue waits out (readyToSend in
// send-order.ts) before it sends that change again; changes about other records go ahead of it.
export function countRefusal(previous: Rejection | undefined, error: string, at: number): Rejection {
  const attempts = (previous?.attempts ?? 0) + 1;
  return {
    error,
    at,
    attempts,
    ...(attempts < MAX_MUTATION_ATTEMPTS ? { retryAt: at + nextRetryDelayMs(attempts) } : {}),
  };
}

// A refusal that counts, as the error a queue can throw from deep inside one change's upload and
// catch at its loop. Thrown for an answer about this change; anything else thrown is not counted.
export class ChangeRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ChangeRefused';
  }
}

// What a failed upload says about the one change it carried: a refusal to count, or nothing.
export function refusalOf(failure: unknown): string | null {
  if (failure instanceof ChangeRefused) {
    return failure.message;
  }
  // Our own JSON 4xx, other than a 429 (try later) or the sign-in gate (every change would fail
  // alike, and the queue's own sign-in notice says what to do).
  if (isAuthRefusal(failure)) {
    return null;
  }
  if (isRefusedByServer(failure)) {
    return `push rejected: HTTP ${failure.status}`;
  }
  return null;
}

// The current app's DOMAIN_LABELS (components/more/sync-health-card.tsx), and the Preview queues
// the current app has no outbox for.
export const changeLabels: Record<string, string> = {
  activity_logs: 'Activity',
  fitness_tests: 'Fitness test',
  prescribed_run: 'Prescribed run',
  food_logs: 'Food log',
  food_items: 'Food item',
  supplement_logs: 'Supplement log',
  supplements: 'Supplement',
  injuries: 'Injury',
  day_checkins: 'Day check-in',
  saved_meals: 'Saved meal',
  plan_meal_answers: 'Planned meal answer',
  workout_log: 'Workout',
  complete_workout: 'Workout completion',
  exercise_log_edit: 'Edited exercise',
  exercise_log_delete: 'Deleted exercise',
  workout_session_delete: 'Deleted workout',
  program_save: 'Program',
  program_delete: 'Deleted program',
  program_restore: 'Restored program',
  injury_save: 'Injury',
  injury_resolve: 'Resolved injury',
  injury_delete: 'Deleted injury',
  targets: 'Nutrition targets',
  complete: 'Food logging complete',
  restrictions: 'Dietary restrictions',
  'plan-link': 'Planned meal link',
  'meal-status': 'Meal skipped',
  // Health and Home queues (#4720).
  body_metrics: 'Weight, steps or water',
  manual_sleep: 'Sleep entry',
  manual_bedtime: 'Bedtime',
  partial_night: 'Partial night',
  mood_logs: 'Readiness answer',
  preferences: 'Home preference',
  rest: 'Rest day',
  'goal-review': 'Goal review',
  scale_reading: 'Weigh-in',
  strap_samples: 'Strap heart rate',
};

// One set-aside change as Sync health lists it. `list` names the queue that holds it.
export type FailedItem = {
  list: string;
  id: string;
  label: string;
  date: string;
  error: string;
  attempts: number;
  // A saved change that could not be read (core/sync/unreadable.ts): Discard only, no Retry.
  unreadable?: boolean;
  // A kept recording left open too long to resume (#4745): Sync health also offers Save.
  saveable?: boolean;
  // That recording was saved and only its leftover copy is listed (#4745): Discard words it so.
  copyOfSaved?: boolean;
};
export function failedItem(
  list: string,
  id: string,
  kind: string,
  date: string,
  rejected: Rejection,
): FailedItem {
  return {
    list,
    id,
    label: changeLabels[kind] ?? 'Change',
    date,
    error: rejected.error,
    attempts: rejected.attempts,
  };
}
// Where a change stands after a Retry: gone from its queue, refused again, or waiting to upload.
export type RetryState = 'synced' | 'failing' | 'waiting';
// A queue as Sync health sees it: the changes it has set aside, and what Retry and Discard do.
export type SetAsideQueue = {
  failed: FailedItem[];
  retry(item: FailedItem): Promise<void>;
  discard(item: FailedItem): Promise<void>;
  // Only a queue that offers a Save (a kept recording left open too long, #4745).
  save?(item: FailedItem): Promise<{ copyLeft: boolean } | void>;
  state(item: FailedItem): RetryState;
  // What the queue last failed on, so a Retry that is still waiting can say why (#5303).
  failure?(): unknown;
};
