import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { UIMessage } from 'ai';
import {
  READING_DELAY_MS,
  READING_HOLD_MS,
  steadyLine,
  THINKING_TEXT,
  waitingLine,
} from '../src/features/coach/data/waiting-line.ts';

// #4451: the waiting line says what is being read, then goes back to "Thinking…".
const reply = (...parts: object[]) =>
  [{ id: 'u', role: 'user', parts: [{ type: 'text', text: 'How did I do?' }] }, { id: 'a', role: 'assistant', parts }] as UIMessage[];
const read = (name: string, state = 'output-available') => ({ type: `tool-${name}`, toolCallId: name, state });
const step = { type: 'step-start' };

test('before the reply has anything it says Thinking', () => {
  assert.equal(waitingLine(reply().slice(0, 1)), THINKING_TEXT);
  assert.equal(waitingLine(reply(step)), THINKING_TEXT);
});
test('names the reads, while they run and while the model works over them', () => {
  assert.equal(waitingLine(reply(step, read('getRecoveryData', 'input-available'))), 'Looking at your recovery…');
  assert.equal(
    waitingLine(reply(step, read('getRecoveryData'), read('getWorkoutsByExercise'), step)),
    'Looking at your recovery and your workouts…',
  );
});
test('goes back to Thinking once something is on screen, and names a later read again', () => {
  const said = [step, read('getRecoveryData'), step, { type: 'text', text: 'Here it is.' }];
  assert.equal(waitingLine(reply(...said)), THINKING_TEXT);
  assert.equal(waitingLine(reply(...said, read('getMealPlan'))), 'Looking at your meal plan…');
});
test('a chart counts as on screen only once checked, and a refused one keeps the reads named', () => {
  const chart = (state: string) => ({ type: 'tool-renderChart', toolCallId: 'c', state });
  for (const state of ['input-streaming', 'input-available', 'output-error'])
    assert.equal(waitingLine(reply(read('getRecoveryData'), chart(state))), 'Looking at your recovery…', state);
  assert.equal(waitingLine(reply(read('getRecoveryData'), chart('output-available'))), THINKING_TEXT);
});

test('a read the answer overtakes never flashes a line', () => {
  const thinking = { text: THINKING_TEXT, since: 0 };
  const early = steadyLine(thinking, 'Looking at your recovery…', 1000, 1000);
  assert.deepEqual(early, { shown: thinking, waitMs: READING_DELAY_MS });
  // The answer arrives before the delay is over: the line never changed.
  assert.deepEqual(steadyLine(thinking, THINKING_TEXT, 1100, 1100), { shown: thinking, waitMs: null });
});
test('a shown line stays long enough to be read before it changes', () => {
  const shown = steadyLine({ text: THINKING_TEXT, since: 0 }, 'Looking at your recovery…', 1000, 1000 + READING_DELAY_MS).shown;
  assert.equal(shown.text, 'Looking at your recovery…');
  assert.equal(steadyLine(shown, THINKING_TEXT, shown.since + 50, shown.since + 50).waitMs, READING_HOLD_MS - 50);
  assert.equal(steadyLine(shown, THINKING_TEXT, shown.since, shown.since + READING_HOLD_MS).shown.text, THINKING_TEXT);
});
