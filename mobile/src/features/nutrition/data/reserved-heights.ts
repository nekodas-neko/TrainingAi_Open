import type { Theme } from '../../../shared/theme/theme.ts';

const line = (type: { fontSize?: number; lineHeight?: number }) =>
  type.lineHeight ?? type.fontSize ?? 0;

/**
 * The room the energy card's budget block takes once the server's read lands: the band row (its
 * info button keeps a touch target), the progress bar and the provenance line, plus the gaps
 * between them. Held while that read is pending so nothing below the card moves (#4343).
 */
export function energyDetailHeight(theme: Pick<Theme, 'sizes' | 'spacing' | 'typography'>): number {
  return (
    theme.sizes.touchTarget +
    theme.spacing.sm +
    line(theme.typography.micro) +
    theme.spacing.md * 2
  );
}

type Metrics = Pick<Theme, 'spacing' | 'typography'>;

/** The adherence rows under the week chart: two label rows and the footnote. */
export function adherenceBlockHeight(theme: Metrics): number {
  return (
    Math.max(line(theme.typography.caption), line(theme.typography.label)) * 2 +
    line(theme.typography.micro) +
    theme.spacing.xs * 2
  );
}

/** The rule and the calibration line that join "Finished logging?" when maintenance arrives. */
export function loggingProgressHeight(theme: Metrics): number {
  return 1 + theme.spacing.sm + line(theme.typography.explainerBody);
}
