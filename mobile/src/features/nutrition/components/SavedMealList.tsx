import { memo, useCallback, useRef, useState } from 'react';
import { View } from 'react-native';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { AppText, Badge, Card, ListRow, Stack, TextField, Thumbnail } from '../../../shared/ui';
import { portionKcalLine } from '../data/display';
import type { SavedMeal } from '../data/models';
import {
  filterMeals,
  mealCountLine,
  mealTags,
  MEAL_LIST_FOOTNOTE,
  MEAL_LIST_PAGE,
  visibleMeals,
} from '../data/saved-meal-list';
import { useNutritionView } from '../data/NutritionProvider';

const MealRow = memo(function MealRow({
  meal,
  mealTypes,
  first,
  onOpen,
}: {
  meal: SavedMeal;
  mealTypes: ReturnType<typeof useNutritionView>['mealTypes'];
  first: boolean;
  onOpen: (meal: SavedMeal) => void;
}) {
  const { theme } = useTheme();
  const { shown, extra } = mealTags(mealTypes, meal.mealTypeIds);
  return (
    <View
      style={{
        borderTopWidth: first ? 0 : 1,
        borderTopColor: theme.colors.border,
      }}
    >
      <ListRow
        leading={<Thumbnail uri={meal.imageDataUri} label={meal.name} />}
        density="compact"
        title={meal.name}
        subtitle={portionKcalLine(meal.servings, meal.totals.calories)}
        onPress={() => onOpen(meal)}
      />
      {shown.length > 0 && (
        <Stack
          direction="row"
          wrap
          gap="xs"
          style={{
            paddingHorizontal: theme.spacing.lg,
            paddingBottom: theme.spacing.sm,
          }}
        >
          {shown.map((mt) => (
            <Badge key={mt.id} label={mt.name} />
          ))}
          {extra > 0 && <Badge label={`+${extra}`} />}
        </Stack>
      )}
    </View>
  );
});

/**
 * The current app's My Foods list: a filter box, the item count, one grouped card with each
 * meal's meal-time tags, and the per-portion footnote. Shared by the Log Food sheet's My Foods tab
 * and the My Foods sheet. The filter text is state here, so typing renders this list and not the
 * sheet around it; `held` is where the caller keeps the text for a sheet that can be dropped with
 * its screen (#4099), written without a render.
 */
export function SavedMealList({
  date,
  onOpen,
  held,
}: {
  date: string;
  onOpen: (meal: SavedMeal) => void;
  held?: { current: string };
}) {
  const { theme } = useTheme();
  const view = useNutritionView(date);
  const [query, setText] = useState(held?.current ?? '');
  // How many rows are drawn: a page, and a page more for each press of "Show more". A new filter
  // starts again from the first page.
  const [shownCount, setShownCount] = useState(MEAL_LIST_PAGE);
  const setQuery = useCallback(
    (text: string) => {
      if (held) held.current = text;
      setText(text);
      setShownCount(MEAL_LIST_PAGE);
    },
    [held],
  );
  const latest = useRef(onOpen);
  latest.current = onOpen;
  const open = useCallback((meal: SavedMeal) => latest.current(meal), []);
  const all = view.meals;
  const meals = filterMeals(all, query);
  const { rows, left } = visibleMeals(meals, shownCount);
  if (!all.length) return null;
  return (
    <>
      <TextField
        label="Filter your meals"
        hideLabel
        placeholder="Filter your meals"
        leadingIcon="search"
        value={query}
        onChangeText={setQuery}
      />
      {meals.length > 0 ? (
        <AppText variant="listCount" tone="muted">
          {mealCountLine(meals.length)}
        </AppText>
      ) : (
        <AppText tone="muted">Nothing matches “{query.trim()}”.</AppText>
      )}
      {meals.length > 0 && (
        <Card padded={false}>
          {rows.map((meal, index) => (
            <MealRow
              key={meal.id}
              meal={meal}
              mealTypes={view.mealTypes}
              first={index === 0}
              onOpen={open}
            />
          ))}
          {left > 0 && (
            <View style={{ borderTopWidth: 1, borderTopColor: theme.colors.border }}>
              <ListRow
                density="compact"
                title={`Show more (${left} left)`}
                onPress={() => setShownCount((count) => count + MEAL_LIST_PAGE)}
              />
            </View>
          )}
        </Card>
      )}
      <AppText variant="caption" tone="muted">
        {MEAL_LIST_FOOTNOTE}
      </AppText>
    </>
  );
}
