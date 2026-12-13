import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getRepositoryAsync } from '@/lib/data'
import { getDb } from '@/lib/data/postgres/client'
import { loadFriendFeed } from '@/lib/data/postgres/slices/friend-feed'
import type { FeedResponse } from '@trainingai/shared/types/friends'
import { rateLimit } from '@/lib/rate-limit'

export async function GET() {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`friends-feed:${session.user.id}`, 30, 60_000)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  const repo = await getRepositoryAsync()
  const friendIds = await repo.getFriendIds(session.user.id)

  if (friendIds.length === 0) return NextResponse.json({ events: [], users: {} } satisfies FeedResponse, { headers: { 'Cache-Control': 'private, no-store' } })

  const { events, users } = await loadFriendFeed(getDb(), friendIds)
  return NextResponse.json({ events, users } satisfies FeedResponse, { headers: { "Cache-Control": "private, no-store" } })
}
