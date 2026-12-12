-- #4145: deleting a program was a hard DELETE, so nothing could undo it and a device that had not
-- synced yet could never learn the program was gone. A tombstone (`deleted_at`) keeps the row, and
-- everything that hangs off it (sessions, plan rows, phase set), in place until the owner decides
-- what purges. Nothing purges in this change.
--
-- Two parts:
--   1. programs.deleted_at, nullable, no default, nothing back-filled. Programs deleted before this
--      are already gone and stay gone.
--   2. (user_id, name) was a plain UNIQUE constraint. With tombstones kept, a deleted "Push Pull"
--      would block the person from ever creating another "Push Pull" (23505). It becomes a unique
--      index over live rows only, the same shape program_sessions used (271). No existing row fails
--      it: the old constraint was stricter, and nothing is tombstoned at migration time.
--
-- Guards: `lock_timeout` so a long reader on programs makes this give up (ensureSchema retries it on
-- the next boot) rather than queue every program read behind it; `statement_timeout` as a backstop.
-- Both are SET LOCAL, scoped to this migration's transaction. The index build scans one row per
-- program, tens per person, so it is not worth doing CONCURRENTLY.
--
-- REVERSE (loses only the undo; any tombstoned program would come back as a plain row, so hard-delete
-- tombstones first if they must stay deleted). The claude_ro view lists columns explicitly, so it has
-- to go first or the column drop is refused (#3246); the next boot rebuilds it from claude-ro-views.sql:
--   DROP VIEW IF EXISTS claude_ro.programs;
--   DROP INDEX IF EXISTS programs_user_id_name_live;
--   DELETE FROM programs WHERE deleted_at IS NOT NULL;
--   ALTER TABLE programs ADD CONSTRAINT programs_user_id_name_key UNIQUE (user_id, name);
--   ALTER TABLE programs DROP COLUMN deleted_at;

SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE programs ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

ALTER TABLE programs DROP CONSTRAINT IF EXISTS programs_user_id_name_key;

CREATE UNIQUE INDEX IF NOT EXISTS programs_user_id_name_live
  ON programs (user_id, name)
  WHERE deleted_at IS NULL;
