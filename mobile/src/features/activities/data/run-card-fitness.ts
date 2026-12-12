import type { FitnessSnapshot } from '@trainingai/shared/running/types';

/**
 * The heart rate and fitness numbers the swipe cards read their bands from (#4592). It is the snapshot
 * today's prescription was worked out from, so a card and the detail card below it show one range for
 * one run. The plan's own stored snapshot is from the day the plan was created and only stands in for
 * an older server that does not send the current one.
 */
export function runCardFitness(
  data: { fitness?: FitnessSnapshot | null; plan?: { fitnessSnapshot?: FitnessSnapshot | null } | null } | null | undefined,
): FitnessSnapshot | null {
  return data?.fitness ?? data?.plan?.fitnessSnapshot ?? null;
}
