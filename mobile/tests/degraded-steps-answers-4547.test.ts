// #4547 group 2. Treadmill steps are folded into the day's steps by five routes the phone reads; each
// names `treadmill steps` when that read is lost. The phone keeps the good copy of each saved view for
// up to half an hour, and the end-of-day summary (a kept draft, not a saved view) follows the same rule.
// Made-up numbers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HELD_COPY_MS } from '../src/features/workouts/data/WorkoutResources.ts';
import { monthWindowSpec, trendsSpec } from '../src/features/health/data/models.ts';
import { dailyDigestSpec, digestAfterAnswer, weekWindowSpec } from '../src/features/nutrition/data/models.ts';
import { heldViewLifecycle } from './held-spec-lifecycle.ts';

const lost = ['treadmill steps'];
const point = (steps: number) => ({ restingHeartRate: 55, steps, sessionVolumeKg: 0, weightKg: 70 });

heldViewLifecycle({
  name: 'health/trends',
  spec: () => trendsSpec('2026-12-10'),
  healthy: (n) => ({ trends: [{ date: '2026-12-10', steps: n }], ...{} }),
  marked: (n, names) => ({ trends: [{ date: '2026-12-10', steps: n }], degraded: names }),
  markOf: (d) => (d as { trends: { steps: number }[] } | null)?.trends[0].steps,
  names: lost,
});
heldViewLifecycle({
  name: 'weekly-review/month-window',
  spec: () => monthWindowSpec('2026-12-07'),
  healthy: (n) => ({ weekStart: '2026-12-07', weeks: [{ weekStart: '2026-12-07', ...point(n) }], priorAverages: point(0) }),
  marked: (n, names) => ({ weekStart: '2026-12-07', weeks: [{ weekStart: '2026-12-07', ...point(n) }], priorAverages: point(0), degraded: names }),
  markOf: (d) => (d as { weeks: { steps: number }[] } | null)?.weeks[0].steps,
  names: lost,
});
heldViewLifecycle({
  name: 'day-review/week-window',
  spec: () => weekWindowSpec('2026-12-10'),
  healthy: (n) => ({ date: '2026-12-10', days: [{ date: '2026-12-10', ...point(n) }], sevenDayAverages: point(0) }),
  marked: (n, names) => ({ date: '2026-12-10', days: [{ date: '2026-12-10', ...point(n) }], sevenDayAverages: point(0), degraded: names }),
  markOf: (d) => (d as { days: { steps: number }[] } | null)?.days[0].steps,
  names: lost,
});

const digest = (text: string, extra: object = {}) => dailyDigestSpec.schema.parse({ digest: text, date: '2026-12-10', ...extra });
const now = Date.parse('2026-12-10T02:00:00Z');

test('#4547 daily-digest: a marked summary never replaces a good one kept under half an hour', () => {
  const good = digest('Made-up good summary', { savedAt: now - 60_000 });
  const marked = digest('Made-up lower summary', { degraded: lost });
  assert.deepEqual(digestAfterAnswer(good, marked, now), { shown: good, keep: null });
});

test('#4547 daily-digest: with no good copy, past half an hour, from a clock set back or another day, the marked summary shows', () => {
  const marked = digest('Made-up lower summary', { degraded: lost });
  assert.equal(digestAfterAnswer(null, marked, now).shown, marked);
  assert.equal(digestAfterAnswer(digest('old', { savedAt: now - HELD_COPY_MS - 1 }), marked, now).shown, marked);
  assert.equal(digestAfterAnswer(digest('future', { savedAt: now + 60_000 }), marked, now).shown, marked);
  assert.equal(digestAfterAnswer(digest('older day', { savedAt: now - 1000, date: '2026-12-09' }), marked, now).shown, marked);
  // A copy kept before this change has no time on it: it is not held.
  assert.equal(digestAfterAnswer(digest('no time'), marked, now).shown, marked);
  // A kept marked copy is not a good one.
  assert.equal(digestAfterAnswer(digest('kept marked', { savedAt: now - 1000, degraded: lost }), marked, now).shown, marked);
});

test('#4547 daily-digest: a marked answer with none kept is kept with its mark, a healthy one replaces it', () => {
  const marked = digest('Made-up lower summary', { degraded: lost });
  assert.deepEqual(digestAfterAnswer(null, marked, now).keep, marked);
  const healthy = digest('Made-up summary');
  const after = digestAfterAnswer(marked, healthy, now);
  assert.equal(after.shown, healthy);
  assert.deepEqual(after.keep, { ...healthy, savedAt: now, holdEpoch: 0 });
});

test('#4547 daily-digest: an unmarked answer is shown and kept as before, with the time added', () => {
  const healthy = digest('Made-up summary');
  const after = digestAfterAnswer(digest('older', { savedAt: now - 1000 }), healthy, now);
  assert.equal(after.shown, healthy);
  assert.equal(after.keep?.digest, 'Made-up summary');
});
