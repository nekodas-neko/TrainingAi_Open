import assert from 'node:assert/strict';
import { test } from 'node:test';
import { morningScaleOptions, sleepFeelDisplay, answeredSleepFeelDisplay } from '../src/features/health/data/morning-scale.ts';

test('sleep chips run worst to best, left to right', () => {
  assert.deepEqual(
    morningScaleOptions('sleepQualityFeel').map((o) => o.label),
    ['Terrible', 'Poor', 'OK', 'Good', 'Great'],
  );
});

test('recovery chips run worst to best too', () => {
  assert.deepEqual(
    morningScaleOptions('perceivedRecovery').map((o) => o.label),
    ['Wrecked', 'Rough', 'OK', 'Good', 'Recovered'],
  );
});

test('tapping Good stores 2 and a prefill of stored 2 highlights Good', () => {
  const options = morningScaleOptions('sleepQualityFeel');
  assert.equal(options.find((o) => o.label === 'Good')!.value, 2);
  assert.equal(options.find((o) => o.value === 2)!.label, 'Good');
  assert.equal(options.find((o) => o.label === 'Great')!.value, 1);
  assert.equal(options.find((o) => o.label === 'Terrible')!.value, 5);
});

test('Home reads a stored 2 as Good, 4/5', () => {
  assert.deepEqual(sleepFeelDisplay(2), { label: 'Good', goodness: 4 });
  assert.deepEqual(sleepFeelDisplay(1), { label: 'Great', goodness: 5 });
  assert.deepEqual(sleepFeelDisplay(5), { label: 'Terrible', goodness: 1 });
});

test('Home shows no sleep answer for an untouched save, even with a stored number (#4251)', () => {
  assert.equal(answeredSleepFeelDisplay({ sleepQualityFeel: 3, sleepQualityFeelTouched: false }), null);
  assert.equal(answeredSleepFeelDisplay({ sleepQualityFeel: 4 }), null);
  assert.equal(answeredSleepFeelDisplay(null), null);
  assert.equal(answeredSleepFeelDisplay({ sleepQualityFeel: null, sleepQualityFeelTouched: true }), null);
});

test('Home shows a touched sleep answer', () => {
  assert.deepEqual(
    answeredSleepFeelDisplay({ sleepQualityFeel: 2, sleepQualityFeelTouched: true }),
    { label: 'Good', goodness: 4 },
  );
});
