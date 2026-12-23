import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { formatDistanceKm, formatHoursMinutes } from '@trainingai/shared/format/units';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { asked, gate, keyOf, reads, rereads } from './fixtures/trials-cards-stubs.ts';
import { initialNavigation, push } from '../src/app/navigation/stack.ts';
import { ladder } from '../src/features/trials/data/best-efforts.ts';
import { hubItems } from '../src/features/trials/data/hub-list.ts';
import { raceRunsSpec, raceTimes } from '../src/features/trials/data/race-trial.ts';
import { routeRepeats } from '../src/features/trials/data/route-repeats.ts';
import { weekRow, weeklyMileage } from '../src/features/trials/data/run-mileage.ts';
import { runLine, runPacing, summary } from '../src/features/trials/data/run-pacing.ts';
import { climbText, timeText, weeklyTimeClimb } from '../src/features/trials/data/run-time-climb.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { defaultTrialState, parseTrialState } from '../src/features/trials/data/trial-state.ts';
import { joinedScreen, trialById } from '../src/features/trials/registry.ts';

// #4612 group 4: Race times, Best efforts, Run pacing, Same-route repeats, Weekly run mileage and Weekly time and
// climb are one screen. Made-up runs; the clock is held at local midday of the fixture day.
const stubs = here('./trials-cards-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const SHARED = ['../../../shared/ui', '../../../shared/theme/ThemeProvider'];
const dom = await loadDom([
  {
    from: src('screens/RunsTrialScreen.tsx'),
    to: stubs,
    specifiers: [...SHARED, '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../components/TrialOff', '../components/ComparisonLines'],
  },
  { from: src('components/GroupCard.tsx'), to: stubs, specifiers: SHARED },
  { from: src('components/FigureRow.tsx'), to: stubs, specifiers: SHARED },
]);
const { RunsTrialScreen } = await import('../src/features/trials/screens/RunsTrialScreen.tsx');

const TODAY = '2026-12-17';
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const labels = () => [...doc().querySelectorAll('[aria-label]')].map((el) => el.getAttribute('aria-label')!);
const cards = () => doc().querySelectorAll('[data-kind=card]').length;
const tiles = () => [...doc().querySelectorAll('[data-kind=tile]')].map((tile) => [...tile.querySelectorAll('p')].map((p) => p.textContent));
const render = async () => {
  await dom.act(async () => dom.root.render(null));
  await dom.act(async () => dom.root.render(dom.h(RunsTrialScreen, { onBack: () => {} })));
  await dom.act(async () => dom.wait(10));
};
const run = (date: string, distanceKm: number, durationMin: number, extra: object = {}) => ({
  id: `${date}-${distanceKm}`,
  date,
  activityType: 'run',
  distanceKm,
  durationMin,
  elevationGainM: 40,
  splits: Array.from({ length: Math.floor(distanceKm) }, (_, i) => ({ km: i + 1, paceSec: 330 + i })),
  bestEfforts: { '1km': 290 + distanceKm },
  ...extra,
});
const LOGS = [run('2026-12-16', 8, 45), run('2026-12-08', 5, 28), run('2026-11-10', 10, 60), run('2026-10-05', 6, 36)];
const put = (activityLogs: unknown[]) => reads.set(keyOf(raceRunsSpec), { data: { activityLogs } });
beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 17, 12, 0, 0) });
  reads.clear();
  asked.clear();
  gate.current = 'on';
  rereads.count = 0;
  gate.retries = 0;
});
afterEach(() => mock.timers.reset());
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('the six old Trials are one, their screen names open it, and search finds it by each old name', () => {
  for (const [id, screen, name] of [
    ['race-times', 'more-trial-race-times', 'Race times and paces'],
    ['best-efforts', 'more-trial-best-efforts', 'Best efforts'],
    ['run-pacing', 'more-trial-run-pacing', 'Run pacing'],
    ['route-repeats', 'more-trial-route-repeats', 'Same-route repeats'],
    ['run-mileage', 'more-trial-run-mileage', 'Weekly run mileage'],
    ['run-time-climb', 'more-trial-run-time-climb', 'Weekly time and climb'],
  ]) {
    assert.equal(trialById(id), null, id);
    assert.equal(joinedScreen(screen), 'more-trial-runs');
    assert.equal(push(initialNavigation, { screen } as never).stack.at(-1)!.screen, 'more-trial-runs');
    const found = hubItems({ state: defaultTrialState(), open: [], query: name, onOnly: false, isNew: () => false });
    assert.ok(found.some((item) => item.kind === 'trial' && item.trial.id === 'runs'), name);
  }
  assert.deepEqual(TRIAL_VIEWS.runs(), [{ path: raceRunsSpec.path, query: raceRunsSpec.query }]);
});

