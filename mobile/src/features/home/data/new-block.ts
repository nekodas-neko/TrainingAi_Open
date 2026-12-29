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
 * block can be started; it is not offered for another program than the one Home shows, nor mid-workout, nor
 * before the phone has read whether a workout is open.
 */
export function newBlockCard(
  week: ProgramWeek | null,
  programId: string | undefined,
  journalRead: boolean,
  workoutUnderWay: boolean,
) {
  const offer = week?.newBlock;
  if (!offer || offer.programId !== programId || !journalRead || workoutUnderWay) {
    return null;
  }
  const first = storedPhaseName(offer.phaseName);
  return {
    offer,
    title: 'You’ve finished this block',
    line: `The next one starts again at ${first.toLowerCase() === 'build' ? 'building up' : first}, from the weights you’ve reached.`,
  };
}

/**
 * Where Home draws the card: above the recommended workout while that section is shown, else at the top of
 * Home, since a hidden section would leave no way to start a block.
 */
export function newBlockPlace(shownSections: readonly string[]): 'recommendation' | 'top' {
  return shownSections.includes('recommendation') ? 'recommendation' : 'top';
}

type Writer = {
  write: (method: 'POST', path: string, body: unknown, invalidate: string[]) => Promise<unknown>;
  invalidate: (paths: string[]) => void;
  refreshVisible: () => unknown;
};

/**
 * Sent at once, never queued. True once the block is started. A refusal means the block is no longer as this
 * phone saw it (started on another phone, or by the first of two sends), so it is not thrown: it answers
 * false after the reads have come back, and a card still standing then says so. Any other failure is thrown,
 * after the same re-read, since a lost reply may have followed a saved write.
 */
export async function startNewBlock(
  resources: Writer,
  offer: NewBlockOffer,
  workoutsChanged: () => void,
): Promise<boolean> {
  let reread: unknown;
  try {
    await resources.write(
      'POST',
      '/api/program-week/new-block',
      { programId: offer.programId, anchor: offer.anchor },
      staleAfterNewBlock,
    );
    return true;
  } catch (failure) {
    if ((failure as { status?: unknown }).status !== 409) throw failure;
  } finally {
    resources.invalidate(staleAfterNewBlock);
    workoutsChanged();
    reread = resources.refreshVisible();
  }
  await reread;
  return false;
}
