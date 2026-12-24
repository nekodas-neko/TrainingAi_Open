import { sql } from 'drizzle-orm'
import { NotFoundError, UserFacingError } from '@trainingai/shared/errors'
import { profileDisplayName } from '@trainingai/shared/greeting'
import type { ChallengeScoreRow, FriendChallengeList, FriendChallengeScoreboard, FriendChallengeSummary, TeamWeekScoreboard } from '@trainingai/shared/types/friends'
import { CHALLENGE_DAYS, type CreateChallengeBody } from '@trainingai/shared/validation/friend-challenges'
import type { getDb } from '../client'
import { pairLockKey, activeFriendship } from './social'

type Db = ReturnType<typeof getDb>
type Row = Record<string, unknown>

// #4694 — a 7-day challenge between friends.
//
// Who can see what: a member sees the other members' one figure for the window, and only for the
// people who are still their accepted friends. Declined and left members are gone from every read.
// A stranger, a non-member and an invited person asking for a scoreboard all get the same 404.
//
// Who can write: the creator makes the challenge and invites accepted friends, checked in the
// statement that writes the rows. Accept, decline and leave are each one UPDATE on the caller's own
// membership row, so there is no id in a body that could name someone else's.
//
// Scores are computed here from finished, non-deleted workout sessions (with at least one live exercise log, as the app's own session count) whose start falls on a
// local date inside [starts_on, ends_on], in that member's own timezone. The volume is the sum the
// app already uses for a session (`exercise_logs.volume`, live rows). Nothing from a phone enters it.

const noSuchChallenge = () => new NotFoundError('Challenge')

/** One creator can have this many unfinished challenges running; an invite flood is not a feature. */
const MAX_ACTIVE_CREATED = 5
/** One person can hold this many invites they have not answered. The incoming list (40 rows) also
 *  holds accepted challenges, which are not capped; it would take about 30 accepted challenges at
 *  once for a real invite to fall off it. */
const MAX_PENDING_INVITES = 10
/** The same still-open challenge to the same people inside this is one challenge sent twice (#5083). */
const SAME_SEND_SECONDS = 60
/** How many finished challenges the list keeps. */
const FINISHED_LIMIT = 5

export const INVITE_CAP_MESSAGE = 'One of those friends can’t take another challenge right now. Try again later, or leave them out.'

/** The viewer's active, accepted friends only: the social slice's one definition. */
const areFriends = activeFriendship

/** Create a challenge and invite friends. Every invitee must be an accepted friend of the creator,
 *  checked in the insert itself; if any is not, nothing is written and the answer is the 404. */
