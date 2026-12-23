// #5019: every tool's output, walked for what a key may never see. The account is filled with a
// marker in each private place, then every tool is called with every section it has.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { todayInTz, shiftDateStr } from '@trainingai/shared/date-utils'
import { ASSISTANT_AREAS } from '@trainingai/shared/assistant/key'
import { getRepository } from '@/lib/data'
import { AssignProgramBodySchema } from '@trainingai/shared/validation/trainer'
import { ASSISTANT_TOOLS } from '../tools'
import { call, makeAccount, makeKey, raw, toolNames } from './helpers'

const canRun = !!process.env.DATABASE_URL?.includes('localhost')
const USER = '00000000-0000-4000-8000-0000000501a7'
const OTHER = '00000000-0000-4000-8000-0000000501b7'
const d = (back: number) => shiftDateStr(todayInTz('Australia/Brisbane'), -back)

const NEVER_IN_OUTPUT = [
  // Who they are.
  'Zelda', 'Quixote', '@example.com', 'assistant-0501a7', 'PASSWORDMARKER',
  // Where they were, and pictures.
  'ROUTEMARKER', 'PLACEMARKER', 'PHOTOMARKER', 'data:image',
  // Coach chats and other people.
  'CHATMARKER', 'Otherperson', 'OTHERMARKER',
]
const NEVER_AS_A_KEY = /"(email|password\w*|token\w*|key_?hash|user_id|userId|route\w*|latitude|longitude|lat|lng|elevation_profile|photo\w*|image\w*|avatar\w*|display_name|serial\w*|lab_name|provider\w*|title)"\s*:/i

/** Every argument set each tool answers differently to. A tool added without a line here fails. */
const CALLS: Record<string, Record<string, unknown>[]> = {
  profile: [{}],
  body_history: [{}, { group: 'month' }, { section: 'dexa' }, { section: 'blood' }, { section: 'metabolic' }],
  injuries: [{}],
  training_summary: [{}, { group: 'month' }],
  workouts: [{}],
  lift_history: [{}, { lift: 'Madeup Squat' }],
  programs: [{}],
  cardio_history: [{}, { section: 'steps' }, { section: 'steps', group: 'week' }, { section: 'fitness_tests' }],
  sleep_and_recovery: [{}, { group: 'week' }, { section: 'check_ins' }],
  nutrition_totals: [{}, { group: 'week' }, { section: 'foods', date: d(1) }, { section: 'supplements' }],
}

