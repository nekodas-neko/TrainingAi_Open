import { useEffect } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { energySpec } from '../../health/data/models';
import { useNutritionSelector, useNutritionStore } from '../../nutrition/data/NutritionProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { TrialOff } from '../components/TrialOff';
import { FOOD_GAP_NOTE, GAP_DAYS, gapLine, gapRows, proteinGap, usualFoodsSpec } from '../data/food-gap';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';

/**
 * Trial: the protein still to go today against your target, and below it the foods and saved meals you have logged
 * whose usual portion comes closest to that amount. Read-only: nothing is logged from here and nothing is advised.
 */
export function FoodGapTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('food-gap', today);
  const usual = useTrialResource(usualFoodsSpec, gate);
  // The same two reads the Nutrition day card uses for its protein figure: the energy read's scaled target and the store's day.
  const energy = useTrialResource(energySpec(today), gate);
  const store = useNutritionStore();
  const nutrition = useNutritionSelector((state) => state);
  useEffect(() => {
    if (gate === 'on') void store?.refreshAll(today);
  }, [gate, store, today]);
  const scaled = energy.data?.date === today ? (energy.data.macroTargets?.scaled.proteinG ?? null) : null;
  const gap = proteinGap(nutrition, today, scaled);
  const rows = usual.data && gap.kind === 'gap' ? gapRows(usual.data, gap.toGoG) : [];
  const shown = trialView({ gate, hasData: !!usual.data, loading: usual.loading, empty: false });
  const refresh = () => {
    usual.refresh();
    energy.refresh();
    if (store) void store.refreshAll(today, true);
  };
  return (
    <PageLayout
      title="Foods for the gap"
      subtitle={`Trial · last ${GAP_DAYS} days`}
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Foods for the gap" busy={usual.loading} error={usual.data ? usual.error : null} onRetry={refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={usual.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' || !usual.data ? (
            <StateCard
              error
              title="Couldn’t load your foods"
              message="Check your connection and try again."
              action="Retry"
              loading={usual.refreshing}
              onAction={refresh}
            />
          ) : (
            <>
              <Card accessible accessibilityLabel={`Protein today. ${gapLine(gap)}`}>
                <Stack gap="xs">
                  <AppText variant="heading">Protein today</AppText>
                  <AppText style={{ fontVariant: ['tabular-nums'] }}>{gapLine(gap)}</AppText>
                </Stack>
              </Card>
              {gap.kind === 'gap' ? (
                <Card>
                  <AppText variant="heading">Foods you log</AppText>
                  {rows.length === 0 ? (
                    <AppText tone="muted">No food or saved meal you have logged at least twice has protein in its usual portion yet.</AppText>
                  ) : (
                    rows.map((row) => (
                      <AppText key={row.key} accessible accessibilityLabel={row.spoken} style={{ fontVariant: ['tabular-nums'] }}>
                        {row.text}
                      </AppText>
                    ))
                  )}
                </Card>
              ) : null}
              <AppText variant="caption" tone="muted">{FOOD_GAP_NOTE}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