export async function createFriendChallenge(db: Db, creatorId: string, body: CreateChallengeBody): Promise<{ id: string }> {
  const invitees = [...new Set(body.inviteeIds.map(i => i.toLowerCase()))]
  if (invitees.includes(creatorId.toLowerCase())) throw noSuchChallenge()
  return db.transaction(async tx => {
    // One creator at a time: the count below and the insert must not interleave with another create.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('friend_challenges:create:' || ${creatorId.toLowerCase()}, 0))`)
    // Several creators can aim at one invitee, so each invitee's pending count is also read under a
    // lock of its own. Locks are taken in sorted order, so two creates can never wait on each other.
    for (const invitee of [...invitees].sort()) {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('friend_challenges:invitee:' || ${invitee}, 0))`)
    }
    const mode = body.mode === 'team' ? 'team' : 'versus'
    const target = body.mode === 'team' ? body.target ?? null : null
    // A send whose answer never reached the phone is often sent again. Answered with the one already
    // made, and before the cap, so the retry of a fifth challenge is not refused.
    const sent = (await tx.execute(sql`
      SELECT c.id FROM friend_challenges c
      JOIN users u ON u.id = c.creator_id
      WHERE c.creator_id = ${creatorId}::uuid AND c.status = 'active'
        AND c.metric = ${body.metric}::text AND c.mode = ${mode}::text AND c.target IS NOT DISTINCT FROM ${target}::int
        AND c.created_at > now() - make_interval(secs => ${SAME_SEND_SECONDS})
        AND c.ends_on >= (now() AT TIME ZONE u.timezone)::date
        -- Declined or left by anyone: sending it again is a new challenge.
        AND NOT EXISTS (SELECT 1 FROM friend_challenge_members m
             WHERE m.challenge_id = c.id AND m.state NOT IN ('invited', 'accepted'))
        AND (SELECT array_agg(m.user_id ORDER BY m.user_id) FROM friend_challenge_members m
             WHERE m.challenge_id = c.id AND m.user_id <> c.creator_id)
          = (SELECT array_agg(i ORDER BY i) FROM unnest(ARRAY[${sql.join(invitees.map(i => sql`${i}`), sql`, `)}]::uuid[]) AS i)
      ORDER BY c.created_at DESC LIMIT 1
    `)).rows as Row[]
    if (sent.length > 0) return { id: sent[0].id as string }
    const active = (await tx.execute(sql`
      SELECT count(*)::int AS n FROM friend_challenges c
      JOIN users u ON u.id = c.creator_id
      WHERE c.creator_id = ${creatorId}::uuid AND c.status = 'active'
        AND c.ends_on >= (now() AT TIME ZONE u.timezone)::date
    `)).rows as Row[]
    if (((active[0]?.n as number | undefined) ?? 0) >= MAX_ACTIVE_CREATED) {
      throw new UserFacingError('You already have the most challenges running. Wait for one to end.', 409)
    }
    const made = (await tx.execute(sql`
      INSERT INTO friend_challenges (creator_id, metric, mode, target, starts_on, ends_on)
      SELECT u.id, ${body.metric}::text, ${mode}::text, ${target}::int,
             (now() AT TIME ZONE u.timezone)::date,
             (now() AT TIME ZONE u.timezone)::date + ${CHALLENGE_DAYS - 1}::int
      FROM users u WHERE u.id = ${creatorId}::uuid
      RETURNING id
    `)).rows as Row[]
    if (made.length === 0) throw noSuchChallenge()
    const id = made[0].id as string
    await tx.execute(sql`
      INSERT INTO friend_challenge_members (challenge_id, user_id, slot, state, timezone, responded_at, accepted_at)
      SELECT ${id}::uuid, u.id, 1, 'accepted', u.timezone, now(), now() FROM users u WHERE u.id = ${creatorId}::uuid
    `)
    // The friendship test is the WHERE of this insert: an id that is a stranger, a pending request
    // or a deleted account matches no row, and the count check below refuses the whole thing.
    const invited = (await tx.execute(sql`
      INSERT INTO friend_challenge_members (challenge_id, user_id, slot, state)
      SELECT ${id}::uuid, u.id, (row_number() OVER (ORDER BY u.id) + 1)::smallint, 'invited'
      FROM users u
      WHERE u.id IN (${sql.join(invitees.map(i => sql`${i}::uuid`), sql`, `)}) AND ${areFriends(sql`${creatorId}::uuid`, sql`u.id`)}
      RETURNING user_id
    `)).rows as Row[]
    if (invited.length !== invitees.length) throw noSuchChallenge()
    // Counted after the insert, so the new invite is in the number; over the cap refuses the whole
    // create (and rolls the rows back). The words name no one: they would otherwise tell the creator
    // which friend is holding the most invites.
    const over = (await tx.execute(sql`
      SELECT m.user_id FROM friend_challenge_members m
      JOIN friend_challenges c ON c.id = m.challenge_id AND c.status = 'active'
      JOIN users u ON u.id = m.user_id
      WHERE m.state = 'invited' AND m.user_id IN (${sql.join(invitees.map(i => sql`${i}::uuid`), sql`, `)})
        AND c.ends_on >= (now() AT TIME ZONE u.timezone)::date
        -- Count only what the invitee can see and answer: an invite from someone no longer a friend
        -- is hidden from their list and cannot be accepted, so it must not fill their place either.
        AND ${areFriends(sql`c.creator_id`, sql`m.user_id`)}
      GROUP BY m.user_id HAVING count(*) > ${MAX_PENDING_INVITES}::int
    `)).rows as Row[]
    if (over.length > 0) throw new UserFacingError(INVITE_CAP_MESSAGE, 409)
    return { id }
  })
}

/** Answer an invite. One UPDATE on the caller's own row: not invited, already answered, over, or the
 *  creator no longer a friend all match zero rows and answer the same 404. */
export async function acceptFriendChallenge(db: Db, viewerId: string, challengeId: string): Promise<void> {
  // Take the creator-and-viewer pair lock that removeFriend takes, so an accept and an unfriend of
  // the same pair run one after the other. Without it, an accept that read the friendship just
  // before an unfriend committed could leave the member accepted and still counted in a team total
  // the ex-friend creator can watch. The UPDATE below runs after the lock, so it sees the unfriend.
  return db.transaction(async tx => {
  const [c] = (await tx.execute(sql`SELECT creator_id FROM friend_challenges WHERE id = ${challengeId}::uuid`)).rows as { creator_id: string }[]
  if (!c) throw noSuchChallenge()
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${pairLockKey(c.creator_id, viewerId)}, 0))`)
  const res = await tx.execute(sql`
    UPDATE friend_challenge_members m
    SET state = 'accepted', timezone = u.timezone, responded_at = now(), accepted_at = now()
    FROM users u, friend_challenges c
    WHERE m.challenge_id = ${challengeId}::uuid AND m.user_id = ${viewerId}::uuid AND m.state = 'invited'
      AND u.id = m.user_id AND c.id = m.challenge_id
      AND c.status = 'active' AND c.ends_on >= (now() AT TIME ZONE u.timezone)::date
      AND ${areFriends(sql`c.creator_id`, sql`m.user_id`)}
    RETURNING m.id
  `)
  if (res.rows.length === 0) throw noSuchChallenge()
  })
}

