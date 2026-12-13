// #4630 item 3. The meal-plan prompts ASK the model not to use an allergy, avoid or excluded food;
// nothing checked that it listened. This is the check, run in code after the model has answered, and
// the one matcher the staple top-up (`stapleRestricted`) uses too.
//
// Both sides are folded with `text` from `food-item-identity.ts` (the app's one food-name fold) and
// reduced to singular words. A food name shorter than three characters never matches, and a term
// shorter than three characters is ignored. Matching is forward only (the food contains the term),
// never the reverse, and depends on how serious the restriction is:
//  - allergy: substring. "peanut" drops "peanut butter" and "peanut oil" but keeps "butter"; it also
//    drops "eggplant" for an egg allergy, which is the safe direction. The terms are the catalogue
//    label plus its synonyms ("Tree nuts" also rules out almonds).
//    A short list per allergy (`ALLERGEN_NOT_ALLERGEN`, #4645) names exact compounds that hold an
//    allergy word but are not the allergen ("peanut butter" is not dairy, "rice noodle" is not wheat).
//    A word that is also inside harmless words ("oat" in "goat" and "coated") cannot be a substring
//    synonym. It goes in the allergy's separate `wholeWords` list (#4653), which matches as whole words
//    only: "Oats" is caught, "Goat cheese" and "Coated almonds" are not. A restriction without that list
//    reads exactly as before.
//    Only a listed compound is cut out of the food name before matching, never a single word, and the
//    allergen beside it is still caught ("peanut butter and butter toast" is still dairy).
//  - avoid / excluded: whole words, after a leading "no " is stripped. "No mushrooms" drops "mushroom
//    soup"; "oat" no longer drops "goat cheese".
import { text } from './food-item-identity'

const MIN_CHARS = 3

export type RestrictionSeverity = 'allergy' | 'avoid' | 'excluded'

export interface FoodRestriction {
  severity: RestrictionSeverity
  /** The label as recorded, or the excluded food as typed. */
  label: string
  /** Allergy only: the catalogue's other names for it ("almond", "cashew" for Tree nuts). */
  synonyms?: readonly string[]
  /** Allergy only: catalogue words that count only as a whole word of the food name ("oat", not "goat"), #4653. */
  wholeWords?: readonly string[]
}

/** One word without a plural ("peanuts" → "peanut", "berries" → "berry", "tomatoes" → "tomato"), applied to both
 *  sides so "peanuts" rules out "peanut butter". Crude on purpose: it only has to be the same on both sides. */
function singular(word: string): string {
  if (word.length <= 3) return word
  if (word.endsWith('ies')) return `${word.slice(0, -3)}y`
  if (word.endsWith('oes')) return word.slice(0, -2)
  if (word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1)
  return word
}

const fold = (value: string): string => text(value).replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean).map(singular).join(' ')

/** Exact compound names that contain an allergy word but are not that allergen, per allergy code (#4645).
 *  Narrow on purpose: never a single word. Oat flour is not listed, since oats are often contaminated. */
export const ALLERGEN_NOT_ALLERGEN: Readonly<Record<string, readonly string[]>> = {
  // #4646 review: no "creamed corn" (made with cream) or "cream soda"; no rice or glass noodles for wheat
  // (their dishes are made with soy sauce, which is wheat-based and not yet a wheat word, #4647).
  // No "coconut cream" either: "coconut cream pie" is a dairy dish (#4646 review round 2).
  milk: ['peanut butter', 'almond butter', 'nut butter', 'cocoa butter', 'shea butter', 'butter bean', 'butter lettuce',
    'butternut', 'butternut squash', 'butternut pumpkin', 'cream of tartar'],
  wheat: ['rice flour', 'almond flour', 'chickpea flour', 'coconut flour', 'cornflour',
    'zucchini noodle', 'shirataki noodle', 'shirataki', 'spaghetti squash',
    // #4647: the beer word is not wheat in these two. "gluten free beer" stays caught (the safe direction).
    // #4653: "ale" is a whole word now; ginger ale is a soft drink.
    // #4674: "dry" is not added to PLAIN_WORDS (it would reach every compound above, and "Canada Dry Ginger
    // Ale" would still drop), so the two real product spellings are listed whole.
    'root beer', 'ginger beer', 'ginger ale', 'dry ginger ale', 'canada dry ginger ale'],
  tree_nut: ['water chestnut', 'chestnut mushroom'],
  crustacean: ['oyster mushroom'],
  // "tamarind" holds the soy word "tamari" but is a fruit.
  soy: ['tamarind'],
}

