import { inArray, desc, and, isNull } from 'drizzle-orm'
import type { getDb } from '../client'
import * as s from '../schema'
import type { FeedEvent, FeedUser } from '@trainingai/shared/types/friends'
import { profileDisplayName } from '@trainingai/shared/greeting'

type Db = ReturnType<typeof getDb>

/** How many of each kind the feed reads, and how many events it keeps. One number each, so the
 *  reactions' "would the feed show this?" check can never drift from what the feed shows. */
export const READ_PER_KIND = 50
export const KEEP = 50

/**
 * What `GET /api/friends/feed` shows a viewer: their accepted friends' latest records and finished
 * sessions, newest first, cut to the window. Reactions (#4680) ask the same function whether an
 * event is one the viewer could see, so a reaction can never reach an event the feed would hide.
 *
 * `friendIds` is the viewer's accepted friends and nothing else; the caller has already read it.
 */
export async function loadFriendFeed(db: Db, friendIds: string[]): Promise<{ events: FeedEvent[]; users: Record<string, FeedUser> }> {
  if (friendIds.length === 0) return { events: [], users: {} }

  const [prRows, sessionRows, friendRows] = await Promise.all([
    db.select({
      id: s.personalRecords.id,
      userId: s.personalRecords.userId,
      exerciseName: s.personalRecords.exerciseName,
      estimated1rm: s.personalRecords.estimated1rm,
      achievedAt: s.personalRecords.achievedAt,
    }).from(s.personalRecords)
      .where(inArray(s.personalRecords.userId, friendIds))
      .orderBy(desc(s.personalRecords.achievedAt))
      .limit(READ_PER_KIND),

    db.select({
      id: s.workoutSessions.id,
      userId: s.workoutSessions.userId,
      startedAt: s.workoutSessions.startedAt,
      completedAt: s.workoutSessions.completedAt,
    }).from(s.workoutSessions)
      .where(and(inArray(s.workoutSessions.userId, friendIds), isNull(s.workoutSessions.deletedAt)))
      .orderBy(desc(s.workoutSessions.startedAt))
      .limit(READ_PER_KIND),

    db.select({
      id: s.users.id,
      displayName: s.users.displayName,
      name: s.users.name,
      avatar: s.users.avatar,
      equippedTitle: s.users.equippedTitle,
    }).from(s.users).where(inArray(s.users.id, friendIds)),
  ])

  const userMap = new Map(friendRows.map(u => [u.id, u]))

  const events: FeedEvent[] = []

  for (const pr of prRows) {
    const user = userMap.get(pr.userId)
    if (!user) continue
    events.push({
      type: 'pr',
      userId: pr.userId,
      displayName: profileDisplayName(user) ?? 'Unknown',
      // The avatar is sent once per friend in `users`, not on every event.
      avatar: null,
      equippedTitle: user.equippedTitle,
      payload: { exerciseName: pr.exerciseName, weightKg: pr.estimated1rm },
      occurredAt: pr.achievedAt.toISOString(),
      eventKind: 'pr',
      eventId: pr.id,
    })
  }

  for (const ws of sessionRows) {
    const user = userMap.get(ws.userId)
    if (!user || !ws.completedAt) continue
    events.push({
      type: 'achievement',
      userId: ws.userId,
      displayName: profileDisplayName(user) ?? 'Unknown',
      // The avatar is sent once per friend in `users`, not on every event.
      avatar: null,
      equippedTitle: user.equippedTitle,
      payload: { achievementName: 'Workout completed' },
      occurredAt: ws.completedAt.toISOString(),
      eventKind: 'session',
      eventId: ws.id,
    })
  }

  events.sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime())

  const kept = events.slice(0, KEEP)
  // Each friend once, keyed by id, and only those the kept events name — an avatar is a data URI
  // and repeating it on every event multiplied the response by the number of events.
  const users: Record<string, FeedUser> = {}
  for (const e of kept) {
    if (users[e.userId]) continue
    const u = userMap.get(e.userId)!
    users[e.userId] = { displayName: e.displayName, avatar: u.avatar, equippedTitle: u.equippedTitle }
  }
  return { events: kept, users }
}
