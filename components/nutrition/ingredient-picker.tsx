'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { readAiPausedMessage } from '@/lib/ai-paused-notice'
import type { FoodItem, SavedMeal } from '@trainingai/shared/types/nutrition'
import { createFoodItem } from '@trainingai/shared/nutrition/create-food-item'
import { lookupBarcode } from '@trainingai/shared/nutrition/barcode-lookup'
import { getLocalStore } from '@/lib/local-store'
import { AddFoodByHandForm, type AddFoodByHandValues } from './add-food-by-hand-form'
import { IngredientSearch } from './ingredient-search'
import { hostOf } from './recipe-url'
import type { RecipeCandidate } from './recipe-candidates'
import { runRecipeImport, offlineHint } from './recipe-import-run'
import { useFoodDatabaseSearch, type ExternalFood } from '@/lib/hooks/use-food-database-search'
import { lookupHitSource, scannedFoodSource } from '@trainingai/shared/nutrition/log-food'
import { BarcodeScanner } from './barcode-scanner'
import { useSheetBackDismiss } from '@/lib/hooks/use-sheet-back-dismiss'
import { decodeMealLabelScan } from '@trainingai/shared/nutrition/label-payload'

interface Props {
  /** Whether the picker's screen is on. Both searches idle when it is not. */
  active: boolean
  userId?: string
  /** Hand an acquired food up. The picker clears its own query; the parent owns the meal. */
  onAdd: (item: FoodItem) => void
  /**
   * A whole recipe, imported from a pasted link (BF-11c).
   *
   * Separate from `onAdd` because a recipe is not one ingredient: it carries a name, a batch size
   * and N foods at their own weights, and the builder already owns fields for all three.
   * `recipeYield` is `null` when the page never stated one — see `importRecipe` below.
   */
  onImportRecipe: (recipe: { name: string; entries: { item: FoodItem; qty: number }[]; recipeYield: number | null }) => void
  /**
   * A page that held several dishes (BF-11c §5.2). Handed up UNCONVERTED — no food items are minted
   * until the user says which dishes to keep, or a four-recipe page would add four meals' worth of
   * foods to the library for one press.
   */
  onRecipeCandidates: (candidates: RecipeCandidate[]) => void
  /** The user's saved meals, for the builder's fourth source (BF-161). Already loaded by the sheet. */
  savedMeals: SavedMeal[]
  /** Picking one flattens it into ingredients — see `saved-meal-flatten.ts`. */
  onAddMeal: (meal: SavedMeal) => void
}

/**
 * Acquiring an ingredient — the three ways a food gets into a meal, and the state behind them.
 *
 * Split out of `saved-meals-sheet.tsx` (BF-11a), which held the meals list, selection mode, the
 * build form, quantity editing and all of this in one 774-line file, 26 lines under the CI ceiling
 * with four more features due to land in it.
 *
 * It pairs with `ingredient-search.tsx` rather than duplicating it: that file draws the results and
 * owns no state, this one owns the own-foods search and the three add paths. Neither is useful
 * without the other and neither repeats the other's job. The database search left for
 * `useFoodDatabaseSearch` in BF-48, once Log Food needed the same query.
 */
