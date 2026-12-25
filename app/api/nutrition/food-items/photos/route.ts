import { NextResponse } from 'next/server'
import { z } from 'zod'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { FOOD_PHOTOS_MAX_IDS } from '@trainingai/shared/nutrition/food-photo'
import { invalidBodyResponse, tooManyRequests } from '@/lib/api/route-errors'

// An id is 39 bytes in the list; the slack covers the rest of the object.
const MAX_BODY_BYTES = FOOD_PHOTOS_MAX_IDS * 40 + 1024
const Body = z.object({ ids: z.array(z.string().uuid()).min(1).max(FOOD_PHOTOS_MAX_IDS) }).strict()
const headers = { 'Cache-Control': 'private, no-store' }

/**
 * #4429. The pictures of the named foods, for a phone that read them as versions and holds none or
 * an older one. A read, sent as a POST because the ids do not fit a URL. Another user's id and an
 * unknown id are both simply absent.
 */
export async function POST(req: Request) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers })
  if (!rateLimit(`${userId}:food-photos`, 120, 60_000)) return tooManyRequests()
  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413, headers })
      : NextResponse.json({ error: 'Invalid body' }, { status: 400, headers })
  }
  const parsed = Body.safeParse(read.body)
  if (!parsed.success) return invalidBodyResponse(parsed.error)
  const repo = await getRepository()
  return NextResponse.json({ photos: await repo.listFoodItemPhotos(userId, parsed.data.ids) }, { headers })
}
