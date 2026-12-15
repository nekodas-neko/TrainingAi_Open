import { shiftDateStr } from '@trainingai/shared/date-utils';
import {
  type ResourceSpec,
  type WorkoutResources,
} from '../../workouts/data/WorkoutResources';
import {
  calendarSpec,
  daySessionsSpec,
  injurySpec,
  strengthSpec,
  weeklySpec,
} from '../../workouts/data/models';
import {
  correlationSpec,
  activityHistorySpec,
  doseVitalsSpec,
  energySpec,
  goalsSpec,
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
        // The day's workout bands the card draws; the day payload was read here and never drawn (#4790).
        daySessionsSpec(today),
      ];
    case 'readiness':
      return [readinessSpec(today), trendsSpec(today), doseVitalsSpec];
    default:
      return [readinessSpec(today), trendsSpec(today)];
  }
}

// The views whose figures change when a ring, scale, strap or watch has synced, which a pull is
// for. Long history (goals, the plan, strength) keeps its five-minute life.
const deviceSyncedPaths = [
  '/api/readiness-score',
  '/api/body-battery',
  '/api/oura/',
  '/api/health/trends',
  '/api/health/hr-recovery-profile',
  '/api/nutrition/energy-balance',
  '/api/zone-minutes',
  '/api/sleep-performance-correlation',
  '/api/sleep-verdict',
  '/api/readiness-verdict',
  '/api/health/dose-vitals',
  // Heart-rate and activity derived: a strap, a watch or a Health Connect run changes them.
  '/api/training-stress',
  '/api/training-load',
  '/api/activity-logs',
  // A scale sync changes the weight rate and the weights cards.
  '/api/progress-summary',
  '/api/weights-summary',
];
export const dependsOnDeviceSync = (path: string) =>
  deviceSyncedPaths.some((prefix) => path.startsWith(prefix));

/**
 * A pull on Health (#4468): every view a card on screen is reading is forced when it depends on a
 * device having synced; the rest go through their own policy. It goes by what is being watched,
 * not by a list of each panel's cards: a hidden panel's cards are not watching, so they are left
 * alone, and a card added to a panel is covered without anyone remembering to list it here. (The
 * first-paint list, `healthViewSpecs`, is a different thing: it holds only what gates the
 * skeleton, and forcing from it left most of a panel's cards stale.)
 */
export function pullHealth(resources: WorkoutResources | null) {
  return resources?.refreshScreen((spec) => dependsOnDeviceSync(spec.path));
}
