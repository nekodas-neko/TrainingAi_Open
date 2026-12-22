import { randomUUID } from 'expo-crypto';
import { memo, useCallback, useDeferredValue, useMemo, useRef, useState } from 'react';
import { AppButton, ListRow, Sheet, StatusIndicator, TextField } from '../../../shared/ui';
import { useNutritionBase, useNutritionList, useNutritionRegion } from '../data/NutritionProvider';
import { FoodItemPushSchema, foodSchema, type Food, type Scan } from '../data/models';
import { NutritionFieldsForm, macroKeys } from './NutritionElements';
import { librarySearch } from '../data/food-library';
import { useFoodSearch } from '../data/useFoodSearch';
const NO_FOODS: Food[] = [];
const NO_IDS: string[] = [];
const LibraryRow = memo(function LibraryRow({
  food,
  onChoose,
}: {
  food: Food;
  onChoose: (food: Food) => void;
}) {
  return (
    <ListRow
      title={food.name}
      subtitle={food.servingSizeG + ' g'}
      onPress={() => onChoose(food)}
    />
  );
});

const DatabaseRow = memo(function DatabaseRow({
  scan,
  onChoose,
}: {
  scan: Scan;
  onChoose: (scan: Scan) => void;
}) {
  return (
    <ListRow
      title={scan.name}
      subtitle={scan.brand ?? undefined}
      onPress={() => onChoose(scan)}
    />
  );
});

/** The phone's matches for the typed text; skips a render when none of its inputs changed. */
const LibraryRows = memo(function LibraryRows({
  foods,
  server,
  query,
  retiredIds,
  onChoose,
}: {
  foods: readonly Food[];
  server: readonly Food[] | null;
  query: string;
  retiredIds: readonly string[];
  onChoose: (food: Food) => void;
}) {
  const rows = useMemo(
    () => librarySearch(foods, server, query, new Set(retiredIds), 30),
    [foods, server, query, retiredIds],
  );
  return (
    <>
      {rows.map((f) => (
        <LibraryRow key={f.id} food={f} onChoose={onChoose} />
      ))}
    </>
  );
});

export function IngredientPicker({
  onClose,
  onChoose,
}: {
  onClose: () => void;
  onChoose: (food: Food, isNew: boolean) => void;
}) {
  // Only the food list and the retired list: a logged food that changes neither does not render this.
  const { today } = useNutritionBase();
  const foods = useNutritionList((_, store) => store?.view(today).foods ?? NO_FOODS);
  const retiredFoodIds = useNutritionList((_, store) => store?.view(today).retiredFoodIds ?? NO_IDS);
  const region = useNutritionRegion();
  const [query, setQuery] = useState('');
  const [manual, setManual] = useState(false);
  const [fields, setFields] = useState<Record<string, string>>({ servingSizeG: '100' });
  const [error, setError] = useState<string | null>(null);
  // #3651: saved foods the phone has not cached are searched on the server, as in the logger.
  const search = useFoodSearch(query, !manual, region);
  function choose(scan: Partial<Food>) {
    try {
      const input = FoodItemPushSchema.parse({
        ...scan,
        id: randomUUID(),
        brand: scan.brand ?? undefined,
        barcode: scan.barcode ?? undefined,
        source: scan.source ?? 'barcode',
      });
      onChoose(
        foodSchema.parse({ proteinG: 0, carbsG: 0, fatG: 0, servingSizeG: 100, ...input }),
        true,
      );
    } catch {
      setError('Check the ingredient name, serving size and nutrients.');
    }
  }
  const deferred = useDeferredValue(query);
  // The same handlers every render, so the memoised rows are not drawn again for a keystroke.
  const latest = useRef({ onChoose, choose });
  latest.current = { onChoose, choose };
  const chooseLibrary = useCallback((food: Food) => latest.current.onChoose(food, false), []);
  const chooseScan = useCallback((scan: Scan) => latest.current.choose(scan), []);
  return (
    <Sheet
      visible
      fullHeight
      title="Add ingredient"
      onClose={onClose}
      actions={
        <StatusIndicator
          label="Ingredient search"
          busy={search.busy}
          error={error ?? search.error}
        />
      }
    >
      {manual ? (
        <>
          <NutritionFieldsForm value={fields} onChange={setFields} />
          <AppButton
            title="Add ingredient"
            onPress={() =>
              choose({
                name: fields.name,
                brand: fields.brand || undefined,
                source: 'manual',
                servingSizeG: Number(fields.servingSizeG),
                ...Object.fromEntries(macroKeys.map((k) => [k, Number(fields[k] ?? '')])),
              })
            }
          />
          <AppButton title="Back to search" variant="ghost" onPress={() => setManual(false)} />
        </>
      ) : (
        <>
          <TextField label="Search ingredients" value={query} onChangeText={setQuery} />
          <LibraryRows
            foods={foods}
            server={search.saved}
            query={deferred}
            retiredIds={retiredFoodIds}
            onChoose={chooseLibrary}
          />
          {search.database?.results.map((s, i) => (
            <DatabaseRow key={i} scan={s} onChoose={chooseScan} />
          ))}
          <AppButton
            title="Enter ingredient by hand"
            variant="surface"
            onPress={() => setManual(true)}
          />
        </>
      )}
    </Sheet>
  );
}
