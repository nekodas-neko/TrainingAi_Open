import { readPlanningLogs, readPlanningRecords } from '@trainingai/shared/workout/planning-reads'
import { READ } from '@trainingai/shared/health/read-names';
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { getRepository } from "@/lib/data";
import { NO_PHASE_STATE } from "@/lib/data/repository";
import { todayInTz, startOfWeekInTz, DEFAULT_TZ } from "@trainingai/shared/date-utils";
import { prescriptionDrivesLoad } from "@trainingai/shared/ai-periodization/apply-prescription";
import { reevaluateStoredPlanForToday } from "@trainingai/shared/ai-periodization/reevaluate-for-today";
import { normalizeStoredPrescription } from "@trainingai/shared/ai-periodization/reconcile-prescription";
import { isAiPrescriptionPending } from "@trainingai/shared/ai-periodization/prescription-pending";
import { programDeloadProbe, readProgramDeloadCheck, readProgramWeekCheck } from "@trainingai/shared/ai-periodization/program-phase";
import type { AiPrescription, PeriodizationPhase } from "@trainingai/shared/types/ai-periodization";
import {
  buildWorkoutExercises,
  type WorkoutExercise,
  type PhaseStatus,
  type PerSessionPhaseStatus,
} from "@trainingai/shared/workout/session-data";
import { reportServerError } from "@/lib/observability";
import { rateLimit } from "@/lib/rate-limit";
import { estimateProgramSessionMin } from "@trainingai/shared/workout/program-session-duration";
import { generatePrescriptionForSession } from "@trainingai/shared/ai-periodization/generate-prescription";
import { fitStoredPlanToCheckinBudget } from "@trainingai/shared/ai-periodization/checkin-plan-budget";
import { adoptPendingAiPlan } from "@trainingai/shared/ai-periodization/pending-plan-adoption";
import { isSessionUnderWay, sessionUnderWayCheck } from "@trainingai/shared/ai-periodization/session-under-way";
import { slotHoldsPlan } from "@trainingai/shared/ai-periodization/plan-status";
import { regeneratePrescriptionInBackground as regeneratePrescriptionSingleFlight } from "@trainingai/shared/ai-periodization/regenerate-in-background";
import { loadLiftPreferences } from "@trainingai/shared/ai-periodization/lift-preference-read";
import { completedDay } from "@trainingai/shared/ai-periodization/last-trained";
import { lostReads } from "@/lib/degraded-reads";
import { readSessionFromStoredState, resolveSessionPhase, withProgramWeek } from "@trainingai/shared/workout/read-session";
import { withNoStore } from '@/lib/api/no-store'
import { programPhaseCounts, upNextProgramSession } from '@trainingai/shared/workout/program-phase-now'
import { logError } from '@/lib/observability/log-error'
import { phaseLongLabel } from '@trainingai/shared/ai-periodization/status-labels';

// Re-exported so existing type imports (e.g. `import('@/app/api/workout-data/route').PhaseStatus`)
// keep resolving after the interfaces moved to lib/workout/session-data.ts.
export type { WorkoutExercise, PhaseStatus, PerSessionPhaseStatus };


/** #5102: the newest logs a plan is built from. Read again only where a shown one is from an empty workout. */
async function logsForPlan(
  repo: Awaited<ReturnType<typeof getRepository>>,
  userId: string,
  names: string[],
  lastLogs: Awaited<ReturnType<Awaited<ReturnType<typeof getRepository>>['getLastExerciseLogsBatch']>>,
) {
  if (![...lastLogs.values()].some(log => log.noProgram)) return lastLogs
  return readPlanningLogs(repo, userId, names)
}

async function getHandler(req: NextRequest) {
  const person: { userId?: string } = {};
  try {
    return await handleWorkoutData(req, person);
  } catch (err) {
    // K8: one of the two reads the whole offline architecture leans on. An
    // uncaught throw here (e.g. drifted prod data the local seed can't reproduce)
    // otherwise 500s with no server trace — record it before the framework 500.
    // Not signed in again here: with the database down that only delays the 500 (#5242).
    reportServerError(err, { userId: person.userId, url: req.nextUrl.pathname });
    return NextResponse.json({ error: "Failed to load workout data" }, { status: 500 });
  }
}

