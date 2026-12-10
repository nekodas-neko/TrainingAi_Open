// #4547 group 4. The smaller answers the phone saves: running bests, walk segment stats, the day log and
// the weekly digest name a lost read; the run-type averages (a record, so it cannot carry a mark) and the
// detected walks answer a retryable 503 instead, and keep whatever the phone already saved. Made-up numbers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runTypeStatsSpec, runningBestsSpec, walkSegmentStatsSpec } from '../src/features/activities/data/models.ts';
import { digestSpec } from '../src/features/health/data/models.ts';
import { daySpec } from '../src/features/workouts/data/models.ts';
import { walkCandidatesSpec } from '../src/features/home/data/detected-walks.ts';
import { heldViewLifecycle } from './held-spec-lifecycle.ts';

const aggregate = (count: number) => ({ count, avgHr: 130, avgPaceSecPerKm: 400, avgCadenceSpm: 110, avgDistanceKm: 0.5 });

heldViewLifecycle({
  name: 'running-bests',
  spec: () => runningBestsSpec,
  healthy: (n) => ({ totalRuns: n, best1kSec: 300, best5kSec: 1700, bestAvgPaceSecPerKm: 340, longestDistanceKm: 8 }),
  marked: (n, names) => ({ totalRuns: n, best1kSec: null, best5kSec: null, bestAvgPaceSecPerKm: null, longestDistanceKm: null, degraded: names }),
  markOf: (d) => (d as { totalRuns: number } | null)?.totalRuns,
  names: ['runs'],
});
heldViewLifecycle({
  name: 'segment-stats',
  spec: () => walkSegmentStatsSpec,
  healthy: (n) => ({ fast: aggregate(n), slow: aggregate(n) }),
  marked: (n, names) => ({ fast: aggregate(n), slow: aggregate(n), degraded: names }),
  markOf: (d) => (d as { fast: { count: number } } | null)?.fast.count,
  names: ['walks'],
});
heldViewLifecycle({
  name: 'day-log',
  spec: () => daySpec('2026-12-09'),
  healthy: (n) => ({ date: '2026/12/09', exercises: [], workoutDurationsById: { a: { start: '7:00 am', end: '7:40 am', minutes: n } } }),
  marked: (n, names) => ({ date: '2026/12/09', exercises: [], workoutDurationsById: { a: { start: '7:00 am', end: '7:40 am', minutes: n } }, degraded: names }),
  markOf: (d) => (d as { workoutDurationsById: { a: { minutes: number } } } | null)?.workoutDurationsById.a.minutes,
  names: ['sleep'],
});
const metric = { week: 1, priorWeek: 1, byDay: [] };
const digest = (n: number, degraded?: string[]) => ({
  digest: `Made-up digest ${n}`,
  weekStart: '2026-12-07',
  metrics: {
    weekStart: '2026-12-07', weekEnd: '2026-12-13',
    training: { sessions: n, volumeKg: 1000, volumeChangePct: 0, priorVolumeKg: 900, priorSessions: 3, byDay: [] },
    muscleSets: [], prs: [], hrv: metric, readiness: metric, sleepScore: metric, sleepHours: metric, stressHighMinutes: metric,
  },
  ...(degraded ? { degraded } : {}),
});
heldViewLifecycle({
  name: 'weekly-digest',
  spec: () => digestSpec('2026-12-07'),
  healthy: (n) => digest(n),
  marked: (n, names) => digest(n, names),
  markOf: (d) => (d as { metrics: { training: { sessions: number } } } | null)?.metrics.training.sessions,
  names: ['wear', 'switch day'],
});

test('#4547 run-type stats and detected walks carry no mark: the phone reads them as it always did', () => {
  assert.equal((runTypeStatsSpec as { degraded?: unknown }).degraded, undefined);
  assert.equal((walkCandidatesSpec('2026-12-10') as { degraded?: unknown }).degraded, undefined);
  assert.deepEqual(runTypeStatsSpec.schema.parse({ easy: { count: 2, avgPaceSecPerKm: 400, avgDistanceKm: 5, avgHr: null } }).easy.count, 2);
});
