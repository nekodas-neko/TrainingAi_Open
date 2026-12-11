// #4250. A photo scan whose `image` is not a string used to reach `Buffer.from` and come back as a
// 502; it is a bad request.
import { describe, it, expect, vi, beforeAll } from 'vitest'

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: '00000000-0000-4000-8000-000000425000', timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/data', () => ({ getRepository: async () => ({ listFoodItemsByNames: async () => [] }) }))
const generate = vi.fn(async () => ({ object: { identified: false, candidates: [] } }))
vi.mock('ai', () => ({ generateObject: generate }))

let POST: (req: Request) => Promise<Response>
beforeAll(async () => { ({ POST } = await import('@/app/api/nutrition/scan/route')) }, 30_000)

const scan = (body: Record<string, unknown>) => POST(new Request('http://test/api/nutrition/scan', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
}))

describe('scan photo mode checks the image type first (#4250)', () => {
  it.each([[12345], [{ a: 1 }], [['x']], [true]])('answers 400 for image %j, with no model call', async image => {
    const res = await scan({ image, mimeType: 'image/jpeg' })
    expect(res.status).toBe(400)
    expect(generate).not.toHaveBeenCalled()
  })
})
