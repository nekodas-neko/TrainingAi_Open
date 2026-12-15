-- #4312: a tombstone for `saved_meals`, so a delete is not undone by a queued write.
--
-- Deleting a saved meal is a hard delete today. A phone that holds a queued create or edit for
-- that id replays it on its next push, and the upsert takes the insert path because the row is
-- gone, so the meal comes back (docs/rules/offline-first-and-storage.md: a server hard delete is
-- invisible to devices that have not synced). A retired row carries `deleted_at` instead. The row
-- stays, so `food_logs.saved_meal_id` and `meal_plan_meals.saved_meal_id` keep pointing at it.
--
-- This column is the whole migration; every existing row stays NULL, which means "live". The
-- server code that writes and filters on it ships in the same PR and reads it only after boot has
-- applied this file.
--
-- Additive only: one nullable column with no default (catalog-only, no rewrite). No existing row is
-- changed, backfilled or deleted.
--
-- Guards: `lock_timeout` so a long reader on saved_meals makes this give up (and ensureSchema retry
-- it on the next boot) rather than queue meal saving behind it; `statement_timeout` as a backstop.
-- Both are SET LOCAL, scoped to this migration's transaction.
--
-- REVERSE (loses only the tombstones recorded since). The claude_ro view lists columns explicitly,
-- so it has to go first or the column drop is refused (#3263); the next boot rebuilds it from
-- claude-ro-views.sql:
--   DROP VIEW IF EXISTS claude_ro.saved_meals;
--   ALTER TABLE saved_meals DROP COLUMN deleted_at;

SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE saved_meals ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
