import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { z } from 'zod'
import type { AiPrescription, AiPrescriptionExercise } from '@trainingai/shared/types/ai-periodization'
import { hasFullSessionRevert, fullSessionAlongside } from '@trainingai/shared/ai-periodization/prescription-figures'
import { loadFigureSignals } from '@trainingai/shared/ai-periodization/signals'
import { reportServerError } from '@/lib/observability'
import { invalidUuidResponse, tooManyRequests } from '@/lib/api/route-errors'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { rateLimit } from '@/lib/rate-limit'

// `adjustments`, `dropThisCycle` and `dropPermanent` all carry a `.default([])` and **no `.max()`**,
// so the schema bounds none of their lengths. Until they gain caps this byte limit is what bounds
// them; `reasoning` is the only field the schema actually caps (2,000 chars).
const MAX_BODY_BYTES = 256 * 1024

const ApplySchema = z.object({
  adjustments: z.array(z.object({
    sessionExerciseId: z.string(),
    sets: z.number().int().min(1).max(10),
    reps: z.number().int().min(1).max(30),
    pct: z.number().min(30).max(100),
    restSec: z.number().int().min(30).max(600),
  }).strict()).default([]),
  dropThisCycle: z.array(z.string()).default([]),
  dropPermanent: z.array(z.string()).default([]),
  estimatedSessionDurationMin: z.number().int().min(0).max(600),
  reasoning: z.string().max(2000).default(''),
  // Sent by the client (workout-review-sheet.tsx) but never read below — the route computes its
  // own deterministic confidence (1.0) rather than trusting the model's self-report, per CLAUDE.md's
  // "no LLM self-reported number may gate an automatic action". Accepted so `.strict()` doesn't
  // 400 every real apply call.
  confidence: z.number().optional(),
}).strict()

