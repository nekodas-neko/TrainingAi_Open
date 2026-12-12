import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTIVITY_LEVELS, FITNESS_GOALS } from '@trainingai/shared/types/user';
import {
  activityLevelLabel,
  fitnessGoalLabel,
} from '../src/features/settings/data/goal-labels.ts';

// #4347 item 4. The goal pickers showed "lose weight", "recomp" and "extra active" cut from tokens.
test('every stored goal and level has a worded label', () => {
  for (const goal of FITNESS_GOALS) {
    assert.doesNotMatch(fitnessGoalLabel(goal), /_/);
    assert.match(fitnessGoalLabel(goal), /^[A-Z]/);
  }
  for (const level of ACTIVITY_LEVELS) assert.match(activityLevelLabel(level), /^[A-Z]/);
  assert.equal(fitnessGoalLabel('recomp'), 'Body recomposition');
  assert.equal(activityLevelLabel('extra_active'), 'Extra active');
  assert.equal(activityLevelLabel('light'), 'Lightly active');
});

test('a missing or unknown value never shows a raw token with an underscore', () => {
  assert.equal(fitnessGoalLabel(null), '—');
  assert.equal(activityLevelLabel('very_odd'), 'very odd');
});

test('the Goals screen uses them and says Saved after a save', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(
    new URL('../src/features/settings/screens/ProfileGoalsScreen.tsx', import.meta.url),
    'utf8',
  );
  assert.doesNotMatch(source, /replaceAll\('_', ' '\)/);
  assert.match(source, /message=\{form\.saved \? 'Saved' : null\}/);
});

test('the goal review words the activity change too', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(
    new URL('../src/features/nutrition/components/GoalRecommendation.tsx', import.meta.url),
    'utf8',
  );
  assert.match(source, /Activity: \$\{activityLevelLabel\(rec\.current\.activityLevel\)\}/);
});
