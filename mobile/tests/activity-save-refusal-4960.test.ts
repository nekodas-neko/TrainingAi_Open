import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { createElement, type ReactElement } from 'react';
import { z } from 'zod';
import { ActivityLogBody } from '@trainingai/shared/validation/activity-log';
import { maxPlausibleDistanceKm } from '@trainingai/shared/validation/plausibility';
import { saveRefusal, savedDurationMin, shownLimitKm } from '../src/features/activities/data/save-refusal.ts';

// #4960: a refused save said why only behind the header icon. The reason now belongs to the
// distance field: the recorded time and the longest distance that fits it, from the save's own rule.
const dir = (path: string) => new URL(path, import.meta.url).href;
const field = dir('../src/features/activities/components/ActivityDistanceField.tsx');
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === field && specifier === '../../../shared/ui')
      return { url: dir('./fixtures/activity-distance-field-stubs.ts'), shortCircuit: true };
    return next(specifier, context);
  },
});
const server = 'react-dom/server';
const { renderToStaticMarkup } = (await import(server)) as { renderToStaticMarkup: (element: ReactElement) => string };
const { ActivityDistanceField } = await import(field);

const base = { date: '2026-03-02', activityType: 'run', title: 'Easy run', durationMin: 20 };
const refuse = (distanceKm: number | undefined, durationMin = 20) => {
  const result = ActivityLogBody.safeParse({ ...base, durationMin, ...(distanceKm === undefined ? {} : { distanceKm }) });
  assert.equal(result.success, false);
  return (result as { error: z.ZodError }).error;
};
const render = (error: string | null, value = '900') =>
  renderToStaticMarkup(createElement(ActivityDistanceField, { label: 'Distance covered (km)', value, error, onChange: () => {} }));

test('a distance that does not fit the time names the time and the longest distance', () => {
  const refusal = saveRefusal(refuse(900), 20, 'fallback');
  assert.equal(
    refusal.distance,
    'That distance does not fit the recorded time of 20 min. The longest distance that fits is 40.0 km.',
  );
  assert.equal(refusal.other, null);
});

test('the limit is the figure the save validates with', () => {
  const limit = maxPlausibleDistanceKm(20);
  assert.equal(ActivityLogBody.safeParse({ ...base, distanceKm: limit }).success, true);
  assert.equal(ActivityLogBody.safeParse({ ...base, distanceKm: limit + 0.5 }).success, false);
});

test('the figure shown is accepted when typed, and 0.1 more is refused, at every duration', () => {
  const tenthMinutes = Array.from({ length: 14_400 }, (_, i) => (i + 1) / 10);
  // Typed durations in the editor carry any decimals. A fixed sequence, so a failure repeats.
  const typed = Array.from({ length: 4000 }, (_, i) => 0.05 + ((i * 0.6180339887498949) % 1) * 1439.9);
  const short = Array.from({ length: 4000 }, (_, i) => (5 + i) / 100);
  const wrong: string[] = [];
  for (const durationMin of [...tenthMinutes, ...typed, ...short]) {
    const shown = shownLimitKm(durationMin);
    const accepts = (distanceKm: number) =>
      ActivityLogBody.safeParse({ ...base, durationMin, distanceKm }).success;
    // What a person types: the figure as printed, then the figure with 0.1 added.
    if (!accepts(Number(shown.toFixed(1)))) wrong.push(`${durationMin} min refuses ${shown}`);
    if (accepts(Number((shown + 0.1).toFixed(1)))) wrong.push(`${durationMin} min accepts ${shown} + 0.1`);
  }
  assert.deepEqual(wrong.slice(0, 5), [], `${wrong.length} durations disagree`);
});

test('the sentence names a limit that saves', () => {
  for (const durationMin of [5.5, 8.1, 10.5, 11, 20.33]) {
    const shown = Number(/fits is ([\d.]+) km/.exec(saveRefusal(refuse(9000, durationMin), durationMin, 'x').distance!)![1]);
    assert.equal(ActivityLogBody.safeParse({ ...base, durationMin, distanceKm: shown }).success, true, `${durationMin} min`);
  }
});

test('a zero or unreadable distance gets its own plain sentence', () => {
  assert.match(saveRefusal(refuse(0), 20, 'x').distance ?? '', /more than 0 km/);
  assert.match(saveRefusal(refuse(Number.NaN), 20, 'x').distance ?? '', /number of km/);
});

test('a refusal that is not about distance stays in the header', () => {
  const error = (() => {
    const result = ActivityLogBody.safeParse({ ...base, title: '' });
    return (result as { error: z.ZodError }).error;
  })();
  const refusal = saveRefusal(error, 20, 'x');
  assert.equal(refusal.distance, null);
  assert.ok(refusal.other);
  assert.equal(saveRefusal(new Error('No activity to save.'), 20, 'x').other, 'No activity to save.');
});

test('the saved length is the one the payload sends', () => {
  assert.equal(savedDurationMin(20 * 60_000 + 2_000), 20);
});

test('a refused save shows the reason as text beside the field, and the typed value stays', () => {
  const reason = saveRefusal(refuse(900), 20, 'x').distance as string;
  const html = render(reason);
  assert.ok(html.includes('role="alert"'));
  assert.ok(html.includes(reason));
  assert.ok(html.includes('value="900"'));
});

test('a field with no refusal draws no reason line', () => {
  assert.equal(render(null, '3').includes('role="alert"'), false);
});
