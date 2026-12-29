import { storedPhaseName } from '@trainingai/shared/ai-periodization/status-labels';
import type { ProgramWeek } from '../../workouts/data/models';

export type NewBlockOffer = NonNullable<NonNullable<ProgramWeek>['newBlock']>;

/** What a new block changes: the reads that say where the program stands. */
const staleAfterNewBlock = [
  '/api/program-week',
  '/api/next-session',
  '/api/workout-data',
  '/api/weights-summary',
  '/api/readiness-score',
];

/**
 * Home's card once an automatic program's last phase is finished (#5196), or null. Only the server says a new
 * block can be started; it is not offered for another program than the one Home shows, nor mid-workout.
 */
export function newBlockCard(
  week: ProgramWeek | null,
  programId: string | undefined,
  workoutUnderWay: boolean,
) {
  const offer = week?.newBlock;
  if (!offer || offer.programId !== programId || workoutUnderWay) return null;
  const first = storedPhaseName(offer.phaseName);
  return {
    offer,
    title: 'You’ve finished this block',
    line: `The next one starts again at ${first.toLowerCase() === 'build' ? 'building up' : first}, from the weights you’ve reached.`,
  };
}

type Writer = {
  write: (method: 'POST', path: string, body: unknown, invalidate: string[]) => Promise<unknown>;
  invalidate: (paths: string[]) => void;
  refreshVisible: () => unknown;
};

/**
 * Sent at once, never queued. A refusal means the block is no longer as this phone saw it (started on
 * another phone, or by the first of two sends), so it is not an error: the reads are asked again. Any other
 * failure is thrown, after the same re-read, since a lost reply may have followed a saved write.
 */
export async function startNewBlock(
  resources: Writer,
  offer: NewBlockOffer,
  workoutsChanged: () => void,
) {
  try {
    await resources.write(
      'POST',
      '/api/program-week/new-block',
      { programId: offer.programId, anchor: offer.anchor },
      staleAfterNewBlock,
    );
  } catch (failure) {
    if ((failure as { status?: unknown }).status !== 409) throw failure;
  } finally {
    resources.invalidate(staleAfterNewBlock);
    workoutsChanged();
    void resources.refreshVisible();
  }
}