export function IngredientPicker({
  active, userId, onAdd, onImportRecipe, onRecipeCandidates, savedMeals, onAddMeal,
}: Props) {
  const [query, setQuery] = useState('')
  const [searchResults, setSearchResults] = useState<FoodItem[]>([])
  const { results: dbResults, searching: dbSearching, unavailable: dbUnavailable } =
    useFoodDatabaseSearch(query, active)
  const [addingExternal, setAddingExternal] = useState<string | null>(null)
  const [estimating, setEstimating] = useState(false)
  const [importing, setImporting] = useState(false)
  const [showAddFood, setShowAddFood] = useState(false)
  const [addFoodSaving, setAddFoodSaving] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [lookingUp, setLookingUp] = useState(false)

  // RV-111, same shape as `capture-actions.tsx`: the scanner replaces this picker's body, so
  // without its own entry the back listener sees one surface and closes the picker. See that file
  // for why the depth accounting makes one press step exactly one level.
  useSheetBackDismiss(scanning, () => setScanning(false))

  // The database search runs on its own clock in `useFoodDatabaseSearch`, deliberately not chained
  // behind this one: they are independent queries, and chaining them meant a slow library fetch
  // delayed the database section while a stalled one removed it entirely.
  useEffect(() => {
    if (!active) return
    let cancelled = false
    const t = setTimeout(async () => {
      // Local-first: instant matches from previously-logged foods (works offline).
      const store = userId ? getLocalStore(userId) : null
      if (store) {
        try {
          const local = await store.searchFoodItems(query)
          if (!cancelled) setSearchResults(local)
        } catch {}
      }
      // Revalidate from the server (a superset) when online; keep local on failure/offline.
      try {
        const res = await fetch(`/api/nutrition/food-items?q=${encodeURIComponent(query)}`)
        const d = await res.json()
        if (!cancelled && Array.isArray(d)) setSearchResults(d.slice(0, 20))
      } catch {}
    }, 250)
    return () => { cancelled = true; clearTimeout(t) }
  }, [query, active, userId])

  function accept(item: FoodItem) {
    onAdd(item)
    setQuery('')
    setSearchResults([])
  }

  /**
   * An external hit is not a food item yet. Create it, then add it — so it lands in the user's own
   * library and is searchable locally (and offline) from then on.
   */
  async function addExternalFood(food: ExternalFood) {
    setAddingExternal(food.externalId)
    try {
      accept(await createFoodItem({
        name: food.name,
        brand: food.brand,
        servingSizeG: food.servingSizeG,
        calories: food.calories,
        proteinG: food.proteinG ?? 0,
        carbsG: food.carbsG ?? 0,
        fatG: food.fatG ?? 0,
        // Found by searching the food database by name, NOT scanned. A barcode identifies one exact
        // product; a name search returns a plausible near-match the user picked off a list, and the
        // two deserve to be told apart in the data.
        source: lookupHitSource(food),
      }, userId))
    } catch {
      toast.error(offlineHint() ?? `Could not add "${food.name}"`)
    } finally {
      setAddingExternal(null)
    }
  }

  /**
   * A scanned packet becomes an ingredient of the meal being built (BF-63).
   *
   * **Not `CaptureActions`, though it holds the same scanner.** That component's hit goes to the
   * food logger and lands on today's diary — reusing it here would silently log breakfast while the
   * user thought they were writing a recipe. What a scan means inside a builder is `addExternalFood`
   * with a different source, so that is the shape.
   *
   * **`source: 'barcode'`, and that is the whole reason this is not the search path.** A barcode
   * identifies one exact product; a name search returns a plausible near-match picked off a list.
   *
   * **The code itself is NOT stored, and that is deliberate rather than forgotten.** `barcode` is
   * NULL on every `food_items` row in production, including the three whose `source` already says
   * `'barcode'` — `/api/nutrition/barcode` does not return the code it looked up, and `NewFoodItem`
   * has no field to carry it. Threading it means the route, the shared create path, the local table
   * and the outbox payload, all of which are Lane A and all of which are BF-38's subject. This path
   * defers to it rather than adding a fourth writer of NULL.
   */
  async function addScannedFood(code: string) {
    setScanning(false)
    // A printed meal label is a saved meal, not a product, and scanned inside a builder it would
    // mean "nest this meal as an ingredient" — which does not exist. Say so, rather than handing the
    // payload to a product lookup that can only 400 it.
    //
    // `decodeMealLabelScan`, not `decodeMealLabelToken` (BF-57): labels now carry the whole recipe,
    // which is a ~250-character string that the token check does not recognise — so without this the
    // newer labels are the ones that fall through to the barcode route. Sibling surface to the same
    // swap in `capture-actions.tsx`; the two are the only places a camera reaches a meal label.
    if (decodeMealLabelScan(code)) {
      toast.error('That is a meal label. Scan a product barcode to add it as an ingredient.')
      return
    }
    setLookingUp(true)
    try {
      // LB-158. The user's own saved foods first, so re-scanning a tin they already have resolves
      // with no network at all. The route draws the unavailable/notFound distinction and this
      // keeps it: a database that is down is not a product that does not exist, and telling the
      // user the second when it is the first sends them to re-scan.
      const found = await lookupBarcode(code, userId)
      if (found.kind === 'unavailable') { toast.error('The food database is not responding. Try again, or add it by hand.'); return }
      if (found.kind === 'error') { toast.error(offlineHint() ?? 'Barcode lookup failed.'); return }
      if (found.kind === 'notFound') { toast.error('That barcode is not in the database. Add it by hand, or photograph the label.'); return }
      // Already in the library — add that row rather than creating a second one for the same
      // product. BF-38's duplicate check would collapse it anyway; this never makes the duplicate.
      if (found.localItem) { accept(found.localItem); return }
      const scan = found.result
      accept(await createFoodItem({
        name: scan.name,
        brand: scan.brand,
        servingSizeG: scan.servingSizeG,
        calories: scan.calories,
        proteinG: scan.proteinG,
        carbsG: scan.carbsG,
        fatG: scan.fatG,
        fiberG: scan.fiberG,
        sugarG: scan.sugarG,
        sodiumMg: scan.sodiumMg,
        satFatG: scan.satFatG,
        source: 'barcode',
        // LB-158. The code, so the next scan of this product can be answered from the library.
        barcode: scan.barcode ?? code,
        // OR-108. The lookup already fetched Open Food Facts' thumbnail and capped it — dropping it
        // here is why every barcode-scanned food was imageless. `capture-actions.tsx` hands the whole
        // response to `onScanResult`, so its copy of this path was never missing it; this one rebuilds
        // the payload field by field, which is how one field goes missing without anything failing.
        imageDataUri: scan.imageDataUri ?? null,
      }, userId))
    } catch {
      toast.error(offlineHint() ?? 'Network error looking up barcode.')
    } finally {
      setLookingUp(false)
    }
  }

  /**
   * A pasted recipe link becomes the ingredients of the meal being built (BF-11c).
   *
   * **The conversion is `ingredientToEntry`, not a local one.** It stores each food per 100 g and
   * puts the weight in the quantity, so the library gains "Cooked quinoa" rather than "Cooked
   * quinoa (236 g)" — and it is the same function the plan's copy-to-library path uses, so a recipe
   * imported here and the same recipe saved from a plan mint identical numbers. A second conversion
   * would drift the first time either side rounded differently.
   *
   * **`recipeYield: null` is handed straight up rather than defaulted to 1.** It means the page
   * never said how many the recipe serves, so the payload is the WHOLE batch — a banana-bread page
   * measured 1,956 kcal for the loaf. Deciding here that it is one portion is exactly the four-fold
   * calorie error that reads as plausible; the builder has a batch-size field and asks instead.
   */
  async function importRecipe(url: string) {
    return importRecipeFrom({ url }, hostOf(url), 'No recipe could be read from that page')
  }

  /**
   * This screen's half of an import: the spinner, the message, and clearing the search box.
   *
   * **The work itself moved to `recipe-import-run.ts` with BF-52**, because the builder's own
   * `Recipe photo · Recipe link · Describe` row runs the same import from outside this component.
   * The multi-candidate branch, the serial minting, the 0.01 floor and the `recipeYield` refusal
   * took two entries to get right, and a second copy of them is a second place for them to drift —
   * which is what this comment said when the two paths were the URL and the image, and is more true
   * now that there are four.
   */
  async function importRecipeFrom(payload: Record<string, unknown>, fallbackName: string, emptyMessage: string) {
    setImporting(true)
    try {
      const outcome = await runRecipeImport(payload, fallbackName, userId)
      if (outcome.kind === 'empty') { toast.error(offlineHint() ?? emptyMessage); return }
      if (outcome.kind === 'paused') { toast.error(outcome.message); return }
      if (outcome.kind === 'error') { toast.error(offlineHint() ?? 'Could not read that recipe'); return }
      if (outcome.kind === 'candidates') { onRecipeCandidates(outcome.candidates) }
      else { onImportRecipe(outcome.recipe) }
      // Both success shapes clear the field: the query that produced them is spent either way, and
      // leaving a pasted URL in the box re-offers an import that has already happened.
      setQuery('')
      setSearchResults([])
    } finally {
      setImporting(false)
    }
  }

  async function estimateAndAdd() {
    const text = query.trim()
    if (!text) return
    setEstimating(true)
    try {
      const res = await fetch('/api/nutrition/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      })
      const paused = res.ok ? null : await readAiPausedMessage(res)
      if (paused) { toast.error(paused); return }
      const scan = res.ok ? await res.json() : null
      // Test that the scan RETURNED, not that its calories are nonzero (LA-30). Zero is what the
      // AI correctly reports for a supplement or a black coffee, and treating it as a failed scan
      // is the same defect `review-step.tsx` carried — different consequence, same rule.
      if (!scan || scan.error || typeof scan.calories !== 'number') {
        toast.error(`Could not work out the macros for "${text}"`)
        return
      }
      const food = {
        name: scan.name || text,
        brand: scan.brand,
        servingSizeG: Math.round(scan.servingSizeG ?? 100),
        calories: Math.round(scan.calories),
        proteinG: Math.round((scan.proteinG ?? 0) * 10) / 10,
        carbsG: Math.round((scan.carbsG ?? 0) * 10) / 10,
        fatG: Math.round((scan.fatG ?? 0) * 10) / 10,
      }
      accept(await createFoodItem({ ...food, source: scannedFoodSource(food, scan.ingredients) }, userId))
    } catch {
      toast.error(offlineHint() ?? 'Could not add that food')
    } finally {
      setEstimating(false)
    }
  }

  // Returns whether the food was created, so `AddFoodByHandForm` clears itself only on success —
  // the previous version cleared the fields in the same block that hid the form, so a failed save
  // would have thrown away what the user typed had it ever reached that line.
  async function handleAddFoodAndIngredient(v: AddFoodByHandValues): Promise<boolean> {
    if (!v.name || isNaN(v.calories)) { toast.error('Name and calories are required'); return false }
    setAddFoodSaving(true)
    try {
      accept(await createFoodItem({
        name: v.name, calories: v.calories,
        proteinG: v.proteinG, carbsG: v.carbsG, fatG: v.fatG,
        servingSizeG: 100,
        source: 'manual',
      }, userId))
      setShowAddFood(false)
      toast.success(`${v.name} added`)
      return true
    } catch {
      toast.error(offlineHint() ?? 'Failed to add food')
      return false
    } finally {
      setAddFoodSaving(false)
    }
  }

  // Mutation-checked by `e2e/builder-barcode-scan.spec.ts`: removing this returns the picker and
  // the scan button never goes away.
  if (scanning) return <BarcodeScanner onResult={code => void addScannedFood(code)} onClose={() => setScanning(false)} />

  return (
    <>
      <IngredientSearch
        onScan={() => setScanning(true)}
        lookingUpBarcode={lookingUp}
        savedMeals={savedMeals}
        // Clear the query the way `accept` does for a food: the meal's rows are now in the list
        // above, so leaving the search filled would keep offering to add them again.
        onAddMeal={meal => { onAddMeal(meal); setQuery('') }}
        query={query}
        onQueryChange={setQuery}
        searchResults={searchResults}
        onAdd={accept}
        estimating={estimating}
        onEstimate={() => void estimateAndAdd()}
        importing={importing}
        onImportRecipe={url => void importRecipe(url)}
        dbResults={dbResults}
        dbSearching={dbSearching}
        dbUnavailable={dbUnavailable}
        addingExternal={addingExternal}
        onAddExternal={food => void addExternalFood(food)}
        showAddFood={showAddFood}
        onAddByHand={() => setShowAddFood(true)}
      />

      {showAddFood && (
        <AddFoodByHandForm
          saving={addFoodSaving}
          initialName={query.trim()}
          onCancel={() => setShowAddFood(false)}
          onSubmit={handleAddFoodAndIngredient}
        />
      )}
    </>
  )
}
