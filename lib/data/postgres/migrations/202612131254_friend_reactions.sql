-- #4680: a reaction on a friend's personal record or finished session (the "Friends' reactions"
-- Trial). One row says "from_user_id reacted to the event event_id, which belongs to to_user_id".
--
-- Events are not stored: the friends feed derives them live from `personal_records` and
-- `workout_sessions`, and this table names one by the row it comes from (`event_kind` + `event_id`).
-- `event_id` therefore has no foreign key, one column pointing at two tables; a reaction whose event
-- has gone is simply never read, because every read goes through the owner's current events.
--
-- A reaction is seen by the event's owner and the person who reacted, nobody else, and only while
-- the two are accepted friends (the routes check `friendships` on every read and write). Removing a
-- reaction sets `deleted_at` rather than deleting the row, so it stays a tombstone and a second tap
-- revives the same row.
--
-- Add-only: one new empty table, nothing existing touched, nothing to backfill. Both user columns
-- cascade, so deleting either account takes the reaction with it (account deletion needs no list).
--
-- The CHECKs fail closed: a kind outside the fixed sets, or someone reacting to their own event,
-- cannot be written by any code path. The routes refuse both first with a proper answer.
--
-- REVERSE (drops only what this table holds; nothing else references it):
--   DROP VIEW IF EXISTS claude_ro.friend_reactions; DROP TABLE IF EXISTS friend_reactions;
--   (the view selects from the table, so the DROP TABLE fails without the DROP VIEW; the boot
--   rebuild recreates the claude_ro views from claude-ro-views.sql)

SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE IF NOT EXISTS friend_reactions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_kind     text NOT NULL,
  event_id       uuid NOT NULL,
  from_user_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reaction_kind  text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz,
  CONSTRAINT friend_reactions_one_per_kind_key UNIQUE (event_kind, event_id, from_user_id, reaction_kind),
  CONSTRAINT friend_reactions_event_kind_check CHECK (event_kind IN ('pr', 'session')),
  CONSTRAINT friend_reactions_reaction_kind_check CHECK (reaction_kind IN ('cheer', 'strong', 'fire')),
  CONSTRAINT friend_reactions_not_self_check CHECK (from_user_id <> to_user_id)
);

-- "Reactions to my events, newest first" and "what have I reacted to"; the unique index above
-- serves a lookup by event.
CREATE INDEX IF NOT EXISTS friend_reactions_to_user_idx ON friend_reactions (to_user_id, created_at);
CREATE INDEX IF NOT EXISTS friend_reactions_from_user_idx ON friend_reactions (from_user_id);
