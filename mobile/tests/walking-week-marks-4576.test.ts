import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import * as React from 'react';
import { createElement, type ReactElement } from 'react';

// #4576 B: each day state on the walking week has its own shape, and one line says what they mean.
(globalThis as { React?: unknown }).React = React;
const cards = new URL('../src/features/activities/components/WalkingWeekCards.tsx', import.meta.url).href;
const stubs = new URL('./fixtures/props-stubs.ts', import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === cards && (specifier === 'react-native' || specifier.startsWith('../../../shared/'))) {
      return { url: stubs, shortCircuit: true };
    }
    return next(specifier, context);
  },
});
const server = 'react-dom/server';
const { renderToStaticMarkup } = (await import(server)) as {
  renderToStaticMarkup: (element: ReactElement) => string;
};
const { WalkingWeekCard } = await import(cards);
const { drawn } = await import('./fixtures/props-stubs.ts');

const day = (date: string, more: object = {}) => ({
  date, isToday: false, excluded: null, done: false, stepsMet: false, steps: 0, activeMinutes: 0, ...more,
});
const walking = (excluded: 'rest' | 'sick') => ({
  targets: { stepsPerDay: 8000, activeMinutesPerDay: 30, activeMinutesPerWeek: 150 },
  week: {
    from: '2026-01-05', to: '2026-01-11', stepsToday: 0, activeMinutes: 40, activeMinutesBasis: 'heart_rate', status: null,
    days: [
      day('2026-01-05', { steps: 100 }),
      day('2026-01-06', { done: true }),
      day('2026-01-07', { excluded }),
      day('2026-01-08', { isToday: true }),
    ],
  },
});

test('part way is a half circle, rest a dash, today a dot, and the line says so', () => {
  const elements = drawn(renderToStaticMarkup(createElement(WalkingWeekCard, { walking: walking('rest') })));
  const marks = elements.map((e) => e.props.testID).filter(Boolean);
  assert.deepEqual(marks, ['half', 'dash', 'today']);
  assert.equal(elements.filter((e) => e.ui === 'Icon' && e.props.name === 'check').length, 1);
  const markup = renderToStaticMarkup(createElement(WalkingWeekCard, { walking: walking('rest') }));
  assert.match(markup, /Tick: goal hit\. Half: part way\. Dot: today\. Dash: rest day\./);
});

test('a sick day is a dash too, and the line says so', () => {
  const markup = renderToStaticMarkup(createElement(WalkingWeekCard, { walking: walking('sick') }));
  assert.match(markup, /Dash: rest or sick day\./);
});
