import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { asked, gate, keyOf, rereads, reads } from './fixtures/trials-cards-stubs.ts';
import { initialNavigation, push } from '../src/app/navigation/stack.ts';
import { sleepSpec, trendsSpec } from '../src/features/health/data/models.ts';
import { behaviourDaysSpec } from '../src/features/trials/data/behaviour-trial.ts';
import { coverage } from '../src/features/trials/data/coverage.ts';
import { hubItems } from '../src/features/trials/data/hub-list.ts';
import { liftsWithin } from '../src/features/trials/data/shared-reads.ts';
import { trainingLiftsSpec } from '../src/features/trials/data/training-days.ts';
import { forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';
import { dayLabel, dayText, summaryLines, wearView } from '../src/features/trials/data/wear-gaps.ts';
import { WEEK_NIGHTS_QUERY, WINDOW_DAYS, weekCountedDaysSpec } from '../src/features/trials/data/weekday-weekend.ts';
import { kindText, whoActivitySpec, whoSleepSpec, whoView } from '../src/features/trials/data/who-recorded.ts';
import { yearRowsSpec } from '../src/features/trials/data/year-rows.ts';
import { joinedScreen, trialById } from '../src/features/trials/registry.ts';

// #4612 group 7: Data coverage, Wear and gaps and Who recorded what are one screen. Made-up days.
const stubs = here('./trials-cards-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const SHARED = ['../../../shared/ui', '../../../shared/theme/ThemeProvider'];
const dom = await loadDom([
  { from: src('screens/DataHealthTrialScreen.tsx'), to: stubs, specifiers: [...SHARED, '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource'] },
  { from: src('components/JoinedPage.tsx'), to: stubs, specifiers: ['./TrialOff'] },
  { from: src('components/SpokenRow.tsx'), to: stubs, specifiers: ['../../../shared/ui'] },
]);
const { DataHealthTrialScreen } = await import('../src/features/trials/screens/DataHealthTrialScreen.tsx');

const TODAY = '2026-12-17';
const SLEEP56 = { ...sleepSpec(TODAY), query: { to: TODAY, ...WEEK_NIGHTS_QUERY } };
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const stops = () => [...doc().querySelectorAll('[data-accessible]')].map((el) => el.getAttribute('aria-label') ?? '');
const day = (back: number) => shiftDateStr(TODAY, -back);
const counted = Array.from({ length: 30 }, (_, i) => ({ date: day(i), isToday: i === 0, calories: 2000, proteinG: 100, foodLoggingComplete: true }));
const rows = Array.from({ length: 30 }, (_, i) => ({ date: day(i), weightKg: 80 }));
const nights = Array.from({ length: 30 }, (_, i) => ({ date: day(i), durationHours: 7, sleepStart: null, sourceLabel: 'Health Connect' }));
const checkins = { days: [{ date: day(2), lateHeavyMeal: 1, hydration: null, barelyMoved: null }], coverage: null };
const lifts = [2, 5].map((back) => ({ date: day(back), startedAt: `${day(back)}T10:00:00Z`, avgSetHr: 120 }));
const logs = [{ date: day(3), source: 'manual' }];
const trends = [{ date: day(1), wornHours: 22, rhrBpm: 55, sleepScore: 80 }, { date: day(2), wornHours: 9, rhrBpm: null, sleepScore: 70 }];
const put = (spec: { path: string; query?: Record<string, unknown> }, data: unknown) => reads.set(keyOf(spec), { data });
const fill = () => {
  put(weekCountedDaysSpec(TODAY), counted);
  put(yearRowsSpec(TODAY), { measuredOverview: rows });
  put(SLEEP56, nights);
  put(behaviourDaysSpec, checkins);
  put(trainingLiftsSpec, { sessions: lifts });
  put(whoSleepSpec(TODAY), nights);
  put(whoActivitySpec, { activityLogs: logs });
  put(trendsSpec(TODAY), { trends });
};
const render = async () => {
  await dom.act(async () => dom.root.render(null));
  await dom.act(async () => dom.root.render(dom.h(DataHealthTrialScreen, { onBack: () => {} })));
  await dom.act(async () => dom.wait(10));
};
const oldCoverage = () => coverage(TODAY, { counted, body: rows, nights, checkins: checkins.days as never, lifts: liftsWithin(lifts, TODAY, WINDOW_DAYS), server: null });
beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 17, 12, 0, 0) });
  reads.clear();
  asked.clear();
  gate.current = 'on';
  rereads.paths = [];
});
afterEach(() => mock.timers.reset());
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('the three old Trials are one, their screen names open it, and search finds it by each old name', () => {
  for (const [id, screen, name] of [
    ['data-coverage', 'more-trial-data-coverage', 'Data coverage'],
    ['wear-gaps', 'more-trial-wear-gaps', 'Wear and gaps'],
    ['who-recorded', 'more-trial-who-recorded', 'Who recorded what'],
  ]) {
    assert.equal(trialById(id), null, id);
    assert.equal(joinedScreen(screen), 'more-trial-data-health');
    assert.equal(push(initialNavigation, { screen } as never).stack.at(-1)!.screen, 'more-trial-data-health');
    const found = hubItems({ state: defaultTrialState(), open: [], query: name, onOnly: false, isNew: () => false });
    assert.ok(found.some((item) => item.kind === 'trial' && item.trial.id === 'data-health'), name);
  }
});

