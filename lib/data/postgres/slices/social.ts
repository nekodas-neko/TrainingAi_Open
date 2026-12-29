import { randomUUID } from 'node:crypto'
import { eq, and, or, desc, exists, sql, type SQL } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import { NotFoundError, UserFacingError } from '@trainingai/shared/errors'
import { normalizeEmail } from '@trainingai/shared/validation/email'
import type { getDb } from '../client'
import * as s from '../schema'
import { friendCodeFromInput } from '../friend-code'
import type { Friendship, Season } from '@trainingai/shared/types/friends'
import type { SavedMeal } from '@trainingai/shared/types/nutrition'
import type { UserPreferences } from '@trainingai/shared/user/preferences'
import { listSavedMeals } from './nutrition'
import { endProgramLinksBetween } from './trainer'

type Db = ReturnType<typeof getDb>

/** The other account in a request is still switched on: one that is off cannot be accepted. */
export const accountIsOn = (db: Pick<Db, 'select'>, id: AnyPgColumn) =>
  exists(db.select({ one: sql`1` }).from(s.users).where(and(eq(s.users.id, id), eq(s.users.isActive, true))))

// ── Row Mappers ────────────────────────────────────────────────────────────────

function rowToFriendship(
  r: typeof s.friendships.$inferSelect,
  otherRow: typeof s.users.$inferSelect,
): Friendship {
  return {
    id: r.id,
    requesterId: r.requesterId,
    addresseeId: r.addresseeId,
    status: r.status as 'pending' | 'accepted',
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    otherUser: {
      id: otherRow.id,
      displayName: otherRow.displayName,
      name: otherRow.name,
      avatar: otherRow.avatar,
      friendCode: otherRow.friendCode,
      equippedTitle: otherRow.equippedTitle,
    },
  }
}

/**
 * RV-195 ③. Until a request is accepted, the person who SENT it learns nothing about the target
 * beyond what they typed. Returning the target's name, avatar and friend code let anyone probe an
 * email address and get a profile back. The ADDRESSEE still sees the requester in full: the
 * requester chose to reveal themselves, and the addressee needs that to decide.
 *
 * #4803. The other account's user id goes too, from `otherUser.id` and from `addresseeId`. In their
 * place both carry the friendship's own id, which the requester already holds: the two still match,
 * so a reader that sorts sent from received by comparing them keeps working, and cancelling goes by
 * the friendship id. A pending row sent to a made-up address never exists, so nothing here can
 * tell a real account from a made-up one.
 */
function maskedForRequester(f: Friendship, viewerId: string, typed: string | null = null): Friendship {
  if (f.status !== 'pending' || f.requesterId !== viewerId) return f
  return {
    ...f,
    addresseeId: f.id,
    otherUser: { id: f.id, displayName: typed, name: null, avatar: null, friendCode: null, equippedTitle: null },
  }
}

// ── Friends ────────────────────────────────────────────────────────────────────

export async function listFriendships(db: Db, userId: string): Promise<Friendship[]> {
  const rows = await db
    .select({ f: s.friendships, u: s.users })
    .from(s.friendships)
    // #4942: the other account must be active, as on the trainer path. A deactivated account drops
    // off its friends' lists with everything else built on `getFriendIds`.
    .innerJoin(s.users, and(eq(s.users.isActive, true), or(
      and(eq(s.friendships.requesterId, userId), eq(s.users.id, s.friendships.addresseeId)),
      and(eq(s.friendships.addresseeId, userId), eq(s.users.id, s.friendships.requesterId)),
    )))
    .where(or(eq(s.friendships.requesterId, userId), eq(s.friendships.addresseeId, userId)))
  return rows.map(({ f, u }) => maskedForRequester(rowToFriendship(f, u), userId))
}

/** Both rows between two people, in either direction. */
function pairWhere(a: string, b: string) {
  return or(
    and(eq(s.friendships.requesterId, a), eq(s.friendships.addresseeId, b)),
    and(eq(s.friendships.requesterId, b), eq(s.friendships.addresseeId, a)),
  )
}

