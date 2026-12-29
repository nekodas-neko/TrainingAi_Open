// #5303: with the phone's date wrong, a failed read or save says so instead of blaming the
// connection. With the date right every line is what it was. Made-up accounts and values.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { CLOCK_MESSAGE, ClockError, failureLine, isClockFailure } from '../src/core/sync/clock.ts';
import { failureNotice, plainNotice } from '../src/core/reporting/index.ts';
import { isExpectedFailure } from '../src/core/reporting/scrub.ts';
import { aiFailureText, ApiError } from '../src/features/account/api/client.ts';
import { passwordFailure } from '../src/features/account/data/change-password.ts';
import { retryNotice } from '../src/features/activities/data/sync-health.ts';
import { jobFailure } from '../src/features/admin/data/admin-jobs.ts';
import { wipeFailure } from '../src/features/admin/data/admin-users.ts';
import { ouraMessage } from '../src/features/devices/data/oura.ts';
import { devicesMessage } from '../src/features/devices/data/signed-in-devices.ts';
import { resultText } from '../src/features/devices/scale/labels.ts';
import { HrOutbox } from '../src/features/devices/strap/HrOutbox.ts';
import { confirmedCreate } from '../src/features/nutrition/data/confirmed-create.ts';
import { saveErrorMessage } from '../src/features/nutrition/data/food-values.ts';
import { mealSharingFailure, saveMealSharing } from '../src/features/nutrition/data/meal-sharing.ts';
import { barcodeError, foodScanError, recipePhotoError } from '../src/features/nutrition/data/scan-response.ts';
import { createFailure, listFailure, switchOffFailure } from '../src/features/settings/data/assistant-keys.ts';
import { challengeRefusalText } from '../src/features/trials/data/friend-challenges.ts';
import { reactionRefusalText } from '../src/features/trials/data/friend-reactions.ts';
import { trainerRefusalText, unconfirmed } from '../src/features/trials/data/trainer-actions.ts';
import { UndoStore } from '../src/shared/ui/undo/UndoStore.ts';

const MESSAGE = "Check this phone's date and time, then retry.";
const offline = () => new TypeError('Network request failed');
const noAnswer = () => new ApiError(0, 'Network request failed');

test('the helper knows a date failure, wrapped, caused by, or already worded', () => {
  assert.equal(CLOCK_MESSAGE, MESSAGE);
  const clock = new ClockError();
  for (const failure of [
    clock,
    new Error('Could not load', { cause: clock }),
    new Error('outer', { cause: new Error('inner', { cause: clock }) }),
    MESSAGE,
    new Error('Not confirmed', { cause: MESSAGE }),
    [null, offline(), clock],
  ]) {
    assert.equal(isClockFailure(failure), true);
    assert.equal(failureLine(failure, 'Check your connection.'), MESSAGE);
  }
  const loop = new Error('loop');
  loop.cause = loop;
  for (const failure of [null, undefined, offline(), noAnswer(), 'No connection.', [], [null], loop]) {
    assert.equal(isClockFailure(failure), false);
    assert.equal(failureLine(failure, 'Check your connection.'), 'Check your connection.');
  }
  assert.equal(failureLine(offline(), null), null);
});

