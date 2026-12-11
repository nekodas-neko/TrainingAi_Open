// #3916. The data layer's outbox push (`pushMutations` in `lib/data/postgres/adapter.ts`) calls this
// with its own repository. It must not import `@/lib/data`, statically or through `import()`: the
// data layer reaching a module that reaches back into `@/lib/data` is the cycle that broke
// `/api/readiness-score` on the dev bundler (#3911), and
// `lib/health/__tests__/data-layer-readiness-cycle.test.ts` fails if one comes back.
import type { WorkoutRepository } from '@/lib/data/repository'
import { isBusyError, LostReadError } from '@trainingai/shared/errors'
import { isRetryableWriteError } from '@trainingai/shared/sync/retryable-error'
export { CompleteWorkoutPayloadSchema } from './complete-payload'
import type { CompleteWorkoutPayload } from './complete-payload'
export type { CompleteWorkoutPayload } from './complete-payload'

/** How far ahead of server time a phone's clock may be before its timestamp is unusable. */
export const COMPLETED_AT_FUTURE_TOLERANCE_MS = 60 * 60_000

/**
 * `completedAtMs` is the phone's own clock and was accepted unbounded and uncompared (Q-24 §7): a
 * value below `startedAt` gives every downstream duration a negative length, and one outside the
 * Date range reaches the driver as Invalid Date.
 *
 * Reconciled rather than rejected. A 400 here would quarantine the outbox mutation and the workout
 * would simply never be marked complete — losing a real session over a bad clock reading. When the
 * client timestamp is unusable the server falls back to its own time, exactly as it already does
 * when `completedAtMs` is absent.
 *
 * An offline replay days later still keeps its own timestamp: it is after `startedAt` and not in
 * the future, so nothing about it is unusable.
 */
export function resolveCompletedAt(
  completedAtMs: number | undefined,
  startedAt: Date,
  now: Date = new Date(),
): Date {
  if (completedAtMs == null || !Number.isFinite(completedAtMs)) return now
  if (completedAtMs < startedAt.getTime()) return now
  if (completedAtMs > now.getTime() + COMPLETED_AT_FUTURE_TOLERANCE_MS) return now
  return new Date(completedAtMs)
}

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
async function recordBaselineAnchorsFrom(
  // Structural, not the Repository type: `packages/shared` must not depend on `lib/data`, and
  // naming only what this needs keeps the coupling visible.
  repo: {
    getSessionExercise1rms(userId: string, workoutSessionId: string): Promise<{ exerciseName: string; estimated1rm: number }[]>
    getActiveProgram(userId: string): Promise<{ sessions: { id: string; exercises: { id: string; exerciseName: string }[] }[] } | null>
    recordBaselineAnchors(
      userId: string, programSessionId: string,
      anchors: Record<string, { kg: number; source: 'amrap' }>, complete: boolean,
    ): Promise<unknown>
  },
  userId: string,
  programSessionId: string,
  workoutSessionId: string,
  // #4581: the stored state the completion already read (and refused to go on without), not a second read
  // here: this runs after the workout is stored, where a lost read could only be swallowed.
  existing: { baseline1rm?: Record<string, unknown> } | null,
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
    await repo.recordBaselineAnchors(userId, programSessionId, anchors, complete)
  } catch (err) {
    if (!complete || !isBusyError(err)) throw err
    // #4098: the completing write gave up on the lift-write lock (a check-in or a Coach apply held it past
    // the wait) and rolled back, anchors included. Keep what was measured: the partial write takes no lock
    // and stores the anchors without leaving `baseline`; the session read's self-heal completes the phase
    // from them (it keeps a measured anchor over a personal record). Not delayed or failed by it: this
    // whole function already runs after the workout is stored, fire-and-forget.
    await repo.recordBaselineAnchors(userId, programSessionId, anchors, false)
  }
}

