-- #5365. How many training weeks one block of an AI-planned program runs. NULL means automatic: the phase
-- set's windows, or the built-in ones. Nothing reads or writes it yet.
--
-- Not `total_weeks`: the AI builder saved a 12 there that nobody chose, and an older copy of the app would
-- write it back. Additive: no row, column or value is changed.

SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE programs ADD COLUMN IF NOT EXISTS block_weeks integer;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'programs_block_weeks_check'
                 AND conrelid = 'public.programs'::regclass) THEN
    ALTER TABLE programs
      ADD CONSTRAINT programs_block_weeks_check CHECK (block_weeks BETWEEN 4 AND 14);
  END IF;
END $$;
