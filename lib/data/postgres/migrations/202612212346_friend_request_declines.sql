-- #4946 (part of #4942, item 4): remember a declined friend request, so the same person cannot ask
-- the same person again for 14 days. The trainer path already does this (#4654,
-- `REQUEST_COOLDOWN_DAYS`), with a `revoked` row it keeps.
--
-- Why a table of its own rather than a `declined` status on `friendships`: a decline still deletes
-- the friendship row, exactly as before, so every read of `friendships` (friends list, the two
-- pending lists, `activeFriendship`, `getFriendIds`, feed, profile, lifts, challenges, reactions,
-- saved meals, the export and the claude_ro view) stays correct with no change at all. A `declined`
-- row would have needed every one of those to learn to skip it, and the pair's unique key would
-- then hold a dead row that a later request has to revive. One reader needs the decline: sending a
-- request. It reads this table and nothing else does.
--
-- One row per (requester, recipient): `requester_id` asked and `recipient_id` said no. A second
-- decline after the cool-off moves `declined_at` forward. Nothing here says the other direction: the
-- recipient asking the requester is never blocked, and clears the row.
--
-- Add-only: one new empty table, nothing existing touched, nothing to backfill. Both user columns
-- cascade, so deleting either account takes the row with it (account deletion needs no list).
-- The CHECK fails closed: no one can decline themself. The slice never tries.
--
-- REVERSE (drops only what this table holds; nothing else references it):
--   DROP VIEW IF EXISTS claude_ro.friend_request_declines; DROP TABLE IF EXISTS friend_request_declines;
--   (the view selects from the table, so the DROP TABLE fails without the DROP VIEW; the boot
--   rebuild recreates the claude_ro views from claude-ro-views.sql)

SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE IF NOT EXISTS friend_request_declines (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  declined_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT friend_request_declines_pair_key UNIQUE (requester_id, recipient_id),
  CONSTRAINT friend_request_declines_not_self_check CHECK (requester_id <> recipient_id)
);

-- The unique index above serves the send-time lookup by requester; this one serves the cascade when
-- the recipient's account is deleted.
CREATE INDEX IF NOT EXISTS friend_request_declines_recipient_idx ON friend_request_declines (recipient_id);
