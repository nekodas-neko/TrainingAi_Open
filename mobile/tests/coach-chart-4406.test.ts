// #4406. The phone draws a Coach chart with a source line only when the server marked it checked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chartView, LEGACY_CHART_CAPTION } from '../src/features/coach/data/chart-view.ts';

const mark = { status: 'shown', checked: true, source: 'From your logged sets, 26 Nov to 8 Dec', unit: 'kg' };

test('a chart the server checked is drawn with its source line and unit', () => {
  assert.deepEqual(chartView({ state: 'output-available', output: mark }, true, false), {
    mode: 'checked',
    caption: 'From your logged sets, 26 Nov to 8 Dec · kg',
  });
});

test('a checked chart with no unit shows the source line alone', () => {
  const { unit: _unit, ...bare } = mark;
  assert.deepEqual(chartView({ state: 'output-available', output: bare }, false, false), {
    mode: 'checked',
    caption: bare.source,
  });
});

test('a saved chart with no mark is drawn with the plain caption, not dropped', () => {
  for (const output of [{ status: 'shown' }, { status: 'cancelled' }, undefined, { status: 'shown', checked: false, source: 'x' }])
    assert.deepEqual(chartView({ state: 'output-available', output }, false, false), {
      mode: 'legacy',
      caption: LEGACY_CHART_CAPTION,
    });
});

test('a chart still waiting on the server is not drawn, until the grace is over', () => {
  assert.deepEqual(chartView({ state: 'input-available' }, true, false), { mode: 'pending' });
  assert.deepEqual(chartView({ state: 'input-available' }, true, true), { mode: 'legacy', caption: LEGACY_CHART_CAPTION });
});

test('an unanswered chart in a saved conversation is the old behaviour', () => {
  assert.deepEqual(chartView({ state: 'input-available' }, false, false), { mode: 'legacy', caption: LEGACY_CHART_CAPTION });
});

test('a chart the server refused, or one still streaming its input, is never drawn', () => {
  assert.deepEqual(chartView({ state: 'output-error' }, true, true), { mode: 'hidden' });
  assert.deepEqual(chartView({ state: 'input-streaming' }, true, true), { mode: 'hidden' });
});