export async function declineFriendChallenge(db: Db, viewerId: string, challengeId: string): Promise<void> {
  const res = await db.execute(sql`
    UPDATE friend_challenge_members m SET state = 'declined', responded_at = now()
    FROM friend_challenges c
    WHERE m.challenge_id = ${challengeId}::uuid AND m.user_id = ${viewerId}::uuid AND m.state = 'invited'
      AND c.id = m.challenge_id AND c.status = 'active'
    RETURNING m.id
  `)
  if (res.rows.length === 0) throw noSuchChallenge()
}

export async function leaveFriendChallenge(db: Db, viewerId: string, challengeId: string): Promise<void> {
  const res = await db.execute(sql`
    UPDATE friend_challenge_members m SET state = 'left', responded_at = now()
    FROM friend_challenges c
    WHERE m.challenge_id = ${challengeId}::uuid AND m.user_id = ${viewerId}::uuid AND m.state = 'accepted'
      AND c.id = m.challenge_id AND c.status = 'active'
    RETURNING m.id
  `)
  if (res.rows.length === 0) throw noSuchChallenge()
}

/** The creator ends a challenge that has not finished. It disappears from every member's list and
 *  scoreboard. One UPDATE keyed on the creator: anyone else, a finished or already cancelled
 *  challenge, all match zero rows and answer the same 404. */
export async function cancelFriendChallenge(db: Db, viewerId: string, challengeId: string): Promise<void> {
  const res = await db.execute(sql`
    UPDATE friend_challenges c SET status = 'cancelled'
    FROM users u
    WHERE c.id = ${challengeId}::uuid AND c.creator_id = ${viewerId}::uuid AND c.status = 'active'
      AND u.id = c.creator_id AND c.ends_on >= (now() AT TIME ZONE u.timezone)::date
    RETURNING c.id
  `)
  if (res.rows.length === 0) throw noSuchChallenge()
}

