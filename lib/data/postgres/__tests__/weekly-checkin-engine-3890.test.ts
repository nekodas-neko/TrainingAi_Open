// #3890 step 2: the weekly check-in engine against a real Postgres.
//   - The state: due after the planned sessions, the summary from the logs, the main lifts and their misses.
//   - Save: Heavy holds, Heavy + a miss lowers one step through the Coach's writer (source 'checkin', a
//     coach_changes row); Light, pain and swap write NOTHING until their offer is accepted; days off and a
//     shorter session are applied as typed.
//   - Redo: the same row; never two lowerings; a lowering no longer called for is undone; one that has
//     shaped a workout is kept, not doubled; an accepted injury blocks a changed answer until undone.
//   - Accept / decline / undo of each offer and effect, each restoring what it changed.
//   - Dismiss, then save later. Ownership: user B with user A's ids is a 404 with nothing written.
//
// The clock is the engine's `now`, set to a local midday in LAST week (so every fixture is in the past
// and the "trained since" check sees none of them). Runs only with DATABASE_URL. Fake users and lifts.
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import { dateStrMidnightInTz, shiftDateStr, todayInTz, weekStartForDay } from '@trainingai/shared/date-utils'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const A = '00000000-0000-4000-8000-00000389e0a1'
const B = '00000000-0000-4000-8000-00000389e0b2'
const C = '00000000-0000-4000-8000-00000389e0c3' // no rows at all: the identity case
const SQ = 'Checkin Squat 3890'
const BP = 'Checkin Press 3890'
const ALT = 'Checkin Alt Press 3890'
const ACC = 'Checkin Curl 3890'

// Last week's Monday, and a local wall-clock instant on one of its days.
const W0 = shiftDateStr(weekStartForDay(todayInTz(TZ)), -7)
const local = (dayOffset: number, hour: number) => new Date(dateStrMidnightInTz(shiftDateStr(W0, dayOffset), TZ).getTime() + hour * 3_600_000)
const NOW = local(2, 18) // Wednesday 18:00, after the third workout
const APPLIES = shiftDateStr(W0, 7)

