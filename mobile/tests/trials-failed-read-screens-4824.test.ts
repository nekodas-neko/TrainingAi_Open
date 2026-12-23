import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { EXPERIMENT_KEY } from '../src/features/trials/data/experiment.ts';
import { MILESTONES_SEEN_KEY } from '../src/features/trials/data/milestones.ts';
import { WEEKLY_REMINDER_KEY } from '../src/features/trials/data/weekly-reminder.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, phone } from './fixtures/trials-stored-stubs.ts';

// #4824 review round 2: the screens render for real; their storage throws on `get`, then recovers.
const stubs = here('./trials-screen-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const STORE = ['../../../core/storage/StorageProvider', '../../account/AccountProvider'];
const UI = '../../../shared/ui';
const dom = await loadDom([
  { from: src('data/useTrialStored.ts'), to: stubs, specifiers: STORE },
  { from: src('data/useExperiment.ts'), to: stubs, specifiers: STORE },
  {
    from: src('components/MorningTest.tsx'),
    to: stubs,
    specifiers: [
      UI,
      '../../../shared/theme/ThemeProvider',
      '../../workouts/WorkoutProvider',
      '../data/useTrials',
      './ComparisonLines',
      './ExperimentConfirm',
      './SaveFailedNote',
    ],
  },
  {
    from: src('screens/FriendsMilestonesTrialScreen.tsx'),
    to: stubs,
    specifiers: [UI, '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../components/TrialOff', '../components/SaveFailedNote'],
  },
  { from: src('components/StoredFailedCard.tsx'), to: stubs, specifiers: [UI] },
  { from: src('components/StartAgain.tsx'), to: stubs, specifiers: [UI] },
  {
    from: src('components/WeeklyReminderCard.tsx'),
    to: stubs,
    specifiers: [UI, '../../account/AccountProvider', '../../platform/PlatformProvider', './SaveFailedNote'],
  },
]);
const { MorningTest } = await import('../src/features/trials/components/MorningTest.tsx');
const { FriendsMilestonesTrialScreen } = await import('../src/features/trials/screens/FriendsMilestonesTrialScreen.tsx');
const { WeeklyReminderCard } = await import('../src/features/trials/components/WeeklyReminderCard.tsx');
const { clearHeldTrialStored } = await import('../src/features/trials/data/useTrialStored.ts');
const { clearHeldExperiments } = await import('../src/features/trials/data/experiment.ts');

const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const settle = () => dom.act(async () => dom.wait(20));
const FAILED = 'Couldn’t read what you saved';

beforeEach(() => {
  phone.clear();
  control.down = false;
  control.sets = 0;
  control.removes = 0;
  clearHeldTrialStored();
  clearHeldExperiments();
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('The test tab: a failed read shows the failed card, not a skeleton, and Retry shows the stored experiment', async () => {
  phone.set(EXPERIMENT_KEY, JSON.stringify({ behaviour: 'steps', metric: 'rhr', start: '2026-12-10' }));
  control.down = true;
  await dom.act(async () => dom.root.render(dom.h(MorningTest, { today: '2026-12-17', body: { refresh: () => {} }, days: { refresh: () => {} }, choice: { behaviour: 'steps', metric: 'rhr' }, onChoice: () => {} })));
  await settle();
  assert.match(text(), new RegExp(FAILED));
  assert.equal(doc().querySelector('[data-ui=Skeleton]'), null, 'no skeleton forever');
  assert.equal(control.sets, 0);
  control.down = false;
  await dom.click('Retry');
  await settle();
  assert.doesNotMatch(text(), new RegExp(FAILED));
  assert.doesNotMatch(text(), /Start an experiment/, 'the stored experiment is shown, not the empty start card');
});

test('Friends’ milestones: a failed read of the totals seen shows the failed card with Retry, and Retry recovers', async () => {
  phone.set(MILESTONES_SEEN_KEY, JSON.stringify({ totals: {}, passed: [] }));
  control.down = true;
  await dom.act(async () => dom.root.render(dom.h(FriendsMilestonesTrialScreen, { onBack: () => {} })));
  await settle();
  assert.match(text(), new RegExp(FAILED));
  assert.equal(control.sets, 0, 'nothing written over the stored totals');
  control.down = false;
  await dom.click('Retry');
  await settle();
  assert.doesNotMatch(text(), new RegExp(FAILED));
});

test('Weekly reminder card: a failed read shows the failed card with Retry; Retry shows the stored reminder', async () => {
  phone.set(WEEKLY_REMINDER_KEY, JSON.stringify({ weekday: 0, time: '18:00' }));
  control.down = true;
  await dom.act(async () => dom.root.render(dom.h(WeeklyReminderCard, { timezone: 'UTC', gate: 'on' })));
  await settle();
  assert.match(text(), new RegExp(FAILED));
  assert.doesNotMatch(text(), /Set reminder|No reminder set/, 'the controls that would write are not shown');
  assert.equal(control.sets, 0);
  control.down = false;
  await dom.click('Retry');
  await settle();
  assert.match(text(), /Sunday 18:00: check the week/);
  assert.equal(control.sets, 0);
});

test('Weekly reminder card: saving a paused reminder ends the pause, once the save has worked', async () => {
  phone.set(WEEKLY_REMINDER_KEY, JSON.stringify({ weekday: 0, time: '18:00' }));
  let resumed = 0;
  await dom.act(async () => dom.root.render(dom.h(WeeklyReminderCard, { timezone: 'UTC', gate: 'on', quiet: true, onResume: () => void (resumed += 1) })));
  await settle();
  assert.match(text(), /Paused, because Weekly targets was off/);
  assert.equal(resumed, 0);
  await dom.click('Change reminder');
  await settle();
  assert.equal(resumed, 1);
});

test('received programs: the missing-program note offers the shared "Retry" wording, not "Check again"', async () => {
  const { readFileSync } = await import('node:fs');
  const received = readFileSync(new URL('../src/features/trials/components/TrainerReceived.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(received, /Check again/);
  assert.match(received, /<InlineRetry message="Not on this phone yet\. It may have been deleted\." onRetry=\{onRetry\} what="received programs" \/>/);
  // The shared component's default label is what is rendered.
  const inline = readFileSync(new URL('../src/features/trials/components/InlineRetry.tsx', import.meta.url), 'utf8');
  assert.match(inline, /label = 'Retry'/);
});
