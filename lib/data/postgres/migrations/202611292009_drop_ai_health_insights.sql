-- #3787: drop the physical `ai_health_insights` table. The AI insight cache and its readers and
-- writers (daily digest, weekly digest, session explain, session recap, health insight) were
-- removed in #3786 and #3865 (live since 1.533.0); the table is a disconnected leftover that no
-- query names, and it is no longer in `schema.ts`.
--
-- This is a data-dropping migration. The rows are cached model prose, regenerable and read by no
-- route: 172 rows in the owner's view, written 28 Jun to 29 Oct, none since (production count,
-- 29 Nov). The owner confirmed the drop on 16 Nov (#3787). The snapshot is the release's
-- pre-migration database backup.
--
-- The only foreign key is the table's own `user_id -> users(id)`, which goes with it; nothing
-- references the table. Both statements are idempotent, so a fresh database (CI) and production
-- (once) behave the same.

-- The claude_ro view depends on the table, so it goes first. Dropped BY NAME rather than with
-- CASCADE so the blast radius is written down. The claude_ro schema is rebuilt from
-- claude-ro-views.sql on every migrate run, which no longer contains this view.
DROP VIEW IF EXISTS claude_ro.ai_health_insights;

DROP TABLE IF EXISTS ai_health_insights;
