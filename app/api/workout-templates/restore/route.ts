import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { refusalResponse, isRefusal } from '@/lib/api/route-errors'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { rateLimit } from '@/lib/rate-limit'
import { reportServerError } from '@/lib/observability'
import { logError } from '@/lib/observability/log-error'

// Undo of a program delete (#4145): clears the tombstone. One id; nothing else is read from the body.
const MAX_BODY_BYTES = 1024
const Body = z.object({ id: z.string().uuid() }).strict()

export async function POST(req: NextRequest) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  if (!rateLimit(`workout-templates-restore:${userId}`, 20, 60_000)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  const parsed = Body.safeParse(read.body ?? {})
  if (!parsed.success) return NextResponse.json({ error: 'Invalid body' }, { status: 400 })

  try {
    const program = await (await getRepository()).restoreProgram(userId, parsed.data.id)
    return NextResponse.json({ ok: true, program }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (e) {
    if (!isRefusal(e)) {
      reportServerError(e, { userId, url: '/api/workout-templates/restore' })
      logError('[workout-templates restore]', e)
    }
    return refusalResponse(e, 'Undo failed')
  }
}
