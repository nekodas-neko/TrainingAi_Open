import type { SessionPreview } from '../catalog';
import { startedWith } from '../data/started-with';
import { useJournalSelector } from '../logging/WorkoutJournalProvider';
import { selectActiveWorkout } from '../logging/journal-selectors';
import { useStaleWorkout } from './useStaleWorkout';

/** #5309: `startedWith` for the workout this phone holds under way. Other program kinds are left alone. */
export function useStartedWith<T extends SessionPreview | undefined>(session: T, phaseMode: string | undefined): T {
  const active = useJournalSelector(selectActiveWorkout);
  const held = phaseMode === 'automatic' && active && active.sessionId === session?.id ? active : undefined;
  const stale = useStaleWorkout(held);
  return session && held && !stale ? (startedWith(session, held) as T) : session;
}