test('what the hub kept about the six carries over, from a record as an old install stored it', () => {
  const record = (on: boolean, note: string, lastOpened: string | null) => ({ on, lastOpened, verdict: null, note });
  const state = parseTrialState(
    JSON.stringify({ 'race-times': record(false, 'handy', '2026-12-10'), 'run-mileage': record(true, '', '2026-12-14') }),
  );
  assert.equal(state.runs.on, true);
  assert.equal(state.runs.lastOpened, '2026-12-14');
  assert.equal(state.runs.note, 'Race times and paces: handy');
});

test('weeks: this week’s figures and each week read as the two old screens worded them', async () => {
  put(LOGS);
  await render();
  const mileage = weeklyMileage(LOGS, TODAY);
  const climb = weeklyTimeClimb(LOGS, TODAY);
  assert.deepEqual(tiles(), [
    ['Distance', formatDistanceKm(mileage[0].km)],
    ['Time', formatHoursMinutes(climb[0].minutes!)],
    ['Climb', '40 m'],
  ]);
  assert.equal(doc().querySelectorAll('[data-bar]').length, 8);
  await dom.click('Show all 12 weeks');
  for (const [i, week] of mileage.entries()) {
    const extra = week.runs === 0 ? [] : [timeText(climb[i]), climbText(climb[i])];
    assert.ok(labels().some((label) => label.startsWith(weekRow(week, i === 0).label) && extra.every((part) => label.includes(part))), week.weekStart);
  }
  assert.deepEqual([...asked], [raceRunsSpec.path]);
});

const noDistance = (date: string) => run(date, 0, 30, { distanceKm: null, splits: null, bestEfforts: null });

test('runs saved without a distance are still runs: time and climb show, and the distance says it was not recorded', async () => {
  put([noDistance('2026-12-16')]);
  await render();
  assert.doesNotMatch(text(), /No run in|no runs yet/);
  assert.deepEqual(tiles(), [['Distance', ''], ['Time', '30m'], ['Climb', '40 m']]);
  assert.equal(doc().querySelector('[data-kind=tile]')!.getAttribute('data-caption'), 'not recorded');
  assert.match(text(), /This week 1 run: 30m, 40 m climbed\. Distance not recorded; last week no runs\./);
  assert.ok(text().includes('Week of 14 Dec: distance not recorded'));
  await dom.click('Show all 12 weeks');
  assert.ok(labels().includes('This week, from 14 Dec: 1 run, distance not recorded. 30m. 40 m climbed.'), labels().join(' | '));
});

test('a week with only such runs beside an older normal one claims no change in distance', async () => {
  put([noDistance('2026-12-16'), run('2026-12-08', 5, 28)]);
  await render();
  assert.match(text(), /Distance not recorded; last week 5\.00 km\./);
  await dom.click('Show all 12 weeks');
  assert.ok(labels().includes('This week, from 14 Dec: 1 run, distance not recorded. 30m. 40 m climbed.'), 'no "5.00 km less" for a week that ran');
});

test('a mixed week says how many runs the distance covers, in the tile, the summary and the row', async () => {
  put([run('2026-12-16', 8, 45), noDistance('2026-12-15'), run('2026-12-08', 5, 28)]);
  await render();
  assert.equal(doc().querySelector('[data-kind=tile]')!.getAttribute('data-caption'), '1 of 2 runs');
  assert.match(text(), /This week 2 runs: 1h 15m, 80 m climbed\. Distance 8\.00 km from 1 of 2 runs, longest 8\.00 km; last week 5\.00 km\./);
  await dom.click('Show all 12 weeks');
  assert.ok(labels().some((l) => l.startsWith('This week, from 14 Dec: 8.00 km from 1 of 2 runs')), labels().join(' | '));
});

