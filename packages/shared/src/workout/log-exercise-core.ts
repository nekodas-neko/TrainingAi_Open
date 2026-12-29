// #3916. The data layer's outbox push (`pushMutations` in `lib/data/postgres/adapter.ts`) calls this
// with its own repository. It must not import `@/lib/data`, statically or through `import()`: the
// data layer reaching a module that reaches back into `@/lib/data` is the cycle that broke
// `/api/readiness-score` on the dev bundler (#3911), and
// `lib/health/__tests__/data-layer-readiness-cycle.test.ts` fails if one comes back.
import { isEarlyDeloadWeek } from '@trainingai/shared/phase-engine'
import { isNoProgramRow, NO_PROGRAM_PHASE } from './no-program'
import { isDeloadedForEstimate } from '../1rm';
import { oneRmImplausible } from '@trainingai/shared/validation/plausibility'
import { aestMidnight, toAestDay, todayInTz, normalizeDateParam, normalizeDateParamIso } from '@trainingai/shared/date-utils';
import { resolveSessionPhase, isStoredBaseline } from '@trainingai/shared/workout/read-session';
import { estimateOneRm, BW_REF, withPrescribedBars } from '@trainingai/shared/1rm';
import { computeIntensityPct } from '@trainingai/shared/workout/set-aggregates';
import { priceExerciseVolume } from '@trainingai/shared/workout/exercise-volume';
import { defaultUseFor1rm } from '@trainingai/shared/workout/default-use-for-1rm';
import { LostReadError } from '@trainingai/shared/errors';
import { isRetryableWriteError } from '@trainingai/shared/sync/retryable-error';
import { recordBaselineAnchorsFrom } from './baseline-anchors';
import type { ProgramPhaseType } from '@trainingai/shared/types/program';
import type { EditStamp } from '@trainingai/shared/sync/edited-at';
import type { WorkoutRepository } from '@/lib/data/repository';
import { logMayConsumeOneShot } from '@trainingai/shared/ai-periodization/lift-preference';

export { LogExercisePayloadSchema, LogExerciseUploadSchema } from './log-payload';
import type { LogExercisePayload } from './log-payload';
export type { LogExercisePayload } from './log-payload';

/**
 * The day a workout was trained, `yyyy-MM-dd` (#5195). A bare `localDate` says it (the native app). The web
 * app sends the date with a time, and its replay of a stranded set an ISO stamp, so there the workout's own
 * start is read in the person's timezone first. With no start, an ISO stamp is read there too, and any other
 * `localDate` gives the day written at its front. With no `localDate` at all, today.
 */
function trainedDay(p: { localDate?: string; workoutStartedAt?: number; setStartTimes?: (number | null)[] }, tz: string): string {
  const bare = p.localDate ? normalizeDateParamIso(p.localDate) : null;
  if (bare) return bare;
  const startedAt = p.workoutStartedAt ?? p.setStartTimes?.find((t): t is number => typeof t === 'number');
  if (startedAt != null) return toAestDay(new Date(startedAt), tz);
  const stamp = p.localDate?.includes('T') ? new Date(p.localDate) : null;
  if (stamp && !Number.isNaN(stamp.getTime())) return toAestDay(stamp, tz);
  return normalizeDateParamIso(p.localDate?.slice(0, 10) ?? '') ?? todayInTz(tz);
}

// PR gate: deload work is deliberately submaximal, so its 1RM estimate must
// never enter personal_records. Whole-session deloads were already excluded;
// a per-exercise deload excludes just that exercise — and unlike the session
// flag it has no baseline exception, since the exercise itself was cut.
export function shouldCountTowardPr(args: {
  estimated1rm: number
  isAnyDeload: boolean
  isBaseline: boolean
  exerciseDeloaded: boolean
}): boolean {
  if (args.estimated1rm <= 0) return false
  // Q-24 §7: weights and reps are each bounded, but the rep factor multiplies them — the
  // individually-legal 500 kg x 100 reps estimates a ~2,166 kg 1RM. Gate the RECORD, not the
  // log: the set still saves (rejecting it would lose real work over a bound we chose), but an
  // impossible value never reaches personal_records, where IfBetter would keep it forever.
  if (oneRmImplausible(args.estimated1rm)) return false
  if (args.exerciseDeloaded) return false
  return !args.isAnyDeload || args.isBaseline
}

