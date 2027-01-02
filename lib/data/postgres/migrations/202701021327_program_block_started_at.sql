-- #5320. When the person last tapped "Start a new block" on an AI-planned program. NULL means never.
-- `cycle_anchor_at` cannot say it: working the block's start out from history writes that column too.
-- Nothing reads or writes this yet. Additive: no row, column or value is changed.

SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE programs ADD COLUMN IF NOT EXISTS block_started_at timestamptz;
