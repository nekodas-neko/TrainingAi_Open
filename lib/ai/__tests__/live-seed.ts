// #4504 — the made-up account the live measurement's Coach cases read. Public repo: every name and
// number here is invented. It is written to a SCRATCH database only (`assertScratchDatabase` in
// `live-harness.ts` refuses `trainingai_dev` and any database with more than one user).
//
// What it holds: one user, one food-log day (today), six weeks of volume for two muscles (chest and
// back), and one program lift carrying a stored preference.
import { and, eq, sql } from 'drizzle-orm'
import { todayInTz, shiftDateStr } from '@trainingai/shared/date-utils'
import * as s from '@/lib/data/postgres/schema'
import { getDb } from '@/lib/data/postgres/client'
import { assertScratchDatabase } from './live-harness'

export const SEED_TZ = 'Australia/Brisbane'
export const SEED = {
  email: 'live-ai-seed@example.invalid',
  userId: '00000000-0000-4000-8000-00000000a501',
  programId: '00000000-0000-4000-8000-00000000a502',
  programSessionId: '00000000-0000-4000-8000-00000000a503',
  benchExerciseId: '00000000-0000-4000-8000-00000000a504',
  rowExerciseId: '00000000-0000-4000-8000-00000000a505',
  mealTypeId: '00000000-0000-4000-8000-00000000a506',
  foodItemId: '00000000-0000-4000-8000-00000000a507',
  foodItem2Id: '00000000-0000-4000-8000-00000000a508',
  mealGroupId: '00000000-0000-4000-8000-00000000a509',
  preferenceId: '00000000-0000-4000-8000-00000000a50a',
  sessionExerciseId: '00000000-0000-4000-8000-00000000a50b',
} as const
export const SEED_LIFT = 'Seed Barbell Bench Press'
const SEED_ROW_LIFT = 'Seed Cable Row'

/** Every uuid the seed writes by id. A recorded response may hold these and no other. */
export const SEED_UUIDS: ReadonlySet<string> = new Set(Object.values(SEED).filter(v => /^[0-9a-f-]{36}$/.test(v)))

/**
 * Writes the account. Idempotent for a database that holds only this user. Refuses a database that is
 * not a scratch one (name `trainingai_dev`, or another user present).
 */
