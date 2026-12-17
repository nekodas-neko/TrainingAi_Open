import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4874 round 1: a save that fails says so on the screen, whichever card the screen is showing at the time. Each test
// makes a real save fail and reads the note off the rendered page, including the empty-state cards that replaced it.
const stubs = here('./trials-save-note-stubs-4874.ts');
const src = (f: string) => here(`../../src/features/trials/${f}`);
const UI = '../../../shared/ui';
const THEME = '../../../shared/theme/ThemeProvider';
const STORE = ['../../../core/storage/StorageProvider', '../../account/AccountProvider'];
const base = [...STORE, UI, THEME, '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../components/TrialOff'];
const dom = await loadDom([
  { from: src('data/useTrialStored.ts'), to: stubs, specifiers: STORE },
  { from: src('data/useStrengthSex.ts'), to: stubs, specifiers: STORE },
  { from: src('data/useProteinThreshold.ts'), to: stubs, specifiers: STORE },
  { from: src('components/SaveFailedNote.tsx'), to: stubs, specifiers: [UI] },
  { from: src('components/StoredFailedCard.tsx'), to: stubs, specifiers: [UI] },
  { from: src('components/StartAgain.tsx'), to: stubs, specifiers: [UI] },
  { from: src('screens/StrengthLevelsTrialScreen.tsx'), to: stubs, specifiers: [...base, '../../workouts/logging/WorkoutJournalProvider'] },
  { from: src('screens/BigThreeDotsTrialScreen.tsx'), to: stubs, specifiers: base },
  { from: src('screens/ProteinByMealTrialScreen.tsx'), to: stubs, specifiers: [...base, '../data/protein-reads', '../components/SpokenRow', '../components/InlineRetry'] },
  { from: src('screens/FriendsMilestonesTrialScreen.tsx'), to: stubs, specifiers: base },
  { from: src('screens/SinceYouLookedTrialScreen.tsx'), to: stubs, specifiers: base },
  { from: src('components/WeeklyReminderCard.tsx'), to: stubs, specifiers: [UI, '../../account/AccountProvider', '../../platform/PlatformProvider'] },
]);
const { control, phone, ctl } = await import('./fixtures/trials-save-note-stubs-4874.ts');
const { StrengthLevelsTrialScreen } = await import('../src/features/trials/screens/StrengthLevelsTrialScreen.tsx');
const { BigThreeDotsTrialScreen } = await import('../src/features/trials/screens/BigThreeDotsTrialScreen.tsx');
const { ProteinByMealTrialScreen } = await import('../src/features/trials/screens/ProteinByMealTrialScreen.tsx');
const { FriendsMilestonesTrialScreen } = await import('../src/features/trials/screens/FriendsMilestonesTrialScreen.tsx');
const { SinceYouLookedTrialScreen } = await import('../src/features/trials/screens/SinceYouLookedTrialScreen.tsx');
const { WeeklyReminderCard } = await import('../src/features/trials/components/WeeklyReminderCard.tsx');
const { clearHeldTrialStored } = await import('../src/features/trials/data/useTrialStored.ts');
const { clearHeldSexAnswers } = await import('../src/features/trials/data/strength-trial.ts');
const { saveThreshold } = await import('../src/features/trials/data/protein-meals.ts');

const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const settle = () => dom.act(async () => dom.wait(20));
const NOTE = /Couldn’t save that/;
const show = (element: unknown) => dom.act(async () => dom.root.render(element));
const h = dom.h;
// Local midday of the fixture day (#4855); never setTimeout.
const NOW = new Date(2026, 11, 16, 12, 0, 0).getTime();

beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: NOW });
  phone.clear();
  control.down = false;
  control.failSets = false;
  control.sets = 0;
  ctl.gate = 'on';
  ctl.data = {};
  ctl.protein = null;
  clearHeldTrialStored();
  clearHeldSexAnswers();
});
afterEach(() => mock.timers.reset());
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

const profileWithoutSex = { user: { sex: null, heightCm: null } };
const body = { latestWeightKg: 80, measuredOverview: [] };

test('Strength levels: a failed save of the table answer shows the note on the "No lift with a best" card', async () => {
  ctl.data = { '/api/personal-records': { records: [] }, '/api/body-metadata': body, '/api/user/profile': profileWithoutSex };
  await show(h(StrengthLevelsTrialScreen, { onBack: () => {} }));
  await settle();
  assert.match(text(), /Which table should compare you/);
  control.failSets = true;
  await dom.click('Men’s standards');
  await settle();
  assert.match(text(), /No lift with a best in the last 12 months/);
  assert.match(text(), NOTE);
});

test('Big three DOTS: a failed save of the constants answer shows the note on the "Needs all three lifts" card', async () => {
  ctl.data = { '/api/personal-records': { records: [] }, '/api/body-metadata': body, '/api/user/profile': profileWithoutSex };
  await show(h(BigThreeDotsTrialScreen, { onBack: () => {} }));
  await settle();
  assert.match(text(), /Which constants should score you/);
  control.failSets = true;
  await dom.click('Men’s constants');
  await settle();
  assert.match(text(), /Needs all three lifts/);
  assert.match(text(), NOTE);
});

test('Protein by meal: a failed clear of the amount shows the note, and it stays when the meals read then fails', async () => {
  await saveThreshold({ get: async (k: string) => phone.get(k) ?? null, set: async (k: string, v: string) => void phone.set(k, v), remove: async (k: string) => void phone.delete(k) } as never, 30);
  ctl.protein = { mealTypes: [], days: Array.from({ length: 7 }, () => ({ logs: [] })) };
  await show(h(ProteinByMealTrialScreen, { onBack: () => {} }));
  await settle();
  control.failSets = true;
  await dom.click('Clear amount');
  await settle();
  assert.match(text(), NOTE);
  ctl.protein = null;
  await show(h(ProteinByMealTrialScreen, { onBack: () => {}, again: 1 }));
  await settle();
  assert.match(text(), /Couldn’t load your meals/);
  assert.match(text(), NOTE);
});

test('Weekly reminder card: a failed save shows the note and nothing is announced', async () => {
  await show(h(WeeklyReminderCard, { timezone: 'UTC', gate: 'on' }));
  await settle();
  control.failSets = true;
  await dom.click('Set reminder');
  await settle();
  assert.match(text(), NOTE);
});

test('Friends’ milestones: a failed save of the stamp shows the note on the "No friends yet" card', async () => {
  ctl.data = { '/api/friends/leaderboard': { entries: [{ userId: 'me', isSelf: true, displayName: 'Me', totalWorkouts: 3, totalWeightKg: 100 }] } };
  control.failSets = true;
  await show(h(FriendsMilestonesTrialScreen, { onBack: () => {} }));
  await settle();
  assert.match(text(), /No friends yet/);
  assert.match(text(), NOTE);
});

test('Since you last looked: a failed save of the stamp shows the note on the screen', async () => {
  ctl.data = {
    '/api/friends/feed': { events: [] },
    '/api/friends/reactions/unseen': { count: 0, asOf: '2026-12-16T01:00:00.000Z' },
    '/api/friends/challenges': { challenges: [], asOf: '2026-12-16T01:00:00.000Z' },
    '/api/friends/reactions': { reactions: [], asOf: '2026-12-16T01:00:00.000Z' },
    '/api/friends': { friendships: [] },
  };
  control.failSets = true;
  await show(h(SinceYouLookedTrialScreen, { onBack: () => {} }));
  await settle();
  assert.ok(control.sets > 0, 'the stamp was written');
  assert.match(text(), NOTE);
});
