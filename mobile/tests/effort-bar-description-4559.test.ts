import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effortBarDescription } from '../src/features/health/progressPresentation';

test('#4559: the bar description names the day the way its label does', () => {
  assert.equal(
    effortBarDescription({ date: '2026-12-09', sessionRpe: 7, sessionLoad: 420 }),
    '9 Dec: RPE 7/10, effort load 420',
  );
  assert.equal(
    effortBarDescription({ date: '2026-01-05', sessionRpe: 0, sessionLoad: 0 }),
    '5 Jan: RPE 0/10, effort load 0',
  );
});
