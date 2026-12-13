import { useCallback, useMemo, useState } from 'react';
import { useWorkoutResources } from '../../workouts/data/WorkoutDataProvider';
import { FriendChallengeActions, challengeRefusalText, type ChallengeAct } from './friend-challenges';

/**
 * The trial's writes for a screen: one at a time, which row is busy, and the plain-words problem a
 * refused or failed one leaves. `run` resolves true when the write went through.
 */
export function useChallengeWrites() {
  const resources = useWorkoutResources();
  const actions = useMemo(() => (resources ? new FriendChallengeActions(resources) : null), [resources]);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ key: string; text: string } | null>(null);
  const run = useCallback(
    async (key: string, act: ChallengeAct, write: (actions: FriendChallengeActions) => Promise<void>) => {
      if (!actions) return false;
      setProblem(null);
      setBusyKey(key);
      try {
        await write(actions);
        return true;
      } catch (error) {
        setProblem({ key, text: challengeRefusalText(error, act) });
        return false;
      } finally {
        setBusyKey(null);
      }
    },
    [actions],
  );
  const clearProblem = useCallback(() => setProblem(null), []);
  return { run, busyKey, problem, clearProblem };
}
