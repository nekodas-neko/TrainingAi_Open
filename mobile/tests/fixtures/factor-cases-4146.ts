// Made-up factor sets for the four score screens (#4146). The same sets drew the cards that
// factor-texts-before-4146.json was captured from, before the texts moved under their rows.
import { READINESS_WEIGHTS } from '@trainingai/shared/health/readiness-composite';
import { here } from './dom-harness.ts';

const stubs = here('./contributor-card-stubs.ts');
export const redirects = [
  {
    from: here('../../src/features/health/components/ContributorCard.tsx'),
    to: stubs,
    specifiers: [
      '../../../shared/ui/Pressable',
      '../../../shared/ui',
      '../../../shared/ui/DisclosureIcon',
      '../../../shared/ui/HealthDetailLayout',
      '../../../shared/theme/ThemeProvider',
    ],
  },
  {
    from: here('../../src/features/health/components/ExplainerCard.tsx'),
    to: stubs,
    specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider'],
  },
  {
    from: here('../../src/features/health/components/HeartDetails.tsx'),
    to: stubs,
    specifiers: [
      '../../../shared/ui',
      '../../../shared/ui/DisclosureIcon',
      '../../../shared/theme/ThemeProvider',
      '../../workouts/data/WorkoutDataProvider',
      '../data/models',
      './HealthMetricCard',
      './RangeBar',
    ],
  },
];

export const readinessKeys = Object.keys(READINESS_WEIGHTS);
export const readiness = {
  title: 'What goes into this score',
  weights: READINESS_WEIGHTS,
  temperature: 0.3,
  contributors: Object.fromEntries(
    readinessKeys.map((key, at) => [key, key === 'sleepBalance' ? null : 88 - at * 7]),
  ),
  extras: { hrvBalance: 'Made-up HRV line', temperature: 'Made-up temperature line' },
  provisional: ['sleepBalance', 'hrvBalance'],
  cases: { sleepBalance: { gap: 'no_input' }, hrvBalance: { gap: 'awaiting_baseline' } },
};
export const sleep = {
  title: 'Sleep Contributors',
  contributors: { deep_sleep: 81, rem_sleep: 44, efficiency: 90, latency: 63, restfulness: 44, timing: 72, total_sleep: 55 },
};
export const activity = {
  title: 'Activity Contributors',
  contributors: {
    meet_daily_targets: 66,
    move_every_hour: 91,
    recovery_time: 39,
    stay_active: 74,
    training_frequency: 58,
    training_volume: 83,
  },
};
export const heart = { hrMin: 51, recentHrv: 62, baselineHrv: 60 };
