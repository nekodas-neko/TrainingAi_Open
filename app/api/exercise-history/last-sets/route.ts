import { NextResponse } from 'next/server'
import { z } from 'zod'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'
import { withNoStore } from '@/lib/api/no-store'
import { lastSetOf } from '@trainingai/shared/workout/last-set'

// #5035: the last set of every lift the caller has logged, for the phone's exercise library, which
// otherwise knows only the lifts whose history it happens to hold. It takes no parameters.
const QuerySchema = z.object({}).strict()

async function getHandler(req: Request) {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!QuerySchema.safeParse(Object.fromEntries(new URL(req.url).searchParams)).success) {
    return NextResponse.json({ error: 'Invalid query' }, { status: 400 })
  }
  if (!rateLimit(`${userId}:exercise-last-sets`, 60, 60_000)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  const repo = await getRepository()
  // The ids are what a change still queued on the phone names, so it can be laid over this answer.
  const lifts = (await repo.listLastSets(userId)).flatMap(row => {
    const set = lastSetOf([row.weightKg], [row.reps])
    return set
      ? [{
          name: row.name,
          loggedAt: row.loggedAt.toISOString(),
          weightKg: set.weight,
          reps: set.reps,
          exerciseLogId: row.exerciseLogId,
          workoutSessionId: row.workoutSessionId,
        }]
      : []
  })
  return NextResponse.json({ lifts }, { headers: { 'Cache-Control': 'private, no-store' } })
}

export const GET = withNoStore(getHandler)
