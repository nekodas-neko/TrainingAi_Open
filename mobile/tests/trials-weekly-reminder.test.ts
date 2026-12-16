import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { localClockTimeToDate } from '@trainingai/shared/date-utils';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { alertSignature, platformSchema, type Alert } from '../src/features/platform/data/models.ts';
import { planAlerts, wantsNotifications } from '../src/features/platform/data/alert-plan.ts';
import { AlertScheduler } from '../src/features/platform/data/AlertScheduler.ts';
import { activeWeeklyCheck, planWeeklyCheck, resolveWeeklyCheck, weeklyCheckAlertOf } from '../src/features/platform/data/weekly-check.ts';
import type { DailyReminderInput } from '../src/features/platform/data/daily-reminders.ts';
import {
  WEEKLY_REMINDER_KEY,
  announceWeeklyReminder,
  parseWeeklyReminder,
  readWeeklyReminder,
  REMINDER_NOTE,
  reminderLine,
  saveWeeklyReminder,
  subscribeWeeklyReminder,
} from '../src/features/trials/data/weekly-reminder.ts';
import { TRIALS } from '../src/features/trials/registry.ts';
import { sqliteFixture } from './storage-fixture.ts';

const TZ = 'Australia/Brisbane';
const SATURDAY = '2026-12-12';
const SUNDAY = '2026-12-13';
const MIDDAY = localClockTimeToDate(SATURDAY, '12:00', TZ)!.getTime();
const CHECK = { weekday: 0, time: '18:00' }; // Sunday 18:00
const settings = platformSchema.parse({
  scope: 'u1',
  reminders: [{ id: 'r1', kind: 'workout', title: 'Lift', time: '07:00', days: [0, 1, 2, 3, 4, 5, 6], enabled: true }],
});
const daily: DailyReminderInput = {
  today: SATURDAY,
  tz: TZ,
  supplements: [{ id: 'sup-1', name: 'Creatine', active: true, reminderEnabled: true, reminderTime: '08:00', loggedToday: false }],
  mealTypes: [],
  loggedMealTypeIds: [],
  estimateMealTypeIds: [],
  bedtime: { bedtimeHour: 22, bedtimeMinute: 0 },
  mealReminders: true,
  dayReviewReminders: false,
};
const plan = (check: typeof CHECK | null) => planAlerts(settings, [], null, MIDDAY, [], daily, { today: SATURDAY, tz: TZ }, check);
const isCheck = (alert: Alert) => alert.id.includes(':weekly-check:');

function fakeService() {
  const scheduled = new Map<string, Alert>();
  const log: string[] = [];
  return {
    scheduled,
    log,
    service: {
      list: async () => [...scheduled.values()].map((a) => ({ id: a.id, signature: alertSignature(a) })),
      schedule: async (a: Alert) => {
        scheduled.set(a.id, a);
        log.push(`schedule ${a.id}`);
      },
      cancel: async (id: string) => {
        scheduled.delete(id);
        log.push(`cancel ${id}`);
      },
    },
  };
}

test('the reminder is a dated alert at the chosen day and time in the profile’s zone', () => {
  const alerts = planWeeklyCheck('u1', CHECK, { today: SATURDAY, tz: TZ });
  assert.equal(alerts.length, 1, 'tomorrow is the Sunday; today is not');
  assert.equal(alerts[0].id, 'u1:weekly-check:2026-12-13');
  assert.ok('at' in alerts[0].trigger);
  assert.equal(alerts[0].trigger.at, localClockTimeToDate(SUNDAY, '18:00', TZ)!.getTime());
  assert.equal(planWeeklyCheck('u1', CHECK, { today: SUNDAY, tz: TZ })[0].id, 'u1:weekly-check:2026-12-13', 'on the day itself it is today’s');
  assert.deepEqual(planWeeklyCheck('u1', null, { today: SATURDAY, tz: TZ }), []);
  assert.deepEqual(planWeeklyCheck('u1', { weekday: 3, time: '09:00' }, { today: SATURDAY, tz: TZ }), [], 'a Wednesday reminder has no day in the next two');
});

