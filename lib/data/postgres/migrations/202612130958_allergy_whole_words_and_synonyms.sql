-- #4653: whole-word allergy words (bare "oats") and the missing wheat and soy words.
--
-- The allergen filter matches a synonym as a forward substring of the folded food name, so bare "oat"
-- cannot be a synonym: it sits inside "goat" and "coated". This adds a second list beside `synonyms`,
-- `whole_words`, matched only as a whole word of the food name (plurals folded on both sides, so "oats"
-- meets "oat"). The column defaults to an empty array, so every old row, every old reader and the phone
-- (which passes unknown fields through) read exactly as before.
--
-- Add-only. The ALTER is IF NOT EXISTS; each word is appended only when the row lacks it, and a row with
-- nothing missing is not written, so a second run changes nothing and a person-edited list keeps every
-- word it already has. Nothing is removed or reordered. Keyed on `code`, never on label.
--
-- Wheat / gluten whole words: oat, oats, granola, muesli, oatmilk, lager, stout, ale, guinness,
-- worcestershire, gravy, pizza, katsu, gyoza. "ginger ale" is not wheat; it is cleared through
-- ALLERGEN_NOT_ALLERGEN in restricted-foods.ts, like "root beer" and "ginger beer" before it.
-- Soy: teriyaki, hoisin, shoyu (all made with soy sauce) go in the ordinary synonyms: none of them sits
-- inside another food word.
--
-- Known over-catches, kept because they err on the safe side: "Rice porridge" (porridge, #4647),
-- "Gluten free beer", "Gluten free oats", and "Gingerbeer" / "Rootbeer" written without a space.
--
-- Part 1 below is the ordinary synonyms; the line `-- WHOLE WORDS` starts part 2 (the tests read both).

ALTER TABLE dietary_restrictions
  ADD COLUMN IF NOT EXISTS whole_words JSONB NOT NULL DEFAULT '[]'::jsonb;

WITH additions (code, words) AS (
  VALUES
    ('soy', '["teriyaki","hoisin","shoyu"]'::jsonb)
),
missing AS (
  SELECT d.id,
         (SELECT jsonb_agg(w ORDER BY w)
            FROM (SELECT DISTINCT w FROM jsonb_array_elements_text(a.words) AS w
                   WHERE NOT jsonb_exists(d.synonyms, w)) AS m) AS add_words
    FROM dietary_restrictions d
    JOIN additions a ON a.code = d.code
)
UPDATE dietary_restrictions d
   SET synonyms = d.synonyms || missing.add_words
  FROM missing
 WHERE d.id = missing.id
   AND missing.add_words IS NOT NULL;

-- WHOLE WORDS
WITH additions (code, words) AS (
  VALUES
    ('wheat', '["oat","oats","granola","muesli","oatmilk","lager","stout","ale","guinness","worcestershire","gravy","pizza","katsu","gyoza"]'::jsonb)
),
missing AS (
  SELECT d.id,
         (SELECT jsonb_agg(w ORDER BY w)
            FROM (SELECT DISTINCT w FROM jsonb_array_elements_text(a.words) AS w
                   WHERE NOT jsonb_exists(d.whole_words, w)) AS m) AS add_words
    FROM dietary_restrictions d
    JOIN additions a ON a.code = d.code
)
UPDATE dietary_restrictions d
   SET whole_words = d.whole_words || missing.add_words
  FROM missing
 WHERE d.id = missing.id
   AND missing.add_words IS NOT NULL;
