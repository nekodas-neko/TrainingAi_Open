import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getRepositoryAsync } from '@/lib/data'
import { getDb } from '@/lib/data/postgres/client'
import { sql, eq } from 'drizzle-orm'
import * as s from '@/lib/data/postgres/schema'
import { computeAchievements } from '@/lib/achievements'
import { DEFAULT_TZ } from '@trainingai/shared/date-utils'
import { shownTrophyIds } from '@trainingai/shared/achievement-display'
import { achievementsForFriend } from '@trainingai/shared/sharing/achievement-side'
import { invalidUuidResponse, tooManyRequests } from '@/lib/api/route-errors'
import type { PublicProfile } from '@trainingai/shared/types/friends'
import { rateLimit } from '@/lib/rate-limit'
import { withNoStore } from '@/lib/api/no-store'
// Pulls in the compile-time check that "Who sees what" lists every field this route and the leaderboard return (#4840). The phone
// cannot import it (web-only types), so a server route is where it is read; the import runs nothing but constants.
import '@trainingai/shared/sharing/what-others-see-fields'

async function getHandler(_req: Request, { params }: { params: Promise<{ userId: string }> }) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`${session.user.id}:friend-profile`, 60, 60_000)) return tooManyRequests()

  const { userId } = await params
  const badId = invalidUuidResponse(userId)
  if (badId) return badId
  const repo = await getRepositoryAsync()

  // Verify friendship (or self)
  if (userId !== session.user.id) {
    const friendIds = await repo.getFriendIds(session.user.id)
    if (!friendIds.includes(userId)) {
      return NextResponse.json({ error: 'Not a friend' }, { status: 403 })
    }
  }

  const db = getDb()
  // `.then` runs it once: a query builder awaited twice would read twice.
  const userRead = db.select().from(s.users).where(eq(s.users.id, userId)).limit(1).then(rows => rows)
  // #5011: badges count in their owner's days, not the viewer's. With the viewer's, changing your own
  // timezone and watching which badges move would narrow down what time of day a friend trains.
  const badgesRead = userId === session.user.id
    ? computeAchievements(userId, session.user.timezone ?? DEFAULT_TZ)
    : userRead.then(rows => (rows[0] ? computeAchievements(userId, rows[0].timezone ?? DEFAULT_TZ) : null))

  const [userRow, distanceRes, badges] = await Promise.all([
    userRead,
    db.execute(sql`
      SELECT COALESCE(SUM(distance_km), 0)::float AS total
      FROM activity_logs
      WHERE user_id = ${userId}::uuid
    `),
    badgesRead,
  ])

  const user = userRow[0]
  if (!user || !badges) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const achievementsResult = badges

  const totalDistanceKm = Number((distanceRes.rows[0] as { total: number })?.total ?? 0)

  const unlocked = achievementsResult.achievements.filter(a => a.unlocked)
  const unlockedAchievementIds = unlocked.map(a => a.id)
  const trophyCase = shownTrophyIds(unlocked, user.trophyPins)

  // `satisfies` makes a field added here that the profile type (and so "Who sees what") does not list a type error.
  const profile = {
    id: user.id,
    displayName: user.displayName,
    name: user.name,
    avatar: user.avatar,
    friendCode: user.friendCode,
    equippedTitle: user.equippedTitle,
    level: achievementsResult.level,
    levelLabel: achievementsResult.levelLabel,
    xp: achievementsResult.xp,
    currentLevelXp: achievementsResult.currentLevelXp,
    nextLevelXp: achievementsResult.nextLevelXp,
    lifetimeSessions: achievementsResult.lifetimeStats.sessions,
    lifetimeVolumeKg: achievementsResult.lifetimeStats.totalVolumeKg,
    bestStreak: achievementsResult.lifetimeStats.bestStreak,
    totalDistanceKm,
    trophyCase,
    unlockedAchievementIds,
    // #4843: your own profile keeps every figure; a friend gets no health figure beyond the badge.
    achievements: userId === session.user.id ? achievementsResult.achievements : achievementsForFriend(achievementsResult.achievements),
    ...(achievementsResult.degraded ? { degraded: achievementsResult.degraded } : {}),
  } satisfies PublicProfile
  return NextResponse.json(profile, { headers: { 'Cache-Control': 'private, no-store' } })
}

export const GET = withNoStore(getHandler)
