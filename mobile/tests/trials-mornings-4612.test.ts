import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { asked, experiment, gate, keyOf, phone, reads, rereads } from './fixtures/trials-cards-stubs.ts';
import { initialNavigation, push } from '../src/app/navigation/stack.ts';
import { sleepSpec } from '../src/features/health/data/models.ts';
import { SAYS, behaviourDaysSpec, behaviourRows, trialRows } from '../src/features/trials/data/behaviour-trial.ts';
import { experimentView } from '../src/features/trials/data/experiment.ts';
import { hubItems } from '../src/features/trials/data/hub-list.ts';
import { liftingReadSpec } from '../src/features/trials/data/shared-reads.ts';
import { forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { carriedRecord, defaultTrialState } from '../src/features/trials/data/trial-state.ts';
import { WEEK_NIGHTS_QUERY } from '../src/features/trials/data/weekday-weekend.ts';
import { yearRowsSpec } from '../src/features/trials/data/year-rows.ts';
import { TRIAL_JOINS, joinedScreen, trialById } from '../src/features/trials/registry.ts';

// #4612 group 6: Behaviour insights, Self-experiments and Notes and tags on days are one screen. Made-up days.
const stubs = here('./trials-cards-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const SHARED = ['../../../shared/ui', '../../../shared/theme/ThemeProvider'];
const PART_SPECIFIERS = [...SHARED, '../../workouts/WorkoutProvider', '../../workouts/logging/WorkoutJournalProvider', '../data/useExperiment', './ComparisonLines', './ExperimentConfirm', './SaveFailedNote', './StoredFailedCard'];
const dom = await loadDom([
  { from: src('screens/MorningsTrialScreen.tsx'), to: stubs, specifiers: [...SHARED, '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../data/useTrialStored', '../components/StoredFailedCard'] },
  { from: src('components/JoinedPage.tsx'), to: stubs, specifiers: ['./TrialOff'] },
  ...['MorningHabits', 'MorningTest', 'MorningTags', 'GroupCard'].map((name) => ({ from: src(`components/${name}.tsx`), to: stubs, specifiers: PART_SPECIFIERS })),
]);
const { MorningsTrialScreen } = await import('../src/features/trials/screens/MorningsTrialScreen.tsx');

const TODAY = '2026-12-17';
const SLEEP56 = { ...sleepSpec(TODAY), query: { to: TODAY, ...WEEK_NIGHTS_QUERY } };
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const cardLabels = () => [...doc().querySelectorAll('[data-kind=card][data-accessible]')].map((el) => el.getAttribute('aria-label')!);
const day = (back: number) => shiftDateStr(TODAY, -back);
const rows = Array.from({ length: 60 }, (_, i) => ({ date: day(i), steps: 6000 + (i % 7) * 1500, waterMl: 2000, protein: 100, restingHr: 55 + (i % 4) }));
const put = (spec: { path: string; query?: Record<string, unknown> }, data: unknown) => reads.set(keyOf(spec), { data });
const fill = () => {
  put(yearRowsSpec(TODAY), { measuredOverview: rows });
  put(behaviourDaysSpec, { days: [] });
  put(liftingReadSpec, { sessions: [] });
  put(SLEEP56, []);
};
const render = async () => {
  await dom.act(async () => dom.root.render(null));
  await dom.act(async () => dom.root.render(dom.h(MorningsTrialScreen, { onBack: () => {} })));
  await dom.act(async () => dom.wait(10));
};
beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 17, 12, 0, 0) });
  reads.clear();
  asked.clear();
  experiment.current = null;
  gate.current = 'on';
  phone.stored = null;
  phone.unread = false;
});
afterEach(() => mock.timers.reset());
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('the three old Trials are one, their screen names open it, and search finds it by each old name', () => {
  for (const [id, screen, name] of [
    ['behaviour-insights', 'more-trial-behaviour', 'Behaviour insights'],
    ['self-experiments', 'more-trial-experiment', 'Self-experiments'],
    ['day-notes', 'more-trial-day-notes', 'Notes and tags on days'],
  ]) {
    assert.equal(trialById(id), null, id);
    assert.equal(joinedScreen(screen), 'more-trial-mornings');
    assert.equal(push(initialNavigation, { screen } as never).stack.at(-1)!.screen, 'more-trial-mornings');
    const found = hubItems({ state: defaultTrialState(), open: [], query: name, onOnly: false, isNew: () => false });
    assert.ok(found.some((item) => item.kind === 'trial' && item.trial.id === 'mornings'), name);
  }
});

