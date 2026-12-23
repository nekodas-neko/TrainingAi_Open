import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { SIZER_NOTE } from '../src/features/trials/data/challenge-sizer.ts';
import { reads, refreshed } from './fixtures/trials-resource-stubs.ts';

// #4832 item 6: the Challenge sizer screen, rendered, instead of read as source text.
const stubs = here('./trials-resource-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const UI = '../../../shared/ui';
const dom = await loadDom([
  { from: src('components/TargetFigures.tsx'), to: stubs, specifiers: [UI, '../../../shared/theme/ThemeProvider', '../data/useTrialResource'] },
]);
const { TargetFigures } = await import('../src/features/trials/components/TargetFigures.tsx');
const { todayInTz } = await import('@trainingai/shared/date-utils');

const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const press = (label: string) => dom.click(label);
beforeEach(() => {
  reads.clear();
  refreshed.length = 0;
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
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
