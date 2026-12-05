import assert from 'node:assert/strict';
import test from 'node:test';
import { computeHrZones } from '@trainingai/shared/health/hr-zones';
import { activitySummary, timeInZones } from '../src/features/activities/data/activity-summary.ts';
import { stepsHero as stepsTile } from '../src/features/activities/data/activity-cards.ts';
import { treadmillSteps } from '../src/features/activities/data/guidance.ts';
import { CadenceLog } from '../src/features/activities/data/walk-pace.ts';

const start = Date.parse('2030-01-02T12:00:00Z');
const activeSec = 600;
const session = { startMs: start, endMs: start + activeSec * 1000, activeSec };
const profile = { heightCm: 170, maxHr: 180, restingHr: 60, ageYears: 30, weightKg: 70, sex: 'male' };

/** A strap log with a plausible cadence for every second of the session. */
function strapLog(spm = 110) {
  const log = new CadenceLog(start);
  log.restore(Array.from({ length: activeSec }, (_, t) => [t, spm] as [number, number]));
  return log;
}
const hrWindow = (bpms: number[], stepSec = 10) => ({
  avgHr: 120,
  maxHr: 150,
  readings: bpms.map((bpm, i) => ({ timestamp: new Date(start + i * stepSec * 1000).toISOString(), bpm })),
});

test('steps: the strap first, then Health Connect, else null', () => {
  const both = activitySummary({ session, cadence: strapLog(), healthConnectSteps: 999, profile });
  assert.equal(both.stepsSource, 'strap');
  assert.ok(both.steps! > 900 && both.steps! < 1300);
  const hcOnly = activitySummary({ session, healthConnectSteps: 999.4, profile });
  assert.deepEqual([hcOnly.steps, hcOnly.stepsSource], [999, 'health-connect']);
  const none = activitySummary({ session, profile });
  assert.deepEqual([none.steps, none.stepsSource, none.distanceKm], [null, null, null]);
});

test('a typed distance beats the estimate', () => {
  const typed = activitySummary({ session, healthConnectSteps: 1000, profile, typedDistanceKm: 1.5 });
  assert.deepEqual([typed.distanceKm, typed.distanceEstimated], [1.5, false]);
  assert.equal(typed.paceSecPerKm, 400);
  const guessed = activitySummary({ session, healthConnectSteps: 1000, profile, typedDistanceKm: 0 });
  assert.equal(guessed.distanceEstimated, true);
});

test('the stride is the one treadmillSteps uses: distance round-trips to the same steps', () => {
  const steps = treadmillSteps(2, 170)!;
  const summary = activitySummary({ session, healthConnectSteps: steps, profile });
  assert.equal(summary.distanceEstimated, true);
  assert.equal(treadmillSteps(summary.distanceKm!, 170), steps);
  assert.equal(summary.paceSecPerKm, Math.round(activeSec / summary.distanceKm!));
});

test('time in zone never exceeds the active time, however dense the readings', () => {
  const readings = Array.from({ length: 200 }, (_, i) => 100 + (i % 80));
  const summary = activitySummary({ session, hr: hrWindow(readings, 5), profile });
  const total = summary.timeInZoneSec!.reduce((sum, z) => sum + z.seconds, 0);
  assert.ok(total > 0 && total <= activeSec);
  const outside = timeInZones(
    [{ at: start - 5000, bpm: 100 }, { at: start, bpm: 100 }],
    summary.zones!,
    { startMs: start, endMs: start + 1000, activeSec: 1 },
  );
  assert.ok(outside.reduce((sum, z) => sum + z.seconds, 0) <= 1);
});

test('a 200 s gap inside the activity is credited, on the shared 5½ min cap (it was dropped at 120 s)', () => {
  const zones = activitySummary({ session, hr: hrWindow([120]), profile }).zones!;
  const bpm = 100;
  const credited = timeInZones(
    [{ at: start, bpm }, { at: start + 200_000, bpm }],
    zones,
    { startMs: start, endMs: start + 200_000, activeSec },
  );
  assert.equal(credited.reduce((sum, z) => sum + z.seconds, 0), 200);
});

test('an empty window gives nulls and does not throw', () => {
  const summary = activitySummary({ session: { ...session, activeSec: 0 }, hr: { readings: [] } });
  assert.deepEqual(
    [summary.steps, summary.distanceKm, summary.paceSecPerKm, summary.avgHr, summary.maxHr, summary.hrSeries,
      summary.zones, summary.timeInZoneSec, summary.kcal, summary.cadenceSpm, summary.cadenceSeries, summary.stepTarget],
    Array(12).fill(null),
  );
});

test('kcal needs age, weight and sex; none is invented', () => {
  const hr = hrWindow([120, 125, 130]);
  assert.ok(activitySummary({ session, hr, profile }).kcal! > 0);
  assert.equal(activitySummary({ session, hr, profile: { ...profile, weightKg: null } }).kcal, null);
  assert.equal(activitySummary({ session, profile }).kcal, null);
});

test('a cadence log with no heart rate still gives steps, cadence and distance', () => {
  const summary = activitySummary({ session, cadence: strapLog(), profile });
  assert.equal(summary.stepsSource, 'strap');
  assert.ok(summary.cadenceSpm! > 100 && summary.cadenceSeries!.length > 0);
  assert.ok(summary.distanceKm! > 0);
  assert.equal(summary.avgHr, null);
  assert.equal(summary.hrSeries, null);
});

test('step target progress counts today when given, else the session', () => {
  const base = { session, healthConnectSteps: 2000, profile, stepTargetPerDay: 8000 };
  assert.deepEqual(activitySummary(base).stepTarget, { target: 8000, pct: 0.25 });
  assert.equal(activitySummary({ ...base, stepsToday: 12000 }).stepTarget!.pct, 1);
  assert.equal(activitySummary({ ...base, stepTargetPerDay: null }).stepTarget, null);
});

