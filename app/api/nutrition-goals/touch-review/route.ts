import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'
import { tooManyRequests } from '@/lib/api/route-errors'

export async function POST() {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${userId}:nutrition-goals-touch-review`, 30, 60_000)) return tooManyRequests()

  const repo = await getRepository()
  await repo.touchLastGoalReviewAt(userId)

  return NextResponse.json({ success: true })
}
