import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { formatDateDisplay, shiftDateStr } from '@trainingai/shared/date-utils';
import { formatKg } from '@trainingai/shared/format/units';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { asked, gate, keyOf, rereads, phone, reads, sent } from './fixtures/trials-cards-stubs.ts';
import { initialNavigation, push } from '../src/app/navigation/stack.ts';
import { hubItems } from '../src/features/trials/data/hub-list.ts';
import { countedDaysSpec, realityCheck } from '../src/features/trials/data/reality-check.ts';
import { changeText, recomp } from '../src/features/trials/data/recomp-lens.ts';
import { countedWithin, liftsWithin } from '../src/features/trials/data/shared-reads.ts';
import { tapeView } from '../src/features/trials/data/tape-trial.ts';
import { forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { carriedRecord, defaultTrialState } from '../src/features/trials/data/trial-state.ts';
import { groupText, waterView } from '../src/features/trials/data/water-scale.ts';
import { RHYTHM_LIFT_DAYS, rhythmLiftsSpec, weekdayLines, weighInRhythm } from '../src/features/trials/data/weigh-in-rhythm.ts';
import { yearRowsSpec } from '../src/features/trials/data/year-rows.ts';
import { TRIAL_JOINS, joinedScreen, trialById } from '../src/features/trials/registry.ts';

// #4612 group 8: the body and scale Trials are one screen, "Weight and shape". Made-up figures.
const stubs = here('./trials-cards-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const SHARED = ['../../../shared/ui', '../../../shared/theme/ThemeProvider'];
const dom = await loadDom([
  { from: src('screens/WeightAndShapeTrialScreen.tsx'), to: stubs, specifiers: [...SHARED, '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../data/useTrialStored'] },
  { from: src('components/JoinedPage.tsx'), to: stubs, specifiers: ['./TrialOff'] },
  { from: src('components/SpokenRow.tsx'), to: stubs, specifiers: ['../../../shared/ui'] },
  ...['WeightTrend', 'WeightTape', 'WeightScale', 'GroupCard'].map((name) => ({
    from: src(`components/${name}.tsx`),
    to: stubs,
    specifiers: [...SHARED, '../../workouts/data/WorkoutDataProvider', './ComparisonLines', './SaveFailedNote', './StoredFailedCard'],
  })),
]);
const { WeightAndShapeTrialScreen } = await import('../src/features/trials/screens/WeightAndShapeTrialScreen.tsx');
const { measurementFromInput } = await import('../src/features/trials/components/WeightTape.tsx');
const { weeklyWeights } = await import('../src/features/trials/components/WeightTrend.tsx');

const TODAY = '2026-12-17';
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const stops = () => [...doc().querySelectorAll('[data-accessible]')].map((el) => el.getAttribute('aria-label') ?? '');
const day = (back: number) => shiftDateStr(TODAY, -back);
const rows = Array.from({ length: 80 }, (_, i) => ({ date: day(i), weightKg: 80 + (i % 5) * 0.2, waistCm: 85 + i * 0.05, fatFreeMassKg: 62 - i * 0.01, waterMl: i % 2 ? 3000 : 1000 }));
const counted = Array.from({ length: 56 }, (_, i) => ({ date: day(i), isToday: i === 0, calories: 2000, proteinG: 100, foodLoggingComplete: true }));
const lifts = Array.from({ length: 30 }, (_, i) => ({ date: day(i * 2 + 1), startedAt: `${day(i * 2 + 1)}T10:00:00Z` }));
const chapters = [{ date: day(40), name: 'New block' }];
const put = (spec: { path: string; query?: Record<string, unknown> }, data: unknown) => reads.set(keyOf(spec), { data });
const fill = () => {
  put(yearRowsSpec(TODAY), { measuredOverview: rows });
  put(countedDaysSpec(TODAY), counted);
  put(rhythmLiftsSpec, { sessions: lifts });
};
const render = async () => {
  await dom.act(async () => dom.root.render(null));
  await dom.act(async () => dom.root.render(dom.h(WeightAndShapeTrialScreen, { onBack: () => {} })));
  await dom.act(async () => dom.wait(10));
};
beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 17, 12, 0, 0) });
  reads.clear();
  asked.clear();
  gate.current = 'on';
  rereads.paths = [];
  phone.stored = chapters;
  phone.unread = false;
  sent.writes = [];
  sent.fail = false;
  sent.hold = null;
});
afterEach(() => mock.timers.reset());
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('the six old Trials are one, their screen names open it, and search finds it by each old name', () => {
  for (const [id, screen, name] of [
    ['tape-measurements', 'more-trial-tape', 'Tape measurements'],
    ['recomp-lens', 'more-trial-recomp-lens', 'Body change lens'],
    ['weigh-in-rhythm', 'more-trial-weigh-in-rhythm', 'Weigh-in rhythm'],
    ['body-chapters', 'more-trial-body-chapters', 'Body chapters'],
    ['weekly-reality-check', 'more-trial-weekly-reality-check', 'Weekly reality check'],
    ['water-scale', 'more-trial-water-scale', 'Water and the scale'],
  ]) {
    assert.equal(trialById(id), null, id);
    assert.equal(joinedScreen(screen), 'more-trial-weight-shape');
    assert.equal(push(initialNavigation, { screen } as never).stack.at(-1)!.screen, 'more-trial-weight-shape');
    const found = hubItems({ state: defaultTrialState(), open: [], query: name, onOnly: false, isNew: () => false });
    assert.ok(found.some((item) => item.kind === 'trial' && item.trial.id === 'weight-and-shape'), name);
  }
});

