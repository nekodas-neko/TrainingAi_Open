import assert from 'node:assert/strict';
import { test } from 'node:test';
import { knownWaterMl, waterTileCaption } from '../src/features/health/data/water-entry.ts';

// #4146: "0 ml" only for a total this phone knows to be zero.
const clock = { today: '2026-10-11', timezone: 'UTC' };
const readAt = (day: string) => Date.parse(`${day}T12:00:00Z`);
const row = (date: string, waterMl: number | null) => ({
  date, weightKg: null, steps: null, waterMl, bodyFat: null, calories: null,
});
const body = (today: unknown, recent: unknown[] = []) =>
  ({ today, recent, latestWeightKg: null, latestWeightDate: null, activeEnergyKcalToday: null }) as never;
const logged = (ml: number, date = clock.today) =>
  ({ id: `w${ml}`, domain: 'body_metrics', date, payload: { waterMlDelta: ml } }) as never;
const state = (over: object) => ({ body: null, bodyAt: 0, operations: [], denied: false, ...over }) as never;
const known = (over: object) => knownWaterMl(state(over), clock);

test('still opening, a failed first read and a denied account are not known', () => {
  assert.equal(known({}), null);
  assert.equal(known({ denied: true, body: body(row(clock.today, 500)), bodyAt: readAt(clock.today) }), null);
  assert.equal(known({ body: body(row('2026-10-10', 900)), bodyAt: readAt('2026-10-10') }), null, 'yesterday’s answer');
});

test('an answer read today settles it, nothing logged included', () => {
  assert.equal(known({ body: body(null), bodyAt: readAt(clock.today) }), 0);
  assert.equal(known({ body: body(row(clock.today, null)), bodyAt: readAt(clock.today) }), 0);
  assert.equal(known({ body: body(row(clock.today, 750)), bodyAt: readAt(clock.today) }), 750);
});

test('water logged on the phone shows, with or without a saved answer', () => {
  assert.equal(known({ operations: [logged(250), logged(500), logged(100, '2026-10-10')] }), 750);
  assert.equal(known({ operations: [logged(250), logged(-250)] }), null);
  assert.equal(
    known({ body: body(row(clock.today, 750), [row(clock.today, 750)]), bodyAt: readAt(clock.today), operations: [logged(250)] }),
    1000,
  );
  assert.equal(
    known({ body: body(row('2026-10-10', 900)), bodyAt: readAt('2026-10-10'), operations: [logged(250)] }),
    250,
  );
});

test('no figure is drawn for an unknown total', () => {
  assert.equal(waterTileCaption(null), null);
  assert.equal(waterTileCaption(0), '0 ml');
});