import { ActivityStore } from '../src/features/activities/data/ActivityStore.ts';
import type { AccountConnection } from '../src/features/account/session.ts';

// The save payload is what the store builds from the session, the strap log and the metrics the
// screen passes. Building the summary on the done screen must not change a byte of it.
async function savedPayload(withSummary: boolean, savedSteps: number | null = null, distance = '') {
  const values = new Map<string, string>();
  let now = Date.parse('2030-01-02T12:00:00Z');
  const connection = { origin: 'https://example.com', userId: 'one', timezone: 'Australia/Brisbane' } as AccountConnection;
  const storage = {
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => void values.set(key, value),
    remove: async (key: string) => void values.delete(key),
  };
  const store = new ActivityStore(storage, connection, () => '10000000-0000-4000-8000-000000000009', () => {}, () => now);
  await store.initialize();
  await store.start({ id: 'treadmill', label: 'Treadmill', icon: 'PersonSimpleWalk', isDistanceBased: false });
  await store.begin();
  store.cadenceFor(store.getSnapshot().session!)!.restore(
    Array.from({ length: 600 }, (_, t) => [t, 112] as [number, number]),
  );
  now += 600_000;
  if (distance) await store.update({ distance });
  await store.finish();
  if (withSummary) {
    const done = store.getSnapshot().session!;
    activitySummary({
      session: { startMs: done.startMs!, endMs: done.endMs!, activeSec: 600 },
      hr: hrWindow([120, 130]),
      cadence: store.cadenceFor(done),
      healthConnectSteps: 4000,
      profile,
    });
  }
  await store.save('Australia/Brisbane', { avgHr: 121, maxHr: 150, steps: savedSteps });
  return JSON.stringify(store.getSnapshot().rows[0].payload);
}

test('the save payload is byte-identical with or without the summary built first', async () => {
  const plain = await savedPayload(false);
  assert.match(plain, /"steps":\d+/); // the strap's steps are still saved
  assert.equal(await savedPayload(true), plain);
});

test('the Steps tile shows the number that is saved: a typed distance beats a strap log', async () => {
  const estimate = treadmillSteps(0.8, 170)!;
  const payload = JSON.parse(await savedPayload(true, estimate, '0.8'));
  const summary = activitySummary({ session, cadence: strapLog(112), profile });
  const tile = stepsTile(estimate, summary)!;
  assert.equal(tile.value, payload.steps);
  assert.equal(tile.source, 'est. from distance');
  assert.notEqual(summary.steps, estimate);
});

test('without a saved count the tile shows the strap or the phone, never "est."', () => {
  const strap = stepsTile(null, activitySummary({ session, cadence: strapLog(112), profile }))!;
  assert.equal(strap.source, 'from your strap');
  const phone = stepsTile(null, activitySummary({ session, healthConnectSteps: 800, profile }))!;
  assert.deepEqual([phone.value, phone.source], [800, 'from your phone']);
  assert.equal(stepsTile(null, activitySummary({ session, profile })), null);
});

test('a resting pause adds nothing to its zone, and the work in the others is not scaled down (#4253)', () => {
  const zones = computeHrZones({ maxHr: 180, restingHr: 60 });
  const zoneOf = (bpm: number) => zones.find((z) => bpm >= z.minBpm && bpm < z.maxBpm)!;
  const hard = 165;
  const resting = 62;
  // 20 minutes at 165, a 10-minute pause at 62, then 5 more minutes at 165; a reading every 10 s.
  const t0 = Date.parse('2030-01-02T12:00:00Z');
  const pauseStart = t0 + 20 * 60_000;
  const pauseEnd = pauseStart + 10 * 60_000;
  const end = pauseEnd + 5 * 60_000;
  const series = [];
  for (let at = t0; at < end; at += 10_000) series.push({ at, bpm: at >= pauseStart && at < pauseEnd ? resting : hard });
  const window = { startMs: t0, endMs: end, activeSec: 25 * 60, pausedRanges: [{ startMs: pauseStart, endMs: pauseEnd }] };
  const result = timeInZones(series, zones, window);
  const secondsIn = (bpm: number) => result.find((r) => r.zone === zoneOf(bpm))!.seconds;
  assert.ok(Math.abs(secondsIn(hard) - 25 * 60) <= 20, `hard zone ${secondsIn(hard)} s, wanted about 1500`);
  assert.ok(secondsIn(resting) <= 20, `resting zone ${secondsIn(resting)} s, wanted about 0`);
});

test('an activity paused before ranges were kept scales zone time down to its moving time (#4253)', () => {
  const zones = computeHrZones({ maxHr: 180, restingHr: 60 });
  const t0 = Date.parse('2030-01-02T12:00:00Z');
  const end = t0 + 30 * 60_000;
  const series = [];
  for (let at = t0; at < end; at += 10_000) series.push({ at, bpm: 165 });
  // 30 minutes of readings, 20 minutes moving, and no ranges: the old open session on the phone.
  const total = (r: ReturnType<typeof timeInZones>) => r.reduce((sum, z) => sum + z.seconds, 0);
  const old = timeInZones(series, zones, { startMs: t0, endMs: end, activeSec: 20 * 60 });
  assert.ok(total(old) <= 20 * 60 && total(old) >= 20 * 60 - zones.length, `got ${total(old)} s`);
  // With no pause and a total under the moving time, nothing is scaled.
  const under = timeInZones(series, zones, { startMs: t0, endMs: end, activeSec: 40 * 60 });
  assert.ok(total(under) >= 30 * 60 - zones.length - 20);
});
