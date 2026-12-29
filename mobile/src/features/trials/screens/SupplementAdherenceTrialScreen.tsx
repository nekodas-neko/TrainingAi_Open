import { View } from 'react-native';
import { formatDateDisplay, todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { coreSpecs } from '../../nutrition/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { GRID_DAYS, adherence, countLine, gridDates, gridLabel, listed, stateWord, supplementLogRangeSpec, type DayState } from '../data/supplement-adherence';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { InlineRetry } from '../components/InlineRetry';
import { useTrialResource } from '../data/useTrialResource';
import { TrialOff } from '../components/TrialOff';
import type { TrialGate } from '../data/trial-state';
import type { Supplement } from '../../nutrition/data/models';
import { ReadFailedCard } from '../components/ReadFailedCard';

/**
 * Trial: for each supplement in use, the last 30 days as a grid of taken, missed and not scheduled days. The
 * three states differ by fill and outline as well as colour, and none is red. Read-only.
 */
export function SupplementAdherenceTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('supplement-adherence', today);
  const supplements = useTrialResource(coreSpecs.supplements, gate);
  const defs = supplements.data ? listed(supplements.data) : [];
  const shown = trialView({ gate, hasData: !!supplements.data, loading: supplements.loading, empty: !!supplements.data && defs.length === 0 });
  return (
    <PageLayout
      title="Supplement adherence"
      subtitle="Trial · last 30 days"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator
            label="Supplement adherence"
            busy={supplements.loading}
            error={supplements.data ? supplements.error : null}
            onRetry={supplements.refresh}
          />
        ) : undefined
      }
    >
      <TabPanel refreshing={supplements.refreshing} onRefresh={gate === 'on' ? supplements.refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' ? (
            <ReadFailedCard failure={supplements.error}
              title="Couldn’t load your supplements"
              loading={supplements.refreshing}
              onRetry={supplements.refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard title="No supplements yet" message="Add a supplement in Nutrition, and its 30 days show here." />
          ) : (
            <>
              {defs.map((def) => (
                <SupplementGrid key={def.id} def={def} gate={gate} today={today} timezone={timezone} />
              ))}
              <Legend />
              <AppText variant="caption" tone="muted">
                {`The ${GRID_DAYS} days before today, oldest first. Taken is any dose logged that day, ticked or from a meal. Not scheduled is a day before the supplement was added or started, or after its stop date. Today is left out. Nothing in the app reads it.`}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}

function SupplementGrid({
  def,
  gate,
  today,
  timezone,
}: {
  def: Supplement;
  gate: TrialGate;
  today: string;
  timezone: string | undefined;
}) {
  const { theme } = useTheme();
  const logs = useTrialResource(supplementLogRangeSpec(def.id, today), gate);
  const result = logs.data ? adherence(def, logs.data.logs, today, timezone) : null;
  const dates = gridDates(today);
  return (
    <Card accessible accessibilityLabel={result ? gridLabel(def.name, result) : `${def.name}. Loading.`}>
      <AppText variant="heading">{def.name}</AppText>
      {result ? (
        <>
          <AppText>{countLine(result)}</AppText>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.xs }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {result.cells.map((cell) => (
              <View key={cell.date} style={cellStyle(theme, cell.state)} />
            ))}
          </View>
          <AppText variant="caption" tone="muted">{`${formatDateDisplay(dates[0], 'short')} to ${formatDateDisplay(dates[dates.length - 1], 'short')}`}</AppText>
        </>
      ) : logs.loading ? (
        <Skeleton style={{ height: theme.sizes.gridCell * 2 }} />
      ) : (
        <InlineRetry failure={logs.error} message="Couldn’t load this supplement’s days." onRetry={logs.refresh} what="this supplement’s days" />
      )}
    </Card>
  );
}

function cellStyle(theme: ReturnType<typeof useTheme>['theme'], state: DayState) {
  const base = { width: theme.sizes.gridCell, height: theme.sizes.gridCell, borderRadius: theme.radii.swatch, borderWidth: theme.sizes.gridCellBorder } as const;
  if (state === 'taken') return { ...base, backgroundColor: theme.colors.brand, borderColor: theme.colors.brand };
  if (state === 'missed') return { ...base, backgroundColor: 'transparent', borderColor: theme.colors.muted };
  return { ...base, backgroundColor: 'transparent', borderColor: theme.colors.border, borderStyle: 'dashed' as const };
}

function Legend() {
  const { theme } = useTheme();
  return (
    <Stack direction="row" gap="md" accessible accessibilityLabel="Key: filled is taken, outlined is missed, empty is not scheduled">
      {(['taken', 'missed', 'none'] as const).map((state) => (
        <Stack key={state} direction="row" gap="xs" align="center">
          <View style={cellStyle(theme, state)} />
          <AppText variant="caption" tone="muted">{stateWord(state)}</AppText>
        </Stack>
      ))}
    </Stack>
  );
}
