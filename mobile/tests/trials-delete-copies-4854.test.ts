import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { createElement } from 'react';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, phone } from './fixtures/trials-stored-stubs.ts';
import { clearHeldTrialState } from '../src/features/trials/data/trial-state.ts';
import { damagedKey } from '../src/features/trials/data/damaged.ts';
import { NOTES_KEY, emptyNotes, readNotes, saveNotes } from '../src/features/trials/data/day-notes.ts';
import { EXPERIMENT_KEY, clearHeldExperiments } from '../src/features/trials/data/experiment.ts';
import { PROTEIN_THRESHOLD_KEY } from '../src/features/trials/data/protein-meals.ts';
import { SLEEP_NEED_KEY } from '../src/features/trials/data/sleep-debt.ts';
import { STRENGTH_SEX_KEY } from '../src/features/trials/data/strength-trial.ts';
import { WEEKLY_REMINDER_KEY, readReminderState, saveReminderState, emptyReminderState } from '../src/features/trials/data/weekly-reminder.ts';

// #4854 item 1: a person's own delete or clear removes the `.damaged` copies with the value; Start again, behind
// its confirm, still keeps them (#4828). Running hooks over a phone whose storage is a plain map.
const stubs = here('./trials-guard-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const STORE = ['../../../core/storage/StorageProvider', '../../account/AccountProvider'];
const dom = await loadDom(
  ['useTrialStored', 'useExperiment', 'useSleepNeed', 'useStrengthSex', 'useProteinThreshold'].map((hook) => ({ from: src(`data/${hook}.ts`), to: stubs, specifiers: STORE })),
);
const { useTrialStored, clearHeldTrialStored } = await import('../src/features/trials/data/useTrialStored.ts');
const { useExperiment } = await import('../src/features/trials/data/useExperiment.ts');
const { useSleepNeed } = await import('../src/features/trials/data/useSleepNeed.ts');
const { useStrengthSex } = await import('../src/features/trials/data/useStrengthSex.ts');
const { useProteinThreshold } = await import('../src/features/trials/data/useProteinThreshold.ts');

const settle = () => dom.act(async () => dom.wait(20));
type Probe = { current: any };
function mount(hook: () => unknown, probe: Probe) {
  const Part = () => {
    probe.current = hook();
    return createElement('p', null, 'x');
  };
  return dom.act(async () => dom.root.render(createElement(Part)));
}
const COPY = JSON.stringify([{ at: '2026-12-01T10:00:00.000Z', raw: '{"half": [1, 2' }]);
const seed = (key: string, value: string) => {
  phone.set(key, value);
  phone.set(damagedKey(key), COPY);
};
const gone = (key: string) => {
  assert.equal(phone.has(key), false, `${key} removed`);
  assert.equal(phone.has(damagedKey(key)), false, `${key}.damaged removed`);
};

beforeEach(() => {
  phone.clear();
  control.down = false;
  control.sets = 0;
  control.removes = 0;
  clearHeldTrialState();
  clearHeldTrialStored();
  clearHeldExperiments();
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('ending the experiment removes the value and its copies', async () => {
  seed(EXPERIMENT_KEY, JSON.stringify({ id: 'x', name: 'Test', startedOn: '2026-12-01', days: 7, note: '' }));
  const probe: Probe = { current: null };
  await mount(() => useExperiment(), probe);
  await settle();
  await dom.act(async () => probe.current.end());
  await settle();
  gone(EXPERIMENT_KEY);
});

test('deleting the sleep need removes the value and its copies', async () => {
  seed(SLEEP_NEED_KEY, JSON.stringify({ need: 7.5, pauses: [] }));
  const probe: Probe = { current: null };
  await mount(() => useSleepNeed('2026-12-15'), probe);
  await settle();
  await dom.act(async () => probe.current.deleteNeed());
  await settle();
  gone(SLEEP_NEED_KEY);
});

test('clearing the strength answer removes the value and its copies', async () => {
  seed(STRENGTH_SEX_KEY, 'female');
  const probe: Probe = { current: null };
  await mount(() => useStrengthSex(), probe);
  await settle();
  await dom.act(async () => probe.current.clear());
  await settle();
  gone(STRENGTH_SEX_KEY);
});

test('clearing the protein threshold removes the value and its copies', async () => {
  seed(PROTEIN_THRESHOLD_KEY, '30');
  const probe: Probe = { current: null };
  await mount(() => useProteinThreshold(), probe);
  await settle();
  await dom.act(async () => probe.current.set(null));
  await settle();
  gone(PROTEIN_THRESHOLD_KEY);
});

test('deleting the notes (an empty set) removes the value and its copies', async () => {
  seed(NOTES_KEY, JSON.stringify({ tags: ['a'], days: {}, sessions: {} }));
  const probe: Probe = { current: null };
  await mount(() => useTrialStored(NOTES_KEY, readNotes, saveNotes, emptyNotes), probe);
  await settle();
  await dom.act(async () => probe.current.change(emptyNotes()));
  await settle();
  gone(NOTES_KEY);
});

test('removing the weekly reminder removes the value and its copies', async () => {
  seed(WEEKLY_REMINDER_KEY, JSON.stringify({ weekday: 0, time: '18:00' }));
  const probe: Probe = { current: null };
  await mount(() => useTrialStored(WEEKLY_REMINDER_KEY, readReminderState, saveReminderState, emptyReminderState), probe);
  await settle();
  await dom.act(async () => probe.current.change(emptyReminderState()));
  await settle();
  gone(WEEKLY_REMINDER_KEY);
});

test('Start again after a damaged value keeps the copy (#4828)', async () => {
  phone.set(PROTEIN_THRESHOLD_KEY, 'lots');
  const probe: Probe = { current: null };
  await mount(() => useProteinThreshold(), probe);
  await settle();
  assert.equal(probe.current.failed, true);
  await dom.act(async () => probe.current.startAgain());
  await settle();
  assert.equal(phone.has(PROTEIN_THRESHOLD_KEY), false);
  assert.equal(phone.has(damagedKey(PROTEIN_THRESHOLD_KEY)), true, 'the copy stays');
});
