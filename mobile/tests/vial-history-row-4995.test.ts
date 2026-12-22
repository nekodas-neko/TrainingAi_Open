import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4995 item 1: a vial's history row pushed its Delete off the card on the phone. Made-up numbers only.
const stubs = here('./vial-sheet-stubs-4995.ts');
const dom = await loadDom([
  {
    from: here('../../src/features/nutrition/components/VialSheet.tsx'),
    to: stubs,
    specifiers: [
      '../../../shared/theme/ThemeProvider',
      '../../../shared/ui',
      '../../health/data/HealthDataProvider',
      '../../health/data/models',
      '../../workouts/data/WorkoutDataProvider',
      '../../workouts/data/useWorkoutDraft',
      '../data/NutritionProvider',
    ],
  },
]);
const { VialSheet } = await import('../src/features/nutrition/components/VialSheet.tsx');
const doc = () => (globalThis as unknown as { document: Document }).document;
after(async () => dom.act(async () => dom.root.render(null)));

test('a vial history row takes the space left over, so Delete stays on the card', async () => {
  await dom.act(async () => dom.root.render(dom.h(VialSheet, { supplement: { id: 'sup-1', name: 'Test peptide', defaultAmount: null }, onClose: () => {} })));
  const wrapper = doc().querySelector('[data-row="2026-12-01"]')!.parentElement!;
  assert.equal(wrapper.getAttribute('data-flex'), '1');
  assert.equal(wrapper.parentElement!.getAttribute('data-direction'), 'row');
  assert.equal([...doc().querySelectorAll('button')].some((b) => b.textContent === 'Delete'), true);
});
