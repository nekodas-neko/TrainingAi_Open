import { NextResponse } from 'next/server'
import { READ } from '@trainingai/shared/health/read-names'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'
import { z } from 'zod'
import { DEFAULT_TZ, todayInTz, normalizeDateParamIso, startOfWeekInTz } from '@trainingai/shared/date-utils'
import { heartHealthDays, type HeartHealthDay } from '@/lib/health/heart-health-service'
import { heartHealthFloorBpm } from '@trainingai/shared/running/heart-health'
import { resolveHrProfile, maxHrIsUnread } from '@trainingai/shared/health/hr-profile'
import { prescribeNextRun, OVERRIDE_RATIONALE_PREFIX } from '@trainingai/shared/running/prescription'
import { defaultFrameworkForGoal, CARDIO_GOALS, cardioPlanKind, WALKING_FRAMEWORK_KEY } from '@trainingai/shared/running/cardio-goals'
import { settleWalkingPlanMarked } from '@/lib/health/walking-plan-service'
import { weeklyZoneTargets } from '@trainingai/shared/running/zone-targets'
import type { GateAction } from '@trainingai/shared/running/recovery-gate'
import type { GoalKind, Prescription, RunType } from '@trainingai/shared/running/types'
import { assembleInputs, resolveSnapshot, resolvePushContext, trackDegraded, type OnDegraded } from '@trainingai/shared/running/assemble-plan-context'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { withNoStore } from '@/lib/api/no-store'

// A running plan.
const MAX_BODY_BYTES = 128 * 1024

// The prescription can now change multiple times within seconds via the run-type
// carousel's override calls, and a plain `fetch(url)` (no `cache` option — lib/sqlite/cache.ts's
// cachedFetchCore) fully honours a max-age response header at the BROWSER's HTTP cache layer,
// independent of and invisible to the app's own invalidateRunningPlan() cache-group system. That
// combination is exactly what let an override look like it "reverted" on reload within the same
// 60s window: the browser served its own stale cached GET response without ever reaching this
// handler. The app's cachedFetchToday + explicit invalidation already provides real caching with
// correct invalidation, so the extra HTTP-cache layer is redundant and actively wrong here.
const NO_STORE = 'private, no-store'

/** #4546: a request that would store something built on a failed read refuses instead; nothing is written. */
function lostReadRefusal() {
  return NextResponse.json(
    { error: 'Could not work out your run right now. Try again in a moment.' },
    { status: 503, headers: { 'Cache-Control': NO_STORE } },
  )
}

/**
 * Issue 2093 — this week's heart-health days (Mon to today), each with what was actually done and
 * its minutes at moderate effort or above. Measured after today's row exists, so today is in it. Fail-soft: the card
 * still paints the prescription when the heart-rate reads fail, just without the history.
 */
async function weekHeartHealth(repo: Awaited<ReturnType<typeof getRepository>>, userId: string, tz: string, onDegraded: OnDegraded): Promise<{ days: HeartHealthDay[]; floorBpm: number | null }> {
  // #4158: the bpm where a minute starts to count, the same floor `heartHealthDays` measures with,
  // so the card can say it once. Null when the profile cannot be read; the days then resolve their own.
  // #4546: a read that fails here still paints the card without it, but the answer is marked degraded
  // so the phone does not keep an empty week as the day's.
  const profile = await resolveHrProfile(repo, userId, tz).catch(err => { onDegraded(READ.heartRateProfile, err); return null })
  // The profile guards its own reads and names the ones it lost; each only changes what is marked here.
  if (profile && (maxHrIsUnread(profile) || profile.sleepUnread || profile.restingHrSource === 'unavailable')) {
    onDegraded(READ.heartRateProfile, new Error('a read the heart rate profile depends on was lost'))
  }
  const days = await heartHealthDays(repo, userId, tz, startOfWeekInTz(tz), todayInTz(tz), profile ?? undefined, onDegraded).catch(err => { onDegraded(READ.heartHealthDays, err); return [] })
  return { days, floorBpm: profile ? heartHealthFloorBpm(profile) : null }
}