test('the summary counts every run of this week with its time and climb', async () => {
  put([run('2026-12-16', 8, 45), run('2026-12-15', 4, 20), run('2026-12-08', 5, 28)]);
  await render();
  assert.match(text(), /This week 2 runs: 1h 05m, 80 m climbed\. Distance 12\.0 km, longest 8\.00 km; last week 5\.00 km\./);
  put([run('2026-12-08', 5, 28)]);
  await render();
  assert.match(text(), /This week no runs yet\. Last week 5\.00 km\./);
});

test('bests: run times are marked done and race times predicted', async () => {
  put(LOGS);
  await render();
  await dom.click('Bests');
  const [km] = ladder(LOGS, TODAY);
  assert.ok(labels().includes(`Done. ${km.spoken}`));
  const predicted = raceTimes(LOGS, TODAY);
  assert.equal(predicted.kind, 'ready');
  if (predicted.kind !== 'ready') return;
  for (const race of predicted.races) assert.ok(labels().includes(`Predicted. ${race.label}: ${race.time}, ${race.pace}`), race.label);
  assert.ok(text().includes(predicted.runText));
});

test('each run: the pacing and the same-route figures the two old screens gave', async () => {
  put(LOGS);
  await render();
  await dom.click('Each run');
  const pacing = runPacing(LOGS, TODAY);
  assert.ok(labels().includes(summary(pacing).label));
  for (const one of pacing.runs) assert.ok(labels().includes(runLine(one).label));
  assert.equal(routeRepeats(LOGS, TODAY).groups.length, 0);
  assert.match(text(), /No repeated route yet/);
});

test('switching tabs back and forth never doubles a card', async () => {
  put(LOGS);
  await render();
  const counts = new Map<string, number>();
  for (const tab of ['Weeks', 'Bests', 'Each run', 'Bests', 'Weeks', 'Each run', 'Weeks']) {
    await dom.click(tab);
    if (counts.has(tab)) assert.equal(cards(), counts.get(tab), tab);
    counts.set(tab, cards());
  }
});

test('no runs says so in each tab; a failed or unfinished read never does', async () => {
  put([]);
  await render();
  assert.match(text(), /No run in the last 12 weeks/);
  await dom.click('Bests');
  assert.match(text(), /has a recorded 1 km or 5 km effort/);
  await dom.click('Each run');
  assert.match(text(), /no pacing to show/);
  reads.set(keyOf(raceRunsSpec), { error: 'down' });
  await render();
  assert.match(text(), /Couldn’t load your runs/);
  assert.doesNotMatch(text(), /No run/);
  reads.set(keyOf(raceRunsSpec), { loading: true });
  await render();
  assert.ok(doc().querySelector('[data-ui=Skeleton]'));
  assert.doesNotMatch(text(), /No run/);
});

test('switched off: nothing of the runs is drawn or read', async () => {
  put(LOGS);
  gate.current = 'off';
  await render();
  assert.equal(text(), 'off');
  assert.equal(asked.size, 0);
});

test('Retry on a failed read reads the runs again', async () => {
  reads.set(keyOf(raceRunsSpec), { error: 'down' });
  await render();
  await dom.click('Retry');
  assert.equal(rereads.count, 1);
});

test('the screen adds no formula, sends nothing, draws no map and gives no advice or verdict', () => {
  const read = (file: string) => readFileSync(new URL(`../src/features/trials/${file}`, import.meta.url), 'utf8');
  const sources = ['screens/RunsTrialScreen.tsx', 'data/best-efforts.ts', 'data/route-repeats.ts', 'data/run-pacing.ts'].map(read);
  for (const source of sources) {
    assert.doesNotMatch(source, /fetch\(|\.post\(|\.put\(|setItem|MapView|<Polyline|<Svg|Math\.pow|Math\.exp/);
    assert.doesNotMatch(source, /you should|try to|recommend|aim for|best for you|worse|good run|bad run|negative split|positive split|fatigue/i);
    assert.doesNotMatch(source, /colors\.(danger|warning|success)|tone="(error|success|warning)"/);
  }
});

test('Retry when the Trial switches could not be read asks for the switches, not the data', async () => {
  gate.current = 'failed';
  await render();
  await dom.click('Retry');
  assert.equal(gate.retries, 1);
  assert.equal(rereads.count, 0);
});
