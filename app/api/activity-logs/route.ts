import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { DEFAULT_TZ, shiftDateStr, todayInTz } from '@trainingai/shared/date-utils'
import { z } from 'zod'
import { ActivityLogBody, activityClashMessage, deriveEndTime, sameActivity } from '@trainingai/shared/validation/activity-log'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { rateLimit } from '@/lib/rate-limit'
import { tooManyRequests } from '@/lib/api/route-errors'
import { withNoStore } from '@/lib/api/no-store'

// One activity log: a date, a type, a duration and a few optional numbers.
const MAX_BODY_BYTES = 8 * 1024

async function getHandler(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const tz = session.user.timezone ?? DEFAULT_TZ
  const { searchParams } = new URL(req.url)
  const days = Math.min(parseInt(searchParams.get('days') ?? '14', 10) || 14, 90)

  const today = todayInTz(tz)
  const from = shiftDateStr(today, -(days - 1))

  const repo = await getRepository()
  const activityLogs = await repo.listActivityLogs(session.user.id, from, today)
  return NextResponse.json({ activityLogs }, { headers: { 'Cache-Control': 'private, no-store' } })
}

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${session.user.id}:activity-logs`, 60, 60_000)) return tooManyRequests()

  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid body' }, { status: 400 })
  }
  const body = ActivityLogBody.safeParse(read.body)
  if (!body.success) return NextResponse.json({ error: 'Invalid body' }, { status: 400 })

  const { startTime, durationMin, endTime: providedEndTime } = body.data
  const endTime = deriveEndTime(startTime, durationMin, providedEndTime)

  const repo = await getRepository()
  // The session's timezone saves the zone-minutes drop its own read of it (#3862).
  const tz = session.user.timezone
  // #5012: the minute holds one activity, and the first one stays. The id chosen here says whether
  // this request stored it; if not, the sender is told whether it was its own retry.
  const id = randomUUID()
  const sent = { ...body.data, endTime }
  const activityLog = await repo.saveActivityLog(session.user.id, { ...sent, id }, { pastTombstone: true, ...(tz ? { tz } : {}) })
  if (activityLog.id === id) return NextResponse.json({ activityLog, outcome: 'saved' }, { status: 201 })
  if (sameActivity(sent, activityLog)) return NextResponse.json({ activityLog, outcome: 'already_saved' })
  return NextResponse.json(
    { error: activityClashMessage(body.data.date, startTime!), outcome: 'different_activity' },
    { status: 409 },
  )
}

const DeleteBody = z.object({ id: z.string().uuid() }).strict()

export async function DELETE(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${session.user.id}:activity-logs`, 60, 60_000)) return tooManyRequests()

  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid body' }, { status: 400 })
  }
  const body = DeleteBody.safeParse(read.body)
  if (!body.success) return NextResponse.json({ error: 'Invalid body' }, { status: 400 })

  const repo = await getRepository()
  const deleted = await repo.deleteActivityLog(session.user.id, body.data.id)
  // Q-556: activity logs are now deleted through the outbox (Q-328), so the race that made a 404
  // unsafe here — a row created via `queueMutation` but not yet pushed — is reconciled by the push
  // arm rather than surfaced to the user. Match every sibling delete: 404 for both a nonexistent id
  // and someone else's.
  if (!deleted) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  return NextResponse.json({ success: true, deleted })
}

export const GET = withNoStore(getHandler)
