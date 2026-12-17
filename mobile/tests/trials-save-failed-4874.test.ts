import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { WEEKLY_REMINDER_KEY, announceWeeklyReminder, emptyReminderState, readReminderState, saveReminderState, subscribeWeeklyReminder } from '../src/features/trials/data/weekly-reminder.ts';
import { trialsAccountKey } from '../src/features/trials/data/trial-state.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, phone } from './fixtures/trials-stored-stubs.ts';

// #4874 item 1: a save that does not reach the phone is returned by the hook, so the screen can say so.
const stubs = here('./trials-stored-stubs.ts');
const data = 'features/trials/data/';
const STORE = ['../../../core/storage/StorageProvider', '../../account/AccountProvider'];
const dom = await loadDom(
  ['useTrialStored', 'useStrengthSex', 'useProteinThreshold'].map((hook) => ({ from: here(`../../src/${data}${hook}.ts`), to: stubs, specifiers: STORE })),
);
const { useTrialStored, clearHeldTrialStored } = await import('../src/features/trials/data/useTrialStored.ts');
const { useStrengthSex } = await import('../src/features/trials/data/useStrengthSex.ts');
const { useProteinThreshold } = await import('../src/features/trials/data/useProteinThreshold.ts');
const { clearHeldSexAnswers } = await import('../src/features/trials/data/strength-trial.ts');

const settle = () => dom.act(async () => dom.wait(20));
function mount<T>(useHook: () => T) {
  const box: { current: T } = { current: undefined as T };
  const Probe = () => {
    box.current = useHook();
    return null;
  };
  return { box, render: () => dom.act(async () => dom.root.render(dom.h(Probe))), unmount: () => dom.act(async () => dom.root.render(null)) };
}
beforeEach(() => {
  phone.clear();
  control.down = false;
  control.failSets = false;
  control.sets = 0;
  control.armSlowFail = false;
  control.slowFails = [];
  clearHeldTrialStored();
  clearHeldSexAnswers();
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('useStrengthSex: a failed save of the answer is reported; a good save clears it', async () => {
  const h = mount(useStrengthSex);
  await h.render();
  await settle();
  control.failSets = true;
  await dom.act(async () => h.box.current.answer('female'));
  await settle();
  assert.equal(h.box.current.saveFailed, true);
  control.failSets = false;
  await dom.act(async () => h.box.current.answer('male'));
  await settle();
  assert.equal(h.box.current.saveFailed, false);
  assert.ok([...phone.values()].includes('male'), 'the good save is on the phone');
  await h.unmount();
});

test('useProteinThreshold: a failed save is reported, and the next good save clears it', async () => {
  const h = mount(useProteinThreshold);
  await h.render();
  await settle();
  assert.equal(h.box.current.saveFailed, false);
  control.failSets = true;
  await dom.act(async () => h.box.current.set(30));
  await settle();
  assert.equal(h.box.current.saveFailed, true);
  control.failSets = false;
  await dom.act(async () => h.box.current.set(35));
  await settle();
  assert.equal(h.box.current.saveFailed, false);
  await h.unmount();
});

test('the weekly reminder is announced only after its save worked', async () => {
  const key = trialsAccountKey('https://example.test', 'user-a');
  const heard: unknown[] = [];
  const stop = subscribeWeeklyReminder(key, (r) => heard.push(r));
  const h = mount(() => useTrialStored(WEEKLY_REMINDER_KEY, readReminderState, saveReminderState, emptyReminderState));
  await h.render();
  await settle();
  const reminder = { weekday: 3, time: '07:30' };
  control.failSets = true;
  await dom.act(async () => h.box.current.change({ reminder }, () => announceWeeklyReminder(key, reminder)));
  await settle();
  assert.equal(h.box.current.saveFailed, true);
  assert.deepEqual(heard, [], 'nothing is announced for a reminder that was not saved');
  control.failSets = false;
  await dom.act(async () => h.box.current.change({ reminder }, () => announceWeeklyReminder(key, reminder)));
  await settle();
  assert.equal(h.box.current.saveFailed, false);
  assert.deepEqual(heard, [reminder]);
  stop();
  await h.unmount();
});

// Round 1: a slow save that fails after a newer one succeeded must not put the note back.
async function lateFailure<T extends { saveFailed: boolean }>(useHook: () => T, first: (h: T) => void, second: (h: T) => void) {
  const h = mount(useHook);
  await h.render();
  await settle();
  control.armSlowFail = true;
  await dom.act(async () => first(h.box.current));
  await dom.act(async () => second(h.box.current));
  await settle();
  assert.equal(h.box.current.saveFailed, false, 'the newer save worked');
  await dom.act(async () => control.slowFails.forEach((release) => release()));
  await settle();
  assert.equal(h.box.current.saveFailed, false, 'the older failure arrived late and is ignored');
  await h.unmount();
}

test('useStrengthSex: a late failure of an older save does not set the note after a newer save worked', async () => {
  await lateFailure(useStrengthSex, (h) => (h as ReturnType<typeof useStrengthSex>).answer('female'), (h) => (h as ReturnType<typeof useStrengthSex>).answer('male'));
});

test('useProteinThreshold: a late failure of an older save does not set the note after a newer save worked', async () => {
  await lateFailure(useProteinThreshold, (h) => (h as ReturnType<typeof useProteinThreshold>).set(30), (h) => (h as ReturnType<typeof useProteinThreshold>).set(35));
});

test('useTrialStored: a late failure of an older save does not set the note after a newer save worked', async () => {
  const useWeekly = () => useTrialStored(WEEKLY_REMINDER_KEY, readReminderState, saveReminderState, emptyReminderState);
  await lateFailure(useWeekly, (h) => (h as ReturnType<typeof useWeekly>).change({ reminder: { weekday: 1, time: '07:00' } }), (h) => (h as ReturnType<typeof useWeekly>).change({ reminder: { weekday: 2, time: '08:00' } }));
});

test('a failure of the latest save still shows, even when an older one is still pending', async () => {
  const h = mount(useProteinThreshold);
  await h.render();
  await settle();
  control.armSlowFail = true;
  await dom.act(async () => h.box.current.set(30));
  control.failSets = true;
  await dom.act(async () => h.box.current.set(35));
  await settle();
  assert.equal(h.box.current.saveFailed, true);
  await h.unmount();
});
