import { sql } from 'drizzle-orm'
import { NotFoundError } from '@trainingai/shared/errors'
import { profileDisplayName } from '@trainingai/shared/greeting'
import type { AddReactionBody, ReactionEventKind, ReactionKind } from '@trainingai/shared/validation/friend-reactions'
import type { getDb } from '../client'

type Db = ReturnType<typeof getDb>

// #4680 — reactions on a friend's personal record or finished session.
//
// Who can see a reaction: the owner of the event and the person who reacted, and only while the two
// are accepted friends. Every read below carries that friendship test in its own SQL, so unfriending
// hides earlier reactions from both sides without anything having to delete them.
//
// Who can write one: an accepted friend, on an event the friends feed would show them. The caller
// supplies an event and a kind and no user id; the owner is whoever the feed says the event belongs
// to. The insert then re-checks the friendship and the event's owner in the same statement, so a
// friendship removed between the check and the write cannot be reacted through.

/** One answer for a stranger, a removed friend, an event that is not theirs and an event the feed
 *  would not show: the caller cannot tell which, so the route is not a way to probe other accounts. */
const noSuchEvent = () => new NotFoundError('Event')

/** The cap on one list answer. Newest first, so an older reaction is the one left out. */
const LIST_LIMIT = 200

export interface FriendReaction {
  id: string
  eventKind: ReactionEventKind
  eventId: string
  kind: ReactionKind
  createdAt: string
  /** `received`: on the caller's event. `given`: the caller reacted to a friend's. */
  direction: 'received' | 'given'
  /** The other person, as a name only. */
  otherUserId: string
  otherName: string
  event: { exerciseName: string | null; occurredAt: string }
}

export interface FriendReactionList {
  reactions: FriendReaction[]
  /** The server's clock when the list was read: the cursor for the next `since`. */
  asOf: string
}

/**
 * The shared tail of every read: a live reaction, between two accepted friends, on an event that
 * still exists and still belongs to the person it says. `r` is the reaction row.
 */
const visibleReaction = sql`
  r.deleted_at IS NULL
  AND EXISTS (
    SELECT 1 FROM friendships f
    WHERE f.status = 'accepted'
      AND ((f.requester_id = r.from_user_id AND f.addressee_id = r.to_user_id)
        OR (f.requester_id = r.to_user_id AND f.addressee_id = r.from_user_id))
      -- #4942: only a reaction made during the CURRENT friendship. updated_at is when it was
      -- accepted, so a cheer from an earlier friendship does not come back when the two friend again.
      AND r.created_at >= f.updated_at
  )
  -- #4942: and neither end deactivated, as getFriendIds.
  AND NOT EXISTS (
    SELECT 1 FROM users x WHERE x.id IN (r.from_user_id, r.to_user_id) AND x.is_active = false
  )
  AND (
    (r.event_kind = 'pr' AND EXISTS (
      SELECT 1 FROM personal_records p WHERE p.id = r.event_id AND p.user_id = r.to_user_id))
    OR (r.event_kind = 'session' AND EXISTS (
      SELECT 1 FROM workout_sessions w
      WHERE w.id = r.event_id AND w.user_id = r.to_user_id AND w.deleted_at IS NULL AND w.completed_at IS NOT NULL))
  )`

type Row = Record<string, unknown>

/**
 * React to a friend's event. Idempotent: a second tap on the same reaction changes nothing and the
 * answer says so (`created: false`); one after a removal revives the same row and keeps its original
 * time, so the owner's unseen count does not rise a second time for a cheer they were already told about (#4685).
 */
export async function addFriendReaction(db: Db, viewerId: string, body: AddReactionBody): Promise<{ created: boolean; reaction: { id: string; eventKind: ReactionEventKind; eventId: string; kind: ReactionKind; createdAt: string } }> {
  const ownerId = await visibleEventOwner(db, viewerId, body)
  if (!ownerId) throw noSuchEvent()

  // The write re-checks both facts. No row back means one of them stopped being true.
  let inserted: Row[]
  try {
    inserted = await insertReaction(db, viewerId, ownerId, body)
  } catch (e) {
    // An account deleted between the check and the write breaks a foreign key. To the caller that is
    // the same "no such event" as every other refusal, and not a fault worth an error report (#4685).
    const fk = foreignKeyViolation(e)
    if (fk) {
      // Said once, with the constraint and no ids: today only a deleted account can land here, and a
      // foreign key added to this table later would otherwise be hidden behind the same 404.
      console.warn(`friend_reactions: foreign key violation answered as not found (constraint: ${fk.constraint ?? 'unknown'})`)
      throw noSuchEvent()
    }
    throw e
  }

  if (inserted.length > 0) return { created: true, reaction: toOwnReaction(inserted[0]) }

  // Nothing written: either the reaction is already live (fine, say so) or a guard failed (refuse).
  // A remove of the same cheer can land between the insert and this read, so a read that finds nothing
  // is made once more before the answer is "not found": the second look sees the row another add
  // revived, or settles on a clean refusal.
  for (let attempt = 0; attempt < 2; attempt++) {
    const existing = await readOwnReaction(db, viewerId, body)
    if (existing) return { created: false, reaction: toOwnReaction(existing) }
  }
  throw noSuchEvent()
}

