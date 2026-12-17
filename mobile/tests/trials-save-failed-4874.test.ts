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
