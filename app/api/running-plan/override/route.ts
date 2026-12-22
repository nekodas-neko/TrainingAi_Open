import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'
import { z } from 'zod'
import { DEFAULT_TZ, todayInTz } from '@trainingai/shared/date-utils'
import { prescribeOverride, OVERRIDE_RATIONALE_PREFIX } from '@trainingai/shared/running/prescription'
import { targetsForRunType } from '@trainingai/shared/running/hr-targets'
import { weeklyZoneTargets } from '@trainingai/shared/running/zone-targets'
import { CARDIO_GOALS, cardioPlanKind } from '@trainingai/shared/running/cardio-goals'
import type { GoalKind, Prescription, RunType } from '@trainingai/shared/running/types'
import { assembleInputs, resolveSnapshot, trackDegraded } from '@trainingai/shared/running/assemble-plan-context'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'

// One override.
const MAX_BODY_BYTES = 16 * 1024

// POST responses aren't browser-cached regardless, but explicit no-store keeps this consistent
// with GET /api/running-plan — see the comment there on why max-age is wrong for this data.
const NO_STORE = 'private, no-store'

// Manually pick today's run structure/duration instead of the framework's own pick — the
// running-screen equivalent of the workout screen's short/standard/long duration preset,
// extended to also let you swap the prescribed TYPE (skip intervals, run easy instead, etc).
// `.strict()` (Q-464): the one client, `components/running/running-plan-content.tsx`, sends
// exactly `{ runType, durationMin }`.
const OverrideBody = z.object({
  runType: z.enum(['recovery', 'easy', 'long', 'tempo', 'interval']),
  durationMin: z.number().int().min(10).max(120),
}).strict()

const TYPE_LABEL: Record<RunType, string> = {
  recovery: 'a recovery run', easy: 'an easy run', long: 'a long run', tempo: 'a tempo run', interval: 'an interval session',
}

export async function POST(req: Request) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${userId}:running-plan`, 20, 60_000)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }
  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid body' }, { status: 400 })
  }
  const parsed = OverrideBody.safeParse(read.body)
  if (!parsed.success) return NextResponse.json({ error: 'Invalid body' }, { status: 400 })

  const tz = session.user?.timezone ?? DEFAULT_TZ
  const repo = await getRepository()

  const plan = await repo.getActiveRunningPlan(userId)
  if (!plan) return NextResponse.json({ error: 'No active running plan' }, { status: 404 })
  // #3779: a walking plan never prescribes a run, so there is no run to override.
  if (cardioPlanKind(plan) === 'walking') return NextResponse.json({ error: 'A walking plan has no run to override' }, { status: 409 })

  // #4546: the override is stored, so a read that fails refuses before anything is written; the
  // person's pick is not lost, they ask again. The failed reads go to the server log.
  const lost = trackDegraded('API /running-plan/override')
  const fitness = await resolveSnapshot(repo, userId, tz, lost.report)
  const { ctx, gate } = await assembleInputs(repo, userId, tz, fitness, plan, lost.report)
  if (lost.reads.size > 0) {
    return NextResponse.json(
      { error: 'Could not work out your run right now. Try again in a moment.' },
      { status: 503, headers: { 'Cache-Control': NO_STORE } },
    )
  }

  const base: Prescription = {
    type: parsed.data.runType,
    durationMin: parsed.data.durationMin,
    // A manually-picked type has no framework-derived distance target (that only makes sense
    // for the framework's own long-run/push-session logic) — the user is choosing structure,
    // not a distance goal, for today.
    distanceKm: null,
    targets: targetsForRunType(parsed.data.runType, fitness),
    rationale: `${OVERRIDE_RATIONALE_PREFIX}${TYPE_LABEL[parsed.data.runType]} today.`,
    frameworkKey: plan.frameworkKey,
  }
  const { prescription, gateAction, gateReasons } = prescribeOverride(ctx, gate, base)

  const today = todayInTz(tz)
  // This plan's row only (the upsert below is keyed on plan and date): an earlier plan's row for
  // today must not lend its id or link to this one.
  const existing = (await repo.getPrescribedRuns(userId, today, today)).find((r) => r.planId === plan.id)
  // Overriding always re-commits to running today — an earlier skip is superseded by picking
  // a different structure, so status resets to pending regardless of what it was.
  const run = await repo.upsertPrescribedRun(userId, {
    id: existing?.id ?? crypto.randomUUID(),
    planId: plan.id,
    date: today,
    runType: prescription.type,
    durationMin: prescription.durationMin,
    distanceKm: prescription.distanceKm,
    targetHrLow: prescription.targets.hrLowBpm,
    targetHrHigh: prescription.targets.hrHighBpm,
    targetZoneIds: prescription.targets.zoneIds,
    rationale: prescription.rationale,
    gateAction,
    status: 'pending',
    activityLogId: existing?.activityLogId ?? null,
  })

  const zoneTargets = weeklyZoneTargets(plan.frameworkKey, fitness.weeklyBaseMinutes)
  const goalMeta = CARDIO_GOALS[plan.goalKind as GoalKind] ?? null
  const goal = goalMeta ? { key: goalMeta.key, label: goalMeta.label, blurb: goalMeta.blurb } : null

  return NextResponse.json(
    { plan, fitness, prescription, gateAction, gateReasons, run, zoneTargets, goal, isPushSession: false },
    { headers: { 'Cache-Control': NO_STORE } },
  )
}