function toSummary(r: Row): FriendChallengeSummary {
  return {
    id: r.id as string,
    metric: r.metric as 'sessions' | 'volume',
    // 'versus' is what the first challenges were stored as; the API calls it compete.
    mode: r.mode === 'team' ? 'team' : 'compete',
    target: r.target == null ? null : Number(r.target),
    startsOn: r.starts_on as string,
    endsOn: r.ends_on as string,
    myState: r.my_state as 'invited' | 'accepted',
    finished: r.finished as boolean,
    // Null when the viewer is neither the creator nor still the creator's friend.
    creatorId: (r.creator_id as string | null) ?? null,
    creatorName: profileDisplayName({ displayName: r.creator_display_name as string | null, name: r.creator_name as string | null }) ?? 'A friend',
    isCreator: r.is_creator as boolean,
    memberCount: Number(r.member_count),
  }
}

/** The columns every read of a challenge summary needs. `m` is the viewer's membership row, `c` the
 *  challenge, `vu` the viewer, `cu` the creator. Dates leave Postgres as text, never as a Date. */
const summaryColumns = (viewerId: string) => sql`
  c.id, c.metric, c.mode, c.target, to_char(c.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(c.ends_on, 'YYYY-MM-DD') AS ends_on,
  m.state AS my_state,
  (c.ends_on < (now() AT TIME ZONE vu.timezone)::date) AS finished,
  CASE WHEN c.creator_id = m.user_id OR ${areFriends(sql`${viewerId}::uuid`, sql`c.creator_id`)} THEN c.creator_id END AS creator_id,
  CASE WHEN c.creator_id = m.user_id OR ${areFriends(sql`${viewerId}::uuid`, sql`c.creator_id`)} THEN cu.display_name END AS creator_display_name,
  CASE WHEN c.creator_id = m.user_id OR ${areFriends(sql`${viewerId}::uuid`, sql`c.creator_id`)} THEN cu.name END AS creator_name,
  (c.creator_id = m.user_id) AS is_creator,
  CASE WHEN c.mode = 'team' THEN
    -- A team week counts its accepted members. An unfriend turns a member into 'left' (see
    -- removeFriend), so friendship is not tested here and the list and scoreboard agree.
    (SELECT count(*) FROM friend_challenge_members o JOIN users ou ON ou.id = o.user_id AND ou.is_active
      WHERE o.challenge_id = c.id AND o.state = 'accepted')
  ELSE
    (SELECT count(*) FROM friend_challenge_members o
      WHERE o.challenge_id = c.id AND o.state IN ('invited', 'accepted')
        AND (o.user_id = ${viewerId}::uuid OR ${areFriends(sql`${viewerId}::uuid`, sql`o.user_id`)}))
  END AS member_count`

/** A team week is seen only by its creator and by members who are still the creator's friends: the
 *  total holds members' figures, so someone the creator has unfriended gets the 404 of
 *  a stranger and the week is absent from their list. A compete challenge is not touched. `m` is the
 *  viewer's membership row, `c` the challenge. */
const teamWeekVisible = sql`(c.mode <> 'team' OR c.creator_id = m.user_id OR ${areFriends(sql`c.creator_id`, sql`m.user_id`)})`