/**
 * #4654, #4946. How long after a no the same person cannot ask the same person again: a trainee's
 * revoke on the trainer path, a declined request on the friend path. Elapsed time from the moment of
 * the no, not a calendar window, so it does not start at local midnight.
 */
export const REQUEST_COOLDOWN_DAYS = 14

/** A no said at or before this moment no longer blocks a new request. */
export function requestCoolOffEnds(now: number = Date.now()): Date {
  return new Date(now - REQUEST_COOLDOWN_DAYS * 86_400_000)
}

/** The advisory-lock key for one friendship pair, order-free. Challenge accepts take it too. */
export function pairLockKey(a: string, b: string): string {
  return `friendship-pair:${a < b ? `${a}:${b}` : `${b}:${a}`}`
}

/**
 * #4942. The one definition of "these two are friends right now": an accepted friendship, and both
 * ends are active accounts. A deactivated account is no friend for any read built on this (feed,
 * leaderboard, challenges, saved meals). `a` and `b` are the two user-id SQL expressions; the
 * pair is order-free.
 */
export function activeFriendship(a: SQL, b: SQL): SQL {
  return sql`EXISTS (
    SELECT 1 FROM friendships f
    JOIN users fa ON fa.id = f.requester_id AND fa.is_active
    JOIN users fb ON fb.id = f.addressee_id AND fb.is_active
    WHERE f.status = 'accepted'
      AND ((f.requester_id = ${a} AND f.addressee_id = ${b}) OR (f.requester_id = ${b} AND f.addressee_id = ${a})))`
}

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

/**
 * #4718. A team week's total shows no one's figure only while it does not move when one person goes.
 * The members `who` picks (`m` the membership, `c` the challenge) are marked as having left: their share
 * so far stays in the total, later sessions do not count. Never the creator, and compete challenges are
 * untouched. An unfriend and a switched-off account (#5083) both go through here.
 */
export async function leaveTeamWeeks(db: Pick<Db, 'execute'>, who: SQL): Promise<void> {
  await db.execute(sql`
    UPDATE friend_challenge_members m
    SET state = 'left', responded_at = now()
    FROM friend_challenges c
    WHERE m.challenge_id = c.id AND c.mode = 'team' AND c.status = 'active'
      AND m.state = 'accepted' AND m.user_id <> c.creator_id
      AND ${who}
  `)
}

/**
 * #4957. The first statement of a transaction that writes a request or a decline: both people's
 * `users` rows, in id order. `deleteAccount` holds those rows FOR UPDATE and cascades into the two
 * friend tables, so taking a friend row first and the user rows later (a foreign-key check does)
 * is a lock cycle, and one of the two died with 40P01.
 */
export async function lockUserRows(tx: Tx, userId: string, otherId: SQL): Promise<void> {
  await tx.execute(sql`SELECT id FROM users WHERE id = ${userId}::uuid OR id = ${otherId} ORDER BY id FOR KEY SHARE`)
}

/** The other end of a request sent TO `userId`; NULL for anyone else, so no one else's row is locked. */
function senderOfRequestTo(friendshipId: string, userId: string): SQL {
  return sql`(SELECT requester_id FROM friendships WHERE id = ${friendshipId}::uuid AND addressee_id = ${userId}::uuid)`
}

/** The other end of a friendship `userId` is part of, whichever of the two asked. */
function otherEndOfFriendship(friendshipId: string, userId: string): SQL {
  return sql`(SELECT CASE WHEN requester_id = ${userId}::uuid THEN addressee_id ELSE requester_id END FROM friendships
    WHERE id = ${friendshipId}::uuid AND (requester_id = ${userId}::uuid OR addressee_id = ${userId}::uuid))`
}

/** #4946. Remembers a no, for the 14 days. A later one moves the time forward. */
async function recordDecline(tx: Tx, requesterId: string, recipientId: string): Promise<void> {
  const declinedAt = new Date()
  await tx.insert(s.friendRequestDeclines)
    .values({ requesterId, recipientId, declinedAt })
    .onConflictDoUpdate({
      target: [s.friendRequestDeclines.requesterId, s.friendRequestDeclines.recipientId],
      set: { declinedAt },
    })
}

