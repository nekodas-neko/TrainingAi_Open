import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { z } from 'zod';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { TRIALS, TRIAL_IDS, TRIALS_INTRO, joinedScreen, trialById } from '../src/features/trials/registry.ts';
import {
  NOTE_MAX,
  TRIALS_KEY,
  defaultTrialState,
  lastOpenedLine,
  parseTrialState,
  readTrialState,
  trialGate,
  trialMayRead,
  updateTrial,
} from '../src/features/trials/data/trial-state.ts';
import { sqliteFixture } from './storage-fixture.ts';

const ORIGIN = 'https://example.com';

test('every trial is in the registry once, with a name, a sentence and a screen', () => {
  assert.ok(TRIALS.length > 0);
  assert.equal(new Set(TRIAL_IDS).size, TRIALS.length);
  for (const trial of TRIALS) {
    assert.ok(trial.name.length > 0);
    assert.ok(trial.sentence.endsWith('.'), `${trial.id}: one plain sentence`);
    assert.match(trial.screen, /^more-trial-/);
    assert.equal(trialById(trial.id)?.screen, trial.screen);
  }
  assert.equal(trialById('nope'), null);
  assert.match(TRIALS_INTRO, /^Every Trial is off until you switch it on\./);
});

test('every trial is off by default, with nothing opened, decided or noted', () => {
  const fresh = defaultTrialState();
  for (const id of TRIAL_IDS) {
    assert.deepEqual(fresh[id], { on: false, lastOpened: null, verdict: null, note: '' });
    assert.equal(trialGate(fresh, id), 'off');
  }
  assert.equal(trialGate(null, TRIAL_IDS[0]), 'loading');
  // Nothing saved yet, or a saved value nobody can read, is off too.
  for (const raw of [null, '', 'not json', '[]', '{"food-gap":"on"}', '{"food-gap":{"on":"yes"}}']) {
    assert.equal(parseTrialState(raw)['eat-next'].on, false, String(raw));
  }
});

test('an off trial makes no request; an on trial makes one', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const requests: string[] = [];
  const connection = {
    origin: ORIGIN,
    userId: 'one',
    timezone: null,
    get: async (path: string) => {
      requests.push(path);
      return { muscles: [] };
    },
    post: async () => ({}),
    put: async () => ({}),
  };
  const resources = new WorkoutResources(storage.account(ORIGIN, 'one'), connection);
  t.after(() => resources.cancel());
  const spec = { path: '/api/muscle-sets', ttl: 60_000, schema: z.object({ muscles: z.array(z.unknown()) }) };
  // What a trial screen does: `enabled` comes from the gate, and off is the saved copy only.
  const state = defaultTrialState();
  await resources.load(spec, false, !trialMayRead(trialGate(state, 'eat-next')));
  assert.deepEqual(requests, [], 'off: no request');
  await resources.load(spec, false, !trialMayRead('loading'));
  assert.deepEqual(requests, [], 'not yet known: no request');
  state['eat-next'].on = true;
  await resources.load(spec, false, !trialMayRead(trialGate(state, 'eat-next')));
  assert.deepEqual(requests, ['/api/muscle-sets'], 'on: one request');
});

test('switches, Keep / Drop and notes are kept per account and survive a restart', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'trials-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'phone.db');
  const first = sqliteFixture(file);
  const storage = await createLocalStorage(first.database);
  const one = storage.account(ORIGIN, 'one');
  await updateTrial(one, 'eat-next', { on: true });
  await updateTrial(one, 'eat-next', { verdict: 'keep', note: 'Useful on Mondays' });
  await updateTrial(one, 'eat-next', { lastOpened: '2026-12-03' });
  first.connection.close();

  // The app restarts: a new connection to the same file.
  const second = sqliteFixture(file);
  t.after(() => second.connection.close());
  const reopened = await createLocalStorage(second.database);
  const back = await readTrialState(reopened.account(ORIGIN, 'one'));
  assert.deepEqual(back['eat-next'], {
    on: true,
    lastOpened: '2026-12-03',
    verdict: 'keep',
    note: 'Useful on Mondays',
  });
  assert.equal(trialGate(back, 'eat-next'), 'on');
  // Another account on the same phone starts with everything off and no notes.
  assert.deepEqual(await readTrialState(reopened.account(ORIGIN, 'two')), defaultTrialState());
});

test('two changes to different trials, made together, both land', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const one = (await createLocalStorage(db.database)).account(ORIGIN, 'one');
  const ids = TRIAL_IDS;
  await Promise.all([
    updateTrial(one, ids[0], { on: true }),
    updateTrial(one, ids[0], { lastOpened: '2026-12-12' }),
    updateTrial(one, ids[0], { note: 'later' }),
  ]);
  const state = await readTrialState(one);
  assert.deepEqual(state[ids[0]], { on: true, lastOpened: '2026-12-12', verdict: null, note: 'later' });
});

test('a note is cut to its limit and a damaged entry never switches a trial on', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const one = (await createLocalStorage(db.database)).account(ORIGIN, 'one');
  const saved = await updateTrial(one, 'eat-next', { note: 'x'.repeat(NOTE_MAX + 50) });
  assert.equal(saved['eat-next'].note.length, NOTE_MAX);
  await one.set(TRIALS_KEY, JSON.stringify({ 'eat-next': { on: 'true', verdict: 'maybe', lastOpened: 'soon', note: 5 } }));
  assert.deepEqual((await readTrialState(one))['eat-next'], defaultTrialState()['eat-next']);
});

test('the last opened line says when, or that it has not been', () => {
  assert.equal(lastOpenedLine(null, () => 'x'), 'Not opened yet');
  assert.equal(lastOpenedLine('2026-12-03', () => '3 Dec'), 'Last opened 3 Dec');
});

test('the three trials that live elsewhere say where, so "Open" does not promise the feature (#4713)', () => {
  for (const id of ['collection-compare', 'lift-compare', 'friends-reactions'] as const) {
    assert.match(trialById(id)!.sentence, /friend’s profile|in Friends/, id);
  }
});

test('a failed save is shown on the card that failed, and on no other (#4713)', async () => {
  const { SAVE_FAILED_NOTE, saveFailedHere } = await import('../src/features/trials/data/trial-state.ts');
  assert.equal(saveFailedHere('streaks', 'streaks'), true);
  assert.equal(saveFailedHere('streaks', 'lift-compare'), false);
  assert.equal(saveFailedHere(null, 'streaks'), false);
  assert.match(SAVE_FAILED_NOTE, /^Couldn’t save that/);
});

test('the web screen list opens each Trial by its own screen name, not one that was joined away', () => {
  const list = readFileSync(new URL('../scripts/web-screens.mjs', import.meta.url), 'utf8');
  const screens = [...list.matchAll(/screen: '(more-trial-[\w-]+)'/g)].map((m) => m[1]);
  assert.ok(screens.length > 10);
  assert.deepEqual(screens.filter((screen) => joinedScreen(screen) !== screen), []);
});
