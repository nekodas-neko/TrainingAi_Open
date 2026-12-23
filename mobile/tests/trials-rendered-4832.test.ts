import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { SIZER_NOTE } from '../src/features/trials/data/challenge-sizer.ts';
import { NO_TRAINEES_LINE, sentProgramsSpec, unreadableTraineesLine } from '../src/features/trials/data/programs-sent.ts';
import { pull, reads, refreshed, userId } from './fixtures/trials-resource-stubs.ts';

// #4832 item 6: the Programs I have sent and Challenge sizer screens, rendered, instead of read as source text.
const stubs = here('./trials-resource-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const UI = '../../../shared/ui';
const COMMON = [UI, '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../components/TrialOff'];
const dom = await loadDom([
  { from: src('screens/ProgramsSentTrialScreen.tsx'), to: stubs, specifiers: COMMON },
  { from: src('components/TargetFigures.tsx'), to: stubs, specifiers: [UI, '../../../shared/theme/ThemeProvider', '../data/useTrialResource'] },
]);
const { ProgramsSentTrialScreen } = await import('../src/features/trials/screens/ProgramsSentTrialScreen.tsx');
const { TargetFigures } = await import('../src/features/trials/components/TargetFigures.tsx');
const { todayInTz } = await import('@trainingai/shared/date-utils');

const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const mount = (screen: unknown) => dom.act(async () => dom.root.render(dom.h(screen, { onBack: () => {} })));
const press = (label: string) => dom.click(label);
const UUID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const person = (n: number, name: string, over: Record<string, unknown> = {}) => ({
  id: UUID(100 + n),
  trainerId: 'user-1',
  traineeId: UUID(n),
  status: 'accepted',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  otherUser: { id: UUID(n), displayName: name, name: null, avatar: null },
  ...over,
});
const RELATIONSHIPS = '/api/trainer/relationships';
const listOf = (...rows: unknown[]) => reads.set(RELATIONSHIPS, { data: { asTrainer: rows, asTrainee: [] } });

beforeEach(() => {
  reads.clear();
  refreshed.length = 0;
  pull.current = null;
  userId.current = 'user-1';
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('Programs I have sent: pull-to-refresh and the header Retry re-read every trainee’s programs, not just the list', async () => {
  listOf(person(2, 'Aroha Test'), person(3, 'Sam Test'));
  await mount(ProgramsSentTrialScreen);
  assert.equal(refreshed.length, 0, 'nothing is re-read just by showing the page');
  await dom.act(async () => pull.current?.());
  assert.deepEqual([...refreshed].sort(), [RELATIONSHIPS, sentProgramsSpec(UUID(2)).path, sentProgramsSpec(UUID(3)).path].sort());
  refreshed.length = 0;
  await press('Status retry');
  assert.deepEqual([...refreshed].sort(), [RELATIONSHIPS, sentProgramsSpec(UUID(2)).path, sentProgramsSpec(UUID(3)).path].sort());
});

test('Programs I have sent: trainees whose id cannot be used are a failed read, not "not training anyone"', async () => {
  listOf(person(2, 'Aroha Test', { traineeId: 'not-an-id' }), person(3, 'Sam Test', { traineeId: null }));
  await mount(ProgramsSentTrialScreen);
  assert.match(text(), /Couldn’t load your trainees/);
  assert.doesNotMatch(text(), new RegExp(NO_TRAINEES_LINE.slice(0, 20)));
  assert.doesNotMatch(text(), /No trainees/);
});

test('Programs I have sent: one unusable id among good ones says so, and the others are still listed', async () => {
  listOf(person(2, 'Aroha Test'), person(3, 'Sam Test', { traineeId: 'not-an-id' }));
  await mount(ProgramsSentTrialScreen);
  assert.match(text(), /Aroha Test/);
  assert.ok(text().includes(unreadableTraineesLine(1)));
});

test('Programs I have sent: a person who trains nobody still sees the plain "no trainees" page', async () => {
  listOf();
  await mount(ProgramsSentTrialScreen);
  assert.ok(text().includes(NO_TRAINEES_LINE));
  assert.doesNotMatch(text(), /Couldn’t load your trainees/);
});

const week = (n: number) => ({ sessionCount: n, totalVolumeKg: n * 1000 });
test('Challenge sizer: the note says a workout with no exercise logged counts here but not in a challenge', async () => {
  reads.set('/api/friends/leaderboard', { data: { entries: [{ userId: 'u', displayName: 'Me', isSelf: true, weeklySessions: 2, weeklyVolumeKg: 3000 }] } });
  const { sizerWindows } = await import('../src/features/trials/data/challenge-sizer.ts');
  for (const [index, window] of sizerWindows(todayInTz('UTC')).entries()) reads.set(`/api/year-review?${window.from}`, { data: { ...week(index + 1), window } });
  await dom.act(async () => dom.root.render(dom.h(TargetFigures, { today: todayInTz('UTC'), refreshToken: 0 })));
  assert.match(text(), /Workout sessions/);
  assert.ok(text().includes(SIZER_NOTE));
  assert.match(text(), /no exercise logged counts here but not in a challenge/);
});

test('Challenge sizer: a failed read shows the failed-read card with a Retry that re-reads the figures', async () => {
  reads.set('/api/friends/leaderboard', { error: 'down' });
  await dom.act(async () => dom.root.render(dom.h(TargetFigures, { today: todayInTz('UTC'), refreshToken: 0 })));
  assert.match(text(), /Couldn’t load the figures/);
  await press('Retry');
  assert.ok(refreshed.includes('/api/friends/leaderboard'));
});
