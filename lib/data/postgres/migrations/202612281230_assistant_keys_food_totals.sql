-- #5287: a narrower permission for an assistant key, one day's nutrition totals and no foods.
-- `assistant_keys_areas_check` also allows `food_totals`. Nothing issues or accepts such a key yet:
-- this is only the database, ahead of the route that reads with it.
--
-- `food_totals` stands alone: a key is either totals-only or a set of areas. So a totals-only key
-- can never also hold `food`, which reads every food by name.
--
-- No row changes: every row the old constraint allowed, this one allows. Safe to run twice.
--
-- REVERSE: put the constraint of 202612222327 back. That ADD fails while any row, revoked ones
-- included, has `food_totals`, so those rows have to be deleted first. Their keys then stop working
-- and leave the list. Deleting them needs the owner's yes. (`NOT VALID` would keep the rows but
-- then refuse every update to them, switching one off included.)
--   DELETE FROM assistant_keys WHERE areas @> ARRAY['food_totals']::text[];
--   ALTER TABLE assistant_keys
--     DROP CONSTRAINT IF EXISTS assistant_keys_areas_check,
--     ADD CONSTRAINT assistant_keys_areas_check CHECK (
--       cardinality(areas) >= 1
--       AND areas <@ ARRAY['body', 'training', 'cardio', 'sleep_recovery', 'food', 'injuries']::text[]
--     );

SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

-- One statement, so there is no moment without a constraint.
ALTER TABLE assistant_keys
  DROP CONSTRAINT IF EXISTS assistant_keys_areas_check,
  ADD CONSTRAINT assistant_keys_areas_check CHECK (
    cardinality(areas) >= 1
    AND (
      areas <@ ARRAY['body', 'training', 'cardio', 'sleep_recovery', 'food', 'injuries']::text[]
      OR areas = ARRAY['food_totals']::text[]
    )
  );
