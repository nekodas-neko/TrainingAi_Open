import assert from 'node:assert/strict';
import test from 'node:test';
import { keyValueSpokenLabel, metricSpokenLabel } from '../src/shared/ui/metric-spoken.ts';

// #4353 item 6: a tile is one stop, label first.
test('label, then value, then unit, then caption', () => {
  assert.equal(
    metricSpokenLabel({ label: 'Resting HR', value: '52', unit: 'bpm', caption: 'Down 2 this week' }),
    'Resting HR: 52 bpm, Down 2 this week',
  );
});

test('a missing value is "no reading", not a dash', () => {
  assert.equal(metricSpokenLabel({ label: 'Resting HR', value: null, unit: 'bpm' }), 'Resting HR: no reading');
  assert.equal(metricSpokenLabel({ label: 'Resting HR', value: ' ' }), 'Resting HR: no reading');
});

test('a tile with no unit or caption is just label and value', () => {
  assert.equal(metricSpokenLabel({ label: 'Steps', value: '8,200' }), 'Steps: 8,200');
});

test('a key/value row speaks as one stop', () => {
  assert.equal(keyValueSpokenLabel({ label: 'Duration', value: '45 min' }), 'Duration: 45 minutes');
});