/** Invites waiting on the caller, challenges running, and the last few that ended, newest first. */
export async function listFriendChallenges(db: Db, viewerId: string): Promise<FriendChallengeList> {
  const res = await db.execute(sql`
    SELECT ${summaryColumns(viewerId)}, now() AS as_of
    FROM friend_challenge_members m
    JOIN friend_challenges c ON c.id = m.challenge_id AND c.status = 'active'
    JOIN users vu ON vu.id = m.user_id
    JOIN users cu ON cu.id = c.creator_id
    WHERE m.user_id = ${viewerId}::uuid AND m.state IN ('invited', 'accepted')
      -- an invite from someone who is no longer a friend is not shown, and cannot be accepted
      AND (m.state = 'accepted' OR (c.ends_on >= (now() AT TIME ZONE vu.timezone)::date
           AND ${areFriends(sql`c.creator_id`, sql`m.user_id`)}))
      AND ${teamWeekVisible}
    ORDER BY c.ends_on DESC, c.created_at DESC, c.id
    LIMIT 40
  `)
  const rows = res.rows as Row[]
  const live = rows.filter(r => !(r.finished as boolean))
  const done = rows.filter(r => (r.finished as boolean) && r.my_state === 'accepted').slice(0, FINISHED_LIMIT)
  return {
    challenges: [...live, ...done].map(toSummary),
    asOf: new Date((rows[0]?.as_of as string | Date | undefined) ?? Date.now()).toISOString(),
  }
}

/** A member's one figure for the challenge's window: finished sessions, or the volume sum the app
 *  already uses. `m` is the member row, `c` the challenge. Shared by the compete scoreboard (per
 *  person) and the team week (summed, never returned per person). */
const memberScore = (metric: 'sessions' | 'volume', team = false) => {
  // A team week only counts what a member did while a member: from the moment they accepted (the
  // creator, who starts it, from the start of the week) to the moment they left. Without the lower
  // bound an invitee's accept would add their whole week to the total in one step, and without the
  // upper bound a leave would take it out again, so the step would name their exact figure.
  const window = team ? sql`
            AND (m.user_id = c.creator_id OR w.started_at >= COALESCE(m.accepted_at, m.responded_at))
            AND (m.state <> 'left' OR w.started_at < m.responded_at)` : sql``
  return metric === 'sessions'
    ? sql`(SELECT count(*) FROM workout_sessions w
          WHERE w.user_id = m.user_id AND w.deleted_at IS NULL AND w.completed_at IS NOT NULL
            AND EXISTS (SELECT 1 FROM exercise_logs xl WHERE xl.workout_session_id = w.id AND xl.deleted_at IS NULL)
            AND (w.started_at AT TIME ZONE m.timezone)::date BETWEEN c.starts_on AND c.ends_on${window})`
    : sql`(SELECT COALESCE(SUM(el.volume), 0) FROM workout_sessions w
          JOIN exercise_logs el ON el.workout_session_id = w.id AND el.deleted_at IS NULL
          WHERE w.user_id = m.user_id AND w.deleted_at IS NULL AND w.completed_at IS NOT NULL
            AND (w.started_at AT TIME ZONE m.timezone)::date BETWEEN c.starts_on AND c.ends_on${window})`
}

/** A team week's answer: the group total against the target, days left and head count, and no row
 *  for any person. The total sums the creator and every member who accepted (accepted, or left,
 *  whose share stays), whatever the friendship is now. An unfriend (removeFriend) and a switched-off
 *  account (setAccountActive, #5083) are both a leave, so neither moves the total; a member still marked
 *  accepted whose account is off is not counted (#4942). Friendship decides only who may view. Each viewer sees the same bar; the query returns one
 *  aggregate row, so no per-person figure is returned. In a team of two the total still gives the
 *  other person's figure away (a viewer subtracts their own), which is why the invite and the create
 *  sheet say so (#4744). */
