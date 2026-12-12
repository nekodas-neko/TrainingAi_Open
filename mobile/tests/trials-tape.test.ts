import assert from 'node:assert/strict';
import test from 'node:test';
import {
  TAPE_MEASURES,
  cmText,
  tapeSeries,
  tapeSpec,
  tapeView,
} from '../src/features/trials/data/tape-trial.ts';
import { trialView } from '../src/features/trials/data/trial-state.ts';

const rows = [
  { date: '2026-10-01', waistCm: 90, armCm: 38.5, chestCm: null },
  { date: '2026-11-01', waistCm: 88.4, armCm: null, neckCm: 40 },
  { date: '2026-12-01', waistCm: 87, armCm: null, hipCm: 0, thighCm: Number.NaN },
  { date: '2026-12-01', waistCm: 87.2 },
];

test('the six tape measurements are the ones the account holds, in a fixed order', () => {
  assert.deepEqual(TAPE_MEASURES.map((m) => m.key), ['waistCm', 'chestCm', 'armCm', 'thighCm', 'hipCm', 'neckCm']);
});

test('a series is oldest first, one reading a day, and drops absent and impossible values', () => {
  assert.deepEqual(tapeSeries(rows, 'waistCm'), [
    { date: '2026-10-01', value: 90 },
    { date: '2026-11-01', value: 88.4 },
    { date: '2026-12-01', value: 87.2 },
  ]);
  assert.deepEqual(tapeSeries(rows, 'hipCm'), [], 'zero is not a measurement');
  assert.deepEqual(tapeSeries(rows, 'thighCm'), [], 'NaN is not a measurement');
  assert.deepEqual(tapeSeries([...rows].reverse(), 'waistCm').map((p) => p.date), ['2026-10-01', '2026-11-01', '2026-12-01']);
});

test('only measurements with a reading get a chart, with the latest value in centimetres', () => {
  const view = tapeView(rows);
  assert.deepEqual(view.map((chart) => chart.label), ['Waist', 'Arm', 'Neck']);
  const waist = view[0];
  assert.equal(waist.latest, '87.2 cm');
  assert.equal(waist.readings, 3);
  assert.equal(waist.change, '−2.8 cm since 1 Oct');
  assert.deepEqual(waist.axisLabels, ['1 Oct', '1 Nov', '1 Dec']);
  assert.deepEqual(waist.points?.map((p) => p.x), [0, 31, 61], 'readings sit by their day, not evenly');
});

test('one reading is a number with no chart', () => {
  const arm = tapeView(rows).find((chart) => chart.key === 'armCm');
  assert.equal(arm?.latest, '38.5 cm');
  assert.equal(arm?.points, null);
  assert.equal(arm?.change, null);
  assert.equal(arm?.readings, 1);
});

test('a measurement that went up reads with a plus, and one that did not move with none', () => {
  const up = tapeView([{ date: '2026-11-01', armCm: 37 }, { date: '2026-12-01', armCm: 38.5 }]);
  assert.equal(up[0].change, '+1.5 cm since 1 Nov');
  const same = tapeView([{ date: '2026-11-01', armCm: 37 }, { date: '2026-12-01', armCm: 37 }]);
  assert.equal(same[0].change, '0.0 cm since 1 Nov');
  assert.equal(cmText(88), '88.0 cm');
});

test('no measurements, and no rows at all, are the empty state; a failed read is not', () => {
  assert.deepEqual(tapeView([]), []);
  assert.deepEqual(tapeView([{ date: '2026-12-01', weightKg: 80 }]), []);
  const base = { gate: 'on', hasData: true, loading: false } as const;
  assert.equal(trialView({ ...base, empty: true }), 'empty');
  assert.equal(trialView({ gate: 'on', hasData: false, loading: false, empty: false }), 'failed');
  assert.equal(trialView({ gate: 'on', hasData: false, loading: true, empty: false }), 'loading');
});

test('it reads the route the phone already has, with a key of its own and no write', () => {
  const spec = tapeSpec('2026-12-12');
  assert.equal(spec.path, '/api/body-metadata');
  assert.deepEqual(spec.query, { overview: '1', days: '30' });
  const parsed = spec.schema.parse({
    today: null,
    recent: [],
    latestWeightKg: null,
    latestWeightDate: null,
    activeEnergyKcalToday: null,
    measuredOverview: [{ date: '2026-12-01', waistCm: 87 }],
  });
  assert.equal(parsed.measuredOverview?.[0].waistCm, 87);
  // A saved copy from before the field existed still reads.
  assert.equal(
    spec.schema.parse({ today: null, recent: [], latestWeightKg: null, latestWeightDate: null, activeEnergyKcalToday: null }).measuredOverview,
    undefined,
  );
});
