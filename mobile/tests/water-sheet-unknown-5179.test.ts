import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #5179: the water sheet says "none yet" only for a day known to hold no water.
const dom = await loadDom([
  {
    from: here('../../src/features/health/components/MetricLogSheet.tsx'),
    to: here('./water-sheet-stubs-5179.ts'),
    specifiers: ['../../../shared/ui', '../data/HealthDataProvider', '../../../shared/ui/undo/UndoProvider'],
  },
]);
const { MetricLogSheet } = await import('../src/features/health/components/MetricLogSheet.tsx');
const { world } = await import('./fixtures/water-sheet-stubs-5179.ts');
after(async () => dom.act(async () => dom.root.render(null)));

const today = '2026-11-08';
const body = (waterMl: number | null) => ({
  today: { date: today, waterMl },
  recent: [{ date: today, waterMl }],
});
let drawn = 0;
async function sheet(over: object) {
  world.state = { body: null, bodyAt: null, operations: [], denied: false, ...over };
  await dom.act(async () =>
    dom.root.render(
      dom.h(MetricLogSheet, { key: drawn++, field: 'waterMl', initial: null, onClose: () => {} }),
    ),
  );
  return document.body.textContent ?? '';
}
const readToday = Date.parse('2026-11-08T02:00:00Z');

test('no line while the total is not known', async () => {
  assert.doesNotMatch(await sheet({}), /Today so far/);
  assert.doesNotMatch(await sheet({ denied: true, body: body(500), bodyAt: readToday }), /Today so far/);
});

test('a known zero says none yet, and a known total is shown', async () => {
  assert.match(await sheet({ body: body(null), bodyAt: readToday }), /Today so far: none yet/);
  assert.match(await sheet({ body: body(750), bodyAt: readToday }), /Today so far: 750 ml/);
});
