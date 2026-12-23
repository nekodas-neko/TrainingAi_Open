-- #5019 (PR 1 of 3): keys for a person's own AI assistant to read their training history. Owner,
-- 2026-12-23: a read-only connection. This migration is only the table; nothing issues or accepts a
-- key yet. One row per key.
--
-- **Only a hash is stored, never the key.** `key_hash` is the lowercase hex SHA-256 of the key,
-- which is shown once when it is made. `last4` is the key's last four characters, so the person can
-- tell their keys apart. No pepper: the key is 256 random bits (`lib/auth/assistant-key-hash.ts`).
--
-- `areas` is what the key may read: at least one, from a fixed set, so a key with no areas or a
-- misspelt one cannot be written. `expires_at` null means the key does not expire; `revoked_at` set
-- means it is switched off. A revoked row is kept, so the list shows what happened to a key.
--
-- Server-only: nothing on the device reads this table. Not in the user export (credential
-- material). `claude_ro` withholds `key_hash`. Deleting or resetting the account removes the rows.
--
-- Add-only: one new empty table, nothing existing touched, nothing to backfill.
--
-- REVERSE (drops only what this table holds; nothing else references it):
--   DROP VIEW IF EXISTS claude_ro.assistant_keys; DROP TABLE IF EXISTS assistant_keys;
--   (the view selects from the table, so the DROP TABLE fails without the DROP VIEW; the boot
--   rebuild recreates the claude_ro views from claude-ro-views.sql)

SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE IF NOT EXISTS assistant_keys (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name          text NOT NULL,
  key_hash      text NOT NULL,
  last4         text NOT NULL,
  areas         text[] NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_used_at  timestamptz,
  expires_at    timestamptz,
  revoked_at    timestamptz,

  -- The unique index is also the lookup index for a presented key.
  CONSTRAINT assistant_keys_key_hash_key UNIQUE (key_hash),
  CONSTRAINT assistant_keys_key_hash_check CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT assistant_keys_last4_check CHECK (last4 ~ '^[A-Za-z0-9_-]{4}$'),
  CONSTRAINT assistant_keys_name_check CHECK (char_length(name) BETWEEN 1 AND 80 AND btrim(name) <> ''),
  CONSTRAINT assistant_keys_areas_check CHECK (
    cardinality(areas) >= 1
    AND areas <@ ARRAY['body', 'training', 'cardio', 'sleep_recovery', 'food', 'injuries']::text[]
  ),
  CONSTRAINT assistant_keys_expiry_check CHECK (expires_at IS NULL OR expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS assistant_keys_user_idx ON assistant_keys (user_id);

COMMENT ON TABLE assistant_keys IS
  '#5019: read-only keys for a person''s own AI assistant. Stores only the SHA-256 of each key.';
COMMENT ON COLUMN assistant_keys.key_hash IS
  'Lowercase hex SHA-256 of the key, which is shown once and never stored. Withheld from claude_ro and the export.';
