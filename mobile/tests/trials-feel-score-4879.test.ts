import assert from 'node:assert/strict';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { afterEach, beforeEach, after, mock, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, reset } from './fixtures/trials-calendar-stubs.ts';
import { feelGroupLines, feelLeftOut, feelView, positionWord } from '../src/features/trials/data/feel-score.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { trialById } from '../src/features/trials/registry.ts';

// #4879 idea 7: Feel against score. Made-up mornings; the clock is held at local midday of the fixture day (#4855).
const stubs = here('./trials-calendar-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const dom = await loadDom([
  {
    from: src('screens/FeelScoreTrialScreen.tsx'),
    to: stubs,
    specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../components/TrialOff', '../components/GroupCard'],
  },
]);
const { FeelScoreTrialScreen } = await import('../src/features/trials/screens/FeelScoreTrialScreen.tsx');
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const groupLabels = () => [...doc().querySelectorAll('[data-ui="GroupCard"]')].map((el) => el.getAttribute('aria-label') ?? '');
const render = async () => {
  await dom.act(async () => dom.root.render(dom.h(FeelScoreTrialScreen, { onBack: () => {} })));
  await dom.act(async () => dom.wait(10));
};
const DAYS = '/api/behaviour-days';
const TODAY = '2026-12-17';
beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 17, 2, 0, 0) });
  reset();
});
afterEach(() => mock.timers.reset());
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

/** A morning: `said` is the position tapped on screen (5 is Recovered); it is stored as 6 − said. */
const morning = (offset: number, said: number, readiness: number | null, touched = true) => ({
  date: shiftDateStr(TODAY, -offset),
  perceivedRecovery: 6 - said,
  perceivedRecoveryTouched: touched,
  readinessScore: readiness,
});
/** 9 mornings said 2 (readiness 71 on average), 6 said 4 (58), 3 said 5, plus 4 untouched prefills. */
const history = () => [
  ...Array.from({ length: 9 }, (_, i) => morning(i, 2, i % 2 === 0 ? 70 : 72)),
  ...Array.from({ length: 6 }, (_, i) => morning(9 + i, 4, 58)),
  ...Array.from({ length: 3 }, (_, i) => morning(15 + i, 5, 90)),
  ...Array.from({ length: 4 }, (_, i) => morning(18 + i, 3, 80, false)),
];

test('only tapped answers count: untouched prefills are left out and counted', () => {
  const view = feelView(history());
  assert.equal(view.counted, 18);
  assert.equal(view.untouched, 4);
  assert.equal(view.groups.find((g) => g.group === '3')!.days, 0, 'the untouched answers of 3 are in no group');
  assert.deepEqual(feelLeftOut(view), ['4 mornings left out: the answer was never tapped, so it is a suggestion on the screen, not your answer.']);
});

test('the answer is grouped as it sits on the screen, and the readiness is averaged as stored', () => {
  const view = feelView(history());
  const two = feelGroupLines(view.groups.find((g) => g.group === '2')!);
  assert.equal(two.title, 'Mornings you said 2 of 5 (Rough)');
  assert.equal(two.count, '9 mornings');
  assert.deepEqual(two.lines, ['Readiness stored that morning: averaged 71 (9 mornings)']);
  assert.equal(positionWord('5'), 'Recovered');
  assert.equal(positionWord('1'), 'Wrecked');
  assert.deepEqual(feelGroupLines(view.groups.find((g) => g.group === '4')!).lines, ['Readiness stored that morning: averaged 58 (6 mornings)']);
});

test('a group under the floor shows no figure, only how many mornings', () => {
  const view = feelView(history());
  const five = feelGroupLines(view.groups.find((g) => g.group === '5')!);
  assert.deepEqual(five.lines, ['Not enough mornings yet: 3 of at least 5']);
  assert.doesNotMatch(five.label, /\b90\b/);
});

test('a morning with no stored readiness is in its group but adds no figure, and the number is never recomputed', () => {
  const rows = Array.from({ length: 6 }, (_, i) => morning(i, 4, i < 5 ? 64.4 : null));
  const group = feelView(rows).groups.find((g) => g.group === '4')!;
  assert.equal(group.days, 6);
  assert.equal(group.metrics.readiness.n, 5);
  assert.equal(feelGroupLines(group).lines[0], 'Readiness stored that morning: averaged 64 (5 mornings)');
});

test('an older server that sends no morning fields leaves every list empty', () => {
  const view = feelView([{ date: TODAY, readinessScore: 70 }, { date: shiftDateStr(TODAY, -1) }]);
  assert.equal(view.counted, 0);
  assert.equal(view.untouched, 0);
});

test('rendered: one stop for each group with its words, the left-out line, and no verdict wording', async () => {
  control.reads[DAYS] = { data: { days: history(), coverage: null } };
  await render();
  const labels = groupLabels();
  assert.equal(labels.length, 3, 'only groups with mornings are shown');
  assert.ok(labels.includes('Mornings you said 2 of 5 (Rough), 9 mornings. Readiness stored that morning: averaged 71 (9 mornings).'), labels.join(' | '));
  assert.match(text(), /4 mornings left out/);
  // The scale's own words ("Good" is position 4) and the note's "no group is the right or the wrong one" are not verdicts.
  assert.doesNotMatch(text().replace(/\(Good\)/, '').replace(/no group is the right or the wrong one/, ''), /because|caused|should|try |good|bad|poor|right|wrong/i);
});

test('rendered: an empty history, a failed read with Retry, and the Trial off', async () => {
  control.reads[DAYS] = { data: { days: [], coverage: null } };
  await render();
  assert.match(text(), /No tapped morning answers yet/);
  control.reads[DAYS] = { data: null, error: 'down', loading: false };
  await render();
  assert.match(text(), /Couldn’t load your mornings/);
  await dom.click('Retry');
  assert.equal(control.refreshed, 1);
  control.gate = 'off';
  await render();
  assert.equal(text(), 'off');
});

test('Feel against score is in the hub in the hub’s style and forgets the days read when switched off', () => {
  const trial = trialById('feel-against-score')!;
  assert.equal(trial.screen, 'more-trial-feel-score');
  assert.ok(trial.sentence.length >= 60 && trial.sentence.length <= 100 && trial.sentence.endsWith('.'), String(trial.sentence.length));
  assert.deepEqual(TRIAL_VIEWS['feel-against-score']().map((v) => v.path), [DAYS]);
});
