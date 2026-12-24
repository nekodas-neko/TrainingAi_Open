// #4504 — the one-off measurement of the AI features against the real model (#4505): all twelve cases,
// in one file and one fixed order (one case of every feature first, then second cases), so neither half
// can run alone or be reordered by vitest.
//
// ⚠️ THIS SPENDS THE OWNER'S PREPAID MODEL BALANCE, AND DOES NOT RUN IN CI. It runs only when every
// condition in `liveGate` (live-harness.ts) holds, which needs the owner's yes on #4505 and a person
// who sets all of these on purpose, against a LOCAL SCRATCH database and nothing else:
//
//   DATABASE_URL=<local scratch db> RUN_LIVE_AI_TESTS=1 LIVE_AI_APPROVED_BY_ISSUE=4505 \
//   AI_DEV_DAILY_CALL_LIMIT=50 GOOGLE_GENERATIVE_AI_API_KEY=… \
//   npx vitest run lib/ai/__tests__/live-measurement.live.test.ts
//
// At most 49 requests leave: the wire guard (live-wire.ts) stops the 50th before it is sent. Counts only
// are printed. `docs/rules/ai-security-and-integrations.md` has the rest.
import { describe, it, vi } from 'vitest'
import { liveGate } from './live-harness'
import { liveCases } from './live-cases'
import { mealDayGate, runMealDays } from './meal-day-measure'
import { runLiveSuite, printReport } from './live-suite'

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: '00000000-0000-4000-8000-00000000a501', timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

const gate = liveGate(process.env)
if (!gate.open) printReport(`[live] measurement skipped: ${gate.reason}`)

describe.skipIf(!gate.open)('live measurement, twelve cases (#4505)', () => {
  it('runs the twelve cases in their fixed order', async () => {
    await runLiveSuite(liveCases())
  }, 30 * 60_000)
})

// #5065 — the whole-day meal plan only, several times, under a ceiling of at most 6 (`meal-day-measure.ts`).
// Its own approval (`LIVE_AI_APPROVED_BY_ISSUE=5081`), so it and the twelve cases never open together.
const meals = mealDayGate(process.env)
if (!meals.open) printReport(`[live] meal-day measurement skipped: ${meals.reason}`)

describe.skipIf(!meals.open)('live measurement, the whole-day meal plan (#5065)', () => {
  it('runs the plan the set number of times and writes the report', async () => {
    await runMealDays()
  }, 15 * 60_000)
})
