import { NextRequest, NextResponse } from 'next/server'
import { isRefusal, refusalResponse } from '@/lib/api/route-errors'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { reportServerError } from '@/lib/observability'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { withBuilderLengths } from '@trainingai/shared/workout/builder-phases'
import { PhaseSetCloneBody } from '@trainingai/shared/validation/phase-set'
import { logError } from '@/lib/observability/log-error'
import { rateLimit } from '@/lib/rate-limit'
import { tooManyRequests } from '@/lib/api/route-errors'

// A phase set to clone.
const MAX_BODY_BYTES = 256 * 1024

export async function POST(req: NextRequest) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${userId}:phase-sets-clone`, 10, 60_000)) return tooManyRequests()

  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  const parsed = PhaseSetCloneBody.safeParse(read.body ?? {})
  if (!parsed.success) return NextResponse.json({ error: 'Invalid body' }, { status: 400 })
  const body = parsed.data

  const repo = await getRepository()
  const phaseSets = await repo.listPhaseSets(userId)
  const source = phaseSets.find(ps => ps.id === body.phaseSetId)

  if (!source) {
    return NextResponse.json({ error: 'Phase set not found' }, { status: 404 })
  }

  let clonedPhases = withBuilderLengths(source.phases, body.overrides).map(p => ({
    position:       body.includeBaseline ? p.position + 1 : p.position,
    name:           p.name,
    durationCycles: p.durationCycles,
    phaseType:      p.phaseType,
    primaryStyleId: p.primaryStyleId,
    secondaryStyleId: p.secondaryStyleId,
  }))

  if (body.includeBaseline) {
    clonedPhases = [
      { position: 0, name: 'Baseline', durationCycles: 1, phaseType: 'baseline', primaryStyleId: undefined, secondaryStyleId: undefined },
      ...clonedPhases,
    ]
  }

  const templateBaseName = source.templateBaseName ?? source.name
  try {
    const cloned = await repo.createOwnedPhaseSetClone(userId, templateBaseName, body.programName.trim(), clonedPhases)
    return NextResponse.json({ id: cloned.id, name: cloned.name })
  } catch (err) {
    // #5172: a name already in use is a refusal, not a fault.
    if (isRefusal(err)) return refusalResponse(err, 'Failed to create phase set')
    reportServerError(err, { userId, url: '/api/phase-sets/clone' })
    logError('[phase-sets/clone] createOwnedPhaseSetClone failed:', err)
    return NextResponse.json({ error: 'Failed to create phase set' }, { status: 500 })
  }
}
