import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { createElement, useState } from 'react';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { madeUpResult } from './fixtures/rep-check-result.ts';
import { repDetail, resultSubtitle } from '../src/features/trials/data/rep-check-result.ts';
import type { RepCheckResult } from '@trainingai/shared/workout/rep-check/analyse';

// Local midday in Sydney on a made-up day, held for every test and released after it (#4855, #4901).
const NOW = Date.UTC(2026, 11, 22, 1, 0, 0);
beforeEach(() => mock.timers.enable({ apis: ['Date'], now: NOW }));
afterEach(() => mock.timers.reset());

const stubs = here('./rep-check-stubs.ts');
const { motion } = await import('./fixtures/rep-check-stubs.ts');
const dom = await loadDom(
  ['RepCheckResultView', 'RepHeightChart', 'RepPathTrace'].map((name) => ({
    from: here(`../../src/features/trials/components/${name}.tsx`),
    to: stubs,
    specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../../../shared/ui/useReducedMotion', 'react-native-svg'],
  })),
);
const { RepCheckResultView } = await import('../src/features/trials/components/RepCheckResultView.tsx');
const { firstRepIndex } = await import('../src/features/trials/data/rep-check-result.ts');

const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const repButtons = () => [...doc().querySelectorAll('button[aria-pressed]')] as HTMLButtonElement[];
const highlight = () => Number(doc().querySelector('rect[fill="brand-surface"]')!.getAttribute('x'));
const stop = (label: string) => doc().querySelector(`[data-stop][aria-label^="${label}:"]`)?.getAttribute('aria-label') ?? null;
const tapRep = (n: number) => dom.act(async () => repButtons()[n - 1]!.click());

function Harness({ result, playing }: { result: RepCheckResult; playing?: boolean }) {
  const [tapped, setTapped] = useState<number | null>(null);
  return createElement(RepCheckResultView, { result, clipMs: 14_000, selected: tapped ?? firstRepIndex(result), onSelect: setTapped, playing });
}
let mounts = 0;
const show = (result: RepCheckResult, playing = false) => dom.act(async () => dom.root.render(createElement(Harness, { key: (mounts += 1), result, playing })));
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('the result shows the height chart with a numbered span per rep, and a button with its score for each', async () => {
  await show(madeUpResult());
  assert.match(text(), /Bar height0 to 14 s/);
  assert.equal(doc().querySelectorAll('polyline').length, 1);
  assert.deepEqual(repButtons().map((b) => b.getAttribute('aria-label')), ['Rep 1, score 88', 'Rep 2, score 100', 'Rep 3, score 94', 'Rep 4, score 91', 'Rep 5, score 79']);
  assert.ok(repButtons().every((b) => Number(b.getAttribute('data-min-height')) >= 48), 'each is at least a 48 dp target');
  assert.equal(resultSubtitle('Test Press', 5, 14_000), 'Test Press · 5 reps · clip of 14 s');
});

test('the best rep is selected first: accent button, its span shaded, its figures', async () => {
  await show(madeUpResult());
  assert.deepEqual(repButtons().map((b) => b.getAttribute('aria-pressed')), ['false', 'true', 'false', 'false', 'false']);
  assert.deepEqual(repButtons().map((b) => b.getAttribute('data-border')), ['border', 'brand', 'border', 'border', 'border']);
  assert.match(text(), /Rep 2Your best rep in this clip/);
  assert.deepEqual(['Dip', 'Drive', 'Lockout', 'Lower'].map(stop), ['Dip: 0.30 s', 'Drive: 0.25 s', 'Lockout: 0.40 s', 'Lower: 0.82 s']);
  assert.equal(stop('Dip depth, knee angle'), 'Dip depth, knee angle: 119°');
  assert.equal(stop('Range against your best'), 'Range against your best: 100%');
});

