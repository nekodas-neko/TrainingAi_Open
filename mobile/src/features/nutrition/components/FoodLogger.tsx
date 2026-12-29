import { feedback } from '../../../integrations/feedback/haptics';
import { decodeMealLabelScan } from '@trainingai/shared/nutrition/label-payload';
import { heldIngredientsSchema, withWeight } from '../data/estimated-ingredient';
import { IngredientName } from './IngredientName';
import { logDayLabel, logFoodTitle } from '../data/log-food-copy';
import { openingDraft } from '../data/opening-draft';
import { randomUUID } from 'expo-crypto';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { z } from 'zod';
import { pickNutritionImage } from '../../../integrations/nutrition/photo';
import { PhotoPreparationError } from '../../../integrations/nutrition/image-encoding';
import { CameraDeniedError, PHOTO_FAILED } from '../../../integrations/nutrition/camera-permission';
import {
  AppButton,
  AppText,
  Badge,
  Card,
  AmountDisclosure,
  Grid,
  ListRow,
  DecimalStepper,
  Picker,
  ProgressBar,
  SegmentedControl,
  Sheet,
  Stack,
  StatusIndicator,
  TextField,
  SheetFooter,
} from '../../../shared/ui';
import { energySpec } from '../../health/data/models';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { afterLoggingBarTone } from '../data/budget-line';
import {
  useWorkoutResource,
  useWorkoutResources,
} from '../../workouts/data/WorkoutDataProvider';
import { useWorkoutDraft } from '../../workouts/data/useWorkoutDraft';
import { useNutrition } from '../data/NutritionProvider';
import { clearDraftsInBackground, logOnceThenClose, pressLock, takeStaleDraft } from '../data/press-guards';
import { foodValidationMessage, MEAL_WORDS, normaliseFood } from '../data/food-values';
import { refusalSentence } from '../../../core/validation/refused.ts';
import { countedIntakeKcal, readEstimateRows } from '@trainingai/shared/nutrition/counted-intake';
import {
  FoodItemPushSchema,
  scanSchema,
  type Food,
  type SavedMeal,
  type Scan,
} from '../data/models';
import { numberFromTyped } from '../../../shared/decimal-input';
import { useAmountBlocked } from '../../../shared/amount-blocked';
import { reviewIngredientGrams } from '../data/ingredient-grams';
import { type QtyUnit } from '../data/quantities';
import { QuantityStepper } from './QuantityStepper';
import { draftTotals, ingredientItems, sharedMealDraft } from '../data/recipes';
import { SavedMealList } from './SavedMealList';
import { FoodSearchPanel } from './FoodSearchPanel';
import {
  barcodeError,
  candidatesForDraft,
  editedFields,
  foodScanError,
  perIngredientEntries,
  photoRetryAllowed,
  readFoodScan,
  savedSource,
  scanBasis,
  scanSource,
  shownAmount,
  shownFields,
  type ScanBasis,
} from '../data/scan-response';
import { photoDraftSchema } from '../data/photo-draft';
import { analyseFood } from '../data/analysis-guards';
import { claimDraft, draftAccount, saveCapturedPhoto } from '../data/photo-capture';
import { refineEstimate } from '../data/portion-refine';
import { settleBarcodeLookup } from '../data/barcode-lookup';
import { resolveBarcode } from '../data/food-library';
import { MacroLine, foodFields, macroKeys } from './NutritionElements';
import { DescribeFood, RefineEstimate, ReviewFields, newTyped } from './FoodLoggerFields';
import { OpenSettingsButton } from './OpenSettingsButton';
import { failureNotice, reportError } from '../../../core/reporting/index.ts';
import { formatCount, formatKcal } from '@trainingai/shared/format/number';
const draftSchema = z.object({
  step: z.enum(['capture', 'review', 'assign']),
  recipeServings: z.number().default(1),
  shared: z.boolean().default(false),
  fields: z.record(z.string(), z.string()),
  itemId: z.string().nullable(),
  source: z.string(),
  barcode: z.string().nullable(),
  imageDataUri: z.string().nullable(),
  ingredients: heldIngredientsSchema,
  quantity: z.string(),
  mealTypeId: z.string(),
  text: z.string(),
  url: z.string(),
  tab: z.enum(['recent', 'meals', 'search']),
  scanCandidates: z.array(scanSchema).default([]),
  // What the scan said and returned, so an edited scan saves as hand-entered (#2925).
  scanSource: z.string().nullable().default(null),
  scanBasis: z
    .object({
      calories: z.number(),
      proteinG: z.number(),
      carbsG: z.number(),
      fatG: z.number(),
      servingSizeG: z.number(),
    })
    .nullable()
    .default(null),
});
const initial: z.infer<typeof draftSchema> = {
  recipeServings: 1,
  shared: false,
  step: 'capture',
  fields: { servingSizeG: '100' },
  itemId: null,
  source: 'manual',
  barcode: null,
  imageDataUri: null,
  ingredients: [],
  quantity: '1',
  mealTypeId: '',
  text: '',
  url: '',
  tab: 'recent',
  scanCandidates: [],
  scanSource: null,
  scanBasis: null,
};
export function FoodLogger({
  date,
  mealTypeId,
  onClose,
  onRecipes,
  library = false,
  initialTab,
}: {
  date: string;
  mealTypeId?: string;
  onClose: () => void;
  onRecipes: (meal?: SavedMeal) => void;
  library?: boolean;
  /** Opens on this tab instead of the saved one (#2123: "Search all foods"). */
  initialTab?: 'search';
}) {
  const n = useNutrition(date);
  const { theme } = useTheme();
  const resources = useWorkoutResources();
  const loggerKey = `food-logger:${date}:${library ? 'library' : 'log'}`;
  const photoKey = `food-photo:${date}:${library ? 'library' : 'log'}`;
  const account = draftAccount(resources?.connection);
  const photoScope = resources
    ? JSON.stringify([resources.connection.origin, resources.connection.userId, photoKey])
    : '';
  const draft = useWorkoutDraft(loggerKey, draftSchema, {
    ...initial,
    mealTypeId: mealTypeId ?? n.view.mealTypes[0]?.id ?? '',
    tab: initialTab ?? (library ? 'meals' : 'recent'),
  });
  const d = draft.value;
  const latestDraft = useRef({ value: d, setValue: draft.setValue });
  latestDraft.current = { value: d, setValue: draft.setValue };
  const energy = useWorkoutResource(energySpec(date), d.step === 'assign');
  // One write for both: two effects each spreading the same stale snapshot overwrite each other.
  useEffect(() => {
    const latest = latestDraft.current;
    if (!draft.ready) return;
    const next = openingDraft(latest.value, { mealTypeId, tab: initialTab });
    if (next) latest.setValue(next);
  }, [draft.ready, mealTypeId, initialTab]);
  // #4431. A draft whose delete failed after its food was logged is dropped on the next open,
  // not offered as an unsaved food.
  useEffect(() => {
    if (!draft.ready) return;
    const loggedBefore = takeStaleDraft(account, loggerKey);
    const photoBefore = takeStaleDraft(account, photoKey);
    if (loggedBefore) {
      draft.setValue({
        ...initial,
        mealTypeId: mealTypeId ?? latestDraft.current.value.mealTypeId,
        tab: initialTab ?? (library ? 'meals' : 'recent'),
      });
    }
    if ((loggedBefore || photoBefore) && resources) {
      void clearDraftsInBackground(
        [loggedBefore ? loggerKey : null, photoBefore ? photoKey : null].filter(
          (key): key is string => key !== null,
        ),
        (key) => resources.clearDraft(key),
        reportError,
        account,
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.ready, loggerKey, photoKey, account]);
  // Merged onto the newest draft, not this render's: a box may have sent its typing up since.
  const update = (patch: Partial<typeof d>) => commitDraft(patch);
  const commitDraft = useCallback((patch: Record<string, unknown>) => {
    const cur = latestDraft.current;
    const next = { ...cur.value, ...patch } as typeof cur.value;
    cur.value = next;
    cur.setValue(next);
  }, []);
  // #5331. The review's figures. Kept steady between renders: the boxes take a new object as a
  // change from outside and drop what is being typed.
  const reviewFields = useMemo(
    () => shownFields(d.fields, { ingredients: d.ingredients, scanSource: d.scanSource, source: d.source }),
    [d.fields, d.ingredients, d.scanSource, d.source],
  );
  // Editing a macro figure by hand ends the ingredient breakdown that computed it.
  const commitFields = useCallback(
    (patch: Record<string, unknown>) => {
      const cur = latestDraft.current.value;
      const { fields, editedTotal } = editedFields(patch.fields as Record<string, string>, cur.fields, cur);
      commitDraft(editedTotal ? { ...patch, fields, ingredients: [] } : { ...patch, fields });
    },
    [commitDraft],
  );
  // #4791. Text boxes hold their own typing; before the sheet acts on the draft, or the app
  // leaves the foreground, they send it up.
  const typed = useRef(newTyped());
  const flushTyped = () => [...typed.current.flushers].map((flush) => flush()).some(Boolean);
  const loggerKeyRef = useRef(loggerKey);
  loggerKeyRef.current = loggerKey;
  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        // Only typing the draft has not seen: the draft hook saves the rest, and a sheet that
        // was only looked at stores nothing (#5088).
        if (flushTyped() && !abandoned.current && resources) {
          void resources.saveDraft(loggerKeyRef.current, latestDraft.current.value).catch(reportError);
        }
      }
    });
    return () => {
      listener.remove();
      // The sheet goes away with typing the draft has not seen: the draft keeps it, as it would
      // have when each key was sent up.
      if (flushTyped() && !abandoned.current && resources) {
        void resources.saveDraft(loggerKeyRef.current, latestDraft.current.value).catch(reportError);
      }
    };
  }, [resources]);
  const [busy, setBusy] = useState(false);
  const [captureStage, setCaptureStage] = useState<string | null>(null);
  const capturedPhoto = useRef<Awaited<ReturnType<typeof pickNutritionImage>>>(null);
  const capturedResult = useRef<{ image: string; scans: Scan[] } | null>(null);
  // Set once the sheet is closed, so an analysis still running cannot write the draft back.
  const abandoned = useRef(false);
  // A parent that unmounts the sheet without ✕ or a log abandons it too (#4446).
  useEffect(() => {
    abandoned.current = false;
    return () => {
      abandoned.current = true;
    };
  }, []);
  const [photoRetry, setPhotoRetry] = useState(false);
  const [photoLoadedScope, setPhotoLoadedScope] = useState<string | null>(null);
  const photoReady = photoLoadedScope === photoScope && !!resources;
  const [failure, setFailure] = useState<{ message: string; retryPhoto: boolean; settings?: boolean } | null>(null);
  const error = failure?.message ?? null;
  function setError(message: string | null, retryPhoto = false, settings = false) {
    setFailure(message ? { message, retryPhoto, settings } : null);
  }
  // The Recent / Search text, kept here so it survives a tab switch; the panel owns the state.
  const heldQuery = useRef('');
  // The My foods filter lives here, not in the list, so hiding this screen with the sheet open keeps it.
  const heldMealQuery = useRef('');
  const [unit, setUnit] = useState<QtyUnit>('serving');
  const [chipEpoch, setChipEpoch] = useState(0);
  // #5343. An amount box holds text that cannot be logged: the sheet's buttons wait for it.
  const [amountBlocked, onAmountProblem] = useAmountBlocked();
  const [barcode, setBarcode] = useState('');
  const [scanner, setScanner] = useState(false);
  const candidates = d.scanCandidates;
  const setCandidates = (scanCandidates: Scan[]) => update({ scanCandidates });
  useEffect(() => {
    let current = true;
    capturedPhoto.current = null;
    capturedResult.current = null;
    setPhotoRetry(false);
    setPhotoLoadedScope(null);
    if (resources) {
      void resources
        .draft(photoKey, photoDraftSchema)
        .then((saved) => {
          if (current) {
            capturedPhoto.current = saved;
            setPhotoRetry(!!saved);
            setPhotoLoadedScope(photoScope);
          }
        })
        .catch((failure) => {
          if (current) {
            setError(
              failureNotice(
                'Could not read your saved photo. Close and reopen food logging to retry.',
                failure,
              ),
            );
          }
        });
    }
    return () => {
      current = false;
    };
  }, [photoScope, photoKey, resources]);
  // #3651 / #3652. The phone keeps part of the library; the rest is searched on the server, and
  // a food the look-alike merge retired is never offered.
  const retired = new Set(n.view.retiredFoodIds);
  function pick(food: Food) {
    if (!draft.ready || busy) {
      return;
    }
    setError(null);
    update({
      fields: foodFields(food),
      itemId: food.id,
      source: food.source,
      imageDataUri: food.imageDataUri ?? null,
      ingredients: [],
      quantity: '1',
      scanSource: null,
      scanBasis: null,
      step: 'assign',
    });
  }
  function review(scan: Scan, thumbnail?: string | null) {
    setError(null);
    const fields = foodFields(scan as Partial<Food>);
    // The draft as it stands now, not as this render saw it: a box commits its text up to 150 ms
    // after the last key, so a render's `d` can miss what was just typed (#4818).
    const base = latestDraft.current.value;
    const next = {
      ...base,
      itemId: null,
      fields,
      source:
        scan.origin === 'barcode' || scan.origin === 'search'
          ? 'barcode'
          : scan.origin === 'text'
            ? 'text'
            : scan.origin === 'url'
              ? 'text'
              : 'ai',
      barcode: scan.barcode ?? null,
      imageDataUri: thumbnail ?? scan.imageDataUri ?? base.imageDataUri,
      ingredients: scan.ingredients ?? [],
      scanCandidates: [],
      scanSource: scanSource(scan),
      scanBasis: scanBasis(scan),
      step: 'review' as const,
    };
    draft.setValue(next);
    return next;
  }
  async function analyse(
    input: Record<string, unknown>,
    thumbnail?: string | null,
    capturing = false,
  ) {
    // A description or a refine needs no photo, so a saved photo that could not be read must not
    // block them (the error line already tells the person how to get the photo back).
    const needsPhoto = typeof input.image === 'string';
    if (!resources || !draft.ready || (needsPhoto && !photoReady) || (busy && !capturing)) {
      return;
    }
    setBusy(true);
    setError(null);
    setPhotoRetry(false);
    setCaptureStage('Analysing food…');
    let savingResult = false;
    try {
      const cached =
        typeof input.image === 'string' && capturedResult.current?.image === input.image
          ? capturedResult.current.scans
          : null;
      // A closed sheet makes no model call, and a close during it drops the answer (#4458, #4463).
      const kept = await analyseFood({
        scan: async () =>
          cached ??
          readFoodScan(
            await resources.connection.post('/api/nutrition/scan', {
              ...input,
              region: n.region,
            }),
          ),
        build: (scans) => {
          if (typeof input.image === 'string') {
            capturedResult.current = { image: input.image, scans };
          }
          let next: typeof d;
          if (scans.length > 1) {
            const base = latestDraft.current.value;
            next = {
              ...base,
              imageDataUri: thumbnail ?? base.imageDataUri,
              // One thumbnail in the draft, not one per candidate: choosing one falls back to it.
              scanCandidates: candidatesForDraft(scans, thumbnail),
            };
            draft.setValue(next);
          } else {
            next = review(scans[0], thumbnail);
          }
          savingResult = true;
          return next;
        },
        save: (next) => ({
          saveLogger: () => resources.saveDraft(loggerKey, next),
          clearPhoto: () => resources.clearDraft(photoKey),
          discardLogger: () => resources.clearDraft(loggerKey),
          discardPhoto: () => resources.clearDraft(photoKey),
          loggerLatest: claimDraft(loggerKey, account),
          photoLatest: claimDraft(photoKey, account),
          abandoned: () => abandoned.current,
        }),
        abandoned: () => abandoned.current,
      });
      // Closed while it was saving: both drafts are gone and the next opening starts clean (#4458).
      if (!kept) return;
      capturedPhoto.current = null;
      capturedResult.current = null;
    } catch (error) {
      setError(
        savingResult
          ? 'Analysis finished, but the result could not be saved on this phone. Retry to save it without analysing the photo again.'
          : foodScanError(error),
        typeof input.image === 'string' && !!capturedPhoto.current && photoRetryAllowed(error),
      );
      setPhotoRetry(
        typeof input.image === 'string' && !!capturedPhoto.current && photoRetryAllowed(error),
      );
    } finally {
      setBusy(false);
      setCaptureStage(null);
    }
  }
  async function lookup(code: string) {
    if (!resources || busy) {
      return;
    }
    setScanner(false);
    const label = decodeMealLabelScan(code);
    if (label?.kind === 'meal-id') {
      const meal = n.view.meals.find((m) => m.id === label.mealId);
      if (meal) {
        onRecipes(meal);
      } else {
        setError('This label belongs to a saved meal that is not available in your library.');
      }
      return;
    }
    if (label?.kind === 'shared-meal') {
      const { ingredients, totals, scanSource } = sharedMealDraft(label.meal);
      update({
        step: 'review',
        fields: foodFields({ ...totals, name: label.meal.name }),
        itemId: null,
        ingredients,
        source: 'text',
        scanSource,
        scanBasis: null,
        shared: true,
        recipeServings: label.meal.servings,
      });
      return;
    }
    setBusy(true);
    setError(null);
    // #4446: an answer that arrives after the sheet is closed changes nothing.
    await settleBarcodeLookup({
      // #3651 / #4432: a saved food, on the phone or in the library, beats the database; both are
      // asked together.
      resolve: () =>
        resolveBarcode(
          resources.connection,
          n.view.foods,
          code,
          retired,
          setCaptureStage,
        ),
      abandoned: () => abandoned.current,
      onSaved: pick,
      onScan: (scan) => review(scan),
      onError: (cause) => setError(barcodeError(cause)),
      settled: () => {
        setBusy(false);
        setCaptureStage(null);
      },
    });
  }
  async function photo(camera: boolean) {
    if (!draft.ready || !photoReady || busy) {
      return;
    }
    setBusy(true);
    setError(null);
    setPhotoRetry(false);
    setCaptureStage(camera ? 'Opening camera…' : 'Opening photos…');
    try {
      const image = await pickNutritionImage(camera, () => setCaptureStage('Preparing photo…'));
      if (image) {
        setCaptureStage('Saving photo…');
        // #4457: a close during the save removes the photo again and stops here.
        const kept = await saveCapturedPhoto({
          key: photoKey,
          account,
          save: () => resources!.saveDraft(photoKey, photoDraftSchema.parse(image)),
          discard: () => resources!.clearDraft(photoKey),
          abandoned: () => abandoned.current,
        });
        if (!kept) return;
        capturedPhoto.current = image;
        capturedResult.current = null;
        update({ imageDataUri: image.thumbnail });
        await analyse({ image: image.base64, mimeType: image.mimeType }, image.thumbnail, true);
      }
    } catch (error) {
      if (abandoned.current) {
        reportError(error);
      } else if (error instanceof CameraDeniedError) {
        setError(error.message, false, true);
      } else {
        setError(error instanceof PhotoPreparationError ? error.message : PHOTO_FAILED);
      }
    } finally {
      setBusy(false);
      setCaptureStage(null);
    }
  }
  function formBasis(fields: Record<string, string>): ScanBasis {
    return {
      calories: numberFromTyped(fields.calories ?? ''),
      proteinG: numberFromTyped(fields.proteinG ?? ''),
      carbsG: numberFromTyped(fields.carbsG ?? ''),
      fatG: numberFromTyped(fields.fatG ?? ''),
      servingSizeG: numberFromTyped(fields.servingSizeG ?? ''),
    };
  }
  function value() {
    // What is typed in the review boxes reaches the draft first.
    flushTyped();
    const fields = latestDraft.current.value.fields;
    const food = {
      id: '10000000-0000-4000-8000-000000000001',
      name: fields.name?.trim(),
      brand: fields.brand?.trim() || undefined,
      servingSizeG: numberFromTyped(fields.servingSizeG ?? ''),
      source: savedSource(d.scanSource, d.scanBasis, formBasis(fields), d.source, latestDraft.current.value.ingredients),
      barcode: d.barcode ?? undefined,
      imageDataUri: d.imageDataUri,
    };
    for (const key of [...macroKeys, 'fiberG', 'sugarG', 'sodiumMg', 'satFatG']) {
      Object.assign(food, {
        [key]: numberFromTyped(fields[key] ?? ''),
      });
    }
    const valid = FoodItemPushSchema.parse(food);
    return normaliseFood(
      {
        ...valid,
        servingSizeG: valid.servingSizeG ?? 100,
        proteinG: valid.proteinG ?? 0,
        carbsG: valid.carbsG ?? 0,
        fatG: valid.fatG ?? 0,
        source: valid.source ?? 'manual',
        quantityMultiplier: 1,
      },
      valid.id,
    );
  }
  const logOnce = useRef(logOnceThenClose()).current;
  const saveRecipeLock = useRef(pressLock()).current;
  async function save() {
    if (!n.store || busy) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const food = value();
      const entries =
        perIngredientEntries(latestDraft.current.value, Number(d.quantity)) ?? [
          {
            ...food,
            id: d.itemId ?? undefined,
            source: food.source ?? d.source,
            servingSizeG: food.servingSizeG ?? 100,
            proteinG: food.proteinG ?? 0,
            carbsG: food.carbsG ?? 0,
            fatG: food.fatG ?? 0,
            quantityMultiplier: Number(d.quantity),
          },
        ];
      // #4431. Closed as soon as the log write resolves: the entry is saved, so nothing after it
      // may leave a live Log food button on screen. The drafts are cleared behind the close.
      await logOnce(
        async () => {
          await n.store!.logFoods(entries, date, d.mealTypeId, { name: food.name });
        },
        () => {
          // Close first: nothing after it may leave a live button over a saved food.
          abandoned.current = true;
          onClose();
          feedback('success');
          if (resources) {
            void clearDraftsInBackground(
              [photoKey, loggerKey],
              (key) => resources.clearDraft(key),
              reportError,
              account,
            );
          }
        },
        reportError,
      );
    } catch (cause) {
      setError(
        cause instanceof z.ZodError
          ? foodValidationMessage(cause)
          : cause instanceof Error
            ? cause.message
            : 'Could not save.',
      );
    } finally {
      setBusy(false);
    }
  }
  // Closing the sheet abandons the food, as the current app's `handleClose` resets its steps
  // (components/nutrition/food-logger-sheet.tsx). The draft lives only while the sheet is open, so
  // an app Android closed mid-log (the camera can do that) comes back to it; ✕ or Back starts the
  // next Log food clean (#3707).
  function abandon() {
    abandoned.current = true;
    void Promise.all([resources?.clearDraft(photoKey), resources?.clearDraft(loggerKey)]).catch(
      reportError,
    );
    onClose();
  }
  const title = logFoodTitle(d.step);
  // #5331. What Log food will add at this quantity.
  const amount = shownAmount(
    d,
    {
      calories: numberFromTyped(d.fields.calories ?? '') || 0,
      proteinG: numberFromTyped(d.fields.proteinG ?? '') || 0,
      carbsG: numberFromTyped(d.fields.carbsG ?? '') || 0,
      fatG: numberFromTyped(d.fields.fatG ?? '') || 0,
    },
    Number(d.quantity),
  );
  return (
    <>
      <Sheet
        visible
        fullHeight
        title={captureStage ?? title}
        onClose={abandon}
        actions={
          <StatusIndicator
            label="Food logging"
            busy={busy || !draft.ready || (!!resources && !photoReady && !error)}
            error={error ?? draft.error}
            message={
              photoRetry && photoReady && d.step === 'capture'
                ? 'Your photo is saved on this phone and ready to analyse.'
                : null
            }
            actionLabel={error ? 'Retry photo' : 'Analyse saved photo'}
            onRetry={
              photoRetry &&
              photoReady &&
              !draft.error &&
              (error ? failure?.retryPhoto : d.step === 'capture')
                ? () => {
                    const image = capturedPhoto.current;
                    if (image) {
                      void analyse(
                        { image: image.base64, mimeType: image.mimeType },
                        image.thumbnail,
                      );
                    }
                  }
                : undefined
            }
          />
        }
        footer={
          d.step !== 'capture' ? (
            <SheetFooter
              back={{
                title: 'Previous',
                onPress: () =>
                  update({
                    step:
                      d.step === 'assign' && d.itemId
                        ? 'capture'
                        : d.step === 'assign'
                          ? 'review'
                          : 'capture',
                  }),
              }}
            >
              <AppButton
                title={d.step === 'review' ? 'Next' : 'Log food'}
                busy={busy}
                disabled={!draft.ready || amountBlocked}
                onPress={() => {
                  if (d.step === 'review') {
                    try {
                      const valid = value();
                      update({
                        step: 'assign',
                        fields: foodFields(valid),
                        // An untouched scan shows its repaired figures from here on; keep them
                        // counted as untouched, so the save still stores the scan's source.
                        scanBasis:
                          d.scanBasis && valid.source === d.scanSource
                            ? {
                                calories: valid.calories,
                                proteinG: valid.proteinG ?? 0,
                                carbsG: valid.carbsG ?? 0,
                                fatG: valid.fatG ?? 0,
                                servingSizeG: valid.servingSizeG ?? 100,
                              }
                            : d.scanBasis,
                      });
                      setError(null);
                    } catch (cause) {
                      setError(
                        cause instanceof z.ZodError
                          ? foodValidationMessage(cause)
                          : 'Check the food details and amounts.',
                      );
                    }
                  } else {
                    void save();
                  }
                }}
              />
            </SheetFooter>
          ) : undefined
        }
      >
        {d.step === 'capture' ? (
          <>
            {failure?.settings && <OpenSettingsButton />}
            <SegmentedControl
              label="Food library"
              value={d.tab}
              onChange={(tab) => update({ tab })}
              options={[
                { value: 'recent', label: 'Recent' },
                { value: 'meals', label: 'My foods' },
                { value: 'search', label: 'Search' },
              ]}
            />
            <Grid columns={2}>
              <AppButton
                title="Scan barcode"
                disabled={busy || !draft.ready}
                variant="surface"
                onPress={() => setScanner(true)}
              />
              <AppButton
                title="Take photo"
                disabled={busy || !draft.ready || !photoReady}
                variant="surface"
                onPress={() => void photo(true)}
              />
              <AppButton
                title="Choose photo"
                disabled={busy || !draft.ready || !photoReady}
                variant="surface"
                onPress={() => void photo(false)}
              />
              <AppButton
                title="Add by hand"
                disabled={busy || !draft.ready}
                variant="surface"
                onPress={() => {
                  setError(null);
                  update({
                    step: 'review',
                    fields: { servingSizeG: '100' },
                    source: 'manual',
                    itemId: null,
                    ingredients: [],
                    barcode: null,
                    imageDataUri: null,
                    scanCandidates: [],
                    scanSource: null,
                    scanBasis: null,
                    shared: false,
                  });
                }}
              />
            </Grid>
            <DescribeFood
              value={d.text}
              busy={busy}
              typed={typed}
              commit={commitDraft}
              onAnalyse={(text) => void analyse({ text })}
            />
            {d.tab === 'meals' ? (
              <>
                <AppButton
                  title="Build or import a recipe"
                  variant="secondary"
                  onPress={() => onRecipes()}
                />
                <SavedMealList
                  date={date}
                  onOpen={onRecipes}
                  held={heldMealQuery}
                />
              </>
            ) : (
              <>
                <FoodSearchPanel
                  date={date}
                  tab={d.tab === 'search' ? 'search' : 'recent'}
                  held={heldQuery}
                  onPick={pick}
                  onReview={review}
                />
              </>
            )}
          </>
        ) : d.step === 'review' ? (
          <>
            {d.source !== 'manual' && (
              <Badge
                label={
                  d.source === 'barcode' ? 'Food database' : 'Estimate · review before logging'
                }
              />
            )}
            {d.shared && (
              <AppButton
                title="Save shared recipe to My foods"
                variant="surface"
                disabled={amountBlocked}
                onPress={() =>
                  void saveRecipeLock(async () => {
                  try {
                    flushTyped();
                    const cur = latestDraft.current.value;
                    const items = ingredientItems(
                      cur.ingredients,
                      d.recipeServings,
                      randomUUID,
                      cur.scanSource === 'manual' ? 'manual' : 'ai',
                    );
                    await n.store!.saveMeal(
                      {
                        name: cur.fields.name,
                        servings: d.recipeServings,
                        items: items.map((i) => ({
                          foodItemId: i.foodItemId,
                          quantityMultiplier: i.quantityMultiplier,
                        })),
                      },
                      date,
                      items.flatMap((i) =>
                        i.food ? [{ ...i.food, quantityMultiplier: 1 }] : [],
                      ),
                    );
                    update({ shared: false });
                    setError(null);
                  } catch (failure) {
                    setError(
                      refusalSentence(failure, MEAL_WORDS) ??
                        failureNotice('Could not save this recipe.', failure),
                    );
                  }
                  })
                }
              />
            )}
            <ReviewFields value={reviewFields} typed={typed} commit={commitFields} />
            {!!d.ingredients.length && (
              <AmountDisclosure title="Ingredients" defaultOpen onProblem={onAmountProblem}>
                {(report) =>
                  d.ingredients.map((ingredient, index) => (
                  <Stack key={index}>
                    <IngredientName variant="label" text={ingredient.name} estimated={ingredient.estimated} />
                    <DecimalStepper
                      label={`${ingredient.name} grams`}
                      value={ingredient.weightG}
                      min={reviewIngredientGrams(d.ingredients.length).min}
                      max={reviewIngredientGrams(d.ingredients.length).max}
                      step={5}
                      limits={reviewIngredientGrams(d.ingredients.length)}
                      onProblem={report}
                      onValue={(weight) => {
                        if (weight == null) return;
                        flushTyped();
                        const cur = latestDraft.current.value;
                        // #5331. A total typed just before ends the ingredient list: nothing left
                        // to weigh, and an empty list would total zero.
                        if (!cur.ingredients[index]) return;
                        const ingredients = cur.ingredients.map((item, i) =>
                          i === index ? withWeight(item, weight) : item,
                        );
                        const computed = draftTotals(cur.scanSource, ingredients);
                        update({
                          ingredients,
                          fields: {
                            ...cur.fields,
                            ...Object.fromEntries(
                              Object.entries(computed).map(([key, value]) => [
                                key,
                                String(value),
                              ]),
                            ),
                          },
                        });
                      }}
                    />
                  </Stack>
                  ))
                }
              </AmountDisclosure>
            )}
            {d.source !== 'manual' && (
              <RefineEstimate
                value={d.text}
                busy={busy}
                typed={typed}
                commit={commitDraft}
                onRefine={(text) => {
                  flushTyped();
                  const cur = latestDraft.current.value;
                  // A portion ("it was 300 g") is rescaled here; only the rest asks the model.
                  refineEstimate(
                    {
                      correction: text,
                      fields: cur.fields,
                      ingredients: cur.ingredients,
                      total: (resized) => draftTotals(cur.scanSource, resized),
                    },
                    {
                      applyLocal: (local) => update({ ...local, text: '' }),
                      askModel: () => void analyse({ text: `${cur.fields.name}. ${text}` }),
                    },
                  );
                }}
              />
            )}
          </>
        ) : (
          <>
            <AppText variant="heading">{d.fields.name}</AppText>
            <Picker
              label="Meal group"
              value={d.mealTypeId}
              options={n.view.mealTypes.map((mt) => ({ value: mt.id, label: mt.name }))}
              onChange={(mealTypeId) => update({ mealTypeId })}
            />
            <SegmentedControl
              label="Quantity unit"
              value={unit}
              options={[
                { value: 'serving', label: 'Servings' },
                { value: 'g', label: 'Grams' },
              ]}
              onChange={setUnit}
            />
            <QuantityStepper
              key={`${unit}:${chipEpoch}`}
              label={unit === 'g' ? 'Grams' : 'Servings'}
              quantity={Number(d.quantity)}
              unit={unit}
              servingSizeG={numberFromTyped(d.fields.servingSizeG ?? '')}
              step={unit === 'g' ? 5 : 0.5}
              onQuantity={(q) => update({ quantity: String(q) })}
              onProblem={onAmountProblem}
            />
            <Stack direction="row" wrap>
              {[0.5, 1, 1.5, 2].map((q) => (
                <AppButton
                  key={q}
                  title={String(q) + '×'}
                  variant={Number(d.quantity) === q ? 'primary' : 'surface'}
                  onPress={() => {
                    // A chip sets the amount: the box shows it, not what was typed before.
                    setChipEpoch((n) => n + 1);
                    update({ quantity: String(q) });
                  }}
                />
              ))}
            </Stack>
            <AppText variant="caption" tone="muted">
              {logDayLabel(date, n.today)}
            </AppText>
            {/* No preview while the box holds an amount that will not be logged. */}
            {!amountBlocked &&
              date === n.today &&
              n.view.totals &&
              energy.data?.balance?.budgetKcal != null &&
              (() => {
                // #2863: the shared counted intake, with this food superseding its meal's estimate.
                const after = countedIntakeKcal({
                  loggedKcal: n.view.totals.calories + amount.calories,
                  estimates: readEstimateRows(energy.data.balance.estimatedMeals),
                  loggedMealTypeIds: [...n.view.logs.map((x) => x.mealTypeId), d.mealTypeId],
                });
                return (
                  <Card>
                    <AppText variant="caption">Today after logging</AppText>
                    <AppText>
                      {formatCount(after)} / {formatKcal(energy.data.balance.budgetKcal)}
                    </AppText>
                    <ProgressBar
                      value={after / energy.data.balance.budgetKcal}
                      color={theme.status[afterLoggingBarTone(after, energy.data.balance.budgetKcal)]}
                    />
                  </Card>
                );
              })()}
            {!amountBlocked && <MacroLine value={amount.value} portion={amount.portion} />}
          </>
        )}
      </Sheet>
      <Sheet
        visible={scanner}
        fullHeight
        title="Scan barcode"
        onClose={() => setScanner(false)}
      >
        <NativeBarcodeScanner active={scanner} onCode={(code) => void lookup(code)} />
        <TextField
          label="Barcode"
          value={barcode}
          onChangeText={setBarcode}
          keyboardType="number-pad"
        />
        <AppButton title="Look up barcode" onPress={() => void lookup(barcode)} />
      </Sheet>
      <Sheet
        visible={!!candidates.length}
        title="Choose a recipe"
        onClose={() => setCandidates([])}
      >
        {candidates.map((scan, index) => (
          <ListRow
            key={index}
            title={scan.name}
            onPress={() => review(scan)}
          />
        ))}
      </Sheet>
    </>
  );
}
function NativeBarcodeScanner({
  onCode,
  active,
}: {
  onCode: (code: string) => void;
  active: boolean;
}) {
  const [Scanner, setScanner] = useState<React.ComponentType<{
    onCode: (code: string) => void;
    active?: boolean;
  }> | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void import('../../../integrations/nutrition/BarcodeScanner')
      .then((scannerModule) => {
        if (active) setScanner(() => scannerModule.BarcodeScanner);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, []);
  return Scanner ? (
    <Scanner onCode={onCode} active={active} />
  ) : (
    <AppText tone="muted">
      {failed
        ? 'Camera scanning is not available on this phone. You can enter the barcode below.'
        : 'Opening camera…'}
    </AppText>
  );
}
