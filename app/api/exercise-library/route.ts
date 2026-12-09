import { NextResponse } from 'next/server'
import { z } from 'zod'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'

// `?fields=muscles` is the phone's catalogue read: each exercise's name and muscles, which is all it
// keeps, without the instructions and equipment that make up most of the full response. No other
// value is accepted, and the full response without the query is unchanged.
const QuerySchema = z.object({ fields: z.literal('muscles').optional() }).strict()

export async function GET(req?: Request) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const params = req ? new URL(req.url).searchParams : new URLSearchParams()
  const query = QuerySchema.safeParse(Object.fromEntries(params))
  if (!query.success) return NextResponse.json({ error: 'Invalid query' }, { status: 400 })

  const repo = await getRepository()

  if (query.data.fields === 'muscles') {
    // Limited here only: the full read never had one, and the library screen leans on it.
    if (!rateLimit(`${userId}:exercise-library-muscles`, 60, 60_000)) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
    }
    // Read through the repository, not `getExerciseMuscleMap`'s five-minute cache: an exercise a person
    // adds (POST /api/exercises, the coach's swap) does not invalidate it, and the phone refreshes this
    // right after an upload, so it must see the new row at once.
    const exercises = await repo.listExerciseMuscleMap()
    return NextResponse.json({ exercises }, {
      headers: { 'Cache-Control': 'private, no-store' },
    })
  }

  const exercises = await repo.listExerciseLibrary()
  return NextResponse.json({ exercises }, {
    headers: { 'Cache-Control': 'private, no-store' },
  })
}