test('tapping a rep changes the detail and moves the chart highlight', async () => {
  await show(madeUpResult());
  const before = highlight();
  await tapRep(5);
  assert.ok(highlight() > before);
  assert.equal(repButtons()[4]!.getAttribute('aria-pressed'), 'true');
  assert.equal(repButtons()[1]!.getAttribute('aria-pressed'), 'false');
  assert.match(text(), /Rep 521% short of your best/);
  assert.equal(stop('Drive'), 'Drive: 0.28 s');
});

test('without a plate scale speeds and paths are set against the best rep, and nothing is in m/s or cm', async () => {
  await show(madeUpResult());
  await tapRep(5);
  assert.equal(stop('Fastest bar speed'), 'Fastest bar speed: 18% slower than your best rep');
  assert.equal(stop('Bar path off the line'), 'Bar path off the line: Path 14% wider than your best rep');
  assert.doesNotMatch(text(), /m\/s|\d cm|Plate seen/);
});

test('with a plate scale speeds are in m/s, paths in cm, and the screen says why', async () => {
  await show(madeUpResult({ scale: true }));
  assert.equal(stop('Fastest bar speed'), 'Fastest bar speed: 1.40 m/s');
  assert.equal(stop('Bar path off the line'), 'Bar path off the line: 1 cm');
  assert.match(text(), /never with a standard\. Plate seen face-on, so speeds are in m\/s\./);
});

test('a figure the maths could not give is left out, never a 0 or a dash', async () => {
  const result = madeUpResult();
  Object.assign(result.reps[1]!, { joints: null, speed: null, phases: [{ name: 'dip', fromMs: 0, toMs: 0, durationMs: 0, measured: false }, ...result.reps[1]!.phases!.slice(1)] });
  result.reps[1]!.score!.labels.path = null;
  await show(result);
  assert.equal(stop('Dip'), null);
  assert.equal(stop('Fastest bar speed'), null);
  assert.equal(stop('Dip depth, knee angle'), null);
  assert.equal(stop('Bar path off the line'), null);
  assert.doesNotMatch(text(), /—|0\.00 s|NaN|undefined/);
});

test('with nothing to compare there are no scores and no verdict against a best; an unread rep says so', () => {
  const result = madeUpResult();
  const lone = { ...result.reps[0]!, score: null, speed: { meanUp: { pxPerS: 1, relativeToBest: null, metersPerS: null }, peakUp: { pxPerS: 1, relativeToBest: null, metersPerS: null } } };
  const detail = repDetail(lone);
  assert.equal(detail.vsBest, null);
  assert.deepEqual(detail.figures.map((f) => f.label), ['Dip depth, knee angle']);
  assert.deepEqual(repDetail({ ...lone, readable: false }), { title: 'Rep 1', vsBest: null, phases: [], figures: [] });
  assert.equal(firstRepIndex({ ...result, bestRepIndex: null, reps: [{ ...lone, readable: false }, lone] }), 1);
});

const tracePoints = () => doc().querySelector('polyline[stroke="text"]')?.getAttribute('points')?.split(' ').length ?? 0;

test('playing the path traces the chosen rep\u2019s wrist path over the chart, point by point at its own pace', async () => {
  motion.reduced = false;
  await show(madeUpResult(), true);
  assert.match(text(), /Bar path, rep 2/);
  assert.equal(tracePoints(), 1, 'starts at the first point');
  await dom.act(async () => dom.wait(1200));
  assert.equal(tracePoints(), 4, 'ends with the whole path');
});

test('with reduced motion the whole path shows at once; dumbbells get a path per hand; not playing draws none', async () => {
  motion.reduced = true;
  const result = madeUpResult();
  const one = result.reps[1]!.paths!;
  Object.assign(one, { mode: 'each_wrist', midpoint: null, left: one.midpoint, right: one.midpoint });
  await show(result, true);
  assert.equal(doc().querySelectorAll('polyline[stroke="text"]').length, 2);
  assert.equal(tracePoints(), 4);
  await show(madeUpResult());
  assert.equal(tracePoints(), 0);
});
