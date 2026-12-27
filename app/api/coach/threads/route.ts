import { NextResponse } from 'next/server'
import { z } from 'zod'
import { auth } from '@/auth'
import { getDb, ensureSchema } from '@/lib/data/postgres/client'
import { rateLimit } from '@/lib/rate-limit'
import { listThreads, listAppliedChanges, saveThreadState, saveThreadDelta, loadThreadState, NewThreadTooLargeError, ThreadFullError } from '@/lib/coach/threads'
import { CoachDeltaSchema, THREAD_FULL, THREAD_MISMATCH } from '@trainingai/shared/coach/delta'
import { errorLog } from '@trainingai/shared/logger'
import { reportServerError } from '@/lib/observability'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { withNoStore } from '@/lib/api/no-store'

// The same payload `coach` takes, on the way back to storage: 120 messages of up to 80 `z.unknown()`
// parts each. Sized by the same production measurement (max message 52,571 bytes) and the same
// reasoning — see `app/api/coach/route.ts`.
const MAX_BODY_BYTES = 8 * 1024 * 1024

const SaveSchema = z.object({
  threadId: z.string().uuid().nullable(),
  messages: z
    .array(z.object({ role: z.string().min(1).max(20), parts: z.array(z.unknown()).max(80) }).strict())
    .max(120),
}).strict()

// #4408: the full copy above, or a delta against the copy the phone knows the server holds. A body
// naming `base` is a delta; an older server knows neither and rejects it, and the phone saves in full.
const NO_STORE = { 'Cache-Control': 'private, no-store' }
const BodySchema = z.union([SaveSchema, CoachDeltaSchema])

/** History: applied changes (nearly free — the rows already exist) plus recent conversations. */
async function getHandler(req: Request) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  // Its own count, so reading history never uses up the saves' allowance.
  if (!rateLimit(`${userId}:coach-threads-read`, 60, 60_000)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  try {
    await ensureSchema()
    const db = getDb()
    const threadId = new URL(req.url).searchParams.get('threadId')

    if (threadId) {
      if (!z.uuid().safeParse(threadId).success) {
        return NextResponse.json({ error: 'Invalid thread id' }, { status: 400, headers: NO_STORE })
      }
      const thread = await loadThreadState(db, userId, threadId)
      if (!thread) return NextResponse.json({ error: 'Not found' }, { status: 404 })
      return NextResponse.json(thread, { headers: NO_STORE })
    }

    const [threads, changes] = await Promise.all([
      listThreads(db, userId),
      listAppliedChanges(db, userId),
    ])
    return NextResponse.json({ threads, changes }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    errorLog(error, 'API /coach/threads GET')
    reportServerError(error, { userId: userId, url: '/api/coach/threads' })
    return NextResponse.json({ error: 'Could not load history' }, { status: 500 })
  }
}

export async function POST(req: Request) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  if (!rateLimit(`${userId}:coach-threads`, 60, 60_000)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413, headers: NO_STORE })
      : NextResponse.json({ error: 'Invalid body' }, { status: 400, headers: NO_STORE })
  }
  const parsed = BodySchema.safeParse(read.body)
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request body' }, { status: 400, headers: NO_STORE })

  try {
    await ensureSchema()
    const body = parsed.data
    if ('base' in body) {
      const saved = await saveThreadDelta(getDb(), userId, body)
      if (!saved) return NextResponse.json({ error: THREAD_MISMATCH }, { status: 409, headers: NO_STORE })
      return NextResponse.json({ threadId: saved.id, revision: saved.revision }, { headers: NO_STORE })
    }
    const saved = await saveThreadState(getDb(), userId, body.threadId, body.messages)
    return NextResponse.json({ threadId: saved.id, revision: saved.revision }, { headers: NO_STORE })
  } catch (error) {
    if (error instanceof NewThreadTooLargeError) {
      return NextResponse.json({ error: 'Request too large' }, { status: 413, headers: NO_STORE })
    }
    if (error instanceof ThreadFullError) {
      return NextResponse.json({ error: THREAD_FULL }, { status: 413, headers: NO_STORE })
    }
    errorLog(error, 'API /coach/threads POST')
    reportServerError(error, { userId: userId, url: '/api/coach/threads' })
    return NextResponse.json({ error: 'Could not save' }, { status: 500 })
  }
}

export const GET = withNoStore(getHandler)
