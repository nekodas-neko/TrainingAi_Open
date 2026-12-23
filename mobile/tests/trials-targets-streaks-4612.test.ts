import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { asked, gate, keyOf, rereads, phone, reads, switches } from './fixtures/trials-cards-stubs.ts';
import { initialNavigation, push } from '../src/app/navigation/stack.ts';
import { activityHistorySpec, goalsSpec, sleepSpec } from '../src/features/health/data/models.ts';
import { weeklySpec } from '../src/features/nutrition/data/models.ts';
import { hubItems } from '../src/features/trials/data/hub-list.ts';
import { mileageRunsSpec } from '../src/features/trials/data/run-mileage.ts';
import { countedReadSpec, liftingReadSpec } from '../src/features/trials/data/shared-reads.ts';
import { nutritionTargetsSpec, streakChips } from '../src/features/trials/data/streaks-trial.ts';
import { carriedRecord, defaultTrialState, parseTrialState, patched } from '../src/features/trials/data/trial-state.ts';
import { TARGET_KEYS, targetRow, weekProgress } from '../src/features/trials/data/weekly-targets.ts';
import { yearRowsSpec } from '../src/features/trials/data/year-rows.ts';
import { TRIAL_JOINS, joinedScreen, trialById } from '../src/features/trials/registry.ts';

// #4612 group 9: Weekly targets and Streaks beyond lifting are one screen. Made-up days.
const stubs = here('./trials-cards-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const SHARED = ['../../../shared/ui', '../../../shared/theme/ThemeProvider'];
const dom = await loadDom([
  {
    from: src('screens/TargetsAndStreaksTrialScreen.tsx'),
    to: stubs,
    specifiers: [...SHARED, '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../data/useTrialStored', '../components/WeeklyReminderCard', '../components/SaveFailedNote', '../components/StoredFailedCard'],
  },
  { from: src('components/JoinedPage.tsx'), to: stubs, specifiers: ['./TrialOff'] },
]);
const { TargetsAndStreaksTrialScreen } = await import('../src/features/trials/screens/TargetsAndStreaksTrialScreen.tsx');

const TODAY = '2026-12-17';
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const cardLabels = () => [...doc().querySelectorAll('[data-kind=card][data-accessible]')].map((el) => el.getAttribute('aria-label')!);
const rowLabels = () => [...doc().querySelectorAll('[data-kind=stack][data-accessible]')].map((el) => el.getAttribute('aria-label')!);
const day = (back: number) => shiftDateStr(TODAY, -back);
const lifts = [1, 3, 8, 10].map((back) => ({ date: day(back), startedAt: `${day(back)}T10:00:00Z` }));
const runs = [2, 9].map((back) => ({ date: day(back), activityType: 'run', distanceKm: 7 }));
const counted = Array.from({ length: 14 }, (_, i) => ({ date: day(i), isToday: i === 0, foodLoggingComplete: true }));
const rows = Array.from({ length: 30 }, (_, i) => ({ date: day(i), steps: 9000, proteinG: 150 }));
const nights = Array.from({ length: 30 }, (_, i) => ({ date: day(i), durationHours: 8 }));
const food = Array.from({ length: 7 }, (_, i) => ({ date: day(i), proteinG: 150 }));
const targets = { sessions: 3, runKm: 20, completeDays: null };
const put = (spec: { path: string; query?: Record<string, unknown> }, data: unknown) => reads.set(keyOf(spec), { data });
const fill = () => {
  put(liftingReadSpec, { sessions: lifts });
  put(mileageRunsSpec, { activityLogs: runs });
  put(countedReadSpec(TODAY), counted);
  put(yearRowsSpec(TODAY), { measuredOverview: rows });
  put(sleepSpec(TODAY), nights);
  put(nutritionTargetsSpec, { proteinG: 140 });
  put(goalsSpec, { stepsGoal: 8000 });
  put(weeklySpec, food);
  put(activityHistorySpec, { activityLogs: [] });
};
const render = async () => {
  await dom.act(async () => dom.root.render(null));
  await dom.act(async () => dom.root.render(dom.h(TargetsAndStreaksTrialScreen, { onBack: () => {} })));
  await dom.act(async () => dom.wait(10));
};
const oldStreaks = (over: Partial<Parameters<typeof streakChips>[0]> = {}) =>
  streakChips({ rows, failed: [], foodDays: food, activities: [], nights, proteinTargetG: 140, stepsGoal: 8000, stepsGoalType: undefined, today: TODAY, ...over });
beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 17, 12, 0, 0) });
  reads.clear();
  asked.clear();
  gate.current = 'on';
  rereads.paths = [];
  phone.stored = targets;
  phone.unread = false;
  switches.state = { 'targets-and-streaks': { on: true } };
});
afterEach(() => mock.timers.reset());
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('the two old Trials are one, their screen names open it, and search finds it by each old name', () => {
  for (const [id, screen, name] of [
    ['weekly-targets', 'more-trial-weekly-targets', 'Weekly targets'],
    ['streaks', 'more-trial-streaks', 'Streaks beyond lifting'],
  ]) {
    assert.equal(trialById(id), null, id);
    assert.equal(joinedScreen(screen), 'more-trial-targets-streaks');
    assert.equal(push(initialNavigation, { screen } as never).stack.at(-1)!.screen, 'more-trial-targets-streaks');
    const found = hubItems({ state: defaultTrialState(), open: [], query: name, onOnly: false, isNew: () => false });
    assert.ok(found.some((item) => item.kind === 'trial' && item.trial.id === 'targets-and-streaks'), name);
  }
});

