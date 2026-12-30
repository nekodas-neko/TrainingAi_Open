import { randomUUID } from 'node:crypto'
import { eq, and, or, ne, inArray, asc, desc, sql, isNull, lte, gt, count, type SQL } from 'drizzle-orm'
import { NotFoundError, UserFacingError } from '@trainingai/shared/errors'
import { normalizeEmail } from '@trainingai/shared/validation/email'
import { promptSafeLine } from '@trainingai/shared/ai/untrusted-text'
import type { getDb } from '../client'
import * as s from '../schema'
import { friendCodeFromInput } from '../friend-code'
import type { Program, StyleSet } from '@trainingai/shared/types'
import type {
  TrainerRelationship, TrainerRelationships, TrainerCounterparty, TrainerRelationshipStatus,
  AssignedProgramSummary, ReceivedProgramAssignment, HeldRelationshipState,
  LinkKind, ProgramLink, ProgramLinks, FriendProgramAssignment,
} from '@trainingai/shared/types/trainer'
import { ASSIGN_LIMITS, type AssignProgramBody, type HeldRelationship } from '@trainingai/shared/validation/trainer'
import { UNCLASSIFIED_EXERCISE_ROLE } from '@trainingai/shared/workout/exercise-role'
import { progressionStyleIdsOwned, saveProgram } from './programs'
import { styleCopyName } from './style-copy-name'
import { accountIsOn, activeFriendship, lockUserRows, pairLockKey, requestCoolOffEnds } from './social'
import { lockAccountRow, lockAccountRowForReplace } from '@/lib/coach/lock-wait'

type Db = ReturnType<typeof getDb>

// #2300. The trainer role is a RELATIONSHIP (`trainer_relationships`): the trainer requests, the
// trainee accepts, either party revokes. `isAdmin` is never read here.
//
// #4877. A row has a `kind`. A `programs` row lets `trainer_id` send `trainee_id` a program and
// nothing else, so EVERY query of this table names a kind through `linkOfKind`, which means `trainer`
// when not told otherwise. Keep every use of the table in this file.
//
// The write that matters is `assignProgramToTrainee`, which calls the existing `saveProgram` with
// the TRAINEE's id. `saveProgram` is already parameterised by user id, so the only thing between
// one user and another's account is the check at the top of that function and the rules after it
// (see its comment).

/** One refusal, one wording: an unknown trainee, someone else's trainee, a pending or revoked
 *  relationship and an inactive account are indistinguishable to the caller, so the route is not a
 *  membership oracle for other users' ids. One exception, accepted for now (#4976): the held
 *  relationships route (`heldRelationshipStates`) can tell a caller who already knows an account's id
 *  whether that account still exists. */
const forbidden = () => new UserFacingError('Forbidden', 403)

/** The one kind check. No argument means `trainer`, never "any". */
const linkOfKind = (kind: LinkKind = 'trainer') => eq(s.trainerRelationships.kind, kind)

// ── Row mapper ────────────────────────────────────────────────────────────────

/**
 * #5034: a switched-off account is named by nothing, on either side. Its id stays, so the row can
 * still be listed and ended.
 */
function counterparty(u: typeof s.users.$inferSelect | null): TrainerCounterparty {
  if (!u?.isActive) return { id: u?.id ?? null, displayName: null, name: null, avatar: null }
  return { id: u.id, displayName: u.displayName, name: u.name, avatar: u.avatar }
}

/**
 * Until a request is accepted, the person who SENT it learns nothing about the target beyond what
 * they typed — RV-195's rule for friend requests. Returning the target's name and id would let
 * anyone probe an email address or friend code and get a profile back. The ADDRESSEE still sees the
 * requester in full: the requester chose to reveal themselves, and the addressee needs that to
 * decide.
 */
function view(
  r: typeof s.trainerRelationships.$inferSelect,
  other: typeof s.users.$inferSelect,
  viewerId: string,
  typed: string | null = null,
  /** The status the row had when the viewer last saw it; differs from `r.status` after a revoke. */
  statusBefore: string = r.status,
): TrainerRelationship {
  const hidden = statusBefore === 'pending' && r.trainerId === viewerId
  return {
    id: r.id,
    trainerId: r.trainerId,
    // The target's user id is as good a probe result as their name, so it is masked with them.
    traineeId: hidden ? null : r.traineeId,
    status: r.status as TrainerRelationshipStatus,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    otherUser: hidden ? { ...counterparty(null), displayName: typed } : counterparty(other),
  }
}

/**
 * The other person on a link `userId` is part of, for `lockUserRows`: NULL for anyone else, so no one
 * else's row is locked. Every writer of a link takes both people's account rows before a link row,
 * the order an account deletion takes them in; without that the two can deadlock.
 */