const ROLE_FLOOR: Record<string, number> = { primary: 2, secondary: 2, accessory: 1 }

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ sessionId: string }> },
) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${userId}:workout-review-apply`, 20, 60_000)) return tooManyRequests()

  const { sessionId: programSessionId } = await params
  const badId = invalidUuidResponse(programSessionId)
  if (badId) return badId

  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }

  let body: z.infer<typeof ApplySchema>
  try {
    body = ApplySchema.parse(read.body)
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }

  const repo = await getRepository()
  // #4147: the finish marker is read here, BEFORE the plan this apply starts from (`state` below), as generation reads
  // it before its signals (#4113): a workout finished after it is one the overlay was made without, and the store
  // refuses it. The program comes from the same snapshot read that gives the marker.
  const { program: firstRead, finishMarker } = await repo.getActiveProgramWithStructureStamp(userId, programSessionId)
  const reviewed = firstRead?.sessions.find(s => s.id === programSessionId)
  if (!reviewed) return NextResponse.json({ error: 'Session not found' }, { status: 404 })

  const state = await repo.getSessionPeriodization(userId, programSessionId)
  if (!state) return NextResponse.json({ error: 'Session is not AI-dynamic' }, { status: 400 })
  if (state.phase === 'baseline' && !state.baselineComplete) {
    return NextResponse.json({ error: 'Baseline not complete' }, { status: 400 })
  }

  // Permanent drops first — remove the session_exercises rows (ownership enforced in repo).
  const permanentlyDropped: string[] = []
  for (const id of new Set(body.dropPermanent)) {
    if (!reviewed.exercises.some(ex => ex.id === id)) continue
    if (await repo.removeSessionExercise(userId, id)) permanentlyDropped.push(id)
  }
  const permanentSet = new Set(permanentlyDropped)

  // #3927: the plan below is built from this read, after this request's own drops, and is stored only
  // while the session is still what it describes (the guard generation uses, #3895). A Coach change or
  // an editor save landing before the store voided the slot; the overlay is then not written over it.
  const { program, structure } = await repo.getActiveProgramWithStructureStamp(userId, programSessionId)
  const programSession = program?.sessions.find(s => s.id === programSessionId)
  if (!programSession) return NextResponse.json({ error: 'Session not found' }, { status: 404 })
  const byId = new Map(programSession.exercises.map(ex => [ex.id, ex]))
  const validId = (id: string) => byId.has(id)

  const adjustments = body.adjustments.filter(a => validId(a.sessionExerciseId) && !permanentSet.has(a.sessionExerciseId))
  const dropThisCycle = [...new Set(body.dropThisCycle)].filter(id => validId(id) && !permanentSet.has(id))

  const hasOverlay = adjustments.length > 0 || dropThisCycle.length > 0

  // Rebuild the prescription overlay only if there's something to overlay, or an existing
  // prescription references a now-deleted exercise (prune it). Kept exercises stay out of
  // the blob and fall back to their base style — matching the periodization render path.
  const existing = state.prescription
  const needsPrune = !!existing && (
    existing.exercises.some(e => permanentSet.has(e.sessionExerciseId)) ||
    (existing.droppedExerciseIds ?? []).some(id => permanentSet.has(id))
  )

  if (hasOverlay || needsPrune) {
    const exerciseById = new Map<string, AiPrescriptionExercise>(
      (existing?.exercises ?? []).map(e => [e.sessionExerciseId, e]),
    )
    for (const adj of adjustments) {
      const ex = byId.get(adj.sessionExerciseId)!
      const floor = ROLE_FLOOR[ex.exerciseRole] ?? 2
      exerciseById.set(adj.sessionExerciseId, {
        sessionExerciseId: adj.sessionExerciseId,
        name: ex.exerciseName,
        sets: Math.max(floor, adj.sets),
        reps: adj.reps,
        pct: adj.pct,
        restSec: adj.restSec,
      })
    }
    for (const id of permanentSet) exerciseById.delete(id)

    const droppedExerciseIds = [
      ...new Set([...(existing?.droppedExerciseIds ?? []), ...dropThisCycle]),
    ].filter(id => validId(id) && !permanentSet.has(id))

    const prescription: AiPrescription = {
      // #3876: the deload count the plan was generated at carries over; the review edits the plan, it
      // does not run generation's deload exit (`deloadEndDue`).
      ...(existing?.sessionsInPhaseAtPlan != null && { sessionsInPhaseAtPlan: existing.sessionsInPhaseAtPlan }),
      ...(existing?.programWeeksDoneAtPlan != null && { programWeeksDoneAtPlan: existing.programWeeksDoneAtPlan }),
      phase: existing?.phase ?? (state.phase === 'baseline' ? 'accumulation' : state.phase),
      phaseAction: 'stay',
      exercises: [...exerciseById.values()],
      estimatedSessionDurationMin: body.estimatedSessionDurationMin,
      weeklyVolumeContribution: existing?.weeklyVolumeContribution ?? {},
      deload: false,
      reasoning: body.reasoning || existing?.reasoning || 'Adjusted via Workout Review.',
      // Deterministic, not the model's self-report: a Workout Review apply is a user-authored,
      // explicitly-confirmed change (accepted below), so it must never trip the card's
      // low-confidence confirm gate (CLAUDE.md — no LLM self-reported number may gate an action).
      // 1.0 = "don't gate", matching the deload convention; confidenceReasons stays empty.
      confidence: 1.0,
      confidenceReasons: [],
      droppedExerciseIds,
    }
    // Issue 2592 (#2403): rows kept from the existing prescription can still be deloaded with a
    // `preDeload`, and the rebuilt blob used to drop `fullSession`, so under Full the card fell back
    // to the review's projected minutes. Cost what Full changes over these rows, through the one
    // figures function, and add it to the figures stored above. A failed load stores none: the
    // surfaces then read the stored figures, which is what they did before.
    if (hasFullSessionRevert(prescription.exercises)) {
      try {
        const figureSignals = await loadFigureSignals(repo, userId, programSession)
        const fullSession = fullSessionAlongside(prescription.exercises, prescription, figureSignals)
        if (fullSession) prescription.fullSession = fullSession
      } catch (err) {
        reportServerError(err, { userId, url: '/api/workout-review/session/apply#recost' })
      }
    }
    const stored = await repo.storePrescription(
      userId, programSessionId, prescription, new Date(Date.now() + 7 * 86_400_000), 'pending',
      { phase: state.phase, phaseStartedAt: state.phaseStartedAt, structure, ...(finishMarker !== undefined && { finishMarker }) },
    )
    if (!stored) {
      return NextResponse.json({ error: 'The session changed while this review was applied. Review it again.' }, { status: 409 })
    }
    // storePrescription writes status 'pending'; accept it so it drives the bar this cycle.
    await repo.updatePrescriptionStatus(userId, programSessionId, 'accepted')
  }

  return NextResponse.json({
    applied: {
      adjustments: adjustments.length,
      dropThisCycle: dropThisCycle.length,
      dropPermanent: permanentlyDropped.length,
    },
  })
}
