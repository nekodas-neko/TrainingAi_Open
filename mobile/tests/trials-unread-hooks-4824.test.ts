import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { STRENGTH_SEX_KEY } from '../src/features/trials/data/strength-trial.ts';
import {
  WEEKLY_REMINDER_KEY,
  announceWeeklyReminder,
  emptyReminderState,
  readReminderState,
  saveReminderState,
} from '../src/features/trials/data/weekly-reminder.ts';
import { SLEEP_NEED_KEY } from '../src/features/trials/data/sleep-debt.ts';
import { TRIALS_KEY, defaultTrialState, trialsAccountKey } from '../src/features/trials/data/trial-state.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, phone } from './fixtures/trials-stored-stubs.ts';

// #4824 review round 2: the hooks run for real (react-dom) over a phone whose storage can throw on `get`.
const stubs = here('./trials-stored-stubs.ts');
const data = 'features/trials/data/';
const redirect = (file: string, specifiers: string[]) => ({ from: here(`../../src/${file}`), to: stubs, specifiers });
const dom = await loadDom([
  redirect(`${data}useTrialStored.ts`, ['../../../core/storage/StorageProvider', '../../account/AccountProvider']),
  redirect(`${data}useSleepNeed.ts`, ['../../../core/storage/StorageProvider', '../../account/AccountProvider']),
  redirect(`${data}useStrengthSex.ts`, ['../../../core/storage/StorageProvider', '../../account/AccountProvider']),
  redirect('features/platform/useWeeklyCheck.ts', ['../../core/storage/StorageProvider', '../account/AccountProvider']),
]);
const { useTrialStored, clearHeldTrialStored } = await import('../src/features/trials/data/useTrialStored.ts');
const { useSleepNeed, clearHeldSleepNeed } = await import('../src/features/trials/data/useSleepNeed.ts');
const { clearHeldSexAnswers } = await import('../src/features/trials/data/strength-trial.ts');
const { useStrengthSex } = await import('../src/features/trials/data/useStrengthSex.ts');
const { useWeeklyCheck } = await import('../src/features/platform/useWeeklyCheck.ts');

const accountKey = trialsAccountKey('https://example.test', 'user-a');
const settle = () => dom.act(async () => dom.wait(20));

function mount<T>(useHook: () => T) {
  const box: { current: T } = { current: undefined as T };
  const Probe = () => {
    box.current = useHook();
    return null;
  };
  return {
    box,
    render: () => dom.act(async () => dom.root.render(dom.h(Probe))),
    unmount: () => dom.act(async () => dom.root.render(null)),
  };
}

