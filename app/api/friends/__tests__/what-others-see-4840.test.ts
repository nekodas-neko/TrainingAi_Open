// #4840: "Who sees what" reads what each friend read and trainer read returns from ONE shared description
// (`packages/shared/src/sharing/what-others-see.ts`). This test calls the real routes with extra, private fields in
// what the repository returns, and fails if an answer carries a field the description does not list (a new field a
// friend could see that the page would not mention), or if the description lists one the route no longer sends.
// The reads typed in TypeScript (leaderboard, feed, profile, trainer lists) are held by `Fields<Type>` in the
// description itself: a field added to their type does not compile until it is listed.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import {
  ACHIEVEMENT_PROGRESS_FIGURES,
  FEED_EVENT_FIELDS,
  FEED_PAYLOAD_FIELDS,
  FRIEND_FIGURES,
  FRIEND_LIFT_FIELDS,
  LEADERBOARD_FIELDS,
  PROFILE_FIELDS,
  SAVED_MEAL_ENTRY_FIELDS,
  SAVED_MEAL_FIELDS,
  SAVED_MEAL_FIGURES,
  SAVED_MEAL_INGREDIENT_FIELDS,
  TRAINEE_SEES_FIELDS,
  TRAINER_SEES,
  TRAINER_SEES_FIELDS,
  labelsOf,
} from '@trainingai/shared/sharing/what-others-see'

const ME = '00000000-0000-4000-8000-0000000000a1'
const FRIEND = '00000000-0000-4000-8000-0000000000b2'
const FRIENDSHIP = '00000000-0000-4000-8000-0000000000c3'

const repo = {
  getFriendIds: async () => [FRIEND],
  // Private fields a record carries but a friend must never be sent: the route may not pass them through.
  listPersonalRecordsDated: async () => [
    { exerciseName: 'Squat', estimated1rm: 140, achievedAt: new Date('2026-12-01T02:00:00Z'), weightKg: 120, reps: 5, notes: 'private note', userId: FRIEND },
  ],
  listFriendSavedMeals: async () => [
    {
      id: 'meal-1',
      userId: FRIEND,
      name: 'Oats and milk',
      servings: 2,
      imageDataUri: 'data:image/webp;base64,AAAA',
      createdAt: new Date('2026-11-01T02:00:00Z'),
      lastUsedAt: new Date('2026-12-02T02:00:00Z'),
      mealTypeIds: ['t1'],
      totals: { calories: 400, proteinG: 20, carbsG: 60, fatG: 8 },
      items: [
        { id: 'i1', savedMealId: 'meal-1', foodItemId: 'f1', quantityMultiplier: 2, foodItem: { id: 'f1', name: 'Oats', brand: null, servingSizeG: 40, calories: 150, proteinG: 5, carbsG: 27, fatG: 3 } },
      ],
    },
  ],
}

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: ME } }) }))
vi.mock('@/lib/data', () => ({ getRepositoryAsync: async () => repo, getRepository: async () => repo }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/observability', () => ({ reportServerError: () => undefined }))

const req = () => new Request('http://localhost/api/x')
const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
const sorted = (keys: Iterable<string>) => [...keys].sort()

beforeEach(() => vi.clearAllMocks())

describe('what a friend can read of you, against the shared description (#4840)', () => {
  it('a friend’s lifts answer carries exactly the fields the description lists, and none of the private ones', async () => {
    const { GET } = await import('../[id]/lifts/route')
    const res = await GET(req(), ctx(FRIEND))
    expect(res.status).toBe(200)
    const body = (await res.json()) as { lifts: Record<string, unknown>[] }
    expect(body.lifts).toHaveLength(1)
    expect(sorted(Object.keys(body.lifts[0]))).toEqual(sorted(Object.keys(FRIEND_LIFT_FIELDS)))
    expect(Object.keys(body)).toEqual(['lifts'])
  })

  it('a friend’s saved-meals answer carries exactly the fields the description lists, at each level', async () => {
    const { GET } = await import('../[id]/saved-meals/route')
    const res = await GET(req(), ctx(FRIENDSHIP))
    expect(res.status).toBe(200)
    const body = (await res.json()) as { meals: { mealId: string; savedAt: string; meal: { ingredients: Record<string, unknown>[] } & Record<string, unknown> }[] }
    expect(Object.keys(body)).toEqual(['meals'])
    const entry = body.meals[0]
    expect(sorted(Object.keys(entry))).toEqual(sorted(Object.keys(SAVED_MEAL_ENTRY_FIELDS)))
    expect(sorted(Object.keys(entry.meal))).toEqual(sorted(Object.keys(SAVED_MEAL_FIELDS)))
    expect(sorted(Object.keys(entry.meal.ingredients[0]))).toEqual(sorted(Object.keys(SAVED_MEAL_INGREDIENT_FIELDS)))
    // The picture, the times it was eaten and its tags are on the saved meal and never leave.
    expect(JSON.stringify(body)).not.toMatch(/imageDataUri|lastUsedAt|mealTypeIds|data:image/)
  })

  it('every route the description names exists, so it cannot describe a read that is gone', () => {
    const routes = [
      'friends/leaderboard',
      'friends/feed',
      'profile/[userId]',
      'friends/[id]/lifts',
      'friends/[id]/saved-meals',
      'trainer/trainees/[traineeId]/programs',
      'trainer/assigned-to-me',
    ]
    for (const route of routes) expect(existsSync(join(__dirname, '../../..', 'api', route, 'route.ts')), route).toBe(true)
  })

  it('the figures a friend sees are the ones the page says, in the order it says them', () => {
    expect(FRIEND_FIGURES).toEqual([
      'records',
      'sessions',
      'volume',
      'streak',
      'level',
      'achievements',
      ...ACHIEVEMENT_PROGRESS_FIGURES,
      'the title you chose to show',
      'trophies',
      'distance',
      'best lifts',
      'the day you last trained',
      'the time of each finished workout',
      'your friend code',
    ])
    // The profile’s achievement list carries these figures; the page must name each, not just "achievements".
    expect(FRIEND_FIGURES).toEqual(expect.arrayContaining(['sleep-tracking streaks and days logged', 'your best daily steps']))
    // No route sends level-up or season-badge events, so the page does not claim them.
    expect(FRIEND_FIGURES).not.toContain('season badges')
    expect(FEED_PAYLOAD_FIELDS.level).toBeNull()
    expect(PROFILE_FIELDS.degraded).toBeNull()
    expect(SAVED_MEAL_FIGURES).toEqual(['saved meals'])
  })

  it('every field is either given a plain label or marked as only saying who someone is', () => {
    for (const map of [LEADERBOARD_FIELDS, FEED_EVENT_FIELDS, FEED_PAYLOAD_FIELDS, PROFILE_FIELDS, FRIEND_LIFT_FIELDS, TRAINER_SEES_FIELDS, TRAINEE_SEES_FIELDS]) {
      for (const [field, label] of Object.entries(map)) expect(label === null || (typeof label === 'string' ? label.length > 0 : label.length > 0 && label.every((l: string) => l.length > 0)), field).toBe(true)
    }
    expect(labelsOf({ a: null, b: 'x', c: 'x', d: 'y' })).toEqual(['x', 'y'])
  })

  it('a trainer sees only the program summary fields, and no training data', () => {
    expect(TRAINER_SEES).toEqual(['the program’s name', 'whether it is switched on', 'how many sessions it has', 'when it was sent'])
    expect(Object.keys(TRAINER_SEES_FIELDS).sort()).toEqual(['assignedAt', 'assignmentId', 'isActive', 'name', 'programId', 'sessionCount'])
  })
})
