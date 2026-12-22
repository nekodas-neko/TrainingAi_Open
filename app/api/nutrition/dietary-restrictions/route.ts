import { NextResponse } from 'next/server'
import { z } from 'zod'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import type { DietaryRestriction, UserDietaryRestriction } from '@trainingai/shared/types/nutrition'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { invalidBodyResponse, tooManyRequests } from '@/lib/api/route-errors'
import { rateLimit } from '@/lib/rate-limit'
import { withNoStore } from '@/lib/api/no-store'

// A short list of restrictions.
const MAX_BODY_BYTES = 16 * 1024

export interface DietaryRestrictionsResponse {
  /** The seeded catalogue, for the searchable picker. Global — no personal data. */
  catalogue: DietaryRestriction[]
  /** This user's current selections. */
  mine: UserDietaryRestriction[]
}

const PutSchema = z.object({
  entries: z.array(z.object({
    restrictionId: z.string().uuid(),
    severity: z.enum(['avoid', 'allergy']),
  }).strict()).max(60),
}).strict()

async function getHandler() {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const repo = await getRepository()
  const [catalogue, mine] = await Promise.all([
    repo.listDietaryRestrictions(),
    repo.listUserDietaryRestrictions(userId),
  ])
  return NextResponse.json<DietaryRestrictionsResponse>({ catalogue, mine }, {
    headers: { 'Cache-Control': 'private, no-store' },
  })
}

/** Replace the whole set — the picker already knows the complete desired state. */
export async function PUT(req: Request) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${userId}:dietary-restrictions`, 30, 60_000)) return tooManyRequests()

  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const parsed = PutSchema.safeParse(read.body)
  if (!parsed.success) {
    return invalidBodyResponse(parsed.error)
  }

  const repo = await getRepository()
  const mine = await repo.replaceUserDietaryRestrictions(userId, parsed.data.entries)
  return NextResponse.json({ mine })
}

export const GET = withNoStore(getHandler)
