import { ACTIVITY_LEVELS, FITNESS_GOALS } from '@trainingai/shared/types/user';

// Words for the stored goal and activity tokens. The pickers and the goal review show these, never
// "lose weight" cut from `lose_weight` or a raw "extra_active" (#4347).
export const FITNESS_GOAL_LABELS: Record<(typeof FITNESS_GOALS)[number], string> = {
  lose_weight: 'Lose weight',
  maintain: 'Maintain weight',
  build_muscle: 'Build muscle',
  recomp: 'Body recomposition',
};

export const ACTIVITY_LEVEL_LABELS: Record<(typeof ACTIVITY_LEVELS)[number], string> = {
  sedentary: 'Sedentary',
  light: 'Lightly active',
  moderate: 'Moderately active',
  active: 'Active',
  extra_active: 'Extra active',
};

const label = (labels: Record<string, string>, value: string | null | undefined) =>
  value ? (labels[value] ?? value.replaceAll('_', ' ')) : '—';

export const fitnessGoalLabel = (value: string | null | undefined) =>
  label(FITNESS_GOAL_LABELS, value);
export const activityLevelLabel = (value: string | null | undefined) =>
  label(ACTIVITY_LEVEL_LABELS, value);
