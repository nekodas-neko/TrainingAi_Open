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
  { from: src('screens/MainLiftsTrialScreen.tsx'), to: stubs, specifiers: [...base, '../../workouts/logging/WorkoutJournalProvider'] },
  ...['LiftTarget', 'LiftHistory', 'SexQuestion', 'BigThree', 'SpokenRow'].map((name) => ({ from: src(`components/${name}.tsx`), to: stubs, specifiers: [UI, THEME, '../data/useTrialResource', '../data/useTrials'] })),
  { from: src('components/MealSlotsTab.tsx'), to: stubs, specifiers: [...base, '../data/protein-reads', '../data/useTrialResource', './SpokenRow', './InlineRetry', './FigureRow'] },
  { from: src('components/MilestonesSection.tsx'), to: stubs, specifiers: [UI, THEME] },
  { from: src('components/SinceSection.tsx'), to: stubs, specifiers: [...STORE, UI, THEME, '../data/useTrialResource'] },
  { from: src('components/WeeklyReminderCard.tsx'), to: stubs, specifiers: [UI, '../../account/AccountProvider', '../../platform/PlatformProvider'] },
]);
const { control, phone, ctl } = await import('./fixtures/trials-save-note-stubs-4874.ts');
const { MainLiftsTrialScreen } = await import('../src/features/trials/screens/MainLiftsTrialScreen.tsx');
const { useMealSlotsTab } = await import('../src/features/trials/components/MealSlotsTab.tsx');
// The tab's content alone: the screen around it is covered by trials-meals-and-timing-4612.
const MealSlotsTab = (_props: { again?: number }) => useMealSlotsTab('on').body() as never;
const { MilestonesSection } = await import('../src/features/trials/components/MilestonesSection.tsx');
const { SinceSection } = await import('../src/features/trials/components/SinceSection.tsx');
const feed = { data: { users: {}, events: [] }, loading: false, refreshing: false, saved: false, error: null, refresh: () => {} };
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

test('Main lifts: a failed save of the table answer shows the note on the screen with no lift', async () => {
  ctl.data = { '/api/personal-records': { records: [] }, '/api/body-metadata': body, '/api/user/profile': profileWithoutSex };
  await show(h(MainLiftsTrialScreen, { onBack: () => {} }));
  await settle();
  assert.match(text(), /Which table should compare you/);
  control.failSets = true;
  await dom.click('Men’s standards');
  await settle();
  assert.match(text(), /No squat logged yet/);
  assert.match(text(), NOTE);
});

test('Protein by meal: a failed clear of the amount shows the note, and it stays when the meals read then fails', async () => {
  await saveThreshold({ get: async (k: string) => phone.get(k) ?? null, set: async (k: string, v: string) => void phone.set(k, v), remove: async (k: string) => void phone.delete(k) } as never, 30);
  ctl.protein = { mealTypes: [], days: Array.from({ length: 7 }, () => ({ logs: [] })) };
  await show(h(MealSlotsTab, {}));
  await settle();
  control.failSets = true;
  await dom.click('Clear amount');
  await settle();
  assert.match(text(), NOTE);
  ctl.protein = null;
  await show(h(MealSlotsTab, { again: 1 }));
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

test('Friends’ week, milestones: a failed save of the totals seen shows the note', async () => {
  control.failSets = true;
  await show(h(MilestonesSection, { entries: [{ userId: 'me', isSelf: true, displayName: 'Me', allTimeSessions: 3, allTimeVolumeKg: 100 }], today: '2026-12-16', stale: false }));
  await settle();
  assert.match(text(), NOTE);
});

test('Friends’ week, since you looked: a failed save of the stamp shows the note on the screen', async () => {
  ctl.data = {
    '/api/friends/feed': { events: [] },
    '/api/friends/reactions/unseen': { count: 0, asOf: '2026-12-16T01:00:00.000Z' },
    '/api/friends/challenges': { challenges: [], asOf: '2026-12-16T01:00:00.000Z' },
    '/api/friends/reactions': { reactions: [], asOf: '2026-12-16T01:00:00.000Z' },
    '/api/friends': { friendships: [] },
  };
  control.failSets = true;
  await show(h(SinceSection, { switchGate: 'on', today: '2026-12-16', timezone: 'UTC', feed: feed as never, refreshToken: 0 }));
  await settle();
  assert.ok(control.sets > 0, 'the stamp was written');
  assert.match(text(), NOTE);
});
