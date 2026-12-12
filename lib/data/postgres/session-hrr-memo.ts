// A finished workout's per-set one-minute heart-rate recovery, remembered per user (#4338).
//
// The Health trends route re-derived it for every finished workout in the 14-day window on every
// request: one heart-rate window read and one set-timestamp read each, about 20 reads for ten
// workouts. For a finished workout the answer only changes if its heart-rate samples or its set
// times change, so the route keeps each workout's result under `sessionHrrKey` (the id and the
// completion time) and every writer that can change either drops the user's entry.
//
// **Writers that drop it** (`dropSessionHrr`): every heart-rate write (`dropObservedHrDayFor`, which
// the ring upload, the strap upload, the Health Connect import and the rollup delete already call),
// `logExerciseAndSets` (a sync push of sets), `editExerciseLogWithRepo` (a set edit),
// `completeWorkoutSession`, `markHrSynced`, `deleteExerciseLogWithRepo` (any exercise log deleted,
// whether or not it was the workout's last) and `dropZoneMinutesForWorkoutSessions` (a session
// deleted). **Not covered:** a hand-run script, the #3802 clean-up job, and a superseded stale edit
// (it only touches `updated_at`), which write rows without telling this process. That is why the entry also ages out after 60 s, so a missed
// writer shows for a minute at most.
import { createUserReadMemo } from './user-read-memo'

type SetHrr = (number | null)[]
const memo = createUserReadMemo<Map<string, Promise<SetHrr>>>('session-hrr', { maxEntries: 64, maxAgeMs: 60_000 })

/** A workout's id and the instant it finished: a changed completion time is a miss. */
export function sessionHrrKey(workoutSessionId: string, completedAt: Date): string {
  return `${workoutSessionId}:${completedAt.getTime()}`
}

/** The user's remembered results, by `sessionHrrKey`. Empty on a miss; filled in by the caller. With
 *  the memos off (tests, workers) it is a fresh empty map every call, so nothing is remembered. */
export function sessionHrrFor(userId: string): Promise<Map<string, Promise<SetHrr>>> {
  return memo.get(userId, 'sessions', async () => new Map())
}

/** Forget the user's results. Call after a write to a finished workout's heart rate or sets. */
export function dropSessionHrr(userId: string): void { memo.drop(userId) }
