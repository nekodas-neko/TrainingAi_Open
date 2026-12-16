import { useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, ChipPicker, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { TrialOff } from '../components/TrialOff';
import { FOOD_SOURCES_BASIS, NUTRIENT_LABEL, fibreGapLine, foodRows, foodSourcesSpec, hasAny, totalLine, type Nutrient } from '../data/food-sources';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';

/**
 * Trial: the foods that gave the most protein and fibre over the last 30 days, with each one's share of the total.
 * Totals per food come from one read-only route; nothing else reads them and they advise nothing.
 */
export function FoodSourcesTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('food-sources', today);
  const sources = useTrialResource(foodSourcesSpec, gate);
  const [nutrient, setNutrient] = useState<Nutrient>('protein');
  const answer = sources.data;
  const shown = trialView({ gate, hasData: !!answer, loading: sources.loading, empty: !!answer && !hasAny(answer) });
  const block = answer ? answer[nutrient] : null;
  const rows = block ? foodRows(nutrient, block.top) : [];
  const gap = answer && nutrient === 'fibre' ? fibreGapLine(answer) : null;
  return (
    <PageLayout
      title="Where your protein and fibre come from"
      subtitle="Trial · last 30 days"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Where your protein and fibre come from" busy={sources.loading} error={answer ? sources.error : null} onRetry={sources.refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={sources.refreshing} onRefresh={gate === 'on' ? sources.refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' ? (
            <StateCard
              error
              title="Couldn’t load your foods"
              message="Check your connection and try again."
              action="Retry"
              loading={sources.refreshing}
              onAction={sources.refresh}
            />
          ) : shown === 'empty' || !answer || !block ? (
            <StateCard
              title="No complete day with protein or fibre yet"
              message="Mark a day’s food as complete and the foods that gave the most show here."
            />
          ) : (
            <>
              <ChipPicker
                label="Nutrient"
                value={nutrient}
                options={(['protein', 'fibre'] as const).map((value) => ({ label: NUTRIENT_LABEL[value], value }))}
                onChange={(value) => value && setNutrient(value)}
              />
              <Card>
                <AppText variant="heading">Top foods for {nutrient}</AppText>
                <AppText variant="caption" tone="muted" accessible accessibilityLabel={totalLine(nutrient, block.totalG, answer.days)}>
                  {totalLine(nutrient, block.totalG, answer.days)}
                </AppText>
                {rows.length === 0 ? (
                  <AppText tone="muted">{`No logged food had any ${nutrient} stored.`}</AppText>
                ) : (
                  rows.map((row) => (
                    <Stack key={row.key} direction="row" justify="space-between" accessible accessibilityLabel={row.spoken}>
                      <AppText variant="label" style={{ flexShrink: 1 }}>{row.name}</AppText>
                      <AppText variant="caption" style={{ fontVariant: ['tabular-nums'], textAlign: 'right' }}>
                        {row.text}
                      </AppText>
                    </Stack>
                  ))
                )}
                {gap ? <AppText variant="caption" tone="muted">{gap}</AppText> : null}
              </Card>
              <AppText variant="caption" tone="muted">
                {FOOD_SOURCES_BASIS}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