beforeEach(() => {
  phone.clear();
  control.down = false;
  control.sets = 0;
  control.removes = 0;
  control.only = null;
  clearHeldTrialStored();
  clearHeldSexAnswers();
  clearHeldSleepNeed();
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

const STORED_REMINDER = JSON.stringify({ weekday: 0, time: '18:00' });
const useReminder = () => useTrialStored(WEEKLY_REMINDER_KEY, readReminderState, saveReminderState, emptyReminderState);

test('weekly reminder: a failed read shows as failed, a change writes nothing, and Retry reads the stored reminder', async () => {
  phone.set(WEEKLY_REMINDER_KEY, STORED_REMINDER);
  control.down = true;
  const h = mount(useReminder);
  await h.render();
  await settle();
  assert.equal(h.box.current.failed, true, 'the failed read is shown, not "no reminder"');
  assert.equal(h.box.current.loaded, false);
  await dom.act(async () => h.box.current.change({ reminder: { weekday: 3, time: '07:30' } }));
  assert.equal(control.sets, 0, 'nothing is written while the read is failing');
  assert.equal(phone.get(WEEKLY_REMINDER_KEY), STORED_REMINDER);
  control.down = false;
  await dom.act(async () => h.box.current.retry());
  await settle();
  assert.equal(h.box.current.failed, false);
  assert.deepEqual(h.box.current.value.reminder, { weekday: 0, time: '18:00' }, 'Retry shows what was stored');
  await h.unmount();
});

test('weekly check: a failed reminder read leaves the notification alone (undefined), and a good read decides it', async () => {
  // The Trial is on and its switches read fine; only the reminder's own key fails.
  const state = defaultTrialState();
  state['targets-and-streaks'] = { ...state['targets-and-streaks'], on: true };
  phone.set(TRIALS_KEY, JSON.stringify(state));
  phone.set(WEEKLY_REMINDER_KEY, STORED_REMINDER);
  control.down = true;
  control.only = [WEEKLY_REMINDER_KEY];
  const h = mount(useWeeklyCheck);
  await h.render();
  await settle();
  // undefined is "still being read": the alert plan keeps the planned notification. null would cancel it.
  assert.equal(h.box.current, undefined, 'null would cancel the weekly notification');
  await h.unmount();
  control.down = false;
  const again = mount(useWeeklyCheck);
  await again.render();
  await settle();
  assert.deepEqual(again.box.current && { weekday: (again.box.current as any).weekday }, { weekday: 0 }, 'once the reminder is read the check is decided');
  announceWeeklyReminder(accountKey, null);
  await settle();
  await again.unmount();
});

test('weekly check: a reminder the join left quiet is not planned, although the joined Trial is on (#4612)', async () => {
  const state = defaultTrialState();
  state['targets-and-streaks'] = { ...state['targets-and-streaks'], on: true, quiet: true };
  phone.set(TRIALS_KEY, JSON.stringify(state));
  phone.set(WEEKLY_REMINDER_KEY, STORED_REMINDER);
  const h = mount(useWeeklyCheck);
  await h.render();
  await settle();
  assert.equal(h.box.current, null);
  await h.unmount();
});

test('sleep need: deleting while the read failed removes nothing; once read, it removes only the need', async () => {
  phone.set(SLEEP_NEED_KEY, JSON.stringify({ needMinutes: 480, pauses: [] }));
  phone.set('trials.other.v1', 'kept');
  control.down = true;
  const h = mount(() => useSleepNeed('2026-12-16'));
  await h.render();
  await settle();
  assert.equal(h.box.current.failed, true);
  await dom.act(async () => h.box.current.deleteNeed());
  assert.equal(control.removes, 0, 'no blind delete');
  assert.ok(phone.has(SLEEP_NEED_KEY));
  assert.equal(h.box.current.refused, true);
  control.down = false;
  await dom.act(async () => h.box.current.retry());
  await settle();
  assert.equal(h.box.current.state.needMinutes, 480);
  await dom.act(async () => h.box.current.deleteNeed());
  assert.equal(phone.has(SLEEP_NEED_KEY), false);
  assert.equal(phone.get('trials.other.v1'), 'kept');
  await h.unmount();
});

test('strength table: answering or clearing while the read failed writes nothing; after Retry both work', async () => {
  phone.set(STRENGTH_SEX_KEY, 'female');
  control.down = true;
  const h = mount(() => useStrengthSex());
  await h.render();
  await settle();
  assert.equal(h.box.current.failed, true);
  await dom.act(async () => h.box.current.answer('male'));
  await dom.act(async () => h.box.current.clear());
  assert.equal(control.sets, 0);
  assert.equal(control.removes, 0);
  assert.equal(phone.get(STRENGTH_SEX_KEY), 'female', 'the stored answer is untouched');
  control.down = false;
  await dom.act(async () => h.box.current.retry());
  await settle();
  assert.equal(h.box.current.sex, 'female');
  await dom.act(async () => h.box.current.answer('male'));
  await settle();
  assert.equal(phone.get(STRENGTH_SEX_KEY), 'male');
  await dom.act(async () => h.box.current.clear());
  await settle();
  assert.equal(phone.has(STRENGTH_SEX_KEY), false);
  await h.unmount();
});
