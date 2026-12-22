import { metricValue } from './models';

/** The Heart-rate profile card's "Max recorded" tile is the level reached repeatedly, so it says so. */
export const OBSERVED_MAX_LABEL = 'Repeated max';

/**
 * The tail of the profile card's first note, after the working max: the age estimate (left out when it
 * is the working max itself, which it already said) and the resting rate, each with its unit (#4345).
 */
export function hrProfileTail(p: {
  workingMax?: number | null;
  estimatedMax?: number | null;
  restingHr?: number | null;
}): string {
  const parts: string[] = [];
  if (p.estimatedMax != null && p.estimatedMax !== p.workingMax) {
    parts.push(`Age estimate ${metricValue(p.estimatedMax, 'bpm')}`);
  }
  parts.push(`${parts.length ? 'resting' : 'Resting'} ${metricValue(p.restingHr, 'bpm')}`);
  return `${parts.join(' · ')}.`;
}