/** The feed's own window (`friend-feed.ts`): the newest this many of each kind are read, and this many events kept. */
const FEED_READ_PER_KIND = 50
const FEED_KEEP = 50

/**
 * #4942. The owner of one event, if the viewer may react to it: an event the friends feed would show
 * them (an accepted, active friend's personal record or finished session inside the feed's window).
 * One statement that never reads an avatar or a name, in place of loading the whole feed on every tap.
 * Null for a stranger, a removed or deactivated friend, the viewer's own event, an unknown id, an
 * unfinished or deleted session and an event past the window: the caller cannot tell which. The insert
 * re-checks the friendship and the event in its own statement.
 */
async function visibleEventOwner(db: Db, viewerId: string, body: AddReactionBody): Promise<string | null> {
  const res = await db.execute(sql`
    WITH friends AS (
      SELECT CASE WHEN f.requester_id = ${viewerId}::uuid THEN f.addressee_id ELSE f.requester_id END AS id
      FROM friendships f
      WHERE f.status = 'accepted' AND (f.requester_id = ${viewerId}::uuid OR f.addressee_id = ${viewerId}::uuid)
    ), active_friends AS (
      SELECT u.id FROM users u JOIN friends ON friends.id = u.id
      WHERE u.is_active AND (SELECT is_active FROM users WHERE id = ${viewerId}::uuid)
    ), prs AS (
      SELECT p.id, p.user_id, p.achieved_at AS occurred_at FROM personal_records p
      WHERE p.user_id IN (SELECT id FROM active_friends)
      ORDER BY p.achieved_at DESC LIMIT ${FEED_READ_PER_KIND}
    ), sessions AS (
      SELECT w.id, w.user_id, w.completed_at FROM workout_sessions w
      WHERE w.user_id IN (SELECT id FROM active_friends) AND w.deleted_at IS NULL
      ORDER BY w.started_at DESC LIMIT ${FEED_READ_PER_KIND}
    ), kept AS (
      SELECT 'pr'::text AS kind, id, user_id, occurred_at FROM prs
      UNION ALL
      SELECT 'session'::text, id, user_id, completed_at FROM sessions WHERE completed_at IS NOT NULL
      ORDER BY occurred_at DESC LIMIT ${FEED_KEEP}
    )
    SELECT user_id FROM kept
    WHERE kind = ${body.eventKind}::text AND id = ${body.eventId}::uuid AND user_id <> ${viewerId}::uuid
    LIMIT 1
  `)
  return ((res.rows as Row[])[0]?.user_id as string | undefined) ?? null
}

async function readOwnReaction(db: Db, viewerId: string, body: AddReactionBody): Promise<Row | null> {
  const rows = (await db.execute(sql`
    SELECT r.id, r.event_kind, r.event_id, r.reaction_kind, r.created_at
    FROM friend_reactions r
    WHERE r.event_kind = ${body.eventKind}::text AND r.event_id = ${body.eventId}::uuid
      AND r.from_user_id = ${viewerId}::uuid AND r.reaction_kind = ${body.kind}::text
      AND r.deleted_at IS NULL AND ${visibleReaction}
  `)).rows as Row[]
  return rows[0] ?? null
}

/** The Postgres 23503 on the error or down its `cause` chain (Drizzle wraps driver errors), with the
 *  constraint it names; null for any other error. */
function foreignKeyViolation(err: unknown): { constraint: string | null } | null {
  for (let e: unknown = err, depth = 0; e && typeof e === 'object' && depth < 5; e = (e as { cause?: unknown }).cause, depth++) {
    if ((e as { code?: unknown }).code === '23503') {
      const c = (e as { constraint?: unknown }).constraint
      return { constraint: typeof c === 'string' ? c : null }
    }
  }
  return null
}

async function insertReaction(db: Db, viewerId: string, ownerId: string, body: AddReactionBody): Promise<Row[]> {
  const acceptedAt = sql`
    SELECT f.updated_at FROM friendships f
    WHERE f.status = 'accepted'
      AND ((f.requester_id = ${viewerId}::uuid AND f.addressee_id = ${ownerId}::uuid)
        OR (f.requester_id = ${ownerId}::uuid AND f.addressee_id = ${viewerId}::uuid))
    LIMIT 1`
  return (await db.execute(sql`
    INSERT INTO friend_reactions (event_kind, event_id, from_user_id, to_user_id, reaction_kind)
    SELECT ${body.eventKind}::text, ${body.eventId}::uuid, ${viewerId}::uuid, ${ownerId}::uuid, ${body.kind}::text
    WHERE EXISTS (
      SELECT 1 FROM friendships f
      WHERE f.status = 'accepted'
        AND ((f.requester_id = ${viewerId}::uuid AND f.addressee_id = ${ownerId}::uuid)
          OR (f.requester_id = ${ownerId}::uuid AND f.addressee_id = ${viewerId}::uuid))
    ) AND (
      (${body.eventKind}::text = 'pr' AND EXISTS (
        SELECT 1 FROM personal_records p WHERE p.id = ${body.eventId}::uuid AND p.user_id = ${ownerId}::uuid))
      OR (${body.eventKind}::text = 'session' AND EXISTS (
        SELECT 1 FROM workout_sessions w
        WHERE w.id = ${body.eventId}::uuid AND w.user_id = ${ownerId}::uuid
          AND w.deleted_at IS NULL AND w.completed_at IS NOT NULL))
    )
    ON CONFLICT (event_kind, event_id, from_user_id, reaction_kind)
    DO UPDATE SET deleted_at = NULL,
      -- #4942: a cheer from an EARLIER friendship, taken back or still standing, is given afresh in a new
      -- one: made now, so it shows. In the same friendship a revived cheer keeps its time (#4685).
      -- updated_at is when the friendship was accepted.
      created_at = CASE WHEN friend_reactions.created_at < (${acceptedAt}) THEN now() ELSE friend_reactions.created_at END
      WHERE friend_reactions.deleted_at IS NOT NULL OR friend_reactions.created_at < (${acceptedAt})
    RETURNING id, event_kind, event_id, reaction_kind, created_at
  `)).rows as Row[]
}