test('every count, source and worn day reads as on its old screen', async () => {
  fill();
  await render();
  const all = stops();
  for (const row of oldCoverage()) assert.ok(all.includes(row.spoken), row.spoken);
  for (const row of whoView(nights, logs, TODAY).rows) assert.ok(all.includes(`${row.kind}: ${kindText(row)}`), row.kind);
  const wear = wearView(trends, TODAY);
  for (const d of wear.days) assert.ok(all.includes(`${dayLabel(d)}: ${dayText(d)}`), d.date);
  for (const line of summaryLines(wear)) assert.ok(text().includes(line));
  assert.match(text(), /Not counted here: the morning check-in/);
  assert.doesNotMatch(text(), /because|caused|should|try /i);
});

test('one failed read replaces only its own rows, never with a count of none', async () => {
  fill();
  reads.set(keyOf(behaviourDaysSpec), { error: 'down' });
  await render();
  const all = stops();
  assert.ok(all.includes('An evening check-in. Couldn’t read these days.'), all.join(' | '));
  assert.doesNotMatch(all.join(' '), /An evening check-in: 0 of/);
  assert.ok(all.includes(oldCoverage().find((r) => r.key === 'food')!.spoken));
  assert.match(text(), /Some of these days could not be read\./);
  assert.match(text(), /Where each kind came from/);
});

test('the server is blamed only when the check-in read arrived without those counts', async () => {
  const blamed = /Not counted here/;
  fill();
  reads.set(keyOf(behaviourDaysSpec), { error: 'down' });
  await render();
  assert.doesNotMatch(text(), blamed, 'failed');
  reads.set(keyOf(behaviourDaysSpec), { loading: true });
  await render();
  assert.doesNotMatch(text(), blamed, 'still reading');
  fill();
  await render();
  assert.match(text(), blamed, 'arrived without them');
});

test('Retry on the day counts asks again only for the read that failed', async () => {
  fill();
  reads.set(keyOf(behaviourDaysSpec), { error: 'down' });
  await render();
  await dom.click('Retry');
  assert.deepEqual(rereads.paths, [behaviourDaysSpec.path], 'once, though several rows come from it');
});

test('switched off it says so and reads nothing', async () => {
  fill();
  gate.current = 'off';
  await render();
  assert.equal(text(), 'off');
  assert.equal(asked.size, 0);
});

test('a failed source or wear read takes only its part', async () => {
  fill();
  reads.set(keyOf(whoActivitySpec), { error: 'down' });
  await render();
  assert.match(text(), /Couldn’t load your sleep and workouts/);
  assert.match(text(), /The days/);
  fill();
  reads.set(keyOf(trendsSpec(TODAY)), { error: 'down' });
  await render();
  assert.match(text(), /Couldn’t load your wear hours/);
  assert.match(text(), /Where each kind came from/);
  rereads.paths = [];
  await dom.click('Retry');
  assert.deepEqual(rereads.paths, [trendsSpec(TODAY).path]);
});

test('unfinished reads are neither failed nor none, and empty ones say so in one line each', async () => {
  await render();
  assert.doesNotMatch(text(), /Couldn’t|No sleep|No wear|0 of/);
  put(whoSleepSpec(TODAY), []);
  put(whoActivitySpec, { activityLogs: [] });
  put(trendsSpec(TODAY), { trends: [] });
  await render();
  assert.match(text(), /No sleep or workouts in the last 30 days/);
  assert.match(text(), /No wear hours in the last 13 days/);
});

test('an unread Trial switch is a failed card', async () => {
  gate.current = 'failed';
  await render();
  assert.match(text(), /Couldn’t load Data health/);
});

test('turning it off forgets only the views no other Trial still reads', async () => {
  const forgotten: { path: string }[] = [];
  const resources = { forgetViews: async (views: typeof forgotten) => void forgotten.push(...views) } as never;
  await forgetTrialViews(resources, 'data-health', []);
  assert.deepEqual(forgotten.map((v) => v.path).sort(), ['/api/behaviour-days', '/api/body-metadata', '/api/nutrition/counted-days', '/api/sleep-sessions']);
  forgotten.length = 0;
  await forgetTrialViews(resources, 'data-health', ['day-comparisons', 'mornings']);
  assert.deepEqual(forgotten, []);
});

test('nothing is sent, and no bar or line is coloured from a count', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../src/features/trials/screens/DataHealthTrialScreen.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /fetch\(|\.post\(|\.put\(|\.write\(/);
  assert.doesNotMatch(source, /colors\.(danger|warning|success)|tones\.|tone="(danger|warning|success)"/);
});
