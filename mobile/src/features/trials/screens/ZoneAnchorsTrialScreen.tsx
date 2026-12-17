import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { TrialOff } from '../components/TrialOff';
import { ANCHORS_NOTE, anchorRows, anchorsSpec } from '../data/zone-anchors';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';

/**
 * Trial: where the max and resting heart rate your zones are built on came from, in plain words, from the heart-rate
 * profile read the zone cards use. Read-only; nothing here changes an anchor.
 */
export function ZoneAnchorsTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const gate = useTrialGate('zone-anchors', todayInTz(timezone));
  const profile = useTrialResource(anchorsSpec, gate);
  const rows = profile.data ? anchorRows(profile.data) : null;
  const shown = trialView({ gate, hasData: !!rows, loading: profile.loading, empty: false });
  return (
    <PageLayout
      title="Zone anchors, explained"
      subtitle="Trial · heart rate"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Zone anchors, explained" busy={profile.loading} error={rows ? profile.error : null} onRetry={profile.refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={profile.refreshing} onRefresh={gate === 'on' ? profile.refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' || !rows ? (
            <StateCard
              error
              title="Couldn’t load your heart-rate profile"
              message="Check your connection and try again."
              action="Retry"
              loading={profile.refreshing}
              onAction={profile.refresh}
            />
          ) : (
            <>
              {rows.map((row) => (
                <Card key={row.key} accessible accessibilityLabel={row.label}>
                  <AppText variant="label">{row.title}</AppText>
                  <AppText variant="caption" style={{ fontVariant: ['tabular-nums'] }}>{row.text}</AppText>
                </Card>
              ))}
              <AppText variant="caption" tone="muted">{ANCHORS_NOTE}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