/**
 * #3779 — a walking plan's payload. Same top-level shape as a running plan's, so a screen that
 * reads `plan`/`run`/`goal` keeps working: `prescription` is null (a walking plan never prescribes a
 * run), `heartHealth.days` is empty (its days are completed on the server, not by the device's
 * heart-health hook), and everything the walking screens read is under `walking`.
 */
async function walkingPayload(
  repo: Awaited<ReturnType<typeof getRepository>>, userId: string, tz: string,
  initialPlan: NonNullable<Awaited<ReturnType<Awaited<ReturnType<typeof getRepository>>['getActiveRunningPlan']>>>,
) {
  let plan = initialPlan
  const { walking, degraded } = await settleWalkingPlanMarked(repo, userId, tz)
  // The settle may have stored new state on the plan: return the row as it is now.
  const settled = await repo.getActiveRunningPlan(userId)
  if (settled && settled.id === plan.id) plan = settled
  const today = todayInTz(tz)
  const run = (await repo.getPrescribedRuns(userId, today, today)).find((r) => r.planId === plan.id) ?? null
  const goalMeta = CARDIO_GOALS[plan.goalKind as GoalKind] ?? CARDIO_GOALS.walking
  return {
    plan, prescription: null, gateAction: 'proceed' as GateAction, gateReasons: [], run,
    goal: { key: goalMeta.key, label: goalMeta.label, blurb: goalMeta.blurb },
    isPushSession: false, heartHealth: { days: [] as HeartHealthDay[] }, walking,
    // #4546: same mark as the run branch: this answer is built on a read that was lost.
    ...(degraded ? { degraded: true as const } : {}),
  }
}

const CreateBody = z.object({
  goalKind: z.enum(['speed', 'endurance', 'heart_health', 'recovery', 'intervals', 'cardio_health', 'distance_event', 'walking']).default('heart_health'),
  targetDistanceKm: z.number().positive().optional(),
  targetDate: z.string().optional(),
  frameworkKey: z.string().optional(),
  timePerSessionMinutes: z.number().int().positive().max(180).optional(),
// `.strict()` (Q-464): the one client, `components/running/plan-setup-sheet.tsx`, builds its body
// from `goalKind`, `targetDistanceKm`, `timePerSessionMinutes` and `frameworkKey` — all named here.
}).strict()