test('the shared wording helpers', () => {
  const clock = new ClockError();
  assert.equal(failureNotice('Could not load this.', clock), MESSAGE);
  assert.equal(plainNotice('Could not load this.', new Error('x', { cause: clock })), MESSAGE);
  assert.equal(aiFailureText(clock, 'Check your connection and retry.'), MESSAGE);
  assert.equal(saveErrorMessage(clock, 'Could not save.'), MESSAGE);
  assert.equal(isExpectedFailure(new Error('x', { cause: clock })), true);
  assert.match(failureNotice('Could not load this.', offline()), /^Could not load this\. \(/);
  assert.equal(aiFailureText(noAnswer(), 'Check your connection and retry.'), 'Check your connection and retry.');
});

test('each screen mapper says the date, and keeps its line for a connection failure', () => {
  const mappers: [string, (failure: unknown) => string][] = [
    ['password', passwordFailure],
    ['admin job', jobFailure],
    ['admin wipe', (f) => wipeFailure('reset' as never, f)],
    ['oura', ouraMessage],
    ['signed-in devices', devicesMessage],
    ['meal sharing', (f) => mealSharingFailure(false, f)],
    ['food scan', foodScanError],
    ['barcode', barcodeError],
    ['recipe photo', recipePhotoError],
    ['key list', listFailure],
    ['key create', (f) => createFailure(f).message],
    ['key switch off', switchOffFailure],
    ['trainer', (f) => trainerRefusalText(f, 'request' as never)],
    ['reaction', (f) => reactionRefusalText(f, 'add')],
    ['challenge', (f) => challengeRefusalText(f, 'create' as never)],
  ];
  for (const [name, line] of mappers) {
    assert.equal(line(new ClockError()), MESSAGE, name);
    assert.notEqual(line(noAnswer()), MESSAGE, name);
    assert.ok(line(noAnswer()), name);
  }
});

test('nothing was sent, so nothing is left to confirm', async () => {
  assert.equal(unconfirmed(new ClockError()), false);
  assert.equal(unconfirmed(offline()), true);
  assert.equal(createFailure(new ClockError()).mayExist, false);

  for (const [failure, kept] of [[new ClockError(), false], [noAnswer(), true]] as const) {
    const drafts = new Map<string, unknown>();
    const resources = {
      draft: async (key: string) => drafts.get(key) ?? null,
      saveDraft: async (key: string, value: unknown) => void drafts.set(key, value),
      clearDraft: async (key: string) => void drafts.delete(key),
      invalidate: () => {},
      connection: {
        post: async () => {
          throw failure;
        },
      },
    };
    await assert.rejects(
      confirmedCreate(resources as never, '/api/supplements', { name: 'Test' }, async () => [], () => true),
      (thrown) => thrown === failure,
    );
    assert.equal(drafts.size > 0, kept);
  }

  let reread = false;
  const clock = new ClockError();
  await assert.rejects(
    saveMealSharing(
      {
        write: async () => {
          throw clock;
        },
        forget: async () => void (reread = true),
        load: async () => {},
        replace: async () => {},
      } as never,
      false,
    ),
    (thrown) => thrown === clock,
  );
  assert.equal(reread, false);
});

test('unsent strap samples stay queued and go once the date is right', async () => {
  const values = new Map<string, string>();
  let failure: Error | null = new ClockError();
  const outbox = new HrOutbox(
    {
      get: async (key) => values.get(key) ?? null,
      set: async (key, value) => void values.set(key, value),
      remove: async (key) => void values.delete(key),
    },
    {
      origin: 'https://example.test',
      userId: 'u1',
      post: async () => {
        if (failure) throw failure;
        return { ok: true };
      },
    },
    () => {},
  );
  await outbox.append([{ at: Date.now(), bpm: 100, rr: [] }]);
  await outbox.sync();
  assert.equal(outbox.pending(), 1);
  assert.equal(failureLine(outbox.lastFailure(), 'Will upload when connected.'), MESSAGE);
  failure = offline();
  await outbox.sync();
  assert.equal(failureLine(outbox.lastFailure(), 'Will upload when connected.'), 'Will upload when connected.');
  failure = null;
  await outbox.sync();
  assert.equal(outbox.pending(), 0);
  assert.equal(outbox.lastFailure(), null);
});

test('a waiting retry and a saved weigh-in', () => {
  const waiting = 'Saved on this phone. It will upload when connected.';
  assert.equal(retryNotice(['waiting']), waiting);
  assert.equal(retryNotice(['waiting'], offline()), waiting);
  assert.equal(retryNotice(['waiting'], new ClockError()), MESSAGE);
  assert.equal(retryNotice(['synced'], new ClockError()), 'Synced');
  assert.equal(resultText({ kind: 'saved' }).description, 'It will be filed when the connection is back');
  assert.equal(resultText({ kind: 'saved', clock: true }).description, MESSAGE);
});

test('the undo notice, for the save and for the undo', async () => {
  for (const [failure, saving, undoing] of [
    [new ClockError(), MESSAGE, MESSAGE],
    [offline(), 'Could not save that change.', 'Could not undo'],
  ] as const) {
    const fail = async () => {
      throw failure;
    };
    const store = new UndoStore();
    store.setAccessible(true);
    await store.perform({ key: 'a', label: 'Added', apply: fail, revert: fail });
    assert.equal(store.getSnapshot()?.label, saving);
    await store.perform({ key: 'b', label: 'Added', apply: async () => {}, revert: fail });
    await store.undo();
    assert.ok(JSON.stringify(store.getSnapshot()).includes(undoing));
  }
});

// The retry cards cannot be forgotten (their `failure` prop is required). This catches the other
// way back: a new file that blames the connection without asking whether it was the date.
test('a file that says to check the connection also asks about the date', () => {
  const asks = /failureLine|isClockFailure|failureNotice|plainNotice|aiFailureText|saveErrorMessage|ClockError|failure=\{/;
  const elsewhere: Record<string, string> = {
    'features/settings/data/data-sync-failures.ts': 'a ClockError is not a network failure; its message is shown',
    'features/trials/data/trainee-pipeline.ts': 'not drawn by any screen',
  };
  const root = join(import.meta.dirname, '../src');
  const unasked = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && !file.includes('__check_fixture__'))
    .filter((file) => {
      const text = readFileSync(join(root, file), 'utf8');
      return /check (your|the) (internet )?connection/i.test(text) && !asks.test(text);
    })
    .map((file) => relative(root, join(root, file)));
  assert.deepEqual(unasked.filter((file) => !elsewhere[file]), []);
});
