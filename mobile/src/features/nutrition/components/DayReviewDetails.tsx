import { trendRows, TREND_TIME_DOMAIN } from '@trainingai/shared/nutrition/day-trends';
import { useRef, useState, useSyncExternalStore } from 'react';
import { connectivity } from '../../../core/sync/Connectivity';
import { trendsEmptyNotice } from '../data/day-digest';
import { z } from 'zod';
import {
  AppButton,
  AppText,
  Card,
  Icon,
  Stack,
  StatusIndicator,
  TextField,
} from '../../../shared/ui';
import {
  useWorkoutResource,
  useWorkoutResources,
} from '../../workouts/data/WorkoutDataProvider';
import { useWorkoutDraft } from '../../workouts/data/useWorkoutDraft';
import { useNutrition } from '../data/NutritionProvider';
import { scanSchema, weekWindowSpec } from '../data/models';
import { TrendRowCard } from '../../health/components/TrendRowCard';
import { MealLoggingStatus } from './MealLoggingStatus';
import { mealTypeIconName } from './meal-type-icon-names';
import { aiFailureText } from '../../account/api/client';
import { ingredientsToEntries, logsOneFoodPerIngredient, scannedFoodSource } from '@trainingai/shared/nutrition/food-source';
import { splitLoggableIngredients } from '@trainingai/shared/nutrition/quantity-bounds';
import { failureNotice } from '../../../core/reporting/index.ts';
import { formatKcal } from '@trainingai/shared/format/number';
export function DayReviewTrends({ date }: { date: string }) {
  const state = useWorkoutResource(weekWindowSpec(date));
  const data = state.data?.date === date ? state.data : null;
  // The same rows, colours and wording as the current app: the maths is the shared `trendRows`.
  const rows = data ? trendRows(data) : [];
  const offline = useSyncExternalStore(
    connectivity.subscribe,
    () => connectivity.isOffline(),
    () => false,
  );
  const emptyNotice = trendsEmptyNotice({ hasRows: rows.length > 0, offline });
  return (
    <Card>
      <Stack direction="row" justify="space-between">
        <AppText variant="subheading">Against the last week</AppText>
        <StatusIndicator
          label="Day comparisons"
          busy={state.loading}
          error={state.error}
          onRetry={state.refresh}
        />
      </Stack>
      {emptyNotice && (
        <AppText variant="caption" tone="muted">
          {emptyNotice}
        </AppText>
      )}
      {rows.map((row) => (
        <TrendRowCard
          key={row.spec.key}
          row={row}
          timeDomain={TREND_TIME_DOMAIN}
          absentLabel="No reading today"
        />
      ))}
    </Card>
  );
}
export function MealBackfill({
  date,
  onManual,
}: {
  date: string;
  onManual: (id: string) => void;
}) {
  const n = useNutrition(date);
  const resources = useWorkoutResources();
  const draft = useWorkoutDraft('meal-backfill:' + date, z.record(z.string(), z.string()), {});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // #4431: a ref, because two taps in one frame both see `busy` as null: one scan and one log each.
  const logging = useRef(false);
  async function log(id: string) {
    if (!resources || busy || logging.current) {
      return;
    }
    logging.current = true;
    setBusy(id);
    try {
      const scan = scanSchema.parse(
        await resources.connection.post('/api/nutrition/scan', {
          text: draft.value[id],
          region: n.region,
        }),
      );
      const ingredients = scan.ingredients ?? [];
      // #4319. One entry per ingredient through the shared builder; an ingredient too small to log
      // is left out and named, and the rest are still logged.
      const { kept, dropped } = splitLoggableIngredients(ingredients);
      const entries =
        logsOneFoodPerIngredient(ingredients)
          ? ingredientsToEntries(kept, 1, 'ai')
          : [{ ...scan, source: scannedFoodSource(scan, ingredients), quantityMultiplier: 1 }];
      if (!entries.length) {
        throw new Error('Every ingredient was too small to log.');
      }
      await n.store!.logFoods(entries, date, id, { name: scan.name });
      draft.setValue({ ...draft.value, [id]: '' });
      setError(null);
      setNotice(
        dropped.length && logsOneFoodPerIngredient(ingredients)
          ? `Logged. Left out as too small to log: ${dropped.join(', ')}.`
          : null,
      );
    } catch (cause) {
      setError(
        aiFailureText(cause, 'Could not identify or save the food. Your description is preserved.'),
      );
    } finally {
      logging.current = false;
      setBusy(null);
    }
  }
  return (
    <>
      <StatusIndicator
        label="Missing meals"
        busy={!!busy || !draft.ready}
        error={error ?? draft.error}
        message={notice}
      />
      {n.view.mealTypes.map((mt) => {
        const logs = n.view.logs.filter((l) => l.mealTypeId === mt.id);
        return (
          <Card key={mt.id}>
            <Stack direction="row" justify="space-between">
              <Stack direction="row" align="center" gap="xs">
                <Icon name={mealTypeIconName(mt.emoji)} tone="brand" />
                <AppText variant="label">{mt.name}</AppText>
              </Stack>
            </Stack>
            <MealLoggingStatus
              mealName={mt.name}
              status={n.view.mealStatuses[mt.id] ?? 'not_recorded'}
              busy={!!busy}
              onChange={(skipped) => {
                void n.store
                  ?.setMealSkipped(mt.id, date, skipped)
                  .catch((failure) => setError(failureNotice(
                    'Could not save this meal status.',
                    failure,
                  )));
              }}
            />
            {logs.map((l) => (
              <Stack key={l.id} direction="row" justify="space-between">
                <AppText variant="caption" tone="muted">
                  {l.foodItem.name}
                </AppText>
                <AppText variant="caption">{formatKcal(l.calories)}</AppText>
              </Stack>
            ))}
            {n.view.mealStatuses[mt.id] !== 'skipped' && (
              <>
                <TextField
                  label={'What did you have for ' + mt.name.toLowerCase() + '?'}
                  value={draft.value[mt.id] ?? ''}
                  onChangeText={(text) => draft.setValue({ ...draft.value, [mt.id]: text })}
                />
                <Stack direction="row">
                  <AppButton
                    title={'Log ' + mt.name}
                    busy={busy === mt.id}
                    disabled={!draft.ready || !!busy || !draft.value[mt.id]?.trim()}
                    onPress={() => void log(mt.id)}
                  />
                  <AppButton
                    title="Choose food"
                    variant="ghost"
                    onPress={() => onManual(mt.id)}
                  />
                </Stack>
              </>
            )}
          </Card>
        );
      })}
    </>
  );
}
