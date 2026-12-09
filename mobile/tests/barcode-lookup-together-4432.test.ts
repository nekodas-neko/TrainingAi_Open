import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '../src/features/account/api/client.ts';
import { BARCODE_STAGE, resolveBarcode } from '../src/features/nutrition/data/food-library.ts';
import { barcodeError } from '../src/features/nutrition/data/scan-response.ts';

// #4432: a barcode the phone does not hold asks the saved library and the food database together,
// prefers the saved food, and tells the sheet what it is doing.
const CODE = '9300000000011';
const food = (id: string, extra: Record<string, unknown> = {}) => ({
  id, name: 'Test oats', source: 'barcode', servingSizeG: 100, calories: 100,
  proteinG: 1, carbsG: 1, fatG: 1, ...extra,
});
const scan = { name: 'Database oats', servingSizeG: 100, calories: 90, proteinG: 1, carbsG: 1, fatG: 1 };
const none = new Set<string>();

type Reply = () => Promise<unknown>;
function fake(items: Reply, barcode: Reply) {
  const started: { path: string; at: number }[] = [];
  return {
    started,
    get: (path: string) => {
      started.push({ path, at: performance.now() });
      return path === '/api/nutrition/barcode' ? barcode() : items();
    },
  };
}
const later = (ms: number, value: unknown) => () => new Promise((r) => setTimeout(() => r(value), ms));
const failing = (error: unknown, ms = 0) => () =>
  new Promise((_, reject) => setTimeout(() => reject(error), ms));

test('both requests start within 50 ms of each other', async () => {
  const c = fake(later(30, []), later(60, scan));
  const stages: (string | null)[] = [];
  await resolveBarcode(c, [], CODE, none, (s) => stages.push(s));
  assert.equal(c.started.length, 2);
  assert.ok(Math.abs(c.started[0].at - c.started[1].at) < 50);
});

test('the saved food wins when both answer, and the database answer is not shown', async () => {
  const saved = food('40000000-0000-4000-8000-000000000001', { barcode: CODE });
  const c = fake(later(20, [saved]), later(5, scan));
  const found = await resolveBarcode(c, [], CODE, none);
  assert.ok('saved' in found && found.saved.id === saved.id);
});

test('a saved food that wins is not undone by a database failure after it', async () => {
  const saved = food('40000000-0000-4000-8000-000000000002', { barcode: CODE });
  const c = fake(later(1, [saved]), failing(new ApiError(503, 'down'), 20));
  const found = await resolveBarcode(c, [], CODE, none);
  assert.ok('saved' in found);
  await new Promise((r) => setTimeout(r, 40)); // no unhandled rejection from the late failure
});

test('the saved check failing leaves the database answer', async () => {
  const c = fake(failing(new TypeError('offline')), later(10, scan));
  const found = await resolveBarcode(c, [], CODE, none);
  assert.ok('scan' in found && found.scan.name === 'Database oats');
});

test('nothing saved leaves the database answer', async () => {
  const found = await resolveBarcode(fake(later(1, []), later(10, scan)), [], CODE, none);
  assert.ok('scan' in found);
});

test('both failing ends with the database error, as before', async () => {
  const c = fake(failing(new TypeError('offline')), failing(new ApiError(404, 'none'), 5));
  await assert.rejects(resolveBarcode(c, [], CODE, none), (e: unknown) => {
    assert.match(barcodeError(e), /No match found/);
    return true;
  });
});

test('a food the phone holds needs no request at all', async () => {
  const mine = food('40000000-0000-4000-8000-000000000003', { barcode: CODE });
  const c = fake(later(1, []), later(1, scan));
  const found = await resolveBarcode(c, [mine as never], CODE, none);
  assert.ok('saved' in found);
  assert.equal(c.started.length, 0);
});

test('the stage shows while the lookup runs and clears when it ends, failed or not', async () => {
  const stages: (string | null)[] = [];
  const ok = fake(later(1, []), later(10, scan));
  await resolveBarcode(ok, [], CODE, none, (s) => stages.push(s));
  assert.deepEqual(stages, [BARCODE_STAGE, null]);
  assert.equal(BARCODE_STAGE, 'Looking up barcode…');
  stages.length = 0;
  const bad = fake(failing(new TypeError('x')), failing(new TypeError('y')));
  await assert.rejects(resolveBarcode(bad, [], CODE, none, (s) => stages.push(s)));
  assert.deepEqual(stages, [BARCODE_STAGE, null]);
});

test('the sheet title shows the stage, and the lookup and guard are the same ones', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/features/nutrition/components/FoodLogger.tsx', import.meta.url), 'utf8');
  assert.match(src, /title=\{captureStage \?\? title\}/);
  assert.match(src, /resolveBarcode\(\s*resources\.connection,[\s\S]*?setCaptureStage,/);
  assert.match(src, /async function lookup\(code: string\) \{\s*if \(!resources \|\| busy\)/);
});
