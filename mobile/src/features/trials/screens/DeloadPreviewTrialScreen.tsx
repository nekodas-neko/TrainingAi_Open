import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { phaseSetsSpec, programSpec, programWeekSpec } from '../../workouts/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { TrialOff } from '../components/TrialOff';
import { DELOAD_PREVIEW_NOTE, PREVIEW_WEEKS, deloadPreview } from '../data/deload-preview';
import { liftingReadSpec } from '../data/shared-reads';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';

/**
 * Trial: the next 8 weeks of the active program's own phases at the pace you have trained, and when its deload phase
 * starts. Read-only: it sets and starts nothing, and gives no advice.
 */
export function DeloadPreviewTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('deload-preview', today);
  const programs = useTrialResource(programSpec, gate);
  const phaseSets = useTrialResource(phaseSetsSpec, gate);
  const lifts = useTrialResource(liftingReadSpec, gate);
  const week = useTrialResource(programWeekSpec, gate);
  // The position is the app's own program-week read: without it there is nothing to lay out, so it is a failed read, never a guess.
  const ready = !!programs.data && !!phaseSets.data && !!lifts.data && week.data !== undefined && week.data !== null;
  const active = programs.data?.programs.find((program) => program.isActive) ?? null;
  const view = ready ? deloadPreview(active, phaseSets.data!.phaseSets, lifts.data!.sessions, today, week.data!) : null;
  const loading = programs.loading || phaseSets.loading || lifts.loading || week.loading;
  const shown = trialView({ gate, hasData: ready, loading, empty: false });
  const refresh = () => {
    programs.refresh();
    phaseSets.refresh();
    lifts.refresh();
    week.refresh();
  };
  return (
    <PageLayout
      title="Deload preview"
      subtitle={`Trial · next ${PREVIEW_WEEKS} weeks`}
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Deload preview" busy={loading} error={ready ? (programs.error ?? phaseSets.error ?? lifts.error ?? week.error) : null} onRetry={refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={programs.refreshing || phaseSets.refreshing || lifts.refreshing || week.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' || !view ? (
            <StateCard
              error
              title="Couldn’t load your program"
              message="Check your connection and try again."
              action="Retry"
              loading={programs.refreshing}
              onAction={refresh}
            />
          ) : view.kind !== 'ready' ? (
            <Card accessible accessibilityLabel={view.label}>
              <AppText>{view.line}</AppText>
            </Card>
          ) : (
            <>
              <Card accessible accessibilityLabel={[view.program, view.now, view.deload, view.early, view.pace].filter(Boolean).join(' ')}>
                <Stack gap="xs">
                  <AppText variant="heading">{view.program}</AppText>
                  <AppText style={{ fontVariant: ['tabular-nums'] }}>{view.now}</AppText>
                  <AppText style={{ fontVariant: ['tabular-nums'] }}>{view.deload}</AppText>
                  {view.early ? <AppText style={{ fontVariant: ['tabular-nums'] }}>{view.early}</AppText> : null}
                  <AppText variant="caption" tone="muted">{view.pace}</AppText>
                </Stack>
              </Card>
              <Card>
                <AppText variant="heading">Phases</AppText>
                {view.phases.map((row, index) => (
                  <AppText key={`${row.name}-${index}`} accessible accessibilityLabel={row.text} style={{ fontVariant: ['tabular-nums'] }}>
                    {row.text}
                  </AppText>
                ))}
              </Card>
              {view.weeks.length > 0 ? (
                <Card>
                  <AppText variant="heading">The next {PREVIEW_WEEKS} weeks</AppText>
                  {view.weeks.map((row) => (
                    <AppText key={row.week} accessible accessibilityLabel={row.text} style={{ fontVariant: ['tabular-nums'] }}>
                      {row.text}
                    </AppText>
                  ))}
                </Card>
              ) : null}
              <AppText variant="caption" tone="muted">{DELOAD_PREVIEW_NOTE}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
