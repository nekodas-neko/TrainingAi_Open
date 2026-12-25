import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { PhaseSetWriteBody } from '@trainingai/shared/validation/phase-set'
import { rateLimit } from '@/lib/rate-limit'
import { tooManyRequests, withRouteErrors } from '@/lib/api/route-errors'
import { withNoStore } from '@/lib/api/no-store'

// A phase set: a name and its phases.
const MAX_BODY_BYTES = 256 * 1024

async function getUserId() {
  const session = await auth()
  return session?.user?.id
}

async function getHandler() {
  const userId = await getUserId()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const repo = await getRepository()
  const phaseSets = await repo.listPhaseSets(userId)
  return NextResponse.json({ phaseSets }, { headers: { 'Cache-Control': 'private, no-store' } })
}

export async function POST(req: NextRequest) {
  const userId = await getUserId()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${userId}:phase-sets`, 30, 60_000)) return tooManyRequests()

  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  const parsed = PhaseSetWriteBody.safeParse(read.body ?? {})
  if (!parsed.success) return NextResponse.json({ error: 'Invalid body' }, { status: 400 })
  const body = parsed.data

  const repo = await getRepository()

  // RV-32: the PUT twin at `[id]/route.ts` has refused a style id the caller does not own since
  // Q-129; this create path never got the same check, so the identical body was a 400 on PUT and a
  // 201 here. `progression_styles.user_id` is NOT NULL and there is no shared style, so a foreign id
  // is always wrong — and the FK is `ON DELETE SET NULL`, which means the owner deleting their own
  // style silently nulls a column in someone else's program.
  const phasesIn = body.phases
  if (!(await repo.progressionStyleIdsOwned(userId, phasesIn.flatMap(p => [p.primaryStyleId, p.secondaryStyleId])))) {
    return NextResponse.json({ error: 'Invalid styleId' }, { status: 400 })
  }

  // #5172: a name already in use answers 409 in words.
  return withRouteErrors(async () => {
    const phaseSet = await repo.createPhaseSet(
      userId,
      body.name,
      phasesIn.map((p, i) => ({
        position: i,
        name: p.name,
        durationCycles: p.durationCycles,
        phaseType: p.phaseType,
        primaryStyleId: p.primaryStyleId,
        secondaryStyleId: p.secondaryStyleId,
      })),
    )
    return NextResponse.json({ phaseSet })
  })
}

export const GET = withNoStore(getHandler)
