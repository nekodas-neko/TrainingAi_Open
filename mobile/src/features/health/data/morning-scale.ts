import { MORNING_SCALES, type MorningScaleKey } from '@trainingai/shared/types/day-checkin';
import { sleepFeelLabel } from '@trainingai/shared/health/sleep-feel-calibration';

/**
 * A morning scale's chips in screen order (worst → best, left → right). The chip at screen position
 * p saves stored value 6 − p, so stored 1 stays "best". The picker highlights by stored value, so a
 * prefilled answer lands on the right chip with no extra mapping.
 */
export function morningScaleOptions(key: MorningScaleKey) {
  const scale = MORNING_SCALES.find((s) => s.key === key)!;
  return scale.labels.map((label, i) => ({ label, value: 6 - (i + 1) }));
}

/** Home's saved sleep-feel answer: the word from the stored value, dots and n/5 in goodness order. */
export function sleepFeelDisplay(stored: number) {
  return { label: sleepFeelLabel(stored), goodness: 6 - stored };
}