describe.skipIf(!canRun)('what the assistant connection never returns', () => {
  let key: string

  beforeAll(async () => {
    await makeAccount(USER)
    await makeAccount(OTHER)
    await raw(`UPDATE users SET password_hash = 'PASSWORDMARKER' WHERE id = $1`, [USER])
    await raw(`UPDATE users SET name = 'Otherperson', display_name = 'Otherperson' WHERE id = $1`, [OTHER])
    const repo = await getRepository()

    await raw(
      `INSERT INTO activity_logs (user_id, date, activity_type, title, duration_min, distance_km, route_polyline, elevation_profile)
       VALUES ($1, $2, 'run', 'PLACEMARKER', 30, 5, 'ROUTEMARKER', '[]')`, [USER, d(1)])
    await raw(`INSERT INTO dexa_scans (user_id, scanned_on, pct_fat, serial_number, notes) VALUES ($1, $2, 25, 'PLACEMARKER', 'PLACEMARKER')`, [USER, d(1)])
    await repo.saveBloodPanel(USER, {
      collectedOn: d(1), datePrecision: 'day', labName: 'PLACEMARKER', source: 'manual',
      analytes: [{ analyteKey: 'ferritin', label: 'Ferritin', valueNum: 41, valueOperator: null, unit: 'ug/L', refLow: null, refHigh: null, flagText: null }],
    } as never)
    await repo.saveMeasuredRmr(USER, { measuredOn: d(1), rmrKcal: 1450, weightKgAtTest: 61, ffmKgAtTest: 46, method: 'indirect_calorimetry', provider: 'PLACEMARKER', notes: 'PLACEMARKER' } as never)
    const meal = await raw(`INSERT INTO meal_types (user_id, name, sort_order) VALUES ($1, 'Lunch', 0) RETURNING id`, [USER])
    const item = await repo.createFoodItem(USER, {
      name: 'Made up bowl', servingSizeG: 100, calories: 100, proteinG: 1, carbsG: 1, fatG: 1, source: 'manual',
      imageDataUri: 'data:image/png;base64,PHOTOMARKER',
    } as never)
    await raw(`UPDATE food_items SET image_data_uri = 'data:image/png;base64,PHOTOMARKER' WHERE id = $1`, [item.id])
    await repo.createFoodLog(USER, { date: d(1), mealTypeId: meal.rows[0].id, foodItemId: item.id, quantityMultiplier: 1 })
    const thread = await raw(`INSERT INTO coach_threads (user_id, title) VALUES ($1, 'CHATMARKER') RETURNING id`, [USER])
    await raw(`INSERT INTO coach_messages (thread_id, user_id, role, position, parts) VALUES ($1, $2, 'user', 0, '[{"type":"text","text":"CHATMARKER"}]')`,
      [thread.rows[0].id, USER])
    for (const [id, lift] of [[USER, 'Madeup Squat'], [OTHER, 'OTHERMARKER']]) {
      const ws = await raw(
        `INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at) VALUES ($1, 'Lower', now() - interval '1 day', now() - interval '23 hours') RETURNING id`, [id])
      await raw(`INSERT INTO exercise_logs (workout_session_id, exercise_name, estimated_1rm, volume, muscle_groups, logged_at) VALUES ($1, $2, 100, 500, ARRAY['Quads'], now() - interval '1 day')`, [ws.rows[0].id, lift])
      await raw(`INSERT INTO injuries (user_id, muscle_name, severity, started_date, notes) VALUES ($1, 'Quads', 'mild', $2, $3)`,
        [id, d(3), id === USER ? 'ask zelda.q@example.com' : 'OTHERMARKER'])
    }
    // A program a named trainer assigned, whose set scheme clashes with one the trainee already has,
    // so the copy is named after the trainer.
    await repo.saveProgressionStyle(USER, {
      id: '', userId: USER, name: 'Made Up Triples',
      sets: [{ id: '', styleId: '', setNumber: 1, pct: 80, reps: 3, restSec: 120, useFor1rm: true }],
    })
    const style = await repo.saveProgressionStyle(OTHER, {
      id: '', userId: OTHER, name: 'Made Up Triples',
      sets: [{ id: '', styleId: '', setNumber: 1, pct: 85, reps: 3, restSec: 150, useFor1rm: true }],
    })
    await raw(`INSERT INTO trainer_relationships (trainer_id, trainee_id, status) VALUES ($1, $2, 'accepted')`, [OTHER, USER])
    await repo.assignProgramToTrainee(OTHER, USER, AssignProgramBodySchema.shape.program.parse({
      name: 'Assigned Made Up Block',
      sessions: [{
        name: 'Assigned day', timeBudgetMinutes: 60,
        exercises: [{ exerciseName: 'Madeup Squat', muscleGroups: ['Quads'], styleId: style.id }],
      }],
    }))
    const copied = await raw(`SELECT name FROM progression_styles WHERE user_id = $1 AND name LIKE '%(from%'`, [USER])
    expect(copied.rows.map(r => r.name)).toEqual(['Made Up Triples (from Otherperson)'])
    key = (await makeKey(USER)).key
  })

  afterAll(async () => { await raw(`DELETE FROM users WHERE id = ANY($1)`, [[USER, OTHER]]) })

  it('has a line here for every tool, and a key with every area lists them all', async () => {
    expect(Object.keys(CALLS).sort()).toEqual(ASSISTANT_TOOLS.map(t => t.name).sort())
    expect(await toolNames(key)).toEqual(Object.keys(CALLS).sort())
    expect(ASSISTANT_AREAS.every(a => ASSISTANT_TOOLS.some(t => t.area === a))).toBe(true)
  })

  it('returns none of it from any tool', async () => {
    const outputs: string[] = []
    for (const [name, argSets] of Object.entries(CALLS)) {
      for (const args of argSets) {
        const res = await call(key, name, args)
        expect(res.isError, `${name} ${JSON.stringify(args)}: ${res.text}`).toBe(false)
        outputs.push(res.text)
        for (const marker of NEVER_IN_OUTPUT) expect(res.text, `${name} ${JSON.stringify(args)}`).not.toContain(marker)
        expect(res.text, `${name} ${JSON.stringify(args)}`).not.toMatch(NEVER_AS_A_KEY)
        expect(res.text).not.toContain(key)
        expect(res.text).not.toContain(USER)
      }
    }
    // The walk saw the data it was walking.
    const all = outputs.join('')
    for (const seen of ['Madeup Squat', 'Made up bowl', 'Ferritin', '1450', '[email removed]', 'Assigned Made Up Block', 'Made Up Triples']) expect(all).toContain(seen)
  })
})
