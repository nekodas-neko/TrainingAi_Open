-- #4640: widen the allergy synonyms the meal generators' allergen filter reads.
--
-- #4636 made the generators drop a model-added food that matches an allergy, by forward substring
-- against the restriction's label plus dietary_restrictions.synonyms (178_dietary_restrictions.sql).
-- The filter is only as good as that list, and the seeded list was thin: whey, butter, omelette,
-- haddock, squid, flour and the like all passed. This appends words; it never removes or reorders one.
--
-- Terms are written singular, because the matcher folds plurals on both sides ("anchovies" and
-- "anchovy" meet at "anchovy"). A wider list can only drop more foods, never keep one.
--
-- Known over-catches, kept because they err on the safe side: "butter" also drops peanut butter and
-- butternut squash; "cream" drops coconut cream; "oyster" drops oyster mushroom; "flour" and
-- "noodle" drop rice flour and rice noodles; "chestnut" drops water chestnut.
--
-- Keyed on `code`, never on label. Replay-safe: a word already in the array is not added again, and a
-- row with nothing missing is not written at all, so a second run changes nothing.

WITH additions (code, words) AS (
  VALUES
    ('peanut',     '["arachis","satay"]'::jsonb),
    ('tree_nut',   '["hazelnut","macadamia","brazil nut","pine nut","chestnut","nutella","marzipan","praline"]'::jsonb),
    ('milk',       '["whey","butter","cream","mozzarella","parmesan","casein","ghee","kefir","ricotta","cheddar","feta","halloumi","paneer"]'::jsonb),
    ('egg',        '["omelette","omelet","mayonnaise","mayo","meringue","aioli","frittata","quiche"]'::jsonb),
    ('fish',       '["haddock","sardine","anchovy","cod","tuna","salmon","trout","mackerel","herring","tilapia","snapper","barramundi","halibut","pilchard","bream"]'::jsonb),
    ('crustacean', '["squid","mussel","oyster","clam","scallop","lobster","crayfish","calamari","octopus","cuttlefish","abalone","langoustine"]'::jsonb),
    ('soy',        '["miso","tempeh","tamari"]'::jsonb),
    ('wheat',      '["flour","couscous","noodle","semolina","barley","rye","bulgur","seitan","spelt","farro","durum","freekeh","orzo","udon","ramen","spaghetti","macaroni","lasagne","lasagna","penne","fettuccine","ravioli","bagel","croissant","naan"]'::jsonb),
    ('sesame',     '["halva","tahina"]'::jsonb)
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
