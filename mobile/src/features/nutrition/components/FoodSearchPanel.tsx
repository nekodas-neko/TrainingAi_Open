import { memo, useCallback, useDeferredValue, useMemo, useRef, useState } from 'react';
import { macroCalorieWarning } from '@trainingai/shared/nutrition/scan-totals';
import { z } from 'zod';
import { AppText, ListRow, StatusIndicator, TextField, Thumbnail } from '../../../shared/ui';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import {
  useNutritionRegion,
  useNutritionSelector,
  useNutritionView,
} from '../data/NutritionProvider';
import { foodLine } from '../data/display';
import { librarySearch, phoneThenServerRecent } from '../data/food-library';
import { foodSchema, type Food, type Scan } from '../data/models';
import { useFoodSearch } from '../data/useFoodSearch';

const NO_FOODS: Food[] = [];

/** One Recent / saved-food row. Memoised: `food` is the stored object and `onPick` is stable. */
export const FoodRow = memo(function FoodRow({
  food,
  onPick,
}: {
  food: Food;
  onPick: (food: Food) => void;
}) {
  return (
    <ListRow
      leading={<Thumbnail uri={food.imageDataUri} label={food.name} />}
      density="compact"
      title={food.name}
      subtitle={foodLine(food.brand, food.servingSizeG, food.calories)}
      onPress={() => onPick(food)}
    />
  );
});

const ScanRow = memo(function ScanRow({
  scan,
  onReview,
}: {
  scan: Scan;
  onReview: (scan: Scan) => void;
}) {
  return (
    <ListRow
      title={scan.name}
      subtitle={foodLine(scan.brand, scan.servingSizeG, scan.calories)}
      warning={
        macroCalorieWarning(scan)
          ? 'Its macros and calories disagree — check before using'
          : undefined
      }
      onPress={() => onReview(scan)}
    />
  );
});

/** The phone's own matches for the typed text. It reads the live text, never a debounced copy. */
export const FoodResultList = memo(function FoodResultList({
  tab,
  query,
  foods,
  retiredIds,
  logs,
  phoneRecent,
  phoneHoldsLogs,
  serverRecent,
  serverSaved,
  onPick,
}: {
  tab: 'recent' | 'search';
  query: string;
  foods: readonly Food[];
  retiredIds: readonly string[];
  logs: readonly { foodItem: Food }[];
  phoneRecent: readonly Food[];
  phoneHoldsLogs: boolean;
  serverRecent: readonly Food[] | null;
  serverSaved: readonly Food[] | null;
  onPick: (food: Food) => void;
}) {
  const retired = useMemo(() => new Set(retiredIds), [retiredIds]);
  const rows = useMemo(() => {
    if (tab === 'recent') {
      const all = phoneHoldsLogs
        ? phoneRecent
        : phoneThenServerRecent(
            phoneRecent,
            serverRecent ?? logs.map((log) => log.foodItem),
            foods,
            retired,
          );
      return all.filter((food) => food.name.toLowerCase().includes(query.toLowerCase())).slice(0, 50);
    }
    return librarySearch(foods, serverSaved, query, retired);
  }, [tab, query, foods, retired, logs, phoneRecent, phoneHoldsLogs, serverRecent, serverSaved]);
  return (
    <>
      {rows.map((food) => (
        <FoodRow key={food.id} food={food} onPick={onPick} />
      ))}
    </>
  );
});

type SearchState = ReturnType<typeof useFoodSearch>;

/** The server half of the search tab: status line, unavailable note and the database rows. */
export const ServerFoodResults = memo(function ServerFoodResults({
  busy,
  error,
  retry,
  database,
  onReview,
}: {
  busy: boolean;
  error: SearchState['error'];
  retry: SearchState['retry'];
  database: SearchState['database'];
  onReview: (scan: Scan) => void;
}) {
  return (
    <>
      <StatusIndicator label="Food search" busy={busy} error={error} onRetry={retry} />
      {database?.unavailable && (
        <AppText tone="muted">The food database is temporarily unavailable.</AppText>
      )}
      {database?.results.map((scan, index) => (
        <ScanRow key={scan.barcode ?? index} scan={scan} onReview={onReview} />
      ))}
    </>
  );
});

/**
 * The Recent and Search tabs: the box, the phone's matches and the server's. The typed text is
 * state here, not in the sheet, so a keystroke renders this panel and not the sheet around it.
 * The list takes a deferred copy, so the box echoes first. `held` keeps the text when the tab
 * is left and reopened (the sheet owns it), written without a render.
 */
export function FoodSearchPanel({
  date,
  tab,
  held,
  onPick,
  onReview,
}: {
  date: string;
  tab: 'recent' | 'search';
  held: { current: string };
  onPick: (food: Food) => void;
  onReview: (scan: Scan) => void;
}) {
  const [query, setQuery] = useState(held.current);
  const change = useCallback(
    (text: string) => {
      held.current = text;
      setQuery(text);
    },
    [held],
  );
  const view = useNutritionView(date);
  const region = useNutritionRegion();
  // #4430. The Recent tab reads this phone's own logs, queued ones included. The server's list is
  // asked until the phone holds as many distinct foods as the server's cap.
  const phoneRecent = useNutritionSelector((_state, store) => store?.recentFoods() ?? NO_FOODS);
  const phoneHoldsLogs = useNutritionSelector(
    (_state, store) => store?.phoneRecentIsComplete() ?? false,
  );
  const recent = useWorkoutResource(
    { path: '/api/nutrition/recent-for-meal', ttl: 300000, schema: z.array(foodSchema) },
    tab === 'recent' && !phoneHoldsLogs,
  );
  // #3651 / #3652. The phone keeps part of the library; the rest is searched on the server.
  const search = useFoodSearch(query, tab === 'search', region);
  const deferred = useDeferredValue(query);
  // The same pick, whatever the parent's closure is this render.
  const latest = useRef({ onPick, onReview });
  latest.current = { onPick, onReview };
  const pick = useCallback((food: Food) => latest.current.onPick(food), []);
  const review = useCallback((scan: Scan) => latest.current.onReview(scan), []);
  return (
    <>
      <TextField
        label={tab === 'search' ? 'Search the food database' : 'Search recent foods'}
        hideLabel
        placeholder={tab === 'search' ? 'Search the food database…' : 'Search recent foods'}
        leadingIcon="search"
        value={query}
        onChangeText={change}
      />
      <FoodResultList
        tab={tab}
        query={deferred}
        foods={view.foods}
        retiredIds={view.retiredFoodIds}
        logs={view.logs}
        phoneRecent={phoneRecent}
        phoneHoldsLogs={phoneHoldsLogs}
        serverRecent={recent.data}
        serverSaved={search.saved}
        onPick={pick}
      />
      {tab === 'search' && (
        <ServerFoodResults
          busy={search.busy}
          error={search.error}
          retry={search.retry}
          database={search.database}
          onReview={review}
        />
      )}
    </>
  );
}
