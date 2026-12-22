-- #4647: oats and wheat-based sauces are caught by a Wheat / gluten allergy.
--
-- #4640 widened the allergy synonyms the meal generators' allergen filter reads, but gave the wheat row no
-- oat word and no wheat-based sauce, so "Rolled oats" and "Chicken in soy sauce" were kept for a wheat
-- allergy. Oats are often contaminated with wheat; soy sauce, teriyaki, hoisin and oyster sauce are brewed
-- or thickened with it. This appends words; it never removes or reorders one.
--
-- The matcher is a forward substring on the folded food name, with plurals folded on both sides. Bare
-- "oat" is not added: it sits inside "goat" and "coated". The oat words are the phrases people write.
-- (Bare "Oats" alone is not matched; see the follow-up issue.)
--
-- Tamari is left out on purpose: it is usually the wheat-free soy sauce, so it stays the person's call.
-- "root beer" and "ginger beer" are kept through ALLERGEN_NOT_ALLERGEN in restricted-foods.ts.
-- Known over-catches, kept because they err on the safe side: "malt" also drops maltodextrin and malted
-- milk; "beer" drops gluten-free beer; "oyster sauce" is a dish word, not the shellfish.
--
-- Keyed on `code`, never on label. Replay-safe: a word already in the array is not added again, and a
-- row with nothing missing is not written at all, so a second run changes nothing.

WITH additions (code, words) AS (
  VALUES
    ('wheat', '["rolled oat","oatmeal","oat bran","oat milk","porridge","steel cut oat","quick oat","instant oat","overnight oat","soy sauce","shoyu","teriyaki","hoisin","oyster sauce","malt","malt vinegar","beer","seitan","panko","breadcrumb","crouton"]'::jsonb)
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
