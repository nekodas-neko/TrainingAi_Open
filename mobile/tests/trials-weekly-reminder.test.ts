import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { localClockTimeToDate } from '@trainingai/shared/date-utils';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { alertSignature, platformSchema, type Alert } from '../src/features/platform/data/models.ts';
import { planAlerts, wantsNotifications } from '../src/features/platform/data/alert-plan.ts';
import { AlertScheduler } from '../src/features/platform/data/AlertScheduler.ts';
import { activeWeeklyCheck, planWeeklyCheck } from '../src/features/platform/data/weekly-check.ts';
import type { DailyReminderInput } from '../src/features/platform/data/daily-reminders.ts';
import {
  WEEKLY_REMINDER_KEY,
  announceWeeklyReminder,
  parseWeeklyReminder,
  readWeeklyReminder,
  reminderLine,
  saveWeeklyReminder,
  subscribeWeeklyReminder,
} from '../src/features/trials/data/weekly-reminder.ts';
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
  assert.match(provider, /weeklyCheck,\n\s*\),/, 'the reminder reaches the plan the scheduler reconciles');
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
