import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'
import { withNoStore } from '@/lib/api/no-store'
import { invalidUuidResponse, tooManyRequests } from '@/lib/api/route-errors'

/** #5019. Switches one of the caller's own keys off. It stops working on its next request. */
async function deleteHandler(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { id } = await params
  const bad = invalidUuidResponse(id)
  if (bad) return bad
  if (!rateLimit(`assistant-key-revoke:${session.user.id}`, 60, 60_000)) return tooManyRequests()

  const repo = await getRepository()
  // Not the caller's, unknown and already revoked answer alike.
  const revoked = await repo.revokeAssistantKey(session.user.id, id)
  if (!revoked) return NextResponse.json({ error: 'Key not found' }, { status: 404 })
  return NextResponse.json({ ok: true })
}

export const DELETE = withNoStore(deleteHandler)
