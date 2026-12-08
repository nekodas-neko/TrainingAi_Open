/**
 * The room a Health card's rows take once their server read lands, held while it is pending so
 * nothing below the card moves (#4348). Measured on the 384 dp web build with the seeded
 * account, loaded against waiting, then reduced by the card gap where the block is a new child.
 * A card whose loaded height depends on its data (a list of unknown length) reserves its most
 * common case; the jump that remains for other lengths is named in the pull request.
 */
export const reservedHeights = {
  /** Muscle Status: the legend and the figure, with the usual injury rows. */
  muscleStatus: 405,
  /** Body Weight: the goal line under the chart. */
  weightPaceRow: 40,
  /** Weight Trend: the goal-progress row. */
  weightGoalRow: 28,
  /** Training Load card body under its header. */
  trainingLoad: 181,
  /** AI Periodization: three session rows. */
  periodizationRows: 132,
  /** Muscle Volume This Week: the figure, the bars and the footnote. */
  muscleVolume: 532,
  /** Movement Balance: the four pattern rows. */
  movementRows: 132,
  /** Activities This Week: one session row. */
  activityRow: 35,
  /** Strength Trend: the chart, the figures and the page dots. */
  strengthTrend: 176,
  /** Estimated 1RM: the phase line and the three lift rows. */
  strengthWorking: 187,
  /** Energy Balance: the kcal left, the bar, the tiles and the maintenance lines. */
  energyBalance: 307,
} as const;