// Regenerate this session's prescription in-process instead of POSTing back to this same
// server's /api/ai-periodization/session/[id]/prescribe (Q-122): a server-to-self round trip
// consumes a second request worker and a second pool connection for work this process can do
// itself, and it has actually failed in production ("fetch failed"). The route it replaced is a
// thin wrapper over generatePrescriptionForSession, so the work is identical — including its
// rate-limit budget, re-applied here under the same key so an unattended poll loop still cannot
// mint unlimited Gemini calls.
// The in-flight guard, the reason it is not the rate limit, and why the marker is process-local
// rather than a row, are all in `regenerate-in-background.ts` (Q-470).
function regeneratePrescriptionInBackground(
  userId: string,
  programSessionId: string,
  repo: Awaited<ReturnType<typeof getRepository>>,
  tz: string,
) {
  regeneratePrescriptionSingleFlight(userId, programSessionId, {
    today: todayInTz(tz),
    allow: () => rateLimit(`prescribe:${userId}`, 20, 60 * 60 * 1000),
    run: () => generatePrescriptionForSession(userId, programSessionId, repo, tz),
    onError: err => reportServerError(err, { userId, url: '/api/workout-data#prescribe' }),
  })
}

async function handleWorkoutData(req: NextRequest, person: { userId?: string }) {
  const { searchParams } = new URL(req.url);
  const sessionParam = searchParams.get("tab") ?? searchParams.get("session") ?? "";
  const aiDeload = searchParams.get("aiDeload") === "1";
  // A client poll while the prescription regenerates: read the current state (incl.
  // aiPrescriptionPending) WITHOUT re-firing generation. Without this, the pre-workout
  // screen's ~3s poll fires a fresh /prescribe every tick, turning one generation into a
  // burst of ~8 Gemini calls that trips the model's per-minute rate limit and 502s them all.
  const isPoll = searchParams.get("poll") === "1";

  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  person.userId = userId;

  const repo = await getRepository();

  // The program-structure read (?tab=meta, or no tab) uses a library entry for its equipment alone;
  // every other tab puts the whole entry (muscles, instructions, type) into the response, so it keeps
  // the full read. Without this, each Workouts-tab open sent every exercise's instruction text for nothing.
  const isMetaRead = !sessionParam || sessionParam === "meta";
  const [program, styles, equipmentRows, library] = await Promise.all([
    repo.getActiveProgram(userId),
    repo.listProgressionStyles(userId),
    isMetaRead ? repo.listExerciseEquipment() : Promise.resolve([]),
    isMetaRead ? Promise.resolve([]) : repo.listExerciseLibrary(),
  ]);
  // #5102: a phone offers an empty workout only when told this server keeps one apart from a program's.
  // One that does not would drop the flag and count it, for good.
  if (!program) return NextResponse.json({ exercises: [], sessions: [], emptyWorkouts: true });
  const styleById = new Map(styles.map(s => [s.id, s.sets]));
  const styleByName = new Map(styles.map(s => [s.name, s.sets]));
  const libByName = new Map(library.map(e => [e.name.toLowerCase(), e]));
  const equipmentByName = new Map(equipmentRows.map(e => [e.name.toLowerCase(), e.equipment]));

  // A poll is checking whether the regenerating prescription has landed, so it must NOT be
  // HTTP-cached: with max-age=30 the browser serves the first poll's `aiPrescriptionPending:true`
  // response to every subsequent poll for 30s — the whole poll window — so the client never sees
  // the prescription that lands mid-window and times out into "couldn't generate" even though
  // generation succeeded (prod 2026-07-19). Non-poll reads keep the SWR cache for instant paint.
  const cacheHeaders = isPoll
    ? { 'Cache-Control': 'no-store' }
    : { 'Cache-Control': 'private, no-store' };

  // If sessionParam is "meta" or empty, return just the program structure
  if (!sessionParam || sessionParam === "meta") {
    let phaseStatus: PhaseStatus | null = null
    let perSessionPhaseStatus: PerSessionPhaseStatus[] = []
    if (program.phaseMode === 'automatic') {
      const { phases, sessionCounts } = await repo.getProgramPhaseState(userId, program.id)
      if (phases.length > 0) {
        const tz = session?.user?.timezone ?? DEFAULT_TZ
        const today = todayInTz(tz)

        // Each session's status comes from the one resolver the screen, the card and the Coach call (#4114).
        perSessionPhaseStatus = program.sessions.flatMap(sess => {
          const status = resolveSessionPhase({
            program, todayStr: today, allPhases: phases,
            thisSessionCount: sessionCounts.get(sess.id) ?? 0, periodization: null,
          }).phaseStatus
          return status ? [{ sessionId: sess.id, sessionName: sess.name, phaseStatus: status }] : []
        })

        // The program's one phase is that of the session up next (#5196), as on every other screen.
        // A failed read costs the phase line only: the Workouts tab still needs the program.
        if (perSessionPhaseStatus.length > 0) {
          try {
            const next = await repo.getNextSession(userId, tz, program)
            const upNext = upNextProgramSession(program, next.upNextSessionId)
            phaseStatus = perSessionPhaseStatus.find(p => p.sessionId === upNext?.id)?.phaseStatus ?? null
            // Under way: counted without the open workout, so it is the phase that workout started on.
            if (upNext && next.upNextOpenSince) {
              const counts = await programPhaseCounts(repo, userId, program.id, sessionCounts, next.upNextOpenSince)
              phaseStatus = resolveSessionPhase({
                program, todayStr: today, allPhases: phases,
                thisSessionCount: counts.get(upNext.id) ?? 0, periodization: null,
              }).phaseStatus
            }
          } catch (err) {
            logError('[workout-data] program phase read failed:', err)
          }
        }
      }
    }
    // The Workout tab card's "~N min" per session (#2362): the duration model over each
    // exercise's assigned style, never exercises × a constant. Rides the meta response because
    // styles and equipment are already in hand here; a session with no styled exercise is absent.
    const estimatedMinBySession: Record<string, number> = {}
    for (const sess of program.sessions) {
      const min = estimateProgramSessionMin(
        sess.exercises.slice().sort((a, b) => a.position - b.position),
        styleById,
        name => equipmentByName.get(name.toLowerCase()),
      )
      if (min !== null) estimatedMinBySession[sess.id] = min
    }
    return NextResponse.json({ program, styles, phaseStatus, perSessionPhaseStatus, estimatedMinBySession }, { headers: cacheHeaders });
  }

  // ── Batch variant (?tab=all): every session's full workout data in one response ──────
  // Collapses the home/workout-select N+1 per-session prefetch into a single request.
  // STRICTLY READ-ONLY — unlike the single-tab path below it fires NO /prescribe, does NO
  // DB writes, and runs NO consumption-day reevaluate. It computes each session's exercises +
  // phaseStatus purely from already-stored prescription state (an expired prescription simply
  // stops driving load, without the 'dismissed' write the single-tab path makes). The client
  // seeds each per-session `workout-card:<id>` cache key from this; the authoritative single-tab
  // fetch on actual tab-open does the reevaluate/regenerate work.
  if (sessionParam === "all") {
    // #4547: a lost typed-estimates read is named, so a lower suggested bar is not taken as settled.
    const tz = session?.user?.timezone ?? DEFAULT_TZ
    const reads = lostReads({ userId, route: 'workout-data', tz })
    const todayStr = todayInTz(tz)
    const isAutomatic = program.phaseMode === 'automatic'
    const isAiDynamic = program.phaseMode === 'ai_dynamic'

    // Shared data fetched once for every session. lastLogs/priorLogs are DISTINCT ON
    // (exercise_name) so a single union call returns per-name last logs identical to the
    // per-session calls the single-tab path makes — no partitioning needed (buildWorkoutExercises
    // only ever looks up its own session's exercise names).
    const unionNames = [...new Set(program.sessions.flatMap(s => s.exercises.map(ex => ex.exerciseName)))]
    const [{ phases: allPhases, sessionCounts }, prMap, todayExercises, lastLogs, lastRealOneRm, estimates, liftPreferences, , lastCompletedBySession, planPrMap] = await Promise.all([
      // The phases and every session's count, in one query (#4050).
      isAutomatic ? repo.getProgramPhaseState(userId, program.id) : Promise.resolve(NO_PHASE_STATE),
      repo.listPersonalRecords(userId),
      repo.getDayExerciseNames(userId, todayStr.replace(/-/g, '/'), tz),
      repo.getLastExerciseLogsBatch(userId, unionNames),
      repo.getLastRealOneRmBatch(userId, unionNames),
      reads.settle(READ.startingEstimates, repo.getExerciseEstimates(userId), [] as Awaited<ReturnType<typeof repo.getExerciseEstimates>>),
      // #3896: the user's lift preferences, for a static style the AI plan is not driving, with this
      // week's check-in hold (#3890) in the same read.
      loadLiftPreferences(repo, userId, unionNames, { checkinWeekStart: startOfWeekInTz(tz) }),
      // Heals the stored sessions_in_phase before the periodization read below turns it into
      // completedCycles / phaseSessionNumber (SYNC-T2). Batched here rather than awaited
      // separately so it costs no extra round-trip; advisory, so a failure must not take the
      // whole workout screen down with it.
      isAiDynamic ? repo.reconcileSessionsInPhase(userId, program.id).catch(() => {}) : Promise.resolve(),
      // #4597: when each session was last completed, by the session's own id: one read for the whole program.
      repo.getLastCompletedWorkoutBySession(userId, program.sessions.map(ps => ps.id)),
      // #5102: planned weights come from this one; `prMap` is the record as shown.
      readPlanningRecords(repo, userId, unionNames),
    ])
    const estimateMap = new Map(estimates.map(e => [e.exerciseName, e.estimated1rm]))
    const planLogs = await logsForPlan(repo, userId, unionNames, lastLogs)

    // Per-session AI periodization state (ai_dynamic only) fetched in parallel.
    const periodizationBySession = new Map(
      await Promise.all(program.sessions.map(async (sess) =>
        [sess.id, isAiDynamic ? await repo.getSessionPeriodization(userId, sess.id) : null] as const,
      )),
    )
    // #3876: an aligned program's deload ends at the program's cap, which every type shares, so one
    // read covers them all. #4257: and so does the cap of any other phase, so any type with a phase will do.
    // A failed read falls back to the type's count, and (#4579) the answer says so: `program deload`.
    const programDeload = isAiDynamic
      ? await reads.settle(READ.programDeload, () => readProgramDeloadCheck(repo, userId, program.id,
          programDeloadProbe(periodizationBySession.values()), tz, undefined, program), null)
      : null

    // #4291: the week for the phase label. The check above is skipped when no plan is due, so read the
    // program once more then (one read for every type: they share the phase). Label only.
    const programWeek = isAiDynamic
      ? programDeload ?? await readProgramWeekCheck(repo, userId, program.id,
          [...periodizationBySession.values()].find(s => s?.phase != null && s.phase !== 'baseline'), tz, undefined, program).catch(() => null)
      : null

    // #3900 second review (1): a type with a workout under way keeps the plan it started with.
    const underWayFor = isAiDynamic ? await sessionUnderWayCheck(repo, userId) : () => false

    const perSession: Record<string, {
      exercises: WorkoutExercise[]
      program: typeof program
      session: (typeof program.sessions)[number]
      phaseStatus: PhaseStatus | null
      dataDate: string
      aiPrescriptionPending: boolean
      prescriptionSource?: AiPrescription['source']
      prescriptionGeneratedAt?: string
      prescriptionPhase?: PeriodizationPhase
      lastTrainedDate: string | null
    }> = {}

    for (const programSession of program.sessions) {
      const aiPeriodizationState = periodizationBySession.get(programSession.id) ?? null

      // The one read of a session from stored state, shared with the Next workout card (#4019).
      const read = readSessionFromStoredState({
        program,
        programSession,
        todayStr,
        allPhases,
        thisSessionCount: sessionCounts.get(programSession.id) ?? 0,
        periodization: aiPeriodizationState,
        programDeload,
        programWeek,
        underWay: underWayFor(programSession.id),
        loggedTodayInThisSession: new Set(
          todayExercises
            .filter(e => e.sessionId === programSession.id)
            .map(e => e.exerciseName),
        ),
        shared: { lastLogs, planLogs, lastRealOneRm, prMap, planPrMap, estimateMap, styleById, styleByName, styles, libByName, liftPreferences },
      })

      perSession[programSession.id] = {
        exercises: read.exercises,
        program,
        session: programSession,
        phaseStatus: read.phaseStatus,
        dataDate: todayStr,
        aiPrescriptionPending: read.aiPrescriptionPending,
        prescriptionSource: read.aiDrivesLoad ? read.aiPrescription!.source : undefined,
        // #4097: which plan drives the bar. The phone copies the plan at Start and echoes this with the
        // finish, so the server can tell the plan a workout trained from one made after it started.
        prescriptionGeneratedAt: read.aiDrivesLoad ? aiPeriodizationState?.prescriptionGeneratedAt?.toISOString() : undefined,
        // The phase the plan was made for: the session's phase now (a move voids the plan, so a served plan is of it).
        prescriptionPhase: read.aiDrivesLoad ? aiPeriodizationState?.phase : undefined,
        // #4597: the session's own last workout. Each exercise's `lastDate` is that lift's last log in any session.
        lastTrainedDate: completedDay(lastCompletedBySession.get(programSession.id), tz),
      }
    }

    return NextResponse.json({ perSession, ...reads.mark() }, { headers: cacheHeaders });
  }

  // Resolve strictly by session id (every caller passes the DB id — nav via ?session=<id>,
  // card prefetch via the session's id). No name match and no sessions[0] fallback: a stale
  // id must surface as "not found" (so the client can re-sync its offline program mirror and
  // reselect), never silently return the wrong session's data. Identity = id, never name.
  const programSession = program.sessions.find(s => s.id === sessionParam);

  if (!programSession) {
    // sessionNotFound tells the client its session id is stale (offline mirror out of sync
    // after a program edit) so it can force an id-based re-sync instead of dead-ending.
    return NextResponse.json({ exercises: [], sessionNotFound: true }, { headers: cacheHeaders });
  }

  // styles + library already fetched above — run session-specific queries in parallel
  const exerciseNames = programSession.exercises.map(ex => ex.exerciseName);
  const isAutomatic = program.phaseMode === 'automatic';
  const isAiDynamic = program.phaseMode === 'ai_dynamic';
  const tz = session?.user?.timezone ?? DEFAULT_TZ
  const todayStr = todayInTz(tz)

  const reads = lostReads({ userId, route: 'workout-data', tz })
  const [{ phases: allPhases, sessionCounts }, lastLogs, lastRealOneRm, todayExercises, aiPeriodizationState, prMap, estimates, liftPreferences, planPrMap] = await Promise.all([
    // The phases and every session's count, in one query (#4050).
    isAutomatic ? repo.getProgramPhaseState(userId, program.id) : Promise.resolve(NO_PHASE_STATE),
    repo.getLastExerciseLogsBatch(userId, exerciseNames),
    repo.getLastRealOneRmBatch(userId, exerciseNames),
    repo.getDayExerciseNames(userId, todayStr.replace(/-/g, '/'), tz),
    // Reconcile first, then read: the stored counter feeds completedCycles /
    // phaseSessionNumber below and has drifted three times (SYNC-T2). Chained inside the
    // Promise.all so it still runs alongside the other five queries.
    isAiDynamic
      ? repo.reconcileSessionsInPhase(userId, program.id)
          .catch(() => {})
          .then(() => repo.getSessionPeriodization(userId, programSession.id))
          // #3890: in the applies-to week, the weekly check-in's shorter session (no model call).
          .then(state => state && fitStoredPlanToCheckinBudget(userId, programSession.id, repo, tz, state))
          // #3900 review (H): a plan left `pending` from before the AI plan applied every plan by itself.
          .then(state => state && adoptPendingAiPlan(userId, programSession.id, repo, tz, program, state, {
            // #3900 second review (2): a poll only reads; it never fires generation (`isPoll`).
            onRegenerate: isPoll ? undefined : () => regeneratePrescriptionInBackground(userId, programSession.id, repo, tz),
          }))
      : Promise.resolve(null),
    repo.listPersonalRecords(userId),
    reads.settle(READ.startingEstimates, repo.getExerciseEstimates(userId), [] as Awaited<ReturnType<typeof repo.getExerciseEstimates>>),
    // #3896: the user's lift preferences, for a static style the AI plan is not driving, with this
    // week's check-in hold (#3890) in the same read.
    loadLiftPreferences(repo, userId, exerciseNames, { checkinWeekStart: startOfWeekInTz(tz) }),
    readPlanningRecords(repo, userId, exerciseNames),
  ]);
  const estimateMap = new Map(estimates.map(e => [e.exerciseName, e.estimated1rm]));
  const planLogs = await logsForPlan(repo, userId, exerciseNames, lastLogs);

  // Only count an exercise as "done today" if it was logged as part of *this* program
  // session — exercises shared between sessions (e.g. Tricep Cable Combo in both Push
  // and Upper) shouldn't show as completed here just because they were done elsewhere today.
  const loggedTodayInThisSession = new Set(
    todayExercises
      .filter(e => e.sessionId === programSession.id)
      .map(e => e.exerciseName),
  );

  // Phase, baseline and a confirmed deload week: the one resolver the card and the `?tab=all` batch
  // call too (#4019). The pre-workout toggle (`aiDeload`) is this read's own input.
  const { currentPhase, phaseStatus: resolvedPhaseStatus, isBaselinePhase } = resolveSessionPhase({
    program, todayStr, allPhases,
    thisSessionCount: sessionCounts.get(programSession.id) ?? 0,
    periodization: aiPeriodizationState,
    aiDeload,
  })

  // AI Dynamic: when a prescription is in effect (accepted/auto-applied, or a pending
  // "stay"), its per-exercise sets/reps/pct drive the loaded weights instead of the
  // static progression style. This is what makes the phase actually reach the bar.
  let aiPrescription = isAiDynamic && !isBaselinePhase && aiPeriodizationState?.prescription
    ? normalizeStoredPrescription(
        aiPeriodizationState.prescription, aiPeriodizationState.phase,
        new Map(programSession.exercises.map(ex => [ex.id, ex.exerciseRole])),
      )
    : null
  // Computed before the load decision: an aged-out prescription (#3700) is regenerating, so it is
  // not the plan. Serving it once more while the regeneration ran in the background put an expired
  // rest-day plan on the bar, and nothing repainted the screen when the fresh one landed.
  // #3876: an aligned program's deload ends at the program's cap, not the type's count, and the cap can
  // be reached with no new session. A failed read falls back to the type's count.
  const programDeload = isAiDynamic
    ? await reads.settle(READ.programDeload, () => readProgramDeloadCheck(repo, userId, program.id, aiPeriodizationState, tz, undefined, program), null)
    : null
  // #4291: the week for the phase label; the check above is skipped when no plan is due, so read then. Label only.
  const programWeek = isAiDynamic
    ? programDeload ?? await readProgramWeekCheck(repo, userId, program.id, aiPeriodizationState, tz, undefined, program).catch(() => null)
    : null
  const sessionPhaseStatus = withProgramWeek(resolvedPhaseStatus, programWeek, aiPeriodizationState)
  // #3900 second review (1): while a workout of this type is under way (`isSessionUnderWay`, the one
  // definition generation uses), the plan it started with keeps driving the bar. It is not pending
  // after its expiry or deload count passes, it does not fall back to the base numbers, and nothing
  // regenerates it. A signal the person enters mid-workout (a sore, injury or sick check-in) still
  // lightens the remaining rows exactly as on main (third review, 3, the Orchestrator's call): only
  // time passing is held back, and a re-plan generation would refuse is done as a lightening instead.
  const underWay = isAiDynamic && aiPeriodizationState != null && slotHoldsPlan(aiPeriodizationState)
    ? await isSessionUnderWay(repo, userId, programSession.id)
    : false
  const aiPrescriptionPending = isAiPrescriptionPending(aiPeriodizationState, { isAiDynamic, isBaselinePhase, programDeload, underWay })
  const aiDrivesLoad = aiPrescription != null && aiPeriodizationState != null && !aiPrescriptionPending
    && prescriptionDrivesLoad(aiPrescription.phaseAction, aiPeriodizationState.prescriptionStatus)

  if (aiDrivesLoad && aiPrescription && aiPeriodizationState) {
    // Consumption-day re-evaluation (AI-2/AI-3): `reevaluateStoredPlanForToday` returns what to do and stores
    // nothing. This read then stores what it returns and fires the regeneration a stale plan needs. The Next
    // workout card deliberately does not run it: it previews a future session (#4019 item 2).
    const reeval = await reevaluateStoredPlanForToday({
      repo, userId, tz, todayStr, program, programSession,
      state: aiPeriodizationState, prescription: aiPrescription, programDeload, underWay,
      liftPreferences, libByName, lastRealOneRm, estimateMap, prMap: planPrMap,
      onError: err => reportServerError(err, { userId, url: '/api/workout-data#recost' }),
    })
    if (reeval.kind === 'regenerate') {
      regeneratePrescriptionInBackground(userId, programSession.id, repo, tz)
    } else if (reeval.kind === 'reevaluated') {
      aiPrescription = reeval.prescription
      repo.updatePrescriptionExercisesCache(userId, programSession.id, reeval.prescription).catch(() => {})
    }
  }

  // Failed-generation signature: the previous session consumed its prescription slot but no
  // prescription ever landed (Gemini outage/error at completion time). Without a retry here,
  // the gap persists until the *next* session's completion — one outage costs two sessions of
  // prescriptions. Fire-and-forget regenerate, same idempotent /prescribe endpoint the
  // completion and transition paths already use.
  // A fresh AI prescription is in flight: the slot was consumed (by a completed session, a
  // phase transition, or a program edit) and the regeneration below hasn't landed yet. The
  // client uses this to show a "preparing your AI workout" state instead of painting the
  // base-program numbers the AI is about to replace.
  if (aiPrescriptionPending && !isPoll) {
    regeneratePrescriptionInBackground(userId, programSession.id, repo, tz)
  }
  const aiPhaseLabel = aiPrescription ? phaseLongLabel(aiPrescription.phase) : ''

  // Workout Review "drop this cycle": while the overlay drives load, exercises it dropped
  // for this cycle are omitted from the session. The exercise stays in the program and
  // reappears once the prescription is regenerated (permanent drops delete the row instead).
  const droppedThisCycle = new Set(aiDrivesLoad ? (aiPrescription!.droppedExerciseIds ?? []) : [])

  const exercises: WorkoutExercise[] = buildWorkoutExercises(programSession, {
    lastLogs,
    planLogs,
    lastRealOneRm,
    prMap,
    planPrMap,
    estimateMap,
    styleById,
    styleByName,
    styles,
    libByName,
    currentPhase,
    allPhases,
    isDeloadActive: sessionPhaseStatus?.isDeloadActive ?? false,
    isBaselinePhase,
    aiDrivesLoad,
    aiPrescription,
    aiPhaseLabel,
    isAiDynamic,
    aiDeload,
    droppedThisCycle,
    loggedTodayInThisSession,
    trainingGoal: program.trainingGoal,
    liftPreferences,
  });

  // #2110: which engine built the numbers the bar carries, so the screen can say when they are the
  // program's own (`'rules'`, the model could not be reached) rather than a coached plan. Only
  // while the prescription drives load — one that does not is not what `exercises` shows.
  const prescriptionSource = aiDrivesLoad ? aiPrescription!.source : undefined
  // #4097: the plan's identity, only while it drives the bar (absent otherwise, so other program kinds are unchanged).
  const prescriptionGeneratedAt = aiDrivesLoad ? aiPeriodizationState?.prescriptionGeneratedAt?.toISOString() : undefined
  const prescriptionPhase = aiDrivesLoad ? aiPeriodizationState?.phase : undefined

  return NextResponse.json({ exercises, program, session: programSession, phaseStatus: sessionPhaseStatus, dataDate: todayStr, aiPrescriptionPending, prescriptionSource, prescriptionGeneratedAt, prescriptionPhase, ...reads.mark() }, { headers: cacheHeaders });
}

export const GET = withNoStore(getHandler)