export async function sendFriendRequest(db: Db, requesterId: string, emailOrCode: string): Promise<Friendship> {
  const [found] = await db.select().from(s.users)
    // LA-61: stored emails are normalised, so the typed one must be too, or a capital letter misses.
    .where(or(eq(sql`lower(${s.users.email})`, normalizeEmail(emailOrCode)), eq(s.users.friendCode, friendCodeFromInput(emailOrCode))))
    .limit(1)
  if (found && found.id === requesterId) throw new UserFacingError('Cannot add yourself')
  // #4942: an account that was never invited (`is_active = false`) is no account to ask. It takes the
  // made-up address's path below, so the answer and the steps are the same as for one that does not exist.
  const target = found?.isActive ? found : undefined
  // #4702. One friendship per pair, whichever way it points. The table's unique key covers one
  // direction only, so A→B and B→A could both exist, and removing one left the other. The pair lock
  // serialises two people asking each other at the same moment.
  // #4756. A made-up address takes the same lock and reads the same pair against a throwaway id, so
  // the time taken does not separate it from a real account. It is refused only after the reads.
  const targetId = target?.id ?? randomUUID()
  return db.transaction(async tx => {
    await lockUserRows(tx, requesterId, sql`${targetId}::uuid`)
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${pairLockKey(requesterId, targetId)}, 0))`)
    const rows = await tx.select().from(s.friendships).where(pairWhere(requesterId, targetId))
    // #4946. Read on every path, a made-up address included, for the same reason as the pair read.
    const declines = await tx.select().from(s.friendRequestDeclines).where(or(
      and(eq(s.friendRequestDeclines.requesterId, requesterId), eq(s.friendRequestDeclines.recipientId, targetId)),
      and(eq(s.friendRequestDeclines.requesterId, targetId), eq(s.friendRequestDeclines.recipientId, requesterId)),
    ))
    if (!target) throw new NotFoundError('User')
    // The caller once declined the target and is now asking them: they changed their mind, so their
    // old no stops holding the target back. Nothing blocks the one who said no from asking.
    const mine = declines.find(d => d.requesterId === target.id)
    if (mine) await tx.delete(s.friendRequestDeclines).where(eq(s.friendRequestDeclines.id, mine.id))
    if (rows.some(r => r.requesterId === requesterId)) {
      throw new UserFacingError('Friend request already exists', 409)
    }
    const theirs = rows.find(r => r.requesterId === target.id)
    if (theirs) {
      // They already asked you: accepting theirs is the way in, and no second row is written.
      if (theirs.status !== 'pending') throw new UserFacingError('You are already friends', 409)
      const [accepted] = await tx.update(s.friendships)
        .set({ status: 'accepted', updatedAt: new Date() })
        .where(and(eq(s.friendships.id, theirs.id), eq(s.friendships.status, 'pending')))
        .returning()
      if (!accepted) throw new UserFacingError('Friend request already exists', 409)
      return rowToFriendship(accepted, target)
    }
    // #4946. The target declined the caller within the cool-off: nothing is created, and the refusal
    // is the duplicate's 409, which the route answers with the same 202 as everything else, so the
    // caller is not told they were declined.
    const declined = declines.find(d => d.requesterId === requesterId)
    if (declined && declined.declinedAt > requestCoolOffEnds()) {
      throw new UserFacingError('Friend request already exists', 409)
    }
    const [f] = await tx.insert(s.friendships)
      .values({ requesterId, addresseeId: target.id, status: 'pending' })
      .onConflictDoNothing()
      .returning()
    if (!f) throw new UserFacingError('Friend request already exists', 409)
    return maskedForRequester(rowToFriendship(f, target), requesterId, emailOrCode.trim())
  })
}

export async function acceptFriendRequest(db: Db, friendshipId: string, userId: string): Promise<Friendship> {
  const [f] = await db.update(s.friendships)
    .set({ status: 'accepted', updatedAt: new Date() })
    .where(and(eq(s.friendships.id, friendshipId), eq(s.friendships.addresseeId, userId), eq(s.friendships.status, 'pending'),
      accountIsOn(db, s.friendships.requesterId)))
    .returning()
  if (!f) throw new NotFoundError('Request')
  const [other] = await db.select().from(s.users).where(eq(s.users.id, f.requesterId)).limit(1)
  return rowToFriendship(f, other)
}

/**
 * The request's row goes, as it always has, so no read of `friendships` sees a decline. #4946: the
 * no is remembered in `friend_request_declines`, so the same person cannot ask again for
 * REQUEST_COOLDOWN_DAYS. A second decline after the cool-off moves the time forward.
 */
export async function declineFriendRequest(db: Db, friendshipId: string, userId: string): Promise<void> {
  await db.transaction(async tx => {
    await lockUserRows(tx, userId, senderOfRequestTo(friendshipId, userId))
    const waiting = and(eq(s.friendships.id, friendshipId), eq(s.friendships.addresseeId, userId), eq(s.friendships.status, 'pending'))
    const [row] = await tx.select({ requesterId: s.friendships.requesterId }).from(s.friendships).where(waiting).limit(1)
    if (!row) return
    // #4957. The pair lock `removeFriend` and `sendFriendRequest` take, after the user rows as they do.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${pairLockKey(row.requesterId, userId)}, 0))`)
    // An accept can land before this: the pending condition then matches nothing, and no no is recorded.
    const [gone] = await tx.delete(s.friendships).where(waiting).returning({ requesterId: s.friendships.requesterId })
    if (!gone) return
    await recordDecline(tx, gone.requesterId, userId)
  })
}

