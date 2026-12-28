import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #5238: saving the Log steps sheet without changing the number stores nothing.
const dom = await loadDom([
  {
    from: here('../../src/features/health/components/MetricLogSheet.tsx'),
    to: here('./steps-sheet-stubs-5238.ts'),
    specifiers: ['../../../shared/ui', '../data/HealthDataProvider', '../../../shared/ui/undo/UndoProvider'],
  },
]);
const { MetricLogSheet } = await import('../src/features/health/components/MetricLogSheet.tsx');
const { field, logged } = await import('./fixtures/steps-sheet-stubs-5238.ts');
after(async () => dom.act(async () => dom.root.render(null)));

let drawn = 0;
let closed = 0;
async function draw(count: number) {
  await dom.act(async () =>
    dom.root.render(
      dom.h(MetricLogSheet, {
        key: drawn,
        field: 'steps',
        initial: count,
        deviceSteps: count,
        onClose: () => closed++,
      }),
    ),
  );
}
async function sheet() {
  logged.length = 0;
  closed = 0;
  drawn++;
  await draw(8_000);
}

test('saving the filled-in count unchanged closes without storing it', async () => {
  await sheet();
  await dom.click('Save');
  assert.deepEqual(logged, []);
  assert.equal(closed, 1);
});

test('a changed count is stored with the devices\' count it was typed against', async () => {
  await sheet();
  await dom.act(async () => field.type('9500'));
  await dom.click('Save');
  assert.deepEqual(logged, [['steps', 9_500, '2026-11-08', 8_000]]);
});

test('a count refreshed behind the open sheet changes neither comparison', async () => {
  await sheet();
  await draw(9_000);
  await dom.click('Save');
  assert.deepEqual(logged, []);

  await sheet();
  await draw(9_000);
  await dom.act(async () => field.type('8500'));
  await dom.click('Save');
  assert.deepEqual(logged, [['steps', 8_500, '2026-11-08', 8_000]]);
});