/** #4188 item 4: how long after the log answers the one-off's second clear is tried. */
const ONE_SHOT_RETRY_DELAY_MS = 500;

export async function logExerciseWithRepo(
  repo: WorkoutRepository,
  userId: string,
  payload: LogExercisePayload,
  tz: string,
  // Issue 2721: the route omits it (a live write, stamped with server time); the outbox push passes
  // the payload's `editedAt`, and a copy older than the row's last decided edit is skipped.
  stamp: EditStamp = { kind: 'server' },
): Promise<{
  workoutSessionId: string;
  exerciseLogId: string;
  estimated1rm: number;
  target80: number;
  isPR: boolean;
  /** #4581: stored without the session's phase, because that read fails the same way every time (see the catch). */
  phaseReadSkipped?: boolean;
  /** Issue 2721: the server already holds a newer copy, so nothing was written. */
  superseded: boolean;
}> {
  const {
    sessionName, sessionId: payloadSessionId, workoutSessionId,
    exerciseLogId: clientExerciseLogId, setLogIds: clientSetLogIds,
    exercise, weights, reps,
    localDate, timeToCompleteSet, setTimes, restTimes,
    setStartTimes, setEndTimes, interExerciseRestSec, prepTimeSec,
    progressionStyle, plannedWeights, prescriptionBasisKg, styleName, styleId, muscleGroups, workoutStartedAt, warmupEndedAtMs,
    rpeValues, rpeSources, intensityMode, wasOverride, exerciseDeloaded, effort, setEfforts,
    noProgram,
  } = payload;

  // Issue 2721: a stale copy is decided before anything is written, so a superseded push leaves the
  // workout session (and its warm-up end) untouched as well as the log. `logExerciseAndSets` checks
  // again under its own lock, which covers a fix landing between this check and that write.
  if (stamp.kind === 'client' && clientExerciseLogId) {
    const kept = await repo.skipSupersededExerciseLogPush(userId, clientExerciseLogId, stamp);
    if (kept) {
      return { ...kept, exerciseLogId: clientExerciseLogId, isPR: false, superseded: true };
    }
  }

  // The payload's `sessionId` is stored as the workout's program session link and used to read
  // phase state, so it must name a session in one of the caller's own programs. Dropped to null
  // rather than refused, for the reason given at the `styleId` check below: this runs for queued
  // outbox pushes too, and a refusal would quarantine a whole logged workout over one link column.
  // #4581: the same ownership check, which also says what kind of program the session belongs to and whether
  // this workout's row is already stored. Both decide below whether the periodization read is made at all.
  const sessionContext = payloadSessionId && !noProgram
    ? await repo.getProgramSessionContext(userId, payloadSessionId, workoutSessionId)
    : null;
  const sessionId = payloadSessionId && sessionContext ? payloadSessionId : undefined;

  const norm = normalizeDateParam(localDate ?? todayInTz(tz));
  const rawDate = norm ?? todayInTz(tz).replace(/-/g, '/');
  // The day's sessions, read ahead of the periodization read only for a log with no workout id (#4581); the
  // session lookup below reuses them, so that path makes the same queries as before.
  let todaySessions: Awaited<ReturnType<typeof repo.getDayLog>> | undefined;
  const [y, m, d] = rawDate.split('/').map(Number);
  const startOfDay = aestMidnight(y, m, d, tz);
  /**
   * LA-21. The fallback here used to be local midnight outright, and it is where **7 of the owner's
   * 11 implausible sessions came from** — each recorded `started_at` at exactly 00:00 local and
   * `completed_at` between 08:53 and 14:05, so the session read as an 8-to-14-hour workout. Those
   * durations are now culled from statistics, which means a real workout currently contributes no
   * duration-derived number at all. Recording a plausible start is what makes it count again.
   *
   * The ladder is the same one `loggedAt` uses forty lines below, for the same reason: prefer the
   * timing the payload actually carries.
   *
   *   1. `workoutStartedAt` — the device's own session anchor, and what a normal submit sends.
   *   2. **the first set's start** — already in the payload (`setStartTimes`), and it is *inside* the
   *      session, so at worst it loses the warm-up rather than hours.
   *   3. `now`, but only when the log is for TODAY. Logging an exercise happens during the session,
   *      so `now` is inside it.
   *   4. midnight, for a back-dated log, where we genuinely do not know — and the cull is then the
   *      honest outcome rather than a fabricated span.
   *
   * **Why the fallback fires at all:** `workout-screen.tsx` sends `workoutStartMs ?? undefined`, and
   * the store's abandoned-session guard sets `workoutStartMs` to null. So the guard that protects
   * against a days-old session is itself what leaves the next log with no anchor.
   */
  const firstSetStartMs = setStartTimes?.find((t): t is number => typeof t === 'number');
  const isForToday = rawDate === todayInTz(tz).replace(/-/g, '/');
  const sessionStart = workoutStartedAt ? new Date(workoutStartedAt)
    : firstSetStartMs != null ? new Date(firstSetStartMs)
    : isForToday ? new Date()
    : startOfDay;

  /** #4581: the phase read failed for a reason that does not pass, so the set was stored without it (reported by the caller). */
  let phaseReadSkipped = false;

  // Resolve phase context for automatic-mode programs
  let currentPhaseId: string | undefined;
  let currentPhaseType: ProgramPhaseType | undefined;
  let sessionIsEarlyDeload = false;

  // #5102: an empty workout takes nothing from a program, even one active by the time it uploads.
  const activeWithPhases = noProgram ? null : await repo.getActiveProgramWithPhases(userId);
  const activeProgram = noProgram ? null : activeWithPhases?.program ?? await repo.getActiveProgram(userId);
  // #5202: a workout held on the phone can arrive after its program was deleted or another one switched on.
  // Its phase and early week come from its own program, never from the one in use at upload time.
  const ownProgramId = sessionContext?.programId;
  const late = ownProgramId && ownProgramId !== activeProgram?.id
    ? await repo.getProgramForLateLog(userId, ownProgramId) : null;
  const program = late?.program ?? activeProgram;
  const programWithPhases = !late ? activeWithPhases
    : late.program.phaseMode === 'automatic' && late.program.startedAt ? late : null;
  if (noProgram) {
    currentPhaseType = NO_PROGRAM_PHASE as ProgramPhaseType;
  } else if (programWithPhases) {
    const { program: activeProg, phases: phaseList } = programWithPhases;
    // #5195: the day the workout was trained, not the day it arrived (a held upload crosses midnight). Where
    // the program stands in its phases is counted below, from the workouts trained before this one.
    const workoutDay = trainedDay(payload, tz);
    if (phaseList.length > 0) {
      // #5202: and from the workouts trained before this one only, so one held on the phone does not take the
      // phase that workouts trained after it, and uploaded first, have moved the program to.
      const sessionCounts = await repo.countAllSessionsSinceStart(userId, activeProg.id, { includeDeleted: !!late, before: sessionStart });
      // Keyed by program-session id (WK-15). Prefer the payload's program-session id; fall
      // back to resolving the session name against the active program for older clients that
      // send only a name.
      const resolvedSessionId = sessionId
        ?? activeProg.sessions.find(x => x.name.toLowerCase() === sessionName.toLowerCase())?.id;
      const thisSessionCount = resolvedSessionId ? (sessionCounts.get(resolvedSessionId) ?? 0) : 0;
      // The one phase resolution the screen, the card and the Coach share (#4114): the phase and its type.
      const { phaseStatus } = resolveSessionPhase({
        program: activeProg, todayStr: workoutDay, allPhases: phaseList, thisSessionCount, periodization: null,
      });
      if (phaseStatus) {
        currentPhaseId = phaseStatus.phase.id;
        currentPhaseType = phaseStatus.phase.phaseType;
        // #5186: only a confirmed early week. `isDeloadActive` is also true for the phase's own deload, and a
        // workout marked early is left out of the cycle count, so the program never left that phase. The
        // phase's own deload is stored as `phaseType`.
        sessionIsEarlyDeload = isEarlyDeloadWeek(activeProg, workoutDay);
      }
      // #4097's rule for what was trained, one way only: 'deload' is the person's own choice. 'full' says
      // nothing here, because the native app sends it for an automatic program's lighter rows too (they come
      // from the phase's style, not from a per-exercise deload), so it must not undo the phase or the week.
      if (intensityMode === 'deload') currentPhaseType = 'deload';
    }
  } else if (program?.phaseMode === 'ai_dynamic' && sessionId && sessionContext?.phaseMode === 'ai_dynamic') {
    // getActiveProgramWithPhases only resolves for 'automatic' programs, so it's always null
    // here for ai_dynamic — their deload state lives in session_periodization instead. Without
    // this, a card-initiated deload session never sets currentPhaseType, so
    // shouldCountTowardPr's isAnyDeload gate never fires and a deload set can mint a PR off a
    // deliberately submaximal load.
    // #4581: a read that fails REFUSES the write; it is not read as "no state". The answer decides the
    // session's stored phase (`phase_type`, the estimate formula, whether adherence counts the sets), and the
    // session row it is stamped on is read back by every later set of the workout, so a baseline week stored as
    // a normal one by one dropped connection could never be corrected by the retry. Thrown before anything is
    // written; the outbox holds the set on the phone and sends it again. A log that says it was a deload never
    // uses the state (below), so it is not read, and cannot be refused for it.
    //
    // #4581 (round 1): and it is read only when this write decides the phase. When the workout's session row is
    // already stored (every exercise after the first, a re-sync), `ensureWorkoutSession` hands back the stored
    // phase and the answer read here is thrown away, so a lost read could only have refused a set it did not
    // need. The same when the day log already holds an open session of this name (the branch with no workout
    // id). Whether the PROGRAM is AI-planned is decided from the session's own program (above), not from the
    // person's active one.
    let periodizationState: Awaited<ReturnType<typeof repo.getSessionPeriodization>> = null;
    let storedRowDecides = workoutSessionId ? sessionContext.workoutSessionExists : false;
    if (!workoutSessionId) {
      todaySessions = await repo.getDayLog(userId, rawDate, tz);
      storedRowDecides = todaySessions.some(ws => ws.sessionName === sessionName && !ws.completedAt && !isNoProgramRow(ws));
    }
    if (intensityMode !== 'deload' && !storedRowDecides) {
      try {
        periodizationState = await repo.getSessionPeriodization(userId, sessionId);
      } catch (err) {
        // A read lost for a reason that passes (a dropped connection, a timeout) refuses the write: the
        // phone holds it and the retry stores it right. A read that fails the same way every time (a missing
        // column after a bad deploy, a code bug) would be refused five times and set aside, and a set the
        // server never stores is worse than one stored under the wrong phase (what this write did before
        // #4581, for that case): it is stored without the state and reported, so a person's work is never
        // lost to a fault the retry cannot fix.
        if (isRetryableWriteError(err)) throw new LostReadError('The session phase', err);
        phaseReadSkipped = true;
      }
    }
    // #3877: a session the lifter overrode to full weight is not a deload, whatever the phase. It
    // used to be recorded as one, so every exercise of it stored an estimate of 0 and could set no
    // record (production, 26 Oct). Decided here, where the workout session's phase type is first
    // written; a session already stored keeps its type (read back below), so past rows are as they were.
    // Only native sends `'full'`: the WebView sends `intensityMode` only for a deload and omits it for
    // full weight, and an outbox replay carries null. So anything but an explicit deload counts as full.
    const overriddenToFull = wasOverride === true && intensityMode !== 'deload';
    // #4097: what was TRAINED decides what is recorded. A Preview workout uploads at its finish, so the stored
    // phase may have moved since it was started (a full workout uploaded after the program entered a deload
    // was stored as one: 1RM 0, no record, counted as a deload session; a deload uploaded after the phase left
    // it stored no phase at all). When the upload says how it was trained ('full' or 'deload'; native sends
    // both, the WebView sends only 'deload'), that is the answer; without it (an older build, an outbox
    // replay) the stored phase decides, exactly as before.
    const trainedAsDeload = intensityMode === 'deload'
      || (intensityMode !== 'full' && periodizationState?.phase === 'deload' && !overriddenToFull);
    if (trainedAsDeload) {
      currentPhaseType = 'deload';
    } else if (isStoredBaseline(periodizationState)) {
      // TN-75: the same test `workout-data` uses for `isAiDynamicBaseline`, so the server agrees
      // with the screen that this is a calibration session. It is stored as the session's
      // `phase_type`, which is the marker adherence reads need to exclude calibration sets (they
      // carry no per-set plan by design). It also sends the estimate through the AMRAP formula the
      // client already used; measured on the 09-07→09-12 round, that moves 5 of 20 loaded logs by
      // one 0.25 kg rounding step and leaves the rest identical.
      currentPhaseType = 'baseline';
    }
  }

  const exerciseType = await repo.getExerciseType(exercise);

  let effectiveWeights = weights;
  if (exerciseType === 'bodyweight') {
    // Reps are the load: use a fixed reference weight instead of real body weight so
    // the estimate tracks reps + added load only, never the lifter's weigh-ins.
    effectiveWeights = weights.map(w => Math.max(1, BW_REF + w));
  }

  // #4581 (round 2): a set that lands in a baseline workout ALREADY FINISHED missed the finish's baseline step,
  // which copied only the anchors stored by then. It happens when the phone's writes arrive out of order: the
  // first set held by a lost read (above) or by a dropped request, a later set and the finish sent straight
  // through, the first set sent again afterwards. Nothing ran the step again, so one anchor stayed missing and
  // the person had to train another baseline session. The step is run again after this set is stored (below),
  // with the state read here, BEFORE anything is written, for the same reason as the read above: lost for a
  // reason that passes, the set is refused with nothing stored and the resend does all of it; failing the same
  // way every time, the set is stored without the step and reported. A set that arrives in order never reads
  // this (its workout is not finished yet).
  let lateBaselineState: Awaited<ReturnType<typeof repo.getSessionPeriodization>> = null;
  if (sessionId && workoutSessionId && sessionContext?.phaseMode === 'ai_dynamic' && sessionContext.workoutFinishedInBaseline) {
    try {
      lateBaselineState = await repo.getSessionPeriodization(userId, sessionId);
    } catch (err) {
      if (isRetryableWriteError(err)) throw new LostReadError('The session phase', err);
      phaseReadSkipped = true;
    }
  }

  let wsId = workoutSessionId;
  if (wsId) {
    const ensured = await repo.ensureWorkoutSession(
      userId, wsId, sessionId, sessionName, sessionStart,
      currentPhaseId, currentPhaseType, sessionIsEarlyDeload,
      intensityMode ?? null, wasOverride ?? false,
    );
    if (!ensured.wasInserted) {
      currentPhaseId = ensured.phaseId;
      currentPhaseType = ensured.phaseType;
      sessionIsEarlyDeload = ensured.isEarlyDeload;
    }
  } else {
    todaySessions ??= await repo.getDayLog(userId, rawDate, tz);
    const existing = todaySessions.find(ws => ws.sessionName === sessionName && !ws.completedAt
      && isNoProgramRow(ws) === !!noProgram);
    if (existing) {
      wsId = existing.id;
      currentPhaseId = existing.phaseId;
      currentPhaseType = existing.phaseType;
      sessionIsEarlyDeload = existing.isEarlyDeload;
    } else {
      const ws = await repo.createWorkoutSession(
        userId, sessionId, sessionName, sessionStart,
        currentPhaseId, currentPhaseType, sessionIsEarlyDeload,
        intensityMode ?? null, wasOverride ?? false,
      );
      wsId = ws.id;
    }
  }

  if (warmupEndedAtMs) {
    await repo.setWorkoutSessionWarmupEnd(userId, wsId, new Date(warmupEndedAtMs))
  }

  const isBaseline = currentPhaseType === 'baseline';
  const isAnyDeload = currentPhaseType === 'deload' || sessionIsEarlyDeload;
  /** The one predicate that decides whether this exercise's 1RM is estimated at all — named once so
   *  the estimate and the stored provenance cannot disagree, which is exactly how Q-298 arose. */
  const deloadedForEstimate = isDeloadedForEstimate({ exerciseDeloaded, isAnyDeload, isBaseline });
  // Mirrors shouldCountTowardPr's gate below: a deliberately submaximal set — whether from a
  // static program's deload phase (isAnyDeload) or an AI per-exercise/whole-session deload
  // (exerciseDeloaded) — must never feed the 1RM estimate itself, not just be excluded from
  // becoming a new PR (Q-115). Baseline is the same carve-out as the PR gate: a baseline test
  // is a genuine max-effort attempt even during an otherwise-active deload window.
  const lastSetEndMs = setEndTimes?.filter((t): t is number => typeof t === 'number').at(-1);
  const loggedAt = lastSetEndMs != null ? new Date(lastSetEndMs)
    : workoutStartedAt != null ? new Date(workoutStartedAt)
    : new Date();
  const hasBars = exerciseType !== 'bodyweight' && !deloadedForEstimate && (plannedWeights?.some(w => w != null) ?? false);
  const basisKg = !hasBars ? null : prescriptionBasisKg ?? await repo.getPrescriptionBasisBefore(userId, exercise, loggedAt, clientExerciseLogId);
  const { estimated1rm, target80 } = estimateOneRm(
    weights.map((w, i) => ({ weightKg: w, reps: reps[i] ?? 0 })),
    { exerciseType, style: withPrescribedBars(progressionStyle, plannedWeights, basisKg), isBaseline, deloaded: deloadedForEstimate },
  );

  // Volume must be priced at what the lifter actually moved. A bodyweight set logs weight 0, so
  // computing volume from the raw weights recorded ZERO work for real reps (finding Q-13) — while
  // the same sets were simultaneously scored at 82-88% intensity off `effectiveWeights`. Body
  // weight comes from the most recent weigh-in at or before this session, never BW_REF: that
  // constant exists to keep the 1RM off the scales and would put ~100 kg on every rep here.
  const { volume, avgReps } = await priceExerciseVolume(repo, {
    userId, exerciseName: exercise, exerciseType, weights, reps, loggedDate: rawDate,
  });

  const setData = weights.map((w, i) => {
    const r = reps[i] ?? reps[reps.length - 1];
    return {
      setNumber: i + 1,
      weightKg: w,
      reps: r,
      setTimeSec: setTimes?.[i],
      restTimeSec: restTimes?.[i],
      intensityPct: computeIntensityPct(effectiveWeights[i], estimated1rm) ?? undefined,
      useFor1rm: progressionStyle?.[i]?.useFor1rm ?? defaultUseFor1rm(reps, i),
      setStartMs: setStartTimes?.[i],
      setEndMs: setEndTimes?.[i],
      rpe: rpeValues?.[i],
      // #2450: a source with no RPE beside it would describe nothing, so it is dropped.
      rpeSource: rpeValues?.[i] != null ? (rpeSources?.[i] ?? undefined) : undefined,
      // #4159: the set's own answer, from the validated pair. Absent writes nothing over a stored one.
      effortVsPlan: setEfforts?.[i]?.vsPlan,
      effortSource: setEfforts?.[i]?.source,
      // Q-14: a bodyweight movement is never prescribed a %1RM — resolveBodyweightStyle turns the
      // style's pct into a rep target instead. Storing that pct here put it alongside a
      // BW_REF-relative intensity_pct on a different basis, so every bodyweight set recorded a
      // phantom 14-18 pp overshoot. The rep target is the prescription that was actually delivered.
      plannedPct:     exerciseType === 'bodyweight' ? undefined : (progressionStyle?.[i]?.pct ?? undefined),
      plannedReps:    progressionStyle?.[i]?.reps ?? undefined,
      plannedRestSec: progressionStyle?.[i]?.restSec ?? undefined,
      // #2445: a bodyweight bar is never prescribed (the prescription route returns null for one),
      // so a stray value there is dropped rather than stored as a load target. Same reasoning as
      // planned_pct above.
      plannedWeightKg: exerciseType === 'bodyweight' ? undefined : (plannedWeights?.[i] ?? undefined),
    };
  });

  // E1-2: stamp the exercise at its real completion time, not server-receive time.
  // An outbox replay days later would otherwise date the log to sync day, corrupting
  // 1RM history/trend ordering (`ORDER BY loggedAt`) and PR tiebreaks. Prefer the
  // last set's end, then the workout start; fall back to now only when the payload
  // carries no timing at all (never true for a normal client submit).


  // RV-32: `exercise_logs.style_id` is a client-supplied FK into a strictly user-scoped table, and
  // it arrived here unchecked on both the web route and the outbox's `pushMutations` branch — this
  // function is the one place that covers both.
  //
  // **Dropped to null rather than refused**, unlike the two program-config paths, and the difference
  // is deliberate: a refusal here is a 4xx on a queued mutation, which the outbox quarantines as a
  // poison pill — so a foreign style id would cost the user a whole logged workout over a metadata
  // column. Losing the style reference is the smaller loss by a wide margin. The config paths refuse
  // instead because the user is editing interactively and can see and fix the rejection.
  const ownedStyleId = styleId != null && !(await repo.progressionStyleIdsOwned(userId, [styleId]))
    ? null
    : styleId

  const logged = await repo.logExerciseAndSets(userId, {
    workoutSessionId: wsId,
    exerciseLogId: clientExerciseLogId,
    exerciseName: exercise,
    styleId: ownedStyleId ?? undefined,
    styleName: styleName,
    estimated1rm,
    target80,
    volume,
    avgReps,
    timeToComplete: timeToCompleteSet,
    muscleGroups: (muscleGroups ?? []).map(mg => mg.toLowerCase()),
    loggedAt,
    interExerciseRestSec: interExerciseRestSec ?? undefined,
    prepTimeSec: prepTimeSec ?? undefined,
    // Q-298: record the predicate that ACTUALLY zeroed the estimate, not just the AI flag.
    //
    // The `deloaded:` argument above is `exerciseDeloaded === true || (isAnyDeload && !isBaseline)`,
    // so a phase-level deload zeroes the 1RM — and this line used to store `exerciseDeloaded ?? false`,
    // leaving the row saying `exercise_deloaded = false` about work the app had just declined to
    // estimate. The row did not describe what happened to it.
    //
    // Deliberately NOT changed: the `exerciseDeloaded` passed to `shouldCountTowardPr` below, which
    // takes `isAnyDeload` separately and already gates on it. This changes what is STORED, not what
    // is decided, so no PR behaviour moves.
    exerciseDeloaded: deloadedForEstimate,
    // #3745: stored only, read by nothing yet. Absent (an older build) writes nothing over a stored one.
    effortVsPlan: effort?.vsPlan ?? null,
    effortSource: effort?.source ?? null,
  }, setData.map((s, i) => ({ ...s, id: clientSetLogIds?.[i] })), stamp);
  const superseded = logged.superseded === true;
  // #4316: a replay under an exercise log the person deleted. It stores nothing, so it mints no record.
  const deleted = logged.deleted === true;

  let isPR = false;
  // A superseded copy was not written, so its estimate must not reach personal_records either: a
  // stale lbs-as-kg log would otherwise re-mint the record the fix just corrected.
  if (!superseded && !deleted && shouldCountTowardPr({
    estimated1rm,
    isAnyDeload,
    isBaseline,
    exerciseDeloaded: exerciseDeloaded ?? false,
  })) {
    // #3671: dated by the set, not the upload, so a workout synced after midnight keeps its day.
    // #4021: pass the log's id so the step writes under the log's current name if a rename moved it.
    isPR = await repo.upsertPersonalRecordIfBetter(userId, exercise, estimated1rm, loggedAt, logged.exerciseLog.id);
  }

  // #3896: a log of a plan that carried the lift's one-shot ("lighter / heavier next time", ±1 set)
  // consumes it. The plan records the one-shot's write time (`liftPreference.oneShotSetAt`) and the
  // client echoes it in the payload; the conditional write clears the row only if it still holds that
  // exact value, so a log of an older plan, of another session, or of a stale queue entry leaves a
  // one-shot it never carried alone, and a forged value matches nothing (it is compared, never stored).
  // A deload or baseline log never carried it, and a re-push of a stored log is not a new one.
  // Best-effort: the log is already saved, and a failed clear leaves the one-shot for the next log
  // (or for its expiry) rather than losing the workout.
  const servedOneShotAt = payload.liftOneShotSetAt ? new Date(payload.liftOneShotSetAt) : null
  if (!superseded && servedOneShotAt && !Number.isNaN(servedOneShotAt.getTime()) && logMayConsumeOneShot({
    isNewLog: logged.inserted === true, deloaded: deloadedForEstimate, baseline: isBaseline,
  })) {
    await (async () => repo.consumeLiftOneShot(userId, exercise, servedOneShotAt))()
      .catch(err => {
        console.error('[log-exercise] one-shot clear failed, trying once more after the log answers:', err);
        // #4188 item 4: the clear can wait ~4 s behind a long lift-lock holder and then give up. Rather
        // than make the person wait twice, one more try runs after this function returns; the write is
        // conditional on the one-off's own timestamp, so a repeat that finds it already cleared (or
        // replaced) changes nothing. A second failure leaves it for the next log or its expiry.
        // It starts after a pause, not in this catch: run in-line it would meet the same lock holder.
        setTimeout(() => {
          void (async () => repo.consumeLiftOneShot(userId, exercise, servedOneShotAt))()
            .catch(err2 => console.error('[log-exercise] one-shot clear failed again (left for the next log):', err2));
        }, ONE_SHOT_RETRY_DELAY_MS);
      });
  }

  // #4581 (round 2): the baseline step the finish ran without this set (see where the state is read, above).
  // The same step, from the same stored estimates, so a workout whose sets arrived late ends where one whose
  // sets arrived in order does; it writes nothing once the baseline is complete. It only FILLS: an exercise
  // that already has an anchor keeps it, because the copy landing now may be an old one (a queued resend, a
  // duplicate push) and the stored anchor may come from a newer workout. A failure that passes is
  // thrown, so the phone sends the set again (it is stored once) and the step runs then; any other failure
  // is logged and left, as at the finish.
  if (sessionId && lateBaselineState?.phase === 'baseline' && !lateBaselineState.baselineComplete) {
    try {
      await recordBaselineAnchorsFrom(repo, userId, sessionId, wsId, lateBaselineState, true);
    } catch (err) {
      if (isRetryableWriteError(err)) throw err;
      console.error('[log-exercise] baseline anchor write for a late set failed (the set is stored):', err);
    }
  }

  return {
    workoutSessionId: wsId,
    exerciseLogId: logged.exerciseLog.id,
    estimated1rm,
    target80,
    isPR,
    superseded,
    ...(phaseReadSkipped ? { phaseReadSkipped } : {}),
  };
}