test('one of them on keeps the joined Trial on', () => {
  const join = TRIAL_JOINS.find((entry) => entry.into === 'weight-and-shape')!;
  const record = (on: boolean) => ({ on, note: '', verdict: null, lastOpened: null });
  assert.equal(carriedRecord({ 'tape-measurements': record(false), 'water-scale': record(true) }, join)!.on, true);
});

test('Trend: this week, waist and lean over 8 weeks, the weeks, then the named stretches', async () => {
  fill();
  await render();
  const weeks = weeklyWeights(rows, TODAY);
  assert.equal(weeks.length, 8);
  const [eight, twelve] = recomp(rows, TODAY);
  const all = stops();
  const change = (key: 'waistCm' | 'fatFreeMassKg') => changeText(key, eight.lines.find((l) => l.key === key)!.change!);
  const tiles = [...doc().querySelectorAll('[data-kind=tile]')].map((el) => `${el.textContent} ${el.getAttribute('data-caption')}`);
  assert.deepEqual(tiles, [
    `This week${formatKg(weeks[7].kg!)} average of ${weeks[7].days} days`,
    `Waist${change('waistCm')} over 8 weeks`,
    `Lean${change('fatFreeMassKg')} over 8 weeks`,
  ]);
  assert.ok(all.some((l) => l.startsWith('Weekly average weight') && l.includes(`Week of ${formatDateDisplay(weeks[0].from, 'short')}`)));
  for (const window of [eight, twelve]) for (const line of window.lines) assert.ok(text().includes(line.text), line.text);
  assert.ok(text().indexOf('Last 8 weeks') < text().indexOf('Add a chapter') && text().includes('New block'));
  assert.deepEqual([...asked], [yearRowsSpec(TODAY).path], 'the other tabs have not read');
});

test('Trend: each bar speaks its week’s real weight, not its height above the floor', async () => {
  fill();
  await render();
  const spoken = [...doc().querySelectorAll('[data-bar]')].map((el) => el.textContent);
  assert.deepEqual(spoken, weeklyWeights(rows, TODAY).map((week) => `Week of ${formatDateDisplay(week.from, 'short')}: ${week.kg === null ? 'no weigh-in' : formatKg(week.kg)}`));
});

test('a chapter added while the readings have failed says it was saved', async () => {
  reads.set(keyOf(yearRowsSpec(TODAY)), { error: 'down' });
  await render();
  assert.doesNotMatch(text(), /Saved on this phone/);
  await type('Chapter name', 'Another block');
  await dom.click('Add chapter');
  assert.match(text(), /Saved on this phone\. It shows here once your readings load\./);
});

test('Tape: the measurements read as before', async () => {
  fill();
  await render();
  await dom.click('Tape');
  for (const chart of tapeView(rows)) assert.ok(stops().some((l) => l.startsWith(`${chart.label}: ${chart.latest}`)), chart.label);
  assert.match(text(), /Add a measurement/);
});

test('a typed measurement is checked as the web app checks it', () => {
  assert.equal(measurementFromInput(' 84,5 '), 84.5);
  for (const bad of ['', 'abc', '5', '400', '-80', '8e1']) assert.equal(measurementFromInput(bad), null, bad);
});

const type = async (label: string, value: string) => {
  const input = doc().querySelector(`input[aria-label="${label}"]`) as HTMLInputElement;
  const win = doc().defaultView as unknown as { HTMLInputElement: typeof HTMLInputElement; Event: typeof Event };
  await dom.act(async () => {
    Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
  });
};

test('Tape: adding a measurement writes it for today, and a refused send keeps what was typed', async () => {
  fill();
  await render();
  await dom.click('Tape');
  const value = () => (doc().querySelector('input[aria-label="Centimetres, for today"]') as HTMLInputElement).value;
  sent.fail = true;
  await type('Centimetres, for today', '84.5');
  await dom.click('Add measurement');
  assert.match(text(), /didn’t send/);
  assert.equal(value(), '84.5');
  await dom.click('Trend');
  await dom.click('Tape');
  assert.equal(value(), '84.5', 'another tab does not drop it');
  sent.fail = false;
  await dom.click('Add measurement');
  assert.deepEqual(sent.writes, [['POST', '/api/body-metadata', { localDate: TODAY, waistCm: 84.5 }, ['/api/body-metadata']]]);
  assert.equal(value(), '');
  assert.match(text(), /Waist saved for today\./);
});

