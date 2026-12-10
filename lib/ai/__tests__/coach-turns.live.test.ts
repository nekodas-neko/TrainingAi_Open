// #4504 — cases 1 to 6 of the measurement in #4505: the typed food scan, then the five Coach turns.
//
// ⚠️ THIS SPENDS THE OWNER'S PREPAID MODEL BALANCE, AND DOES NOT RUN IN CI. It runs only when every
// condition in `liveGate` (live-harness.ts) holds, which needs the owner's yes on #4505 and a person
// who sets all of these on purpose, against a SCRATCH database and nothing else:
//
//   DATABASE_URL=<scratch db> RUN_LIVE_AI_TESTS=1 LIVE_AI_APPROVED_BY_ISSUE=4505 AI_DEV_DAILY_CALL_LIMIT=50 \
//   GOOGLE_GENERATIVE_AI_API_KEY=… npx vitest run --no-file-parallelism \
//   lib/ai/__tests__/coach-turns.live.test.ts lib/ai/__tests__/routes.live.test.ts
//
// This file goes first and needs the cap's store empty; `routes.live.test.ts` is cases 7 to 12 and
// shares the request total through that store. It prints counts only. `docs/rules/ai-security-and-integrations.md`.
import { describe, it, vi } from 'vitest'
import { liveGate } from './live-harness'
import { COACH_FILE_CASES } from './live-cases'
import { runLiveSuite } from './live-suite'

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: '00000000-0000-4000-8000-00000000a501', timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

const gate = liveGate(process.env, { first: true })
if (!gate.open) console.info(`[live] coach-turns skipped: ${gate.reason}`)

describe.skipIf(!gate.open)('live measurement, cases 1 to 6 (#4505)', () => {
  it('runs the food scan and the five Coach turns, in order', async () => {
    await runLiveSuite(COACH_FILE_CASES(), { first: true })
  }, 20 * 60_000)
})