test('a Trial that was on stays on after the join, with every note carried', () => {
  const join = TRIAL_JOINS.find((entry) => entry.into === 'mornings')!;
  const record = (on: boolean, note: string) => ({ on, note, verdict: null, lastOpened: null });
  const carried = carriedRecord({ 'behaviour-insights': record(false, 'kept a'), 'self-experiments': record(true, 'kept b'), 'day-notes': record(false, '') }, join)!;
  assert.equal(carried.on, true);
  assert.match(carried.note, /kept a[\s\S]*kept b/);
});

test('each tab reads only its own data', async () => {
  fill();
  await render();
  assert.deepEqual([...asked].sort(), [behaviourDaysSpec.path, yearRowsSpec(TODAY).path].sort());
  asked.clear();
  await dom.click('Tags');
  assert.deepEqual([...asked].sort(), [liftingReadSpec.path, SLEEP56.path].sort());
});

test('the habits and a finished test read as their old screens did', async () => {
  fill();
  await render();
  const history = trialRows(rows as never, [])!;
  for (const row of behaviourRows(history, 'rhr', TODAY, true)) assert.ok(cardLabels().some((label) => label.includes(row.title) && label.includes(row.headline.replace(/\.$/, ''))), row.title);
  assert.ok(text().includes(SAYS));
  experiment.current = { behaviour: 'steps', metric: 'rhr', start: day(20) };
  await dom.click('A test');
  const view = experimentView(experiment.current as never, history, TODAY, true)!;
  assert.ok(text().includes(view.title) && text().includes(`Started ${view.started}`));
  assert.ok(view.state === 'finished' && text().includes(view.headline) && text().includes(view.periods));
});

test('a running test keeps its start day and choice', async () => {
  fill();
  experiment.current = { behaviour: 'water', metric: 'rhr', start: day(3) };
  await render();
  await dom.click('A test');
  const view = experimentView(experiment.current as never, trialRows(rows as never, [])!, TODAY, true)!;
  assert.equal(view.state, 'running');
  assert.ok(text().includes(view.title) && view.state === 'running' && text().includes(view.progress));
});

test('switching tabs back and forth keeps one card a thing', async () => {
  fill();
  phone.stored = { tags: ['travelling'], days: {}, sessions: {} };
  await render();
  const habits = cardLabels().length;
  await dom.click('Tags');
  const tags = doc().querySelectorAll('[data-kind=card]').length;
  for (let i = 0; i < 3; i += 1) {
    await dom.click('Habits');
    assert.equal(cardLabels().length, habits);
    await dom.click('Tags');
    assert.equal(doc().querySelectorAll('[data-kind=card]').length, tags);
  }
});

test('a failed read on one tab is told there and does not blank the others', async () => {
  fill();
  reads.set(keyOf(yearRowsSpec(TODAY)), { error: 'down' });
  phone.stored = { tags: ['travelling'], days: {}, sessions: {} };
  await render();
  assert.match(text(), /Couldn’t load your readings/);
  await dom.click('Tags');
  assert.match(text(), /Your tags/);
  assert.doesNotMatch(text(), /Couldn’t/);
  reads.set(keyOf(SLEEP56), { error: 'down' });
  await render();
  await dom.click('Tags');
  assert.match(text(), /Couldn’t load your sleep and lifts/);
  assert.match(text(), /Your tags/);
});

test('Retry on the failed readings card asks again for the body rows and the days (#4713)', async () => {
  fill();
  reads.set(keyOf(yearRowsSpec(TODAY)), { error: 'down' });
  await render();
  rereads.paths = [];
  await dom.click('Retry');
  assert.deepEqual(rereads.paths, [yearRowsSpec(TODAY).path, behaviourDaysSpec.path]);
});

test('with the Trial off, deleting the notes is still reachable', async () => {
  gate.current = 'off' as never;
  phone.stored = { tags: ['travelling'], days: {}, sessions: {} };
  await render();
  assert.match(text(), /offDelete my notes/);
  assert.equal(asked.size, 0);
});

test('turning it off forgets only the views no other Trial still reads', async () => {
  const forgotten: { path: string }[] = [];
  const resources = { forgetViews: async (views: typeof forgotten) => void forgotten.push(...views) } as never;
  await forgetTrialViews(resources, 'mornings', []);
  assert.deepEqual(forgotten.map((v) => v.path).sort(), ['/api/behaviour-days', '/api/body-metadata', '/api/sleep-sessions']);
  forgotten.length = 0;
  await forgetTrialViews(resources, 'mornings', ['data-health']);
  assert.deepEqual(forgotten, []);
});