test('reconcile keeps the reminder while the Trial is on and a reminder is set, and removes it when either is off', async () => {
  const fake = fakeService();
  const scheduler = new AlertScheduler(fake.service);
  const on = activeWeeklyCheck(true, CHECK);
  await scheduler.reconcile(plan(on));
  assert.ok(fake.scheduled.has('u1:weekly-check:2026-12-13'), 'planned');
  // Another reconcile with the same plan (a refresh, a focus) neither cancels nor reschedules it.
  fake.log.length = 0;
  await scheduler.reconcile(plan(on));
  assert.deepEqual(fake.log, [], 'kept as it is');
  // The Trial switched off: the reminder is set but the plan drops it, and only it.
  fake.log.length = 0;
  await scheduler.reconcile(plan(activeWeeklyCheck(false, CHECK)));
  assert.deepEqual(fake.log, ['cancel u1:weekly-check:2026-12-13'], 'only the weekly reminder goes');
  // Switched on again: it returns.
  await scheduler.reconcile(plan(activeWeeklyCheck(true, CHECK)));
  assert.ok(fake.scheduled.has('u1:weekly-check:2026-12-13'));
  // The reminder cleared while the Trial stays on.
  fake.log.length = 0;
  await scheduler.reconcile(plan(activeWeeklyCheck(true, null)));
  assert.deepEqual(fake.log, ['cancel u1:weekly-check:2026-12-13']);
  assert.ok([...fake.scheduled.keys()].every((id) => !id.includes('weekly-check')));
});

test('no other reminder changes when the weekly one is added or taken away', () => {
  const without = plan(null);
  const withIt = plan(CHECK);
  assert.ok(without.length > 0, 'the fixture has other reminders to compare');
  assert.deepEqual(withIt.filter((a) => !isCheck(a)), without, 'every other alert is identical, in order');
  assert.equal(withIt.filter(isCheck).length, 1);
});

test('sign-out empties the plan like every other reminder, and takes the weekly one with it', async () => {
  const fake = fakeService();
  const scheduler = new AlertScheduler(fake.service);
  await scheduler.reconcile(plan(CHECK));
  assert.ok([...fake.scheduled.keys()].some((id) => id.includes('weekly-check')) && fake.scheduled.size > 1);
  await scheduler.reconcile([]); // what the provider sends with no signed-in account
  assert.equal(fake.scheduled.size, 0);
  const provider = readFileSync(new URL('../src/features/platform/PlatformProvider.tsx', import.meta.url), 'utf8');
  assert.match(provider, /state\?\.ready && permission\s*\?[\s\S]*?: '\[\]'/, 'no account or no permission plans nothing');
  assert.match(provider, /weeklyCheck \?\? null,\n\s*\),/, 'the reminder reaches the plan the scheduler reconciles');
});

test('a Trial that is on with a reminder set counts as needing notification permission', () => {
  const bare = platformSchema.parse({ scope: 'u1', walkCues: false, reminders: [] });
  assert.equal(wantsNotifications(bare, false, {}), false);
  assert.equal(wantsNotifications(bare, false, { weeklyCheckOn: true }), true);
});

test('the reminder is kept per account, a damaged one schedules nothing, and clearing removes it', async (t) => {
  assert.equal(parseWeeklyReminder(null), null);
  assert.equal(parseWeeklyReminder('nonsense'), null);
  assert.equal(parseWeeklyReminder(JSON.stringify({ weekday: 7, time: '18:00' })), null);
  assert.equal(parseWeeklyReminder(JSON.stringify({ weekday: 0, time: '25:00' })), null);
  assert.deepEqual(parseWeeklyReminder(JSON.stringify(CHECK)), CHECK);
  assert.equal(reminderLine(CHECK), 'Sunday 18:00');
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const store = await createLocalStorage(db.database);
  const one = store.account('https://example.com', 'one');
  const two = store.account('https://example.com', 'two');
  await saveWeeklyReminder(one, CHECK);
  assert.deepEqual(await readWeeklyReminder(one), CHECK);
  assert.equal(await readWeeklyReminder(two), null);
  await saveWeeklyReminder(one, null);
  assert.equal(await one.get(WEEKLY_REMINDER_KEY), null);
});

test('a change is announced only to listeners of the same account', () => {
  const seen: unknown[] = [];
  const stop = subscribeWeeklyReminder('a', (reminder) => seen.push(reminder));
  announceWeeklyReminder('a', CHECK);
  announceWeeklyReminder('b', null);
  announceWeeklyReminder(null, null);
  stop();
  announceWeeklyReminder('a', null);
  assert.deepEqual(seen, [CHECK]);
});

