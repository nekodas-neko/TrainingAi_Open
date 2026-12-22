import assert from 'node:assert/strict';
import { test } from 'node:test';
import { achievementsForFriend } from '@trainingai/shared/sharing/achievement-side';
import { achievementSheetFigures } from '../src/features/social/data/achievement-sheet.ts';

// #4843. A friend's sheet opens only for unlocked achievements. With the health figure held back it must draw what it
// drew with the real one. Made-up figures.
const drawn = (row: { current: number; goal: number }) => {
  const { line, fill } = achievementSheetFigures(row);
  return { line, bar: Math.min(1, Math.max(0, fill)) };
};

test('the sheet for an unlocked health achievement draws the same before and after the figure is held back', () => {
  for (const [id, goal, current] of [['steps_10k', 10000, 12345], ['food_streak_7', 7, 7], ['early_bird_5', 5, 23]] as const) {
    const before = { id, unlocked: true, goal, current, progress: 1 };
    const [after] = achievementsForFriend([before]);
    assert.deepEqual(drawn(after), drawn(before), id);
    assert.equal(drawn(after).bar, 1);
  }
});
