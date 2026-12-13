// #4630 item 3. The meal-plan prompts ASK the model not to use an allergy, avoid or excluded food;
// nothing checked that it listened. This is the check, run in code after the model has answered.
//
// The comparison is the one the staple top-up already makes (`stapleRestricted`): both sides folded
// with `text` from `food-item-identity.ts` (the app's one food-name fold), a restriction shorter than
// three characters ignored, and a match when either folded string contains the other. It errs toward
// dropping: "peanut butter" excluded also drops a bare "butter", which a person can add back, where
// the other mistake puts an allergen in a meal.
import { text } from './food-item-identity'

const MIN_RESTRICTION_CHARS = 3

/** One word without a plural ("peanuts" → "peanut", "berries" → "berry", "tomatoes" → "tomato"), applied to both
 *  sides so "peanuts" rules out "peanut butter". Crude on purpose: it only has to be the same on both sides. */
function singular(word: string): string {
  if (word.length <= 3) return word
  if (word.endsWith('ies')) return `${word.slice(0, -3)}y`
  if (word.endsWith('oes')) return word.slice(0, -2)
  if (word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1)
  return word
}

const fold = (value: string): string => text(value).split(' ').map(singular).join(' ')

/** True when a food named `name` is ruled out by any of the recorded allergy, avoid or excluded labels. */
export function isRestrictedFood(name: string, restrictions: readonly string[]): boolean {
  const food = fold(name)
  if (food === '') return false
  return restrictions.map(fold).filter(r => r.length >= MIN_RESTRICTION_CHARS).some(r => food.includes(r) || r.includes(food))
}

/** `items` without the ones a recorded restriction rules out; the same objects, in order. */
export function withoutRestrictedFoods<T extends { name: string }>(items: readonly T[], restrictions: readonly string[]): T[] {
  if (restrictions.length === 0) return [...items]
  return items.filter(i => !isRestrictedFood(i.name, restrictions))
}