function otherPartyOfLink(linkId: string, userId: string, kind: LinkKind = 'trainer'): SQL {
  return sql`(SELECT CASE WHEN trainer_id = ${userId}::uuid THEN trainee_id ELSE trainer_id END FROM trainer_relationships
    WHERE id = ${linkId}::uuid AND kind = ${kind} AND (trainer_id = ${userId}::uuid OR trainee_id = ${userId}::uuid))`
}

// ── The handshake ─────────────────────────────────────────────────────────────

/** #4654: assigned programs a trainer may have live on one trainee at once. */
export const MAX_LIVE_ASSIGNED_PROGRAMS = 10

/**
 * Ask someone to be your trainee. #4942: the answer says nothing about the other account. A request
 * to a real account, to no account, to an inactive (never-invited) account and to a pair that already
 * has one all end the same way for the caller: a refusal the route turns into one 202 body. The
 * caller learns the result from their own relationships list. Asking yourself keeps its own 400.
 *
 * The target lookup and the pair reads run on every path: a made-up address takes the same lock
 * (the friend path's `pairLockKey`) and reads the same pair against a throwaway id, so the time taken
 * does not separate it from a real account. It is refused only after the reads.
 */
export async function requestTrainee(db: Db, trainerId: string, emailOrCode: string): Promise<void> {
  const [found] = await db.select().from(s.users)
    // Stored emails are normalised (LA-61), so the typed one must be too, or a capital letter misses.
    .where(or(eq(sql`lower(${s.users.email})`, normalizeEmail(emailOrCode)), eq(s.users.friendCode, friendCodeFromInput(emailOrCode))))
    .limit(1)
  if (found && found.id === trainerId) throw new UserFacingError('You cannot train yourself', 400)
  // An account that was never invited has `is_active = false`: it is no account to ask.
  const target = found?.isActive ? found : undefined

  const targetId = target?.id ?? randomUUID()
  await db.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${pairLockKey(trainerId, targetId)}, 0))`)
    const [existing] = await tx.select().from(s.trainerRelationships)
      .where(and(eq(s.trainerRelationships.trainerId, trainerId), eq(s.trainerRelationships.traineeId, targetId), linkOfKind()))
      .limit(1)
    if (!target) throw new NotFoundError('User')
    if (!existing) {
      const [created] = await tx.insert(s.trainerRelationships)
        .values({ trainerId, traineeId: target.id, status: 'pending', kind: 'trainer' })
        .onConflictDoNothing()
        .returning()
      if (created) return
    }
    // The pair exists. A REVOKED one is asked again from the top, with the trainee's consent needed
    // afresh; a pending or accepted one is a duplicate. #4654: not within REQUEST_COOLDOWN_DAYS of the
    // revoke (`updated_at` is when it was revoked), so a trainee who said no is not asked again at
    // once. The refusal is the same 409 a duplicate gets, so it does not say the pair was ever revoked.
    const coolOffEnds = requestCoolOffEnds()
    const [revived] = await tx.update(s.trainerRelationships)
      .set({ status: 'pending', updatedAt: new Date() })
      .where(and(
        eq(s.trainerRelationships.trainerId, trainerId),
        eq(s.trainerRelationships.traineeId, target.id),
        linkOfKind(),
        eq(s.trainerRelationships.status, 'revoked'),
        lte(s.trainerRelationships.updatedAt, coolOffEnds),
      ))
      .returning()
    if (!revived) throw new UserFacingError('Trainer request already exists', 409)
  })
}

/** Only the TRAINEE can accept: the update is scoped `trainee_id = userId`, so the trainer
 *  accepting their own request matches 0 rows and is a 404. So does a request whose trainer has been
 *  switched off since (#5034). */
export async function acceptTrainer(db: Db, relationshipId: string, userId: string): Promise<TrainerRelationship> {
  const [r] = await db.update(s.trainerRelationships)
    .set({ status: 'accepted', updatedAt: new Date() })
    .where(and(
      eq(s.trainerRelationships.id, relationshipId),
      eq(s.trainerRelationships.traineeId, userId),
      eq(s.trainerRelationships.status, 'pending'),
      linkOfKind(),
      accountIsOn(db, s.trainerRelationships.trainerId),
    ))
    .returning()
  if (!r) throw new NotFoundError('Request')
  const [other] = await db.select().from(s.users).where(eq(s.users.id, r.trainerId)).limit(1)
  return view(r, other, userId)
}

/**
 * Either party, from pending or accepted. Programs already assigned stay with the trainee.
 *
 * #4877: ending an ACCEPTED trainer link also ends a programs link in the same direction. Both people
 * are told the programs stop, and an app without programs links could not see one to end it.
 */
export async function revokeTrainerRelationship(db: Db, relationshipId: string, userId: string): Promise<TrainerRelationship> {
  return db.transaction(async tx => {
    await lockUserRows(tx, userId, otherPartyOfLink(relationshipId, userId))
    // The status BEFORE the update decides the mask: afterwards every row is 'revoked', and a trainer
    // revoking their own pending request must not get the target's profile back (RV-195). The update
    // is pinned to that status, so a row that moved in between is a 404 rather than an unmasked reply.
    const [before] = await tx.select({ status: s.trainerRelationships.status }).from(s.trainerRelationships)
      .where(and(
        eq(s.trainerRelationships.id, relationshipId),
        or(eq(s.trainerRelationships.trainerId, userId), eq(s.trainerRelationships.traineeId, userId)),
        linkOfKind(),
        ne(s.trainerRelationships.status, 'revoked'),
      ))
      .limit(1)
    if (!before) throw new NotFoundError('Relationship')
    const [r] = await tx.update(s.trainerRelationships)
      .set({ status: 'revoked', updatedAt: new Date() })
      .where(and(
        eq(s.trainerRelationships.id, relationshipId),
        or(eq(s.trainerRelationships.trainerId, userId), eq(s.trainerRelationships.traineeId, userId)),
        linkOfKind(),
        eq(s.trainerRelationships.status, before.status),
      ))
      .returning()
    if (!r) throw new NotFoundError('Relationship')
    if (before.status === 'accepted') {
      await revokeProgramRows(tx as unknown as Db, and(
        eq(s.trainerRelationships.trainerId, r.trainerId), eq(s.trainerRelationships.traineeId, r.traineeId),
      )!)
    }
    const otherId = r.trainerId === userId ? r.traineeId : r.trainerId
    const [other] = await tx.select().from(s.users).where(eq(s.users.id, otherId)).limit(1)
    return view(r, other, userId, null, before.status)
  })
}

export async function listTrainerRelationships(db: Db, userId: string): Promise<TrainerRelationships> {
  const [asTrainerRows, asTraineeRows] = await Promise.all([
    db.select({ r: s.trainerRelationships, u: s.users }).from(s.trainerRelationships)
      .innerJoin(s.users, eq(s.users.id, s.trainerRelationships.traineeId))
      .where(and(eq(s.trainerRelationships.trainerId, userId), linkOfKind(), ne(s.trainerRelationships.status, 'revoked')))
      .orderBy(desc(s.trainerRelationships.createdAt)),
    db.select({ r: s.trainerRelationships, u: s.users }).from(s.trainerRelationships)
      .innerJoin(s.users, eq(s.users.id, s.trainerRelationships.trainerId))
      .where(and(eq(s.trainerRelationships.traineeId, userId), linkOfKind(), ne(s.trainerRelationships.status, 'revoked')))
      .orderBy(desc(s.trainerRelationships.createdAt)),
  ])
  return {
    asTrainer: asTrainerRows.map(({ r, u }) => view(r, u, userId)),
    asTrainee: asTraineeRows.map(({ r, u }) => view(r, u, userId)),
  }
}

/**
 * #4943. Whether each relationship a phone holds notes for is still on, one answer per id asked.
 * One statement, so every answer comes from the same snapshot.
 *
 * `ended`: the viewer's own row is revoked, or pending (it was revoked and asked again), or the
 * viewer has no such row AND the other account the phone saw on it no longer exists. Someone else's
 * relationship id is not joined at all, so it answers exactly like an id that was never issued.
 * A row merely not found is not enough to delete on.
 *
 * `since` is `updated_at` of an accepted row: only accept, revoke and re-request write it, so on an
 * accepted row it is the moment of acceptance.
 */
export async function heldRelationshipStates(
  db: Db, userId: string, held: HeldRelationship[],
): Promise<HeldRelationshipState[]> {
  const asked = [...new Map(held.map(h => [h.id, h])).values()]
  const result = await db.execute(sql`
    SELECT h.id, r.status, r.updated_at AS "updatedAt",
      (h."otherUserId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = h."otherUserId"::uuid)) AS "otherGone"
    FROM jsonb_to_recordset(${JSON.stringify(asked)}::jsonb) AS h(id text, "otherUserId" text)
    LEFT JOIN trainer_relationships r
      ON r.id = h.id::uuid AND r.kind = 'trainer' AND (r.trainer_id = ${userId} OR r.trainee_id = ${userId})
    WHERE EXISTS (SELECT 1 FROM users me WHERE me.id = ${userId})`)
  // No rows means the viewer's own account is not there (or the read is short): never a partial list.
  if (result.rows.length !== asked.length) throw new Error('Could not answer for every relationship')
  return (result.rows as { id: string; status: string | null; updatedAt: Date | string | null; otherGone: boolean }[])
    .map(row => {
      if (row.status === 'accepted') {
        return { id: row.id, state: 'active' as const, since: new Date(row.updatedAt!).toISOString() }
      }
      const ended = row.status !== null || row.otherGone
      return { id: row.id, state: ended ? 'ended' as const : 'active' as const, since: null }
    })
}

// ── The guard ─────────────────────────────────────────────────────────────────

/**
 * The id of the ACCEPTED relationship in which `trainerId` trains `traineeId`, or null. A programs
 * link is not one.
 *
 * Read from the table on EVERY call and never from the session or the JWT — the same rule
 * `requireAdmin` follows, because a claim can be 30 days stale and a revocation must bite on the
 * next request. Both accounts must be active, and a user is never their own trainer.
 */
export async function acceptedTrainerRelationshipId(
  db: Db, trainerId: string, traineeId: string, opts: LockOpts = {},
): Promise<string | null> {
  return acceptedLinkId(db, trainerId, traineeId, opts)
}

type LockOpts = { lock?: boolean | 'update' }

async function acceptedLinkId(
  db: Db, trainerId: string, traineeId: string, opts: LockOpts, kind: LinkKind = 'trainer',
): Promise<string | null> {
  if (!trainerId || !traineeId || trainerId === traineeId) return null
  const query = db.select({ id: s.trainerRelationships.id }).from(s.trainerRelationships)
    .where(and(
      eq(s.trainerRelationships.trainerId, trainerId),
      eq(s.trainerRelationships.traineeId, traineeId),
      linkOfKind(kind),
      eq(s.trainerRelationships.status, 'accepted'),
    ))
    .limit(1)
  // A share lock keeps a concurrent revoke from committing between this check and the write that
  // relies on it: the revoke's UPDATE waits for the assigning transaction to finish. `'update'` also
  // excludes other lockers of the same row (share locks do not exclude each other), so assigns for one
  // relationship run one at a time: #4654's cap count cannot be passed by parallel assigns.
  const [rel] = opts.lock === 'update' ? await query.for('update') : opts.lock ? await query.for('share') : await query
  if (!rel) return null
  const active = await db.select({ id: s.users.id }).from(s.users)
    .where(and(inArray(s.users.id, [trainerId, traineeId]), eq(s.users.isActive, true)))
  return active.length === 2 ? rel.id : null
}

async function areActiveFriends(db: Pick<Db, 'execute'>, a: string, b: string): Promise<boolean> {
  const res = await db.execute(sql`SELECT 1 AS ok WHERE ${activeFriendship(sql`${a}::uuid`, sql`${b}::uuid`)}`)
  return res.rows.length > 0
}

/**
 * #4877. The one check for "may `senderId` send `receiverId` a program": an accepted trainer link, or
 * else an accepted programs link between two people who are still friends now. Null when neither.
 */
export async function programSendLink(
  db: Db, senderId: string, receiverId: string, opts: LockOpts = {},
): Promise<{ id: string; kind: LinkKind } | null> {
  const trainerLink = await acceptedLinkId(db, senderId, receiverId, opts)
  if (trainerLink) return { id: trainerLink, kind: 'trainer' }
  const programsLink = await acceptedLinkId(db, senderId, receiverId, opts, 'programs')
  if (!programsLink || !(await areActiveFriends(db, senderId, receiverId))) return null
  return { id: programsLink, kind: 'programs' }
}

// ── Programs-only links (#4877) ───────────────────────────────────────────────

/** Ends the programs links `which` matches. It cannot touch a trainer link. */
async function revokeProgramRows(db: Db, which: SQL) {
  return db.update(s.trainerRelationships)
    .set({ status: 'revoked', updatedAt: new Date() })
    .where(and(which, linkOfKind('programs'), ne(s.trainerRelationships.status, 'revoked')))
    .returning()
}

/** An unfriend ends the programs links between the two, both ways, so a later re-friend revives none. */
export async function endProgramLinksBetween(db: Db, a: string, b: string): Promise<void> {
  await revokeProgramRows(db, or(
    and(eq(s.trainerRelationships.trainerId, a), eq(s.trainerRelationships.traineeId, b)),
    and(eq(s.trainerRelationships.trainerId, b), eq(s.trainerRelationships.traineeId, a)),
  )!)
}

function programLink(r: typeof s.trainerRelationships.$inferSelect, other: typeof s.users.$inferSelect): ProgramLink {
  return {
    id: r.id,
    kind: 'programs',
    senderId: r.trainerId,
    receiverId: r.traineeId,
    status: r.status as TrainerRelationshipStatus,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    otherUser: counterparty(other),
  }
}

/**
 * Ask a friend to accept programs from you. A non-friend, an unknown id and a switched-off account get
 * one 403. A request that already stands, is already accepted, or was ended within the cool-off changes
 * nothing and returns normally, so the answer does not say the friend said no.
 *
 * A PENDING trainer request is deliberately not looked at: it was sent to a typed email or code, and
 * refusing here because of it would tell the sender which friend that address belongs to.
 */
export async function requestProgramLink(db: Db, senderId: string, receiverId: string): Promise<void> {
  if (senderId === receiverId) throw new UserFacingError('You cannot send yourself a program', 400)
  await db.transaction(async tx => {
    // The locks `removeFriend` takes, so an unfriend cannot land between the friend check and the insert.
    await lockUserRows(tx, senderId, sql`${receiverId}::uuid`)
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${pairLockKey(senderId, receiverId)}, 0))`)
    if (!(await areActiveFriends(tx, senderId, receiverId))) throw forbidden()
    if (await acceptedLinkId(tx as unknown as Db, senderId, receiverId, {})) {
      throw new UserFacingError('You already train this person, so you can send them programs now.', 409)
    }
    const [created] = await tx.insert(s.trainerRelationships)
      .values({ trainerId: senderId, traineeId: receiverId, status: 'pending', kind: 'programs' })
      .onConflictDoNothing()
      .returning()
    if (created) return
    await tx.update(s.trainerRelationships)
      .set({ status: 'pending', updatedAt: new Date() })
      .where(and(
        eq(s.trainerRelationships.trainerId, senderId),
        eq(s.trainerRelationships.traineeId, receiverId),
        linkOfKind('programs'),
        eq(s.trainerRelationships.status, 'revoked'),
        lte(s.trainerRelationships.updatedAt, requestCoolOffEnds()),
      ))
  })
}

