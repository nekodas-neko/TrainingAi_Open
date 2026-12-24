-- #3374: a night carries two HRVs. `body_metrics.hrv_ms` holds our overnight figure and readiness
-- reads it, while the Sleep Score reads `sleep_sessions.average_hrv_ms`, the source's own average.
-- This gives ours a place on the night's row, beside the source's.
--
--   overnight_hrv_ms  our HRV for the night, in ms. NULL means we have none, which is every existing
--                     row. `average_hrv_ms` keeps the source's average and is not touched.
--
-- Shipped alone (CLAUDE.md: a migration never rides in a batch with anything else). Nothing reads or
-- writes the column yet; the writer, the Sleep Score's read and the backfill follow in a later
-- release, so this changes no score, baseline or trend.
--
-- Additive only: one nullable column with no default, so it is a catalog change and no row is
-- rewritten. ADD COLUMN still takes ACCESS EXCLUSIVE, briefly.
--
-- Guards: `lock_timeout` so a long reader on sleep_sessions makes this give up (and ensureSchema
-- retry it on the next boot) rather than queue reads behind it; `statement_timeout` as a backstop.
-- Both are SET LOCAL, scoped to this migration's transaction.
--
-- REVERSE (loses whatever has been written to the column since). The claude_ro view lists columns
-- explicitly, so it has to go first or the column drop is refused (#3263); the next boot rebuilds it:
--   DROP VIEW IF EXISTS claude_ro.sleep_sessions;
--   ALTER TABLE sleep_sessions DROP COLUMN overnight_hrv_ms;

SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE sleep_sessions ADD COLUMN IF NOT EXISTS overnight_hrv_ms DOUBLE PRECISION;
