import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { z } from 'zod'
import type { Baseline1rmEntry } from '@trainingai/shared/types/ai-periodization'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { isBusyError } from '@trainingai/shared/errors'
import { logError } from '@/lib/observability/log-error'
import { errorLog } from '@trainingai/shared/logger'
import { reportServerError } from '@/lib/observability'
import { DEFAULT_TZ } from '@trainingai/shared/date-utils'
import { takePrescribeAnyBudget, generateWithModelBudget } from '@/lib/prescribe-budget'
import { rateLimit } from '@/lib/rate-limit'
import { tooManyRequests } from '@/lib/api/route-errors'

// A baseline completion marker.
// The prescription it asks for makes a model call, so it gets the prescribe route's own time limit.
export const maxDuration = 30
const MAX_BODY_BYTES = 8 * 1024

// The only real caller (ai-periodization-status-card.tsx) always sends
// useExisting:true — there was never a client posting real amrapResults (the actual AMRAP
// baseline runs client-side during the session and completes via a different path). Deleted
// the dead branch rather than fixing its schema (YAGNI).
const BodySchema = z.object({
  sessionId: z.string().uuid(),
}).strict()

export async function POST(req: NextRequest) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${userId}:ai-periodization-baseline-complete`, 20, 60_000)) return tooManyRequests()

  let body: z.infer<typeof BodySchema>
  try {
    const read = await readJsonLimited(req, MAX_BODY_BYTES)
    if (!read.ok) {
      return read.reason === 'too_large'
        ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
        : NextResponse.json({ error: 'Invalid body' }, { status: 400 })
    }
    body = BodySchema.parse(read.body)
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }

  const { sessionId } = body
  const repo = await getRepository()

  const existingState = await repo.getSessionPeriodization(userId, sessionId)
  if (existingState?.baselineComplete) {
    return NextResponse.json({ error: 'Baseline already complete' }, { status: 409 })
  }

  const baseline1rm: Record<string, Baseline1rmEntry> = {}

  // Build the baseline from existing PRs, keyed by this session's exercise ids (the
  // periodization signals look baseline up by session-exercise id, not name). If none of
  // the session's exercises have a PR there's nothing to seed — tell the caller to run a
  // real AMRAP baseline instead of silently completing with an empty, unusable anchor.
  // A read that fails here must stop the request before anything is written (#4546). The typed
  // starting estimates used to fall back to an empty list, so a baseline was stored without every
  // lift whose start weight was an estimate, and the second call answered 409 so it could never be
  // corrected. Nothing has been written yet at this point, so the retry stores the full baseline.
  // An empty result (no PRs, no estimates) is not a failure and still takes the paths below.
  let prMap: Awaited<ReturnType<typeof repo.listPersonalRecords>>
  let program: Awaited<ReturnType<typeof repo.getActiveProgram>>
  let estimates: Awaited<ReturnType<typeof repo.getExerciseEstimates>>
  try {
    ;[prMap, program, estimates] = await Promise.all([
      repo.listPersonalRecords(userId),
      repo.getActiveProgram(userId),
      repo.getExerciseEstimates(userId),
    ])
  } catch (err) {
    errorLog(err instanceof Error ? err : new Error(String(err)), 'API /ai-periodization/baseline/complete', { stage: 'baseline reads' })
    reportServerError(err, { userId, url: '/api/ai-periodization/baseline/complete' })
    return NextResponse.json(
      { error: 'Could not finish your baseline right now. Try again in a moment.' },
      { status: 503, headers: { 'Cache-Control': 'private, no-store' } },
    )
  }
  // Q-5: `personal_records` is log-derived, so a brand-new user has none — the starting 1RMs
  // they typed in the builder now live in `exercise_estimates`. Without this the skip-baseline
  // flow became unreachable for exactly the users it exists for. Tagged so the prescription
  // prompt can tell an earned number from a typed one.
  const estimateMap = new Map(estimates.map(e => [e.exerciseName, e.estimated1rm]))
  const programSession = program?.sessions.find(s => s.id === sessionId)
  if (!programSession) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  // LA-78: verify before writing, not after. This used to sit ~20 lines above the check, and the
  // ordering had two outcomes, neither of them the 404 meant here. A real `program_sessions` row of
  // the caller's from an *inactive* program inserted a stray `session_periodization` row and then
  // 404'd. A uuid matching no session hit the `program_session_id` foreign key — verified against
  // the database: `violates foreign key constraint
  // "session_periodization_program_session_id_fkey"` — which nothing caught, so the caller got a
  // framework 500. The program read this check needs already happened above, so moving it costs
  // nothing.
  await repo.ensureSessionPeriodization(userId, sessionId)
  for (const ex of programSession.exercises) {
    const pr = prMap.get(ex.exerciseName)
    if (pr != null) {
      baseline1rm[ex.id] = { kg: pr, source: 'existing' }
      continue
    }
    const estimate = estimateMap.get(ex.exerciseName)
    if (estimate != null) baseline1rm[ex.id] = { kg: estimate, source: 'estimate' }
  }
  if (Object.keys(baseline1rm).length === 0) {
    return NextResponse.json(
      { error: 'No prior data for these exercises — start the session to run a quick AMRAP baseline instead.', code: 'no_prior_data' },
      { status: 400 },
    )
  }

  try {
    await repo.setBaselineComplete(userId, sessionId, baseline1rm)
  } catch (err) {
    // #4082 review 2: completing a baseline waits for the person's lift-write lock like the phase movers.
    // A wait past the bound or a deadlock rolled the write back whole: nothing was changed, try again.
    if (isBusyError(err)) return NextResponse.json({ error: err.message, busy: true }, { status: 409 })
    throw err
  }

  // Ask for the first prescription (best effort). In-process, with the same two allowances the
  // prescribe route spends: this used to call that route over HTTP with the caller's cookie, so a
  // bearer-token caller (the native app) was unauthenticated and quietly got nothing (#4602).
  // Any refusal or failure leaves `prescription` null and never fails the baseline, as before.
  let prescription = null
  try {
    if (takePrescribeAnyBudget(userId)) {
      const generated = await generateWithModelBudget(userId, sessionId, repo, session.user?.timezone ?? DEFAULT_TZ)
      if (!generated.limited && generated.result.ok) prescription = generated.result.prescription ?? null
    }
  } catch (err) {
    logError('Baseline prescription generation failed (non-fatal):', err)
  }

  return NextResponse.json({ baseline1rm, prescription })
}
