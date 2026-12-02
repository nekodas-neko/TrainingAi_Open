import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import type { ReactElement } from 'react';
import { createElement } from 'react';
import type { WorkoutExercise, WorkoutRecord } from '../src/features/workouts/logging/workout.ts';

// #4223: the preparation bar and the warm-up guide count past their target as "+m:ss over", in the
// warning tone, and hold under a pause. The real clocks render with react-dom/server.
const at = (path: string) => new URL(path, import.meta.url).href;
const clocks = at('../src/features/workouts/components/WorkoutClocks.tsx');
const stubs = at('./fixtures/rest-card-stubs.ts');
const stubbed = new Set([
  'react-native',
  '../../../shared/ui/Pressable',
  '../../../shared/ui/touchSlop',
  '../../../shared/ui',
  '../../../shared/hooks/useClock',
  '../logging/WorkoutJournalProvider',
  '../pip/usePipSourceRect',
  '../../../shared/theme/ThemeProvider',
  './RestRing',
]);
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === clocks && stubbed.has(specifier))
      return { url: stubs, shortCircuit: true };
    return next(specifier, context);
  },
});
const server = 'react-dom/server';
const { renderToStaticMarkup } = (await import(server)) as {
  renderToStaticMarkup: (element: ReactElement) => string;
};
const { ReadyProgress, WarmupTimer } = await import(clocks);
const { clock } = await import(stubs);

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const START = 1_000_000;
const TARGET = 120;
const exercise = { readyStartedAt: START, equipment: [] } as unknown as WorkoutExercise;
const workout = (pausedAt: number | null = null) =>
  ({
    pausedAt,
    startedAt: START,
    warmupGoalSeconds: TARGET,
    warmupGoalSource: 'selected',
    timers: { setup: true, setupSeconds: TARGET, warmup: true },
  }) as unknown as WorkoutRecord;
const ready = (w: WorkoutRecord) => renderToStaticMarkup(createElement(ReadyProgress, { workout: w, exercise }));
const warmup = (w: WorkoutRecord) => renderToStaticMarkup(createElement(WarmupTimer, { workout: w }));

test('preparation: five seconds before the target it reads remaining, in the normal tone', () => {
  clock.now = START + (TARGET - 5) * 1000;
  const html = ready(workout());
  assert.match(text(html), /Preparation 0:05 remaining/);
  assert.doesNotMatch(html, /over/);
  assert.match(html, /data-bar="default"/);
});

test('preparation: 72 seconds past the target reads +1:12 over, in the warning tone', () => {
  clock.now = START + (TARGET + 72) * 1000;
  const html = ready(workout());
  assert.match(text(html), /Preparation · over time \+1:12 over/);
  assert.match(html, /data-bar="#fa0"/, 'the bar draws in the warning colour');
  assert.match(html, /aria-label="Preparation over time by 72 seconds"/);
});

test('preparation: a paused clock holds where it stopped', () => {
  clock.now = START + (TARGET + 600) * 1000; // the wall clock ran on
  const html = ready(workout(START + (TARGET + 72) * 1000));
  assert.match(text(html), /\+1:12 over/);
});

test('warm-up guide: remaining, then +m:ss over with the warning bar, keeping its explanation', () => {
  clock.now = START + (TARGET - 5) * 1000;
  assert.match(text(warmup(workout())), /0:05 remaining · guide 2:00/);
  clock.now = START + (TARGET + 72) * 1000;
  const html = warmup(workout());
  assert.match(text(html), /\+1:12 over · guide 2:00/);
  assert.match(html, /data-bar="#fa0"/);
  assert.match(html, /aria-label="Warm-up guide over time by 72 seconds"/);
  assert.match(text(html), /Your selected timer duration\./);
});

test('overtime starts one whole second past the target, not at it', () => {
  clock.now = START + TARGET * 1000;
  let html = ready(workout());
  assert.match(text(html), /Preparation 0:00 remaining/);
  assert.doesNotMatch(html, /over/);
  assert.match(html, /data-bar="default"/);
  clock.now = START + TARGET * 1000 + 500;
  html = ready(workout());
  assert.match(text(html), /0:00 remaining/);
  assert.doesNotMatch(html, /over/);
  clock.now = START + (TARGET + 1) * 1000;
  html = ready(workout());
  assert.match(text(html), /\+0:01 over/);
  assert.match(html, /data-bar="#fa0"/);
});
