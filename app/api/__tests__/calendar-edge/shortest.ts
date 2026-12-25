/**
 * The shortest sequence for each failure the calendar-edge runs found, through the same real routes
 * as `sim.ts`. Each answers with what the app does today.
 */
import { fromZonedTime } from 'date-fns-tz'
import { vi } from 'vitest'
import { drain, type Env as YearEnv } from '../ai-plan-year/sim'
import { request, type Env } from './sim'

const at = (stamp: string, tz: string) => fromZonedTime(stamp, tz).getTime()

async function account(env: Env, tz: string, run: (a: Account) => Promise<unknown>) {
  const userId = crypto.randomUUID()
  const move = async (zone: string) => {
    env.signInAs(userId, zone)
    await env.pool.query(`UPDATE users SET timezone = $2 WHERE id = $1`, [userId, zone])
  }
  const json = async (res: Response) => { await drain(env as unknown as YearEnv); return await res.json() }
  const push = async (domain: string, date: string, payload: Record<string, unknown>) =>
    json(await env.routes.push(request('/api/sync/push', { mutations: [{ id: crypto.randomUUID(), domain, date, payload }] })))
  try {
    await env.pool.query(
      `INSERT INTO users (id, email, password_hash, is_active, timezone) VALUES ($1, $2, 'x', true, $3)`,
      [userId, `calendar-edge-${userId}@example.com`, tz])
    await move(tz)
    const workout = async (day: string, startedAt: number) => {
      const workoutSessionId = crypto.randomUUID()
      vi.setSystemTime(startedAt + 3600_000)
      await push('workout_log', day, {
        sessionName: 'Made-up session', workoutSessionId, exerciseLogId: crypto.randomUUID(), setLogIds: [crypto.randomUUID()],
        exercise: 'Made-up Lift', weights: [60], sets: 1, reps: [8], localDate: day, workoutStartedAt: startedAt, noProgram: true,
      })
      await push('complete_workout', day, { workoutSessionId, completedAtMs: startedAt + 50 * 60_000 })
    }
    const night = (date: string, start: number, end: number) =>
      push('manual_sleep', date, { id: crypto.randomUUID(), sleepStart: new Date(start).toISOString(), sleepEnd: new Date(end).toISOString() })
    const daySheet = async (day: string) => {
      const sheet = await json(await env.routes.dayLog(request(`/api/day-log?date=${day}`))) as { exercises: unknown[]; sleep: { sleepStart: string } | null }
      return { exercises: sheet.exercises.length, sleptFrom: sheet.sleep?.sleepStart ?? null }
    }
    const sleepList = async () => (await json(await env.routes.sleepSessions(request('/api/sleep-sessions'))) as { date: string; sleepStart: string }[])
      .map(n => `${n.date} from ${n.sleepStart}`)
    const calendar = async (year: number, month: number) => {
      const answer = await json(await env.routes.calendar(request(`/api/calendar-data?year=${year}&month=${month}`))) as
        { trainedDays: Record<string, string[]>; completedDays: Record<string, string[]> }
      return { trained: Object.keys(answer.trainedDays), dots: Object.keys(answer.completedDays) }
    }
    return await run({ move, workout, night, daySheet, sleepList, calendar })
  } finally {
    await drain(env as unknown as YearEnv)
    await env.pool.query(`DELETE FROM users WHERE id = $1`, [userId])
  }
}

interface Account {
  move: (zone: string) => Promise<void>
  workout: (day: string, startedAt: number) => Promise<void>
  night: (date: string, start: number, end: number) => Promise<unknown>
  daySheet: (day: string) => Promise<{ exercises: number; sleptFrom: string | null }>
  sleepList: () => Promise<string[]>
  calendar: (year: number, month: number) => Promise<{ trained: string[]; dots: string[] }>
}

/** A workout from 23:50 on New Year's Eve to 00:40. */
export const workoutOverNewYear = (env: Env) => account(env, 'Australia/Brisbane', async a => {
  await a.workout('2026-12-31', at('2026-12-31T23:50:00', 'Australia/Brisbane'))
  return {
    january: await a.calendar(2027, 1),
    daySheet1January: await a.daySheet('2027-01-01'),
    daySheet31December: await a.daySheet('2026-12-31'),
  }
})

/** A Monday afternoon workout in London, read after moving to Tokyo. */
export const workoutReadAfterAMove = (env: Env) => account(env, 'Europe/London', async a => {
  await a.workout('2026-05-04', at('2026-05-04T17:00:00', 'Europe/London'))
  await a.move('Asia/Tokyo')
  return { monday: await a.daySheet('2026-05-04'), tuesday: await a.daySheet('2026-05-05'), calendar: await a.calendar(2026, 5) }
})

/** A night slept and uploaded in Tokyo, read after returning to London. */
export const nightListedAfterAMove = (env: Env) => account(env, 'Asia/Tokyo', async a => {
  vi.setSystemTime(at('2026-05-05T08:00:00', 'Asia/Tokyo'))
  await a.night('2026-05-05', at('2026-05-04T23:00:00', 'Asia/Tokyo'), at('2026-05-05T07:00:00', 'Asia/Tokyo'))
  await a.move('Europe/London')
  vi.setSystemTime(at('2026-05-06T08:00:00', 'Europe/London'))
  return { list: await a.sleepList(), daySheet5May: await a.daySheet('2026-05-05'), daySheet4May: await a.daySheet('2026-05-04') }
})

/** Two nights woken on 29 December, one each side of the flight from Auckland to Honolulu. */
export const twoNightsOnOneDate = (env: Env) => account(env, 'Pacific/Auckland', async a => {
  vi.setSystemTime(at('2026-12-29T08:00:00', 'Pacific/Auckland'))
  await a.night('2026-12-29', at('2026-12-28T23:00:00', 'Pacific/Auckland'), at('2026-12-29T07:00:00', 'Pacific/Auckland'))
  await a.move('Pacific/Honolulu')
  vi.setSystemTime(at('2026-12-29T08:00:00', 'Pacific/Honolulu'))
  await a.night('2026-12-29', at('2026-12-28T23:00:00', 'Pacific/Honolulu'), at('2026-12-29T07:00:00', 'Pacific/Honolulu'))
  return { list: await a.sleepList() }
})

/** A night still on the phone when the account moves, with another already stored on the day it lands on. */
export const nightUploadedAfterAMove = (env: Env) => account(env, 'Europe/London', async a => {
  vi.setSystemTime(at('2026-05-04T08:00:00', 'Europe/London'))
  await a.night('2026-05-04', at('2026-05-03T23:00:00', 'Europe/London'), at('2026-05-04T07:00:00', 'Europe/London'))
  // Slept in Tokyo, waking on the 5th; uploaded after the return.
  vi.setSystemTime(at('2026-05-06T08:00:00', 'Europe/London'))
  await a.night('2026-05-05', at('2026-05-04T23:00:00', 'Asia/Tokyo'), at('2026-05-05T07:00:00', 'Asia/Tokyo'))
  return { list: await a.sleepList() }
})