describe.skipIf(!canRun)('weekly check-in engine (#3890 step 2)', () => {
  let pool: import('pg').Pool
  let engine: typeof import('@/lib/weekly-checkin/engine')
  let slice: typeof import('@/lib/data/postgres/slices/weekly-checkin')
  let ctxFor: (user: string, now?: Date) => import('@/lib/weekly-checkin/engine').EngineCtx
  const ids = {} as Record<string, string>

  const seedUser = async (user: string, withMiss: boolean) => {
    const program = (await pool.query(
      `INSERT INTO programs (user_id, name, phase_mode, is_active, training_goal, created_at) VALUES ($1,'Checkin test','ai_dynamic',true,'strength', now() - interval '90 days') RETURNING id`, [user])).rows[0].id
    const session = (await pool.query(`INSERT INTO program_sessions (program_id, name, position) VALUES ($1,'Day 3890',0) RETURNING id`, [program])).rows[0].id
    // A weekly schedule, Monday to Wednesday: three planned sessions.
    const schedule = (await pool.query(`INSERT INTO schedules (program_id, type) VALUES ($1,'weekly') RETURNING id`, [program])).rows[0].id
    for (const day of [0, 1, 2]) await pool.query(`INSERT INTO schedule_days (schedule_id, day_of_week, session_id) VALUES ($1,$2,$3)`, [schedule, day, session])
    const ex = async (name: string, pos: number, role: string, muscles: string[]) =>
      (await pool.query(`INSERT INTO session_exercises (session_id, exercise_name, exercise_id, position, exercise_role, muscle_groups) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [session, name, ids[`lib:${name}`] ?? null, pos, role, muscles])).rows[0].id as string
    const sq = await ex(SQ, 0, 'primary', ['quadriceps'])
    const bp = await ex(BP, 1, 'primary', ['chest'])
    const acc = await ex(ACC, 2, 'accessory', ['biceps'])
    for (const [name, rm] of [[SQ, 140], [BP, 100]] as const) {
      await pool.query(`INSERT INTO exercise_estimates (user_id, exercise_name, exercise_id, estimated_1rm) VALUES ($1,$2,$3,$4)`, [user, name, ids[`lib:${name}`], rm])
    }
    for (let d = 0; d < 3; d++) {
      const ws = (await pool.query(
        `INSERT INTO workout_sessions (user_id, session_id, session_name, started_at, completed_at) VALUES ($1,$2,'Day 3890',$3,$4) RETURNING id`,
        [user, session, local(d, 12), local(d, 13)])).rows[0].id
      for (const name of [SQ, BP]) {
        const el = (await pool.query(
          `INSERT INTO exercise_logs (workout_session_id, exercise_name, exercise_id, estimated_1rm, logged_at) VALUES ($1,$2,$3,100,$4) RETURNING id`,
          [ws, name, ids[`lib:${name}`], local(d, 12.5)])).rows[0].id
        for (let n = 1; n <= 3; n++) {
          // The miss is in the lift's LAST session of the week: decision 9 reads that one.
          const miss = withMiss && name === SQ && d === 2 && n === 2
          await pool.query(
            `INSERT INTO set_logs (exercise_log_id, set_number, weight_kg, reps, planned_reps, planned_weight_kg, planned_pct, rest_time_sec, planned_rest_sec)
             VALUES ($1,$2,80,$3,5,80,75,150,150)`, [el, n, miss ? 3 : 5])
        }
      }
    }
    return { program, session, sq, bp, acc }
  }

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    engine = await import('@/lib/weekly-checkin/engine')
    slice = await import('@/lib/data/postgres/slices/weekly-checkin')
    const repo = await (await import('@/lib/data')).getRepositoryAsync()
    ctxFor = (user, now = NOW) => ({ db: client.getDb(), repo, userId: user, tz: TZ, now })
    // A killed earlier run may have left these rows behind; every key referencing them is ON DELETE SET NULL.
    await removeLibraryRows()
    // Muscle and equipment names are ones the real library already uses and the home-gym coverage scan
    // (home-gym-exercise-gaps-migration) counts as home-reachable: lower-case equipment, and "quads" not
    // "quadriceps". So these rows cannot strand a muscle group in that scan while this file is running.
    for (const [name, muscle, equipment] of [[SQ, 'quads', 'barbell'], [BP, 'chest', 'barbell'], [ALT, 'chest', 'dumbbell'], [ACC, 'biceps', 'dumbbell']]) {
      ids[`lib:${name}`] = (await pool.query(
        `INSERT INTO exercise_library (name, equipment, muscles) VALUES ($1, ARRAY[$2], $3::jsonb)
         ON CONFLICT (name) DO UPDATE SET equipment = EXCLUDED.equipment, muscles = EXCLUDED.muscles RETURNING id`,
        [name, equipment, JSON.stringify([{ muscle, role: 'main' }])])).rows[0].id
    }
  })

  const removeLibraryRows = () =>
    pool.query(`DELETE FROM exercise_library WHERE name = ANY($1)`, [[SQ, BP, ALT, ACC, 'Checkin Squat 3890 Renamed', 'Checkin Press 3890 Renamed', 'Checkin Press 3890 Again']])

  afterAll(async () => {
    // Users first: their session exercises, logs and check-ins go with them; the rest of the keys to a
    // library row are ON DELETE SET NULL.
    await pool?.query(`DELETE FROM users WHERE id = ANY($1)`, [[A, B, C]])
    await removeLibraryRows()
  })

  beforeEach(async () => {
    await pool.query(`DELETE FROM users WHERE id = ANY($1)`, [[A, B, C]])
    for (const id of [A, B, C]) {
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [id, `weekly-checkin-${id}@example.com`, TZ])
    }
    // A rename test leaves a library row renamed; one test here deletes one.
    // Out of the way first: two of them can be holding each other's names.
    await pool.query(`UPDATE exercise_library SET name = id::text WHERE id = ANY($1)`, [[ids[`lib:${SQ}`], ids[`lib:${BP}`]]])
    await pool.query(`UPDATE exercise_library SET name = $1 WHERE id = $2`, [SQ, ids[`lib:${SQ}`]])
    await pool.query(
      `INSERT INTO exercise_library (id, name, equipment, muscles) VALUES ($1,$2,ARRAY['barbell'],'[{"muscle":"chest","role":"main"}]')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`, [ids[`lib:${BP}`], BP])
    Object.assign(ids, Object.fromEntries(Object.entries(await seedUser(A, true)).map(([k, v]) => [`a:${k}`, v])))
    Object.assign(ids, Object.fromEntries(Object.entries(await seedUser(B, false)).map(([k, v]) => [`b:${k}`, v])))
  })

  const count = async (q: string, params: unknown[]) => Number((await pool.query(q, params)).rows[0].n)
  const coachChanges = (user = A) => pool.query(`SELECT id, domain, undone_at, target_id FROM coach_changes WHERE user_id = $1 ORDER BY applied_at`, [user]).then(r => r.rows)
  const pref = (name: string, user = A) => pool.query(
    `SELECT next_load_step, source, deleted_at FROM exercise_preferences WHERE user_id = $1 AND exercise_name = $2`, [user, name]).then(r => r.rows[0])
  const restDays = (user = A) => pool.query(`SELECT date::text AS d FROM rest_days WHERE user_id = $1 AND deleted_at IS NULL ORDER BY date`, [user]).then(r => r.rows.map(x => x.d))
  const liftOf = (state: Awaited<ReturnType<typeof engine.readCheckinState>>, name: string) => state.checkin!.lifts.find(l => l.exerciseName === name)!
  const fullSave = (over: Partial<import('@/lib/weekly-checkin/engine').SaveInput> = {}) => engine.saveCheckin(ctxFor(A), {
    weekStart: W0,
    lifts: [{ sessionExerciseId: ids['a:sq'], answer: 'heavy' }, { sessionExerciseId: ids['a:bp'], answer: 'light' }],
    pain: { sessionExerciseId: ids['a:bp'], where: 'front of the shoulder' },
    swap: { sessionExerciseId: ids['a:bp'] },
    daysOff: [3, 6],
    shorterSessionMin: 40,
    ...over,
  })

  it('the state: due once the planned sessions are done, the summary and the main lifts from the logs', async () => {
    const before = await engine.readCheckinState(ctxFor(A, local(1, 18)))
    expect(before.due).toBe(false) // two of three done
    const state = await engine.readCheckinState(ctxFor(A))
    expect(state).toMatchObject({ due: true, why: 'planned_count_reached', weekStart: W0 })
    expect(state.lifts.map(l => [l.exerciseName, l.missedRep, l.lastSession])).toEqual([[SQ, true, 'short'], [BP, false, 'met']])
    expect(state.summary!.lines).toEqual([
      '3 of 3 planned sessions done.',
      `Last session: ${SQ} fell short of the plan, ${BP} met the plan.`,
      'Short rest cost no reps.',
    ])
    expect(state.checkin).toMatchObject({ status: 'offered', weekStart: W0, appliesWeekStart: APPLIES })
    // Reading again does not create a second row.
    await engine.readCheckinState(ctxFor(A))
    expect(await count(`SELECT count(*) n FROM weekly_checkins WHERE user_id = $1`, [A])).toBe(1)
  })

  it('save: Heavy + a miss lowers one step through the Coach writer; Light, pain and swap write nothing', async () => {
    const { state } = await fullSave()
    const sq = liftOf(state, SQ); const bp = liftOf(state, BP)
    expect(sq).toMatchObject({ answer: 'heavy', missedRep: true, effect: 'lowered_one_step' })
    expect(sq.appliedChangeId).toBeTruthy()
    expect(bp).toMatchObject({ answer: 'light', effect: 'offered_step_up', offerStatus: 'open', appliedChangeId: null })
    expect(await pref(SQ)).toMatchObject({ next_load_step: 'lighter', source: 'checkin', deleted_at: null })
    // Nothing applied without its tap: one change (the lowering), no step up, no injury, no swap.
    expect((await coachChanges()).map(c => c.domain)).toEqual(['lift_preference'])
    expect(await pref(BP)).toBeUndefined()
    expect(await count(`SELECT count(*) n FROM injuries WHERE user_id = $1`, [A])).toBe(0)
    expect((await pool.query(`SELECT exercise_name FROM session_exercises WHERE id = $1`, [ids['a:bp']])).rows[0].exercise_name).toBe(BP)
    expect(state.checkin!.offers.map(o => [o.kind, o.status])).toEqual([['step_up', 'open'], ['pain', 'open'], ['swap', 'open']])
    // Applied as typed: Wednesday and Saturday of next week, and the 40-minute budget for that week.
    expect(await restDays()).toEqual([shiftDateStr(APPLIES, 2), shiftDateStr(APPLIES, 5)])
    expect(await slice.getCheckinSessionBudgetMin(ctxFor(A).db, A, APPLIES)).toBe(40)
    expect([...(await slice.listCheckinHeldLifts(ctxFor(A).db, A, APPLIES, [SQ, BP, ACC]))]).toEqual([SQ])
    // pain_where is stored as typed, bounded, and only on the check-in.
    expect(state.checkin!.pain).toMatchObject({ exerciseName: BP, where: 'front of the shoulder' })
  })

  it('Heavy without a miss holds, by itself, with no write anywhere else', async () => {
    const { state } = await fullSave({ lifts: [{ sessionExerciseId: ids['a:bp'], answer: 'heavy' }], pain: false, swap: null, daysOff: null, shorterSessionMin: null })
    expect(liftOf(state, BP)).toMatchObject({ effect: 'held', appliedChangeId: null })
    expect(await coachChanges()).toEqual([])
    expect([...(await slice.listCheckinHeldLifts(ctxFor(A).db, A, APPLIES, [SQ, BP]))]).toEqual([BP])
    // Undo of a hold: the lift reads as not held.
    await engine.undoCheckinEffect(ctxFor(A), state.checkin!.id, { kind: 'lift', liftId: liftOf(state, BP).liftId })
    expect([...(await slice.listCheckinHeldLifts(ctxFor(A).db, A, APPLIES, [SQ, BP]))]).toEqual([])
  })

  it('redo: the same row, never two lowerings; a lowering no longer called for is undone', async () => {
    const first = await fullSave()
    const second = await fullSave()
    expect(second.state.checkin!.id).toBe(first.state.checkin!.id)
    expect(liftOf(second.state, SQ).appliedChangeId).toBe(liftOf(first.state, SQ).appliedChangeId)
    expect((await coachChanges()).filter(c => !c.undone_at)).toHaveLength(1)
    expect(await count(`SELECT count(*) n FROM weekly_checkin_exercises WHERE user_id = $1`, [A])).toBe(2)

    const third = await fullSave({ lifts: [{ sessionExerciseId: ids['a:sq'], answer: 'about_right' }], daysOff: [3] })
    expect(liftOf(third.state, SQ)).toMatchObject({ effect: 'none', appliedChangeId: null })
    expect((await coachChanges()).every(c => c.undone_at)).toBe(true)
    expect(await pref(SQ)).toMatchObject({ next_load_step: null }) // the writer's undo: no row before → a tombstone
    // BP is no longer answered: its row is tombstoned, not deleted. Saturday is withdrawn.
    expect(await count(`SELECT count(*) n FROM weekly_checkin_exercises WHERE user_id = $1 AND deleted_at IS NOT NULL`, [A])).toBe(1)
    expect(await restDays()).toEqual([shiftDateStr(APPLIES, 2)])
  })

  it('redo after a workout has started since the lowering: it is kept, and not doubled', async () => {
    const first = await fullSave()
    await pool.query(`INSERT INTO workout_sessions (user_id, session_name, started_at) VALUES ($1,'Later',now() + interval '1 minute')`, [A])
    const second = await fullSave({ lifts: [{ sessionExerciseId: ids['a:sq'], answer: 'about_right' }] })
    expect(second.kept.map(k => [k.exerciseName, k.liftId])).toEqual([[SQ, liftOf(second.state, SQ).liftId]])
    expect(liftOf(second.state, SQ)).toMatchObject({ effect: 'lowered_one_step', appliedChangeId: liftOf(first.state, SQ).appliedChangeId })
    expect((await coachChanges()).filter(c => !c.undone_at)).toHaveLength(1)
    await expect(engine.undoCheckinEffect(ctxFor(A), first.state.checkin!.id, { kind: 'lift', liftId: liftOf(first.state, SQ).liftId }))
      .rejects.toMatchObject({ status: 409, code: 'cannot_undo' })
  })

  it('undo of the lowering restores the preference exactly, and leaves the Heavy answer\'s hold (live)', async () => {
    const { state } = await fullSave()
    const after = await engine.undoCheckinEffect(ctxFor(A), state.checkin!.id, { kind: 'lift', liftId: liftOf(state, SQ).liftId })
    expect(liftOf(after, SQ)).toMatchObject({ effect: 'held', appliedChangeId: null, holdLive: true })
    expect(await pref(SQ)).toMatchObject({ next_load_step: null })
    expect((await coachChanges())[0].undone_at).not.toBeNull()
  })

  it('Light: decline writes nothing; accept steps up through the same writer; undo puts it back and reopens the offer', async () => {
    const { state } = await fullSave({ lifts: [{ sessionExerciseId: ids['a:bp'], answer: 'light' }] })
    const liftId = liftOf(state, BP).liftId
    const accepted = await engine.resolveOffer(ctxFor(A), state.checkin!.id, { kind: 'step_up', liftId }, 'accept')
    expect(liftOf(accepted, BP)).toMatchObject({ offerStatus: 'accepted' })
    expect(await pref(BP)).toMatchObject({ next_load_step: 'heavier', source: 'checkin' })
    await expect(engine.resolveOffer(ctxFor(A), state.checkin!.id, { kind: 'step_up', liftId }, 'accept')).rejects.toMatchObject({ status: 409 })
    const undone = await engine.undoCheckinEffect(ctxFor(A), state.checkin!.id, { kind: 'lift', liftId })
    expect(liftOf(undone, BP)).toMatchObject({ offerStatus: 'open', appliedChangeId: null })
    expect(await pref(BP)).toMatchObject({ next_load_step: null })
    const declined = await engine.resolveOffer(ctxFor(A), state.checkin!.id, { kind: 'step_up', liftId }, 'decline')
    expect(liftOf(declined, BP)).toMatchObject({ offerStatus: 'declined' })
    expect((await coachChanges()).filter(c => !c.undone_at)).toHaveLength(0)
    // A redo with the same answer keeps the decline.
    const redo = await fullSave({ lifts: [{ sessionExerciseId: ids['a:bp'], answer: 'light' }] })
    expect(liftOf(redo.state, BP)).toMatchObject({ offerStatus: 'declined' })
  })

  it('pain: accept logs an injury through the Coach writer (this user\'s, where it hurt as its note); undo removes it', async () => {
    const { state } = await fullSave()
    const offer = state.checkin!.offers.find(o => o.kind === 'pain')!
    expect(offer).toMatchObject({ muscles: ['chest'] })
    await expect(engine.resolveOffer(ctxFor(A), state.checkin!.id, { kind: 'pain', muscleName: 'biceps' }, 'accept')).rejects.toMatchObject({ status: 400 })
    const accepted = await engine.resolveOffer(ctxFor(A), state.checkin!.id, { kind: 'pain' }, 'accept')
    const injury = (await pool.query(`SELECT id, user_id, muscle_name, notes, deleted_at FROM injuries WHERE user_id = $1`, [A])).rows
    expect(injury).toHaveLength(1)
    expect(injury[0]).toMatchObject({ muscle_name: 'chest', notes: 'front of the shoulder', deleted_at: null })
    expect(accepted.checkin!.offers.find(o => o.kind === 'pain')).toMatchObject({ status: 'accepted', injuryId: injury[0].id })
    // Changing the pain answer while the injury stands is refused until it is undone.
    await expect(fullSave({ pain: false })).rejects.toMatchObject({ status: 409, code: 'undo_first' })
    const undone = await engine.undoCheckinEffect(ctxFor(A), state.checkin!.id, { kind: 'pain' })
    expect(undone.checkin!.offers.find(o => o.kind === 'pain')).toMatchObject({ status: 'open', injuryId: null })
    expect((await pool.query(`SELECT deleted_at FROM injuries WHERE id = $1`, [injury[0].id])).rows[0].deleted_at).not.toBeNull()
    await fullSave({ pain: false })
  })

  // #4452: the list's word for `core` is `abs`, which filters none of those exercises, and it has none for
  // `abductors`. Both keep the library's name. A main muscle no area can be made from is not offered.
  it.each([['core'], ['abductors']])('pain: a lift whose main muscle is %s is offered and stored under that name', async muscle => {
    const set = (muscles: string[]) => pool.query(`UPDATE exercise_library SET muscles = $2::jsonb WHERE name = $1`,
      [BP, JSON.stringify(muscles.map(m => ({ muscle: m, role: 'main' })))])
    await set([muscle, 'cardio'])
    try {
      const { state } = await fullSave()
      expect(state.checkin!.offers.find(o => o.kind === 'pain')).toMatchObject({ muscles: [muscle] })
      await engine.resolveOffer(ctxFor(A), state.checkin!.id, { kind: 'pain' }, 'accept')
      expect((await pool.query(`SELECT muscle_name FROM injuries WHERE user_id = $1`, [A])).rows).toEqual([{ muscle_name: muscle }])
    } finally {
      await set(['chest'])
    }
  })

  // #4411: the person already has an active injury for the muscle the offer names.
  it('pain: an active injury that already matches the offer is accepted as logged, with no write and no history row; undo leaves it', async () => {
    await pool.query(`INSERT INTO injuries (user_id, muscle_name, severity, started_date) VALUES ($1,'Chest ','moderate',$2)`, [A, APPLIES])
    const { state } = await fullSave()
    const before = (await coachChanges()).length
    const accepted = await engine.resolveOffer(ctxFor(A), state.checkin!.id, { kind: 'pain' }, 'accept')
    const injuries = (await pool.query(`SELECT id, severity, updated_at FROM injuries WHERE user_id = $1`, [A])).rows
    expect(injuries).toHaveLength(1)
    expect(accepted.checkin!.offers.find(o => o.kind === 'pain')).toMatchObject({ status: 'accepted', injuryId: injuries[0].id })
    expect((await coachChanges()).length, 'no history row').toBe(before)
    const undone = await engine.undoCheckinEffect(ctxFor(A), state.checkin!.id, { kind: 'pain' })
    expect(undone.checkin!.offers.find(o => o.kind === 'pain')).toMatchObject({ status: 'open' })
    expect((await pool.query(`SELECT deleted_at FROM injuries WHERE id = $1`, [injuries[0].id])).rows[0].deleted_at, 'the person\'s own injury stays').toBeNull()
  })

  // #4420: an area typed with other whitespace around it is the same area (the match was spaces-only before).
  it('pain: an active injury stored with a tab after the area is the same area, so the offer is accepted as logged', async () => {
    await pool.query(`INSERT INTO injuries (user_id, muscle_name, severity, started_date) VALUES ($1,E'Chest\\t','moderate',$2)`, [A, APPLIES])
    const { state } = await fullSave()
    const before = (await coachChanges()).length
    const accepted = await engine.resolveOffer(ctxFor(A), state.checkin!.id, { kind: 'pain' }, 'accept')
    const injuries = (await pool.query(`SELECT id FROM injuries WHERE user_id = $1`, [A])).rows
    expect(injuries).toHaveLength(1)
    expect(accepted.checkin!.offers.find(o => o.kind === 'pain')).toMatchObject({ status: 'accepted', injuryId: injuries[0].id })
    expect((await coachChanges()).length, 'no history row').toBe(before)
  })

  it('pain: with two active injuries for the muscle, the offer settles against the most recently updated one', async () => {
    await pool.query(`INSERT INTO injuries (user_id, muscle_name, severity, started_date, updated_at) VALUES ($1,'Chest','mild',$2, now() - interval '3 days')`, [A, APPLIES])
    const newer = (await pool.query(`INSERT INTO injuries (user_id, muscle_name, severity, started_date, updated_at) VALUES ($1,'chest','moderate',$2, now()) RETURNING id`, [A, APPLIES])).rows[0].id as string
    const { state } = await fullSave()
    const accepted = await engine.resolveOffer(ctxFor(A), state.checkin!.id, { kind: 'pain' }, 'accept')
    expect(accepted.checkin!.offers.find(o => o.kind === 'pain')).toMatchObject({ status: 'accepted', injuryId: newer })
  })

  it('pain: an active injury that differs from the offer is updated through the Coach writer, as before', async () => {
    await pool.query(`INSERT INTO injuries (user_id, muscle_name, severity, started_date) VALUES ($1,'chest','mild',$2)`, [A, APPLIES])
    const { state } = await fullSave()
    const before = (await coachChanges()).length
    const accepted = await engine.resolveOffer(ctxFor(A), state.checkin!.id, { kind: 'pain', severity: 'severe' }, 'accept')
    const injuries = (await pool.query(`SELECT id, severity FROM injuries WHERE user_id = $1`, [A])).rows
    expect(injuries).toEqual([expect.objectContaining({ severity: 'severe' })])
    expect(accepted.checkin!.offers.find(o => o.kind === 'pain')).toMatchObject({ status: 'accepted', injuryId: injuries[0].id })
    expect((await coachChanges()).length).toBe(before + 1)
  })

  it.each([['logged'], ['updated']])('#5122: pain: an injury Coach %s and the person then deleted does not leave the check-in stuck', async how => {
    if (how === 'updated') await pool.query(`INSERT INTO injuries (user_id, muscle_name, severity, started_date) VALUES ($1,'chest','mild',$2)`, [A, W0])
    const { state } = await fullSave()
    await engine.resolveOffer(ctxFor(A), state.checkin!.id, { kind: 'pain', ...(how === 'updated' ? { severity: 'severe' as const } : {}) }, 'accept')
    await pool.query(`UPDATE injuries SET deleted_at = now(), updated_at = now() WHERE user_id = $1`, [A])
    const before = (await pool.query(`SELECT * FROM injuries WHERE user_id = $1`, [A])).rows
    const undone = await engine.undoCheckinEffect(ctxFor(A), state.checkin!.id, { kind: 'pain' })
    expect(undone.checkin!.offers.find(o => o.kind === 'pain')).toMatchObject({ status: 'open', injuryId: null })
    await fullSave({ pain: false })
    expect((await pool.query(`SELECT * FROM injuries WHERE user_id = $1`, [A])).rows).toEqual(before)
  })

  const workoutSince = () => pool.query(
    `INSERT INTO workout_sessions (user_id, session_name, started_at) VALUES ($1,'Later',now() + interval '1 minute')`, [A])
  const injuries = async () => (await pool.query(`SELECT * FROM injuries WHERE user_id = $1`, [A])).rows
  const acceptedPain = async (how: 'logged' | 'updated' | 'matched') => {
    if (how !== 'logged') await pool.query(`INSERT INTO injuries (user_id, muscle_name, severity, started_date) VALUES ($1,'chest',$2,$3)`, [A, how === 'matched' ? 'moderate' : 'mild', W0])
    const { state } = await fullSave()
    await engine.resolveOffer(ctxFor(A), state.checkin!.id, { kind: 'pain', ...(how === 'updated' ? { severity: 'severe' as const } : {}) }, 'accept')
    return state.checkin!.id
  }
  const painOffer = (state: Awaited<ReturnType<typeof engine.readCheckinState>>) => state.checkin!.offers.find(o => o.kind === 'pain')

  it.each([['logged'], ['updated']] as const)('#5142: pain: a deleted injury (%s) is undone even after a workout', async how => {
    const id = await acceptedPain(how)
    await pool.query(`UPDATE injuries SET deleted_at = now(), updated_at = now() WHERE user_id = $1`, [A])
    await workoutSince()
    const before = await injuries()
    const undone = await engine.undoCheckinEffect(ctxFor(A), id, { kind: 'pain' })
    expect(painOffer(undone)).toMatchObject({ status: 'open', injuryId: null })
    expect(await injuries()).toEqual(before)
  })

  it.each([
    ['logged', false], ['logged', true], ['updated', true], ['matched', true],
  ] as const)('#5142: pain: with the injury (%s) deleted, the answer changes by saving (workout since: %s)', async (how, trained) => {
    await acceptedPain(how)
    await pool.query(`UPDATE injuries SET deleted_at = now(), updated_at = now() WHERE user_id = $1`, [A])
    if (trained) await workoutSince()
    const before = await injuries()
    const { state } = await fullSave({ pain: false })
    expect(state.checkin!.pain).toBe(false)
    expect(painOffer(state)).toBeUndefined()
    expect(await injuries()).toEqual(before)
  })

  it.each([['live'], ['recovered']])('#5142: pain: a %s injury still stays after a workout', async status => {
    const id = await acceptedPain('logged')
    if (status === 'recovered') await pool.query(`UPDATE injuries SET resolved_date = $2 WHERE user_id = $1`, [A, APPLIES])
    await workoutSince()
    const before = await injuries()
    await expect(engine.undoCheckinEffect(ctxFor(A), id, { kind: 'pain' }))
      .rejects.toMatchObject({ status: 409, code: 'cannot_undo', message: "You've trained since this change, so it stays." })
    await expect(fullSave({ pain: false })).rejects.toMatchObject({ status: 409, code: 'undo_first' })
    expect(await injuries()).toEqual(before)
  })

  // #5144: the ways the swapped slot can be deleted.
  const DELETIONS: Record<string, () => Promise<unknown>> = {
    'the slot tombstoned': () => pool.query(`UPDATE session_exercises SET deleted_at = now() WHERE id = $1`, [ids['a:bp']]),
    'the slot removed outright': () => pool.query(`DELETE FROM session_exercises WHERE id = $1`, [ids['a:bp']]),
    'its session deleted': () => pool.query(`UPDATE program_sessions SET deleted_at = now() WHERE id = $1`, [ids['a:session']]),
    'its program deleted': () => pool.query(`UPDATE programs SET deleted_at = now() WHERE id = $1`, [ids['a:program']]),
  }
  const acceptedSwap = async () => {
    const { state } = await fullSave()
    await engine.resolveOffer(ctxFor(A), state.checkin!.id, { kind: 'swap', toExerciseId: ids[`lib:${ALT}`] }, 'accept')
    return state.checkin!.id
  }
  /** Everything a swap undo could write: the slot, its session and its program. */
  const swapRows = async () => Promise.all(([['session_exercises', 'a:bp'], ['program_sessions', 'a:session'], ['programs', 'a:program']] as const)
    .map(async ([table, key]) => (await pool.query(`SELECT * FROM ${table} WHERE id = $1`, [ids[key]])).rows[0] ?? null))
  const swapOfferOf = (state: Awaited<ReturnType<typeof engine.readCheckinState>>) => state.checkin!.offers.find(o => o.kind === 'swap')

  it.each(Object.keys(DELETIONS).flatMap(how => [[how, false], [how, true]] as const))(
    '#5144: swap: with %s the swap is undone, writing nothing into it (workout since: %s)', async (how, trained) => {
      const id = await acceptedSwap()
      await DELETIONS[how]()
      if (trained) await workoutSince()
      const before = await swapRows()
      // A deleted program leaves no week to read, so the answer is checked in the row, not in the state.
      await engine.undoCheckinEffect(ctxFor(A), id, { kind: 'swap' })
      expect((await pool.query(`SELECT swap_offer_status, swap_change_id FROM weekly_checkins WHERE id = $1`, [id])).rows[0])
        .toEqual({ swap_offer_status: 'open', swap_change_id: null })
      expect(await swapRows()).toEqual(before)
    })

  // A deleted program or session takes the other lifts with it, so only a deleted slot is saved over here.
  it.each(['the slot tombstoned', 'the slot removed outright'].flatMap(how => [[how, false], [how, true]] as const))(
    '#5144: swap: with %s the answer changes by saving (workout since: %s)', async (how, trained) => {
      await acceptedSwap()
      await DELETIONS[how]()
      if (trained) await workoutSince()
      const before = await swapRows()
      const { state } = await fullSave({ lifts: [{ sessionExerciseId: ids['a:sq'], answer: 'heavy' }], pain: false, swap: null })
      expect(state.checkin!.swap).toBeNull()
      expect(swapOfferOf(state)).toBeUndefined()
      expect(await swapRows()).toEqual(before)
    })

  it('#5144: swap: a slot that now belongs to another account\'s program stays refused', async () => {
    const id = await acceptedSwap()
    await pool.query(`UPDATE session_exercises SET session_id = $2, position = 9 WHERE id = $1`, [ids['a:bp'], ids['b:session']])
    const before = await swapRows()
    for (const deleted of [false, true]) {
      if (deleted) await pool.query(`UPDATE session_exercises SET deleted_at = now() WHERE id = $1`, [ids['a:bp']])
      await expect(engine.undoCheckinEffect(ctxFor(A), id, { kind: 'swap' })).rejects.toMatchObject({ status: 409, code: 'cannot_undo' })
      await expect(fullSave({ lifts: [{ sessionExerciseId: ids['a:sq'], answer: 'heavy' }], pain: false, swap: null }))
        .rejects.toMatchObject({ status: 409, code: 'undo_first' })
    }
    expect((await swapRows())[0]).toMatchObject({ session_id: before[0].session_id, exercise_name: ALT })
  })

  it('#5144: swap: a live slot still stays after a workout', async () => {
    const id = await acceptedSwap()
    await workoutSince()
    await expect(engine.undoCheckinEffect(ctxFor(A), id, { kind: 'swap' }))
      .rejects.toMatchObject({ status: 409, code: 'cannot_undo', message: "You've trained since this change, so it stays." })
    await expect(fullSave({ swap: null })).rejects.toMatchObject({ status: 409, code: 'undo_first' })
  })

  // #5148: a lowered lift whose preference row was cleared (tombstoned) since.
  const NOT_IN_EFFECT = 'This change is no longer the one in effect.'
  const lowered = async () => {
    const { state } = await fullSave()
    return { id: state.checkin!.id, liftId: liftOf(state, SQ).liftId }
  }
  const prefRow = async () => (await pool.query(`SELECT * FROM exercise_preferences WHERE user_id = $1 AND exercise_name = $2`, [A, SQ])).rows[0]
  const clearPref = () => pool.query(
    `UPDATE exercise_preferences SET next_load_step = NULL, one_shot_set_at = NULL, deleted_at = now(), updated_at = now()
     WHERE user_id = $1 AND exercise_name = $2`, [A, SQ])
  const resaveSquat = (answer: 'about_right' | null) => fullSave({
    lifts: [...(answer ? [{ sessionExerciseId: ids['a:sq'], answer }] : []), { sessionExerciseId: ids['a:bp'], answer: 'light' as const }],
  })

  it.each([[false, 'about_right'], [true, 'about_right'], [false, null], [true, null]] as const)(
    '#5148: with the preference cleared, saving settles the lowering (workout since: %s, new answer: %s)', async (trained, answer) => {
      await lowered()
      await clearPref()
      if (trained) await workoutSince()
      const before = await prefRow()
      const saved = await resaveSquat(answer)
      expect(saved.kept).toEqual([])
      const sq = saved.state.checkin!.lifts.find(l => l.exerciseName === SQ)
      if (answer) expect(sq).toMatchObject({ effect: 'none', appliedChangeId: null })
      else expect(sq).toBeUndefined()
      expect(await prefRow()).toEqual(before)
    })

  /** What the plan is told about the lift for the week the check-in applies to. */
  const planHolds = async () => {
    const week = (await pool.query(`SELECT to_char(applies_week_start, 'YYYY-MM-DD') AS d FROM weekly_checkins WHERE user_id = $1`, [A])).rows[0].d
    return (await ctxFor(A).repo.listExercisePreferences(A, [SQ], { checkinWeekStart: week })).get(SQ)?.checkinHeld === true
  }

  it.each([[false], [true]])('#5148: with the preference cleared, the card says the lift is held, as the plan holds it, and Undo takes the hold off (workout since: %s)', async trained => {
    const { id, liftId } = await lowered()
    await clearPref()
    if (trained) await workoutSince()
    expect(liftOf(await engine.readCheckinState(ctxFor(A)), SQ))
      .toMatchObject({ effect: 'held', holdLive: true, capped: true, appliedChangeId: null, offerStatus: null })
    expect(await planHolds()).toBe(true)

    const before = await prefRow()
    const changes = await coachChanges()
    const undone = await engine.undoCheckinEffect(ctxFor(A), id, { kind: 'lift', liftId })
    expect(liftOf(undone, SQ)).toMatchObject({ effect: 'none', holdLive: null, appliedChangeId: null })
    expect(await planHolds()).toBe(false)
    expect(await prefRow()).toEqual(before)
    expect(await coachChanges()).toEqual(changes)
    // The same answer again does not bring back what was just taken off.
    expect(liftOf((await fullSave()).state, SQ)).toMatchObject({ effect: 'none', appliedChangeId: null })
    expect(await planHolds()).toBe(false)
  })

  it('#5148: a cleared lowering of a lift the plan does not hold reads as not applied', async () => {
    await lowered()
    await clearPref()
    await pool.query(`UPDATE workout_sessions SET deleted_at = now() WHERE user_id = $1`, [A])
    expect(liftOf(await engine.readCheckinState(ctxFor(A)), SQ))
      .toMatchObject({ effect: 'none', holdLive: null, capped: null, appliedChangeId: null })
  })

  // #5165: the card reads the whole library, so one row anywhere in it with a muscle that has no name stopped it.
  it('a library row whose muscle has no name does not stop the card from opening', async () => {
    await fullSave()
    const bad = 'Checkin Nameless 5165'
    await pool.query(`INSERT INTO exercise_library (name, muscles) VALUES ($1, '[{"role":"main"},{"other":1}]'::jsonb) ON CONFLICT (name) DO NOTHING`, [bad])
    try {
      const offers = (await engine.readCheckinState(ctxFor(A))).checkin!.offers
      expect(offers.find(o => o.kind === 'pain')).toMatchObject({ status: 'open', muscles: ['chest'] })
      const swap = offers.find(o => o.kind === 'swap')
      expect(swap?.kind === 'swap' && swap.alternatives.map(a => a.name)).toContain(ALT)
    } finally {
      await pool.query(`DELETE FROM exercise_library WHERE name = $1`, [bad])
    }
  })

  const BP_PREF = `SELECT * FROM exercise_preferences WHERE user_id = $1 AND exercise_name = $2`

  // Not gone: changed to something else, or its one-off used up (the columns emptied, the row live). #5160: the
  // card stops claiming the lowering; the plan's hold and the preference are left exactly as they are.
  const REPLACED = [
    ['changed to something else', `next_load_step = 'heavier'`],
    ['used up', `next_load_step = NULL, one_shot_set_at = NULL`],
    ['expired', `one_shot_set_at = now() - interval '30 days'`],
  ] as const
  const replacePref = (set: string, name = SQ) =>
    pool.query(`UPDATE exercise_preferences SET ${set} WHERE user_id = $1 AND exercise_name = $2`, [A, name])
  /** The stored check-in rows the plan's hold reads. */
  const liftRows = async () => (await pool.query(`SELECT * FROM weekly_checkin_exercises WHERE user_id = $1 ORDER BY exercise_name`, [A])).rows

  it.each(REPLACED)('#5160: a preference %s: the plan still holds, and reading the card writes nothing', async (_n, set) => {
    await lowered()
    await replacePref(set)
    await planHolds() // the plan's read clears an expired one-off first, as it always has
    const before = [await prefRow(), await liftRows(), await coachChanges()]
    await engine.readCheckinState(ctxFor(A))
    expect(await planHolds()).toBe(true)
    expect([await prefRow(), await liftRows(), await coachChanges()]).toEqual(before)
  })

  it.each(REPLACED)('#5160: a preference %s: the card says the lift is held, and Undo takes only the hold off', async (_n, set) => {
    const { id, liftId } = await lowered()
    await replacePref(set)
    expect(liftOf(await engine.readCheckinState(ctxFor(A)), SQ))
      .toMatchObject({ effect: 'held', holdLive: true, capped: true, appliedChangeId: null, offerStatus: null })

    const before = await prefRow()
    const changes = await coachChanges()
    const undone = await engine.undoCheckinEffect(ctxFor(A), id, { kind: 'lift', liftId })
    expect(liftOf(undone, SQ)).toMatchObject({ effect: 'none', holdLive: null, appliedChangeId: null })
    expect(await planHolds()).toBe(false)
    expect(await prefRow()).toEqual(before)
    expect(await coachChanges()).toEqual(changes)
  })

  it.each(REPLACED)('#5160: a preference %s is not written over by saving the same answer again', async (_n, set) => {
    await lowered()
    await replacePref(set)
    await planHolds() // the plan's read clears an expired one-off first, as it always has
    const before = await prefRow()
    const changes = await coachChanges()
    const saved = await fullSave()
    expect(await prefRow()).toEqual(before)
    expect(await coachChanges()).toEqual(changes)
    expect(saved.kept).toEqual([])
    expect(liftOf(saved.state, SQ)).toMatchObject({ effect: 'held', appliedChangeId: null })
    expect(await planHolds()).toBe(true)
  })

  it('#5160: a preference changed elsewhere with the step still set reads as before', async () => {
    await lowered()
    await replacePref('rest_sec = 200')
    expect(liftOf(await engine.readCheckinState(ctxFor(A)), SQ))
      .toMatchObject({ effect: 'lowered_one_step', appliedChangeId: expect.any(String) })
  })

  it('#5160: a replaced lowering of a lift the plan does not hold reads as no change', async () => {
    await lowered()
    await replacePref(`next_load_step = 'heavier'`)
    await pool.query(`UPDATE workout_sessions SET deleted_at = now() WHERE user_id = $1`, [A])
    expect(liftOf(await engine.readCheckinState(ctxFor(A)), SQ))
      .toMatchObject({ effect: 'none', holdLive: null, capped: null, appliedChangeId: null })
  })

  // A save that changes the answer after a workout keeps the stored row, as before; only what it reads as moved.
  it.each(REPLACED)('#5148: a preference %s is kept as before by a changed answer', async (_n, set) => {
    await lowered()
    await replacePref(set)
    await planHolds() // the plan's read clears an expired one-off first, as it always has
    await workoutSince()
    const before = await prefRow()
    const saved = await resaveSquat('about_right')
    expect(saved.kept).toEqual([{ liftId: liftOf(saved.state, SQ).liftId, exerciseName: SQ, detail: "You've trained since this change, so it stays." }])
    expect((await liftRows()).find(r => r.exercise_name === SQ)).toMatchObject({ effect: 'lowered_one_step' })
    expect(await prefRow()).toEqual(before)
  })

  it.each(REPLACED)('#5160: an accepted step up whose preference was %s is not shown as applied, and is not applied again', async (_n, set) => {
    const { state } = await fullSave()
    const id = state.checkin!.id
    await engine.resolveOffer(ctxFor(A), id, { kind: 'step_up', liftId: liftOf(state, BP).liftId }, 'accept')
    await replacePref(set.replace(`'heavier'`, `'lighter'`), BP)
    const shown = await engine.readCheckinState(ctxFor(A))
    expect(liftOf(shown, BP)).toMatchObject({ effect: 'none', offerStatus: null, appliedChangeId: null })
    expect(shown.checkin!.offers.filter(o => o.kind === 'step_up')).toEqual([])
    const before = [(await pool.query(BP_PREF, [A, BP])).rows[0], await coachChanges()]
    await fullSave()
    expect([(await pool.query(BP_PREF, [A, BP])).rows[0], await coachChanges()]).toEqual(before)
  })

  // #5163: the lift was already one step lighter, so the save wrote nothing and the row has no change id.
  const foundLighter = async () => {
    await pool.query(
      `INSERT INTO exercise_preferences (user_id, exercise_name, exercise_id, next_load_step, one_shot_set_at, source)
       VALUES ($1,$2,$3,'lighter',now(),'coach')`, [A, SQ, ids[`lib:${SQ}`]])
    const { state } = await fullSave()
    expect(liftOf(state, SQ)).toMatchObject({ effect: 'lowered_one_step', appliedChangeId: null })
    return { id: state.checkin!.id, liftId: liftOf(state, SQ).liftId }
  }
  const MOVED = [...REPLACED, ['left with only a rest time', `next_load_step = NULL, one_shot_set_at = NULL, rest_sec = 200`]] as const

  it.each(MOVED)('#5163: already lighter, then %s: the card says held, and the same answer writes nothing', async (_n, set) => {
    await foundLighter()
    await replacePref(set)
    await planHolds() // the plan's read clears an expired one-off first, as it always has
    const before = await prefRow()
    const changes = await coachChanges()
    expect(liftOf(await engine.readCheckinState(ctxFor(A)), SQ)).toMatchObject({ effect: 'held', holdLive: true, appliedChangeId: null })
    // Twice: the first save must not make the second one forget.
    for (let n = 0; n < 2; n++) {
      const saved = await fullSave()
      expect(liftOf(saved.state, SQ)).toMatchObject({ effect: 'held', appliedChangeId: null })
      expect([await prefRow(), await coachChanges()]).toEqual([before, changes])
    }
    expect(await planHolds()).toBe(true)
  })

  it.each(MOVED)('#5163: already lighter, then %s: Undo takes only the hold off', async (_n, set) => {
    const { id, liftId } = await foundLighter()
    await replacePref(set)
    await planHolds() // the plan's read clears an expired one-off first, as it always has
    const before = await prefRow()
    const undone = await engine.undoCheckinEffect(ctxFor(A), id, { kind: 'lift', liftId })
    expect(liftOf(undone, SQ)).toMatchObject({ effect: 'none', holdLive: null, appliedChangeId: null })
    expect(await planHolds()).toBe(false)
    expect(await prefRow()).toEqual(before)
  })

  const removed = () => replacePref('next_load_step = NULL, one_shot_set_at = NULL, deleted_at = now()')
  const setAgain = () => replacePref(`next_load_step = 'lighter', one_shot_set_at = now(), deleted_at = NULL`)

  it.each([['unchanged', async () => {}], ['removed and set again', async () => { await removed(); await setAgain() }]] as const)(
    '#5163: already lighter, %s: still reads as lowered, and the same answer writes nothing', async (_n, change) => {
      await foundLighter()
      await change()
      const before = await prefRow()
      expect(liftOf(await engine.readCheckinState(ctxFor(A)), SQ)).toMatchObject({ effect: 'lowered_one_step' })
      expect(liftOf((await fullSave()).state, SQ)).toMatchObject({ effect: 'lowered_one_step', appliedChangeId: null })
      expect(await prefRow()).toEqual(before)
      expect(await coachChanges()).toEqual([])
    })

  it('#5163: already lighter, then removed: the same answer lowers as a first save does (#5148)', async () => {
    await foundLighter()
    await removed()
    expect(liftOf(await engine.readCheckinState(ctxFor(A)), SQ)).toMatchObject({ effect: 'held' })
    expect(liftOf((await fullSave()).state, SQ)).toMatchObject({ effect: 'lowered_one_step', appliedChangeId: expect.any(String) })
    expect(await prefRow()).toMatchObject({ next_load_step: 'lighter', deleted_at: null })
  })

  it.each([...MOVED.map(([n, set]) => [n, () => replacePref(set)] as const),
    ['unchanged', async () => {}] as const, ['removed', removed] as const])(
    '#5163: already lighter, then %s: a changed answer writes nothing, and changing back asks again', async (_n, change) => {
      await foundLighter()
      await change()
      await planHolds()
      const before = await prefRow()
      const changed = await resaveSquat('about_right')
      expect(liftOf(changed.state, SQ)).toMatchObject({ effect: 'none', appliedChangeId: null })
      expect([await prefRow(), await coachChanges()]).toEqual([before, []])
      expect(liftOf((await fullSave()).state, SQ)).toMatchObject({ effect: 'lowered_one_step' })
      expect(await prefRow()).toMatchObject({ next_load_step: 'lighter', deleted_at: null })
    })

  it.each(MOVED)('#5163: already lighter, lowering undone, then %s: the same answer writes nothing', async (_n, set) => {
    const { id, liftId } = await foundLighter()
    await engine.undoCheckinEffect(ctxFor(A), id, { kind: 'lift', liftId })
    await replacePref(`${set}, updated_at = now()`) // as every writer of a preference stamps it
    await planHolds() // the plan's read clears an expired one-off first, as it always has
    const before = await prefRow()
    for (let n = 0; n < 2; n++) {
      expect(liftOf((await fullSave()).state, SQ)).toMatchObject({ effect: 'held', appliedChangeId: null })
      expect([await prefRow(), await coachChanges()]).toEqual([before, []])
    }
  })

  it('#5163: already lighter, lowering undone, preference unchanged: the same answer reads as before and writes nothing', async () => {
    const { id, liftId } = await foundLighter()
    await engine.undoCheckinEffect(ctxFor(A), id, { kind: 'lift', liftId })
    const before = await prefRow()
    expect(liftOf((await fullSave()).state, SQ)).toMatchObject({ effect: 'lowered_one_step', appliedChangeId: null })
    expect([await prefRow(), await coachChanges()]).toEqual([before, []])
  })

  // A rename moves the preference to the new name; the check-in row keeps the old one.
  const RENAMED = 'Checkin Squat 3890 Renamed'
  const renamed = async () => {
    await pool.query(`UPDATE exercise_library SET created_by = $1 WHERE name = $2`, [A, SQ])
    await ctxFor(A).repo.renameExercise(A, ids[`lib:${SQ}`], RENAMED)
  }

  it.each([['unchanged', false], ['changed to heavier', true]] as const)(
    '#5163: already lighter, the lift renamed, preference %s: read by the lift, not the old name', async (_n, moved) => {
      await foundLighter()
      await renamed()
      if (moved) await replacePref(`next_load_step = 'heavier'`, RENAMED)
      else expect(liftOf(await engine.readCheckinState(ctxFor(A)), SQ)).toMatchObject({ effect: 'lowered_one_step' })
      const saved = await fullSave()
      expect(await pref(RENAMED)).toMatchObject({ next_load_step: moved ? 'heavier' : 'lighter', source: 'coach' })
      expect(await coachChanges()).toEqual([])
      expect((await liftRows()).find(r => r.exercise_id === ids[`lib:${SQ}`])).toMatchObject({ effect: 'lowered_one_step' })
      if (!moved) expect(liftOf(saved.state, RENAMED)).toMatchObject({ effect: 'lowered_one_step', appliedChangeId: null })
    })

  it('#5163: already lighter, lowering undone, the lift renamed and changed: the same answer writes nothing', async () => {
    const { id, liftId } = await foundLighter()
    await engine.undoCheckinEffect(ctxFor(A), id, { kind: 'lift', liftId })
    await renamed()
    await replacePref(`next_load_step = 'heavier', updated_at = now()`, RENAMED)
    await fullSave()
    expect(await pref(RENAMED)).toMatchObject({ next_load_step: 'heavier' })
    expect(await coachChanges()).toEqual([])
  })

  // The press with a miss, already one step lighter, its swap still to be accepted.
  const pressFoundLighter = async () => {
    await pool.query(
      `UPDATE set_logs SET reps = 3 WHERE set_number = 2 AND exercise_log_id IN (
         SELECT el.id FROM exercise_logs el JOIN workout_sessions w ON w.id = el.workout_session_id
          WHERE w.user_id = $1 AND el.exercise_name = $2)`, [A, BP])
    await pool.query(
      `INSERT INTO exercise_preferences (user_id, exercise_name, exercise_id, next_load_step, one_shot_set_at, source)
       VALUES ($1,$2,$3,'lighter',now(),'coach')`, [A, BP, ids[`lib:${BP}`]])
    const save = () => fullSave({ lifts: [{ sessionExerciseId: ids['a:bp'], answer: 'heavy' }] })
    const { state } = await save()
    expect(liftOf(state, BP)).toMatchObject({ effect: 'lowered_one_step', appliedChangeId: null })
    const id = state.checkin!.id
    const swap = () => engine.resolveOffer(ctxFor(A), id, { kind: 'swap', toExerciseId: ids[`lib:${ALT}`] }, 'accept')
    const unswap = () => engine.undoCheckinEffect(ctxFor(A), id, { kind: 'swap' })
    return { save, swap, unswap }
  }
  const nowHeavier = () => replacePref(`next_load_step = 'heavier', updated_at = now()`, BP)

  it.each([['after', false], ['before', true]] as const)(
    '#5163: a swap accepted, saved and undone, the preference changed %s the save: it stays', async (_n, early) => {
      const { save, swap, unswap } = await pressFoundLighter()
      if (early) await nowHeavier()
      await swap()
      expect(liftOf((await save()).state, BP)).toMatchObject({ effect: 'held' })
      await unswap()
      if (!early) await nowHeavier()
      expect(liftOf((await save()).state, BP)).toMatchObject({ effect: 'held', appliedChangeId: null })
      expect(await pref(BP)).toMatchObject({ next_load_step: 'heavier' })
    })

  it('#5163: a held lift whose preference was not written since it was first answered is still lowered', async () => {
    await pressFoundLighter()
    // Start again: the preference says heavier before the lift is first answered, and nothing lowers it yet.
    await pool.query(`DELETE FROM weekly_checkins WHERE user_id = $1`, [A])
    await nowHeavier()
    const save = (answer: 'about_right' | 'heavy') => fullSave({ lifts: [{ sessionExerciseId: ids['a:bp'], answer }] })
    await save('about_right')
    const id = (await engine.readCheckinState(ctxFor(A))).checkin!.id
    await engine.resolveOffer(ctxFor(A), id, { kind: 'swap', toExerciseId: ids[`lib:${ALT}`] }, 'accept')
    expect(liftOf((await save('heavy')).state, BP)).toMatchObject({ effect: 'held' })
    await engine.undoCheckinEffect(ctxFor(A), id, { kind: 'swap' })
    expect(liftOf((await save('heavy')).state, BP)).toMatchObject({ effect: 'lowered_one_step', appliedChangeId: expect.any(String) })
    expect(await pref(BP)).toMatchObject({ next_load_step: 'lighter' })
  })

  it('#5163: preferenceChangedSince sees only this person\'s live preference, written after the time given', async () => {
    const { preferenceChangedSince } = await import('@/lib/data/postgres/slices/exercise-preferences')
    const changed = (since: Date) => preferenceChangedSince(ctxFor(A).db, A, SQ, since)
    const hourAgo = new Date(Date.now() - 3_600_000)
    const add = (user: string) => pool.query(
      `INSERT INTO exercise_preferences (user_id, exercise_name, exercise_id, rest_sec, source) VALUES ($1,$2,$3,200,'coach')`,
      [user, SQ, ids[`lib:${SQ}`]])
    await add(B)
    expect(await changed(hourAgo)).toBe(false) // another person's
    await add(A)
    expect(await changed(hourAgo)).toBe(true)
    expect(await changed(new Date(Date.now() + 3_600_000))).toBe(false) // written before
    await replacePref('deleted_at = now()')
    expect(await changed(hourAgo)).toBe(false)
  })

  /** A Heavy with no miss, so a hold and no lowering; `missNow` then makes the last session fall short. */
  const heldPress = async () => {
    const save = () => fullSave({ lifts: [{ sessionExerciseId: ids['a:bp'], answer: 'heavy' }] })
    const missNow = () => pool.query(
      `UPDATE set_logs SET reps = 3 WHERE set_number = 2 AND exercise_log_id IN (
         SELECT el.id FROM exercise_logs el JOIN workout_sessions w ON w.id = el.workout_session_id
          WHERE w.user_id = $1 AND el.exercise_name = $2)`, [A, BP])
    return { save, missNow }
  }
  const addPref = (cols: string, values: string) => pool.query(
    `INSERT INTO exercise_preferences (user_id, exercise_name, exercise_id, source, ${cols}) VALUES ($1,$2,$3,'coach',${values})`,
    [A, BP, ids[`lib:${BP}`]])
  const bpRow = async () => (await pool.query(BP_PREF, [A, BP])).rows[0]
  const firstAnswered = async () => {
    const { save, missNow } = await heldPress()
    expect(liftOf((await save()).state, BP)).toMatchObject({ effect: 'held', missedRep: false })
    return { save, missNow }
  }

  it.each([
    ['the rest time changed', 'rest_sec', '200', null],
    ['the rep range changed', 'rep_min, rep_max', '8, 10', null],
    ['a one-off set and used up', 'rest_sec, next_load_step, one_shot_set_at', `200, 'heavier', now()`, `next_load_step = NULL, one_shot_set_at = NULL, updated_at = now()`],
    ['a one-off set and expired', 'rest_sec, next_load_step, one_shot_set_at', `200, 'heavier', now() - interval '30 days'`, null],
  ])('#5163: a hold, then %s, then a miss: the same Heavy lowers, and the other settings stay', async (_n, cols, values, then) => {
    const { save, missNow } = await firstAnswered()
    await addPref(cols, values)
    if (then) await replacePref(then, BP)
    const before = await bpRow()
    await missNow()
    expect(liftOf((await save()).state, BP)).toMatchObject({ effect: 'lowered_one_step', appliedChangeId: expect.any(String) })
    expect(await bpRow()).toMatchObject({ next_load_step: 'lighter', rest_sec: before.rest_sec, rep_min: before.rep_min, rep_max: before.rep_max })
  })

  it.each([
    ['a "heavier"', 'next_load_step, one_shot_set_at', `'heavier', now()`],
    ['a sets change', 'sets_delta, one_shot_set_at', `1, now()`],
  ])('#5163: a hold, then %s set, then a miss: the same Heavy leaves it', async (_n, cols, values) => {
    const { save, missNow } = await firstAnswered()
    await addPref(cols, values)
    const before = await bpRow()
    await missNow()
    expect(liftOf((await save()).state, BP)).toMatchObject({ missedRep: true, appliedChangeId: null })
    expect([await bpRow(), await coachChanges()]).toEqual([before, []])
  })

  it('#5163: a "heavier" set before the first answer: a miss that turns up lowers, as before', async () => {
    const { save, missNow } = await heldPress()
    await addPref('next_load_step, one_shot_set_at', `'heavier', now()`)
    await save()
    await missNow()
    expect(liftOf((await save()).state, BP)).toMatchObject({ effect: 'lowered_one_step', appliedChangeId: expect.any(String) })
    expect(await bpRow()).toMatchObject({ next_load_step: 'lighter' })
  })

  // A rename onto a name that already has this person's preference: the rename keeps that one.
  it('#5163: already lighter, renamed onto a name with its own preference: that preference stays', async () => {
    await foundLighter()
    await pool.query(
      `INSERT INTO exercise_preferences (user_id, exercise_name, rest_sec, source) VALUES ($1,$2,200,'coach')`, [A, RENAMED])
    await renamed()
    const before = await pref(RENAMED)
    await fullSave()
    expect(await pref(RENAMED)).toEqual(before)
    expect((await pool.query(`SELECT next_load_step, rest_sec FROM exercise_preferences WHERE user_id = $1 AND exercise_name = $2`, [A, RENAMED])).rows[0])
      .toEqual({ next_load_step: null, rest_sec: 200 })
    expect(await coachChanges()).toEqual([])
  })

  it('#5163: a changed preference on a swapped slot still says the lift was swapped', async () => {
    const { save, swap } = await pressFoundLighter()
    await nowHeavier()
    await swap()
    const saved = await save()
    expect(saved.notApplied).toEqual([expect.objectContaining({ exerciseName: BP, reason: 'swapped' })])
    expect(saved.state.checkin!.lifts.map(l => l.liftId)).toContain(saved.notApplied[0].liftId)
    expect(liftOf(saved.state, BP)).toMatchObject({ effect: 'held' })
  })

  // #5171: the card read a renamed lift's last bar and type by the name the check-in kept.
  const renameTo = async (from: string, to: string) => {
    await pool.query(`UPDATE exercise_library SET created_by = $1 WHERE id = $2`, [A, ids[`lib:${from}`]])
    await ctxFor(A).repo.renameExercise(A, ids[`lib:${from}`], to)
  }
  const holdPress = async () => {
    const { state } = await fullSave({ lifts: [{ sessionExerciseId: ids['a:bp'], answer: 'heavy' }], swap: null, pain: false })
    expect(liftOf(state, BP)).toMatchObject({ effect: 'held', holdLive: true })
    return state
  }
  const heldPressRow = async () => (await engine.readCheckinState(ctxFor(A))).checkin!.lifts[0]

  it('#5171: a renamed lift still reads as held, under the name it was answered with, renamed once or twice', async () => {
    await holdPress()
    for (const name of ['Checkin Press 3890 Renamed', 'Checkin Press 3890 Again']) {
      await renameTo(BP, name)
      expect(await heldPressRow()).toMatchObject({ exerciseName: BP, effect: 'held', holdLive: true, capped: true })
    }
  })

  it.each([
    ['deleted from the library', () => pool.query(`DELETE FROM exercise_library WHERE id = $1`, [ids[`lib:${BP}`]])],
    ['whose row has no library id', () => pool.query(`UPDATE weekly_checkin_exercises SET exercise_id = NULL WHERE user_id = $1`, [A])],
  ] as const)('#5171: a lift %s is read by its name', async (_n, change) => {
    await holdPress()
    await change()
    expect(await heldPressRow()).toMatchObject({ exerciseName: BP, effect: 'held', holdLive: true })
  })

  it('#5171: after a rename, a swap offer does not offer the lift itself', async () => {
    await fullSave()
    await renameTo(BP, 'Checkin Press 3890 Renamed')
    const swap = (await engine.readCheckinState(ctxFor(A))).checkin!.offers.find(o => o.kind === 'swap')!
    expect(swap.kind === 'swap' && swap.alternatives.map(a => a.exerciseId)).not.toContain(ids[`lib:${BP}`])
  })

  it('#5171: after a rename, the lift itself cannot be accepted as its own swap', async () => {
    const { state } = await fullSave()
    await renameTo(BP, 'Checkin Press 3890 Renamed')
    await expect(engine.resolveOffer(ctxFor(A), state.checkin!.id, { kind: 'swap', toExerciseId: ids[`lib:${BP}`] }, 'accept'))
      .rejects.toMatchObject({ status: 400 })
  })

  it('#5171: after a rename, a step up is accepted against the preference the lift has now', async () => {
    const { state } = await fullSave()
    await renameTo(BP, 'Checkin Press 3890 Renamed')
    await pool.query(
      `INSERT INTO exercise_preferences (user_id, exercise_name, exercise_id, next_load_step, one_shot_set_at, source)
       VALUES ($1,'Checkin Press 3890 Renamed',$2,'lighter',now(),'coach')`, [A, ids[`lib:${BP}`]])
    await engine.resolveOffer(ctxFor(A), state.checkin!.id, { kind: 'step_up', liftId: liftOf(state, BP).liftId }, 'accept')
    expect(await pref('Checkin Press 3890 Renamed')).toMatchObject({ next_load_step: 'heavier' })
  })

  const ownBoth = () => pool.query(`UPDATE exercise_library SET created_by = $1 WHERE id = ANY($2)`, [A, [ids[`lib:${SQ}`], ids[`lib:${BP}`]]])
  const rename = (from: string, to: string) => ctxFor(A).repo.renameExercise(A, ids[`lib:${from}`], to)

  it('#5183: two answered lifts that exchange names: saving again keeps the name each row was saved under', async () => {
    const first = await fullSave()
    await ownBoth()
    await rename(SQ, 'Checkin Press 3890 Again')
    await rename(BP, SQ)
    await rename(SQ, BP)
    const second = await fullSave()
    expect(second.state.checkin!.id).toBe(first.state.checkin!.id)
    const rows = await liftRows()
    expect(rows.map(r => [r.exercise_id, r.exercise_name]).sort()).toEqual([[ids[`lib:${SQ}`], SQ], [ids[`lib:${BP}`], BP]].sort())
    expect(liftOf(second.state, SQ)).toMatchObject({ answer: 'heavy', effect: 'lowered_one_step' })
    expect(liftOf(second.state, BP)).toMatchObject({ answer: 'light', effect: 'offered_step_up' })
  })

  it('#5183: a lift renamed onto the name an earlier answer was saved under is still saved', async () => {
    const only = (id: string) => fullSave({ lifts: [{ sessionExerciseId: id, answer: 'heavy' }], pain: false, swap: null })
    await only(ids['a:sq'])
    await ownBoth()
    await rename(SQ, 'Checkin Squat 3890 Renamed')
    await rename(BP, SQ)
    const { state } = await only(ids['a:bp'])
    expect(state.checkin!.lifts.map(l => [l.exerciseName, l.exerciseId])).toEqual([[SQ, ids[`lib:${BP}`]]])
    // The row no longer answered takes its lift's present name, out of the way.
    expect((await liftRows()).find(r => r.exercise_id === ids[`lib:${SQ}`])).toMatchObject({ exercise_name: 'Checkin Squat 3890 Renamed' })
  })

  it('#5163: an accepted step up on a lift already heavier stops claiming it when that changes', async () => {
    await pool.query(
      `INSERT INTO exercise_preferences (user_id, exercise_name, exercise_id, next_load_step, one_shot_set_at, source)
       VALUES ($1,$2,$3,'heavier',now(),'coach')`, [A, BP, ids[`lib:${BP}`]])
    const { state } = await fullSave()
    const taken = await engine.resolveOffer(ctxFor(A), state.checkin!.id, { kind: 'step_up', liftId: liftOf(state, BP).liftId }, 'accept')
    expect(liftOf(taken, BP)).toMatchObject({ effect: 'offered_step_up', offerStatus: 'accepted', appliedChangeId: null })
    await replacePref(`next_load_step = 'lighter'`, BP)
    expect(liftOf(await engine.readCheckinState(ctxFor(A)), BP)).toMatchObject({ effect: 'none', offerStatus: null })
  })

  it('#5148: with the preference cleared, the same answer lowers again as a first save does, once', async () => {
    await lowered()
    const first = (await coachChanges()).length
    await clearPref()
    const again = liftOf((await fullSave()).state, SQ)
    expect(again).toMatchObject({ effect: 'lowered_one_step', appliedChangeId: expect.any(String) })
    expect(await prefRow()).toMatchObject({ next_load_step: 'lighter', deleted_at: null })
    expect(await coachChanges()).toHaveLength(first + 1)
    expect(liftOf((await fullSave()).state, SQ).appliedChangeId).toBe(again.appliedChangeId)
    expect(await coachChanges()).toHaveLength(first + 1)
  })

  it('#5148: with the preference cleared, an accepted step up is not shown as applied and is offered again', async () => {
    const { state } = await fullSave()
    const id = state.checkin!.id
    const accepted = await engine.resolveOffer(ctxFor(A), id, { kind: 'step_up', liftId: liftOf(state, BP).liftId }, 'accept')
    expect(liftOf(accepted, BP).offerStatus).toBe('accepted')
    await pool.query(`UPDATE exercise_preferences SET next_load_step = NULL, one_shot_set_at = NULL, deleted_at = now()
      WHERE user_id = $1 AND exercise_name = $2`, [A, BP])
    const shown = await engine.readCheckinState(ctxFor(A))
    expect(liftOf(shown, BP)).toMatchObject({ effect: 'none', offerStatus: null, appliedChangeId: null })
    expect(shown.checkin!.offers.filter(o => o.kind === 'step_up')).toEqual([])

    await expect(engine.undoCheckinEffect(ctxFor(A), id, { kind: 'lift', liftId: liftOf(shown, BP).liftId }))
      .rejects.toMatchObject({ status: 409, code: 'cannot_undo', message: NOT_IN_EFFECT })

    const before = await coachChanges()
    const saved = (await fullSave()).state
    expect(liftOf(saved, BP)).toMatchObject({ effect: 'offered_step_up', offerStatus: 'open', appliedChangeId: null })
    expect(await coachChanges()).toEqual(before)
    const taken = await engine.resolveOffer(ctxFor(A), id, { kind: 'step_up', liftId: liftOf(saved, BP).liftId }, 'accept')
    expect(liftOf(taken, BP).offerStatus).toBe('accepted')
    expect((await pool.query(BP_PREF, [A, BP])).rows[0]).toMatchObject({ next_load_step: 'heavier', deleted_at: null })
    expect(await coachChanges()).toHaveLength(before.length + 1)
  })

  it('swap: alternatives for the same muscles; accept swaps the slot through coach_changes; undo restores it', async () => {
    const { state } = await fullSave()
    const offer = state.checkin!.offers.find(o => o.kind === 'swap')
    expect(offer?.kind === 'swap' && offer.alternatives.map(a => a.name)).toContain(ALT)
    await expect(engine.resolveOffer(ctxFor(A), state.checkin!.id, { kind: 'swap', toExerciseId: ids[`lib:${ACC}`] }, 'accept'))
      .rejects.toMatchObject({ status: 400 })
    const accepted = await engine.resolveOffer(ctxFor(A), state.checkin!.id, { kind: 'swap', toExerciseId: ids[`lib:${ALT}`] }, 'accept')
    expect((await pool.query(`SELECT exercise_name FROM session_exercises WHERE id = $1`, [ids['a:bp']])).rows[0].exercise_name).toBe(ALT)
    const swapOffer = accepted.checkin!.offers.find(o => o.kind === 'swap')!
    expect(swapOffer).toMatchObject({ status: 'accepted' })
    const change = (await coachChanges()).find(c => c.domain === 'session_exercise')!
    expect(swapOffer.kind === 'swap' && swapOffer.changeId).toBe(change.id)
    await engine.undoCheckinEffect(ctxFor(A), state.checkin!.id, { kind: 'swap' })
    expect((await pool.query(`SELECT exercise_name FROM session_exercises WHERE id = $1`, [ids['a:bp']])).rows[0].exercise_name).toBe(BP)
  })

  // #4426 fix round: the swap offer reads the injured areas by the one key, so an area stored with stray
  // whitespace or another case still keeps its muscle's alternatives out.
  it.each([['a trailing space', 'chest '], ['a leading space', ' Chest'], ['two trailing spaces', 'chest  '], ['a trailing tab', 'chest\t']])(
    'swap: no chest alternative is offered for an injury stored with %s', async (_n, area) => {
      await pool.query(`INSERT INTO injuries (user_id, muscle_name, severity, started_date) VALUES ($1,$2,'mild',$3)`, [A, area, APPLIES])
      const { state } = await fullSave()
      const offer = state.checkin!.offers.find(o => o.kind === 'swap')
      expect(offer?.kind === 'swap' && offer.alternatives.map(a => a.name)).not.toContain(ALT)
    })

  it('undo of the days off and of the shorter session', async () => {
    const { state } = await fullSave()
    await engine.undoCheckinEffect(ctxFor(A), state.checkin!.id, { kind: 'days_off' })
    expect(await restDays()).toEqual([])
    const after = await engine.undoCheckinEffect(ctxFor(A), state.checkin!.id, { kind: 'shorter_session' })
    expect(after.checkin).toMatchObject({ daysOff: [], shorterSessionMin: null })
    expect(await slice.getCheckinSessionBudgetMin(ctxFor(A).db, A, APPLIES)).toBeNull()
    await expect(engine.undoCheckinEffect(ctxFor(A), state.checkin!.id, { kind: 'days_off' })).rejects.toMatchObject({ status: 409 })
  })

  it('dismiss, then save later on the same row; a saved card cannot be dismissed', async () => {
    const dismissed = await engine.dismissCheckin(ctxFor(A), W0)
    expect(dismissed).toMatchObject({ due: false, checkin: { status: 'dismissed' } })
    const { state } = await fullSave()
    expect(state.checkin).toMatchObject({ id: dismissed.checkin!.id, status: 'saved', dismissedAt: null })
    await expect(engine.dismissCheckin(ctxFor(A), W0)).rejects.toMatchObject({ status: 409, code: 'already_saved' })
  })

  it('a week that is not open is refused', async () => {
    await expect(fullSave({ weekStart: shiftDateStr(W0, -7) })).rejects.toMatchObject({ status: 409, code: 'not_open' })
    await expect(engine.saveCheckin(ctxFor(A, local(1, 18)), {
      weekStart: W0, lifts: [], pain: null, swap: null, daysOff: null, shorterSessionMin: null,
    })).rejects.toMatchObject({ status: 409, code: 'not_open' })
  })

  it('ownership: user B with user A\'s ids is a 404 and writes nothing', async () => {
    const { state } = await fullSave()
    const before = await pool.query(`SELECT * FROM weekly_checkins WHERE user_id = $1`, [A])
    const bCtx = ctxFor(B)
    const b = (over: Partial<import('@/lib/weekly-checkin/engine').SaveInput>) => engine.saveCheckin(bCtx, {
      weekStart: W0, lifts: [{ sessionExerciseId: ids['b:sq'], answer: 'heavy' }], pain: null, swap: null, daysOff: null, shorterSessionMin: null, ...over,
    })
    await expect(b({ lifts: [{ sessionExerciseId: ids['a:sq'], answer: 'heavy' }] })).rejects.toMatchObject({ status: 404 })
    await expect(b({ pain: { sessionExerciseId: ids['a:bp'], where: 'x' } })).rejects.toMatchObject({ status: 404 })
    await expect(b({ swap: { sessionExerciseId: ids['a:bp'] } })).rejects.toMatchObject({ status: 404 })
    // A non-main lift of B's own is not a lift to answer either.
    await expect(b({ lifts: [{ sessionExerciseId: ids['b:acc'], answer: 'heavy' }] })).rejects.toMatchObject({ status: 404 })
    const checkinId = state.checkin!.id
    const liftId = liftOf(state, BP).liftId
    await expect(engine.resolveOffer(bCtx, checkinId, { kind: 'step_up', liftId }, 'accept')).rejects.toMatchObject({ status: 404 })
    await expect(engine.resolveOffer(bCtx, checkinId, { kind: 'pain' }, 'accept')).rejects.toMatchObject({ status: 404 })
    await expect(engine.undoCheckinEffect(bCtx, checkinId, { kind: 'lift', liftId: liftOf(state, SQ).liftId })).rejects.toMatchObject({ status: 404 })
    await expect(engine.undoCheckinEffect(bCtx, checkinId, { kind: 'days_off' })).rejects.toMatchObject({ status: 404 })
    // B's own check-in, with A's lift row id: still a 404.
    const bState = await b({})
    await expect(engine.undoCheckinEffect(bCtx, bState.state.checkin!.id, { kind: 'lift', liftId: liftOf(state, SQ).liftId })).rejects.toMatchObject({ status: 404 })
    await expect(engine.resolveOffer(bCtx, bState.state.checkin!.id, { kind: 'step_up', liftId }, 'accept')).rejects.toMatchObject({ status: 404 })
    // Nothing of A's moved, and B wrote nothing to A's rows or lifts.
    expect((await pool.query(`SELECT * FROM weekly_checkins WHERE user_id = $1`, [A])).rows).toEqual(before.rows)
    expect((await coachChanges()).filter(c => !c.undone_at)).toHaveLength(1)
    expect(await coachChanges(B)).toEqual([]) // B's heavy had no miss: a hold
    expect(await count(`SELECT count(*) n FROM injuries WHERE user_id = ANY($1)`, [[A, B]])).toBe(0)
  })

  // ── After review (22 Nov) ──

  const setSqMiss = (sql: string) => pool.query(
    `UPDATE set_logs SET ${sql} WHERE set_number = 2 AND exercise_log_id IN (
       SELECT el.id FROM exercise_logs el JOIN workout_sessions ws ON ws.id = el.workout_session_id
        WHERE ws.user_id = $1 AND el.exercise_name = $2 AND el.logged_at = $3)`, [A, SQ, local(2, 12.5)])
  const heavyOnly = { lifts: [{ sessionExerciseId: ids['a:sq'] ?? '', answer: 'heavy' as const }], pain: null, swap: null, daysOff: null, shorterSessionMin: null }
  const heavySq = () => fullSave({ ...heavyOnly, lifts: [{ sessionExerciseId: ids['a:sq'], answer: 'heavy' }] })

  // #5194: deleting the program moves the check-in to the oldest one left, which holds the same lift in
  // another slot. A lowering the person undid must still read as undone there.
  it('#5194: an undone lowering is not re-applied after the program it was made in is deleted', async () => {
    const first = await heavySq()
    await engine.undoCheckinEffect(ctxFor(A), first.state.checkin!.id, { kind: 'lift', liftId: liftOf(first.state, SQ).liftId })
    const old = (await pool.query(
      `INSERT INTO programs (user_id, name, phase_mode, is_active, training_goal, created_at)
       VALUES ($1,'Spare 5194','ai_dynamic',false,'strength', now() - interval '200 days') RETURNING id`, [A])).rows[0].id
    const session = (await pool.query(`INSERT INTO program_sessions (program_id, name, position) VALUES ($1,'Spare day',0) RETURNING id`, [old])).rows[0].id
    const slot = (await pool.query(
      `INSERT INTO session_exercises (session_id, exercise_name, exercise_id, position, exercise_role, muscle_groups)
       SELECT $1, exercise_name, exercise_id, 0, exercise_role, muscle_groups FROM session_exercises WHERE id = $2 RETURNING id`,
      [session, ids['a:sq']])).rows[0].id
    const { rows } = await pool.query(`SELECT program_id FROM program_sessions WHERE id = (SELECT session_id FROM session_exercises WHERE id = $1)`, [ids['a:sq']])
    await (await import('@/lib/data')).getRepositoryAsync().then(r => r.deleteProgram(A, rows[0].program_id))
    const again = await fullSave({ ...heavyOnly, lifts: [{ sessionExerciseId: slot, answer: 'heavy' }] })
    expect(again.notApplied.map(n => n.reason)).toEqual(['undone'])
    expect((await coachChanges()).filter(c => !c.undone_at)).toHaveLength(0)
  })

  /** A second program, switched off, that takes over while the first is deleted. */
  const spareProgram = async () => {
    const id = (await pool.query(
      `INSERT INTO programs (user_id, name, phase_mode, is_active, training_goal) VALUES ($1,'Spare 5203','ai_dynamic',false,'strength') RETURNING id`, [A])).rows[0].id
    const session = (await pool.query(`INSERT INTO program_sessions (program_id, name, position) VALUES ($1,'Spare day',0) RETURNING id`, [id])).rows[0].id
    const slot = (await pool.query(
      `INSERT INTO session_exercises (session_id, exercise_name, position, exercise_role, muscle_groups) VALUES ($1,$2,0,'primary','{biceps}') RETURNING id`,
      [session, ACC])).rows[0].id as string
    return { slot }
  }
  const swappedSlotName = async () => (await pool.query(`SELECT exercise_name FROM session_exercises WHERE id = $1`, [ids['a:bp']])).rows[0].exercise_name

  it('#5203: a swap can still be undone after its program is deleted, the check-in saved on another, and the delete undone', async () => {
    const id = await acceptedSwap()
    const spare = await spareProgram()
    await ctxFor(A).repo.deleteProgram(A, ids['a:program'])
    await fullSave({ lifts: [{ sessionExerciseId: spare.slot, answer: 'about_right' }], pain: false, swap: null, daysOff: null, shorterSessionMin: null })
    await ctxFor(A).repo.restoreProgram(A, ids['a:program'])

    const state = await engine.readCheckinState(ctxFor(A))
    expect(swapOfferOf(state)).toMatchObject({ status: 'accepted', exerciseName: BP })
    await engine.undoCheckinEffect(ctxFor(A), id, { kind: 'swap' })
    expect(await swappedSlotName()).toBe(BP)
  })

  it('#5203: a due card is due again when the delete of its program is undone', async () => {
    await spareProgram()
    expect((await engine.readCheckinState(ctxFor(A))).due).toBe(true)
    await ctxFor(A).repo.deleteProgram(A, ids['a:program'])
    expect((await engine.readCheckinState(ctxFor(A))).due).toBe(false)
    await ctxFor(A).repo.restoreProgram(A, ids['a:program'])
    expect((await engine.readCheckinState(ctxFor(A))).due).toBe(true)
  })

  it('B1: a miss loaded heavier than planned is not a missed rep; GET and the save agree, and Heavy is held', async () => {
    await setSqMiss('weight_kg = 82.5')
    const state = await engine.readCheckinState(ctxFor(A))
    expect(state.lifts.find(l => l.exerciseName === SQ)!.missedRep).toBe(false)
    const { state: saved } = await heavySq()
    expect(liftOf(saved, SQ)).toMatchObject({ missedRep: false, effect: 'held', holdLive: true })
    expect(await coachChanges()).toEqual([])
  })

  it('B1: a miss after a short rest is excused, so Heavy is held', async () => {
    await pool.query(
      `UPDATE set_logs SET rest_time_sec = 30 WHERE set_number = 1 AND exercise_log_id IN (
         SELECT el.id FROM exercise_logs el JOIN workout_sessions ws ON ws.id = el.workout_session_id
          WHERE ws.user_id = $1 AND el.exercise_name = $2 AND el.logged_at = $3)`, [A, SQ, local(2, 12.5)])
    const state = await engine.readCheckinState(ctxFor(A))
    expect(state.lifts.find(l => l.exerciseName === SQ)!.missedRep).toBe(false)
    expect(state.summary!.lines[2]).toBe('Short rest cost reps on 1 day.')
    expect(liftOf((await heavySq()).state, SQ)).toMatchObject({ effect: 'held' })
  })

  it('B1: an overridden last session is not compared; GET says why, and Heavy is held', async () => {
    await pool.query(`UPDATE workout_sessions SET was_override = true WHERE user_id = $1 AND started_at = $2`, [A, local(2, 12)])
    const state = await engine.readCheckinState(ctxFor(A))
    expect(state.lifts.map(l => [l.exerciseName, l.missedRep, l.lastSession])).toEqual([[SQ, false, 'not_compared'], [BP, false, 'not_compared']])
    expect(state.summary!.lines[1]).toBe(`Logged, not compared this week: ${SQ}, ${BP} (changed from the plan).`)
    expect(liftOf((await heavySq()).state, SQ)).toMatchObject({ missedRep: false, effect: 'held' })
  })

  it('B1: the missed rep stored by the save is the one GET showed (included case)', async () => {
    const state = await engine.readCheckinState(ctxFor(A))
    const { state: saved } = await heavySq()
    expect(liftOf(saved, SQ).missedRep).toBe(state.lifts.find(l => l.exerciseName === SQ)!.missedRep)
    expect(liftOf(saved, SQ)).toMatchObject({ missedRep: true, effect: 'lowered_one_step' })
  })

  it('B2: a lowering the person undid is not re-applied by saving the same answers; changing the answer away and back is the way', async () => {
    const first = await heavySq()
    const liftId = liftOf(first.state, SQ).liftId
    await engine.undoCheckinEffect(ctxFor(A), first.state.checkin!.id, { kind: 'lift', liftId })
    const again = await heavySq()
    expect(liftOf(again.state, SQ)).toMatchObject({ effect: 'held', appliedChangeId: null })
    expect(again.notApplied).toEqual([expect.objectContaining({ exerciseName: SQ, reason: 'undone', liftId: liftOf(again.state, SQ).liftId })])
    expect((await coachChanges()).filter(c => !c.undone_at)).toHaveLength(0)
    expect(await pref(SQ)).toMatchObject({ next_load_step: null })
    // And once more: still not.
    expect((await heavySq()).notApplied.map(n => n.reason)).toEqual(['undone'])
    // Undoing the hold too: the same answer again does not bring the hold back either.
    await engine.undoCheckinEffect(ctxFor(A), first.state.checkin!.id, { kind: 'lift', liftId })
    expect(liftOf((await heavySq()).state, SQ)).toMatchObject({ effect: 'none' })
    // The explicit path: change the answer away, then back.
    await fullSave({ ...heavyOnly, lifts: [{ sessionExerciseId: ids['a:sq'], answer: 'about_right' }] })
    const back = await heavySq()
    expect(liftOf(back.state, SQ)).toMatchObject({ effect: 'lowered_one_step' })
    expect(back.notApplied).toEqual([])
    expect((await coachChanges()).filter(c => !c.undone_at)).toHaveLength(1)
  })

  it('B2: a lowering undone from the Coach\'s history is not re-applied either', async () => {
    const first = await heavySq()
    const { undoCoachChange } = await import('@/lib/coach/apply')
    expect(await undoCoachChange(ctxFor(A).db, A, liftOf(first.state, SQ).appliedChangeId!)).toMatchObject({ ok: true })
    const again = await heavySq()
    expect(again.notApplied.map(n => n.reason)).toEqual(['undone'])
    expect((await coachChanges()).filter(c => !c.undone_at)).toHaveLength(0)
  })

  it('B2: a step up the person undid is an open offer again; a redo writes nothing, and only a tap re-applies it', async () => {
    const light = () => fullSave({ ...heavyOnly, lifts: [{ sessionExerciseId: ids['a:bp'], answer: 'light' }] })
    const { state } = await light()
    const liftId = liftOf(state, BP).liftId
    await engine.resolveOffer(ctxFor(A), state.checkin!.id, { kind: 'step_up', liftId }, 'accept')
    await engine.undoCheckinEffect(ctxFor(A), state.checkin!.id, { kind: 'lift', liftId })
    const redo = await light()
    expect(liftOf(redo.state, BP)).toMatchObject({ offerStatus: 'open', appliedChangeId: null })
    expect((await coachChanges()).filter(c => !c.undone_at)).toHaveLength(0)
    expect(await pref(BP)).toMatchObject({ next_load_step: null })
    await engine.resolveOffer(ctxFor(A), state.checkin!.id, { kind: 'step_up', liftId }, 'accept')
    expect(await pref(BP)).toMatchObject({ next_load_step: 'heavier' })
  })

  it('C4: a held lift says its hold is live (the plan holds it), and no summary line claims the app acted', async () => {
    const { state } = await fullSave({ ...heavyOnly, lifts: [{ sessionExerciseId: ids['a:bp'], answer: 'heavy' }] })
    expect(liftOf(state, BP)).toMatchObject({ effect: 'held', holdLive: true })
    // The summary still states only what the logs show; the hold is carried by `holdLive`, not by text.
    expect(JSON.stringify(state.summary)).not.toMatch(/is held|weight held|holding/i)
  })

  it('C3: an ad-hoc workout and one of another program do not count toward the week', async () => {
    await pool.query(`INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at) VALUES ($1,'Ad hoc',$2,$3)`, [A, local(1, 15), local(1, 16)])
    // Two of the program's three sessions by Tuesday evening: the ad-hoc one is not a third, so the card
    // does not open early (it did when every completed workout counted).
    expect((await engine.readCheckinState(ctxFor(A, local(1, 18)))).due).toBe(false)
    expect((await engine.readCheckinState(ctxFor(A))).summary!.lines[0]).toBe('3 of 3 planned sessions done.')
  })

  it('D2: a save and an undo of a shorter session touch no stored plan (it is fitted where it is served)', async () => {
    const inWeek = new Date(dateStrMidnightInTz(APPLIES, TZ).getTime() + 36 * 3_600_000)
    const plan = { phase: 'accumulation', exercises: [], reasoning: 'stored before the save' }
    await pool.query(
      `INSERT INTO session_periodization (user_id, program_session_id, phase, prescription, prescription_status, prescription_generated_at, prescription_expires_at)
       VALUES ($1,$2,'accumulation',$3::jsonb,'pending',now(),$4)`,
      [A, ids['a:session'], JSON.stringify(plan), inWeek])
    const row = async () => (await pool.query(
      `SELECT prescription::text, prescription_status, prescription_generated_at, prescription_expires_at, updated_at
         FROM session_periodization WHERE user_id = $1 AND program_session_id = $2`, [A, ids['a:session']])).rows[0]
    const before = await row()
    const { state } = await fullSave({ shorterSessionMin: 40 })
    expect(await row()).toEqual(before)
    await fullSave({ shorterSessionMin: 30 })
    expect(await row()).toEqual(before)
    await engine.undoCheckinEffect(ctxFor(A), state.checkin!.id, { kind: 'shorter_session' })
    expect(await row()).toEqual(before)
    expect(await slice.getCheckinSessionBudgetMin(ctxFor(A).db, A, APPLIES)).toBeNull()
  })

  it('E1: after an accepted swap, re-saving the same answers is not refused, keeps the swap, the injury and the step up', async () => {
    const { state } = await fullSave()
    const bpLift = liftOf(state, BP).liftId
    await engine.resolveOffer(ctxFor(A), state.checkin!.id, { kind: 'step_up', liftId: bpLift }, 'accept')
    await engine.resolveOffer(ctxFor(A), state.checkin!.id, { kind: 'swap', toExerciseId: ids[`lib:${ALT}`] }, 'accept')
    await engine.resolveOffer(ctxFor(A), state.checkin!.id, { kind: 'pain' }, 'accept')
    const liveBefore = (await coachChanges()).filter(c => !c.undone_at).map(c => c.id).sort()
    expect(liveBefore).toHaveLength(4) // lowering, step up, swap, injury

    // The card now lists the swapped-in lift for that slot; the person sends the same slot ids again.
    const redo = await fullSave()
    expect(redo.kept).toEqual([])
    expect((await pool.query(`SELECT exercise_name FROM session_exercises WHERE id = $1`, [ids['a:bp']])).rows[0].exercise_name).toBe(ALT)
    expect(redo.state.checkin!.offers.map(o => [o.kind, o.status])).toEqual([['step_up', 'accepted'], ['pain', 'accepted'], ['swap', 'accepted']])
    expect(redo.state.checkin!.swap).toEqual({ exerciseName: BP, exerciseId: ids[`lib:${BP}`] })
    expect(redo.state.checkin!.pain).toMatchObject({ exerciseName: BP })
    // The press's row carried on through the swapped slot: same row, its step up still live, no new row.
    expect(liftOf(redo.state, BP)).toMatchObject({ liftId: bpLift, offerStatus: 'accepted' })
    expect(redo.state.checkin!.lifts.map(l => l.exerciseName).sort()).toEqual([BP, SQ].sort())
    expect((await coachChanges()).filter(c => !c.undone_at).map(c => c.id).sort()).toEqual(liveBefore)
    expect(await pref(BP)).toMatchObject({ next_load_step: 'heavier' })
    // A different slot for the swap is still refused until it is undone.
    await expect(fullSave({ swap: { sessionExerciseId: ids['a:sq'] } })).rejects.toMatchObject({ status: 409, code: 'undo_first' })
  })

  // ── A1: days off never remove a rest day the person set ──
  const WED = shiftDateStr(APPLIES, 2)
  const SAT = shiftDateStr(APPLIES, 5)
  const byHand = (date: string, resting: boolean) => ctxFor(A).repo.setRestDay(A, date, resting)
  const written = async () => (await pool.query(`SELECT days_off_written::text[] AS w FROM weekly_checkins WHERE user_id = $1`, [A])).rows[0].w

  it('A1: undo of days off keeps a rest day the person set before the check-in, and withdraws the one it wrote', async () => {
    await byHand(WED, true)
    const { state } = await fullSave({ daysOff: [3, 6] })
    expect(await restDays()).toEqual([WED, SAT])
    expect(state.checkin!.daysOffWritten).toEqual([SAT])
    await engine.undoCheckinEffect(ctxFor(A), state.checkin!.id, { kind: 'days_off' })
    expect(await restDays()).toEqual([WED])
    expect(await written()).toBeNull()
  })

  it('A1: a redo that drops the day keeps the person\'s rest day; one that drops the check-in\'s withdraws it', async () => {
    await byHand(WED, true)
    await fullSave({ daysOff: [3, 6] })
    await fullSave({ daysOff: [6] })
    expect(await restDays()).toEqual([WED, SAT])
    expect(await written()).toEqual([SAT])
    await fullSave({ daysOff: [] })
    expect(await restDays()).toEqual([WED])
    expect(await written()).toBeNull()
  })

  it('A1: two saves do not double-record, and the record survives a redo', async () => {
    await fullSave({ daysOff: [3, 6] })
    await fullSave({ daysOff: [3, 6] })
    expect(await written()).toEqual([WED, SAT])
    expect(await count(`SELECT count(*) n FROM rest_days WHERE user_id = $1`, [A])).toBe(2)
    const { state } = await fullSave({ daysOff: [3, 6] })
    await engine.undoCheckinEffect(ctxFor(A), state.checkin!.id, { kind: 'days_off' })
    expect(await restDays()).toEqual([])
  })

  it('A1: a recorded date the person un-rests and re-rests by hand after the check-in is theirs now', async () => {
    const { state } = await fullSave({ daysOff: [3, 6] })
    expect(await written()).toEqual([WED, SAT])
    await byHand(SAT, false)
    await byHand(SAT, true)
    await engine.undoCheckinEffect(ctxFor(A), state.checkin!.id, { kind: 'days_off' })
    expect(await restDays()).toEqual([SAT]) // Wednesday was the check-in's; Saturday is the person's
    expect(await written()).toBeNull()
  })

  it('A1: a recorded date the person un-rested by hand is not re-rested by a redo, and leaves the record', async () => {
    await fullSave({ daysOff: [3, 6] })
    await byHand(WED, false)
    await fullSave({ daysOff: [3, 6] })
    expect(await restDays()).toEqual([SAT])
    expect(await written()).toEqual([SAT])
  })

  // A tap the person makes at the same moment as the save: their row goes live after the engine read
  // which dates it owns and before it writes. The write step itself must not take the row over.
  const restRow = (date: string) => pool.query(`SELECT updated_at, deleted_at FROM rest_days WHERE user_id = $1 AND date = $2`, [A, date]).then(r => r.rows[0])

  it('A1: a rest day the person sets between the save\'s read and its write is neither re-stamped nor recorded', async () => {
    const db = ctxFor(A).db
    const stamp = new Date(NOW.getTime() - 60_000)
    await byHand(SAT, true) // lands after the read point
    const before = await restRow(SAT)
    expect(await slice.claimRestDay(db, A, SAT, stamp)).toBe(false)
    expect(await restRow(SAT)).toEqual(before)
    // A tombstone and a brand-new date are the check-in's to claim.
    await byHand(WED, true)
    await byHand(WED, false)
    expect(await slice.claimRestDay(db, A, WED, stamp)).toBe(true)
    expect(await slice.claimRestDay(db, A, shiftDateStr(APPLIES, 6), stamp)).toBe(true)
    expect((await restRow(WED)).updated_at.getTime()).toBe(stamp.getTime())
    // Through the engine: the save records only what it wrote, and Undo leaves the person's day live.
    await pool.query(`DELETE FROM rest_days WHERE user_id = $1 AND date <> $2`, [A, SAT])
    const { state } = await fullSave({ daysOff: [3, 6] })
    expect(state.checkin!.daysOffWritten).toEqual([WED])
    await engine.undoCheckinEffect(ctxFor(A), state.checkin!.id, { kind: 'days_off' })
    expect(await restDays()).toEqual([SAT])
  })

  it('A1: a recorded date the person re-taps after the save read it as the check-in\'s is left as they left it', async () => {
    const db = ctxFor(A).db
    const { state } = await fullSave({ daysOff: [6] })
    const savedAt = new Date(state.checkin!.savedAt!)
    expect(await slice.checkinOwnedRestDays(db, A, [SAT], savedAt)).toEqual(new Set([SAT]))
    await byHand(SAT, false) // between the ownership read and the withdraw
    await byHand(SAT, true)
    const before = await restRow(SAT)
    expect(await slice.moveOwnedRestDay(db, A, SAT, savedAt, false, new Date())).toBe(false)
    expect(await restRow(SAT)).toEqual(before)
    expect(await restDays()).toEqual([SAT])
  })

  it('identity: a person with no check-in rows holds nothing and keeps every session length', async () => {
    const db = ctxFor(C).db
    expect([...(await slice.listCheckinHeldLifts(db, C, APPLIES, [SQ, BP]))]).toEqual([])
    expect(await slice.getCheckinSessionBudgetMin(db, C, APPLIES)).toBeNull()
    expect(await engine.readCheckinState(ctxFor(C))).toEqual({ due: false, why: null, weekStart: null, summary: null, lifts: [], checkin: null })
  })
})
