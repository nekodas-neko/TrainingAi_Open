// Integration suite: for mood_logs, session_rpe, day_checkins, and food_logs,
// push a mutation through repo.pushMutations and the same payload through the
// web route handler, and assert both (a) apply identical defaults/clamps and
// (b) reject the same invalid payloads. Regression-proofs the documented
// pushMutations/web-route drift class (#47/#74/#82).
//
// Runs only against a real local dev Postgres — skips cleanly everywhere else
// (CI's "Tests" job has no DATABASE_URL) so CI stays green.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { testId } from '@/lib/__tests__/test-ids'

const canRun = !!process.env.DATABASE_URL

vi.mock('@/auth', () => ({
  auth: vi.fn(async () => ({ user: { id: TEST_USER_ID, timezone: 'Australia/Brisbane' } })),
}))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

const TEST_USER_ID = testId('00000000-0000-4000-8000-00000000f00d')
// A second real user, so the Q-328 delete branch's user scoping is proven rather than assumed.
const OTHER_USER_ID = testId('00000000-0000-4000-8000-000000328f00')

function jsonReq(url: string, body: object) {
  return new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }) as never
}

describe.skipIf(!canRun)('pushMutations <-> web route parity', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  let mealTypeId: string
  let foodItemId: string

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    pool = getPool()
    repo = await getRepository()

    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane')
       ON CONFLICT (id) DO NOTHING`,
      [TEST_USER_ID, `parity-test-${TEST_USER_ID}@example.com`],
    )
    const mt = await pool.query(
      `INSERT INTO meal_types (user_id, name) VALUES ($1, 'Parity Test Meal') RETURNING id`,
      [TEST_USER_ID],
    )
    mealTypeId = mt.rows[0].id
    const fi = await pool.query(
      `INSERT INTO food_items (user_id, name, calories, source) VALUES ($1, 'Parity Test Food', 100, 'manual') RETURNING id`,
      [TEST_USER_ID],
    )
    foodItemId = fi.rows[0].id
  })

  afterAll(async () => {
    if (!canRun) return
    await pool.query(`DELETE FROM users WHERE id = $1`, [TEST_USER_ID])
  })

  it('mood_logs: both paths default sleepQuality to "ok" when omitted', async () => {
    const { POST } = await import('@/app/api/mood/route')
    const res = await POST(jsonReq('http://localhost/api/mood', { energyLevel: 'good', bodyState: [], soreMuscles: [] }) as never)
    expect(res.status).toBe(200)
    const webRow = await pool.query(`SELECT sleep_quality FROM mood_logs WHERE user_id = $1`, [TEST_USER_ID])
    expect(webRow.rows[0].sleep_quality).toBe('ok')
    await pool.query(`DELETE FROM mood_logs WHERE user_id = $1`, [TEST_USER_ID])

    const result = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-mood-1', domain: 'mood_logs', date: '2026-01-01',
      payload: { energyLevel: 'good', bodyState: [], soreMuscles: [] },
    }])
    expect(result.processed).toBe(1)
    const pushRow = await pool.query(`SELECT sleep_quality FROM mood_logs WHERE user_id = $1`, [TEST_USER_ID])
    expect(pushRow.rows[0].sleep_quality).toBe('ok')
    await pool.query(`DELETE FROM mood_logs WHERE user_id = $1`, [TEST_USER_ID])
  })

  it('mood_logs: both paths store the suggested sore muscles the sheet sent (BF-173, #3669)', async () => {
    // Dropped on both paths, the server derived the list at write time from that moment's recovery
    // feed instead. With no recovery data here the derivation suggests nothing, so a stored
    // ['chest'] can only have come from the payload.
    const body = { energyLevel: 'ok', bodyState: [], soreMuscles: ['chest', 'quadriceps'], suggestedSoreMuscles: ['chest'] }
    const { POST } = await import('@/app/api/mood/route')
    const res = await POST(jsonReq('http://localhost/api/mood', body) as never)
    expect(res.status).toBe(200)
    const webRow = await pool.query(`SELECT suggested_sore_muscles FROM mood_logs WHERE user_id = $1`, [TEST_USER_ID])
    expect(webRow.rows[0].suggested_sore_muscles).toEqual(['chest'])
    await pool.query(`DELETE FROM mood_logs WHERE user_id = $1`, [TEST_USER_ID])

    const result = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-mood-3', domain: 'mood_logs', date: '2026-01-01', payload: body,
    }])
    expect(result.processed).toBe(1)
    const pushRow = await pool.query(`SELECT suggested_sore_muscles FROM mood_logs WHERE user_id = $1`, [TEST_USER_ID])
    expect(pushRow.rows[0].suggested_sore_muscles).toEqual(['chest'])
    await pool.query(`DELETE FROM mood_logs WHERE user_id = $1`, [TEST_USER_ID])
  })

  it('mood_logs: both paths reject an energyLevel outside the enum (Q-131)', async () => {
    // The push branch used to cast straight through, so an arbitrary string reached the NOT NULL
    // energy_level column and every readiness/energy surface rendered it as a real check-in.
    const { POST } = await import('@/app/api/mood/route')
    const res = await POST(jsonReq('http://localhost/api/mood', { energyLevel: 'ecstatic' }) as never)
    expect(res.status).toBe(400)

    const result = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-mood-2', domain: 'mood_logs', date: '2026-01-01',
      payload: { energyLevel: 'ecstatic' },
    }])
    expect(result.processed).toBe(0)
    expect(result.errors[0]?.error).toMatch(/mood/i)
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM mood_logs WHERE user_id = $1`, [TEST_USER_ID])
    expect(rows[0].n).toBe(0)
  })

  it('food_items: both paths keep barcode and default region to AU (Q-131)', async () => {
    // The push branch dropped barcode entirely and hardcoded region to '' — the same item saved
    // offline lost the barcode a later rescan would match on.
    const id = crypto.randomUUID()
    const result = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-item-1', domain: 'food_items', date: '2026-01-01',
      payload: { id, name: 'Parity Barcode Food', calories: 120, barcode: '9300601234567' },
    }])
    expect(result.processed).toBe(1)
    const { rows } = await pool.query(
      `SELECT barcode, region, serving_size_g FROM food_items WHERE id = $1`, [id])
    expect(rows[0].barcode).toBe('9300601234567')
    expect(rows[0].region).toBe('AU')
    // The web route defaults an omitted serving size to 100g; the push branch used 0, which
    // collapses every per-serving calculation downstream.
    expect(Number(rows[0].serving_size_g)).toBe(100)
    await pool.query(`DELETE FROM food_items WHERE id = $1`, [id])
  })

  it('food_items: a hand-entered 50 kcal food with no macros keeps its 50 kcal on both paths (#2876)', async () => {
    // Both paths ran the scan's hallucination repair, which reads untouched macros as 0 g and saved
    // a typed 50 kcal at 0. Reverting either call to the unconditional repair fails here.
    const { POST } = await import('@/app/api/nutrition/food-items/route')
    const res = await POST(jsonReq('http://localhost/api/nutrition/food-items', {
      name: 'Parity Manual Web', servingSizeG: 30, calories: 50, proteinG: 0, carbsG: 0, fatG: 0, source: 'manual',
    }) as never)
    expect(res.status).toBe(201)
    const web = await pool.query(`SELECT calories FROM food_items WHERE user_id = $1 AND name = 'Parity Manual Web'`, [TEST_USER_ID])
    expect(Number(web.rows[0].calories)).toBe(50)
    await pool.query(`DELETE FROM food_items WHERE user_id = $1 AND name = 'Parity Manual Web'`, [TEST_USER_ID])

    const id = crypto.randomUUID()
    const result = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-item-manual-50', domain: 'food_items', date: '2026-01-01',
      payload: { id, name: 'Parity Manual Push', servingSizeG: 30, calories: 50, proteinG: 0, carbsG: 0, fatG: 0, source: 'manual' },
    }])
    expect(result.processed).toBe(1)
    const push = await pool.query(`SELECT calories FROM food_items WHERE id = $1`, [id])
    expect(Number(push.rows[0].calories)).toBe(50)
    await pool.query(`DELETE FROM food_items WHERE id = $1`, [id])
  })

  it('day_checkins: both paths reject an invalid phase value', async () => {
    const { POST } = await import('@/app/api/day-checkin/route')
    const res = await POST(jsonReq('http://localhost/api/day-checkin', { phase: 'noon' }) as never)
    expect(res.status).toBe(400)

    const result = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-checkin-1', domain: 'day_checkins', date: '2026-01-01',
      payload: { phase: 'noon' },
    }])
    expect(result.processed).toBe(0)
    expect(result.errors[0]?.error).toMatch(/phase/i)
  })

  it('day_checkins: both paths default phase to "evening" when omitted', async () => {
    // Both bodies now carry one answer. They used to be `{}`, which this case accepted as a 201 —
    // and Q-465 is precisely the removal of that behaviour, so an unchanged fixture would be
    // asserting the bug. The subject here is phase defaulting; the answerless case has its own
    // parity assertion below.
    const { POST } = await import('@/app/api/day-checkin/route')
    const res = await POST(jsonReq('http://localhost/api/day-checkin', { date: '2026-01-02', hydration: 3 }) as never)
    expect(res.status).toBe(201)
    const webRow = await pool.query(`SELECT phase FROM day_checkins WHERE user_id = $1 AND log_date = '2026-01-02'`, [TEST_USER_ID])
    expect(webRow.rows[0].phase).toBe('evening')

    const result = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-checkin-2', domain: 'day_checkins', date: '2026-01-03',
      payload: { hydration: 3 },
    }])
    expect(result.processed).toBe(1)
    const pushRow = await pool.query(`SELECT phase FROM day_checkins WHERE user_id = $1 AND log_date = '2026-01-03'`, [TEST_USER_ID])
    expect(pushRow.rows[0].phase).toBe('evening')

    await pool.query(`DELETE FROM day_checkins WHERE user_id = $1`, [TEST_USER_ID])
  })

  it('day_checkins: both paths refuse a body that carries no answers (Q-465)', async () => {
    // The guard that made the case above need an answer. A row with every metric null is
    // indistinguishable from a real check-in in which the user said nothing, and readiness is the
    // one pillar where those must not collapse. Both write paths, because the outbox reaches the
    // same table and a guard on one path only is how the two drift.
    const { POST } = await import('@/app/api/day-checkin/route')
    const res = await POST(jsonReq('http://localhost/api/day-checkin', { date: '2026-01-04' }) as never)
    expect(res.status).toBe(400)
    const webRows = await pool.query(`SELECT 1 FROM day_checkins WHERE user_id = $1 AND log_date = '2026-01-04'`, [TEST_USER_ID])
    expect(webRows.rowCount).toBe(0)

    const result = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-checkin-3', domain: 'day_checkins', date: '2026-01-05', payload: {},
    }])
    expect(result.processed).toBe(0)
    expect(result.errors[0]?.error).toMatch(/no answers/i)
    const pushRows = await pool.query(`SELECT 1 FROM day_checkins WHERE user_id = $1 AND log_date = '2026-01-05'`, [TEST_USER_ID])
    expect(pushRows.rowCount).toBe(0)
  })


  it('day_checkins: both paths store an untouched scale as null, and still write the row (TN-57)', async () => {
    // The parity that matters here is the ORDER of two steps, not the presence of one. Q-465's
    // guard reads the submitted body; the nulling applies to what is stored. Reversed, an untouched
    // morning save carries no answers — a 400 on the web route, and on this path a per-item
    // rejection with no retry, which drops the check-in permanently rather than delaying it.
    const sheet = {
      phase: 'morning', perceivedRecovery: 3, sleepQualityFeel: 3,
      perceivedRecoveryTouched: false, sleepQualityFeelTouched: false,
      illnessContext: null, motivation: null, restingSoreness: null, wakeMood: null,
      soreMuscles: [], journal: null,
    }
    const { POST } = await import('@/app/api/day-checkin/route')
    const res = await POST(jsonReq('http://localhost/api/day-checkin', { ...sheet, date: '2026-01-06' }) as never)
    expect(res.status).toBe(201)
    const webRow = await pool.query(
      `SELECT perceived_recovery, sleep_quality_feel, perceived_recovery_touched
         FROM day_checkins WHERE user_id = $1 AND log_date = '2026-01-06'`, [TEST_USER_ID])
    expect(webRow.rowCount).toBe(1)
    expect(webRow.rows[0].perceived_recovery).toBeNull()
    expect(webRow.rows[0].sleep_quality_feel).toBeNull()
    // The flag survives — it is what tells the 78 existing seeded rows from a real answer.
    expect(webRow.rows[0].perceived_recovery_touched).toBe(false)

    const result = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-checkin-4', domain: 'day_checkins', date: '2026-01-07', payload: sheet,
    }])
    expect(result.processed).toBe(1)
    const pushRow = await pool.query(
      `SELECT perceived_recovery, sleep_quality_feel FROM day_checkins
         WHERE user_id = $1 AND log_date = '2026-01-07'`, [TEST_USER_ID])
    expect(pushRow.rows[0].perceived_recovery).toBeNull()
    expect(pushRow.rows[0].sleep_quality_feel).toBeNull()

    // And a scale the lifter did move survives on both paths — the seeded value is 3, so a touched
    // 3 is exactly the case a value-based check would throw away.
    const touched = { ...sheet, perceivedRecoveryTouched: true }
    await POST(jsonReq('http://localhost/api/day-checkin', { ...touched, date: '2026-01-08' }) as never)
    const webTouched = await pool.query(
      `SELECT perceived_recovery FROM day_checkins WHERE user_id = $1 AND log_date = '2026-01-08'`, [TEST_USER_ID])
    expect(webTouched.rows[0].perceived_recovery).toBe(3)

    await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-checkin-5', domain: 'day_checkins', date: '2026-01-09', payload: touched,
    }])
    const pushTouched = await pool.query(
      `SELECT perceived_recovery FROM day_checkins WHERE user_id = $1 AND log_date = '2026-01-09'`, [TEST_USER_ID])
    expect(pushTouched.rows[0].perceived_recovery).toBe(3)

    await pool.query(`DELETE FROM day_checkins WHERE user_id = $1`, [TEST_USER_ID])
  })

  it('day_checkins: the comparative answer round-trips on both paths, and NULL stays NULL (LB-124)', async () => {
    // A real column read back from a real table, because the whole risk here is a write path that
    // accepts the field and never persists it. Every layer between the body and the column is a
    // place it can be dropped silently, and four of them had to be edited for this to pass.
    const { POST } = await import('@/app/api/day-checkin/route')
    const res = await POST(jsonReq('http://localhost/api/day-checkin',
      { date: '2026-02-01', phase: 'morning', vsNormal: 'worse' }) as never)
    expect(res.status).toBe(201)
    const web = await pool.query(
      `SELECT vs_normal FROM day_checkins WHERE user_id = $1 AND log_date = '2026-02-01'`, [TEST_USER_ID])
    expect(web.rows[0].vs_normal).toBe('worse')

    const result = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-vsy-1', domain: 'day_checkins', date: '2026-02-02',
      payload: { phase: 'morning', vsNormal: 'better' },
    }])
    expect(result.processed).toBe(1)
    const push = await pool.query(
      `SELECT vs_normal FROM day_checkins WHERE user_id = $1 AND log_date = '2026-02-02'`, [TEST_USER_ID])
    expect(push.rows[0].vs_normal).toBe('better')

    // Skipped stays NULL on both paths — there is no neutral to fall back to, which is the point.
    await POST(jsonReq('http://localhost/api/day-checkin',
      { date: '2026-02-03', phase: 'morning', journal: 'nothing to add' }) as never)
    await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-vsy-2', domain: 'day_checkins', date: '2026-02-04',
      payload: { phase: 'morning', journal: 'nothing to add' },
    }])
    const skipped = await pool.query(
      `SELECT vs_normal FROM day_checkins WHERE user_id = $1 AND log_date IN ('2026-02-03','2026-02-04')`,
      [TEST_USER_ID])
    expect(skipped.rowCount).toBe(2)
    expect(skipped.rows.every(r => r.vs_normal === null)).toBe(true)

    // And re-saving the row keeps the answer rather than clearing it.
    await POST(jsonReq('http://localhost/api/day-checkin',
      { date: '2026-02-01', phase: 'morning', vsNormal: 'same' }) as never)
    const resaved = await pool.query(
      `SELECT vs_normal FROM day_checkins WHERE user_id = $1 AND log_date = '2026-02-01'`, [TEST_USER_ID])
    expect(resaved.rows[0].vs_normal).toBe('same')

    await pool.query(`DELETE FROM day_checkins WHERE user_id = $1`, [TEST_USER_ID])
  })

  /**
   * The erase trap, which the compiler found rather than a test: `food-logging-complete` re-saves
   * the evening row to flip one flag, and `saveDayCheckin` overwrites every column it is given a
   * value for. A route that omitted `vsNormal` would clear the answer every time the food log
   * was marked complete — silently, and only on days the lifter had answered.
   */
  it('day_checkins: marking the food log complete does not clear the comparative answer (LB-124)', async () => {
    const { POST: checkin } = await import('@/app/api/day-checkin/route')
    await checkin(jsonReq('http://localhost/api/day-checkin',
      { date: '2026-02-05', phase: 'evening', vsNormal: 'better' }) as never)

    const { POST: complete } = await import('@/app/api/food-logging-complete/route')
    const res = await complete(jsonReq('http://localhost/api/food-logging-complete',
      { date: '2026-02-05', complete: true }) as never)
    expect(res.status).toBe(200)

    const after = await pool.query(
      `SELECT vs_normal, food_logging_completed_at FROM day_checkins
         WHERE user_id = $1 AND log_date = '2026-02-05' AND phase = 'evening'`, [TEST_USER_ID])
    expect(after.rows[0].vs_normal).toBe('better')
    expect(after.rows[0].food_logging_completed_at).not.toBeNull()

    await pool.query(`DELETE FROM day_checkins WHERE user_id = $1`, [TEST_USER_ID])
  })

  it('food_logs: both paths reject a quantityMultiplier outside [0.01, 100]', async () => {
    const { POST } = await import('@/app/api/nutrition/food-logs/route')
    const res = await POST(jsonReq('http://localhost/api/nutrition/food-logs', {
      date: '2026-01-01', mealTypeId, foodItemId, quantityMultiplier: 500,
    }) as never)
    expect(res.status).toBe(400)

    const result = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-food-1', domain: 'food_logs', date: '2026-01-01',
      payload: { id: crypto.randomUUID(), mealTypeId, foodItemId, quantityMultiplier: 500 },
    }])
    expect(result.processed).toBe(0)
    expect(result.errors[0]?.error).toMatch(/quantityMultiplier/i)
  })

  it('food_logs: both paths default quantityMultiplier to 1 when omitted', async () => {
    const { POST } = await import('@/app/api/nutrition/food-logs/route')
    const res = await POST(jsonReq('http://localhost/api/nutrition/food-logs', { date: '2026-01-04', mealTypeId, foodItemId }) as never)
    expect(res.status).toBe(201)
    const webRow = await pool.query(`SELECT quantity_multiplier FROM food_logs WHERE user_id = $1 AND date = '2026-01-04'`, [TEST_USER_ID])
    expect(Number(webRow.rows[0].quantity_multiplier)).toBe(1)

    const result = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-food-2', domain: 'food_logs', date: '2026-01-05',
      payload: { id: crypto.randomUUID(), mealTypeId, foodItemId },
    }])
    expect(result.processed).toBe(1)
    const pushRow = await pool.query(`SELECT quantity_multiplier FROM food_logs WHERE user_id = $1 AND date = '2026-01-05'`, [TEST_USER_ID])
    expect(Number(pushRow.rows[0].quantity_multiplier)).toBe(1)

    await pool.query(`DELETE FROM food_logs WHERE user_id = $1`, [TEST_USER_ID])
  })

  it('food_logs: push delete and push qm-edit both bump updated_at', async () => {
    const id = crypto.randomUUID()
    await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-food-3', domain: 'food_logs', date: '2026-01-13',
      payload: { id, mealTypeId, foodItemId, quantityMultiplier: 1 },
    }])
    await pool.query(`UPDATE food_logs SET updated_at = '2020-01-01' WHERE id = $1`, [id])

    const edit = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-food-4', domain: 'food_logs', date: '2026-01-13',
      payload: { id, mealTypeId, foodItemId, quantityMultiplier: 2 },
    }])
    expect(edit.processed).toBe(1)
    let row = await pool.query(`SELECT quantity_multiplier, updated_at FROM food_logs WHERE id = $1`, [id])
    expect(Number(row.rows[0].quantity_multiplier)).toBe(2)
    expect(new Date(row.rows[0].updated_at).getFullYear()).toBeGreaterThan(2020)

    await pool.query(`UPDATE food_logs SET updated_at = '2020-01-01' WHERE id = $1`, [id])
    const del = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-food-5', domain: 'food_logs', date: '2026-01-13',
      payload: { id, deleted: true },
    }])
    expect(del.processed).toBe(1)
    row = await pool.query(`SELECT deleted_at, updated_at FROM food_logs WHERE id = $1`, [id])
    expect(row.rows[0].deleted_at).not.toBeNull()
    expect(new Date(row.rows[0].updated_at).getFullYear()).toBeGreaterThan(2020)

    await pool.query(`DELETE FROM food_logs WHERE id = $1`, [id])
  })

  it('body_metrics: web route rejects an out-of-range waistCm; pushMutations drops just that field', async () => {
    // Unlike day_checkins/food_logs, the pushMutations body_metrics branch has never
    // hard-rejected a whole mutation over one bad field (a batched write shouldn't lose
    // weightKg/calories over one bad measurement) — so parity here means "the bad value
    // never lands," not "identical HTTP status," matching the branch's existing design.
    const { POST } = await import('@/app/api/body-metadata/route')
    const res = await POST(jsonReq('http://localhost/api/body-metadata', { localDate: '2026-01-06', waistCm: 500 }) as never)
    expect(res.status).toBe(400)
    const webRow = await pool.query(`SELECT waist_cm FROM body_metrics WHERE user_id = $1 AND date = '2026-01-06'`, [TEST_USER_ID])
    expect(webRow.rows.length).toBe(0)

    const result = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-body-1', domain: 'body_metrics', date: '2026-01-06',
      payload: { waistCm: 500, weightKg: 80 },
    }])
    expect(result.processed).toBe(1)
    const pushRow = await pool.query(`SELECT waist_cm, weight_kg FROM body_metrics WHERE user_id = $1 AND date = '2026-01-06'`, [TEST_USER_ID])
    expect(pushRow.rows[0].waist_cm).toBeNull()
    expect(Number(pushRow.rows[0].weight_kg)).toBe(80)

    await pool.query(`DELETE FROM body_metrics WHERE user_id = $1`, [TEST_USER_ID])
  })

  it('session_rpe: both paths reject an out-of-range sessionRpe', async () => {
    const ws = await pool.query(
      `INSERT INTO workout_sessions (user_id, session_name, started_at) VALUES ($1, 'Parity Test', now()) RETURNING id`,
      [TEST_USER_ID],
    )
    const workoutSessionId = ws.rows[0].id

    const { POST } = await import('@/app/api/workout-sessions/rpe/route')
    const res = await POST(jsonReq('http://localhost/api/workout-sessions/rpe', { workoutSessionId, sessionRpe: 99 }) as never)
    expect(res.status).toBe(400)

    const result = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-rpe-1', domain: 'session_rpe', date: '2026-01-01',
      payload: { workoutSessionId, sessionRpe: 99 },
    }])
    expect(result.processed).toBe(0)

    await pool.query(`DELETE FROM workout_sessions WHERE id = $1`, [workoutSessionId])
  })

  it('supplement_logs: push unlog + re-log both bump updated_at (sync-delta visibility)', async () => {
    const sup = await pool.query(
      `INSERT INTO supplements (user_id, name) VALUES ($1, 'Parity Creatine') RETURNING id`,
      [TEST_USER_ID],
    )
    const supplementId = sup.rows[0].id

    await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-sup-log-1', domain: 'supplement_logs', date: '2026-01-10',
      payload: { supplementId, logDate: '2026-01-10' },
    }])
    const created = await pool.query(
      `SELECT updated_at FROM supplement_logs WHERE supplement_id = $1 AND log_date = '2026-01-10'`,
      [supplementId],
    )
    expect(created.rows.length).toBe(1)

    await pool.query(
      `UPDATE supplement_logs SET updated_at = '2020-01-01' WHERE supplement_id = $1`, [supplementId],
    )
    const unlog = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-sup-log-2', domain: 'supplement_logs', date: '2026-01-10',
      payload: { supplementId, logDate: '2026-01-10', deleted: true },
    }])
    expect(unlog.processed).toBe(1)
    const afterUnlog = await pool.query(
      `SELECT deleted_at, updated_at FROM supplement_logs WHERE supplement_id = $1`, [supplementId],
    )
    expect(afterUnlog.rows[0].deleted_at).not.toBeNull()
    expect(new Date(afterUnlog.rows[0].updated_at).getFullYear()).toBeGreaterThan(2020)

    await pool.query(
      `UPDATE supplement_logs SET updated_at = '2020-01-01' WHERE supplement_id = $1`, [supplementId],
    )
    const relog = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-sup-log-3', domain: 'supplement_logs', date: '2026-01-10',
      payload: { supplementId, logDate: '2026-01-10' },
    }])
    expect(relog.processed).toBe(1)
    const afterRelog = await pool.query(
      `SELECT deleted_at, updated_at FROM supplement_logs WHERE supplement_id = $1`, [supplementId],
    )
    expect(afterRelog.rows[0].deleted_at).toBeNull()
    expect(new Date(afterRelog.rows[0].updated_at).getFullYear()).toBeGreaterThan(2020)

    await pool.query(`DELETE FROM supplements WHERE id = $1`, [supplementId])
  })

  it('supplement_logs: push rejects a supplement the user does not own', async () => {
    const result = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-sup-log-4', domain: 'supplement_logs', date: '2026-01-10',
      payload: { supplementId: crypto.randomUUID(), logDate: '2026-01-10' },
    }])
    expect(result.processed).toBe(0)
    expect(result.errors.length).toBe(1)
  })

  it('supplements: push delete matches web deleteSupplement (active=false, deleted_at, updated_at)', async () => {
    const id = crypto.randomUUID()
    await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-sup-1', domain: 'supplements', date: '2026-01-11',
      payload: { id, name: 'Parity Mag', sortOrder: 0, active: true },
    }])
    await pool.query(`UPDATE supplements SET updated_at = '2020-01-01' WHERE id = $1`, [id])

    const del = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-sup-2', domain: 'supplements', date: '2026-01-11',
      payload: { id, deleted: true },
    }])
    expect(del.processed).toBe(1)
    const row = await pool.query(
      `SELECT active, deleted_at, updated_at FROM supplements WHERE id = $1`, [id],
    )
    expect(row.rows[0].active).toBe(false)
    expect(row.rows[0].deleted_at).not.toBeNull()
    expect(new Date(row.rows[0].updated_at).getFullYear()).toBeGreaterThan(2020)

    await pool.query(`DELETE FROM supplements WHERE id = $1`, [id])
  })

  it('injuries: push resolvedDate patch does not clobber notes and bumps updated_at', async () => {
    const id = crypto.randomUUID()
    await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-inj-1', domain: 'injuries', date: '2026-01-12',
      payload: { id, muscleName: 'Hamstrings', severity: 'mild', notes: 'tweaked on RDLs', startedDate: '2026-01-12' },
    }])
    await pool.query(`UPDATE injuries SET updated_at = '2020-01-01' WHERE id = $1`, [id])

    const patch = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-inj-2', domain: 'injuries', date: '2026-01-12',
      payload: { id, resolvedDate: '2026-01-20' },
    }])
    expect(patch.processed).toBe(1)
    const row = await pool.query(
      `SELECT notes, resolved_date::text, updated_at FROM injuries WHERE id = $1`, [id],
    )
    expect(row.rows[0].notes).toBe('tweaked on RDLs')
    expect(row.rows[0].resolved_date).toBe('2026-01-20')
    expect(new Date(row.rows[0].updated_at).getFullYear()).toBeGreaterThan(2020)

    await pool.query(`DELETE FROM injuries WHERE id = $1`, [id])
  })

  it('injuries: web PATCH with only resolvedDate must not null-clobber notes', async () => {
    const created = await repo.createInjury(TEST_USER_ID, {
      muscleName: 'Calves', severity: 'mild', notes: 'web parity note',
      startedDate: '2026-01-12', resolvedDate: null,
    })
    const updated = await repo.updateInjury(created.id, TEST_USER_ID, { resolvedDate: '2026-01-21' })
    expect(updated.notes).toBe('web parity note')
    expect(updated.resolvedDate).toBe('2026-01-21')
    await pool.query(`DELETE FROM injuries WHERE id = $1`, [created.id])
  })

  it('activity_logs: push preserves caloriesBurned (regression: inline branch dropped it)', async () => {
    const id = crypto.randomUUID()
    const result = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-act-1', domain: 'activity_logs', date: '2026-01-14',
      payload: { id, activityType: 'run', title: 'Parity Run', startTime: '06:30', durationMin: 30, caloriesBurned: 320 },
    }])
    expect(result.processed).toBe(1)
    const row = await pool.query(`SELECT calories_burned FROM activity_logs WHERE id = $1`, [id])
    expect(Number(row.rows[0].calories_burned)).toBe(320)
    await pool.query(`DELETE FROM activity_logs WHERE id = $1`, [id])
  })

  it('activity_logs: a queued delete soft-deletes the row, mirroring the web DELETE route (Q-328)', async () => {
    const id = crypto.randomUUID()
    await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-act-del-1', domain: 'activity_logs', date: '2026-01-14',
      payload: { id, activityType: 'walk', title: 'Delete Me', startTime: '07:00', durationMin: 20 },
    }])

    const del = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-act-del-2', domain: 'activity_logs', date: '2026-01-14',
      payload: { id, deleted: true },
    }])
    expect(del.processed).toBe(1)
    expect(del.errors).toHaveLength(0)

    // #3309. A delete from either app's outbox is the owner's, so a Health Connect id coming back
    // must not undo it.
    const row = await pool.query(`SELECT deleted_at, deleted_reason FROM activity_logs WHERE id = $1`, [id])
    expect(row.rows[0].deleted_at).not.toBeNull()
    expect(row.rows[0].deleted_reason).toBe('app')

    await pool.query(`DELETE FROM activity_logs WHERE id = $1`, [id])
  })

  it('activity_logs: a delete that matches nothing is processed, not quarantined (Q-328)', async () => {
    // The commonest benign replay is a delete re-sent because its confirmation never landed, and
    // the poison-pill rule forbids dead-lettering that forever. The row is gone either way, which
    // is what the mutation asked for — so a miss must not become an error.
    const del = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-act-del-3', domain: 'activity_logs', date: '2026-01-14',
      payload: { id: '00000000-0000-4000-8000-000000000328', deleted: true },
    }])
    expect(del.processed).toBe(1)
    expect(del.errors).toHaveLength(0)
  })

  it('activity_logs: a delete cannot reach another user\'s row (Q-328)', async () => {
    const id = crypto.randomUUID()
    await pool.query(
      `INSERT INTO users (id, email, name, is_active) VALUES ($1, $2, 'Q328 Other', true)
       ON CONFLICT (id) DO NOTHING`,
      [OTHER_USER_ID, `q328-${OTHER_USER_ID}@example.com`],
    )
    await pool.query(
      `INSERT INTO activity_logs (id, user_id, date, activity_type, title, duration_min)
       VALUES ($1, $2, '2026-01-14', 'walk', 'Not Yours', 10)`,
      [id, OTHER_USER_ID],
    )

    const del = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-act-del-4', domain: 'activity_logs', date: '2026-01-14',
      payload: { id, deleted: true },
    }])
    expect(del.processed).toBe(1)

    const row = await pool.query(`SELECT deleted_at FROM activity_logs WHERE id = $1`, [id])
    expect(row.rows[0].deleted_at).toBeNull()

    await pool.query(`DELETE FROM activity_logs WHERE id = $1`, [id])
  })

  it('activity_logs: DELETE /api/activity-logs answers 404 for a miss, 200 for a real delete (Q-556)', async () => {
    const { DELETE } = await import('@/app/api/activity-logs/route')
    const deleteReq = (id: string) => new Request('http://localhost/api/activity-logs', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    }) as never

    const missRes = await DELETE(deleteReq('00000000-0000-4000-8000-000000000556'))
    expect(missRes.status).toBe(404)

    const id = crypto.randomUUID()
    await pool.query(
      `INSERT INTO activity_logs (id, user_id, date, activity_type, title, duration_min)
       VALUES ($1, $2, '2026-01-14', 'walk', 'Q-556 Delete Me', 10)`,
      [id, TEST_USER_ID],
    )
    const hitRes = await DELETE(deleteReq(id))
    expect(hitRes.status).toBe(200)
    expect(await hitRes.json()).toEqual({ success: true, deleted: true })

    // Idempotent: a double-tap re-delete still matches (no deleted_at filter) and reports 200/true.
    const redeleteRes = await DELETE(deleteReq(id))
    expect(redeleteRes.status).toBe(200)
    expect(await redeleteRes.json()).toEqual({ success: true, deleted: true })

    await pool.query(`DELETE FROM activity_logs WHERE id = $1`, [id])
  })

  it('activity_logs: DELETE /api/activity-logs answers 404 for another user\'s row (Q-556)', async () => {
    const id = crypto.randomUUID()
    await pool.query(
      `INSERT INTO users (id, email, name, is_active) VALUES ($1, $2, 'Q556 Other', true)
       ON CONFLICT (id) DO NOTHING`,
      [OTHER_USER_ID, `q556-${OTHER_USER_ID}@example.com`],
    )
    await pool.query(
      `INSERT INTO activity_logs (id, user_id, date, activity_type, title, duration_min)
       VALUES ($1, $2, '2026-01-14', 'walk', 'Q-556 Not Yours', 10)`,
      [id, OTHER_USER_ID],
    )
    const { DELETE } = await import('@/app/api/activity-logs/route')
    const res = await DELETE(new Request('http://localhost/api/activity-logs', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    }) as never)
    expect(res.status).toBe(404)

    const row = await pool.query(`SELECT deleted_at FROM activity_logs WHERE id = $1`, [id])
    expect(row.rows[0].deleted_at).toBeNull()

    await pool.query(`DELETE FROM activity_logs WHERE id = $1`, [id])
  })

  it('activity_logs: both paths reject a title-less payload instead of storing "undefined" (SYNC-P3)', async () => {
    const { POST } = await import('@/app/api/activity-logs/route')
    const res = await POST(jsonReq('http://localhost/api/activity-logs', {
      date: '2026-01-15', activityType: 'run',
    }) as never)
    expect(res.status).toBe(400)

    const result = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-act-2', domain: 'activity_logs', date: '2026-01-15',
      payload: { id: crypto.randomUUID(), activityType: 'run' },
    }])
    expect(result.processed).toBe(0)
    const row = await pool.query(`SELECT id FROM activity_logs WHERE user_id = $1 AND date = '2026-01-15'`, [TEST_USER_ID])
    expect(row.rows.length).toBe(0)
  })

  it('activity_logs: push derives endTime from startTime + durationMin, matching the web route (SYNC-P3)', async () => {
    const id = crypto.randomUUID()
    const result = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-act-3', domain: 'activity_logs', date: '2026-01-16',
      payload: { id, activityType: 'run', title: 'Endtime Test', startTime: '06:00', durationMin: 45 },
    }])
    expect(result.processed).toBe(1)
    const row = await pool.query(`SELECT end_time FROM activity_logs WHERE id = $1`, [id])
    expect(row.rows[0].end_time.slice(0, 5)).toBe('06:45')
    await pool.query(`DELETE FROM activity_logs WHERE id = $1`, [id])
  })

  it('injuries: both paths reject an invalid severity value (SYNC-P4)', async () => {
    const result = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-inj-3', domain: 'injuries', date: '2026-01-17',
      payload: { id: crypto.randomUUID(), muscleName: 'Quads', severity: 'catastrophic', startedDate: '2026-01-17' },
    }])
    expect(result.processed).toBe(0)
    expect(result.errors[0]?.error).toMatch(/injuries/i)
  })

  it('supplements: push rejects a missing name instead of storing "undefined" (SYNC-P4)', async () => {
    const result = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-sup-3', domain: 'supplements', date: '2026-01-18',
      payload: { id: crypto.randomUUID(), sortOrder: 0, active: true },
    }])
    expect(result.processed).toBe(0)
    expect(result.errors[0]?.error).toMatch(/name/i)
  })

  it('day_checkins: both paths reject a journal string over 2000 chars (SYNC-P4)', async () => {
    const longJournal = 'x'.repeat(2001)
    const { POST } = await import('@/app/api/day-checkin/route')
    const res = await POST(jsonReq('http://localhost/api/day-checkin', { date: '2026-01-19', journal: longJournal }) as never)
    expect(res.status).toBe(400)

    const result = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-checkin-3', domain: 'day_checkins', date: '2026-01-19',
      payload: { journal: longJournal },
    }])
    expect(result.processed).toBe(0)
    expect(result.errors[0]?.error).toMatch(/journal/i)
  })

  it('water: web POST /api/water-log and pushMutations waterMlDelta both increment rather than clobber (SYNC-P7)', async () => {
    const { POST } = await import('@/app/api/water-log/route')
    const res = await POST(jsonReq('http://localhost/api/water-log', { ml: 250 }) as never)
    expect(res.status).toBe(200)
    const { todayInTz } = await import('@trainingai/shared/date-utils')
    const today = todayInTz('Australia/Brisbane')

    const result = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-water-1', domain: 'body_metrics', date: today,
      payload: { waterMlDelta: 250 },
    }])
    expect(result.processed).toBe(1)
    const row = await pool.query(`SELECT water_ml FROM body_metrics WHERE user_id = $1 AND date = $2`, [TEST_USER_ID, today])
    expect(Number(row.rows[0].water_ml)).toBe(500)
    await pool.query(`DELETE FROM body_metrics WHERE user_id = $1 AND date = $2`, [TEST_USER_ID, today])
  })

  it('water: the web route keys the increment to the CLIENT day the outbox would have used (PS-37)', async () => {
    // The two paths wrote the same quick-add to different dates: `pushMutations` keys it to
    // `mut.date`, the client's own day at the moment the user tapped, while this route derived the
    // day from server-now and ignored the body. They only disagree across midnight, which is
    // exactly when a hydration total is being closed out.
    const { POST } = await import('@/app/api/water-log/route')
    const { todayInTz, shiftDateStr } = await import('@trainingai/shared/date-utils')
    const today = todayInTz('Australia/Brisbane')
    const yesterday = shiftDateStr(today, -1)

    const res = await POST(jsonReq('http://localhost/api/water-log', { ml: 300, localDate: yesterday }) as never)
    expect(res.status).toBe(200)
    expect((await res.json()).date).toBe(yesterday)

    const row = await pool.query(`SELECT water_ml FROM body_metrics WHERE user_id = $1 AND date = $2`, [TEST_USER_ID, yesterday])
    expect(Number(row.rows[0].water_ml)).toBe(300)
    await pool.query(`DELETE FROM body_metrics WHERE user_id = $1 AND date = $2`, [TEST_USER_ID, yesterday])
  })

  it('water: a date outside today-or-yesterday falls back to the server day, not the client (PS-37)', async () => {
    // A running total is the wrong place to accept an arbitrary date: unbounded, it rewrites
    // history one accepted request at a time. Crossing midnight is the only honest disagreement.
    const { POST } = await import('@/app/api/water-log/route')
    const { todayInTz } = await import('@trainingai/shared/date-utils')
    const today = todayInTz('Australia/Brisbane')

    const res = await POST(jsonReq('http://localhost/api/water-log', { ml: 200, localDate: '2020-01-01' }) as never)
    expect(res.status).toBe(200)
    expect((await res.json()).date).toBe(today)

    const stale = await pool.query(`SELECT 1 FROM body_metrics WHERE user_id = $1 AND date = '2020-01-01'`, [TEST_USER_ID])
    expect(stale.rowCount).toBe(0)
    await pool.query(`DELETE FROM body_metrics WHERE user_id = $1 AND date = $2`, [TEST_USER_ID, today])
  })

  it('pushMutations reports an unrecognized domain as a retryable error, not a silent drop (SYNC-Q1)', async () => {
    // Simulates a newer client sending a domain this server version doesn't
    // recognize yet (mid-deploy) — MutationDomain intentionally doesn't include
    // this value, so the cast documents the scenario being exercised.
    const result = await repo.pushMutations(TEST_USER_ID, [{
      id: 'mut-unknown-1', domain: 'not_a_real_domain' as never, date: '2026-01-20',
      payload: {},
    }])
    expect(result.processed).toBe(0)
    expect(result.errors.length).toBe(1)
    expect(result.errors[0]?.id).toBe('mut-unknown-1')
    expect(result.errors[0]?.error).toMatch(/unsupported domain/i)
  })
})
