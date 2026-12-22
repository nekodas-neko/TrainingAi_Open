-- #4694: a 7-day challenge between friends (the "Friends' challenges" Trial). One row in
-- `friend_challenges` is the challenge (who made it, which single metric, which seven local days);
-- one row per person in `friend_challenge_members` says who is in it and where they stand.
--
-- Scores are never stored. They are computed on read from each member's own finished, non-deleted
-- workout sessions inside [starts_on, ends_on], with each date taken in the member's own timezone
-- (captured when they accept), so nothing a phone sends can move a figure and nothing is left to
-- go stale. `mode` defaults to 'versus' so a later team mode needs no migration; today the CHECK
-- allows only that value.
--
-- Everyone is invited when the challenge is made, so a member holds one of five `slot`s and
-- (challenge_id, slot) is unique: five members is a limit the database enforces, not only the route.
-- Both user columns cascade, so deleting either account takes its rows with it.
--
-- Add-only: two new empty tables, nothing existing touched, nothing to backfill. CHECKs fail closed.
--
-- REVERSE (drops only what these tables hold; nothing else references them):
--   DROP VIEW IF EXISTS claude_ro.friend_challenge_members; DROP VIEW IF EXISTS claude_ro.friend_challenges;
--   DROP TABLE IF EXISTS friend_challenge_members; DROP TABLE IF EXISTS friend_challenges;
--   (the views select from the tables, so the DROP TABLEs fail without the DROP VIEWs; the boot
--   rebuild recreates the claude_ro views from claude-ro-views.sql)

SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE IF NOT EXISTS friend_challenges (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  metric      text NOT NULL,
  mode        text NOT NULL DEFAULT 'versus',
  starts_on   date NOT NULL,
  ends_on     date NOT NULL,
  status      text NOT NULL DEFAULT 'active',
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT friend_challenges_metric_check CHECK (metric IN ('sessions', 'volume')),
  CONSTRAINT friend_challenges_mode_check CHECK (mode IN ('versus')),
  CONSTRAINT friend_challenges_status_check CHECK (status IN ('active', 'cancelled')),
  CONSTRAINT friend_challenges_seven_days_check CHECK (ends_on = starts_on + 6)
);

CREATE INDEX IF NOT EXISTS friend_challenges_creator_idx ON friend_challenges (creator_id);

CREATE TABLE IF NOT EXISTS friend_challenge_members (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  challenge_id  uuid NOT NULL REFERENCES friend_challenges(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  slot          smallint NOT NULL,
  state         text NOT NULL DEFAULT 'invited',
  timezone      text,
  invited_at    timestamptz NOT NULL DEFAULT now(),
  responded_at  timestamptz,
  CONSTRAINT friend_challenge_members_one_per_user_key UNIQUE (challenge_id, user_id),
  CONSTRAINT friend_challenge_members_slot_key UNIQUE (challenge_id, slot),
  CONSTRAINT friend_challenge_members_slot_check CHECK (slot BETWEEN 1 AND 5),
  CONSTRAINT friend_challenge_members_state_check CHECK (state IN ('invited', 'accepted', 'declined', 'left')),
  -- a score needs a timezone: no one is accepted without the one their days are cut in
  CONSTRAINT friend_challenge_members_accepted_tz_check CHECK (state <> 'accepted' OR timezone IS NOT NULL)
);

-- "My challenges" starts from the user.
CREATE INDEX IF NOT EXISTS friend_challenge_members_user_idx ON friend_challenge_members (user_id);