async function getHandler() {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${userId}:running-plan`, 20, 60_000)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }
  const tz = session.user?.timezone ?? DEFAULT_TZ
  const repo = await getRepository()

  const plan = await repo.getActiveRunningPlan(userId)
  if (!plan) return NextResponse.json({ plan: null, prescription: null }, { headers: { 'Cache-Control': NO_STORE } })
  if (cardioPlanKind(plan) === 'walking') {
    return NextResponse.json(await walkingPayload(repo, userId, tz, plan), { headers: { 'Cache-Control': NO_STORE } })
  }

  const today = todayInTz(tz)
  // #4546: a read that fails below leaves the answer built on less than it should be. The answer is
  // still given, marked `degraded`, and today's row is not stored from it (the first open of the day
  // writes the row and later opens reuse it, so a hiccup would otherwise fix the day's targets).
  const lost = trackDegraded('API /running-plan')
  const degradedFlag = () => (lost.reads.size > 0 ? { degraded: true as const } : {})
  const fitness = await resolveSnapshot(repo, userId, tz, lost.report)

  // A row already exists for today whose rationale carries the override marker — the user
  // explicitly picked this structure via POST /api/running-plan/override. Recomputing fresh
  // here would silently flip the display back to the framework's original pick on the very
  // next reload, defeating the point of overriding. Trust the persisted row instead; it stays
  // authoritative until the day rolls over (getPrescribedRuns is date-scoped) or the run
  // completes. gateReasons (never persisted) come back empty — the override already ran
  // through the recovery gate once, and its outcome (gateAction) is what's persisted.
  // This plan's row only: a row left by an earlier plan on the same day is not today's prescription.
  const existingBeforeCompute = (await repo.getPrescribedRuns(userId, today, today)).find((r) => r.planId === plan.id)
  if (existingBeforeCompute?.rationale?.startsWith(OVERRIDE_RATIONALE_PREFIX)) {
    const prescription: Prescription = {
      type: existingBeforeCompute.runType as RunType,
      durationMin: existingBeforeCompute.durationMin,
      distanceKm: existingBeforeCompute.distanceKm,
      targets: {
        zoneIds: existingBeforeCompute.targetZoneIds as Prescription['targets']['zoneIds'],
        hrLowBpm: existingBeforeCompute.targetHrLow ?? fitness.restingHr,
        hrHighBpm: existingBeforeCompute.targetHrHigh ?? fitness.maxHr,
      },
      rationale: existingBeforeCompute.rationale,
      frameworkKey: plan.frameworkKey,
    }
    const zoneTargets = weeklyZoneTargets(plan.frameworkKey, fitness.weeklyBaseMinutes)
    const goalMeta = CARDIO_GOALS[plan.goalKind as GoalKind] ?? null
    const goal = goalMeta ? { key: goalMeta.key, label: goalMeta.label, blurb: goalMeta.blurb } : null
    const heartHealth = await weekHeartHealth(repo, userId, tz, lost.report)
    return NextResponse.json(
      {
        plan, fitness, prescription,
        gateAction: existingBeforeCompute.gateAction as GateAction, gateReasons: [],
        run: existingBeforeCompute, zoneTargets, goal, isPushSession: false, heartHealth, ...degradedFlag(),
      },
      { headers: { 'Cache-Control': NO_STORE } },
    )
  }

  const { ctx, gate } = await assembleInputs(repo, userId, tz, fitness, plan, lost.report)
  const { prescription, gateAction, gateReasons } = prescribeNextRun(ctx, gate, plan.frameworkKey)

  const pushCtx = await resolvePushContext(repo, userId, plan, today, tz)
  if (pushCtx.isPush && pushCtx.bestDistanceKm != null && prescription.distanceKm != null) {
    prescription.distanceKm = Math.max(prescription.distanceKm, Math.round((pushCtx.bestDistanceKm * 1.02) * 100) / 100)
    prescription.rationale = `Push session — you've covered ${pushCtx.bestDistanceKm.toFixed(2)} km in this block's best outdoor run. Beat it: aim for ${prescription.distanceKm.toFixed(2)} km today.`
  }

  // Ensure today's prescribed_run row exists so completion has a stable id, but never
  // overwrite an existing row (its status may already be completed/skipped — clobbering
  // it would revert the user's action). Display uses the freshly-computed prescription;
  // completion targets the persisted row.
  // #4546: with a snapshot read lost there is nothing honest to store: `run` is null and the next
  // healthy open creates the row. An existing row is untouched either way.
  const run = existingBeforeCompute ?? (lost.reads.size > 0 ? null : await repo.upsertPrescribedRun(userId, {
    id: crypto.randomUUID(), planId: plan.id, date: today,
    runType: prescription.type, durationMin: prescription.durationMin, distanceKm: prescription.distanceKm,
    targetHrLow: prescription.targets.hrLowBpm, targetHrHigh: prescription.targets.hrHighBpm,
    targetZoneIds: prescription.targets.zoneIds, rationale: prescription.rationale,
    gateAction, status: 'pending', activityLogId: null,
  }))

  // This week's HR-zone time targets for the plan's framework + the goal blurb, so the UI
  // can show what the week should look like (not just today's single run).
  const zoneTargets = weeklyZoneTargets(plan.frameworkKey, fitness.weeklyBaseMinutes)
  const goalMeta = CARDIO_GOALS[plan.goalKind as GoalKind] ?? null
  const goal = goalMeta ? { key: goalMeta.key, label: goalMeta.label, blurb: goalMeta.blurb } : null
  const heartHealth = await weekHeartHealth(repo, userId, tz, lost.report)

  return NextResponse.json(
    { plan, fitness, prescription, gateAction, gateReasons, run, zoneTargets, goal, isPushSession: pushCtx.isPush, heartHealth, ...degradedFlag() },
    { headers: { 'Cache-Control': NO_STORE } },
  )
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
  const parsed = CreateBody.safeParse(read.body)
  if (!parsed.success) return NextResponse.json({ error: 'Invalid body' }, { status: 400 })

  // LA-79. `normalizeDateParam` returns the SLASH form — that is its job, for the day-scoped readers
  // that want it — and `running_plans.target_date` is a Postgres `date` column, so the slash string
  // was parsed under whatever `DateStyle` the server has. Correct under the default `ISO, MDY`;
  // under `DMY` the day and month swap and a target date moves by up to eleven months. Nothing sets
  // `DateStyle`, so that correctness rested on a default nobody had written down.
  // `normalizeDateParamIso` exists for exactly this — "consumers that do dash-based arithmetic …
  // dash-keyed DB columns" — and the supplements validator already solves the same hazard.
  //
  // A supplied date that is not a real day is now refused rather than stored as null: dropping it
  // silently left a distance-event plan with no deadline and no way to tell why.
  const targetDate = parsed.data.targetDate ? normalizeDateParamIso(parsed.data.targetDate) : null
  if (parsed.data.targetDate && targetDate === null) {
    return NextResponse.json({ error: 'Invalid target date' }, { status: 400 })
  }

  const tz = session.user?.timezone ?? DEFAULT_TZ
  const repo = await getRepository()
  // Framework defaults from the chosen goal (speed→VO₂max intervals, heart_health→Zone 2,
  // recovery→aerobic, endurance→polarized); an explicit frameworkKey still overrides.
  if (parsed.data.goalKind === 'walking') {
    // #3779: no run framework, no fitness snapshot and no recovery gate. The plan's starting
    // targets are set from the person's history on the first settle, inside `walkingPayload`.
    const plan = await repo.saveRunningPlan(userId, {
      goalKind: 'walking', targetDistanceKm: null, targetDate: null, frameworkKey: WALKING_FRAMEWORK_KEY,
      timePerSessionMinutes: null, fitnessSnapshot: {}, isActive: true,
    })
    return NextResponse.json(await walkingPayload(repo, userId, tz, plan), { headers: { 'Cache-Control': NO_STORE } })
  }
  const frameworkKey = parsed.data.frameworkKey ?? defaultFrameworkForGoal(parsed.data.goalKind)
  // #4546: the plan stores this snapshot, so a failed read refuses before anything is written.
  const snapshotLost = trackDegraded('API /running-plan POST')
  const fitness = await resolveSnapshot(repo, userId, tz, snapshotLost.report)
  if (snapshotLost.reads.size > 0) return lostReadRefusal()

  const plan = await repo.saveRunningPlan(userId, {
    goalKind: parsed.data.goalKind,
    targetDistanceKm: parsed.data.targetDistanceKm ?? null,
    targetDate,
    frameworkKey,
    timePerSessionMinutes: parsed.data.timePerSessionMinutes ?? null,
    fitnessSnapshot: fitness,
    isActive: true,
  })

  // The plan is saved by now, so a read lost here keeps today's row from being stored from it: the
  // answer says so and the first healthy open of the day creates the row.
  const lost = trackDegraded('API /running-plan POST')
  const { ctx, gate } = await assembleInputs(repo, userId, tz, fitness, plan, lost.report)
  const { prescription, gateAction, gateReasons } = prescribeNextRun(ctx, gate, frameworkKey)

  const today = todayInTz(tz)
  // A just-created plan has zero completed sessions, so this is always false — resolved via the
  // same helper as GET (not hardcoded) so the two routes can never drift on the push-session rule.
  const pushCtx = await resolvePushContext(repo, userId, plan, today, tz)

  const run = lost.reads.size > 0 ? null : await repo.upsertPrescribedRun(userId, {
    id: crypto.randomUUID(),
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
    activityLogId: null,
  })

  return NextResponse.json({
    plan, fitness, prescription, gateAction, gateReasons, run, isPushSession: pushCtx.isPush,
    ...(lost.reads.size > 0 ? { degraded: true as const } : {}),
  })
}

export const GET = withNoStore(getHandler)
