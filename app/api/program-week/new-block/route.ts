import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { newBlockDue, readProgramPhaseNow } from '@trainingai/shared/workout/program-phase-now'
import { DEFAULT_TZ } from '@trainingai/shared/date-utils'
import { rateLimit } from '@/lib/rate-limit'
import { tooManyRequests } from '@/lib/api/route-errors'
import { withNoStore } from '@/lib/api/no-store'

// A program id and a timestamp.
const MAX_BODY_BYTES = 4 * 1024
const BodySchema = z.object({ programId: z.string().uuid(), anchor: z.string().datetime().nullable() }).strict()

/**
 * #5196: "Start a new block". The body says which program and which block start the caller saw; if either is
 * no longer so, nothing is written and the answer carries the start as it is now.
 */
async function postHandler(req: NextRequest) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${userId}:start-new-block`, 10, 60_000)) return tooManyRequests()

  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  const body = BodySchema.safeParse(read.body)
  if (!body.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  const { programId, anchor: seen } = body.data

  const repo = await getRepository()
  const refused = async (): Promise<NextResponse> => NextResponse.json(
    { error: 'A new block can’t be started now.', anchor: await repo.getCycleAnchor(userId, programId) },
    { status: 409 },
  )
  const program = await repo.getActiveProgram(userId)
  if (program?.id !== programId) return refused()
  const now = await readProgramPhaseNow(repo, userId, program, session.user.timezone ?? DEFAULT_TZ)
  const at = new Date()
  if (!now || !await newBlockDue(repo, userId, programId, now, at)) return refused()
  if (!await repo.startNewBlock(userId, programId, seen, at)) return refused()
  return NextResponse.json({ ok: true, anchor: at.toISOString() })
}

export const POST = withNoStore(postHandler)
