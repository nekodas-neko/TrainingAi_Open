import { test } from 'node:test';
import assert from 'node:assert/strict';
import { timelineMetrics } from '../src/features/home/data/timeline-presentation';

const distance = (km: number | null) =>
  timelineMetrics({ type: 'activity', title: 'Walk', distanceKm: km } as never).find((m) => m.label === 'Distance')?.value;

test('#4559: the details sheet writes a distance as every other screen does', () => {
  assert.equal(distance(5.23), '5.23 km');
  assert.equal(distance(12.34), '12.3 km');
  assert.equal(distance(9.996), '10.0 km');
  assert.equal(distance(0), '0.00 km');
  assert.equal(distance(-0.001), '0.00 km');
  assert.equal(distance(null), undefined);
});
