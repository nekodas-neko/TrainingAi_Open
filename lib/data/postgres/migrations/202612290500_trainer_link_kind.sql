-- #4877 part 1. A link has a kind: 'trainer', or 'programs' (the receiver accepted programs from the
-- sender and nothing else). Every existing row is a trainer link and takes that value from the default.
--
-- One ordered pair may now hold one row of EACH kind, so a request of one kind never has to rewrite
-- the other kind's row. The pair's unique key is therefore widened to include the kind. No row, column
-- or value is removed.
--
-- A programs link must never be read as a trainer link: every reader asks for the kind
-- (`lib/data/postgres/slices/trainer.ts`). Code from before this migration does not, so rolling the
-- app back once programs links exist would count them as trainer links.

SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE trainer_relationships ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'trainer';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'trainer_relationships_kind_check'
                 AND conrelid = 'public.trainer_relationships'::regclass) THEN
    ALTER TABLE trainer_relationships
      ADD CONSTRAINT trainer_relationships_kind_check CHECK (kind IN ('trainer', 'programs'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'trainer_relationships_pair_kind_key'
                 AND conrelid = 'public.trainer_relationships'::regclass) THEN
    ALTER TABLE trainer_relationships
      ADD CONSTRAINT trainer_relationships_pair_kind_key UNIQUE (trainer_id, trainee_id, kind);
  END IF;
END $$;

ALTER TABLE trainer_relationships DROP CONSTRAINT IF EXISTS trainer_relationships_pair_key;
