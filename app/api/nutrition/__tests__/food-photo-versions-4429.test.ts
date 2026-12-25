// #4429 — a read asked with `?photos=versions` sends each food's picture as its version; without the
// option the answer is exactly what it was. The pictures are then read by id, in one request.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const PICTURE = `data:image/jpeg;base64,${'QUJD'.repeat(40)}`
const withPicture = { id: 'f1', name: 'Made-up toast', imageDataUri: PICTURE }
const without = { id: 'f2', name: 'Made-up water', imageDataUri: null }
const logs = [
  { id: 'l1', foodItem: withPicture },
  { id: 'l2', foodItem: without },
]
const meals = [
  { id: 'm1', imageDataUri: PICTURE, items: [{ foodItemId: 'f1', foodItem: withPicture }] },
]
const listFoodItemPhotos = vi.fn(async (..._a: unknown[]) => [{ id: 'f1', imageDataUri: PICTURE }])
const auth = vi.fn(async () => ({ user: { id: 'u1' } }) as { user: { id: string } } | null)

vi.mock('@/auth', () => ({ auth: () => auth() }))
vi.mock('@/lib/data', () => ({
  getRepository: vi.fn(async () => ({
    listFoodLogs: async () => logs,
    searchFoodItems: async () => [withPicture, without],
    listSavedMeals: async () => meals,
    listFoodItemPhotos,
  })),
}))

import { GET as getLogs } from '@/app/api/nutrition/food-logs/route'
import { GET as getFoods } from '@/app/api/nutrition/food-items/route'
import { GET as getMeals } from '@/app/api/nutrition/saved-meals/route'
import { POST as postPhotos } from '@/app/api/nutrition/food-items/photos/route'
import { foodPhotoVersion } from '@trainingai/shared/nutrition/food-photo'

const at = (path: string) => new Request(`http://x/api/nutrition/${path}`)
const version = foodPhotoVersion(PICTURE)
const short = { id: 'f1', name: 'Made-up toast', photoVersion: version }
const post = (body: unknown) =>
  postPhotos(new Request('http://x/api/nutrition/food-items/photos', { method: 'POST', body: JSON.stringify(body) }))

beforeEach(() => {
  vi.clearAllMocks()
  auth.mockResolvedValue({ user: { id: 'u1' } })
})

describe('food reads with ?photos=versions', () => {
  it('leaves every answer byte for byte as it was without the option', async () => {
    expect(await (await getLogs(at('food-logs?date=2026-11-08'))).text()).toBe(JSON.stringify(logs))
    expect(await (await getFoods(at('food-items'))).text()).toBe(JSON.stringify([withPicture, without]))
    expect(await (await getMeals(at('saved-meals'))).text()).toBe(JSON.stringify(meals))
  })

  it('sends a version in place of each picture, and null still for a food with none', async () => {
    const day = await (await getLogs(at('food-logs?date=2026-11-08&photos=versions'))).json()
    expect(day.map((log: { foodItem: unknown }) => log.foodItem)).toEqual([short, without])
    expect(await (await getFoods(at('food-items?photos=versions'))).json()).toEqual([short, without])
    const [meal] = await (await getMeals(at('saved-meals?photos=versions'))).json()
    expect(meal.items[0].foodItem).toEqual(short)
    expect(meal.imageDataUri).toBe(PICTURE) // the meal's own picture is not a food row
  })

  it('tells two pictures of the same length apart', () => {
    expect(foodPhotoVersion(PICTURE)).not.toBe(foodPhotoVersion(`${PICTURE.slice(0, -1)}E`))
  })
})

describe('POST /api/nutrition/food-items/photos', () => {
  const id = '11111111-1111-4111-8111-111111111111'

  it('reads the named foods for the session user, private and uncached', async () => {
    const res = await post({ ids: [id] })
    expect(await res.json()).toEqual({ photos: [{ id: 'f1', imageDataUri: PICTURE }] })
    expect(listFoodItemPhotos).toHaveBeenCalledWith('u1', [id])
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })

  it('refuses no session, no ids and anything but uuids, without reading', async () => {
    for (const bad of [{ ids: [] }, { ids: ['f1'] }, { ids: [id], userId: 'u2' }, {}]) {
      expect((await post(bad)).status).toBe(400)
    }
    auth.mockResolvedValue(null)
    expect((await post({ ids: [id] })).status).toBe(401)
    expect(listFoodItemPhotos).not.toHaveBeenCalled()
  })
})
