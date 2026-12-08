import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FIRST_PAINT_LIMIT_MS, healthViewOpens } from '../src/features/health/data/view-gate.ts';
import { resourceWaiting } from '../src/features/workouts/data/resource-wait.ts';

const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
const answered = { data: {}, loading: false };
const pending = { data: null, loading: true };
const idle = { data: null, loading: false };

// Twelve reads in the Body view's order; the gate looks at the first and ignores the rest.
const gate = (states: { data: object | null; loading: boolean }[], extra = {}) =>
  healthViewOpens({
    firstWaiting: resourceWaiting(states[0]),
    recordsReady: true,
    limitReached: false,
    ...extra,
  });

test('eleven reads answered and one pending: the view draws, the waiting card holds its place', () => {
  const states = Array.from({ length: 12 }, (_, i) => (i === 11 ? pending : answered));
  assert.equal(gate(states), true);
  assert.equal(states.filter(resourceWaiting).length, 1);
});
test('a read that is idle blocks nothing', () => {
  const states = [answered, idle, ...Array.from({ length: 10 }, () => answered)];
  assert.equal(gate(states), true);
  assert.equal(resourceWaiting(idle), false);
});
test('a cold open holds the first paint for the first card, and never past the limit', () => {
  const cold = Array.from({ length: 12 }, () => pending);
  assert.equal(gate(cold), false);
  assert.equal(gate(cold, { limitReached: true }), true);
  assert.ok(FIRST_PAINT_LIMIT_MS >= 1000 && FIRST_PAINT_LIMIT_MS <= 2000);
});
test("the phone's own records still hold the first paint, within the same limit", () => {
  assert.equal(gate([answered], { recordsReady: false }), false);
  assert.equal(gate([answered], { recordsReady: false, limitReached: true }), true);
});
test('a repeat visit with saved data draws on the first frame, with no placeholder', () => {
  // Saved data counts as answered even while a refresh is in flight.
  const refreshing = { data: {}, loading: true };
  assert.equal(resourceWaiting(refreshing), false);
  assert.equal(gate([refreshing, refreshing]), true);
});
test('the view no longer waits for every spec', () => {
  const view = src('features/health/components/HealthViewReady.tsx');
  assert.match(view, /healthViewOpens\(/);
  assert.ok(!/specs\.every\(/.test(view));
});
