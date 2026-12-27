import { nameFaultPerson, withFaultAnswers } from '@/lib/api/fault-answers'
import { noStoreJson, withNoStore } from '@/lib/api/no-store'
import { auth } from '@/auth'
import { getRepositoryAsync } from '@/lib/data'
import { getDb } from '@/lib/data/postgres/client'
import { loadFriendFeed } from '@/lib/data/postgres/slices/friend-feed'
import type { FeedResponse } from '@trainingai/shared/types/friends'
import { rateLimit } from '@/lib/rate-limit'

async function handleGet() {
  const session = await auth()
  if (!session?.user?.id) return noStoreJson({ error: 'Unauthorized' }, { status: 401 })
  nameFaultPerson(session.user.id)
  if (!rateLimit(`friends-feed:${session.user.id}`, 30, 60_000)) {
    return noStoreJson({ error: 'Too many requests' }, { status: 429 })
  }

  const repo = await getRepositoryAsync()
  const friendIds = await repo.getFriendIds(session.user.id)

  if (friendIds.length === 0) return noStoreJson({ events: [], users: {} } satisfies FeedResponse)

  const { events, users } = await loadFriendFeed(getDb(), friendIds)
  return noStoreJson({ events, users } satisfies FeedResponse)
}

export const GET = withNoStore(withFaultAnswers('/api/friends/feed', handleGet))
