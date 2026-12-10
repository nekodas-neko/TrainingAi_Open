// #4504 — cases 7 to 12 of the measurement in #4505: the food photo, the meal plan and one re-rolled
// meal, the program builder, the builder chat and a new exercise.
//
// ⚠️ THIS SPENDS THE OWNER'S PREPAID MODEL BALANCE, AND DOES NOT RUN IN CI. See `coach-turns.live.test.ts`
// for the command and the conditions; this file runs after it (`--no-file-parallelism`, in that order),
// reads the request total from the cap's store, and so does not need the store empty.
import { describe, it, vi } from 'vitest'
import { liveGate } from './live-harness'
import { ROUTES_FILE_CASES } from './live-cases'
import { runLiveSuite } from './live-suite'

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: '00000000-0000-4000-8000-00000000a501', timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

const gate = liveGate(process.env, { first: false })
if (!gate.open) console.info(`[live] routes skipped: ${gate.reason}`)

describe.skipIf(!gate.open)('live measurement, cases 7 to 12 (#4505)', () => {
  it('runs the photo scan, meal plan, reroll, program builder, builder chat and new exercise, in order', async () => {
    await runLiveSuite(ROUTES_FILE_CASES(), { first: false })
  }, 20 * 60_000)
})
