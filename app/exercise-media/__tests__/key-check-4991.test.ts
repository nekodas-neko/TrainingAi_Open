// #4991: both media routes apply the one key check, and every key the app writes still loads.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mediaKey, REFERENCE_FIGURE_KEY } from '@/lib/exercise-storage'

const download = vi.fn()
vi.mock('@/lib/exercise-storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/exercise-storage')>()),
  downloadMediaWithType: (key: string) => download(key),
}))
vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: 'made-up-user' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

type Route = typeof import('@/app/exercise-media/[...key]/route')
const routes: [string, () => Promise<Pick<Route, 'GET'>>][] = [
  ['/exercise-media', () => import('@/app/exercise-media/[...key]/route')],
  ['/api/exercise-media', () => import('@/app/api/exercise-media/[...key]/route')],
]

/** Every shape of key the app writes, as the segments a route receives. */
const REAL = [
  mediaKey('Made Up Press', 'male', 'gif'),
  mediaKey('Made Up Press', 'female', 'start'),
  mediaKey('Made Up Press (Cable)', 'male', 'end'),
  mediaKey('(Smith) Made Up Squat', 'male', 'gif'),
  mediaKey(`Made Up ${'Long '.repeat(40)}Row`, 'male', 'start'),
  REFERENCE_FIGURE_KEY,
].map(k => k.replace(/^exercise-media\//, '').split('/'))

const BAD = [['..', 'oura-model', 'made-up.bin'], ['gifs', '..', 'x.gif'], ['.'], ['gifs', 'a/b.gif'], ['gifs', ''], Array(9).fill('a')]

describe.each(routes)('%s key check', (path, load) => {
  beforeEach(() => {
    download.mockReset()
    download.mockResolvedValue({ buffer: Buffer.from('GIF'), contentType: 'image/gif' })
  })
  const get = async (key: string[]) =>
    (await load()).GET(new Request(`https://example.com${path}/x`), { params: Promise.resolve({ key }) })

  it('refuses a key that is not a plain media path, before storage', async () => {
    for (const key of BAD) expect((await get(key)).status, key.join('|')).toBe(400)
    expect(download).not.toHaveBeenCalled()
  })

  it('serves every key the app writes', async () => {
    for (const key of REAL) {
      expect((await get(key)).status, key.join('/')).toBe(200)
      expect(download).toHaveBeenLastCalledWith(`exercise-media/${key.join('/')}`)
    }
  })
})
