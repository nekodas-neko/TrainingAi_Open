// What an ingredient's grams box takes. A plan keeps the grams as they are.
export const INGREDIENT_GRAMS = { min: 0.1, max: 5000, unit: 'g' };
// A meal of one ingredient is logged as one food on a serving of whole grams, so below 0.5 g that
// serving would be 0 and be stored as 100 g. Several ingredients are a food each, which holds down to
// the plan's limit (#5352).
export const reviewIngredientGrams = (count: number) =>
  count > 1 ? INGREDIENT_GRAMS : { ...INGREDIENT_GRAMS, min: 0.5 };
