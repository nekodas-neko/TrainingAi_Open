// #5235 — shared fixtures: a person whose nights come from Health Connect, on a clock the test moves.
// All numbers are made up.
import { randomUUID } from 'node:crypto'
import { vi } from 'vitest'
import { fromZonedTime } from 'date-fns-tz'
import { shiftDateStr, todayInTz } from '@trainingai/shared/date-utils'
import type { AcceptedHealthConnectRecord } from '@trainingai/shared/validation/health-connect-import'
import type { WorkoutRepository } from '@/lib/data/repository'
import { getPool } from '../client'

export const WATCH = 'com.test.watch'

export const realToday = (tz: string) => todayInTz(tz)

/** `HH:mm` on a local day, as an instant. */
export const at = (day: string, time: string, tz: string) => fromZonedTime(`${day}T${time}:00`, tz).toISOString()

/** Moves `Date` only, so the database's own timers keep running. */
export function setClock(day: string, time: string, tz: string) {
  vi.setSystemTime(new Date(at(day, time, tz)))
}

export async function newPerson(users: string[], tz: string) {
  const user = randomUUID()
  users.push(user)
  await getPool().query('INSERT INTO users(id,email,timezone) VALUES($1,$2,$3)', [user, `${user}@example.invalid`, tz])
  return user
}

const base = (id: string, start: string, end = start) =>
  ({ id, sourcePackage: WATCH, start, end, recordingMethod: 2, modifiedAt: end })

/** The night that ends on the morning of `day`, with its readings. `seed` varies the made-up values. */
export function night(day: string, tz: string, seed = 0, opts: { from?: string; to?: string; hrv?: number } = {}): AcceptedHealthConnectRecord[] {
  const evening = shiftDateStr(day, -1)
  const start = at(evening, opts.from ?? '22:30', tz)
  const end = at(day, opts.to ?? '06:30', tz)
  return [
    { ...base(`sleep-${day}`, start, end), type: 'SleepSession', stages: [] },
    { ...base(`hrv-${day}`, at(day, '02:00', tz)), type: 'HeartRateVariabilityRmssd', value: opts.hrv ?? 40 + (seed % 5) * 3 },
    { ...base(`rhr-${day}`, at(day, '03:00', tz)), type: 'RestingHeartRate', value: 52 + (seed % 4) },
  ]
}

export function steps(day: string, tz: string, count: number, id = `steps-${day}`): AcceptedHealthConnectRecord {
  return { ...base(id, at(day, '18:00', tz), at(day, '19:00', tz)), type: 'Steps', value: count }
}

export async function importBatch(repo: WorkoutRepository, user: string, tz: string, records: AcceptedHealthConnectRecord[], deleted: string[] = []) {
  await repo.applyHealthConnectBatch(user, { records, deleted }, tz)
  while (((await repo.rebuildHealthConnect(user, tz)) as { pending?: boolean }).pending);
}

export interface StoredDay { day: string; readiness: number | null; sleep: number | null; activity: number | null }

export async function storedDays(user: string): Promise<StoredDay[]> {
  return (await getPool().query(
    `SELECT day::text AS day, readiness_score AS readiness, sleep_score AS sleep, activity_score AS activity
       FROM oura_daily_derived WHERE user_id=$1 ORDER BY day`, [user])).rows
}

export const scored = (rows: StoredDay[]) => ({
  readiness: rows.filter(r => r.readiness != null).map(r => r.day),
  sleep: rows.filter(r => r.sleep != null).map(r => r.day),
})
