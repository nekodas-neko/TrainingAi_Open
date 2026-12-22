// #4631 — a picture request the provider refused, or that never connected, costs nothing, so it does
// not stay in the account's daily count. Mocks only: no Gemini call is made. The database is off, so
// the count is this process's own.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/data', () => ({ getRepository: async () => ({ insertAiCallLog: async () => {} }) }))
const generateContent = vi.fn()
const generateImages = vi.fn()
vi.mock('@google/genai', () => ({
  Modality: { IMAGE: 'IMAGE' },
  GoogleGenAI: class { models = { generateContent, generateImages } },
}))
vi.mock('@/lib/ai/dev-call-budget', () => ({ takeDevAiCall: () => {}, recordDevAiCall: () => {}, assertDevAiBudget: () => {} }))

import { generateExerciseImage } from '@/lib/exercise-image-gen'
import { AI_DAILY_CALL_LIMIT, reserveAiCall, resetAiDailyLimitForTests } from '@/lib/ai/daily-limit'

const USER = '46310000-0000-4000-8000-000000000002'
/** How many requests the account can still make: what is left of the limit. */
async function left(): Promise<number> {
  let n = 0
  while (await reserveAiCall(USER).then(() => true, () => false)) n++
  return n
}

const httpError = Object.assign(new Error('{"error":{"code":503}}'), { name: 'ApiError', status: 503 })
const noConnection = new TypeError('fetch failed', { cause: new Error('ECONNREFUSED') })

beforeEach(() => {
  vi.stubEnv('DATABASE_URL', '')
  resetAiDailyLimitForTests()
  generateContent.mockReset()
  generateImages.mockReset()
})
afterEach(() => { vi.unstubAllEnvs() })

describe('the picture tool and the daily limit (#4631)', () => {
  for (const [label, model, mock] of [
    ['Gemini', 'gemini-3.1-flash-image-preview', generateContent],
    ['Imagen', 'imagen-4.0-generate-001', generateImages],
  ] as const) {
    it(`gives back a ${label} request the provider refused, or that never connected`, async () => {
      for (const err of [httpError, noConnection]) {
        mock.mockRejectedValueOnce(err)
        await expect(generateExerciseImage(USER, 'a squat', model)).rejects.toBe(err)
      }
      expect(await left()).toBe(AI_DAILY_CALL_LIMIT)
    })

    it(`keeps a ${label} request that failed some other way in the count`, async () => {
      mock.mockRejectedValueOnce(new Error('the reply could not be read'))
      await expect(generateExerciseImage(USER, 'a squat', model)).rejects.toThrow()
      expect(await left()).toBe(AI_DAILY_CALL_LIMIT - 1)
    })
  }
})
