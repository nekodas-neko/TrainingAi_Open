import { randomUUID } from 'expo-crypto';
import { useEffect, useRef, useState } from 'react';
import { scanIfOpen } from '../data/analysis-guards';
import { clearDraftsInBackground, pressLock } from '../data/press-guards';
import { Image } from 'react-native';
import { z } from 'zod';
import { PhotoPreparationError } from '../../../integrations/nutrition/image-encoding';
import { CameraDeniedError } from '../../../integrations/nutrition/camera-permission';
import { pickNutritionImage, pickNutritionThumbnail } from '../../../integrations/nutrition/photo';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import {
  AppButton,
  AppText,
  Card,
  ConfirmationCard,
  Disclosure,
  IconButton,
  ListRow,
  MultiChoice,
  NumericStepper,
  Picker,
  Sheet,
  Stack,
  StatusIndicator,
  TextField,
} from '../../../shared/ui';
import { useWorkoutDraft } from '../../workouts/data/useWorkoutDraft';
import { savedForm } from '../../workouts/data/draft-rules.ts';
import { useWorkoutResources } from '../../workouts/data/WorkoutDataProvider';
import { foodSchema, type SavedMeal, type Scan } from '../data/models';
import { useNutrition } from '../data/NutritionProvider';
import { ingredientAmountLabel, scaleLimits } from '../data/quantities';
import { amountProblem, finishedAmount } from '../../../shared/amount-problem';
import { useAmountBlocked } from '../../../shared/amount-blocked';
import { parseDecimalInput } from '../../../shared/decimal-input';
import { QuantityStepper } from './QuantityStepper';
import { recipeDuplicate, recipeTotals, scanRecipe } from '../data/recipes';
import { IngredientPicker } from './IngredientPicker';
import { OpenSettingsButton } from './OpenSettingsButton';
import { MealLabelSheet } from './MealLabelSheet';
import { SavedMealList } from './SavedMealList';
import { MacroLine } from './NutritionElements';
import { aiFailureText } from '../../account/api/client';
import { readRecipeScan, recipePhotoError } from '../data/scan-response';
import { failureNotice, reportError } from '../../../core/reporting/index.ts';
import { keeperItems } from '../data/retired-foods';
import { IngredientName } from './IngredientName';
import { MEAL_WORDS, saveErrorMessage } from '../data/food-values';
import { REFUSED_FALLBACK, refusalSentence } from '../../../core/validation/refused.ts';
const editorSchema = z.object({
  name: z.string(),
  servings: z.string(),
  imageDataUri: z.string().nullable(),
  mealTypeIds: z.array(z.string()),
  items: z.array(
    z.object({
      foodItemId: z.string(),
      quantityMultiplier: z.number(),
      food: foodSchema.nullish(),
      estimated: z.boolean().optional(),
    }),
  ),
  url: z.string(),
});
const initial: z.infer<typeof editorSchema> = {
  name: '',
  servings: '1',
  imageDataUri: null,
  mealTypeIds: [],
  items: [],
  url: '',
};
export function RecipesSheet({
  date,
  onClose,
  onLog,
  initialSelected,
}: {
  initialSelected?: SavedMeal | null;
  date: string;
  onClose: () => void;
  onLog: (meal: SavedMeal, mealTypeId: string, portions: number) => Promise<void>;
}) {
  const n = useNutrition(date);
  const resources = useWorkoutResources();
  const [editor, setEditor] = useState<string | null>(null);
  const [selected, setSelected] = useState<SavedMeal | null>(initialSelected ?? null);
  const [remove, setRemove] = useState<SavedMeal[] | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [bulk, setBulk] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cameraOff, setCameraOff] = useState(false);
  const [bucket, setBucket] = useState(n.view.mealTypes[0]?.id ?? '');
  const [portions, setPortions] = useState('1');
  const [seed, setSeed] = useState(initial);
  const [copy, setCopy] = useState(false);
  const [label, setLabel] = useState<SavedMeal | null>(null);
  const [ingredient, setIngredient] = useState(false);
  const [candidates, setCandidates] = useState<Scan[]>([]);
  const [choices, setChoices] = useState<string[]>([]);
  const [yieldCount, setYieldCount] = useState(1);
  const { theme } = useTheme();
  const draft = useWorkoutDraft(
    `recipe-editor:${editor ?? 'closed'}`,
    editorSchema,
    seed,
    // A new recipe and a copy are new items; only an edit of a saved one follows it.
    editor && editor !== 'new' && !editor.startsWith('copy:')
      ? savedForm((d) => [d.name, d.url])
      : undefined,
  );
  const d = draft.value;
  // Set once the sheet is closed: a photo still being picked then starts no model call (#4463).
  const abandoned = useRef(false);
  useEffect(() => {
    abandoned.current = false;
    return () => {
      abandoned.current = true;
    };
  }, []);
  function edit(meal?: SavedMeal, duplicate = false) {
    setCopy(duplicate);
    setSeed(
      meal
        ? {
            name: meal.name + (duplicate ? ' copy' : ''),
            servings: String(meal.servings),
            imageDataUri: meal.imageDataUri ?? null,
            mealTypeIds: meal.mealTypeIds,
            // #3652: a meal read before a look-alike merge edits onto the keeper.
            items: keeperItems(meal.items, n.view.foods, new Set(n.view.retiredFoodIds)),
            url: '',
          }
        : initial,
    );
    setEditor(meal ? (duplicate ? 'copy:' + meal.id : meal.id) : 'new');
    setSelected(null);
  }
  // A retired food with no keeper on the phone still draws from the meal's own copy (#3652).
  const known = [...n.view.foods, ...n.view.meals.flatMap((m) => m.items.map((i) => i.foodItem))];
  const items = d.items.flatMap((item) => {
    const food = item.food ?? known.find((x) => x.id === item.foodItemId);
    return food ? [{ ...item, food }] : [];
  });
  const aggregate = recipeTotals(d.items, known);
  // #5343. An ingredient box holds text that cannot be saved.
  const [amountBlocked, onAmountProblem] = useAmountBlocked();
  // Why the typed portions cannot be logged.
  const portionsProblem = selected
    ? amountProblem(
        portions,
        scaleLimits(selected.items.map((i) => i.quantityMultiplier), 'portions', selected.servings),
      )
    : null;
  const portionCount = parseDecimalInput(finishedAmount(portions)) ?? 0;
  // #4431. One write per press: a second tap before the first resolves does nothing.
  const lock = useRef(pressLock()).current;
  const save = (force = false) => lock(() => saveNow(force), 'editor');
  async function saveNow(force = false) {
    if (!n.store || busy) {
      return;
    }
    const duplicate =
      editor === 'new' || copy
        ? recipeDuplicate(d.name, Number(d.servings), d.items, n.view.foods, n.view.meals)
        : null;
    if (duplicate && !force) {
      setError(`${duplicate.name} already exists. Edit that meal, or choose “Save a copy”.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await n.store.saveMeal(
        {
          ...(editor !== 'new' && !copy ? { id: editor! } : {}),
          name: d.name.trim(),
          servings: Number(d.servings),
          imageDataUri: d.imageDataUri,
          mealTypeIds: d.mealTypeIds,
          items: d.items.map((i) => ({
            foodItemId: i.foodItemId,
            quantityMultiplier: i.quantityMultiplier,
          })),
        },
        date,
        d.items.flatMap((i) => (i.food ? [{ ...i.food, quantityMultiplier: 1 }] : [])),
      );
      // The meal is saved: close first, clear the draft behind it (#4431).
      setEditor(null);
      if (resources) {
        void clearDraftsInBackground(
          [`recipe-editor:${editor}`],
          (key) => resources.clearDraft(key),
          reportError,
        );
      }
    } catch (cause) {
      // The recipe's own rules first; an ingredient's figures keep their own sentences.
      const refused = refusalSentence(cause, MEAL_WORDS);
      setError(
        refused && refused !== REFUSED_FALLBACK
          ? refused
          : saveErrorMessage(cause, 'Could not save this meal.', { food: true }),
      );
    } finally {
      setBusy(false);
    }
  }
  function applyImport(response: ReturnType<typeof readRecipeScan>, thumbnail?: string) {
    const count = response.recipeYield && response.recipeYield > 0 ? response.recipeYield : 1;
    setYieldCount(count);
    if ((response.candidates?.length ?? 0) > 1) {
      setCandidates(
        thumbnail
          ? response.candidates!.map((c) => ({ ...c, imageDataUri: thumbnail }))
          : response.candidates!,
      );
      setChoices([]);
    } else {
      const recipe = scanRecipe(response, count, randomUUID);
      draft.setValue({
        ...d,
        ...recipe,
        imageDataUri: thumbnail ?? recipe.imageDataUri,
      });
      if (!response.recipeYield) {
        setError('Recipe yield was not stated. Review the portions before saving.');
      }
    }
  }
  async function importRecipe() {
    if (!resources || busy) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const raw = await resources.connection.post('/api/nutrition/scan', {
        url: d.url,
        region: n.region,
      });
      applyImport(readRecipeScan(raw));
    } catch (cause) {
      setError(aiFailureText(cause, 'Could not import this recipe. Your draft is preserved.'));
    } finally {
      setBusy(false);
    }
  }
  async function importRecipePhoto(camera: boolean) {
    if (!resources || busy) {
      return;
    }
    setBusy(true);
    setError(null);
    setCameraOff(false);
    let image: Awaited<ReturnType<typeof pickNutritionImage>>;
    try {
      image = await pickNutritionImage(camera);
    } catch (cause) {
      setCameraOff(cause instanceof CameraDeniedError);
      setError(
        cause instanceof PhotoPreparationError || cause instanceof CameraDeniedError
          ? cause.message
          : 'Could not prepare the photo. Try again.',
      );
      setBusy(false);
      return;
    }
    if (!image) {
      setBusy(false);
      return;
    }
    try {
      // The picker and the photo preparation can outlast the sheet: a closed one makes no call.
      const raw = await scanIfOpen({
        scan: () =>
          resources.connection.post('/api/nutrition/scan', {
            image: image.base64,
            mimeType: image.mimeType,
            imageKind: 'recipe',
            region: n.region,
          }),
        abandoned: () => abandoned.current,
      });
      if (raw === null) return;
      applyImport(readRecipeScan(raw), image.thumbnail);
    } catch (cause) {
      setError(recipePhotoError(cause));
    } finally {
      setBusy(false);
    }
  }
  async function photo() {
    try {
      const image = await pickNutritionThumbnail();
      if (image) {
        draft.setValue({ ...d, imageDataUri: image.thumbnail });
      }
    } catch {
      setError('Could not choose that photo. Try again.');
    }
  }
  return (
    <>
      <Sheet
        visible
        fullHeight
        title={editor ? (editor === 'new' ? 'Build a meal' : 'Edit meal') : 'My foods'}
        onClose={onClose}
        onBack={editor ? () => setEditor(null) : undefined}
        actions={
          <StatusIndicator
            label="Saved meals"
            busy={busy || (editor !== null && !draft.ready)}
            error={error ?? draft.error ?? n.errors.meals}
          />
        }
        footer={
          editor ? (
            <Stack direction="row">
              <AppButton title="Back" variant="secondary" onPress={() => setEditor(null)} />
              <AppButton
                title="Save meal"
                busy={busy}
                disabled={!draft.ready || !d.name.trim() || !d.items.length || amountBlocked}
                onPress={() => void save()}
              />
            </Stack>
          ) : undefined
        }
      >
        {!editor ? (
          <>
            <Stack direction="row">
              <AppButton title="Build a meal" onPress={() => edit()} />
              <AppButton
                title={selecting ? 'Done' : 'Select'}
                variant="ghost"
                onPress={() => {
                  setSelecting(!selecting);
                  setBulk([]);
                }}
              />
            </Stack>
            {selecting && (
              <>
                <MultiChoice
                  label="Meals to delete"
                  value={bulk}
                  options={n.view.meals.map((m) => ({ value: m.id, label: m.name }))}
                  onChange={setBulk}
                />
                <AppButton
                  title={'Delete selected (' + bulk.length + ')'}
                  variant="danger"
                  disabled={!bulk.length}
                  onPress={() => setRemove(n.view.meals.filter((m) => bulk.includes(m.id)))}
                />
              </>
            )}

            <SavedMealList
              date={date}
              onOpen={(meal) => {
                setSelected(meal);
                setPortions('1');
              }}
            />
          </>
        ) : (
          <>
            <TextField
              label="Meal name"
              value={d.name}
              onChangeText={(name) => draft.setValue({ ...d, name })}
            />
            <NumericStepper
              label="Portions this recipe makes"
              value={d.servings}
              min={0.25}
              max={50}
              step={1}
              onChange={(servings) => draft.setValue({ ...d, servings })}
            />
            <MacroLine value={aggregate} portion={1 / (Number(d.servings) || 1)} />
            <MultiChoice
              label="Suitable meal groups"
              value={d.mealTypeIds}
              options={n.view.mealTypes.map((mt) => ({ value: mt.id, label: mt.name }))}
              onChange={(mealTypeIds) => draft.setValue({ ...d, mealTypeIds })}
            />
            <AppButton
              title={d.imageDataUri ? 'Replace photo' : 'Add photo'}
              variant="surface"
              onPress={() => void photo()}
            />
            {d.imageDataUri && (
              <AppButton
                title="Remove photo"
                variant="ghost"
                onPress={() => draft.setValue({ ...d, imageDataUri: null })}
              />
            )}
            {items.map((item, index) => (
              <Card key={item.foodItemId + index}>
                <Stack direction="row" align="center">
                  <Stack style={{ flex: 1 }}>
                    <IngredientName variant="label" text={item.food.name} estimated={item.estimated} />
                  </Stack>
                  <IconButton
                    icon="delete"
                    label={`Remove ${item.food.name}`}
                    onPress={() =>
                      draft.setValue({ ...d, items: d.items.filter((_, i) => i !== index) })
                    }
                  />
                </Stack>
                <QuantityStepper
                  label={`${item.food.name} grams`}
                  quantity={item.quantityMultiplier}
                  unit="g"
                  servingSizeG={item.food.servingSizeG}
                  step={5}
                  onProblem={onAmountProblem}
                  onQuantity={(q) =>
                    draft.setValue({
                      ...d,
                      items: d.items.map((x, i) =>
                        // The amount is theirs once they change it, so the estimate mark goes (#3999).
                        i === index && q !== x.quantityMultiplier
                          ? { ...x, quantityMultiplier: q, estimated: undefined }
                          : x,
                      ),
                    })
                  }
                />
              </Card>
            ))}
            <AppButton
              title="Add ingredient"
              variant="surface"
              onPress={() => setIngredient(true)}
            />
            <Disclosure title="Import a recipe">
              <TextField
                label="Recipe URL"
                value={d.url}
                keyboardType="url"
                autoCapitalize="none"
                onChangeText={(url) => draft.setValue({ ...d, url })}
              />
              <AppButton
                title="Import recipe"
                busy={busy}
                disabled={!d.url.trim()}
                onPress={() => void importRecipe()}
              />
              <Stack direction="row">
                <AppButton
                  title="Take photo"
                  variant="secondary"
                  disabled={busy}
                  onPress={() => void importRecipePhoto(true)}
                />
                <AppButton
                  title="Choose photo"
                  variant="secondary"
                  disabled={busy}
                  onPress={() => void importRecipePhoto(false)}
                />
              </Stack>
            </Disclosure>
            {cameraOff && <OpenSettingsButton />}
            {error?.includes('already exists') && (
              <AppButton title="Save a copy" disabled={amountBlocked} onPress={() => void save(true)} />
            )}
          </>
        )}
      </Sheet>
      {ingredient && (
        <IngredientPicker
          onClose={() => setIngredient(false)}
          onChoose={(food, isNew) => {
            draft.setValue({
              ...d,
              items: [
                ...d.items,
                { foodItemId: food.id, quantityMultiplier: 1, food: isNew ? food : undefined },
              ],
            });
            setIngredient(false);
          }}
        />
      )}
      {label && <MealLabelSheet meal={label} onClose={() => setLabel(null)} />}
      <Sheet
        visible={candidates.length > 0}
        fullHeight
        title="Recipes on this page"
        onClose={() => setCandidates([])}
        actions={<StatusIndicator label="Recipe import" busy={busy} error={error} />}
      >
        <AppText tone="muted">Review one recipe or select several to save.</AppText>
        <MultiChoice
          label="Recipes to save"
          value={choices}
          options={candidates.map((s, i) => ({ value: String(i), label: s.name }))}
          onChange={setChoices}
        />
        {candidates.map((s, i) => (
          <ListRow
            key={i}
            title={'Review ' + s.name}
            onPress={() => {
              draft.setValue({ ...d, ...scanRecipe(s, yieldCount, randomUUID) });
              setCandidates([]);
            }}
          />
        ))}
        <AppButton
          title="Save selected recipes"
          busy={busy}
          disabled={!choices.length}
          onPress={() =>
            void lock(async () => {
            setBusy(true);
            try {
              let skipped = 0;
              for (const choice of choices) {
                const value = scanRecipe(candidates[Number(choice)], yieldCount, randomUUID);
                const view = n.store!.view(date);
                if (
                  recipeDuplicate(
                    value.name,
                    Number(value.servings),
                    value.items,
                    view.foods,
                    view.meals,
                  )
                ) {
                  skipped++;
                  continue;
                }
                await n.store!.saveMeal(
                  {
                    name: value.name,
                    servings: Number(value.servings),
                    mealTypeIds: [],
                    items: value.items.map((i) => ({
                      foodItemId: i.foodItemId,
                      quantityMultiplier: i.quantityMultiplier,
                    })),
                  },
                  date,
                  value.items.flatMap((i) =>
                    i.food ? [{ ...i.food, quantityMultiplier: 1 }] : [],
                  ),
                );
              }
              setCandidates([]);
              setError(skipped ? `${skipped} matching recipes already saved.` : null);
            } catch (failure) {
              setError(
                refusalSentence(failure, MEAL_WORDS) ??
                  failureNotice(
                    'Some recipes could not save. Matching saved recipes are skipped on retry.',
                    failure,
                  ),
              );
            } finally {
              setBusy(false);
            }
            }, 'scan')
          }
        />
      </Sheet>
      <Sheet
        visible={selected !== null}
        fullHeight
        title={selected?.name ?? 'Meal'}
        onClose={() => setSelected(null)}
      >
        {selected && (
          <>
            {selected.imageDataUri && (
              <Image
                source={{ uri: selected.imageDataUri }}
                accessibilityLabel="Meal photo"
                style={{ height: theme.sizes.chartHeight * 2, borderRadius: theme.radii.card }}
              />
            )}
            {!portionsProblem && (
              <MacroLine value={selected.totals} portion={portionCount / selected.servings} />
            )}
            <AppText variant="caption" tone="muted">
              One portion is 1/{selected.servings} of the whole recipe.
            </AppText>
            <NumericStepper
              label="Portions"
              value={portions}
              min={0.25}
              max={50}
              step={0.5}
              error={portionsProblem ?? undefined}
              onChange={setPortions}
            />
            <Picker
              label="Meal group"
              value={bucket}
              options={n.view.mealTypes.map((mt) => ({ value: mt.id, label: mt.name }))}
              onChange={setBucket}
            />
            <AppButton
              title="Log meal"
              disabled={!bucket || !!portionsProblem}
              busy={busy}
              onPress={() =>
                void lock(async () => {
                  setBusy(true);
                  try {
                    await onLog(selected, bucket, portionCount);
                    setSelected(null);
                  } catch (failure) {
                    setError(failureNotice('Could not log this meal.', failure));
                  } finally {
                    setBusy(false);
                  }
                }, 'log')
              }
            />
            {selected.items.map((item) => (
              <ListRow
                key={item.foodItemId}
                title={item.foodItem.name}
                subtitle={ingredientAmountLabel(
                  item.foodItem.servingSizeG,
                  (item.quantityMultiplier / selected.servings) * portionCount,
                )}
              />
            ))}
            <AppButton
              title="Label & QR"
              variant="surface"
              onPress={() => setLabel(selected)}
            />
            <Stack direction="row">
              <AppButton title="Edit meal" variant="secondary" onPress={() => edit(selected)} />
              <AppButton
                title="Duplicate"
                variant="secondary"
                onPress={() => edit(selected, true)}
              />
              <AppButton
                title="Delete"
                variant="danger"
                onPress={() => setRemove([selected])}
              />
            </Stack>
          </>
        )}
      </Sheet>
      <Sheet visible={remove !== null} title="Delete meal" onClose={() => setRemove(null)}>
        {remove && (
          <ConfirmationCard
            title={`Delete ${remove.length === 1 ? remove[0].name : remove.length + ' meals'}?`}
            message="Logged history is kept."
            confirmLabel="Delete"
            cancelLabel="Cancel"
            danger
            onCancel={() => setRemove(null)}
            onConfirm={async () => {
              try {
                await n.store?.enqueue(
                  remove.map((m) => ({
                    domain: 'saved_meals',
                    date,
                    payload: { id: m.id, deleted: true },
                  })),
                );
                setBulk([]);
                setRemove(null);
                setSelected(null);
              } catch (failure) {
                setError(failureNotice('Could not delete this meal.', failure));
              }
            }}
          />
        )}
      </Sheet>
    </>
  );
}
