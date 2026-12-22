import { formatCount } from '@trainingai/shared/format/number';

/** The figure line and bar on a friend's achievement sheet. The figure never reads past the goal. */
export function achievementSheetFigures({ current, goal }: { current: number; goal: number }) {
  return {
    line: `${formatCount(Math.min(current, goal))} / ${formatCount(goal)}`,
    // The bar fills at most to its end, whatever this says.
    fill: goal > 0 ? current / goal : 0,
  };
}