// Shared by the web route (app/api/complete-workout) and the offline outbox
// replay (pushMutations' complete_workout branch) so the two paths can't drift.
// Idempotent: a retried/replayed completion (network retry, or an outbox
// mutation re-pushed after its response was lost) must not re-consume the
// prescription or double-increment the sessions_in_phase stored counter.
//
// Q-473 — that idempotence is the guarded UPDATE's, not this function's. It used to be decided
// from the read above the write, which holds for a *sequential* replay and fails for a
// simultaneous one: four concurrent completions of one session all read `completedAt = null`,
// all believed they were first, and `sessions_in_phase` advanced up to three times off a single
// workout (measured in 4 of 5 trials). The counter drives phase progression, so over-counting
// moves the lifter into the next phase — and into a deload — early, off sessions never trained.
// `completeWorkoutSession` carries `isNull(completed_at)` in its WHERE, so the database already
// picks exactly one winner; all that was missing was reading which one that is.
export async function completeWorkoutWithRepo(
  repo: WorkoutRepository,
  userId: string,
  payload: CompleteWorkoutPayload,
): Promise<{ alreadyCompleted: boolean; programSessionId: string | null; periodizationReadSkipped?: boolean }> {
  const { workoutSessionId, completedAtMs, pausedSec } = payload

  const existing = await repo.getWorkoutSessionById(userId, workoutSessionId)
  if (!existing) {
    throw new Error(`completeWorkoutFromPayload: session ${workoutSessionId} not owned by user ${userId}`)
  }

  // #4581: what the finish stores depends on the session's periodization state (the baseline hop, whether the
  // workout ran under a plan). It is read BEFORE the completion is stamped, and a read lost for a reason that
  // passes refuses the finish with nothing stored: the retry then finds the workout open and does all of it.
  // Read after the stamp, a refusal would leave the workout completed with none of its counters, and the retry
  // would take it for already done. Not read for a workout already completed (nothing below runs for it) or one
  // with no program session. A read that fails the same way every time is not refused (it would be set aside
  // after five tries and the workout never finished on the server): the finish goes on without the state, as
  // it did before, and says so. So does a workout of a program that is not `ai_dynamic`, which has no such
  // state to lose; the program is the WORKOUT's own, not the person's active one. If that program cannot be
  // looked up either, its kind is unknown and the finish is refused (held, never half stored).
  const programSessionId = await repo.getWorkoutSessionProgramSessionId(userId, workoutSessionId)
  let periodizationState: Awaited<ReturnType<typeof repo.getSessionPeriodization>> = null
  let periodizationReadSkipped = false
  if (programSessionId && existing.completedAt == null) {
    try {
      periodizationState = await repo.getSessionPeriodization(userId, programSessionId)
    } catch (err) {
      if (!isRetryableWriteError(err)) {
        periodizationReadSkipped = true
      } else {
        let aiDynamic = true
        try {
          const context = await repo.getProgramSessionContext(userId, programSessionId)
          aiDynamic = context?.phaseMode === 'ai_dynamic'
        } catch { /* the program is unreadable too: refuse below */ }
        if (aiDynamic) throw new LostReadError('The session periodization', err)
      }
    }
  }

  const completedAt = resolveCompletedAt(completedAtMs, existing.startedAt)
  // The phone's pause total can't exceed the span it sits in; a longer one is a bad clock reading,
  // and is cut to the span rather than refused, as `completedAtMs` above is (#3266).
  const spanSec = Math.max(0, Math.floor((completedAt.getTime() - existing.startedAt.getTime()) / 1000))
  const paused: [number] | [] = pausedSec === undefined ? [] : [Math.min(pausedSec, spanSec)]
  // #4119: the plan phase the app says it trained goes into the same statement that stamps the completion (the
  // schema already read an unknown value as absent), so every counter below and after reads it as stored.
  const stamped = payload.planPhase
    ? await repo.completeWorkoutSession(workoutSessionId, userId, completedAt, paused[0], payload.planPhase)
    : await repo.completeWorkoutSession(workoutSessionId, userId, completedAt, ...paused)
  const alreadyCompleted = !stamped

  if (programSessionId && !alreadyCompleted) {
    // Read the prescription status before overwriting it to 'consumed' below, so the
    // rep-completion signal chain (lib/ai-periodization/signals.ts) knows whether this
    // session actually ran under a prescription — an advisory signal, must never fail
    // completion.
    // #4097: a Preview workout is uploaded only at its finish, so the stored plan may no longer be the one it
    // was trained on: voided by another type's phase move (no plan, status 'consumed'), or replaced by a plan
    // made after Start. The phone says which plan it trained (`planGeneratedAt`) and the phase it was made for
    // (`planPhase`); what follows from the identity:
    //  - `last_session_ran_prescription` (the rep-completion read of the next plan, signals.ts): true when a
    //    plan was trained whatever is stored now; false when the phone says it trained none (explicit null:
    //    the program as written, even if a plan was stored mid-workout); read from the stored status only
    //    when the phone says nothing (an older build).
    //  - the phase the workout belongs to, for the count: `planPhase` as the phone sent it, stored on the
    //    workout at the finish above (`workout_sessions.plan_phase`; NULL when it did not say). It is not
    //    derived from the stored plan: that guessed, and the counters read only what is stored.
    //  - the stored plan, whichever one it is, is still spent: a session of this type has just been trained,
    //    and a plan made before it finished was made without it. The next open makes a new one.
    // Everything else a finish records (the sets' planned reps, weights and %, the 1RM) comes from the
    // numbers the phone sent per set, never from the stored plan.
    const sentIdentity = payload.planGeneratedAt
    const trainedPlanAt = typeof sentIdentity === 'string' ? new Date(sentIdentity) : null
    const trainedAServedPlan = trainedPlanAt != null && !Number.isNaN(trainedPlanAt.getTime()) &&
      trainedPlanAt.getTime() <= completedAt.getTime() + COMPLETED_AT_FUTURE_TOLERANCE_MS
    const legacyRanPrescription =
      periodizationState?.prescriptionStatus === 'accepted' ||
      periodizationState?.prescriptionStatus === 'auto_applied' ||
      (periodizationState?.prescriptionStatus === 'pending' && periodizationState?.prescription != null)
    const ranPrescription = sentIdentity === null ? false : trainedAServedPlan || legacyRanPrescription
    repo.setLastSessionRanPrescription(userId, programSessionId, ranPrescription, existing.startedAt).catch(() => {})

    await repo.updatePrescriptionStatus(userId, programSessionId, 'consumed')
    repo.incrementSessionsInPhase(userId, programSessionId, workoutSessionId).catch(e =>
      console.error('incrementSessionsInPhase failed (advisory, workout completion unaffected):', e)
    )

    // BF-131 — the baseline hop. Completion WAS wired and wrote the wrong field: the counter moved,
    // `baseline_complete` never did, and the only exit from `baseline` was the "Use prior data"
    // button — the one path that discards the baseline session. The owner ran both AMRAP sessions
    // exactly as the banner instructs and the screen still read "baseline needed".
    //
    // The 1RM is NOT recomputed here. The workout screen already ran the AMRAP estimator and
    // persisted the result to `exercise_logs.estimated_1rm`; this reads it back. Same posture as
    // the increment above — advisory, fire-and-forget, because a completion must never fail on a
    // periodization write, which means the flag may lag a completion and the screen has to tolerate
    // that.
    if (periodizationState?.phase === 'baseline' && !periodizationState.baselineComplete) {
      recordBaselineAnchorsFrom(repo, userId, programSessionId, workoutSessionId, periodizationState).catch(e =>
        console.error('baseline anchor write failed (advisory, workout completion unaffected):', e)
      )
    }

    // The next prescription for this session is generated on demand when it is next opened
    // (isAiPrescriptionPending, keyed on prescriptionStatus === 'consumed'), not eagerly here —
    // see app/api/complete-workout/route.ts for why.
  }

  return { alreadyCompleted, programSessionId, ...(periodizationReadSkipped ? { periodizationReadSkipped } : {}) }
}
