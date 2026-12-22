// #4665: pins which meal top-up staples each of the nine seeded allergies drops, and a short dish list per
// allergen, against the REAL seeded lists: the seed (178) plus every later synonym migration, read from
// the migrations folder in filename order, so a new synonym migration is picked up without editing this
// file. A change that lets a staple through for the allergy that covers it fails here.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { isRestrictedFood, foodRestrictions } from '../restricted-foods'
import { stapleRestricted, TOP_UP_STAPLES } from '../food-reference/staples'

const DIR = join(process.cwd(), 'lib/data/postgres/migrations')
const LABELS: Record<string, string> = {
  peanut: 'Peanuts', tree_nut: 'Tree nuts', milk: 'Dairy', egg: 'Eggs', fish: 'Fish',
  crustacean: 'Shellfish', soy: 'Soy', wheat: 'Wheat / gluten', sesame: 'Sesame',
}

// The seed, then every migration that appends allergen synonyms, in filename order.
const files = readdirSync(DIR).filter(f => f.endsWith('.sql')).sort()
const synonymFiles = files.filter(f => /synonyms/i.test(f) && readFileSync(join(DIR, f), 'utf8').includes('dietary_restrictions'))

const lists: Record<string, string[]> = {}
const wholeLists: Record<string, string[]> = {}
for (const m of readFileSync(join(DIR, '178_dietary_restrictions.sql'), 'utf8')
  .matchAll(/\('(\w+)',\s+'[^']*',\s+'allergen',\s+'(\[[^\]]*\])'/g)) lists[m[1]] = JSON.parse(m[2])
// A migration may end its ordinary synonyms with a `-- WHOLE WORDS` line; what follows it is the whole-word
// list (#4653), which the filter reads separately.
for (const f of synonymFiles) {
  const [plain, whole = ''] = readFileSync(join(DIR, f), 'utf8').split(/^-- WHOLE WORDS$/m)
  for (const m of plain.matchAll(/\('(\w+)',\s+'(\[[^\]]*\])'::jsonb\)/g)) {
    if (lists[m[1]]) lists[m[1]].push(...JSON.parse(m[2]))
  }
  for (const m of whole.matchAll(/\('(\w+)',\s+'(\[[^\]]*\])'::jsonb\)/g)) {
    if (lists[m[1]]) (wholeLists[m[1]] ??= []).push(...JSON.parse(m[2]))
  }
}

const restriction = (code: string) => [{ severity: 'allergy' as const, label: LABELS[code], synonyms: lists[code], wholeWords: wholeLists[code] ?? [] }]
const dropped = (code: string) => TOP_UP_STAPLES.filter(s => stapleRestricted(s, restriction(code))).map(s => s.name).sort()

// Each allergen and exactly the staples it drops. Anything not listed must stay allowed.
const PINNED: Record<string, string[]> = {
  peanut: ['almonds', 'peanut butter'],
  tree_nut: ['almonds', 'peanut butter'],
  milk: ['low fat cottage cheese', 'nonfat greek yogurt'],
  egg: [],
  fish: ['tuna in water'],
  crustacean: ['tuna in water'],
  soy: ['firm tofu'],
  wheat: ['rolled oats, dry'],
  sesame: [],
}

// Realistic dishes the food filter must drop for the allergen. Made-up, generic names.
const DISHES: Record<string, string[]> = {
  peanut: ['Peanut butter toast', 'Satay chicken'],
  tree_nut: ['Almond croissant', 'Walnut brownie'],
  milk: ['Cheese omelette', 'Greek yogurt bowl'],
  egg: ['Scrambled eggs', 'Egg white omelette'],
  fish: ['Grilled salmon', 'Tuna salad'],
  crustacean: ['Garlic prawns', 'Crab cakes'],
  soy: ['Tofu stir fry', 'Edamame beans', 'Chicken teriyaki', 'Hoisin duck'],
  wheat: ['Spaghetti bolognese', 'Wholemeal bread', 'Oats', 'Granola', 'Muesli', 'Beef lager stew', 'Pizza', 'Chicken katsu', 'Pork gyoza'],
  sesame: ['Tahini dressing', 'Hummus plate'],
}
// Foods that hold an allergy word as part of another word, or are the lookalike, and must stay (#4653).
const KEPT: Record<string, string[]> = {
  wheat: ['Goat cheese', 'Coated almonds', 'Ginger ale', 'Root beer', 'Kale salad'],
  soy: ['Tamarind'],
}

// #4670: dishes only a synonym catches, one per synonym that a migration added. The label words and the
// staples' own words are not enough to drop these, so deleting the synonym from a migration (or a typo in
// it) fails here. Each entry is [dish, the synonym that must catch it]. Made-up, generic dish names.
const SYNONYM_ONLY_DISHES: Record<string, [string, string][]> = {
  peanut: [['Chicken satay skewers', 'satay'], ['Arachis oil dressing', 'arachis']],
  tree_nut: [['Hazelnut spread on toast', 'hazelnut'], ['Macadamia cookies', 'macadamia'], ['Brazil nut brittle', 'brazil nut'],
    ['Pine nut pesto', 'pine nut'], ['Nutella pancakes', 'nutella'], ['Marzipan fruits', 'marzipan'], ['Praline slice', 'praline']],
  milk: [['Mozzarella pizza', 'mozzarella'], ['Paneer curry', 'paneer'], ['Ghee rice', 'ghee'], ['Feta salad', 'feta'],
    ['Halloumi wrap', 'halloumi'], ['Ricotta pancakes', 'ricotta'], ['Cheddar scone', 'cheddar'], ['Kefir smoothie', 'kefir']],
  egg: [['Meringue nest', 'meringue'], ['Garlic aioli fries', 'aioli'], ['Spinach quiche', 'quiche'], ['Potato frittata', 'frittata'],
    ['Mayo coleslaw', 'mayo']],
  fish: [['Grilled trout', 'trout'], ['Mackerel pate', 'mackerel'], ['Sardines on toast', 'sardine'], ['Barramundi fillet', 'barramundi'],
    ['Herring salad', 'herring'], ['Baked snapper', 'snapper'], ['Anchovy pizza', 'anchovy'], ['Poached haddock', 'haddock']],
  crustacean: [['Calamari rings', 'calamari'], ['Mussel chowder', 'mussel'], ['Lobster roll', 'lobster'], ['Scallop risotto', 'scallop'],
    ['Octopus salad', 'octopus'], ['Crayfish tails', 'crayfish']],
  soy: [['Miso soup', 'miso'], ['Tempeh burger', 'tempeh'], ['Tamari glazed carrots', 'tamari']],
  // Oat phrases (overnight oats, rolled oats) are also caught by the whole word `oat` since #4653, so they are
  // no longer synonym-only and are pinned by the whole-word tests instead.
  wheat: [['Porridge', 'porridge'], ['Couscous salad', 'couscous'],
    ['Panko crumbed chicken', 'panko'], ['Teriyaki chicken', 'teriyaki'], ['Soy sauce eggs', 'soy sauce'], ['Barley soup', 'barley'],
    ['Croutons', 'crouton'], ['Bagel with seeds', 'bagel'], ['Oatmeal bowl', 'oatmeal'], ['Cold beer', 'beer']],
  sesame: [['Halva slice', 'halva'], ['Tahina dressing', 'tahina']],
}

describe('seeded allergy lists against the top-up staples (#4665)', () => {
  it('reads the seed and at least the two known synonym migrations', () => {
    expect(synonymFiles.length).toBeGreaterThanOrEqual(2)
    expect(Object.keys(lists).sort()).toEqual(Object.keys(LABELS).sort())
  })

  it('every pinned staple name is a real staple', () => {
    const names = new Set(TOP_UP_STAPLES.map(s => s.name))
    for (const list of Object.values(PINNED)) for (const n of list) expect(names.has(n), n).toBe(true)
  })

  for (const code of Object.keys(LABELS)) {
    it(`${LABELS[code]} drops exactly: ${PINNED[code].join(', ') || 'none of the staples'}`, () => {
      expect(dropped(code)).toEqual([...PINNED[code]].sort())
    })

    it(`${LABELS[code]} drops its dishes: ${DISHES[code].join(', ')}`, () => {
      const r = foodRestrictions(restriction(code))
      for (const dish of DISHES[code]) expect(isRestrictedFood(dish, r), dish).toBe(true)
    })
    it(`${LABELS[code]}: each dish below is dropped by its synonym alone`, () => {
      const full = foodRestrictions(restriction(code))
      for (const [dish, synonym] of SYNONYM_ONLY_DISHES[code]) {
        expect(lists[code].includes(synonym), `${synonym} is in the ${code} list`).toBe(true)
        expect(isRestrictedFood(dish, full), dish).toBe(true)
        const without = foodRestrictions([{ severity: 'allergy' as const, label: LABELS[code], synonyms: lists[code].filter(w => w !== synonym), wholeWords: wholeLists[code] ?? [] }])
        expect(isRestrictedFood(dish, without), `${dish} should need "${synonym}"`).toBe(false)
      }
    })

    if (KEPT[code]) {
      it(`${LABELS[code]} keeps its lookalikes: ${KEPT[code].join(', ')}`, () => {
        const r = foodRestrictions(restriction(code))
        for (const food of KEPT[code]) expect(isRestrictedFood(food, r), food).toBe(false)
      })
    }
  }
})
