// What an ingredient's grams box takes. A plan keeps the grams as they are.
export const INGREDIENT_GRAMS = { min: 0.1, max: 5000, unit: 'g' };
// A scan review logs one row per ingredient on a serving of whole grams, so below 0.5 g that serving
// would be 0 and be stored as 100 g.
export const REVIEW_INGREDIENT_GRAMS = { ...INGREDIENT_GRAMS, min: 0.5 };
