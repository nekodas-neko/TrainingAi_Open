// #4446: a barcode answer that arrives after Log Food is closed does nothing.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { settleBarcodeLookup } from '../src/features/nutrition/data/barcode-lookup.ts';
import { resolveBarcode } from '../src/features/nutrition/data/food-library.ts';

const CODE = '9300000000011';
const scan = { name: 'Test oats', servingSizeG: 100, calories: 90, proteinG: 1, carbsG: 1, fatG: 1 };
const saved = {
  id: '40000000-0000-4000-8000-000000000001', name: 'Saved oats', source: 'barcode',
  servingSizeG: 100, calories: 100, proteinG: 1, carbsG: 1, fatG: 1, barcode: CODE,
};
const none = new Set<string>();
const later = (ms: number, value: unknown) => () => new Promise((r) => setTimeout(() => r(value), ms));

// A stand-in for one opening of the sheet.
function sheet(items: () => Promise<unknown>, barcode: () => Promise<unknown>) {
  const s = {
    abandoned: false, busy: true, stage: null as string | null,
    picked: [] as unknown[], reviewed: [] as unknown[], errors: [] as unknown[],
    run: () =>
      settleBarcodeLookup({
        resolve: () =>
          resolveBarcode(
            { get: (p) => (p === '/api/nutrition/barcode' ? barcode() : items()) },
            [], CODE, none, (x) => (s.stage = x),
          ),
        abandoned: () => s.abandoned,
        onSaved: (f) => s.picked.push(f),
        onScan: (x) => s.reviewed.push(x),
        onError: (c) => s.errors.push(c),
        settled: () => { s.busy = false; s.stage = null; },
      }),
  };
  return s;
}

for (const way of ['the ✕ or back gesture', 'a completed log', 'the parent unmounting it']) {
  test(`closed by ${way}: a database answer opens no review`, async () => {
    const s = sheet(later(5, []), later(20, scan));
    const run = s.run();
    s.abandoned = true;
    await run;
    assert.deepEqual([s.picked, s.reviewed, s.errors], [[], [], []]);
    assert.equal(s.busy, false);
    assert.equal(s.stage, null);
  });
}

test('closed: a saved food that answers late is not picked', async () => {
  const s = sheet(later(5, [saved]), later(20, scan));
  const run = s.run();
  s.abandoned = true;
  await run;
  assert.deepEqual([s.picked, s.reviewed], [[], []]);
  assert.equal(s.busy, false);
});

test('closed: a late failure shows no error', async () => {
  const s = sheet(() => Promise.reject(new Error('x')), () => Promise.reject(new Error('down')));
  const run = s.run();
  s.abandoned = true;
  await run;
  assert.deepEqual(s.errors, []);
  assert.equal(s.busy, false);
});

test('reopened sheet: the second scan is shown, the first scan\'s late answer changes nothing', async () => {
  const first = sheet(later(30, []), later(40, { ...scan, name: 'First' }));
  const run1 = first.run();
  first.abandoned = true; // closed; the next opening is a new sheet
  const second = sheet(later(1, []), later(5, { ...scan, name: 'Second' }));
  await second.run();
  await run1;
  assert.deepEqual(second.reviewed, [{ ...scan, name: 'Second' }]);
  assert.deepEqual([first.picked, first.reviewed], [[], []]);
});

test('not abandoned: the saved food wins and the sheet is freed before the pick', async () => {
  const s = sheet(later(20, [saved]), later(5, scan));
  let busyAtPick: boolean | null = null;
  await settleBarcodeLookup({
    resolve: () => resolveBarcode({ get: (p) => (p === '/api/nutrition/barcode' ? later(5, scan)() : later(20, [saved])()) }, [], CODE, none),
    abandoned: () => false,
    onSaved: () => (busyAtPick = s.busy),
    onScan: () => assert.fail('database answer shown'),
    onError: () => assert.fail('error'),
    settled: () => (s.busy = false),
  });
  assert.equal(busyAtPick, false);
});

test('not abandoned: a database answer opens the review; a failure shows its error', async () => {
  const ok = sheet(later(1, []), later(1, scan));
  await ok.run();
  assert.equal(ok.reviewed.length, 1);
  const bad = sheet(later(1, []), () => Promise.reject(new Error('down')));
  await bad.run();
  assert.equal(bad.errors.length, 1);
});
