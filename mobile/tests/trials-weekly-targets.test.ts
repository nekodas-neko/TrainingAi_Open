import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { toAestDay } from '@trainingai/shared/date-utils';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import {
  TARGET_KEYS,
  WEEKLY_TARGETS_KEY,
  emptyWeeklyTargets,
  parseWeeklyTargets,
  progressText,
  readWeeklyTargets,
  saveWeeklyTargets,
  targetFromInput,
  targetRow,
  weekProgress,
} from '../src/features/trials/data/weekly-targets.ts';
import { TRIAL_VIEWS, forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { switchOffNoteFor } from '../src/features/trials/data/trial-switch.ts';
import { TRIALS } from '../src/features/trials/registry.ts';
import { sqliteFixture } from './storage-fixture.ts';

const TARGETS = { sessions: 3, runKm: 20, completeDays: 5 };
const lift = (date: string) => ({ date });
const run = (date: string, km: number | null) => ({ date, activityType: 'run', distanceKm: km });
const day = (date: string, foodLoggingComplete: boolean) => ({ date, foodLoggingComplete });
// 2026-12-16 is a Wednesday; its week starts Monday 14 Dec and last week started Monday 7 Dec.
const TODAY = '2026-12-16';

test('a full history: this week and last week against each target, with the days left', () => {
  const p = weekProgress(
    TARGETS,
    TODAY,
    [lift('2026-12-14'), lift('2026-12-15'), lift('2026-12-08'), lift('2026-12-09'), lift('2026-12-10'), lift('2026-12-13')],
    [run('2026-12-14', 10.2), run('2026-12-15', 6.2), run('2026-12-13', 8)],
    [day('2026-12-14', true), day('2026-12-15', true), day('2026-12-16', false), day('2026-12-12', true), day('2026-12-11', false)],
  );
  assert.equal(p.weekStart, '2026-12-14');
  assert.equal(p.daysLeft, 5, 'Wednesday to Sunday');
  assert.deepEqual(p.sessions, { done: 2, target: 3, lastWeek: 4 }, 'Sunday 13 Dec is last week');
  assert.equal(Math.round(p.runKm.done * 10) / 10, 16.4);
  assert.equal(p.runKm.lastWeek, 8);
  assert.deepEqual(p.completeDays, { done: 2, target: 5, lastWeek: 1 }, 'only days marked complete count');
  const row = targetRow('sessions', p.sessions, p.daysLeft);
  assert.equal(row.text, '2 of 3');
  assert.equal(row.left, '5 days left');
  assert.equal(row.last, 'Last week: 4 sessions');
  assert.equal(row.label, 'Lifting sessions: 2 of 3 sessions. 5 days left. Last week: 4 sessions.', 'TalkBack hears the label, figures and days together');
  assert.equal(row.fraction, 2 / 3);
  assert.equal(progressText('runKm', p.runKm), '16.4 of 20.0 km');
});

test('a short history and an empty one read as zero, with no penalty line', () => {
  const short = weekProgress(TARGETS, TODAY, [lift('2026-12-14')], [], []);
  assert.equal(short.sessions.done, 1);
  assert.equal(short.sessions.lastWeek, 0);
  assert.equal(short.runKm.done, 0);
  const none = weekProgress(emptyWeeklyTargets(), TODAY, [], [], []);
  for (const key of TARGET_KEYS) {
    assert.equal(none[key].done, 0);
    assert.equal(none[key].target, null);
  }
  const row = targetRow('runKm', none.runKm, none.daysLeft);
  assert.equal(row.text, '0.00 km so far, no target set');
  assert.equal(row.fraction, 0, 'no target is an empty bar');
  const text = JSON.stringify(row).toLowerCase();
  assert.doesNotMatch(text, /streak|missed|behind|should|try to/, 'no streak line and no advice');
});

test('a target that is passed keeps a full bar', () => {
  const p = weekProgress({ ...TARGETS, sessions: 2 }, TODAY, [lift('2026-12-14'), lift('2026-12-15'), lift('2026-12-16')], [], []);
  assert.equal(p.sessions.done, 3);
  assert.equal(targetRow('sessions', p.sessions, p.daysLeft).fraction, 1);
});

test('a week across the daylight-saving change in Sydney still has seven local days', () => {
  // Sydney's clocks went forward on Sunday 4 Oct 2026: that week is 23 hours shorter at the end, 28 Sep to 4 Oct.
  const sunday = '2026-10-04';
  const p = weekProgress(
    TARGETS,
    sunday,
    [lift('2026-09-28'), lift('2026-10-01'), lift('2026-10-04'), lift('2026-10-05'), lift('2026-09-27')],
    [run('2026-09-28', 5), run('2026-10-04', 5), run('2026-09-27', 7)],
    [day('2026-09-28', true), day('2026-10-04', true), day('2026-10-05', true)],
  );
  assert.equal(p.weekStart, '2026-09-28');
  assert.equal(p.daysLeft, 1, 'Sunday is the last day');
  assert.equal(p.sessions.done, 3, 'Monday 28 Sep to Sunday 4 Oct; the 5th is the next week and a day after today is never counted');
  assert.equal(p.sessions.lastWeek, 1);
  assert.equal(p.runKm.done, 10);
  assert.equal(p.runKm.lastWeek, 7);
  assert.equal(p.completeDays.done, 2);
  // The Monday after the change starts a new week with nothing yet.
  const next = weekProgress(TARGETS, '2026-10-05', [lift('2026-10-04'), lift('2026-10-05')], [], []);
  assert.equal(next.sessions.done, 1);
  assert.equal(next.sessions.lastWeek, 1);
  assert.equal(next.daysLeft, 7);
});

test('a session near midnight on Sunday lands in the week of its local day, not the UTC one', () => {
  const tz = 'Australia/Sydney';
  // 23:50 on Sunday 4 Oct 2026 in Sydney (UTC+11) is 12:50 UTC the same day; 00:10 Monday there is still Sunday in UTC.
  const lateSunday = toAestDay(new Date('2026-10-04T12:50:00Z'), tz);
  const earlyMonday = toAestDay(new Date('2026-10-04T13:10:00Z'), tz);
  assert.equal(lateSunday, '2026-10-04');
  assert.equal(earlyMonday, '2026-10-05');
  const p = weekProgress(TARGETS, '2026-10-05', [lift(lateSunday), lift(earlyMonday)], [], []);
  assert.equal(p.sessions.done, 1, 'the Monday one is this week');
  assert.equal(p.sessions.lastWeek, 1, 'the Sunday one is last week');
});

test('what is typed is validated: whole numbers for sessions and days, kilometres above 0, all within their limits', () => {
  assert.equal(targetFromInput('sessions', '3'), 3);
  assert.equal(targetFromInput('sessions', '3.5'), null);
  assert.equal(targetFromInput('sessions', '0'), null);
  assert.equal(targetFromInput('sessions', '15'), null);
  assert.equal(targetFromInput('completeDays', '7'), 7);
  assert.equal(targetFromInput('completeDays', '8'), null);
  assert.equal(targetFromInput('runKm', '12,5'), 12.5, 'a comma counts as a point');
  assert.equal(targetFromInput('runKm', '12.345'), 12.35);
  assert.equal(targetFromInput('runKm', '501'), null);
  assert.equal(targetFromInput('runKm', '-3'), null);
  assert.equal(targetFromInput('runKm', ''), null);
  assert.equal(targetFromInput('runKm', 'abc'), null);
  assert.equal(targetFromInput('runKm', 'Infinity'), null);
});

test('a damaged saved value is dropped one figure at a time, and garbage is empty', () => {
  assert.deepEqual(parseWeeklyTargets(null), emptyWeeklyTargets());
  assert.deepEqual(parseWeeklyTargets('not json'), emptyWeeklyTargets());
  assert.deepEqual(parseWeeklyTargets('[1,2]'), emptyWeeklyTargets());
  assert.deepEqual(parseWeeklyTargets(JSON.stringify({ sessions: 3, runKm: -4, completeDays: 99 })), { sessions: 3, runKm: null, completeDays: null });
  assert.deepEqual(parseWeeklyTargets(JSON.stringify({ sessions: 2.5, runKm: 10, completeDays: 'x' })), { sessions: null, runKm: 10, completeDays: null });
});

test('targets are kept per account and survive switching the Trial off', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const store = await createLocalStorage(db.database);
  const one = store.account('https://example.com', 'one');
  const two = store.account('https://example.com', 'two');
  await saveWeeklyTargets(one, TARGETS);
  assert.deepEqual(await readWeeklyTargets(one), TARGETS);
  assert.deepEqual(await readWeeklyTargets(two), emptyWeeklyTargets(), 'another account sees none of them');
  // Switching the Trial off forgets only its saved views, never the key the person typed into.
  await forgetTrialViews(null, 'weekly-targets');
  assert.deepEqual(await readWeeklyTargets(one), TARGETS);
  assert.ok(!TRIAL_VIEWS['weekly-targets']().some((view) => view.path.includes('weekly')), 'no view of the targets is forgotten');
  assert.equal(await one.get(WEEKLY_TARGETS_KEY) !== null, true);
  assert.match(switchOffNoteFor('weekly-targets'), /keeps the targets you set on this phone and takes the reminder away/);
});

test('the Trial is in the hub with a sentence, and its screen reads through the gate and is never sent a target', () => {
  const trial = TRIALS.find((entry) => entry.id === 'weekly-targets');
  assert.ok(trial);
  assert.equal(trial.screen, 'more-trial-weekly-targets');
  assert.ok(trial.sentence.length > 20 && trial.sentence.endsWith('.'));
  const source = readFileSync(new URL('../src/features/trials/screens/WeeklyTargetsTrialScreen.tsx', import.meta.url), 'utf8');
  assert.match(source, /useTrialGate\('weekly-targets'/);
  assert.doesNotMatch(source, /\.post\(|\.put\(|fetch\(/, 'a target is never sent');
  assert.match(source, /kept on this phone/i);
});
