import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { todayInTz, DEFAULT_TZ } from '@trainingai/shared/date-utils'
import { SupplementCreateSchema } from '@trainingai/shared/validation/supplement'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { rateLimit } from '@/lib/rate-limit'
import { tooManyRequests } from '@/lib/api/route-errors'
import { withNoStore } from '@/lib/api/no-store'

// One supplement.
const MAX_BODY_BYTES = 16 * 1024

async function getHandler() {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const tz = session.user.timezone ?? DEFAULT_TZ
  const repo = await getRepository()
  const supplements = await repo.listSupplements(session.user.id, todayInTz(tz))
  return NextResponse.json(supplements, { headers: { "Cache-Control": "private, no-store" } })
}

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${session.user.id}:supplements`, 60, 60_000)) return tooManyRequests()

  // Q-484: unbounded before — a 300,002-character name and a 100,000-character dose were stored in
  // full, while the PATCH sibling capped both at 200. Same bounds now, from one definition.
  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid body' }, { status: 400 })
  }
  const parsed = SupplementCreateSchema.safeParse(read.body)
  if (!parsed.success) return NextResponse.json({ error: 'Invalid body' }, { status: 400 })
  const body = parsed.data

  const repo = await getRepository()
  const supplement = await repo.createSupplement(session.user.id, {
    name: body.name.trim(),
    dose: body.dose?.trim() || null,
    defaultAmount: body.defaultAmount ?? null,
    unit: body.unit?.trim() || null,
    startedOn: body.startedOn ?? null,
    stoppedOn: body.stoppedOn ?? null,
    dosePrompt: body.dosePrompt ?? false,
    reminderEnabled: body.reminderEnabled ?? false,
    reminderTime: body.reminderTime ?? null,
    sortOrder: body.sortOrder ?? 0,
    active: body.active ?? true,
  })
  return NextResponse.json(supplement, { status: 201 })
}

export const GET = withNoStore(getHandler)
