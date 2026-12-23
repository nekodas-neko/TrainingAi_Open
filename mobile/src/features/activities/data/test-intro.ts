import type { FitnessTestId } from '@trainingai/shared/fitness-tests/protocols';
import { baselineResultRows } from './figure-labels.ts';
import type { FitnessTest } from './cardio-view';

/**
 * What the sheet before a fitness test says: the test in one line, and what it needs to give a
 * figure. A distance test is measured by GPS outdoors or typed in on a treadmill; the heart-rate
 * test reads a strap or ring and accepts a typed reading (`fitnessResult`).
 */
export const TEST_INTRO: Record<FitnessTestId, { about: string; ready: string[] }> = {
  '6mwt': {
    about: 'Walk as far as you can on a flat course in 6 minutes.',
    ready: [
      'A flat course or a treadmill',
      '6 clear minutes',
      'Heart-rate strap on, if you have it',
    ],
  },
  cooper12: {
    about: 'Cover as much distance as you can in 12 minutes.',
    ready: [
      'A flat course or a treadmill',
      '12 clear minutes, warmed up',
      'Heart-rate strap on, if you have it',
    ],
  },
  resting_hrr: {
    about: 'Rest for 1 minute, work hard for 1 minute, then rest for 1 minute.',
    ready: [
      'Somewhere to sit still before and after the effort',
      'A way to work hard for 1 minute, like stairs or a bike',
      'Heart-rate strap or ring on, or be ready to take your pulse',
    ],
  },
};

/** The last result's figures for the sheet, each with its unit; a figure never recorded is left out. */
export function lastResultRows(row: FitnessTest, vo2: boolean) {
  return baselineResultRows(row, vo2).filter((item) => item.label !== 'Date' && item.value !== '—');
}
