/**
 * `GET /api/friends/[id]/lifts` (#4612, the lift comparison trial): one friend's best estimated 1RM
 * per exercise. It is another person's data, so the tests are the boundary: every refusal is the
 * same 404, the answer carries exactly three fields, and the limiter runs before any lookup.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const getFriendIds = vi.fn(async (_u: string) => [] as string[])
const listPersonalRecordsDated = vi.fn(
  async (_u: string) => [] as { exerciseName: string; estimated1rm: number; achievedAt: Date; [k: string]: unknown }[],
)
const reportServerError = vi.fn()

let sessionUser: { id: string } | null = null
vi.mock('@/auth', () => ({ auth: async () => (sessionUser ? { user: sessionUser } : null) }))
vi.mock('@/lib/data', () => {
  const repo = async () => ({ getFriendIds, listPersonalRecordsDated })
  return { getRepository: repo, getRepositoryAsync: repo }
})
vi.mock('@/lib/observability', () => ({ reportServerError: (...a: unknown[]) => reportServerError(...a) }))
let rateAllowed = true
const rateKeys: string[] = []
vi.mock('@/lib/rate-limit', () => ({
  rateLimit: (key: string) => {
    rateKeys.push(key)
    return rateAllowed
  },
}))

import { GET } from '@/app/api/friends/[id]/lifts/route'

const ME = '00000000-0000-4000-8000-00000000000a'
const FRIEND = '00000000-0000-4000-8000-00000000000b'
const LIB_ID = '00000000-0000-4000-8000-0000000000e1'
const CUSTOM_ID = '00000000-0000-4000-8000-0000000000e2'
const STRANGER = '00000000-0000-4000-8000-00000000000c'

const get = (id: string) =>
  GET(new Request(`http://localhost/api/friends/${id}/lifts`) as never, { params: Promise.resolve({ id }) } as never)

beforeEach(() => {
  vi.clearAllMocks()
  sessionUser = { id: ME }
  rateAllowed = true
  rateKeys.length = 0
  getFriendIds.mockResolvedValue([FRIEND])
  listPersonalRecordsDated.mockResolvedValue([])
})

describe('GET /api/friends/[id]/lifts', () => {
  it('needs a session', async () => {
    sessionUser = null
    expect((await get(FRIEND)).status).toBe(401)
    expect(listPersonalRecordsDated).not.toHaveBeenCalled()
  })

  it('refuses an id that is not a uuid before anything is read', async () => {
    const res = await get('not-a-uuid')
    expect(res.status).toBe(400)
    expect(getFriendIds).not.toHaveBeenCalled()
  })

  it('answers one identical 404 for a stranger, a pending or declined request and yourself, and reads no lifts', async () => {
    // `getFriendIds` lists accepted friendships only, so pending, declined and unknown ids are all "not in the list".
    const bodies: string[] = []
    for (const id of [STRANGER, ME]) {
      const res = await get(id)
      expect(res.status).toBe(404)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      bodies.push(await res.text())
    }
    getFriendIds.mockResolvedValue([])
    const none = await get(FRIEND)
    expect(none.status).toBe(404)
    bodies.push(await none.text())
    expect(new Set(bodies).size).toBe(1)
    expect(listPersonalRecordsDated).not.toHaveBeenCalled()
  })

  it('never asks for the viewer’s own lifts as a friend’s', async () => {
    getFriendIds.mockResolvedValue([ME, FRIEND])
    expect((await get(ME)).status).toBe(404)
    expect(listPersonalRecordsDated).not.toHaveBeenCalled()
  })

  it('answers an accepted friend with exactly a library id, a name, an estimate and a date', async () => {
    listPersonalRecordsDated.mockResolvedValue([
      {
        exerciseId: LIB_ID,
        libraryEntryIsCustom: false,
        exerciseName: 'Back Squat',
        estimated1rm: 140.5,
        achievedAt: new Date('2026-11-02T08:00:00.000Z'),
        // Fields a future record might carry; none may leave.
        userId: FRIEND,
        id: 'rec-1',
        bodyweightKg: 80,
        reps: 5,
        notes: 'felt great',
        workoutSessionId: 'ws-1',
      },
    ])
    const res = await get(FRIEND)
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    expect(listPersonalRecordsDated).toHaveBeenCalledWith(FRIEND)
    const body = await res.json()
    expect(body).toEqual({
      lifts: [{ exerciseId: LIB_ID, exerciseName: 'Back Squat', estimated1rm: 140.5, achievedAt: '2026-11-02T08:00:00.000Z' }],
    })
    expect(Object.keys(body.lifts[0]).sort()).toEqual(['achievedAt', 'estimated1rm', 'exerciseId', 'exerciseName'])
  })

  it('sends null for a custom exercise and for a record with no library row, never the custom id', async () => {
    listPersonalRecordsDated.mockResolvedValue([
      { exerciseId: CUSTOM_ID, libraryEntryIsCustom: true, exerciseName: 'Sled Drag', estimated1rm: 80, achievedAt: new Date('2026-11-02T08:00:00.000Z') },
      { exerciseId: null, libraryEntryIsCustom: false, exerciseName: 'Old Lift', estimated1rm: 70, achievedAt: new Date('2026-11-02T08:00:00.000Z') },
    ])
    const text = await (await get(FRIEND)).text()
    expect(JSON.parse(text).lifts.map((l: { exerciseId: unknown }) => l.exerciseId)).toEqual([null, null])
    expect(text).not.toContain(CUSTOM_ID)
  })

  it('leaves out a record with no name or no usable estimate', async () => {
    listPersonalRecordsDated.mockResolvedValue([
      { exerciseName: '  ', estimated1rm: 100, achievedAt: new Date('2026-11-02T08:00:00.000Z') },
      { exerciseName: 'Deadlift', estimated1rm: 0, achievedAt: new Date('2026-11-02T08:00:00.000Z') },
      { exerciseName: 'Bench Press', estimated1rm: 90, achievedAt: new Date('2026-11-03T08:00:00.000Z') },
    ])
    expect((await (await get(FRIEND)).json()).lifts.map((l: { exerciseName: string }) => l.exerciseName)).toEqual([
      'Bench Press',
    ])
  })

  it('is limited per viewer, before any lookup', async () => {
    rateAllowed = false
    const res = await get(FRIEND)
    expect(res.status).toBe(429)
    expect(rateKeys).toEqual([`friend-lifts:${ME}`])
    expect(getFriendIds).not.toHaveBeenCalled()
    expect(listPersonalRecordsDated).not.toHaveBeenCalled()
  })

  it('reports a fault and answers a plain 500', async () => {
    listPersonalRecordsDated.mockRejectedValue(new Error('db down'))
    const res = await get(FRIEND)
    expect(res.status).toBe(500)
    expect(reportServerError).toHaveBeenCalledTimes(1)
    expect(await res.json()).toEqual({ error: 'Could not load those lifts' })
  })
})
