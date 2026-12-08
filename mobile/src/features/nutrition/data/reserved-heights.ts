import type { Theme } from '../../../shared/theme/theme.ts';

const line = (type: { fontSize?: number; lineHeight?: number }) =>
  type.lineHeight ?? type.fontSize ?? 0;

/** Measured on the 384 dp web build with the seeded account (#4343). */
const ENERGY_DETAIL_HEIGHT = 128;
const LOGGING_PROGRESS_HEIGHT = 31;

/**
 * The room the energy card's budget block takes once the server's read lands: the band row (its
 * info button keeps a touch target), the progress bar and the provenance line, plus the gaps
 * between them. Held while that read is pending so nothing below the card moves (#4343).
 */
export function energyDetailHeight(_theme?: unknown): number {
  return ENERGY_DETAIL_HEIGHT;
}

type Metrics = Pick<Theme, 'spacing' | 'typography'>;

/** The adherence rows under the week chart: two label rows and the footnote. */
export function adherenceBlockHeight(theme: Metrics): number {
  return (
    line(theme.typography.caption) * 2 +
    line(theme.typography.micro) +
    theme.spacing.xs * 2
  );
}

/** The rule and the calibration line that join "Finished logging?" when maintenance arrives. */
export function loggingProgressHeight(_theme?: unknown): number {
  return LOGGING_PROGRESS_HEIGHT;
}

/** The week chart as drawn: its plot, value axis and day labels. */
export const WEEKLY_CHART_HEIGHT = 128;
