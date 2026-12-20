import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { adminRateLimited } from '@/lib/admin/rate-limit'
import { requireAdmin, adminErrorResponse } from '@/lib/admin'
import { requireOwnerSession } from '@/lib/admin/claude-token-auth'
import { withNoStore } from '@/lib/api/no-store'

async function getHandler() {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // Q-548 — the bare catch here covered the READ as well, so a failed query answered 403 and read
  // as a permissions problem. The check answers 403 or 503; the read is outside it and surfaces as
  // the fault it is.
  try {
    await requireAdmin(session.user.id, session.user.isAdmin)
  } catch (err) {
    return adminErrorResponse(err)
  }
  const limited = adminRateLimited(session.user.id, 'feedback')
  if (limited) return limited
  // #3951: feedback is every account's free text, so only the owner reads it. Any other admin gets
  // the same refusal as db-query and db-snapshot (#3657); an owner that cannot be resolved refuses all.
  const owner = await requireOwnerSession(session.user.id)
  if (!owner.ok) return NextResponse.json({ error: owner.error }, { status: owner.status })

  const repo = await getRepository()
  const submissions = await repo.listFeedback()
  return NextResponse.json(submissions)
}

export const GET = withNoStore(getHandler)
