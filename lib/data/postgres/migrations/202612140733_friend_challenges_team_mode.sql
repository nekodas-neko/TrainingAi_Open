-- #4718: "Team week", a shared weekly target between friends, as a second mode of the friend
-- challenge. One row of `friend_challenges` is still the challenge; a team week is the same row
-- with `mode = 'team'` and a `target` (sessions, or kg of volume, depending on `metric`) that the
-- whole group fills together.
--
-- `mode` already exists: it was created in #4694 as NOT NULL DEFAULT 'versus' with a CHECK that
-- allowed only that value, so a team mode would need no new column. Existing rows keep 'versus'
-- (the API calls it "compete"); nothing is backfilled and no row is rewritten. This migration only
-- widens that CHECK to allow 'team' and adds the nullable `target`.
--
-- The two CHECKs on `target` fail closed: a target is positive when present, and a team week
-- always has one. A compete challenge never does (the route's Zod refuses it; the old rows have NULL).
--
-- Add-only: two new nullable columns; the one replaced CHECK is strictly wider than the old one, so
-- every existing row still satisfies it. The table is tiny and the lock is held for milliseconds.
--
-- REVERSE (only safe while no team week exists; delete those rows first or the CHECK fails):
--   ALTER TABLE friend_challenges DROP CONSTRAINT friend_challenges_team_target_check;
--   ALTER TABLE friend_challenges DROP CONSTRAINT friend_challenges_target_check;
--   ALTER TABLE friend_challenges DROP CONSTRAINT friend_challenges_mode_check;
--   ALTER TABLE friend_challenges ADD CONSTRAINT friend_challenges_mode_check CHECK (mode IN ('versus'));
--   DROP VIEW IF EXISTS claude_ro.friend_challenges;
--   ALTER TABLE friend_challenges DROP COLUMN target;
--   DROP VIEW IF EXISTS claude_ro.friend_challenge_members;
--   ALTER TABLE friend_challenge_members DROP COLUMN accepted_at;
--   (the boot rebuild recreates the claude_ro views from claude-ro-views.sql)

SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE friend_challenges ADD COLUMN IF NOT EXISTS target integer;

-- When a member accepted. A leave overwrites `responded_at`, so without this a team week could not
-- tell where a left member's share starts. Nullable: rows that already exist are compete rows,
-- which never read it, and a team read falls back to `responded_at` if it is ever missing.
ALTER TABLE friend_challenge_members ADD COLUMN IF NOT EXISTS accepted_at timestamptz;

ALTER TABLE friend_challenges DROP CONSTRAINT IF EXISTS friend_challenges_mode_check;
ALTER TABLE friend_challenges ADD CONSTRAINT friend_challenges_mode_check CHECK (mode IN ('versus', 'team'));

ALTER TABLE friend_challenges DROP CONSTRAINT IF EXISTS friend_challenges_target_check;
ALTER TABLE friend_challenges ADD CONSTRAINT friend_challenges_target_check CHECK (target IS NULL OR target > 0);

ALTER TABLE friend_challenges DROP CONSTRAINT IF EXISTS friend_challenges_team_target_check;
ALTER TABLE friend_challenges ADD CONSTRAINT friend_challenges_team_target_check
  CHECK ((mode = 'team') = (target IS NOT NULL));
