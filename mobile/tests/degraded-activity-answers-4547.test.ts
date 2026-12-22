// #4547 group 1. `/api/cardio-week` and `/api/cardio-trends` name the reads they lost (`degraded`). The
// phone keeps the last good copy of each for up to half an hour. Made-up numbers.
import { cardioTrendsSpec, cardioWeekSpec } from '../src/features/activities/data/models.ts';
import { heldViewLifecycle } from './held-spec-lifecycle.ts';

const quota = { zones: [], trainingTargetMin: 0, trainingDoneMin: 0, trainingRemainingMin: 0 };
const week = (steps: number, degraded?: string[]) => ({
  heart: { restingHr: 58, isReliable: true },
  quota,
  dayQuota: quota,
  steps: { today: steps, todayGoal: 12000, week: steps * 5, weekGoal: 84000 },
  hasRunningPlan: false,
  trainedToday: false,
  ...(degraded ? { degraded } : {}),
});
const trends = (seconds: number, degraded?: string[]) => ({
  hasHrSource: true,
  weeklyZoneStacks: [{ weekStart: '2026-12-07', seconds: [seconds, 0, 0, 0, 0] }],
  efficiencyCurve: [],
  cadenceTrend: [],
  ...(degraded ? { degraded } : {}),
});

heldViewLifecycle({
  name: 'cardio-week',
  spec: () => cardioWeekSpec('2026-12-10'),
  healthy: (n) => week(n),
  marked: (n, names) => week(n, names),
  markOf: (d) => (d as { steps: { today: number } } | null)?.steps.today,
  names: ['steps', 'zone minutes'],
});
heldViewLifecycle({
  name: 'cardio-trends',
  spec: () => cardioTrendsSpec,
  healthy: (n) => trends(n),
  marked: (n, names) => trends(n, names),
  markOf: (d) => (d as { weeklyZoneStacks: { seconds: number[] }[] } | null)?.weeklyZoneStacks[0].seconds[0],
  names: ['zone minutes'],
});