test('each target and each streak reads as it did on its old screen', async () => {
  fill();
  await render();
  const week = weekProgress(targets, TODAY, lifts, runs, counted);
  for (const key of TARGET_KEYS) assert.ok(rowLabels().includes(targetRow(key, week[key], week.daysLeft).label), key);
  const labels = cardLabels().join(' | ');
  const old = oldStreaks();
  assert.equal(old.chips.length, 3);
  for (const chip of old.chips) assert.match(labels, new RegExp(`${chip.label}\\. ${chip.current} days?\\. `));
  assert.match(text(), /reminder card/);
});

test('a streak whose target is not set keeps its own row', async () => {
  fill();
  put(nutritionTargetsSpec, { proteinG: null });
  await render();
  const missing = oldStreaks({ proteinTargetG: null }).missing;
  assert.equal(missing.length, 1);
  assert.ok(cardLabels().some((label) => label.includes(missing[0].reason)));
});

test('Change targets opens a set and, for a set target, a clear for each', async () => {
  fill();
  await render();
  assert.doesNotMatch(text(), /Set sessions target/);
  await dom.click('Change targets');
  assert.match(text(), /Set lifting sessions target.*Clear lifting sessions target/);
  assert.match(text(), /Set days food logging complete target/i);
  assert.doesNotMatch(text(), /Clear days food logging complete target/i);
});

test('one failed read takes only its own row, never as zero', async () => {
  fill();
  reads.set(keyOf(mileageRunsSpec), { error: 'down' });
  await render();
  assert.ok(rowLabels().includes('Run kilometres: Couldn’t read this week’s figure.'), rowLabels().join(' | '));
  const week = weekProgress(targets, TODAY, lifts, [], counted);
  assert.ok(rowLabels().includes(targetRow('sessions', week.sessions, week.daysLeft).label));
  assert.equal(cardLabels().filter((l) => /days?\. Hit/.test(l)).length, 3);
});

test('Retry on the week asks again only for the figure that failed', async () => {
  fill();
  reads.set(keyOf(mileageRunsSpec), { error: 'down' });
  await render();
  await dom.click('Retry');
  assert.deepEqual(rereads.paths, [mileageRunsSpec.path]);
});

test('Retry on the streaks asks again only for what they could not read', async () => {
  fill();
  reads.set(keyOf(goalsSpec), { error: 'down' });
  await render();
  await dom.click('Retry');
  assert.deepEqual(rereads.paths, [goalsSpec.path]);
});

test('unread targets and an unfinished read are neither failed nor zero', async () => {
  fill();
  phone.unread = true;
  reads.delete(keyOf(countedReadSpec(TODAY)));
  await render();
  assert.ok(rowLabels().every((label) => label.endsWith('Reading…')), rowLabels().join(' | '));
  assert.doesNotMatch(text(), /Couldn’t/);
});

test('an unread Trial switch is a failed card', async () => {
  gate.current = 'failed';
  await render();
  assert.match(text(), /Couldn’t load Weekly targets and streaks/);
});

test('the join keeps a reminder quiet when Weekly targets was off, until it is switched or set again', () => {
  const join = TRIAL_JOINS.find((entry) => entry.into === 'targets-and-streaks')!;
  const off = { on: false, note: '', verdict: null, lastOpened: null };
  const on = { ...off, on: true };
  const quiet = carriedRecord({ 'weekly-targets': off, streaks: on }, join)!;
  assert.equal(quiet.on, true);
  assert.equal(quiet.quiet, true);
  assert.equal(carriedRecord({ 'weekly-targets': on, streaks: off }, join)!.quiet, undefined);
  assert.equal(carriedRecord({ streaks: on }, join)!.quiet, undefined, 'never had Weekly targets');
  const stored = parseTrialState(JSON.stringify({ 'targets-and-streaks': quiet }));
  assert.equal(stored['targets-and-streaks'].quiet, true, 'it survives a restart');
  assert.equal(patched(quiet, { lastOpened: TODAY }).quiet, true, 'opening the screen does not end it');
  assert.equal(patched(quiet, { on: true }).quiet, undefined);
  assert.equal(patched(quiet, { quiet: undefined }).quiet, undefined);
});

test('a paused reminder says so on its card', async () => {
  fill();
  switches.state = { 'targets-and-streaks': { on: true, quiet: true } };
  await render();
  assert.match(text(), /reminder card, paused/);
  switches.changes = [];
  await dom.click('Resume reminder');
  assert.deepEqual(switches.changes, [['targets-and-streaks', { quiet: undefined }]]);
});

test('a typed target is never sent, and the screen says where it is kept', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../src/features/trials/screens/TargetsAndStreaksTrialScreen.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\.post\(|\.put\(|\.write\(|fetch\(/);
  fill();
  await render();
  assert.match(text(), /kept on this phone/i);
});
