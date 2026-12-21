import { NextResponse } from 'next/server'
import { withNoStore } from '@/lib/api/no-store'
import { z } from 'zod'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'
import { DEFAULT_TZ } from '@trainingai/shared/date-utils'
import { syncProgramPhase } from '@trainingai/shared/ai-periodization/program-phase'
import { loadPlanProgress } from '@trainingai/shared/ai-periodization/plan-progress-load'

const NO_STORE = { 'Cache-Control': 'private, no-store' }

// #3901: `all=1` adds the accessories (D3: primary and secondary by default); `next=1` adds "what changes next time".
const QuerySchema = z.object({
  all: z.enum(['0', '1']).optional(),
  next: z.enum(['0', '1']).optional(),
}).strict()

/**
 * The plan-progress reader for the signed-in user's active program: the timeline, adherence, each
 * lift's planned against done and, on request, what changes next time. Read only. The program, its
 * phase and its logs are the caller's own (every read is scoped by `userId`); nothing from the request
 * but two flags is read.
 */
async function handleGet(req: Request) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE })
  if (!rateLimit(`${userId}:plan-progress`, 30, 60_000)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: NO_STORE })
  }

  const parsed = QuerySchema.safeParse(Object.fromEntries(new URL(req.url).searchParams))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid query' }, { status: 400, headers: NO_STORE })

  const repo = await getRepository()
  const program = await repo.getActiveProgram(userId)
  if (!program || program.phaseMode !== 'ai_dynamic') {
    return NextResponse.json({ progress: null }, { headers: NO_STORE })
  }

  const tz = session.user?.timezone ?? DEFAULT_TZ
  const now = new Date()
  // A read path: its repairs try-lock and are skipped when busy (#4098), as `program-overview` does.
  const view = await syncProgramPhase(repo, userId, program.id, tz, now, { read: true, program })
  const progress = await loadPlanProgress(repo, userId, program, view, tz, now, {
    includeAccessories: parsed.data.all === '1',
    withNextBars: parsed.data.next === '1',
  })
  return NextResponse.json({ programId: program.id, progress }, { headers: NO_STORE })
}

export const GET = withNoStore(handleGet)