test('an unread Trial switch or reminder is not "no reminder", so the scheduled reminder is not cancelled at app start', async () => {
  const key = 'https://example.com|one';
  const none = { key: null, on: undefined as boolean | undefined };
  // Neither read has landed: unread, not null.
  assert.equal(resolveWeeklyCheck(key, { key, on: undefined }, { key, value: undefined }), undefined);
  // The switch is read as on but the reminder is not yet.
  assert.equal(resolveWeeklyCheck(key, { key, on: true }, { key, value: undefined }), undefined);
  // Values read for another account do not count as read for this one.
  assert.equal(resolveWeeklyCheck(key, { key: 'other', on: true }, { key: 'other', value: CHECK }), undefined);
  // Both read: the answer, including a known "off" and a known "no reminder".
  assert.deepEqual(resolveWeeklyCheck(key, { key, on: true }, { key, value: CHECK }), CHECK);
  assert.equal(resolveWeeklyCheck(key, { key, on: false }, { key, value: undefined }), null);
  assert.equal(resolveWeeklyCheck(key, { key, on: true }, { key, value: null }), null);
  // Signed out is a known answer, so sign-out still clears it.
  assert.equal(resolveWeeklyCheck(null, none, { key: null, value: undefined }), null);

  // What the provider does with it: reconcile before the reads land leaves the weekly reminder, and nothing else.
  const fake = fakeService();
  const scheduler = new AlertScheduler(fake.service);
  await scheduler.reconcile(plan(CHECK));
  fake.log.length = 0;
  const unread = resolveWeeklyCheck(key, { key, on: undefined }, { key, value: undefined });
  await scheduler.reconcile(plan(unread ?? null), unread === undefined ? weeklyCheckAlertOf('u1') : undefined);
  assert.ok(fake.scheduled.has('u1:weekly-check:2026-12-13'), 'still scheduled');
  assert.deepEqual(fake.log.filter((line) => line.includes('weekly-check')), [], 'not cancelled and not re-planned');
  // Once the reads say "off" it is cancelled.
  const off = resolveWeeklyCheck(key, { key, on: false }, { key, value: CHECK });
  await scheduler.reconcile(plan(off ?? null), off === undefined ? weeklyCheckAlertOf('u1') : undefined);
  assert.ok(!fake.scheduled.has('u1:weekly-check:2026-12-13'), 'cancelled once the Trial is read as off');
  const provider = readFileSync(new URL('../src/features/platform/PlatformProvider.tsx', import.meta.url), 'utf8');
  assert.match(provider, /holdWeekly && weeklyScope \? weeklyCheckAlertOf\(weeklyScope\) : undefined/);
});

test('the reminder stays at 18:00 local on both sides of a daylight-saving change, and a time in a skipped hour is whatever the shared helper says', () => {
  const SYD = 'Australia/Sydney';
  // Clocks go back on Sunday 4 April 2027 and forward on Sunday 3 October 2027.
  const cases: Array<[string, string, string]> = [
    ['2027-03-27', '2027-03-28', '2027-03-28T07:00:00.000Z'], // still daylight time, UTC+11
    ['2027-04-03', '2027-04-04', '2027-04-04T08:00:00.000Z'], // the day of the change, now UTC+10
  ];
  for (const [today, day, iso] of cases) {
    const alerts = planWeeklyCheck('u1', CHECK, { today, tz: SYD });
    assert.equal(alerts.length, 1, day);
    assert.equal(alerts[0].id, `u1:weekly-check:${day}`);
    assert.ok('at' in alerts[0].trigger);
    assert.equal(new Date(alerts[0].trigger.at).toISOString(), iso, `18:00 local on ${day}`);
  }
  // 02:30 does not exist on 3 October 2027 in Sydney: the plan agrees with the helper, one alert, a real time.
  const gap = planWeeklyCheck('u1', { weekday: 0, time: '02:30' }, { today: '2027-10-02', tz: SYD });
  const expected = localClockTimeToDate('2027-10-03', '02:30', SYD)?.getTime();
  if (expected === undefined || !Number.isFinite(expected)) assert.equal(gap.length, 0);
  else {
    assert.equal(gap.length, 1);
    assert.ok('at' in gap[0].trigger);
    assert.equal(gap[0].trigger.at, expected);
  }
});

test('the screen says the reminder is planned when the app has been opened in the day or two before', () => {
  assert.match(REMINDER_NOTE, /plans it when the app has been opened in the day or two before/);
});

test('the hub sentence for Weekly targets is about 90 characters', () => {
  const trial = TRIALS.find((t) => t.id === 'weekly-targets')!;
  assert.ok(trial.sentence.length <= 92, `${trial.sentence.length} characters`);
  assert.ok(trial.sentence.endsWith('.'));
});

test('the hold covers only the signed-in account: another account\'s weekly reminder is not kept (#4812)', () => {
  const keep = weeklyCheckAlertOf('u2');
  assert.equal(keep('u2:weekly-check:2026-12-13'), true);
  assert.equal(keep('u1:weekly-check:2026-12-13'), false, 'the previous account is not held');
  assert.equal(keep('u2:meal:2026-12-13'), false, 'no other reminder is held');
  assert.equal(keep('u20:weekly-check:2026-12-13'), false, 'a scope that only starts the same is not held');
});
