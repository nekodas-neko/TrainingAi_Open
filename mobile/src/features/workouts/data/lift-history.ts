import { lastNormalSession, type NormalSession } from '../logging/swap-plan';
import type { useWorkoutResources } from './WorkoutDataProvider';
import { exerciseHistorySpec } from './models';

type Resources = ReturnType<typeof useWorkoutResources>;

/**
 * What was done last with a lift that is joining a workout (a swap, or an empty workout's added
 * lift), from its history. Nothing is filled in for a lift with no history, or with no account.
 */
export async function loadLiftHistory(
  resources: Resources | undefined,
  name: string,
  /** Stop waiting after this long and use the copy held by then: history never blocks a lift. */
  waitMs?: number,
) {
  let estimated1rm: number | null = null;
  let lastReps: number[] = [];
  let lastWeights: number[] = [];
  let lastDate: string | null = null;
  let normal: NormalSession | null = null;
  if (resources) {
    const spec = exerciseHistorySpec(name);
    const read = resources.load(spec);
    if (waitMs === undefined) await read;
    else {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        read.catch(() => {}),
        new Promise((done) => {
          timer = setTimeout(done, waitMs);
        }),
      ]);
      clearTimeout(timer);
    }
    const history = resources.state(spec).data;
    const latest = history?.entries[0];
    normal = history ? lastNormalSession(history.entries) : null;
    // #5102: a planned number is never read from an empty workout; what was done last still is.
    estimated1rm = history?.entries.find((entry) => !entry.noProgram)?.estimated1rm ?? null;
    if (latest) {
      lastReps = latest.reps;
      lastWeights = latest.weightKg;
      lastDate = latest.date.split(' ')[0].replace(/\//g, '-');
    }
  }
  return { estimated1rm, lastReps, lastWeights, lastDate, normal };
}
