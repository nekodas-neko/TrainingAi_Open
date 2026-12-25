// #5206, the on-device half: the server now keeps an unfinished workout whose exercises were all
// deleted, and a pull removes the deleted logs, so the phone must not read that row as a workout.
// Real in-memory SQLite.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { DatabaseSync } from 'node:sqlite'

const db = { current: null as DatabaseSync | null }
vi.mock('@/lib/sqlite/sqlite-service', () => ({
  runSQL: vi.fn(async (sql: string, p: unknown[] = []) => { db.current!.prepare(sql).run(...(p as never[])) }),
  querySQL: vi.fn(async (sql: string, p: unknown[] = []) => db.current!.prepare(sql).all(...(p as never[]))),
  withTransaction: vi.fn(),
}))

import { withTransaction } from '@/lib/sqlite/sqlite-service'
import { SQLiteLocalStore } from '../sqlite-backend'

beforeEach(() => {
  db.current = new DatabaseSync(':memory:')
  db.current.exec(`
    CREATE TABLE workout_sessions (id TEXT PRIMARY KEY, session_name TEXT, started_at TEXT, completed_at TEXT,
      session_rpe REAL, updated_at TEXT, deleted_at TEXT, sync_status TEXT);
    CREATE TABLE exercise_logs (id TEXT PRIMARY KEY, workout_session_id TEXT, exercise_name TEXT, muscle_groups TEXT,
      logged_at TEXT, updated_at TEXT, deleted_at TEXT, synced INTEGER, sync_status TEXT DEFAULT 'synced');
    CREATE TABLE sync_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO workout_sessions (id, session_name, started_at, completed_at) VALUES
      ('emptied', 'A', '2026-09-20T01:00:00Z', NULL),
      ('deleted-here', 'B', '2026-09-20T02:00:00Z', NULL),
      ('open', 'C', '2026-09-20T03:00:00Z', NULL),
      ('finished', 'D', '2026-09-20T04:00:00Z', '2026-09-20T05:00:00Z'),
      ('never-had-one', 'E', '2026-09-20T07:00:00Z', NULL);
    INSERT INTO exercise_logs (id, workout_session_id, deleted_at) VALUES
      ('l0', 'emptied', '2026-09-20T06:00:00Z'), ('l1', 'deleted-here', '2026-09-20T06:00:00Z'), ('l2', 'open', NULL);
  `)
})

describe('local workout reads (#5206)', () => {
  it('leave out an unfinished workout whose exercises were all deleted, and keep one that never had any', async () => {
    const rows = await new SQLiteLocalStore().getWorkoutSessions('2026-09-01')
    expect(rows.map(r => r.id)).toEqual(['open', 'finished', 'never-had-one'])
  })

  it('still leave it out after a pull brings the deletion, whether or not this phone held the exercise', async () => {
    vi.mocked(withTransaction).mockImplementation(async (fn: (tx: never) => Promise<unknown>) =>
      fn({ run: async (sql: string, p: unknown[] = []) => { db.current!.prepare(sql).run(...(p as never[])) } } as never) as never)
    db.current!.exec(`UPDATE exercise_logs SET deleted_at = NULL WHERE id = 'l1';
      INSERT INTO workout_sessions (id, session_name, started_at) VALUES ('other-phone', 'F', '2026-09-20T08:00:00Z')`)
    const gone = (id: string, ws: string) => ({
      id, workoutSessionId: ws, exerciseName: 'Keep 5206 Press', muscleGroups: [],
      loggedAt: '2026-09-20T02:00:00Z', updatedAt: '2026-09-20T09:00:00Z', deletedAt: '2026-09-20T09:00:00Z',
    })
    const store = new SQLiteLocalStore()
    await store.applyDelta({ exerciseLogs: [gone('l1', 'deleted-here'), gone('l9', 'other-phone')] } as never)
    expect((await store.getWorkoutSessions('2026-09-01')).map(r => r.id)).toEqual(['open', 'finished', 'never-had-one'])
    expect(await store.getExerciseLogs('other-phone')).toEqual([])
  })
})
