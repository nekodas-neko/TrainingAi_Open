// #5034 — no trainer read hands out the name or picture of a switched-off account, on either side.
// The relationship stays listed, so the other person can still end it. Real Postgres, skipped
// without DATABASE_URL.
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const COACH = '50340000-0000-4000-8000-0000000000a1'
const PUPIL = '50340000-0000-4000-8000-0000000000a2'
const BLANK = { displayName: null, name: null, avatar: null }

describe.skipIf(!canRun)('trainer reads of a switched-off account (#5034)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  let relationshipId: string
  const clean = () => pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [[COACH, PUPIL]])
  const switchOff = (id: string) => pool.query('UPDATE users SET is_active = false WHERE id = $1', [id])

  beforeAll(async () => {
    pool = (await import('@/lib/data/postgres/client')).getPool()
    repo = await (await import('@/lib/data')).getRepositoryAsync()
  })
  beforeEach(async () => {
    await clean()
    await pool.query(
      `INSERT INTO users (id, email, name, display_name, avatar, timezone, is_active) VALUES
         ($1, 'coach-5034@example.com', 'Casey Coach', 'Casey', 'https://example.test/c.png', 'Australia/Brisbane', true),
         ($2, 'pupil-5034@example.com', 'Pat Pupil',   'Pat',   'https://example.test/p.png', 'Australia/Brisbane', true)`,
      [COACH, PUPIL])
    relationshipId = (await pool.query(
      `INSERT INTO trainer_relationships (trainer_id, trainee_id, status) VALUES ($1, $2, 'accepted') RETURNING id`,
      [COACH, PUPIL])).rows[0].id
  })
  afterAll(async () => { if (canRun) await clean() })

  it('names both sides while both are on', async () => {
    expect((await repo.listTrainerRelationships(COACH)).asTrainer[0].otherUser.displayName).toBe('Pat')
    expect((await repo.listTrainerRelationships(PUPIL)).asTrainee[0].otherUser.displayName).toBe('Casey')
  })

  it('keeps the row and blanks a switched-off trainee, and the trainer can still end it', async () => {
    await switchOff(PUPIL)
    const [row] = (await repo.listTrainerRelationships(COACH)).asTrainer
    expect(row.id).toBe(relationshipId)
    expect(row.otherUser).toEqual({ id: PUPIL, ...BLANK })
    const ended = await repo.revokeTrainerRelationship(relationshipId, COACH)
    expect(ended.otherUser).toMatchObject(BLANK)
  })

  it('keeps the row and blanks a switched-off trainer, and the trainee can still end it', async () => {
    await switchOff(COACH)
    const [row] = (await repo.listTrainerRelationships(PUPIL)).asTrainee
    expect(row.otherUser).toEqual({ id: COACH, ...BLANK })
    const ended = await repo.revokeTrainerRelationship(relationshipId, PUPIL)
    expect(ended.otherUser).toMatchObject(BLANK)
  })

  it('blanks the sender of a request who has been switched off, and does not let it be accepted', async () => {
    await pool.query(`UPDATE trainer_relationships SET status = 'pending' WHERE id = $1`, [relationshipId])
    await switchOff(COACH)
    expect((await repo.listTrainerRelationships(PUPIL)).asTrainee[0].otherUser).toMatchObject(BLANK)
    await expect(repo.acceptTrainer(relationshipId, PUPIL)).rejects.toMatchObject({ name: 'NotFoundError' })
    expect((await repo.listTrainerRelationships(PUPIL)).asTrainee[0].status).toBe('pending')
  })

  it('does not let a friend request from a switched-off account be accepted', async () => {
    const id = (await pool.query(
      `INSERT INTO friendships (requester_id, addressee_id, status) VALUES ($1, $2, 'pending') RETURNING id`, [COACH, PUPIL])).rows[0].id
    await switchOff(COACH)
    await expect(repo.acceptFriendRequest(id, PUPIL)).rejects.toMatchObject({ name: 'NotFoundError' })
    await pool.query('UPDATE users SET is_active = true WHERE id = $1', [COACH])
    expect((await repo.acceptFriendRequest(id, PUPIL)).status).toBe('accepted')
  })

  it('does not name a switched-off trainer beside a program they gave', async () => {
    const program = (await pool.query(
      `INSERT INTO programs (user_id, name) VALUES ($1, 'Plan A') RETURNING id`, [PUPIL])).rows[0].id
    await pool.query(
      `INSERT INTO trainer_program_assignments (relationship_id, program_id) VALUES ($1, $2)`, [relationshipId, program])
    expect((await repo.listProgramsAssignedTo(PUPIL))[0].trainer.displayName).toBe('Casey')
    await switchOff(COACH)
    expect((await repo.listProgramsAssignedTo(PUPIL))[0].trainer).toMatchObject(BLANK)
  })
})
