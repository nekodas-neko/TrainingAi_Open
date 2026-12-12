import { randomUUID } from 'expo-crypto';
import { useState } from 'react';
import { AppButton, ListRow, Sheet, StatusIndicator, TextField } from '../../../shared/ui';
import { useNutrition } from '../data/NutritionProvider';
import { FoodItemPushSchema, foodSchema, type Food } from '../data/models';
import { NutritionFieldsForm, macroKeys } from './NutritionElements';
import { librarySearch } from '../data/food-library';
import { useFoodSearch } from '../data/useFoodSearch';
export function IngredientPicker({
  onClose,
  onChoose,
}: {
  onClose: () => void;
  onChoose: (food: Food, isNew: boolean) => void;
}) {
  const n = useNutrition();
  const [query, setQuery] = useState('');
  const [manual, setManual] = useState(false);
  const [fields, setFields] = useState<Record<string, string>>({ servingSizeG: '100' });
  const [error, setError] = useState<string | null>(null);
  // #3651: saved foods the phone has not cached are searched on the server, as in the logger.
  const search = useFoodSearch(query, !manual, n.region);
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
          {librarySearch(n.view.foods, search.saved, query, new Set(n.view.retiredFoodIds), 30).map(
            (f) => (
              <ListRow
                key={f.id}
                title={f.name}
                subtitle={f.servingSizeG + ' g'}
                onPress={() => onChoose(f, false)}
              />
            ),
          )}
          {search.database?.results.map((s, i) => (
            <ListRow
              key={i}
              title={s.name}
              subtitle={s.brand ?? undefined}
              onPress={() => choose(s)}
            />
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
