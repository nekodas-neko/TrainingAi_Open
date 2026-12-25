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

import { SQLiteLocalStore } from '../sqlite-backend'

beforeEach(() => {
  db.current = new DatabaseSync(':memory:')
  db.current.exec(`
    CREATE TABLE workout_sessions (id TEXT PRIMARY KEY, session_name TEXT, started_at TEXT, completed_at TEXT,
      session_rpe REAL, updated_at TEXT, deleted_at TEXT, sync_status TEXT);
    CREATE TABLE exercise_logs (id TEXT PRIMARY KEY, workout_session_id TEXT, deleted_at TEXT);
    INSERT INTO workout_sessions (id, session_name, started_at, completed_at) VALUES
      ('emptied', 'A', '2026-09-20T01:00:00Z', NULL),
      ('deleted-here', 'B', '2026-09-20T02:00:00Z', NULL),
      ('open', 'C', '2026-09-20T03:00:00Z', NULL),
      ('finished', 'D', '2026-09-20T04:00:00Z', '2026-09-20T05:00:00Z');
    INSERT INTO exercise_logs VALUES ('l1', 'deleted-here', '2026-09-20T06:00:00Z'), ('l2', 'open', NULL);
  `)
})

describe('local workout reads (#5206)', () => {
  it('leave out an unfinished workout with no exercise left, pulled or deleted here', async () => {
    const rows = await new SQLiteLocalStore().getWorkoutSessions('2026-09-01')
    expect(rows.map(r => r.id)).toEqual(['open', 'finished'])
  })
})