export async function seedScratch(databaseUrl: string | undefined = process.env.DATABASE_URL): Promise<void> {
  const db = getDb()
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(s.users).where(sql`${s.users.id} <> ${SEED.userId}`)
  assertScratchDatabase(databaseUrl, n + 1)

  await db.insert(s.users).values({
    id: SEED.userId, email: SEED.email, name: 'Seed Person', displayName: 'Seed', isActive: true,
    timezone: SEED_TZ, heightCm: 178, dateOfBirth: '1990-06-15', sex: 'male', calorieGoal: 2500, calorieGoalType: 'maintain',
  }).onConflictDoNothing()

  await db.insert(s.exerciseLibrary).values([
    { id: SEED.benchExerciseId, name: SEED_LIFT, muscles: [{ muscle: 'chest', role: 'main' }, { muscle: 'triceps', role: 'secondary' }], equipment: ['barbell'], exerciseType: 'weighted' },
    { id: SEED.rowExerciseId, name: SEED_ROW_LIFT, muscles: [{ muscle: 'back', role: 'main' }, { muscle: 'biceps', role: 'secondary' }], equipment: ['cable'], exerciseType: 'weighted' },
    // A few more made-up lifts, so the program builder and the builder chat have a pool to pick and swap from
    // when the scratch database's library is bare.
    { name: 'Seed Dumbbell Fly', muscles: [{ muscle: 'chest', role: 'main' }], equipment: ['dumbbell'], exerciseType: 'weighted' },
    { name: 'Seed Lat Pulldown', muscles: [{ muscle: 'back', role: 'main' }, { muscle: 'biceps', role: 'secondary' }], equipment: ['cable', 'machine'], exerciseType: 'weighted' },
    { name: 'Seed Barbell Squat', muscles: [{ muscle: 'quads', role: 'main' }, { muscle: 'glutes', role: 'secondary' }], equipment: ['barbell'], exerciseType: 'weighted' },
    { name: 'Seed Machine Leg Press', muscles: [{ muscle: 'quads', role: 'main' }, { muscle: 'glutes', role: 'secondary' }], equipment: ['machine'], exerciseType: 'weighted' },
  ]).onConflictDoNothing()

  // The program the lift sits in, so the "too heavy" button has a real lift to point at.
  await db.insert(s.programs).values({ id: SEED.programId, userId: SEED.userId, name: 'Seed Program', isActive: true, trainingGoal: 'hypertrophy' }).onConflictDoNothing()
  await db.insert(s.programSessions).values({ id: SEED.programSessionId, programId: SEED.programId, name: 'Seed Day A', position: 0 }).onConflictDoNothing()
  await db.insert(s.sessionExercises).values({
    id: SEED.sessionExerciseId, sessionId: SEED.programSessionId, exerciseName: SEED_LIFT, exerciseId: SEED.benchExerciseId,
    muscleGroups: ['chest'], position: 0, exerciseRole: 'primary',
  }).onConflictDoNothing()

  // A weight, so the meal plan has a calorie budget to size against (it refuses without one).
  const [haveWeight] = await db.select({ n: sql<number>`count(*)::int` }).from(s.bodyMetrics).where(eq(s.bodyMetrics.userId, SEED.userId))
  if (!haveWeight.n) await db.insert(s.bodyMetrics).values({ userId: SEED.userId, date: todayInTz(SEED_TZ), weightKg: 80 })

  // The lift's stored preference: a rep range and a rest.
  await db.insert(s.exercisePreferences).values({
    id: SEED.preferenceId, userId: SEED.userId, exerciseId: SEED.benchExerciseId, exerciseName: SEED_LIFT,
    repMin: 6, repMax: 10, restSec: 150, source: 'editor',
  }).onConflictDoNothing()

  // One food-log day: today, two items under one meal type.
  await db.insert(s.mealTypes).values({ id: SEED.mealTypeId, userId: SEED.userId, name: 'Lunch', sortOrder: 1, timeStartHour: 11, timeEndHour: 15 }).onConflictDoNothing()
  await db.insert(s.foodItems).values([
    { id: SEED.foodItemId, userId: SEED.userId, name: 'Seed chicken wrap', servingSizeG: 250, calories: 520, proteinG: 38, carbsG: 46, fatG: 18, source: 'manual' },
    { id: SEED.foodItem2Id, userId: SEED.userId, name: 'Seed apple', servingSizeG: 180, calories: 95, proteinG: 0.5, carbsG: 25, fatG: 0.3, source: 'manual' },
  ]).onConflictDoNothing()
  const today = todayInTz(SEED_TZ)
  const noon = new Date(`${today}T12:00:00+10:00`)
  const [haveLogs] = await db.select({ n: sql<number>`count(*)::int` }).from(s.foodLogs).where(and(eq(s.foodLogs.userId, SEED.userId), eq(s.foodLogs.date, today)))
  if (!haveLogs.n) {
    await db.insert(s.foodLogs).values([SEED.foodItemId, SEED.foodItem2Id].map(foodItemId => ({
      userId: SEED.userId, date: today, mealTypeId: SEED.mealTypeId, foodItemId, mealGroupId: SEED.mealGroupId, mealGroupName: 'Lunch', loggedAt: noon,
    })))
  }

  // Six weeks of volume for chest and back: one session a week, two exercises, three sets each.
  const [haveSessions] = await db.select({ n: sql<number>`count(*)::int` }).from(s.workoutSessions).where(eq(s.workoutSessions.userId, SEED.userId))
  if (!haveSessions.n) {
    for (let week = 6; week >= 1; week--) {
      const day = shiftDateStr(today, -7 * week)
      const startedAt = new Date(`${day}T10:00:00+10:00`)
      const [ws] = await db.insert(s.workoutSessions).values({
        userId: SEED.userId, programSessionId: SEED.programSessionId, sessionName: 'Seed Day A', startedAt, completedAt: new Date(startedAt.getTime() + 3_600_000),
      }).returning({ id: s.workoutSessions.id })
      for (const [name, exerciseId, muscle, base] of [[SEED_LIFT, SEED.benchExerciseId, 'chest', 60], [SEED_ROW_LIFT, SEED.rowExerciseId, 'back', 50]] as const) {
        const weight = base + (6 - week) * 2.5
        const [el] = await db.insert(s.exerciseLogs).values({
          workoutSessionId: ws.id, exerciseName: name, exerciseId, muscleGroups: [muscle], loggedAt: startedAt, volume: weight * 8 * 3, avgReps: 8,
        }).returning({ id: s.exerciseLogs.id })
        await db.insert(s.setLogs).values([1, 2, 3].map(setNumber => ({ exerciseLogId: el.id, setNumber, weightKg: weight, reps: 8, useFor1rm: setNumber === 1 })))
      }
    }
  }
}
