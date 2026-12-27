// #5261. The draft, the saved food and what goes up to the server show one figure. Made-up foods.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { normaliseFood, validFood } from '../src/features/nutrition/data/food-values.ts';

const scanned = (source: 'barcode' | 'ai') => ({
  name: 'Made-up lager',
  servingSizeG: 375,
  calories: 150,
  proteinG: 1.5,
  carbsG: 12,
  fatG: 0,
  source,
  quantityMultiplier: 1,
});

describe('a barcode food with alcohol (#5261)', () => {
  const id = '10000000-0000-4000-8000-000000000001';

  it('keeps its label energy through both passes the logger makes', () => {
    const draft = normaliseFood(scanned('barcode'), id);
    const { valid, snapshot } = validFood({ ...scanned('barcode'), ...draft, brand: undefined }, id);
    assert.equal(draft.calories, 150);
    assert.equal(valid.calories, 150);
    assert.equal(snapshot.calories, 150);
    assert.equal(valid.source, 'manual');
  });

  it('a photo food is still repaired', () => {
    assert.equal(normaliseFood(scanned('ai'), id).calories, 54);
  });
});
