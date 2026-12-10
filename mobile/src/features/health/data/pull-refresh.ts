import { shiftDateStr } from '@trainingai/shared/date-utils';
import {
  resourceKey,
  type ResourceSpec,
  type WorkoutResources,
} from '../../workouts/data/WorkoutResources';
import { calendarSpec, injurySpec, strengthSpec, weeklySpec } from '../../workouts/data/models';
import { ouraStatsSpec, ringBatterySpec } from './body-models';
import {
  correlationSpec,
  activityHistorySpec,
  doseVitalsSpec,
  energySpec,
  goalsSpec,
  healthDaySpec,
  hrProfileSpec,
  hrSpec,
  loadSpec,
  movementSpec,
  muscleSetsSpec,
  overviewSpec,
  profileSpec,
  progressSpec,
  readinessSpec,
  recoverySpec,
  sleepCorrelationSpec,
  stressSpec,
  trendsSpec,
  weightsSpec,
  zoneSpec,
} from './models';

export type HealthView =
  | 'body'
  | 'training'
  | 'progress'
  | 'sleep'
  | 'readiness'
  | 'activity'
  | 'heart-rate'
  | 'day'
  | 'week'
  | 'clinical';

/** The views one Health panel (or detail screen) reads. Shared by its first paint and its pull. */
export function healthViewSpecs(view: HealthView, today: string): readonly ResourceSpec<unknown>[] {
  switch (view) {
    case 'body':
      return [
        goalsSpec,
        profileSpec,
        progressSpec,
        readinessSpec(today),
        energySpec(today),
        loadSpec,
        injurySpec,
        recoverySpec,
        hrSpec(today),
        zoneSpec(shiftDateStr(today, -6), today),
        sleepCorrelationSpec,
        trendsSpec(today),
      ];
    case 'training': {
      const [year, month] = today.split('-').map(Number);
      return [
        calendarSpec(year, month),
        weeklySpec,
        overviewSpec,
        muscleSetsSpec,
        movementSpec(shiftDateStr(today, -59), today),
        activityHistorySpec,
        trendsSpec(today),
      ];
    }
    case 'progress':
      return [
        strengthSpec,
        correlationSpec('subjective-recovery'),
        weightsSpec,
        goalsSpec,
        progressSpec,
        energySpec(today),
      ];
    case 'heart-rate':
      return [
        readinessSpec(today),
        trendsSpec(today),
        hrProfileSpec,
        hrSpec(today),
        stressSpec(today),
        healthDaySpec(today),
      ];
    case 'readiness':
      return [readinessSpec(today), trendsSpec(today), doseVitalsSpec];
    default:
      return [readinessSpec(today), trendsSpec(today)];
  }
}

// The views whose figures change when a ring, scale or watch has synced, which a pull is for.
// Long history (goals, the plan, strength, weights) keeps its five-minute life.
const deviceSyncedPaths = [
  '/api/readiness-score',
  '/api/body-battery',
  '/api/oura/',
  '/api/health/trends',
  '/api/nutrition/energy-balance',
  '/api/zone-minutes',
  '/api/sleep-performance-correlation',
  '/api/sleep-verdict',
  '/api/readiness-verdict',
  '/api/health/dose-vitals',
];
export const dependsOnDeviceSync = (path: string) =>
  deviceSyncedPaths.some((prefix) => path.startsWith(prefix));

/**
 * A pull on Health (#4468): the panel in view forces the views that depend on a device having
 * synced; every other watched view, and every hidden panel's, goes through its own policy.
 */
export function pullHealth(resources: WorkoutResources | null, view: HealthView, today: string) {
  const shown = [
    ...healthViewSpecs(view, today),
    ...(view === 'body' ? [ouraStatsSpec(today), ringBatterySpec] : []),
  ];
  const forced = new Set(
    shown.filter((spec) => dependsOnDeviceSync(spec.path)).map((spec) => resourceKey(spec)),
  );
  return resources?.refreshScreen((spec) => forced.has(resourceKey(spec)));
}
