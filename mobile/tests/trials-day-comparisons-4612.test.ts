import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { asked, gate, keyOf, rereads, reads } from './fixtures/trials-cards-stubs.ts';
import { initialNavigation, push } from '../src/app/navigation/stack.ts';
import { sleepSpec } from '../src/features/health/data/models.ts';
import { hubItems } from '../src/features/trials/data/hub-list.ts';
import { raceRunsSpec } from '../src/features/trials/data/race-trial.ts';
import { dayLines, trainingDays, trainingLiftsSpec } from '../src/features/trials/data/training-days.ts';
import { forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';
import { WEEK_NIGHTS_QUERY, metricLabel, summaryLine as weekendSummary, weekCountedDaysSpec, weekdayWeekend } from '../src/features/trials/data/weekday-weekend.ts';
import { yearRowsSpec } from '../src/features/trials/data/year-rows.ts';
import { joinedScreen, trialById } from '../src/features/trials/registry.ts';

// #4612 group 5: Weekday versus weekend and Training days versus rest days are one screen. Made-up days.
const stubs = here('./trials-cards-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const SHARED = ['../../../shared/ui', '../../../shared/theme/ThemeProvider'];
const dom = await loadDom([
  { from: src('screens/DayComparisonsTrialScreen.tsx'), to: stubs, specifiers: [...SHARED, '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource'] },
  { from: src('components/JoinedPage.tsx'), to: stubs, specifiers: ['./TrialOff'] },
]);
const { DayComparisonsTrialScreen } = await import('../src/features/trials/screens/DayComparisonsTrialScreen.tsx');

const TODAY = '2026-12-17';
const SLEEP = { ...sleepSpec(TODAY), query: { to: TODAY, ...WEEK_NIGHTS_QUERY } };
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const cardLabels = () => [...doc().querySelectorAll('[data-kind=card][data-accessible]')].map((el) => el.getAttribute('aria-label')!);
const day = (back: number) => shiftDateStr(TODAY, -back);
const counted = Array.from({ length: 30 }, (_, i) => ({ date: day(i), isToday: i === 0, calories: 2000 + i * 10, proteinG: 100 + i, foodLoggingComplete: true }));
const rows = Array.from({ length: 30 }, (_, i) => ({ date: day(i), steps: 5000 + i * 100, restingHeartRate: 55, hrvMs: 60 }));
const nights = Array.from({ length: 30 }, (_, i) => ({ date: day(i), durationHours: 7, sleepStart: `${day(i + 1)}T23:00:00.000Z` }));
const lifts = [2, 5, 9, 12, 16, 19].map((back) => ({ date: day(back), startedAt: `${day(back)}T10:00:00Z`, readiness: null, strengthPct: null, avgSetHr: null }));
const put = (spec: { path: string; query?: Record<string, unknown> }, data: unknown) => reads.set(keyOf(spec), { data });
const fill = () => {
  put(weekCountedDaysSpec(TODAY), counted);
  put(yearRowsSpec(TODAY), { measuredOverview: rows });
  put(SLEEP, nights);
  put(trainingLiftsSpec, { sessions: lifts });
  put(raceRunsSpec, { activityLogs: [] });
};
const render = async () => {
  await dom.act(async () => dom.root.render(null));
  await dom.act(async () => dom.root.render(dom.h(DayComparisonsTrialScreen, { onBack: () => {} })));
  await dom.act(async () => dom.wait(10));
};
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

const weekend = () => weekdayWeekend(TODAY, 'UTC', counted, rows, nights);
const training = () => trainingDays(TODAY, lifts, [], counted, rows, nights);

test('the two old Trials are one, their screen names open it, and search finds it by each old name', () => {
  for (const [id, screen, name] of [
    ['weekday-weekend', 'more-trial-weekday-weekend', 'Weekday versus weekend'],
    ['training-days', 'more-trial-training-days', 'Training days versus rest days'],
  ]) {
    assert.equal(trialById(id), null, id);
    assert.equal(joinedScreen(screen), 'more-trial-day-comparisons');
    assert.equal(push(initialNavigation, { screen } as never).stack.at(-1)!.screen, 'more-trial-day-comparisons');
    const found = hubItems({ state: defaultTrialState(), open: [], query: name, onOnly: false, isNew: () => false });
    assert.ok(found.some((item) => item.kind === 'trial' && item.trial.id === 'day-comparisons'), name);
  }
});

test('the weekend tab reads as the old screen did, two columns a figure, and asks for no lifts or runs', async () => {
  fill();
  await render();
  assert.deepEqual(cardLabels(), weekend().metrics.map(metricLabel));
  assert.ok(text().includes(weekend().sentence));
  assert.match(text(), /Mon to Fri/);
  assert.deepEqual([...asked].sort(), [weekCountedDaysSpec(TODAY).path, yearRowsSpec(TODAY).path, SLEEP.path].sort());
});

test('the training day tab has the old figures in each column and reads the lifts and runs', async () => {
  fill();
  await render();
  await dom.click('Training day');
  assert.ok(asked.has(trainingLiftsSpec.path) && asked.has(raceRunsSpec.path));
  const all = cardLabels().join(' ');
  for (const group of training().groups)
    for (const line of dayLines(group).lines) assert.ok(all.includes(line.split(': ')[1]), line);
  assert.ok(text().includes(training().sentence));
});

test('switching tabs back and forth keeps one card a figure', async () => {
  fill();
  await render();
  const first = cardLabels().length;
  for (let i = 0; i < 3; i += 1) {
    await dom.click('Training day');
    assert.equal(cardLabels().length, 7);
    await dom.click('Weekend');
    assert.equal(cardLabels().length, first);
  }
});

test('one failed read takes only its own figures, and never reads as too few days', async () => {
  fill();
  reads.set(keyOf(SLEEP), { error: 'down' });
  await render();
  const labels = cardLabels();
  assert.ok(labels.includes('Sleep: Couldn’t read your sleep.'), labels.join(' | '));
  assert.ok(labels.includes(metricLabel(weekend().metrics[0])));
  assert.doesNotMatch(labels.filter((l) => /Sleep|Bedtime/.test(l)).join(' '), /not enough/i);
  await dom.click('Training day');
  assert.ok(cardLabels().includes('Sleep that night: Couldn’t read your sleep.'));
  assert.doesNotMatch(text(), /sleep about the same/);
});

test('the weekend summary counts only what was read, and is left out when nothing was', async () => {
  fill();
  for (const spec of [weekCountedDaysSpec(TODAY), yearRowsSpec(TODAY), SLEEP]) reads.set(keyOf(spec), { error: 'down' });
  await render();
  assert.equal(cardLabels().filter((label) => label.includes('Couldn’t read')).length, weekend().metrics.length);
  assert.doesNotMatch(text(), /of at least|not enough/i);
  fill();
  reads.set(keyOf(SLEEP), { error: 'down' });
  await render();
  assert.ok(text().includes(weekendSummary(weekend().metrics.filter((metric) => !['sleep', 'bedtime'].includes(metric.key)))), 'one failed read still leaves a summary');
});

test('Retry on the figures asks again only for the read that failed, and reaches the lifts and runs too', async () => {
  fill();
  reads.set(keyOf(SLEEP), { error: 'down' });
  await render();
  await dom.click('Retry');
  assert.deepEqual(rereads.paths, [SLEEP.path]);
  fill();
  reads.set(keyOf(raceRunsSpec), { error: 'down' });
  await render();
  await dom.click('Training day');
  rereads.paths = [];
  await dom.click('Retry');
  assert.deepEqual(rereads.paths, [trainingLiftsSpec.path, raceRunsSpec.path]);
});

test('without the runs there is no split, and an unfinished read is neither failed nor empty', async () => {
  fill();
  reads.set(keyOf(raceRunsSpec), { error: 'down' });
  await render();
  await dom.click('Training day');
  assert.match(text(), /Couldn’t load your lifts and runs/);
  assert.doesNotMatch(text(), /Rest days/);
  reads.clear();
  await render();
  assert.doesNotMatch(text(), /Couldn’t|not enough/i);
});

test('an unread Trial switch is a failed card, not a skeleton for good', async () => {
  gate.current = 'failed';
  await render();
  assert.match(text(), /Couldn’t load Day comparisons/);
});

test('turning it off forgets the four saved reads, and keeps the ones a Trial still on reads', async () => {
  const forgotten: { path: string; queryMatches?: (q: Record<string, string>) => boolean }[] = [];
  const resources = { forgetViews: async (views: typeof forgotten) => void forgotten.push(...views) } as never;
  await forgetTrialViews(resources, 'day-comparisons', []);
  assert.deepEqual(forgotten.map((v) => v.path).sort(), ['/api/activity-logs', '/api/body-metadata', '/api/nutrition/counted-days', '/api/sleep-sessions']);
  const sleepView = forgotten.find((v) => v.path === '/api/sleep-sessions')!;
  assert.equal(sleepView.queryMatches!({ to: TODAY, days: '56' }), true);
  assert.equal(sleepView.queryMatches!({ to: TODAY }), false, 'the app’s own 30 nights stay');
  forgotten.length = 0;
  await forgetTrialViews(resources, 'day-comparisons', ['data-health', 'runs']);
  assert.deepEqual(forgotten.map((v) => v.path), []);
});

test('the screen gives no advice and writes nothing', () => {
  const source = readFileSync(new URL('../src/features/trials/screens/DayComparisonsTrialScreen.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /you should|try to|recommend|aim for|deprived/i);
  assert.doesNotMatch(source, /fetch\(|\.post\(|\.put\(/);
});
