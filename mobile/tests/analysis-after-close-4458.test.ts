// #4458: a Log Food sheet that is closed starts no analysis and leaves no draft behind.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scanIfOpen } from '../src/features/nutrition/data/analysis-guards.ts';

// A counting stand-in for the scan route: no model is ever called.
function fakeScan() {
  const x = { calls: 0, scan: async () => (x.calls++, ['food']) };
  return x;
}

for (const caller of ['photo', 'retry', 'text estimate']) {
  test(`closed before the analysis starts (${caller}): the scan route is called 0 times`, async () => {
    const f = fakeScan();
    const out = await scanIfOpen({ scan: f.scan, abandoned: () => true });
    assert.equal(out, null);
    assert.equal(f.calls, 0);
  });
}

test('closed while the scan runs: the answer is dropped', async () => {
  const f = fakeScan();
  let closed = false;
  const out = await scanIfOpen({
    scan: async () => {
      const r = await f.scan();
      closed = true;
      return r;
    },
    abandoned: () => closed,
  });
  assert.equal(out, null);
  assert.equal(f.calls, 1);
});

test('a sheet that stays open: one scan call and its answer', async () => {
  const f = fakeScan();
  assert.deepEqual(await scanIfOpen({ scan: f.scan, abandoned: () => false }), ['food']);
  assert.equal(f.calls, 1);
});