test('Tape: what is typed or picked while a send is under way survives the answer', async () => {
  fill();
  await render();
  await dom.click('Tape');
  const value = () => (doc().querySelector('input[aria-label="Centimetres, for today"]') as HTMLInputElement).value;
  let answer = () => {};
  sent.hold = new Promise<void>((resolve) => (answer = resolve));
  await type('Centimetres, for today', '84.5');
  await dom.click('Add measurement');
  await dom.click('Chest');
  await type('Centimetres, for today', '99');
  await dom.act(async () => {
    answer();
    await dom.wait(5);
  });
  assert.equal(value(), '99');
  assert.match(text(), /Waist saved for today\./, 'names what was sent, not the chest figure under it');
  await type('Centimetres, for today', '100');
  assert.doesNotMatch(text(), /saved for today/);
  await type('Centimetres, for today', '99');
  sent.hold = null;
  await dom.click('Add measurement');
  assert.deepEqual(sent.writes.map((write) => write[2]), [{ localDate: TODAY, waistCm: 84.5 }, { localDate: TODAY, chestCm: 99 }], 'still on Chest');
});

test('The scale: rhythm, water and the two weeks read as on their old screens', async () => {
  fill();
  await render();
  await dom.click('The scale');
  assert.deepEqual([...asked].sort(), [countedDaysSpec(TODAY).path, rhythmLiftsSpec.path, yearRowsSpec(TODAY).path].sort());
  const rhythm = weighInRhythm(TODAY, rows, liftsWithin(lifts.map((l) => ({ ...l, readiness: null, strengthPct: null, avgSetHr: null })), TODAY, RHYTHM_LIFT_DAYS));
  for (const line of weekdayLines(rhythm).lines) assert.ok(text().includes(line), line);
  for (const group of waterView(rows, TODAY).groups) assert.ok(stops().includes(`${group.label}: ${groupText(group)}`), group.label);
  assert.ok(text().includes(realityCheck(TODAY, countedWithin(counted, TODAY, 14), rows).sentence));
});

test('switching tabs back and forth keeps one card a thing', async () => {
  fill();
  await render();
  const count = () => doc().querySelectorAll('[data-kind=card],[data-ui=StateCard]').length;
  const trend = count();
  await dom.click('The scale');
  const scale = count();
  for (let i = 0; i < 3; i += 1) {
    await dom.click('Trend');
    assert.equal(count(), trend);
    await dom.click('The scale');
    assert.equal(count(), scale);
  }
});

test('a failed read says so in its own part; unread chapters and unfinished reads are not "none"', async () => {
  fill();
  reads.set(keyOf(countedDaysSpec(TODAY)), { error: 'down' });
  await render();
  await dom.click('The scale');
  assert.match(text(), /Couldn’t load your weeks/);
  assert.match(text(), /By weekday/);
  reads.clear();
  phone.unread = true;
  await render();
  assert.doesNotMatch(text(), /Couldn’t|No readings|No days|Add a start date/);
  reads.set(keyOf(yearRowsSpec(TODAY)), { data: { measuredOverview: null } });
  await render();
  assert.match(text(), /Couldn’t load your readings/);
});

test('Retry on a failed part asks again for what that part reads', async () => {
  fill();
  reads.set(keyOf(yearRowsSpec(TODAY)), { error: 'down' });
  await render();
  await dom.click('Retry');
  assert.deepEqual(rereads.paths, [yearRowsSpec(TODAY).path]);
  fill();
  reads.set(keyOf(countedDaysSpec(TODAY)), { error: 'down' });
  await render();
  await dom.click('The scale');
  rereads.paths = [];
  await dom.click('Retry');
  assert.ok(rereads.paths.includes(countedDaysSpec(TODAY).path), rereads.paths.join());
});

test('switched off it says so and reads nothing', async () => {
  fill();
  gate.current = 'off';
  await render();
  assert.equal(text(), 'off');
  assert.equal(asked.size, 0);
});

test('an empty history says so in one line per part', async () => {
  put(yearRowsSpec(TODAY), { measuredOverview: [] });
  phone.stored = [];
  await render();
  assert.match(text(), /No readings yet/);
  assert.match(text(), /Add a start date and a name/);
  await dom.click('Tape');
  assert.match(text(), /No tape measurements yet/);
});

test('turning it off forgets only the views no other Trial still reads', async () => {
  const forgotten: { path: string }[] = [];
  const resources = { forgetViews: async (views: typeof forgotten) => void forgotten.push(...views) } as never;
  await forgetTrialViews(resources, 'weight-and-shape', []);
  assert.deepEqual(forgotten.map((v) => v.path).sort(), ['/api/body-metadata', '/api/nutrition/counted-days']);
  forgotten.length = 0;
  await forgetTrialViews(resources, 'weight-and-shape', ['data-health']);
  assert.deepEqual(forgotten, []);
});

test('the scale tab claims no cause and sets no target', async () => {
  fill();
  await render();
  await dom.click('The scale');
  assert.doesNotMatch(text(), /because|caused|water weight|you should|aim for|target of|goal of|drink more/i);
  assert.match(text(), /sets no water target/);
});