function toOwnReaction(r: Row) {
  return {
    id: r.id as string,
    eventKind: r.event_kind as ReactionEventKind,
    eventId: r.event_id as string,
    kind: r.reaction_kind as ReactionKind,
    createdAt: new Date(r.created_at as string | Date).toISOString(),
  }
}

/** Take back your own reaction (a tombstone). Someone else's, an unknown id and one already removed
 *  all match zero rows and answer the same. */
export async function removeFriendReaction(db: Db, viewerId: string, reactionId: string): Promise<void> {
  const res = await db.execute(sql`
    UPDATE friend_reactions SET deleted_at = now()
    WHERE id = ${reactionId}::uuid AND from_user_id = ${viewerId}::uuid AND deleted_at IS NULL
    RETURNING id
  `)
  if (res.rows.length === 0) throw new NotFoundError('Reaction')
}

/** Reactions the caller gave and received, newest first, optionally only those made after `since`. */
export async function listFriendReactions(db: Db, viewerId: string, since: string | null): Promise<FriendReactionList> {
  const res = await db.execute(sql`
    SELECT r.id, r.event_kind, r.event_id, r.reaction_kind, r.created_at, r.from_user_id, r.to_user_id,
           u.display_name, u.name,
           p.exercise_name,
           COALESCE(p.achieved_at, w.completed_at) AS occurred_at,
           now() AS as_of
    FROM friend_reactions r
    JOIN users u ON u.id = CASE WHEN r.to_user_id = ${viewerId}::uuid THEN r.from_user_id ELSE r.to_user_id END
    LEFT JOIN personal_records p ON r.event_kind = 'pr' AND p.id = r.event_id
    LEFT JOIN workout_sessions w ON r.event_kind = 'session' AND w.id = r.event_id
    WHERE (r.to_user_id = ${viewerId}::uuid OR r.from_user_id = ${viewerId}::uuid)
      AND ${visibleReaction}
      ${since ? sql`AND r.created_at > ${since}::timestamptz` : sql``}
    ORDER BY r.created_at DESC, r.id
    LIMIT ${LIST_LIMIT}
  `)
  const rows = res.rows as Row[]
  const reactions: FriendReaction[] = rows.map(r => {
    const received = r.to_user_id === viewerId
    return {
      id: r.id as string,
      eventKind: r.event_kind as ReactionEventKind,
      eventId: r.event_id as string,
      kind: r.reaction_kind as ReactionKind,
      createdAt: new Date(r.created_at as string | Date).toISOString(),
      direction: received ? 'received' : 'given',
      otherUserId: (received ? r.from_user_id : r.to_user_id) as string,
      otherName: profileDisplayName({ displayName: r.display_name as string | null, name: r.name as string | null }) ?? 'A friend',
      event: {
        exerciseName: (r.exercise_name as string | null) ?? null,
        occurredAt: new Date(r.occurred_at as string | Date).toISOString(),
      },
    }
  })
  return { reactions, asOf: new Date((rows[0]?.as_of as string | Date | undefined) ?? Date.now()).toISOString() }
}

/**
 * How many reactions on the caller's own events were made after `since` (all of them when null), and the server's clock
 * for the same read: the cursor for the next `since`. One statement answers both, so a cheer made after the count is
 * never behind the cursor (#4851).
 */
export async function countUnseenFriendReactions(db: Db, viewerId: string, since: string | null): Promise<{ count: number; asOf: string }> {
  const res = await db.execute(sql`
    SELECT count(*)::int AS n, now() AS as_of FROM friend_reactions r
    WHERE r.to_user_id = ${viewerId}::uuid AND ${visibleReaction}
      ${since ? sql`AND r.created_at > ${since}::timestamptz` : sql``}
  `)
  const row = res.rows[0]
  return { count: (row?.n as number | undefined) ?? 0, asOf: new Date((row?.as_of as string | Date | undefined) ?? Date.now()).toISOString() }
}