async function getTeamWeekScoreboard(db: Db, viewerId: string, challenge: FriendChallengeSummary, challengeId: string, asOf: string): Promise<TeamWeekScoreboard> {
  const agg = (await db.execute(sql`
    SELECT COALESCE(SUM(${memberScore(challenge.metric, true)}), 0) AS total,
           (count(*) FILTER (WHERE m.state = 'accepted'))::int AS members
    FROM friend_challenge_members m
    JOIN friend_challenges c ON c.id = m.challenge_id
    JOIN users mu ON mu.id = m.user_id
    WHERE m.challenge_id = ${challengeId}::uuid AND (m.state = 'left' OR (m.state = 'accepted' AND mu.is_active))
  `)).rows as Row[]
  const left = (await db.execute(sql`
    SELECT LEAST(${CHALLENGE_DAYS}::int, GREATEST(0, c.ends_on - (now() AT TIME ZONE vu.timezone)::date + 1))::int AS days_left
    FROM friend_challenges c, users vu WHERE c.id = ${challengeId}::uuid AND vu.id = ${viewerId}::uuid
  `)).rows as Row[]
  const total = Math.round(Number(agg[0]?.total ?? 0) * 10) / 10
  const target = challenge.target ?? 0
  return {
    challenge,
    total,
    target,
    reached: target > 0 && total >= target,
    daysLeft: challenge.finished ? 0 : Number(left[0]?.days_left ?? 0),
    memberCount: Number(agg[0]?.members ?? 0),
    asOf,
  }
}

/** One challenge's scoreboard, for an accepted member. Anyone else gets the same 404. A team week
 *  answers the group total instead of rows. */
export async function getFriendChallengeScoreboard(db: Db, viewerId: string, challengeId: string): Promise<FriendChallengeScoreboard | TeamWeekScoreboard> {
  const head = (await db.execute(sql`
    SELECT ${summaryColumns(viewerId)}, now() AS as_of
    FROM friend_challenge_members m
    JOIN friend_challenges c ON c.id = m.challenge_id AND c.status = 'active'
    JOIN users vu ON vu.id = m.user_id
    JOIN users cu ON cu.id = c.creator_id
    WHERE m.challenge_id = ${challengeId}::uuid AND m.user_id = ${viewerId}::uuid AND m.state = 'accepted'
      AND ${teamWeekVisible}
  `)).rows as Row[]
  if (head.length === 0) throw noSuchChallenge()
  const challenge = toSummary(head[0])

  // Only the chosen metric is computed, and only for people the viewer may see: themselves and
  // accepted friends who are still in the challenge. A member who is not the viewer's friend is
  // simply not in the answer.
  if (challenge.mode === 'team') return getTeamWeekScoreboard(db, viewerId, challenge, challengeId, new Date(head[0].as_of as string | Date).toISOString())
  const scoreExpr = memberScore(challenge.metric)
  const members = (await db.execute(sql`
    SELECT m.user_id, m.state, u.display_name, u.name,
           CASE WHEN m.state = 'accepted' THEN ${scoreExpr} END AS score
    FROM friend_challenge_members m
    JOIN friend_challenges c ON c.id = m.challenge_id
    JOIN users u ON u.id = m.user_id
    WHERE m.challenge_id = ${challengeId}::uuid AND m.state IN ('invited', 'accepted')
      AND (m.user_id = ${viewerId}::uuid OR ${areFriends(sql`${viewerId}::uuid`, sql`m.user_id`)})
  `)).rows as Row[]

  const rows: ChallengeScoreRow[] = members.map(r => ({
    userId: r.user_id as string,
    name: profileDisplayName({ displayName: r.display_name as string | null, name: r.name as string | null }) ?? 'A friend',
    isMe: r.user_id === viewerId,
    state: r.state as 'invited' | 'accepted',
    score: r.score == null ? null : Math.round(Number(r.score) * 10) / 10,
  }))
  rows.sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.name.localeCompare(b.name) || a.userId.localeCompare(b.userId))
  let lastScore: number | null = null
  let lastRank = 0
  const ranked = rows.map((r, i) => {
    if (r.score === null) return { ...r, rank: null }
    if (r.score !== lastScore) { lastRank = i + 1; lastScore = r.score }
    return { ...r, rank: lastRank }
  })
  return { challenge, rows: ranked, asOf: new Date(head[0].as_of as string | Date).toISOString() }
}
