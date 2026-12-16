import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { leaderboardSpec } from '../../social/data/models';
import { SIZER_NOTE, ownWeek, sizerLimits, sizerSection, sizerWeekSpec, sizerWindows, type OwnWeek } from '../data/challenge-sizer';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { TrialOff } from '../components/TrialOff';

/**
 * Trial: figures for choosing a team week's target. Your last four finished weeks and each friend's week so far.
 * It starts nothing, sends nothing and suggests no number; the start sheet is not touched.
 */
export function ChallengeSizerTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('challenge-sizer', today);
  const windows = sizerWindows(today);
  const board = useTrialResource(leaderboardSpec, gate);
  const w0 = useTrialResource(sizerWeekSpec(windows[0]), gate);
  const w1 = useTrialResource(sizerWeekSpec(windows[1]), gate);
  const w2 = useTrialResource(sizerWeekSpec(windows[2]), gate);
  const w3 = useTrialResource(sizerWeekSpec(windows[3]), gate);
  const reads = [w0, w1, w2, w3];
  const own = reads.map((read, index) => ownWeek(windows[index], read.data));
  const ready = own.every((week): week is OwnWeek => week !== null) && !!board.data;
  const failedRead = [board, ...reads].some((read) => read.error !== null);
  const anyLoading = [board, ...reads].some((read) => read.loading);
  const shown = trialView({ gate, hasData: ready, loading: anyLoading && !failedRead, empty: false });
  const refresh = () => {
    board.refresh();
    reads.forEach((read) => read.refresh());
  };
  const sections = ready ? (['sessions', 'volume'] as const).map((metric) => sizerSection(metric, own as OwnWeek[], board.data!.entries)) : [];
  return (
    <PageLayout
      title="Challenge sizer"
      subtitle="Trial · friends"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Challenge sizer" busy={anyLoading} error={ready && failedRead ? 'Couldn’t refresh' : null} onRetry={refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={board.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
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
              title="Couldn’t load the figures"
              message="Check your connection and try again."
              action="Retry"
              loading={board.refreshing}
              onAction={refresh}
            />
          ) : (
            <>
              {sections.map((section) => (
                <Card key={section.metric}>
                  <Stack gap="xs" accessible accessibilityLabel={section.spoken}>
                    <AppText variant="heading">{section.title}</AppText>
                    {section.lines.map((line) => (
                      <Stack key={line.key} gap="xs">
                        <AppText variant="caption" tone="muted">
                          {line.heading}
                        </AppText>
                        <AppText style={{ fontVariant: ['tabular-nums'] }}>{line.text}</AppText>
                      </Stack>
                    ))}
                  </Stack>
                </Card>
              ))}
              <AppText variant="caption" tone="muted">
                {sizerLimits()}
              </AppText>
              <AppText variant="caption" tone="muted">
                {SIZER_NOTE}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