/** Only the receiver accepts, and only while the two are still friends. Anything else is a 404. */
export async function acceptProgramLink(db: Db, linkId: string, userId: string): Promise<ProgramLink> {
  return db.transaction(async tx => {
    const waiting = and(
      eq(s.trainerRelationships.id, linkId),
      eq(s.trainerRelationships.traineeId, userId),
      linkOfKind('programs'),
      eq(s.trainerRelationships.status, 'pending'),
    )
    const [row] = await tx.select({ senderId: s.trainerRelationships.trainerId }).from(s.trainerRelationships)
      .where(waiting).limit(1)
    if (!row) throw new NotFoundError('Request')
    await lockUserRows(tx, userId, sql`${row.senderId}::uuid`)
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${pairLockKey(row.senderId, userId)}, 0))`)
    if (!(await areActiveFriends(tx, row.senderId, userId))) throw new NotFoundError('Request')
    const [r] = await tx.update(s.trainerRelationships)
      .set({ status: 'accepted', updatedAt: new Date() })
      .where(waiting)
      .returning()
    if (!r) throw new NotFoundError('Request')
    const [other] = await tx.select().from(s.users).where(eq(s.users.id, r.trainerId)).limit(1)
    return programLink(r, other)
  })
}

/** Either party, from pending or accepted. A trainer link between the two is not touched. */
export async function revokeProgramLink(db: Db, linkId: string, userId: string): Promise<ProgramLink> {
  return db.transaction(async tx => {
    await lockUserRows(tx, userId, otherPartyOfLink(linkId, userId, 'programs'))
    const [r] = await revokeProgramRows(tx as unknown as Db, and(
      eq(s.trainerRelationships.id, linkId),
      or(eq(s.trainerRelationships.trainerId, userId), eq(s.trainerRelationships.traineeId, userId)),
    )!)
    if (!r) throw new NotFoundError('Relationship')
    const otherId = r.trainerId === userId ? r.traineeId : r.trainerId
    const [other] = await tx.select().from(s.users).where(eq(s.users.id, otherId)).limit(1)
    return programLink(r, other)
  })
}

export async function listProgramLinks(db: Db, userId: string): Promise<ProgramLinks> {
  type Party = typeof s.trainerRelationships.trainerId | typeof s.trainerRelationships.traineeId
  const side = async (mine: Party, theirs: Party) =>
    (await db.select({ r: s.trainerRelationships, u: s.users }).from(s.trainerRelationships)
      .innerJoin(s.users, eq(s.users.id, theirs))
      .where(and(eq(mine, userId), linkOfKind('programs'), ne(s.trainerRelationships.status, 'revoked')))
      .orderBy(desc(s.trainerRelationships.createdAt))
    ).map(({ r, u }) => programLink(r, u))
  const [sending, receiving] = await Promise.all([
    side(s.trainerRelationships.trainerId, s.trainerRelationships.traineeId),
    side(s.trainerRelationships.traineeId, s.trainerRelationships.trainerId),
  ])
  return { sending, receiving }
}

// ── Assigning a program ───────────────────────────────────────────────────────

function sameSets(a: StyleSet[], b: StyleSet[]): boolean {
  if (a.length !== b.length) return false
  const bySet = new Map(b.map(x => [x.setNumber, x]))
  return a.every(x => {
    const y = bySet.get(x.setNumber)
    return !!y && y.pct === x.pct && y.reps === x.reps && y.restSec === x.restSec && y.useFor1rm === x.useFor1rm
  })
}

/**
 * Copy the trainer's styles into the trainee's account (plan §2) and return trainerStyleId → the
 * trainee's copy. The trainee ends up owning every row their program depends on, so nothing
 * crosses accounts: no cross-account foreign key exists to guard, audit or break when the trainer
 * deletes a style or the relationship ends. (`session_exercises.style_id` is `ON DELETE SET NULL`,
 * so a reference into the trainer's library would be silent corruption of the trainee's program.)
 *
 * **A copy never overwrites the trainee's own style.** `saveProgressionStyle` upserts on
 * (user, name) and then deletes and re-inserts the sets, which would replace a trainee's "Heavy
 * Triples" with the trainer's. So the name is chosen first: the trainer's own name if it is free;
 * the trainee's existing style of that name if it is the identical prescription (so assigning twice
 * does not pile up duplicates); otherwise "<name> (from <trainer>)", then a counter.
 */
async function copyStylesToTrainee(
  db: Db, trainerId: string, traineeId: string, styleIds: string[],
): Promise<Map<string, string>> {
  const copies = new Map<string, string>()
  if (!styleIds.length) return copies

  const [trainerStyles, trainer, traineeStyles] = await Promise.all([
    db.select().from(s.progressionStyles)
      .where(and(eq(s.progressionStyles.userId, trainerId), inArray(s.progressionStyles.id, styleIds)))
      .orderBy(asc(s.progressionStyles.name)),
    db.select().from(s.users).where(eq(s.users.id, trainerId)).limit(1),
    db.select().from(s.progressionStyles).where(eq(s.progressionStyles.userId, traineeId)),
  ])
  // Ownership was verified by the caller; this is the same fact checked against the rows read.
  if (trainerStyles.length !== styleIds.length) throw new UserFacingError('Invalid styleId', 400)

  const allSets = await db.select().from(s.styleSets)
    .where(inArray(s.styleSets.styleId, [...trainerStyles.map(r => r.id), ...traineeStyles.map(r => r.id)]))
    .orderBy(asc(s.styleSets.setNumber))
  const setsOf = (id: string): StyleSet[] => allSets.filter(x => x.styleId === id).map(x => ({
    id: x.id, styleId: x.styleId, setNumber: x.setNumber, pct: x.pct, reps: x.reps, restSec: x.restSec, useFor1rm: x.useFor1rm,
  }))

  const taken = new Map(traineeStyles.map(r => [r.name, r.id]))
  // The copy's name is read by the trainee's Coach and AI prompts, like every other style name, so
  // the trainer's name in it is one clean line of bounded length (a display name can hold newlines).
  const label = promptSafeLine(trainer[0]?.displayName ?? trainer[0]?.name ?? '').slice(0, 40).trim() || 'trainer'

  for (const src of trainerStyles) {
    const srcSets = setsOf(src.id)
    let chosen: string | null = null
    for (let n = 0; n < 50 && !chosen; n++) {
      const candidate = styleCopyName(src.name, label, n)
      const existingId = taken.get(candidate)
      if (!existingId) {
        const [row] = await db.insert(s.progressionStyles).values({ userId: traineeId, name: candidate }).returning({ id: s.progressionStyles.id })
        if (!row) throw new Error('trainer assign: style copy inserted no row')
        if (srcSets.length) {
          const inserted = await db.insert(s.styleSets).values(srcSets.map(x => ({
            styleId: row.id, setNumber: x.setNumber, pct: x.pct, reps: x.reps, restSec: x.restSec, useFor1rm: x.useFor1rm,
          }))).returning({ id: s.styleSets.id })
          if (inserted.length !== srcSets.length) throw new Error('trainer assign: style copy inserted the wrong number of sets')
        }
        taken.set(candidate, row.id)
        copies.set(src.id, row.id)
        chosen = candidate
      } else if (sameSets(setsOf(existingId), srcSets)) {
        copies.set(src.id, existingId)
        chosen = candidate
      }
    }
    if (!chosen) throw new UserFacingError('Could not copy that progression style', 409)
  }
  return copies
}

/** #4877: how many programs one programs link carries in any window this long. */
export const MAX_PROGRAMS_LINK_SENDS = 10
export const PROGRAMS_LINK_SEND_WINDOW_DAYS = 30

/** `name`, or "name (2)", "name (3)"… the first the account has no live program called. */
function freeProgramName(name: string, taken: ReadonlySet<string>): string {
  let candidate = name
  for (let n = 2; taken.has(candidate); n++) {
    const suffix = ` (${n})`
    candidate = `${name.slice(0, ASSIGN_LIMITS.maxNameChars - suffix.length).trimEnd()}${suffix}`
  }
  return candidate
}

/**
 * Build a program in the TRAINEE's account and record who assigned it. One transaction: a failure
 * anywhere leaves no stray style copies and no half-built program.
 *
 * - The relationship is re-checked INSIDE the transaction under a row lock, whatever the route
 *   already did.
 * - #4877: through a programs link the sender must learn nothing about the receiver. A name the
 *   receiver already uses is numbered instead of refused, and the limit counts what was SENT, so
 *   deleting a program frees nothing the sender could notice.
 * - Every id (program, sessions, exercises, schedule) is minted here. A trainer-supplied id could
 *   only ever point at someone else's row.
 * - The program arrives INACTIVE and `saveProgram` is given no `id`, so it can only insert: it
 *   cannot update, and so cannot overwrite, any existing program of the trainee's, and it does not
 *   touch their active one.
 */
export async function assignProgramToTrainee(
  db: Db, trainerId: string, traineeId: string, input: AssignProgramBody['program'],
): Promise<{ assignmentId: string; program: Program; via: LinkKind }> {
  return db.transaction(async tx => {
    await lockAccountRow(tx as never, traineeId) // #5124: before the relationship row's lock
    const t = tx as unknown as Db
    const link = await programSendLink(t, trainerId, traineeId, { lock: 'update' })
    if (!link) throw forbidden()
    const relationshipId = link.id

    let name = input.name
    if (link.kind === 'programs') {
      const since = new Date(Date.now() - PROGRAMS_LINK_SEND_WINDOW_DAYS * 86_400_000)
      const [{ sent }] = await t.select({ sent: count() }).from(s.trainerProgramAssignments)
        .where(and(eq(s.trainerProgramAssignments.relationshipId, relationshipId), gt(s.trainerProgramAssignments.createdAt, since)))
      if (sent >= MAX_PROGRAMS_LINK_SENDS) {
        throw new UserFacingError(`You have sent this friend ${MAX_PROGRAMS_LINK_SENDS} programs in the last ${PROGRAMS_LINK_SEND_WINDOW_DAYS} days. Try again later.`, 409)
      }
      await lockAccountRowForReplace(t as never, traineeId) // before the names are read
      const mine = await t.select({ name: s.programs.name }).from(s.programs)
        .where(and(eq(s.programs.userId, traineeId), isNull(s.programs.deletedAt)))
      name = freeProgramName(name, new Set(mine.map(p => p.name)))
    } else {
      // #4654: programs are tombstoned, not removed, so count only assignments whose program is still
      // live and still the trainee's. The row lock above makes this count and the insert one step.
      const [{ live }] = await t.select({ live: count() }).from(s.trainerProgramAssignments)
        .innerJoin(s.programs, eq(s.programs.id, s.trainerProgramAssignments.programId))
        .where(and(
          eq(s.trainerProgramAssignments.relationshipId, relationshipId),
          eq(s.programs.userId, traineeId),
          isNull(s.programs.deletedAt),
        ))
      if (live >= MAX_LIVE_ASSIGNED_PROGRAMS) {
        throw new UserFacingError(`This person already has ${MAX_LIVE_ASSIGNED_PROGRAMS} of your programs. Ask them to delete one first.`, 409)
      }
    }

    const styleIds = [...new Set(input.sessions.flatMap(sess => sess.exercises.map(ex => ex.styleId)).filter((v): v is string => !!v))]
    if (!(await progressionStyleIdsOwned(t, trainerId, styleIds))) throw new UserFacingError('Invalid styleId', 400)
    const copies = await copyStylesToTrainee(t, trainerId, traineeId, styleIds)

    const sessionIds = input.sessions.map(() => crypto.randomUUID())
    const now = new Date()
    const program: Program = {
      id: '', userId: traineeId, name, isActive: false,
      sessions: input.sessions.map((sess, i) => ({
        id: sessionIds[i], programId: '', name: sess.name, position: sess.position ?? i,
        icon: sess.icon ?? undefined,
        timeBudgetMinutes: sess.timeBudgetMinutes ?? 60,
        exercises: sess.exercises.map((ex, j) => ({
          id: crypto.randomUUID(), sessionId: sessionIds[i], exerciseName: ex.exerciseName,
          styleId: ex.styleId ? copies.get(ex.styleId) : undefined,
          muscleGroups: ex.muscleGroups ?? [],
          position: ex.position ?? j,
          exerciseRole: ex.exerciseRole ?? UNCLASSIFIED_EXERCISE_ROLE,
          supersetGroup: ex.supersetGroup ?? null,
        })),
      })),
      schedule: input.schedule ? {
        id: '', programId: '', type: input.schedule.type, restAfterN: input.schedule.restAfterN ?? undefined,
        days: (input.schedule.days ?? []).map(d => ({
          dayOfWeek: d.dayOfWeek,
          sessionId: d.sessionIndex === null ? undefined : sessionIds[d.sessionIndex],
        })),
        reminderEnabled: false, reminderTime: null,
      } : undefined,
      createdAt: now, updatedAt: now,
      phaseMode: 'manual',
      sessionsPerCycle: input.sessionsPerCycle ?? undefined,
      totalWeeks: input.totalWeeks ?? undefined,
      trainingGoal: input.trainingGoal ?? 'strength',
      autoApplyPrescriptions: false,
    }

    const saved = await saveProgram(t, traineeId, program)

    const [assignment] = await t.insert(s.trainerProgramAssignments)
      .values({ relationshipId, programId: saved.id })
      .returning({ id: s.trainerProgramAssignments.id })
    if (!assignment) throw new Error('trainer assign: assignment inserted no row')
    return { assignmentId: assignment.id, program: saved, via: link.kind }
  })
}

// ── Reading assignments ───────────────────────────────────────────────────────

/** What this trainer assigned to this trainee: a summary, never the trainee's other data. */
export async function listProgramsAssignedBy(db: Db, trainerId: string, traineeId: string): Promise<AssignedProgramSummary[]> {
  const relationshipId = await acceptedTrainerRelationshipId(db, trainerId, traineeId)
  if (!relationshipId) throw forbidden()
  const rows = await db.select({
    assignmentId: s.trainerProgramAssignments.id,
    assignedAt: s.trainerProgramAssignments.createdAt,
    programId: s.programs.id, name: s.programs.name, isActive: s.programs.isActive,
  }).from(s.trainerProgramAssignments)
    .innerJoin(s.programs, eq(s.programs.id, s.trainerProgramAssignments.programId))
    // Belt and braces: the program must still be the trainee's, and not deleted by them (the same
    // live set the program cap counts).
    .where(and(eq(s.trainerProgramAssignments.relationshipId, relationshipId), eq(s.programs.userId, traineeId), isNull(s.programs.deletedAt)))
    .orderBy(desc(s.trainerProgramAssignments.createdAt))
  if (!rows.length) return []
  const counts = await db.select({ programId: s.programSessions.programId, n: sql<number>`count(*)::int` })
    .from(s.programSessions)
    .where(and(inArray(s.programSessions.programId, rows.map(r => r.programId)), isNull(s.programSessions.deletedAt)))
    .groupBy(s.programSessions.programId)
  const countOf = new Map(counts.map(c => [c.programId, c.n]))
  return rows.map(r => ({
    assignmentId: r.assignmentId, programId: r.programId, name: r.name, isActive: r.isActive,
    sessionCount: countOf.get(r.programId) ?? 0, assignedAt: r.assignedAt.toISOString(),
  }))
}

/** Programs `userId` was sent through links of one kind, with the sender only while that link is on. */
async function receivedPrograms(db: Db, userId: string, kind: LinkKind = 'trainer') {
  const rows = await db.select({
    assignmentId: s.trainerProgramAssignments.id,
    assignedAt: s.trainerProgramAssignments.createdAt,
    programId: s.programs.id, name: s.programs.name, isActive: s.programs.isActive,
    relationshipStatus: s.trainerRelationships.status,
    sender: s.users,
  }).from(s.trainerProgramAssignments)
    .innerJoin(s.trainerRelationships, eq(s.trainerRelationships.id, s.trainerProgramAssignments.relationshipId))
    .innerJoin(s.programs, eq(s.programs.id, s.trainerProgramAssignments.programId))
    .innerJoin(s.users, eq(s.users.id, s.trainerRelationships.trainerId))
    // #4877: a friend's program that was deleted is not listed, or a phone would look for it for ever.
    // The trainer list keeps its deleted ones, as it always has.
    .where(and(eq(s.trainerRelationships.traineeId, userId), linkOfKind(kind), eq(s.programs.userId, userId),
      kind === 'programs' ? isNull(s.programs.deletedAt) : undefined))
    .orderBy(desc(s.trainerProgramAssignments.createdAt))
  return rows.map(r => ({
    program: {
      assignmentId: r.assignmentId, programId: r.programId, name: r.name, isActive: r.isActive,
      assignedAt: r.assignedAt.toISOString(),
    },
    // #4942: the sender's name and avatar are shown only while the relationship is active. After a
    // revoke the program stays and so does the fact it was assigned, but the person is as any
    // non-friend would see them: no id, no name, no picture.
    sender: counterparty(r.relationshipStatus === 'accepted' ? r.sender : null),
  }))
}

/** The trainee's side: programs their trainers gave them. Kept after a revocation: the program is
 *  theirs either way. */
export async function listProgramsAssignedTo(db: Db, traineeId: string): Promise<ReceivedProgramAssignment[]> {
  return (await receivedPrograms(db, traineeId)).map(({ program, sender }) => ({ ...program, trainer: sender }))
}

/** #4877: programs friends sent through a programs link. Kept apart, so none reads as a trainer's. */
export async function listProgramsSentByFriends(db: Db, userId: string): Promise<FriendProgramAssignment[]> {
  return (await receivedPrograms(db, userId, 'programs')).map(({ program, sender }) => ({ ...program, sender }))
}
