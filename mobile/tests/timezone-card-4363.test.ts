import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HomeStore } from '../src/features/home/data/HomeStore.ts';
import { timezoneQuestion } from '../src/features/home/data/timezone-question.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4363 choice 2A: ask once when the phone and the profile disagree on the clock.
const card = here('../../src/features/home/components/TimezoneCard.tsx');
const stubs = here('./timezone-card-stubs-4363.ts');
const dom = await loadDom([
  {
    from: card,
    to: stubs,
    specifiers: ['react-native', '../../../shared/ui', '../../account/AccountProvider',
      '../../activities/data/ActivityProvider', '../../workouts/data/WorkoutDataProvider',
      '../../workouts/logging/WorkoutJournalProvider', '../../../shared/device-timezone.ts',
      '../../../core/reporting/index.ts', '../data/HomeProvider'],
  },
]);
const { TimezoneCard } = await import(card);
const { world } = await import('./fixtures/timezone-card-stubs-4363.ts');
const text = () => document.getElementById('root')!.textContent ?? '';

const disk = new Map<string, string>();
// One phone's disk, split by account as the app's `storage.account()` splits it.
const storageFor = (userId: string) => ({
  get: async (key: string) => disk.get(`${userId}/${key}`) ?? null,
  set: async (key: string, value: string) => void disk.set(`${userId}/${key}`, value),
  remove: async (key: string) => void disk.delete(`${userId}/${key}`),
});
const open = async (userId = 'account-a') => {
  world.store = new HomeStore(storageFor(userId) as never, { origin: 'https://example.com', userId } as never, () => 'id');
  await world.store.initialize();
};
const show = () => dom.act(async () => dom.root.render(dom.h(TimezoneCard, { key: Math.random() })));
const winter = Date.UTC(2026, 0, 15, 12);

test('the words, both directions and half hours', () => {
  const london = timezoneQuestion('Australia/Brisbane', 'Europe/London', winter)!;
  assert.equal(london.title, 'Your phone is on London time');
  assert.equal(london.message,
    'Your day here runs on Brisbane time, so today started 10 hours early. Switch to London?');
  assert.match(timezoneQuestion('Europe/London', 'Australia/Brisbane', winter)!.message, /10 hours late\./);
  assert.match(timezoneQuestion('Asia/Kolkata', 'Europe/London', winter)!.message, /5 hours 30 minutes early\./);
  assert.match(timezoneQuestion('Asia/Kathmandu', 'Asia/Kolkata', winter)!.message, /started 15 minutes early\./);
  assert.match(timezoneQuestion('Australia/Adelaide', 'Australia/Brisbane', winter)!.message, /30 minutes early\./);
  assert.match(timezoneQuestion('Europe/Paris', 'Europe/London', winter)!.message, /1 hour early\./);
  assert.equal(timezoneQuestion('Australia/Brisbane', 'America/Argentina/Buenos_Aires', winter)!.phone, 'Buenos Aires');
});

test('offsets are compared as they are now', () => {
  // Same offset, different names: nothing to ask.
  assert.equal(timezoneQuestion('Australia/Brisbane', 'Australia/Lindeman', winter), null);
  // Sydney leaves daylight saving in April and then keeps Brisbane's clock.
  assert.ok(timezoneQuestion('Australia/Brisbane', 'Australia/Sydney', winter));
  assert.equal(timezoneQuestion('Australia/Brisbane', 'Australia/Sydney', Date.UTC(2026, 5, 15)), null);
  // London moves to summer time: 10 hours becomes 9.
  assert.match(timezoneQuestion('Australia/Brisbane', 'Europe/London', Date.UTC(2026, 5, 15))!.message, /9 hours/);
  assert.equal(timezoneQuestion(null, 'Europe/London', winter), null);
  assert.equal(timezoneQuestion('Not/AZone', 'Europe/London', winter), null);
});

test('shown, and hidden without a profile zone, on a matching clock or during a workout', async () => {
  await open();
  await show();
  assert.ok(text().includes('Your phone is on London time'));
  for (const [change, undo] of [
    [() => (world.profile = null), () => (world.profile = 'Australia/Brisbane')],
    [() => (world.phone = 'Australia/Brisbane'), () => (world.phone = 'Europe/London')],
    [() => (world.workouts = [{ status: 'active' }]), () => (world.workouts = [])],
    [() => (world.activity = { mode: 'active' }), () => (world.activity = null)],
  ]) {
    change!();
    await show();
    assert.equal(text(), '');
    undo!();
  }
  assert.deepEqual(world.writes, []);
});

test('Keep is remembered after a restart, per account and per phone zone', async () => {
  await show();
  await dom.click('Keep Brisbane');
  assert.equal(text(), '');
  await open();
  await show();
  assert.equal(text(), '');
  world.phone = 'Asia/Tokyo';
  await show();
  assert.ok(text().includes('Your phone is on Tokyo time'));
  world.phone = 'Europe/London';
  // The same phone and disk: one account's Keep says nothing for the next.
  await open('account-b');
  await show();
  assert.ok(text().includes('Your phone is on London time'));
  await open();
  await show();
  assert.equal(text(), '');
});

test('a failed switch says so and stays; a switch saves like the picker and clears the answers', async () => {
  await open('account-c');
  await world.store.mark('tz-keep:Asia/Tokyo');
  world.offline = true;
  await show();
  await dom.click('Switch');
  assert.ok(text().includes('Could not switch your timezone.'));
  assert.ok(text().includes('Your phone is on London time'));
  assert.equal(world.retries, 0);
  world.offline = false;
  await dom.click('Switch');
  assert.deepEqual(world.writes, [['PATCH', '/api/user/profile', { timezone: 'Europe/London' }]]);
  assert.equal(world.retries, 1);
  assert.deepEqual(world.store.getSnapshot().markers, {});
});

test('a saved zone closes the card even when what follows the save fails', async () => {
  for (const [user, broken] of [['account-d', 'markOnly'], ['account-e', 'account check']]) {
    await open(user);
    Object.assign(world, { writes: [], reported: [], retryFails: broken === 'account check' });
    if (broken === 'markOnly') world.store.markOnly = async () => Promise.reject(new Error('disk full'));
    await show();
    await dom.click('Switch');
    assert.equal(world.writes.length, 1, broken);
    assert.equal(text(), '', broken);
    assert.equal(world.reported.length, 1, broken);
  }
  world.retryFails = false;
});
