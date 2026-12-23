import { NextRequest, NextResponse } from 'next/server'
import { withNoStore } from '@/lib/api/no-store'
import { z } from 'zod'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { ACTIVITY_LEVELS, FITNESS_GOALS } from '@trainingai/shared/types/user'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { isCalendarDate } from '@trainingai/shared/date-utils'
import { promptSafeLine } from '@trainingai/shared/ai/untrusted-text'
import { hasVisibleCharacter } from '@trainingai/shared/validation/visible-name'
import { invalidBodyResponse, withRouteErrors, tooManyRequests } from '@/lib/api/route-errors'
import { rateLimit } from '@/lib/rate-limit'

// Eight fields, the longest capped at 100 characters by the schema below. 8 KB is generous.
const MAX_BODY_BYTES = 8 * 1024

/** An IANA zone `Intl` knows. A stored unknown zone makes `todayInTz` throw on every day-windowed route. */
function isKnownTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: tz })
    return true
  } catch {
    return false
  }
}

const ProfileSchema = z.object({
  // A display name reaches other people's screens and the trainee's prompts (a copied style is
  // named after its trainer), so it is stored as one clean line with something a person can see.
  displayName:   z.string().min(1).max(100).transform(promptSafeLine).refine(hasVisibleCharacter, 'Display name is empty').optional().nullable(),
  heightCm:      z.number().min(50).max(300).optional().nullable(),
  dateOfBirth:   z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isCalendarDate, 'Not a real calendar date').optional().nullable(),
  weightGoalKg:  z.number().min(20).max(500).optional().nullable(),
  timezone:      z.string().max(60).refine(isKnownTimeZone, 'Unknown timezone').optional().nullable(),
  sex:           z.enum(['male', 'female', 'other']).optional().nullable(),
  activityLevel: z.enum([...ACTIVITY_LEVELS]).optional().nullable(),
  fitnessGoal:   z.enum([...FITNESS_GOALS]).optional().nullable(),
}).strict()

/** The keys `ProfileSchema` accepts, as data — so the PATCH forwarding cannot drift from it. */
const PROFILE_FIELDS = Object.keys(ProfileSchema.shape) as (keyof typeof ProfileSchema.shape)[]

// `withRouteErrors`: during a database fault `auth()` throws `AuthCheckUnavailableError`, answered
// here as a JSON 503. Preview's launch and foreground check reads this route and signs out on its
// JSON 401, so a fault must never reach it as one.
async function handleGet() {
  return withRouteErrors(readProfile)
}

export const GET = withNoStore(handleGet)

async function readProfile() {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const repo = await getRepository()
  // LB-180: a pure read of the users row. It used to add `workoutCount`, which nothing read. That
  // count made every workout completion a writer of `more-user-profile`, and was the only thing
  // keeping that key off `freshWithinTtl`.
  const userWithHash = await repo.getUserCredentials(session.user.id)
  if (!userWithHash) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  // `sessionsValidFrom` and `signInsValidFrom` are the server's own cutoffs (the client reads
  // `/api/account/data-epoch`); neither is sent (#3435, #3829).
  const { passwordHash, sessionsValidFrom: _cutoff, signInsValidFrom: _signInCutoff, ...user } = userWithHash
  // #5022: the one write here. An account made before codes were given at registration has none.
  if (!user.friendCode) user.friendCode = await repo.giveMissingFriendCode(user.id)
  return NextResponse.json(
    { user, hasPassword: !!passwordHash, signInProviders: await repo.getUserProviders(user.id) },
    { headers: { "Cache-Control": "private, no-store" } },
  )
}

export async function PATCH(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${session.user.id}:user-profile`, 30, 60_000)) return tooManyRequests()

  // `safeParse(await req.json())` threw on malformed JSON before the schema could answer, so a bad
  // body was a 500 rather than the 400 the schema would have given it.
  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const parsed = ProfileSchema.safeParse(read.body)
  if (!parsed.success) {
    return invalidBodyResponse(parsed.error)
  }
  // BF-78. Forward only the keys the request actually sent, so `omitted` and `sent as null` stop
  // meaning the same thing. The old shape mapped every field through `?? undefined`, which
  // collapsed the two — an explicit `heightCm: null` became indistinguishable from not mentioning
  // height, and no field could ever be cleared. `sex` was already the exception, and its
  // `!== undefined` test is the pattern the rest now follow.
  const patch: Parameters<Awaited<ReturnType<typeof getRepository>>['updateUserProfile']>[1] = {}
  for (const key of PROFILE_FIELDS) {
    if (key in parsed.data) {
      // Each key's type is checked by the schema above; the loop is what keeps the eight in step.
      ;(patch as Record<string, unknown>)[key] = parsed.data[key]
      // `users.height_cm` is an integer: a decimal already queued on a phone is rounded, not refused.
      if (key === 'heightCm' && typeof parsed.data.heightCm === 'number') patch.heightCm = Math.round(parsed.data.heightCm)
    }
  }

  const repo = await getRepository()
  const { sessionsValidFrom: _cutoff, signInsValidFrom: _signInCutoff, ...user } = await repo.updateUserProfile(session.user.id, patch)
  return NextResponse.json({ user })
}