/**
 * Plain describing words that may stand beside an excluded compound without making it a dish (#4646 review
 * round 2): "smooth peanut butter" is still only peanut butter, "peanut butter cookies" is not.
 */
const PLAIN_WORDS: ReadonlySet<string> = new Set([
  'raw', 'fresh', 'dried', 'frozen', 'canned', 'tinned', 'organic', 'sliced', 'diced', 'chopped', 'whole',
  'cooked', 'boiled', 'steamed', 'roasted', 'smooth', 'crunchy', 'natural', 'unsalted', 'salted', 'plain', 'pure', 'ground',
])

/** The seeded allergy codes by the words of their catalogue label ("Wheat / gluten" is wheat). */
const LABEL_CODE: Readonly<Record<string, string>> = {
  peanut: 'peanut', 'tree nut': 'tree_nut', dairy: 'milk', milk: 'milk', egg: 'egg', fish: 'fish',
  shellfish: 'crustacean', soy: 'soy', wheat: 'wheat', gluten: 'wheat', sesame: 'sesame',
}

/**
 * The exclusions for an allergy label; empty for a label that is not a seeded allergen, and for a label that
 * names more than one allergen (#4646 review): "Dairy / Peanuts" must still lose peanut butter.
 */
export function exclusionsFor(label: string): readonly string[] {
  const codes = new Set(labelParts(label).map(part => LABEL_CODE[fold(part)]).filter((c): c is string => !!c))
  if (codes.size !== 1) return []
  return ALLERGEN_NOT_ALLERGEN[[...codes][0]] ?? []
}

/** "Wheat / gluten" is two names, not one phrase. */
function labelParts(label: string): string[] {
  return label.split(/[/,;]|\bor\b/i)
}

/**
 * True when `name` contains any of `terms`: as a substring (`'substring'`) or as whole words
 * (`'word'`, after a leading "no " is stripped from the term). Forward only.
 */
export function foodMatchesTerms(
  name: string,
  terms: readonly string[],
  mode: 'substring' | 'word',
  notAllergen: readonly string[] = [],
): boolean {
  const food = fold(name)
  if (food.length < MIN_CHARS) return false
  // A listed compound clears the food only when the food is that compound alone, give or take plain describing
  // words ("smooth peanut butter"). Anything more is a dish and is matched as usual: "peanut butter cookies",
  // "coconut cream pie" and "peanut butter and butter toast" are all still caught.
  for (const raw of notAllergen) {
    const compound = fold(raw)
    if (!compound) continue
    const rest = ` ${food} `.replace(` ${compound} `, ' ').trim()
    if (rest !== food && (rest === '' || rest.split(' ').every(w => PLAIN_WORDS.has(w)))) return false
  }
  const padded = ` ${food} `
  for (const raw of terms) {
    for (const part of labelParts(raw)) {
      const term = fold(mode === 'word' ? part.replace(/^\s*no\s+/i, '') : part)
      if (term.length < MIN_CHARS) continue
      if (mode === 'substring' ? food.includes(term) : padded.includes(` ${term} `)) return true
    }
  }
  return false
}

/** True when a food named `name` is ruled out by any recorded restriction, by that restriction's severity. */
export function isRestrictedFood(name: string, restrictions: readonly FoodRestriction[]): boolean {
  return restrictions.some(r => {
    if (r.severity !== 'allergy') return foodMatchesTerms(name, [r.label], 'word')
    const exclusions = exclusionsFor(r.label)
    return foodMatchesTerms(name, [r.label, ...(r.synonyms ?? [])], 'substring', exclusions)
      || foodMatchesTerms(name, r.wholeWords ?? [], 'word', exclusions)
  })
}

/** `items` without the ones a recorded restriction rules out; the same objects, in order. */
export function withoutRestrictedFoods<T extends { name: string }>(items: readonly T[], restrictions: readonly FoodRestriction[]): T[] {
  if (restrictions.length === 0) return [...items]
  return items.filter(i => !isRestrictedFood(i.name, restrictions))
}

/** The restrictions a generator holds, in one list: allergies and avoids (with their synonyms) and excluded foods. */
export function foodRestrictions(
  recorded: readonly { severity: string; label: string; synonyms?: readonly string[]; wholeWords?: readonly string[] }[],
  excludedFoods: readonly string[] = [],
): FoodRestriction[] {
  const out: FoodRestriction[] = []
  for (const r of recorded) {
    if (r.severity === 'allergy') out.push({ severity: 'allergy', label: r.label, synonyms: r.synonyms, wholeWords: r.wholeWords })
    else if (r.severity === 'avoid') out.push({ severity: 'avoid', label: r.label })
  }
  for (const e of excludedFoods) out.push({ severity: 'excluded', label: e })
  return out
}
