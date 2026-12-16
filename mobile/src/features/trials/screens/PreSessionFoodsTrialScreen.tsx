import { todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { GroupCard } from '../components/GroupCard';
import { TrialOff } from '../components/TrialOff';
import { PRE_SESSION_EMPTY, PRE_SESSION_NOTE, foodLine, preSessionFoodsSpec, preSessionNotes, preSessionTitle } from '../data/pre-session-foods';
import { trialView, type TrialGate } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';

/**
 * Trial: for the next planned program session, the foods logged 1 to 4 hours before the start of its last 5
 * finished workouts, most often first, each with the minutes before and the protein and carbohydrate eaten. It
 * gives no target and no advice. One read-only route rolls the foods up; nothing is saved on the phone.
 */
export function PreSessionFoodsTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone, catalog } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('pre-session-foods', today);
  const next = catalog && !catalog.recommendation.isRestDay ? catalog.program?.sessions.find((s) => s.id === catalog.recommendation.sessionId) : undefined;
  if (!next) {
    const shown = trialView({ gate, hasData: !!catalog, loading: !catalog, empty: !!catalog });
    return (
      <PageLayout title="What I ate before my sessions" subtitle="Trial · next planned session" onBack={onBack}>
        <TabPanel>
          <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
            {shown === 'off' ? (
              <TrialOff />
            ) : shown === 'loading' ? (
              <Card>
                <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
              </Card>
            ) : (
              <StateCard title="No session planned" message="When a program session is next, the foods you ate before its last workouts show here." />
            )}
          </Stack>
        </TabPanel>
      </PageLayout>
    );
  }
  return <PreSessionBody onBack={onBack} gate={gate} sessionId={next.id} sessionName={next.name} />;
}

function PreSessionBody({ onBack, gate, sessionId, sessionName }: { onBack: () => void; gate: TrialGate; sessionId: string; sessionName: string }) {
  const { theme } = useTheme();
  const read = useTrialResource(preSessionFoodsSpec(sessionId), gate);
  const answer = read.data;
  const shown = trialView({ gate, hasData: !!answer, loading: read.loading, empty: !!answer && answer.workouts === 0 });
  const notes = answer ? preSessionNotes(answer) : [];
  return (
    <PageLayout
      title="What I ate before my sessions"
      subtitle="Trial · next planned session"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="What I ate before my sessions" busy={read.loading} error={answer ? read.error : null} onRetry={read.refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={read.refreshing} onRefresh={gate === 'on' ? read.refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' || !answer ? (
            <StateCard
              error
              title="Couldn’t load your foods"
              message="Check your connection and try again."
              action="Retry"
              loading={read.refreshing}
              onAction={read.refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard title="No finished workout yet" message={PRE_SESSION_EMPTY(sessionName)} />
          ) : (
            <>
              <AppText variant="heading" accessibilityRole="header">
                {preSessionTitle(sessionName, answer.workouts)}
              </AppText>
              {answer.foods.map((food, index) => {
                const line = foodLine(food, answer.workouts, index);
                return <GroupCard key={line.key} title={line.name} count={`Food ${index + 1} of ${answer.foods.length}`} lines={line.lines} label={`Food ${index + 1} of ${answer.foods.length}. ${line.label}`} />;
              })}
              {notes.map((line) => (
                <AppText key={line} tone="muted">{line}</AppText>
              ))}
              <AppText variant="caption" tone="muted">{PRE_SESSION_NOTE}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
