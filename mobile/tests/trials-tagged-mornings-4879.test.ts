import assert from 'node:assert/strict';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { afterEach, beforeEach, after, mock, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, reset } from './fixtures/trials-calendar-stubs.ts';
import { TAG_MIN_MORNINGS, countLine, leftOutLines, tagLines, tagView } from '../src/features/trials/data/tagged-mornings.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { yearRowsSpec } from '../src/features/trials/data/year-rows.ts';
import { trialById } from '../src/features/trials/registry.ts';

// #4879 idea 9: Mornings after a tag. Made-up mornings; the clock is held at local midday of the fixture day (#4855).
const stubs = here('./trials-calendar-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const dom = await loadDom([
  {
    from: src('screens/TaggedMorningsTrialScreen.tsx'),
    to: stubs,
    specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../components/TrialOff', '../components/GroupCard', '../components/InlineRetry'],
  },
]);
const { TaggedMorningsTrialScreen } = await import('../src/features/trials/screens/TaggedMorningsTrialScreen.tsx');
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const groupLabels = () => [...doc().querySelectorAll('[data-ui="GroupCard"]')].map((el) => el.getAttribute('aria-label') ?? '');
const render = async () => {
  await dom.act(async () => dom.root.render(dom.h(TaggedMorningsTrialScreen, { onBack: () => {} })));
  await dom.act(async () => dom.wait(10));
};
const DAYS = '/api/behaviour-days';
const SLEEP = '/api/sleep-sessions';
const TODAY = '2026-12-17';
const BODY = yearRowsSpec(TODAY).path;
beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 17, 2, 0, 0) });
  reset();
});
afterEach(async () => {
  mock.timers.reset();
  await dom.act(async () => dom.root.render(null));
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

type Ctx = 'sick' | 'alcohol' | 'poor_sleep' | null;
const day = (offset: number, context: Ctx, over: Record<string, unknown> = {}) => ({
  date: shiftDateStr(TODAY, -offset),
  illnessContext: context,
  hasMorningCheckin: true,
  sleepScore: context === 'alcohol' ? 70 : 80,
  ...over,
});
/** The body row for the same morning: resting heart rate and HRV differ by tag. */
const body = (offset: number, context: Ctx) => ({
  date: shiftDateStr(TODAY, -offset),
  restingHeartRate: context === 'alcohol' ? 64 : 58,
  hrvMs: context === 'alcohol' ? 40 : 55,
});
const night = (offset: number, hours: number) => ({ date: shiftDateStr(TODAY, -offset), durationHours: hours });
/** 9 alcohol mornings, 3 poor-sleep ones, 2 sick ones, 41 untagged ones, and 5 days with no check-in. */
const plan = (): Ctx[] => [...Array(9).fill('alcohol'), ...Array(3).fill('poor_sleep'), ...Array(2).fill('sick'), ...Array(41).fill(null)];
const fixture = () => {
  const contexts = plan();
  const days = [...contexts.map((c, i) => day(i, c)), ...Array.from({ length: 5 }, (_, i) => day(contexts.length + i, null, { hasMorningCheckin: false, sleepScore: 99 }))];
  return {
    days,
    body: contexts.map((c, i) => body(i, c)),
    nights: contexts.map((c, i) => night(i, c === 'alcohol' ? 6.5 : 7.5)),
  };
};

test('a morning is in the group of its one tag, once, and among the others for the other tag', () => {
  const { days, body: rows, nights } = fixture();
  const view = tagView(days, rows, nights);
  const alcohol = view.comparisons.find((c) => c.tag === 'alcohol')!;
  const travel = view.comparisons.find((c) => c.tag === 'poor_sleep')!;
  assert.equal(alcohol.tagged, 9);
  assert.equal(travel.tagged, 3);
  // Others for alcohol: the 3 poor-sleep and the 41 untagged; the 2 sick mornings are in neither.
  assert.equal(alcohol.others, 44);
  assert.equal(travel.others, 50);
  assert.equal(countLine(alcohol), 'Tagged: 9 mornings. Others: 44.');
});

test('under 8 tagged mornings it says not enough mornings and shows no figure', () => {
  const view = tagView(fixture().days, fixture().body, fixture().nights);
  const lines = tagLines(view.comparisons.find((c) => c.tag === 'poor_sleep')!);
  assert.deepEqual(lines.lines, ['Not enough mornings yet: 3 tagged and 50 others, of at least 8 each.']);
  assert.doesNotMatch(lines.label, /\d+ (bpm|ms)/);
  assert.equal(TAG_MIN_MORNINGS, 8);
});

test('medians only, each side with its own count, for the four readings', () => {
  const { days, body: rows, nights } = fixture();
  const lines = tagLines(tagView(days, rows, nights).comparisons.find((c) => c.tag === 'alcohol')!);
  assert.equal(lines.title, 'After “Alcohol last night”');
  assert.equal(lines.lines[0], 'Resting heart rate: tagged median 64 bpm (9 mornings); others median 58 bpm (44 mornings)');
  assert.match(lines.lines[1], /^HRV: tagged median 40 ms \(9 mornings\); others median 55 ms \(44 mornings\)$/);
  assert.equal(lines.lines[2], 'Sleep score: tagged median 70 points (9 mornings); others median 80 points (44 mornings)');
  assert.equal(lines.lines[3], 'Time asleep: tagged median 6 h 30 min (9 mornings); others median 7 h 30 min (44 mornings)');
  assert.doesNotMatch(lines.label, /because|caused|worse|better|should/i);
});

test('a figure recorded on fewer than 8 of the tagged mornings is withheld on its own', () => {
  const { days, body: rows } = fixture();
  const thin = rows.map((r, i) => (i < 4 ? { ...r, hrvMs: null } : r));
  const lines = tagLines(tagView(days, thin, null).comparisons.find((c) => c.tag === 'alcohol')!);
  assert.match(lines.lines[1], /^HRV: tagged not enough mornings yet: 5 of at least 8; others median 55 ms/);
  assert.match(lines.lines[3], /^Time asleep: tagged not enough mornings yet: 0 of at least 8; others not enough mornings yet: 0 of at least 8$/, 'no night read gives no time asleep');
});

test('a day without a morning check-in is not counted as untagged, and sick mornings are left out and counted', () => {
  const view = tagView(fixture().days, fixture().body, fixture().nights);
  assert.equal(view.noCheckin, 5);
  assert.equal(view.sick, 2);
  assert.deepEqual(leftOutLines(view), [
    '2 mornings ticked “Feeling sick” left out of the others: that is a health reading, not a habit, so it is not compared here.',
    '5 days with no morning check-in are in neither group.',
  ]);
  // The 99s of the no-check-in days never reach a median.
  const lines = tagLines(view.comparisons.find((c) => c.tag === 'alcohol')!);
  assert.match(lines.lines[2], /others median 80 points \(44 mornings\)/);
});

test('an older server that sends no morning fields leaves no tagged mornings', () => {
  const view = tagView([{ date: TODAY }, { date: shiftDateStr(TODAY, -1), sleepScore: 80 }], [], null);
  assert.ok(view.comparisons.every((c) => c.tagged === 0 && c.others === 0));
  assert.equal(view.noCheckin, 2);
});

test('rendered: one stop for each tag with its words, the left-out lines, and no cause wording', async () => {
  const f = fixture();
  control.reads[DAYS] = { data: { days: f.days, coverage: null } };
  control.reads[BODY] = { data: { measuredOverview: f.body } };
  control.reads[SLEEP] = { data: f.nights };
  await render();
  const labels = groupLabels();
  assert.equal(labels.length, 2);
  assert.ok(labels[0].startsWith('After “Alcohol last night”. Tagged: 9 mornings. Others: 44. Resting heart rate: tagged median 64 bpm'), labels[0]);
  assert.match(labels[1], /Not enough mornings yet: 3 tagged and 50 others/);
  assert.match(text(), /5 days with no morning check-in are in neither group/);
  assert.doesNotMatch(text(), /because|caused|worse|better|should|try /i);
});

test('rendered: no tagged mornings, a failed read with Retry, a missing sleep read with its own Retry, and the Trial off', async () => {
  control.reads[DAYS] = { data: { days: [day(0, null)], coverage: null } };
  control.reads[BODY] = { data: { measuredOverview: [] } };
  control.reads[SLEEP] = { data: [] };
  await render();
  assert.match(text(), /No tagged mornings yet/);
  const f = fixture();
  control.reads[DAYS] = { data: { days: f.days, coverage: null } };
  control.reads[BODY] = { data: { measuredOverview: f.body } };
  control.reads[SLEEP] = { data: null, error: 'down', loading: false };
  await render();
  assert.match(text(), /Couldn’t load your sleep, so time asleep is missing\./);
  assert.equal(groupLabels().length, 2, 'the rest still shows');
  control.reads[DAYS] = { data: null, error: 'down', loading: false };
  await render();
  assert.match(text(), /Couldn’t load your mornings/);
  await dom.click('Retry');
  assert.equal(control.refreshed, 3, 'one retry refreshes all three reads');
  control.gate = 'off';
  await render();
  assert.equal(text(), 'off');
});

test('Mornings after a tag is in the hub in the hub’s style and forgets its three shared reads when switched off', () => {
  const trial = trialById('tagged-mornings')!;
  assert.equal(trial.screen, 'more-trial-tagged-mornings');
  assert.ok(trial.sentence.length >= 60 && trial.sentence.length <= 100 && trial.sentence.endsWith('.'), String(trial.sentence.length));
  assert.deepEqual(TRIAL_VIEWS['tagged-mornings']().map((v) => v.path).sort(), [DAYS, BODY, SLEEP].sort());
});

test('the tag Trial’s text is in no share text, and no Trial that shares reads the tags', async () => {
  const { readFileSync } = await import('node:fs');
  const month = readFileSync(new URL('../src/features/trials/data/month-trial.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(month, /illnessContext|tagged-mornings/);
  const screen = readFileSync(new URL('../src/features/trials/screens/TaggedMorningsTrialScreen.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(screen, /shareText|Share\.share|useShare|Clipboard|group-text-share/);
});
