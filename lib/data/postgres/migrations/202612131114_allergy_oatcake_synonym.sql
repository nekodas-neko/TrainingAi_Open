-- #4674: "oatcake" is a closed compound, so the whole word `oat` (#4653) never sees it. Add it as a plain
-- Wheat / gluten synonym (a forward substring match, and nothing harmless contains "oatcake").
--
-- Add-only and idempotent: the word is appended only when the row lacks it, a row with nothing missing is
-- not written, and a person-edited list keeps every word it has. Keyed on `code`, never on label. No column
-- change, so no claude_ro view regeneration.

WITH additions (code, words) AS (
  VALUES
    ('wheat', '["oatcake"]'::jsonb)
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
