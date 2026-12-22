import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { todayInTz, DEFAULT_TZ } from '@trainingai/shared/date-utils'
import { InjuryCreateSchema } from '@trainingai/shared/validation/injury'
import { isLockWaitTimeout } from '@/lib/api/route-errors'
import { rateLimit } from '@/lib/rate-limit'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { withNoStore } from '@/lib/api/no-store'

// One injury with its notes.
const MAX_BODY_BYTES = 16 * 1024

async function getHandler() {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const repo = await getRepository()
  const injuries = await repo.listInjuries(session.user.id)
  return NextResponse.json(injuries, { headers: { "Cache-Control": "private, no-store" } })
}

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // #4453: each call opens a transaction and takes an advisory lock, so it is bounded like its sibling log writes (mood: 60 a minute).
  if (!rateLimit(`injuries:${session.user.id}`, 60, 60_000)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  // Q-484: this route had no schema while its PATCH sibling had a complete one, so a 10 MB `notes`
  // was accepted and stored, and an unvalidated `startedDate` of "not-a-date" reached the date
  // arithmetic and 500'd. Same bounds as the PATCH now, from one definition.
  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid body' }, { status: 400 })
  }
  const parsed = InjuryCreateSchema.safeParse(read.body)
  if (!parsed.success) return NextResponse.json({ error: 'Invalid body' }, { status: 400 })
  const { muscleName, severity, notes, startedDate } = parsed.data

  const tz = session.user.timezone ?? DEFAULT_TZ
  // Slashes are accepted by the schema (localDateString's shape); the DATE column must get dashes.
  const date = startedDate?.replace(/\//g, '-') ?? todayInTz(tz)

  const repo = await getRepository()
  // #4426: the Coach's rule for an area that already has an active injury (`lib/coach/domains/injury.ts`),
  // so a hand-logged injury and a Coach-logged one cannot stack two live rows for one area. The area is
  // matched by the one key (`packages/shared/src/injury-area.ts`: trimmed, inner whitespace collapsed, case
  // ignored) under the same per-user, per-area lock, and stored in its normal form.
  //   - No active injury of that area: a new row is created, answered 201.
  //   - One exists: it is updated, never stacked. The severity is written; the note is written only when the
  //     request carries a real one (absent, null, empty and whitespace-only all leave the stored note), and the stored area, start date and
  //     id are kept. Answered 200 with that row. A repeat that changes nothing writes nothing.
  // The response body is the injury row either way, as before.
  try {
    const { injury, created } = await repo.logActiveInjury(session.user.id, {
      muscleName,
      severity,
      // A note that was not given is not a note: absent, null and empty or whitespace-only (the web sheet
      // always sends `notes: ... || null`) all leave an existing injury's note alone. The severity sent is
      // still written, because the person chose it.
      notes: notes?.trim() || undefined,
      startedDate: date,
    })
    return NextResponse.json(injury, { status: created ? 201 : 200 })
  } catch (err) {
    // The per-area lock waits a bounded time; a holder that outlasts it is a retry, not a fault.
    if (isLockWaitTimeout(err)) {
      return NextResponse.json({ error: 'Busy, try again', busy: true }, { status: 503 })
    }
    throw err
  }
}

export const GET = withNoStore(getHandler)