export async function removeFriend(db: Db, friendshipId: string, userId: string): Promise<void> {
  // #4702. The id names one row; every row between that pair goes, so a reverse row left by older
  // data cannot keep the ex-friend's access. A row the caller is not part of deletes nothing.
  await db.transaction(async tx => {
    // #4877: both people, whoever asked: the programs links ended below are rows of both.
    await lockUserRows(tx, userId, otherEndOfFriendship(friendshipId, userId))
    const [row] = await tx.select().from(s.friendships).where(and(
      eq(s.friendships.id, friendshipId),
      or(eq(s.friendships.requesterId, userId), eq(s.friendships.addresseeId, userId)),
    )).limit(1)
    if (!row) return // not friends: nothing to remove
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${pairLockKey(row.requesterId, row.addresseeId)}, 0))`)
    const gone = await tx.delete(s.friendships).where(pairWhere(row.requesterId, row.addresseeId)).returning()
    // #4877: what a programs link allows rests on the friendship.
    await endProgramLinksBetween(tx as unknown as Db, row.requesterId, row.addresseeId)
    // #4957. Removing a request still waiting on you is a no, the same as declining it. Read off the
    // deleted rows, not `row`: an accept can land between the two, and that is then an unfriend.
    const named = gone.find(r => r.id === friendshipId)
    if (named && named.addresseeId === userId && gone.every(r => r.status === 'pending')) {
      await recordDecline(tx, named.requesterId, userId)
    }
    // #4718: an unfriend between a team week's creator and a member is a leave for that member, in
    // either direction.
    await leaveTeamWeeks(tx, sql`(
      (c.creator_id = ${row.requesterId}::uuid AND m.user_id = ${row.addresseeId}::uuid)
      OR (c.creator_id = ${row.addresseeId}::uuid AND m.user_id = ${row.requesterId}::uuid))`)
  })
}

export async function getFriendIds(db: Db, userId: string): Promise<string[]> {
  // #4942: a deactivated friend is not a friend for any read built on this (feed, leaderboard,
  // profile, lifts, reactions): the same rule as `activeFriendship`.
  const me = sql`${userId}::uuid`
  const res = await db.execute(sql`
    SELECT CASE WHEN f.requester_id = ${me} THEN f.addressee_id ELSE f.requester_id END AS friend_id
    FROM friendships f
    JOIN users fa ON fa.id = f.requester_id AND fa.is_active
    JOIN users fb ON fb.id = f.addressee_id AND fb.is_active
    WHERE f.status = 'accepted' AND (f.requester_id = ${me} OR f.addressee_id = ${me})`)
  return (res.rows as Array<{ friend_id: string }>).map(r => r.friend_id)
}

/**
 * A friend's saved meals, behind two checks that both fail closed into the same `null`.
 *
 * 1. `friendshipId` names an **accepted** friendship that the viewer is one end of. The friend is
 *    whichever end is not the viewer, so a client never names a user id and cannot ask for one it has
 *    no friendship with, its own included.
 * 2. That friend has `shareMealLibrary === true`. Strictly `true`: absent, `false`, or any other
 *    value is off.
 *
 * The caller must not distinguish the two, or a stranger learns that a user exists and a friend's
 * setting leaks, so this returns `null` for all of them rather than throwing different errors.
 */
export async function listFriendSavedMeals(db: Db, friendshipId: string, viewerId: string): Promise<SavedMeal[] | null> {
  const [f] = await db.select({
    requesterId: s.friendships.requesterId,
    addresseeId: s.friendships.addresseeId,
  }).from(s.friendships)
    .where(and(
      eq(s.friendships.id, friendshipId),
      eq(s.friendships.status, 'accepted'),
      or(eq(s.friendships.requesterId, viewerId), eq(s.friendships.addresseeId, viewerId)),
    ))
    .limit(1)
  if (!f) return null
  const friendId = f.requesterId === viewerId ? f.addresseeId : f.requesterId
  if (friendId === viewerId) return null
  // A deactivated friend answers like a non-friend.
  const active = await db.execute(sql`SELECT 1 AS ok WHERE ${activeFriendship(sql`${viewerId}::uuid`, sql`${friendId}::uuid`)}`)
  if (active.rows.length === 0) return null

  const [u] = await db.select({ preferences: s.users.preferences })
    .from(s.users)
    .where(eq(s.users.id, friendId))
    .limit(1)
  if ((u?.preferences as UserPreferences | null | undefined)?.shareMealLibrary !== true) return null

  // `listSavedMeals` orders by when the friend last ATE each meal, which would tell the viewer the
  // order the friend ate in. Re-sort on the one thing the friend chose to share, when it was saved.
  const meals = await listSavedMeals(db, friendId)
  return meals.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
}

export async function updateEquippedTitle(db: Db, userId: string, titleId: string | null): Promise<void> {
  await db.update(s.users).set({ equippedTitle: titleId }).where(eq(s.users.id, userId))
}

export async function getTrophyPins(db: Db, userId: string): Promise<string[] | null> {
  const [row] = await db.select({ pins: s.users.trophyPins }).from(s.users).where(eq(s.users.id, userId)).limit(1)
  return row?.pins ?? null
}

export async function updateTrophyPins(db: Db, userId: string, pins: string[] | null): Promise<boolean> {
  const rows = await db.update(s.users).set({ trophyPins: pins }).where(eq(s.users.id, userId)).returning({ id: s.users.id })
  return rows.length > 0
}

// ── Seasons ────────────────────────────────────────────────────────────────────

export async function listSeasonsWithResults(db: Db, userId: string): Promise<Season[]> {
  const seasonRows = await db.select().from(s.seasons).orderBy(desc(s.seasons.startDate))
  const resultRows = await db.select().from(s.seasonResults).where(eq(s.seasonResults.userId, userId))
  const resultMap = new Map(resultRows.map(r => [r.seasonId, r]))
  return seasonRows.map(season => {
    const result = resultMap.get(season.id)
    return {
      id: season.id,
      label: season.label,
      startDate: season.startDate,
      endDate: season.endDate,
      result: result ? {
        rank: result.rank,
        sessions: result.sessions,
        volumeKg: result.volumeKg,
        badgeLabel: result.badgeLabel as 'Gold' | 'Silver' | 'Bronze',
      } : undefined,
    }
  })
}
