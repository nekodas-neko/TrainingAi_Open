// The baseline step of a workout: the AMRAP anchors it measured, copied into the session's periodization
// state. Run by the finish (`complete-workout-core.ts`) and, since #4581, by a set that lands in a baseline
// workout already finished (`log-exercise-core.ts`), so the order the phone's writes arrive in cannot decide
// whether a baseline completes.
import { isBusyError } from '@trainingai/shared/errors'

/**
 * Copy the AMRAP anchors this session already measured into `session_periodization.baseline1rm`.
 *
 * Keyed by session-exercise id, because the periodization signals look the baseline up that way —
 * the same keying `baseline/complete` uses for its prior-data path. `exercise_logs` carries the
 * exercise NAME, so the join is name → the program session's exercise id, which is also how the
 * prior-data path maps a personal record onto a session.
 *
 * `source: 'amrap'` distinguishes a measured anchor from a carried-over PR (`'existing'`) or a
 * number typed in the builder (`'estimate'`), so the prescription prompt can weigh them
 * differently. The tag already existed in `Baseline1rmEntry` and had no producer.
 *
 * The phase completes only when EVERY exercise in the session has an anchor. A lifter who logs
 * three of five keeps those three and stays in `baseline` — see `recordBaselineAnchors`.
 */
export async function recordBaselineAnchorsFrom(
  // Structural, not the Repository type: `packages/shared` must not depend on `lib/data`, and
  // naming only what this needs keeps the coupling visible.
  repo: {
    getSessionExercise1rms(userId: string, workoutSessionId: string): Promise<{ exerciseName: string; estimated1rm: number }[]>
    getActiveProgram(userId: string): Promise<{ sessions: { id: string; exercises: { id: string; exerciseName: string }[] }[] } | null>
    recordBaselineAnchors(
      userId: string, programSessionId: string,
      anchors: Record<string, { kg: number; source: 'amrap' }>, complete: boolean, keepStored?: boolean,
    ): Promise<unknown>
  },
  userId: string,
  programSessionId: string,
  workoutSessionId: string,
  // #4581: the stored state the caller already read (and refused to go on without), not a second read here:
  // this runs after the write is stored, where a lost read could only be swallowed.
  existing: { baseline1rm?: Record<string, unknown> } | null,
  // #4581: for a set that landed after its workout was finished. Only the exercises with NO anchor yet are
  // filled, and a stored anchor is never replaced: the copy that lands late can be an old one (a queued
  // resend, a duplicate push), and the anchor stored since may come from a newer workout. Decided by the
  // write itself, against the row as it is stored then, not against the state read earlier.
  keepStored = false,
): Promise<void> {
  const [logged, program] = await Promise.all([
    repo.getSessionExercise1rms(userId, workoutSessionId),
    repo.getActiveProgram(userId),
  ])
  const programSession = program?.sessions.find(ps => ps.id === programSessionId)
  if (!programSession || programSession.exercises.length === 0) return

  const byName = new Map(logged.map(l => [l.exerciseName, l.estimated1rm]))
  const anchors: Record<string, { kg: number; source: 'amrap' }> = {}
  for (const ex of programSession.exercises) {
    const kg = byName.get(ex.exerciseName)
    if (kg != null) anchors[ex.id] = { kg, source: 'amrap' }
  }
  if (Object.keys(anchors).length === 0) return

  // Complete against the SESSION's exercise list, not against what this workout logged: a lifter
  // who skipped one has an incomplete anchor even though everything they did log has an entry.
  // Counted over the merged map, so a second session can finish what the first started.
  const covered = new Set([...Object.keys(existing?.baseline1rm ?? {}), ...Object.keys(anchors)])
  const complete = programSession.exercises.every(ex => covered.has(ex.id))

  try {
    await (keepStored
      ? repo.recordBaselineAnchors(userId, programSessionId, anchors, complete, true)
      : repo.recordBaselineAnchors(userId, programSessionId, anchors, complete))
  } catch (err) {
    if (!complete || !isBusyError(err)) throw err
    // #4098: the completing write gave up on the lift-write lock (a check-in or a Coach apply held it past
    // the wait) and rolled back, anchors included. Keep what was measured: the partial write takes no lock
    // and stores the anchors without leaving `baseline`; the session read's self-heal completes the phase
    // from them (it keeps a measured anchor over a personal record). Not delayed or failed by it: this
    // whole function already runs after the workout is stored, fire-and-forget.
    await (keepStored
      ? repo.recordBaselineAnchors(userId, programSessionId, anchors, false, true)
      : repo.recordBaselineAnchors(userId, programSessionId, anchors, false))
  }
}
