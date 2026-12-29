import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { phaseSetsSpec, programSpec, programWeekSpec } from '../../workouts/data/models';
import { oneRmTextIn } from '../../workouts/logging/preferences';
import { useWeightUnitsByName } from '../../workouts/logging/WorkoutJournalProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { ReadFailedCard } from '../components/ReadFailedCard';
import { TrialOff } from '../components/TrialOff';
import { MIN_DELOADS, WINDOW, deloadLookbackSpec, kindText, liftText, lookback, vitalText, weekText } from '../data/deload-lookback';
import { DELOAD_PREVIEW_NOTE, PREVIEW_WEEKS, deloadPreview } from '../data/deload-preview';
import { notEnough } from '../data/not-enough';
import { liftingReadSpec } from '../data/shared-reads';
import { E1RM_GLOSS, HRV_GLOSS } from '../data/terms';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { yearRowsSpec } from '../data/year-rows';
import { resolveActiveProgram } from '@trainingai/shared/programs/active-program';

/**
 * Trial: the next deload and the next 8 weeks of the active program's own phases at the pace you have trained,
 * then each past deload week with what changed around it. Read-only: it sets and starts nothing, and gives no
 * advice. The two parts read apart, so one failing never blanks the other.
 */
export function DeloadTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('deload', today);
  const programs = useTrialResource(programSpec, gate);
  const phaseSets = useTrialResource(phaseSetsSpec, gate);
  const lifts = useTrialResource(liftingReadSpec, gate);
  const week = useTrialResource(programWeekSpec, gate);
  const sessions = useTrialResource(deloadLookbackSpec, gate);
  const body = useTrialResource(yearRowsSpec(today), gate);
  const unitOfLift = useWeightUnitsByName();
  // The position is the app's own program-week read: without it there is nothing to lay out, so it is a failed read, never a guess.
  const ready = !!programs.data && !!phaseSets.data && !!lifts.data && week.data !== undefined && week.data !== null;
  const active = resolveActiveProgram(programs.data?.programs ?? []);
  const view = ready ? deloadPreview(active, phaseSets.data!.phaseSets, lifts.data!.sessions, today, week.data!) : null;
  const rows = body.data?.measuredOverview;
  const result = sessions.data && rows ? lookback(sessions.data, rows, today) : null;
  const previewReads = [programs, phaseSets, lifts, week];
  const lookbackReads = [sessions, body];
  const previewLoading = previewReads.some((read) => read.loading);
  const lookbackLoading = lookbackReads.some((read) => read.loading);
  const refreshPreview = () => previewReads.forEach((read) => read.refresh());
  const refreshLookback = () => lookbackReads.forEach((read) => read.refresh());
  const refresh = () => {
    refreshPreview();
    refreshLookback();
  };
  const refreshing = [...previewReads, ...lookbackReads].some((read) => read.refreshing);
  const kg = (lift: { exerciseName: string }, value: number) => oneRmTextIn(value, 'weighted', unitOfLift(lift.exerciseName)) ?? '';
  const waiting = (
    <Card>
      <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
    </Card>
  );
  return (
    <PageLayout
      title="Deload"
      subtitle="Trial · next deload and past ones"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator
            label="Deload"
            busy={previewLoading || lookbackLoading}
            error={
              (ready ? previewReads.find((read) => read.error)?.error : null) ??
              (result ? lookbackReads.find((read) => read.error)?.error : null) ??
              null
            }
            onRetry={refresh}
          />
        ) : undefined
      }
    >
      <TabPanel refreshing={refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {gate === 'off' ? (
            <TrialOff />
          ) : gate !== 'on' && !view && !result ? (
            waiting
          ) : (
            <>
              {!view ? (
                previewLoading ? (
                  waiting
                ) : (
                  <ReadFailedCard failure={previewReads.map((read) => read.error)} title="Couldn’t load your program" actionLabel="Retry next deload" loading={programs.refreshing} onRetry={refreshPreview} />
                )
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
              <AppText variant="subheading">Past deloads</AppText>
              {!result ? (
                lookbackLoading ? (
                  waiting
                ) : (
                  <ReadFailedCard failure={lookbackReads.map((read) => read.error)} title="Couldn’t load your deloads" actionLabel="Retry past deloads" loading={refreshing} onRetry={refreshLookback} />
                )
              ) : !result.enough ? (
                <AppText tone="muted">{`${notEnough('deloads', result.count, MIN_DELOADS)}.`}</AppText>
              ) : (
                <>
                  <Card accessible accessibilityLabel={`${result.sentence} Based on ${result.compared} of ${result.count} deloads.`}>
                    <AppText variant="heading">{result.sentence}</AppText>
                    <AppText variant="caption" tone="muted">{`Based on ${result.compared} of ${result.count} deloads.`}</AppText>
                  </Card>
                  {result.comparisons.map((c) => {
                    const lifts = c.lifts.map((l) => liftText(l, kg(l, l.before), kg(l, l.after)));
                    const rhr = `Resting heart rate: ${vitalText(c.rhr, 'bpm')}`;
                    const hrv = `HRV: ${vitalText(c.hrv, 'ms')}`;
                    const title = `${kindText(c.deload)}, ${weekText(c.deload)}`;
                    return (
                      <Card key={c.deload.start} accessible accessibilityLabel={`${title}. ${c.complete ? [...lifts, rhr, hrv].join('. ') : `The ${WINDOW} days after are not over yet.`}`}>
                        <AppText variant="heading">{kindText(c.deload)}</AppText>
                        <AppText variant="caption" tone="muted">{weekText(c.deload)}</AppText>
                        {!c.complete ? (
                          <AppText tone="muted">{`The ${WINDOW} days after are not over yet.`}</AppText>
                        ) : (
                          <Stack gap="xs">
                            {lifts.length === 0 ? (
                              <AppText tone="muted">{`No main lift was logged in both the ${WINDOW} days before and after.`}</AppText>
                            ) : (
                              lifts.map((line) => <AppText key={line}>{line}</AppText>)
                            )}
                            <AppText tone="muted">{rhr}</AppText>
                            <AppText tone="muted">{hrv}</AppText>
                          </Stack>
                        )}
                      </Card>
                    );
                  })}
                  <AppText variant="caption" tone="muted">
                    {`A deload week is one the plan set as a deload or one you started early. Each comparison is the best estimated one-rep max in the ${WINDOW} days before it and the ${WINDOW} days after, from sessions that were not deloads; a lift counts as higher when its after figure is above its before figure. Comparisons only, with no advice. Nothing in the app reads it. ${E1RM_GLOSS} ${HRV_GLOSS}`}
                  </AppText>
                </>
              )}
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
