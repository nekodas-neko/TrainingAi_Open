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

// Review round 1, item 1: the phone sends again only for a result it supplied.
import { autoSendDue } from '../src/features/coach/data/auto-send.ts';

const assistant = (parts: unknown[]) => [{ id: 'a', role: 'assistant', parts }] as never;
const chartPart = (state: string, id = 'c1') => ({ type: 'tool-renderChart', toolCallId: id, state, input: {}, ...(state === 'output-error' ? { errorText: 'refused' } : { output: { status: 'shown' } }) });

test('no automatic send after a chart the server refused (output-error last step)', () => {
  const messages = assistant([{ type: 'step-start' }, chartPart('output-error')]);
  assert.equal(autoSendDue(messages, new Set()), false);
  // A refused chart beside a card the person answered still sends: the answer is what the Coach reacts to.
  const beside = assistant([{ type: 'step-start' }, chartPart('output-error'), { ...chartPart('output-available', 'w1'), type: 'tool-renderChangePreview' }]);
  assert.equal(autoSendDue(beside, new Set(['w1'])), true);
  assert.equal(autoSendDue(beside, new Set()), false);
});

test('no automatic send after a tool the server ran and answered', () => {
  assert.equal(autoSendDue(assistant([{ type: 'step-start' }, chartPart('output-available')]), new Set()), false);
});

test('an automatic send follows a result the phone supplied', () => {
  const messages = assistant([{ type: 'step-start' }, chartPart('output-available', 'w1')]);
  assert.equal(autoSendDue(messages, new Set(['w1'])), true);
});

test('no automatic send when the reply ended in words', () => {
  const messages = assistant([{ type: 'step-start' }, chartPart('output-available', 'w1'), { type: 'step-start' }, { type: 'text', text: 'Done.' }]);
  assert.equal(autoSendDue(messages, new Set(['w1'])), false);
});
