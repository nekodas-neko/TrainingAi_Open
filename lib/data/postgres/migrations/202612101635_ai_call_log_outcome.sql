-- #4474: `ai_call_log` had only `ok`, so a call the person left (#4466) was told apart by a naming
-- trick: logged `ok = true` under the section `<section>-stopped`. This gives the table a real
-- `outcome` and drops the trick.
--
--   1. `outcome text NOT NULL DEFAULT 'ok'`, CHECK in ('ok', 'failed', 'stopped'). The constant
--      default makes the ADD COLUMN a catalogue change with no table rewrite, and the CHECK is
--      satisfied by the default, so it scans nothing that can fail.
--   2. Backfill, same file: `stopped` where the section ends `-stopped`, `failed` where `ok` is
--      false, `ok` otherwise (the default, so nothing to write). The `-stopped` suffix comes off
--      `section` on those rows, so there is one shape from here on.
--   3. `ok` stays, is still written, and stays true for `ok` and `stopped`, false for `failed`:
--      every reader that only knows `ok` keeps working through a deploy and a rollback.
--
-- Size and lock: the table is pruned at 30 days on write (adapter.ts `insertAiCallLog`) and holds
-- one row per model request, a few a day for one owner, so it is hundreds of rows, never millions.
-- One UPDATE over them is a few milliseconds, so it is not chunked. `lock_timeout` makes this give
-- up (ensureSchema tries again only when the process next starts: until then the new code's log
-- inserts fail quietly and the admin usage page errors, so restart the service if the deploy log
-- shows this file did not apply) rather than queue every AI-call write behind it;
-- `statement_timeout` is the backstop. Both are SET LOCAL, scoped to this transaction. Nothing is
-- deleted.
--
-- Idempotent: the backfill touches only rows still at the default `outcome = 'ok'` that carry an
-- old-shape marker (suffix, or `ok = false`). A second run finds none: the suffix is gone, and a
-- row the new code wrote as `failed` or `stopped` is not at the default. A section that merely
-- contains the word (`stopped-x`, `x-stopped-y`) has no suffix and is left alone.
--
-- REVERSE the backfill (puts the suffix back on stopped rows, so the PREVIOUS release's code reads
-- them as it always did; it also covers stopped rows the new code wrote). Run it before, or right
-- after, rolling the app back; the `outcome` column can stay, the old code never selects it:
--   UPDATE ai_call_log SET section = section || '-stopped'
--    WHERE outcome = 'stopped' AND section NOT LIKE '%-stopped';
-- After a REVERSE, running this file again does not strip the suffix (those rows are already
-- `stopped`, and the backfill only touches rows at the default). To roll forward again, run:
--   UPDATE ai_call_log SET section = left(section, length(section) - length('-stopped'))
--    WHERE outcome = 'stopped' AND section LIKE '%-stopped';
-- Rows the previous release's code writes after this migration (a deploy's overlap, or a rollback
-- without the reverse) keep the old shape with `outcome = 'ok'`. The usage readout reads them by the
-- same rule as the backfill below, so they are counted right without being rewritten.
-- Dropping the column (not needed for a rollback) must drop the claude_ro view first (#3246); the
-- next boot rebuilds it from claude-ro-views.sql:
--   DROP VIEW IF EXISTS claude_ro.ai_call_log;
--   ALTER TABLE ai_call_log DROP COLUMN outcome;

SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE ai_call_log
  ADD COLUMN IF NOT EXISTS outcome text NOT NULL DEFAULT 'ok'
  CONSTRAINT ai_call_log_outcome_check CHECK (outcome IN ('ok', 'failed', 'stopped'));

UPDATE ai_call_log
   SET outcome = CASE WHEN section LIKE '%-stopped' THEN 'stopped' ELSE 'failed' END,
       section = CASE WHEN section LIKE '%-stopped' THEN left(section, length(section) - length('-stopped')) ELSE section END
 WHERE outcome = 'ok' AND (section LIKE '%-stopped' OR NOT ok);
