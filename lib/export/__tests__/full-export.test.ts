// Q-288: `/api/export` covered 26 of 82 tables and presented as complete, and its per-table read was
// a single buffering `pool.query` while the route comment claimed it streamed. These test the two
// halves against a real Postgres — the isolation the new scoping map has to preserve, and the
// pagination that had to land before any bulk table could be added.
//
// Runs only against a real local dev Postgres — skips in CI.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const A = '00000000-0000-4000-8000-00000000288a'
const B = '00000000-0000-4000-8000-00000000288b'

describe.skipIf(!canRun)('full export (Q-288)', () => {
  let pool: import('pg').Pool
  let exportUserData: typeof import('../full-export').exportUserData
  let EXPORTED: typeof import('../export-map').EXPORTED

  const collect = async (userId: string) => {
    const out: { domain: string; row: unknown }[] = []
    for await (const line of exportUserData(userId)) out.push(line)
    return out
  }

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    pool = client.getPool()
    ;({ exportUserData } = await import('../full-export'))
    ;({ EXPORTED } = await import('../export-map'))

    for (const [id, tag] of [[A, 'a'], [B, 'b']] as const) {
      await pool.query(
        `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'secret-hash', 'Australia/Brisbane')
         ON CONFLICT (id) DO NOTHING`, [id, `export-${tag}-${id}@example.com`])
      // A user_id-scoped table, and a chain reachable only through a two-deep FK path.
      await pool.query(`INSERT INTO body_metrics (user_id, date, weight_kg) VALUES ($1, '2026-08-20', 80)
                        ON CONFLICT DO NOTHING`, [id])
      const { rows: [prog] } = await pool.query(
        `INSERT INTO programs (user_id, name) VALUES ($1, $2) RETURNING id`, [id, `prog-${tag}`])
      const { rows: [ps] } = await pool.query(
        `INSERT INTO program_sessions (program_id, name, position) VALUES ($1, $2, 1) RETURNING id`, [prog.id, `sess-${tag}`])
      await pool.query(
        `INSERT INTO session_exercises (session_id, exercise_name, position) VALUES ($1, $2, 1)`, [ps.id, `ex-${tag}`])
    }

    // One table pushed past the 5,000-row chunk, so the keyset boundary is actually crossed.
    await pool.query(`
      INSERT INTO oura_heartrate (user_id, timestamp, bpm)
      SELECT $1, timestamp '2026-08-01 00:00:00+00' + (g || ' seconds')::interval, 60
      FROM generate_series(1, 5001) g`, [A])
  }, 60_000)

  afterAll(async () => {
    if (!canRun) return
    await pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [[A, B]])
  })

  it('leads with a manifest that names every excluded table and why', async () => {
    const lines = await collect(A)
    expect(lines[0].domain).toBe('_manifest')
    const m = lines[0].row as { excluded: { table: string; reason: string }[]; exportedTables: string[] }
    // The point of the manifest: an omission the reader can see, rather than one they must infer
    // from the file's size.
    expect(m.excluded.find(e => e.table === 'oura_raw_samples')?.reason).toMatch(/decoded values are exported/)
    expect(m.exportedTables).toContain('oura_daily_derived')
  })

  it('exports the tables that used to be missing entirely', async () => {
    // A sample of the 56 absent-by-accident tables, chosen across the domains the entry named.
    for (const t of ['oura_daily_derived', 'oura_daily_summary', 'meal_plans',
                     'fitness_tests', 'running_plans', 'user_stats', 'users']) {
      expect(Object.keys(EXPORTED)).toContain(t)
    }
  })

  it('NEVER leaks another user\'s rows, through a direct scope or a two-deep FK path', async () => {
    const lines = await collect(A)
    const rows = lines.filter(l => l.domain !== '_manifest' && l.domain !== 'goals')
      .map(l => l.row as Record<string, unknown>)
    // Direct user_id scoping.
    for (const r of rows) if ('user_id' in r) expect(r.user_id).not.toBe(B)
    // The FK paths, which carry no user_id of their own and are where a wrong predicate hides.
    const names = rows.map(r => r.name ?? r.exercise_name).filter(Boolean)
    expect(names).toContain('prog-a')
    expect(names).toContain('sess-a')
    expect(names).not.toContain('prog-b')
    expect(names).not.toContain('sess-b')
    expect(rows.map(r => r.exercise_name).filter(Boolean)).not.toContain('ex-b')
  })

  it('returns every row of a table larger than one page, with no duplicates', async () => {
    // The pagination fix. The old read was a single buffering SELECT; this crosses the 5,000-row
    // chunk boundary, which is where a keyset cursor drops or repeats rows if it is wrong.
    const lines = await collect(A)
    const hr = lines.filter(l => l.domain === 'oura_heartrate').map(l => (l.row as { id: string }).id)
    expect(hr).toHaveLength(5001)
    expect(new Set(hr).size).toBe(5001)
  })

  it('the goals line re-presents the users row and nothing else (#2427)', async () => {
    // `goals` is a repository call, not a table read, so it is declared in DERIVED_DOMAINS with
    // `sourceTables: ['users']`. Prove the declaration: every goal value is already in the users
    // line, and the manifest names the derived line so a reader knows it is not a table.
    await pool.query(`UPDATE users SET steps_goal = 12345, target_weight_kg = 77.5 WHERE id = $1`, [A])
    const lines = await collect(A)
    const goals = lines.find(l => l.domain === 'goals')!.row as Record<string, unknown>
    const me = lines.find(l => l.domain === 'users')!.row as Record<string, unknown>
    const snake = (k: string) => k.replace(/[A-Z]/g, c => `_${c.toLowerCase()}`)
    expect(goals.stepsGoal).toBe(12345)
    for (const [k, v] of Object.entries(goals)) {
      expect(me).toHaveProperty(snake(k))
      // `numeric` columns come back from raw pg as strings ('77.50') and from the repo as numbers.
      const raw = me[snake(k)]
      expect(typeof v === 'number' && raw != null ? Number(raw) : raw).toEqual(v)
    }
    const m = lines[0].row as { derivedDomains: { domain: string; sourceTables: string[] }[]; note: string }
    expect(m.derivedDomains).toEqual([expect.objectContaining({ domain: 'goals', sourceTables: ['users'] })])
    expect(m.note).toContain('{"_complete":true}')
  })

  it('strips the password hash from the exported profile row', async () => {
    const lines = await collect(A)
    const me = lines.filter(l => l.domain === 'users').map(l => l.row as Record<string, unknown>)
    expect(me).toHaveLength(1)
    expect(me[0].id).toBe(A)
    expect(me[0]).not.toHaveProperty('password_hash')
    expect(JSON.stringify(lines)).not.toContain('secret-hash')
  })

  it("leaves out a deleted program's phase set, phases and periodization row, and keeps a live program's (#4145)", async () => {
    const mk = async (name: string, deleted: boolean) => {
      const { rows: [prog] } = await pool.query(
        `INSERT INTO programs (user_id, name, deleted_at) VALUES ($1, $2, ${deleted ? 'now()' : 'NULL'}) RETURNING id`, [A, name])
      const { rows: [ps] } = await pool.query(
        `INSERT INTO program_sessions (program_id, name, position) VALUES ($1, 'Day', 1) RETURNING id`, [prog.id])
      const { rows: [set] } = await pool.query(
        `INSERT INTO phase_sets (user_id, name, owner_program_id) VALUES ($1, $2, $3) RETURNING id`, [A, `${name} set`, prog.id])
      const { rows: [phase] } = await pool.query(
        `INSERT INTO program_phases (phase_set_id, position, name, duration_cycles, phase_type) VALUES ($1, 0, 'Build', 1, 'normal') RETURNING id`, [set.id])
      const { rows: [per] } = await pool.query(
        `INSERT INTO session_periodization (user_id, program_session_id) VALUES ($1, $2) RETURNING id`, [A, ps.id])
      return { set: set.id as string, phase: phase.id as string, per: per.id as string }
    }
    try {
      const live = await mk('export-4145-live', false)
      const gone = await mk('export-4145-gone', true)
      const lines = await collect(A)
      const ids = (domain: string) => lines.filter(l => l.domain === domain).map(l => (l.row as { id: string }).id)
      expect(ids('phase_sets')).toContain(live.set)
      expect(ids('program_phases')).toContain(live.phase)
      expect(ids('session_periodization')).toContain(live.per)
      expect(ids('phase_sets')).not.toContain(gone.set)
      expect(ids('program_phases')).not.toContain(gone.phase)
      expect(ids('session_periodization')).not.toContain(gone.per)
    } finally {
      await pool.query(`DELETE FROM phase_sets WHERE user_id = $1 AND name LIKE 'export-4145-%'`, [A])
      await pool.query(`DELETE FROM programs WHERE user_id = $1 AND name LIKE 'export-4145-%'`, [A])
    }
  })

  it('exports a retired food that a live log still points at, and no other retired food (#3476)', async () => {
    try {
      const { rows: [mt] } = await pool.query(`INSERT INTO meal_types (user_id, name) VALUES ($1, 'Lunch') RETURNING id`, [A])
      const mk = async (name: string, deleted: boolean) => (await pool.query(
        `INSERT INTO food_items (user_id, name, serving_size_g, calories, protein_g, carbs_g, fat_g, source, region, deleted_at)
         VALUES ($1, $2, 100, 100, 1, 1, 1, 'manual', 'AU', ${deleted ? 'now()' : 'NULL'}) RETURNING id`, [A, name])).rows[0].id as string
      const live = await mk('export-live', false)
      const retiredStraggler = await mk('export-retired-with-log', true)
      const retiredDeadLog = await mk('export-retired-deleted-log', true)
      const retiredBare = await mk('export-retired-bare', true)
      const log = (food: string, deleted: boolean) => pool.query(
        `INSERT INTO food_logs (user_id, date, meal_type_id, food_item_id, quantity_multiplier, deleted_at)
         VALUES ($1, '2026-10-01', $2, $3, 1, ${deleted ? 'now()' : 'NULL'})`, [A, mt.id, food])
      await log(live, false); await log(retiredStraggler, false); await log(retiredDeadLog, true)

      const ids = (await collect(A)).filter(l => l.domain === 'food_items').map(l => (l.row as { id: string }).id)
      expect(ids).toContain(live)
      expect(ids).toContain(retiredStraggler)
      expect(ids).not.toContain(retiredDeadLog)
      expect(ids).not.toContain(retiredBare)
    } finally {
      await pool.query(`DELETE FROM food_logs WHERE user_id = $1`, [A])
      await pool.query(`DELETE FROM food_items WHERE user_id = $1`, [A])
    }
  })

  // Cleanup sits in a `finally` so a failed assertion on a persistent local database does not leave rows
  // that poison later runs.
  const mkRetiredFood = async (user: string, name: string) => (await pool.query(
    `INSERT INTO food_items (user_id, name, serving_size_g, calories, protein_g, carbs_g, fat_g, source, region, deleted_at)
     VALUES ($1, $2, 100, 100, 1, 1, 1, 'manual', 'AU', now()) RETURNING id`, [user, name])).rows[0].id as string
  const mkMealNaming = async (user: string, foodId: string) => {
    const { rows: [meal] } = await pool.query(`INSERT INTO saved_meals (user_id, name) VALUES ($1, 'Export meal') RETURNING id`, [user])
    await pool.query(`INSERT INTO saved_meal_items (saved_meal_id, food_item_id, quantity_multiplier) VALUES ($1, $2, 1)`, [meal.id, foodId])
  }
  const foodIds = async (user: string) =>
    (await collect(user)).filter(l => l.domain === 'food_items').map(l => (l.row as { id: string }).id)
  const cleanFoodAndMeals = async () => {
    await pool.query(`DELETE FROM saved_meals WHERE user_id = ANY($1::uuid[])`, [[A, B]])
    await pool.query(`DELETE FROM food_items WHERE user_id = ANY($1::uuid[])`, [[A, B]])
  }

  it('exports a retired food that a saved-meal ingredient still points at, for its owner only (#3482)', async () => {
    try {
      const inMeal = await mkRetiredFood(A, 'export-retired-in-meal')
      const bare = await mkRetiredFood(A, 'export-retired-bare-2')
      await mkMealNaming(A, inMeal)

      const ids = await foodIds(A)
      expect(ids).toContain(inMeal)
      expect(ids).not.toContain(bare)
      // Another user's export does not pick the food up, whoever's meal names it.
      expect(await foodIds(B)).not.toContain(inMeal)
    } finally {
      await cleanFoodAndMeals()
    }
  })

  it('exports a deleted saved meal only while a live food log names it, with its ingredients and food (#4312)', async () => {
    try {
      const { rows: [mt] } = await pool.query(`INSERT INTO meal_types (user_id, name) VALUES ($1, 'Lunch') RETURNING id`, [A])
      const food = await mkRetiredFood(A, 'export-4312-food')
      const mk = async (name: string) => {
        const { rows: [m] } = await pool.query(`INSERT INTO saved_meals (user_id, name, deleted_at) VALUES ($1, $2, now()) RETURNING id`, [A, name])
        await pool.query(`INSERT INTO saved_meal_items (saved_meal_id, food_item_id, quantity_multiplier) VALUES ($1, $2, 1)`, [m.id, food])
        return m.id as string
      }
      const kept = await mk('export-4312-kept')
      const gone = await mk('export-4312-gone')
      await pool.query(
        `INSERT INTO food_logs (user_id, date, meal_type_id, food_item_id, quantity_multiplier, saved_meal_id)
         VALUES ($1, '2026-10-01', $2, $3, 1, $4)`, [A, mt.id, food, kept])
      const lines = await collect(A)
      const ids = (domain: string, key = 'id') => lines.filter(l => l.domain === domain).map(l => (l.row as Record<string, string>)[key])
      expect(ids('saved_meals')).toContain(kept)
      expect(ids('saved_meals')).not.toContain(gone)
      expect(ids('saved_meal_items', 'saved_meal_id')).toContain(kept)
      expect(ids('saved_meal_items', 'saved_meal_id')).not.toContain(gone)
      expect(ids('food_items')).toContain(food)
      // Every saved meal a food log in the export names is in the export too.
      for (const id of ids('food_logs', 'saved_meal_id').filter(Boolean)) expect(ids('saved_meals')).toContain(id)
      // Once the log is deleted nothing names it, and it goes.
      await pool.query(`UPDATE food_logs SET deleted_at = now() WHERE user_id = $1`, [A])
      expect((await collect(A)).filter(l => l.domain === 'saved_meals').map(l => (l.row as { id: string }).id)).not.toContain(kept)
    } finally {
      await pool.query(`DELETE FROM food_logs WHERE user_id = $1`, [A])
      await pool.query(`DELETE FROM meal_types WHERE user_id = $1`, [A])
      await cleanFoodAndMeals()
    }
  })

  it("does not export A's retired food because B's saved meal names it (#3484)", async () => {
    try {
      const food = await mkRetiredFood(A, 'export-retired-named-by-b')
      await mkMealNaming(B, food)

      // A's food is retired and only B's meal names it: A has no reference of their own, and B's export
      // is scoped to B's food, so it appears in neither.
      expect(await foodIds(A)).not.toContain(food)
      expect(await foodIds(B)).not.toContain(food)
    } finally {
      await cleanFoodAndMeals()
    }
  })
})
