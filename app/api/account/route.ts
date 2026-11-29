import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { rateLimit, peekRateLimit, refundRateLimit, settleRateLimitFlushes } from '@/lib/rate-limit'
import { reportServerError } from '@/lib/observability'
import { readOuraGrantBestEffort, revokeOuraGrantAfterCommit } from '@/lib/account/revoke-oura-grant'
import { clearSessionCookies } from '@/lib/auth/clear-session-cookies'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { ACCOUNT_DELETION_PHRASE } from '@trainingai/shared/user/account-deletion'
import { logError } from '@/lib/observability/log-error'
import { isBusyError } from '@trainingai/shared/errors'

// One short string. Anything bigger is not this request.
const MAX_BODY_BYTES = 1024
const DELETE_LIMIT = 3
const DELETE_WINDOW_MS = 60 * 60 * 1000
const DELETE_LIMIT_KEY = (userId: string) => `account-delete:${userId}`
// A busy answer holds a pool connection for the lock wait (~4 s) and gives its delete attempt back, so
// it needs a cap of its own or a locked user could loop it forever (review of #4192, #4194).
const BUSY_LIMIT = 10
const BUSY_LIMIT_KEY = (userId: string) => `account-delete-busy:${userId}`

// `.strict()` is the cross-user guard as much as the phrase check: the account deleted is ALWAYS the
// session's own, and a body that tries to name another one (`userId`, `id`, …) is refused rather
// than ignored, so a caller can never believe they deleted someone else.
const BodySchema = z.object({ confirm: z.literal(ACCOUNT_DELETION_PHRASE) }).strict()

/**
 * #2120 — delete the signed-in user's own account, immediately and irreversibly.
 *
 * Fails closed at every step: no session is 401, a missing or wrong phrase is 400, and a failed
 * deletion is 500 with nothing removed (it is one transaction). On success the session is over in
 * two independent ways — the cookie is cleared on this response, and the token itself is dead,
 * because `auth()` re-reads the users row on every call and a missing row is deactivation
 * (`refreshIsActiveClaim`), so a copy of the token held elsewhere (the ring service, a bearer
 * client, another device) is refused too.
 */
export async function DELETE(req: NextRequest) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // The busy cap is already spent: refuse before anything holds a pool connection for the lock wait, and
  // without spending a delete attempt (review of #4195).
  if (!peekRateLimit(BUSY_LIMIT_KEY(userId), BUSY_LIMIT)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  // Generous for a typo or a dropped connection, tight enough that it is never a loop.
  if (!rateLimit(DELETE_LIMIT_KEY(userId), DELETE_LIMIT, DELETE_WINDOW_MS)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  const parsed = BodySchema.safeParse(read.body)
  if (!parsed.success) {
    const namedSomethingElse = parsed.error.issues.some(i => i.code === 'unrecognized_keys')
    return NextResponse.json(
      { error: namedSomethingElse ? 'This deletes only your own account. Send the phrase and nothing else.' : `Type ${ACCOUNT_DELETION_PHRASE} to confirm.` },
      { status: 400 },
    )
  }

  // The limiter writes its row in the background; let this request's land before the deletion
  // purges the user's keys, rather than after it.
  await settleRateLimitFlushes()

  let result
  let ouraToken: string | null = null
  try {
    const repo = await getRepository()
    // Read the Oura token now, revoke it only once the deletion has committed.
    ouraToken = await readOuraGrantBestEffort(repo, userId, req.nextUrl.pathname)
    result = await repo.deleteAccount(userId)
  } catch (err) {
    // #4162: the deletion gave up waiting for a lock. It rolled back whole, so nothing was deleted.
    if (isBusyError(err)) {
      // Spend the busy key first. Only while under its cap is the delete attempt given back (it was not the
      // person's doing, so three busy answers do not end in "Try again in an hour"); past it the attempt stays
      // spent, so the three-an-hour limit still bounds the loop.
      if (!rateLimit(BUSY_LIMIT_KEY(userId), BUSY_LIMIT, DELETE_WINDOW_MS)) {
        return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
      }
      refundRateLimit(DELETE_LIMIT_KEY(userId), DELETE_WINDOW_MS)
      return NextResponse.json({ error: err.message, busy: true }, { status: 409, headers: { 'Cache-Control': 'private, no-store' } })
    }
    logError('[account] deletion failed', err)
    reportServerError(err, { userId, url: req.nextUrl.pathname })
    return NextResponse.json(
      { error: 'Your account could not be deleted, and nothing was removed. Try again.' },
      { status: 500 },
    )
  }
  if (!result.deleted) return NextResponse.json({ error: 'Account not found' }, { status: 404 })
  await revokeOuraGrantAfterCommit(ouraToken, userId, new URL(req.url).pathname)

  const res = NextResponse.json(
    { ok: true, deleted: true, signedOut: true, anonymised: result.anonymised, purged: result.purged },
    { headers: { 'Cache-Control': 'private, no-store' } },
  )
  clearSessionCookies(req, res)
  return res
}
