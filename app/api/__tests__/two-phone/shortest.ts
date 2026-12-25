/**
 * The shortest sequence behind each kind of failure the simulation found. Two phones edit; the edit
 * decided later uploads first. Each returns what the server holds at the end.
 */
import { NextRequest } from 'next/server'
import { withAccount, type Account, type Env } from './sim'

type Payload = Record<string, unknown>
interface Change { domain: string; payload: Payload }

function uploader(env: Env, account: Account) {
  return async (change: Change, decidedAt: number) => {
    const res = await env.routes.push(new NextRequest('http://localhost/api/sync/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mutations: [{
        id: crypto.randomUUID(), date: account.day, domain: change.domain,
        payload: { ...change.payload, editedAt: account.noon + decidedAt },
      }] }),
    }))
    return (await res.json()) as { processed: number; errors: { error: string }[] }
  }
}

/** Both phones start with the row, then the later edit uploads before the earlier one. */
async function lateOlder(env: Env, account: Account, seed: Change, older: Change, newer: Change) {
  const upload = uploader(env, account)
  for (const [change, at] of [[seed, 0], [newer, 2000], [older, 1000]] as const) {
    const answer = await upload(change, at)
    if (answer.processed !== 1) throw new Error(`${change.domain} was not stored: ${JSON.stringify(answer)}`)
  }
}

const one = async (env: Env, sql: string, userId: string) =>
  (await env.pool.query(sql, [userId])).rows[0] as Record<string, unknown> | undefined

/** For each domain with no decision time: what the server keeps after `older` arrives last. */
export const overwritten: Record<string, (env: Env) => Promise<unknown>> = {
  'a mood log': env => withAccount(env, async a => {
    const mood = (sore: string) => ({ domain: 'mood_logs', payload: { energyLevel: 'ok', soreMuscles: [sore], suggestedSoreMuscles: [] } })
    await lateOlder(env, a, mood('seed'), mood('older'), mood('newer'))
    return (await one(env, `SELECT sore_muscles[1] AS v FROM mood_logs WHERE user_id = $1`, a.userId))?.v
  }),
  'a food log quantity': env => withAccount(env, async a => {
    const id = crypto.randomUUID()
    const log = (quantity: number) => ({ domain: 'food_logs', payload: {
      id, mealTypeId: a.mealType, foodItemId: a.foodId, quantityMultiplier: quantity, loggedAt: new Date(a.noon).toISOString(),
    } })
    await lateOlder(env, a, log(1), log(2), log(3))
    const kept = (await one(env, `SELECT quantity_multiplier AS v FROM food_logs WHERE user_id = $1`, a.userId))?.v
    return Number(kept) === 2 ? 'older' : Number(kept) === 3 ? 'newer' : kept
  }),
  'a supplement dose': env => withAccount(env, async a => {
    const id = crypto.randomUUID()
    const tablet = (dose: string) => ({ domain: 'supplements', payload: { id, name: 'Made-up tablet', dose, active: true } })
    await lateOlder(env, a, tablet('seed'), tablet('older'), tablet('newer'))
    return (await one(env, `SELECT dose AS v FROM supplements WHERE user_id = $1`, a.userId))?.v
  }),
  'a saved meal name': env => withAccount(env, async a => {
    const id = crypto.randomUUID()
    const meal = (name: string) => ({ domain: 'saved_meals', payload: { id, name, items: [{ foodItemId: a.foodId, quantityMultiplier: 1 }] } })
    await lateOlder(env, a, meal('seed'), meal('older'), meal('newer'))
    return (await one(env, `SELECT name AS v FROM saved_meals WHERE user_id = $1`, a.userId))?.v
  }),
  'an injury note': env => withAccount(env, async a => {
    const id = crypto.randomUUID()
    const injury = (notes: string) => ({ domain: 'injuries', payload: { id, muscleName: 'quads', severity: 'mild', notes, startedDate: a.day } })
    await lateOlder(env, a, injury('seed'), injury('older'), injury('newer'))
    return (await one(env, `SELECT notes AS v FROM injuries WHERE user_id = $1`, a.userId))?.v
  }),
}

/** A dose both phones show as ticked, then a tick and an untick; says whether it ends ticked. */
export function tickedAfter(env: Env, olderTicks: boolean): Promise<boolean> {
  return withAccount(env, async a => {
    const supplementId = crypto.randomUUID()
    const tick = (amount: number) => ({ domain: 'supplement_logs', payload: { supplementId, logDate: a.day, amount, unit: 'mg', takenAt: new Date(a.noon).toISOString() } })
    const untick = { domain: 'supplement_logs', payload: { supplementId, logDate: a.day, deleted: true } }
    await uploader(env, a)({ domain: 'supplements', payload: { id: supplementId, name: 'Made-up tablet', dose: '1 mg', active: true } }, 0)
    await lateOlder(env, a, tick(1), olderTicks ? tick(2) : untick, olderTicks ? untick : tick(2))
    const row = await one(env, `SELECT deleted_at FROM supplement_logs WHERE user_id = $1`, a.userId)
    return !!row && row.deleted_at == null
  })
}

/** A workout with one exercise: it is deleted, then another is logged into the same workout. */
export function logAfterDeletingTheOnlyExercise(env: Env): Promise<string> {
  return withAccount(env, async a => {
    const upload = uploader(env, a)
    const workoutSessionId = crypto.randomUUID()
    const log = (exercise: string, exerciseLogId: string) => ({ domain: 'workout_log', payload: {
      sessionName: 'Day A', workoutSessionId, exerciseLogId, setLogIds: [crypto.randomUUID()],
      exercise, weights: [20], sets: 1, reps: [5], localDate: a.day,
    } })
    const first = crypto.randomUUID()
    await upload(log('Made-up Lift 1', first), 0)
    await upload({ domain: 'exercise_log_delete', payload: { exerciseLogId: first } }, 1000)
    const answer = await upload(log('Made-up Lift 2', crypto.randomUUID()), 2000)
    return answer.processed === 1 ? 'stored' : answer.errors[0]?.error
  })
}
