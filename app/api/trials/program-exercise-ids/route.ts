import { NextResponse } from 'next/server'
import { z } from 'zod'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { reportServerError } from '@/lib/observability'
import { rateLimit } from '@/lib/rate-limit'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const query = z.object({ programId: z.string().uuid() }).strict()

/**
 * The read behind the Trials that match exercises by id (#4835): for one of the signed-in account's own programs,
 * each live session and each live exercise in it by position, with the shared exercise library id. The programs
 * read on the phone carries no exercise id (its strict write schema would reject one on an installed phone), so
 * this is a separate read. A received program is the account's own copy, so its id works here too.
 *
 * `exerciseId` is null when the exercise has no library row or the row is someone's own addition (`created_by`
 * set): a custom row's id never leaves the server. The owner is the session's user, never a parameter, and is
 * checked on the program in SQL: another account's program, a deleted one and one that does not exist all answer
 * 404 alike. Ids and positions only. Read-only.
 */
export async function GET(req: Request) {
  let userId: string | undefined
  try {
    const session = await auth()
    userId = session?.user?.id
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE })
    if (!rateLimit(`trials-program-exercise-ids:${userId}`, 30, 60 * 1000)) {
      return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429, headers: NO_STORE })
    }
    // A repeated key is ambiguous (`Object.fromEntries` would keep the last): refuse it rather than pick one.
    const params = new URL(req.url).searchParams
    const keys = [...params.keys()]
    if (new Set(keys).size !== keys.length || params.getAll('programId').length !== 1) {
      return NextResponse.json({ error: 'Invalid programId' }, { status: 400, headers: NO_STORE })
    }
    const parsed = query.safeParse(Object.fromEntries(params))
    if (!parsed.success) return NextResponse.json({ error: 'Invalid programId' }, { status: 400, headers: NO_STORE })
    const repo = await getRepository()
    const answer = await repo.programExerciseIds(userId, parsed.data.programId)
    if (!answer) return NextResponse.json({ error: 'Program not found' }, { status: 404, headers: NO_STORE })
    return NextResponse.json(answer, { headers: NO_STORE })
  } catch (e: unknown) {
    reportServerError(e, { userId, url: '/api/trials/program-exercise-ids' })
    return NextResponse.json({ error: 'Could not load the program' }, { status: 500, headers: NO_STORE })
  }
}
