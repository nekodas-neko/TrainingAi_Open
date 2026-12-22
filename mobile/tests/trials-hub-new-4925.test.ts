import assert from 'node:assert/strict';
import { test } from 'node:test';
import { button, group, leave, newPhone, press, showHub, subtitle, text } from './fixtures/trials-hub-screen-4925.ts';
import { TRIALS, TRIAL_IDS, trialById } from '../src/features/trials/registry.ts';
import { HUB_KEY, isNewTrial, markedSeen, parseHub, withBaseline } from '../src/features/trials/data/hub-memory.ts';
import { updateTrial } from '../src/features/trials/data/trial-state.ts';

// #4925: the NEW tag marks Trials added after this release, until each is first opened.
const added = trialById('race-times')!;
const also = trialById('best-efforts')!;
/** A phone whose first load happened before these two Trials existed. */
async function phoneWithoutThem() {
  const storage = await newPhone();
  await storage.set(HUB_KEY, JSON.stringify({ open: [], seen: TRIAL_IDS.filter((id) => id !== added.id && id !== also.id) }));
  return storage;
}
const label = (trial: typeof added) => `${trial.name}, new. ${trial.sentence}`;

test('on the first load every Trial there is counts as seen, and that is recorded', async () => {
  const storage = await newPhone();
  await showHub();
  assert.equal(subtitle(), `0 on of ${TRIALS.length} to try`);
  assert.doesNotMatch(text(), /NEW| new/);
  assert.deepEqual(parseHub(await storage.get(HUB_KEY)).seen, [...TRIAL_IDS]);
  await leave();
});

test('a Trial added after the first load is new on the header, its group and its row', async () => {
  await phoneWithoutThem();
  await showHub();
  assert.equal(subtitle(), `0 on of ${TRIALS.length} to try · 2 new`);
  assert.match(group('Running and cardio').textContent, /Trials · 2 new0 on$/);
  assert.match(group('Running and cardio').getAttribute('aria-label'), /, 2 new$/);
  assert.doesNotMatch(group('Food').textContent, /new/);
  await press(group('Running and cardio'));
  assert.ok(button(label(added)));
  assert.match(button(label(added)).textContent, /NEW/);
  await leave();
});

test('opening its card clears the tag, on this visit and the next run', async () => {
  const storage = await phoneWithoutThem();
  await showHub();
  await press(group('Running and cardio'));
  await press(button(label(added)));
  assert.equal(subtitle(), `0 on of ${TRIALS.length} to try · 1 new`);
  await press(button(`Show less of ${added.name}`));
  assert.ok(button(`${added.name}. ${added.sentence}`));
  assert.ok(parseHub(await storage.get(HUB_KEY)).seen!.includes(added.id));
  await leave();
});

test('a Trial whose own screen has been opened is not new', async () => {
  const storage = await phoneWithoutThem();
  await updateTrial(storage, added.id, { on: true, lastOpened: '2026-12-22' });
  await showHub();
  assert.equal(subtitle(), `1 on of ${TRIALS.length} to try · 1 new`);
  await leave();
});

test('the record is per account, and a damaged one starts over with nothing new', () => {
  assert.equal(parseHub('{not json').seen, null);
  assert.equal(isNewTrial(parseHub(null), added.id, null), false);
  const hub = withBaseline(parseHub(null), ['movement-balance']);
  assert.equal(withBaseline(hub), hub, 'a later load records nothing again');
  assert.equal(isNewTrial(hub, added.id, null), true);
  assert.equal(isNewTrial(markedSeen(hub, added.id), added.id, null), false);
});

test('a record that shares no Trial with the catalogue takes a new baseline', async () => {
  for (const seen of [[], ['made-up-trial']]) {
    const storage = await newPhone();
    await storage.set(HUB_KEY, JSON.stringify({ open: [], seen }));
    await showHub();
    assert.equal(subtitle(), `0 on of ${TRIALS.length} to try`);
    assert.deepEqual(parseHub(await storage.get(HUB_KEY)).seen, [...TRIAL_IDS]);
    await leave();
  }
});
