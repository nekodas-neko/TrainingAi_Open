import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { normalizeEmail } from '@trainingai/shared/validation/email'
import { getRepository } from '@/lib/data'
import { requireAdmin, adminErrorResponse } from '@/lib/admin'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { withNoStore } from '@/lib/api/no-store'

// One email address.
const MAX_BODY_BYTES = 4 * 1024

/**
 * Returns the response to send, or null to proceed. The three verbs previously caught
 * `requireAdmin` and echoed the caught message with the status matched out of its text — so a DB
 * outage inside the admin check answered 403 with the connection error as the body (Q-320). A
 * failure to *check* is an outage (503), not a refusal.
 */
async function adminGate(): Promise<NextResponse | null> {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    await requireAdmin(session.user.id, session.user.isAdmin)
  } catch (e) {
    return adminErrorResponse(e)
  }
  return null
}

async function getHandler() {
  const denied = await adminGate()
  if (denied) return denied
  const repo = await getRepository()
  const emails = await repo.listInvites()
  return NextResponse.json({ emails })
}

export async function POST(req: NextRequest) {
  const denied = await adminGate()
  if (denied) return denied
  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  const { email } = (read.body ?? {}) as { email?: unknown }
  if (!email || typeof email !== 'string') {
    return NextResponse.json({ error: 'email required' }, { status: 400 })
  }
  const repo = await getRepository()
  await repo.addInvite(normalizeEmail(email))
  return NextResponse.json({ ok: true })
}

export async function DELETE(req: NextRequest) {
  const denied = await adminGate()
  if (denied) return denied
  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  const { email } = (read.body ?? {}) as { email?: unknown }
  if (typeof email !== 'string' || !email) return NextResponse.json({ error: 'email required' }, { status: 400 })
  const repo = await getRepository()
  // The SAME normalisation POST applies. `removeInvite` is an exact-match delete on the stored
  // value, which POST lowercases and trims — so passing the raw string here made a delete typed as
  // `Foo@Bar.com ` match nothing while still answering `{ ok: true }`. A revoked invite that was
  // never revoked is the worst possible silent failure on this route.
  await repo.removeInvite(normalizeEmail(email))
  return NextResponse.json({ ok: true })
}

export const GET = withNoStore(getHandler)
