// #4500 — a bad reply from Google itself, through the real SDK, retry and instrument wrapper, for each
// of the scan's three modes. Only the HTTP `fetch` is fake (lib/ai/__tests__/helpers/fake-gemini.ts).
import { expect, vi, beforeEach } from 'vitest'
import { gemini, text } from '@/lib/ai/__tests__/helpers/fake-gemini'
import { runHostileTable, type HostileRoute } from '@/lib/ai/__tests__/helpers/hostile-table'
import { recordingRepository } from '@/lib/ai/__tests__/helpers/recording-repository'

vi.mock('@ai-sdk/google', async () => (await import('@/lib/ai/__tests__/helpers/fake-gemini')).fakeGoogleModule())
vi.mock('@/lib/ai/retry', async importOriginal => (await import('@/lib/ai/__tests__/helpers/instant-backoff')).withInstantBackoff(await importOriginal()))
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-4500', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
const reportServerError = vi.fn()
vi.mock('@/lib/observability', () => ({ reportServerError: (...a: unknown[]) => reportServerError(...a) }))
// The URL mode: the page text never reaches a network.
vi.mock('@/lib/net/safe-fetch', () => ({
  fetchPublicUrl: async () => ({ ok: true, text: '<html><body><h2>Ingredients</h2><ul><li>200g rice</li><li>100g chicken</li></ul></body></html>', finalUrl: 'https://example.test/r' }),
}))

const insertAiCallLog = vi.fn(async (_row: unknown) => {})
const recorded = recordingRepository(() => ({ listFoodItemsByNames: async () => [], insertAiCallLog: (row: unknown) => insertAiCallLog(row) }), ['listFoodItemsByNames'])
vi.mock('@/lib/data', () => ({ getRepository: async () => recorded.repo }))

import { POST } from '@/app/api/nutrition/scan/route'

beforeEach(() => { reportServerError.mockClear(); gemini.reset(); insertAiCallLog.mockClear(); recorded.reset() })

const goodScan = text({
  identified: true,
  candidates: [{
    name: 'Rice and chicken', brand: null, confidence: 'high', notes: null, fiberG: 2, sugarG: 1, sodiumMg: 300, satFatG: 1,
    ingredients: [{ name: 'Rice', weightG: 200, caloriesPer100g: 130, proteinPer100g: 3, carbsPer100g: 28, fatPer100g: 0.3 }],
  }],
})

const scanRoute = (label: string, body: Record<string, unknown>): HostileRoute => ({
  section: 'nutrition-scan',
  label,
  kind: 'object',
  call: () => POST(new Request('http://localhost/api/nutrition/scan', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })) as Promise<Response>,
  // The scan only answers with an estimate; the client logs the meal.
  saved: () => recorded.writes(),
  savesOnSuccess: false,
  reports: () => reportServerError.mock.calls,
  logged: () => insertAiCallLog.mock.calls.map(([r]) => r as { section: string; ok: boolean }),
  good: { script: [goodScan], check: (_res, b) => expect(b).toMatchObject({ name: 'Rice and chicken', candidates: [{ name: 'Rice and chicken' }] }) },
})

runHostileTable(scanRoute('text', { text: '200g rice' }))
runHostileTable(scanRoute('image', { image: Buffer.from('not-a-real-photo').toString('base64'), mimeType: 'image/jpeg' }))
runHostileTable(scanRoute('url', { url: 'https://example.test/r' }))
