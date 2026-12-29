// #5019 — what the screen reads from and says about `/api/assistant-keys`. Nothing here keeps,
// logs or reports anything: a new key passes through `readNewKey` and stays with its caller.
import { CLOCK_MESSAGE, isClockFailure } from '../../../core/sync/clock.ts';
import {
  ASSISTANT_AREAS,
  ASSISTANT_KEY_RE,
  isTotalsOnlyKey,
  NUTRITION_DAY_PATH,
  type AssistantArea,
  type AssistantKeyAreas,
} from '@trainingai/shared/assistant/key';
import { timeAgo } from '@trainingai/shared/format/time-ago';
import { ApiError, isNothingToAnswer } from '../../account/api/client.ts';

export const ASSISTANT_KEYS_PATH = '/api/assistant-keys';
export const assistantKeyPath = (id: string) => `${ASSISTANT_KEYS_PATH}/${id}`;
/** Where the holder of a key with these areas connects, on the server this app talks to. */
export const assistantAddress = (origin: string, areas: AssistantKeyAreas) =>
  new URL(isTotalsOnlyKey(areas) ? NUTRITION_DAY_PATH : '/api/mcp', origin).toString();

export type AssistantKeyRow = {
  id: string;
  name: string;
  last4: string;
  status: 'active' | 'revoked' | 'expired';
  lastUsedAt: string | null;
};
export type AssistantKeyList = { keys: AssistantKeyRow[]; limit: number };

function readRow(value: unknown): AssistantKeyRow {
  const row = value as Partial<AssistantKeyRow> | null;
  if (
    !row ||
    typeof row.id !== 'string' ||
    typeof row.name !== 'string' ||
    typeof row.last4 !== 'string' ||
    (row.status !== 'active' && row.status !== 'revoked' && row.status !== 'expired') ||
    (row.lastUsedAt !== null && typeof row.lastUsedAt !== 'string')
  )
    throw new Error('Unexpected assistant key list.');
  return { id: row.id, name: row.name, last4: row.last4, status: row.status, lastUsedAt: row.lastUsedAt };
}

/** Throws on anything else, so a bad answer is never shown as "no assistants". */
export function readKeyList(value: unknown): AssistantKeyList {
  const body = value as { keys?: unknown; limit?: unknown } | null;
  if (!body || !Array.isArray(body.keys) || typeof body.limit !== 'number')
    throw new Error('Unexpected assistant key list.');
  return { keys: body.keys.map(readRow), limit: body.limit };
}

/** The new key from a create's answer. The error never carries the answer. */
export function readNewKey(value: unknown): { key: string; id: string } {
  const body = value as { key?: unknown; id?: unknown } | null;
  if (!body || typeof body.key !== 'string' || !ASSISTANT_KEY_RE.test(body.key) || typeof body.id !== 'string')
    throw new Error('Unexpected answer to a new key.');
  return { key: body.key, id: body.id };
}

export function keyLine(row: AssistantKeyRow, now: Date = new Date()): string {
  const ends = `Ends in ${row.last4}`;
  if (row.status === 'revoked') return `${ends} · switched off`;
  if (row.status === 'expired') return `${ends} · expired`;
  const used = row.lastUsedAt ? timeAgo(row.lastUsedAt, now) : null;
  return `${ends} · ${used ? `used ${used}` : 'not used yet'}`;
}

export const assistantAreaRows: readonly { value: AssistantArea; title: string; subtitle?: string }[] =
  ASSISTANT_AREAS.map((value) => ({
    value,
    ...{
      body: { title: 'Body', subtitle: 'Weight, scans, measurements, blood tests' },
      training: { title: 'Training' },
      cardio: { title: 'Cardio' },
      sleep_recovery: { title: 'Sleep and recovery' },
      food: { title: 'Food' },
      injuries: { title: 'Injuries' },
    }[value],
  }));

export type AssistantKeyMode = 'areas' | 'totals';
export const assistantModes: readonly { value: AssistantKeyMode; label: string }[] = [
  { value: 'areas', label: 'Choose areas' },
  { value: 'totals', label: 'Nutrition totals only' },
];

const online = 'If your assistant uses an online AI, what it reads goes to that company.';

export const assistantCopy = {
  title: 'Connect an AI assistant',
  caption: 'Let your own assistant read your history. It can never change anything.',
  none: 'No assistants connected.',
  loading: 'Looking for your assistants…',
  add: 'Add an assistant',
  full: (limit: number) => `You have ${limit} keys. Switch one off first.`,
  uncopied: 'Made but never copied? Switch it off.',
  switchOff: 'Switch off',
  switchAll: 'Switch all off',
  switchOffMessage:
    'The assistant stops being able to read at once. This can’t be undone: make a new key instead.',
  switchAllMessage:
    'Every assistant stops being able to read at once. This can’t be undone: make new keys instead.',
  volume:
    'Without Body, figures worked out from your weight are left out: bodyweight-lift volume, calories an activity burned and the walk-test VO2 max.',
  never: `Never shared: your sign-in, exact places, photos, Coach chats, or anyone else’s data. Notes and program names are shared as written. ${online}`,
  reads: 'What it can read',
  totalsTitle: 'One day at a time, read only',
  totals:
    'Calories, protein, carbs, fat, fibre, water and calories from exercise. Your targets for the day, and what is left.',
  totalsLeftOut: 'Not included: the foods you ate, supplements, weight, age, workout details or sleep.',
  online,
  shownOnce: 'Copy it into your assistant now. It isn’t shown again.',
  lost: 'Lost it? Switch it off and make another.',
  leave: 'You haven’t copied the key, and it isn’t shown again.',
} as const;

/** The server answered and said no. Anything else may have happened without this phone hearing. */
const refused = (failure: unknown): failure is ApiError =>
  failure instanceof ApiError && failure.status >= 400 && failure.status < 500;

export function listFailure(failure: unknown): string {
  if (isClockFailure(failure)) return CLOCK_MESSAGE;
  if (failure instanceof ApiError && failure.status === 429) return 'Too many tries. Wait a minute and try again.';
  return 'Could not load your assistants. A connection is needed.';
}

export function createFailure(failure: unknown): { message: string; mayExist: boolean } {
  if (isClockFailure(failure)) return { message: CLOCK_MESSAGE, mayExist: false };
  if (!refused(failure))
    return {
      message:
        'No answer from the server. A connection is needed, and nothing is waiting to be sent. Check your list of assistants before trying again.',
      mayExist: true,
    };
  const message =
    failure.status === 429
      ? 'Too many keys made in the last hour. Try again later.'
      : failure.status === 409
        ? 'You already have the most keys you can. Switch one off first.'
        : failure.status === 401
          ? 'Sign in again to make a key.'
          : 'Could not make the key. Check the name and try again.';
  return { message, mayExist: false };
}

/** Our own 404 is a key that is already off, which is what was asked for. One from anything else (a
 * host or proxy with no app behind it) says nothing about the key. */
export const alreadyOff = (failure: unknown) => isNothingToAnswer(failure);

/** Two keys can share a name, so the button and the question also say which one. */
export const keyTitle = (row: Pick<AssistantKeyRow, 'name' | 'last4'>) => `${row.name}, ending in ${row.last4}`;

export function switchOffFailure(failure: unknown): string {
  if (isClockFailure(failure)) return CLOCK_MESSAGE;
  if (failure instanceof ApiError && failure.status === 429) return 'Too many tries. Wait a minute and try again.';
  return 'Could not confirm it was switched off. A connection is needed; check the list and try again.';
}
