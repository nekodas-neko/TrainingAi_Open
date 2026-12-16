import { useState } from 'react';
import { plural } from '@trainingai/shared/format/plural';
import { todayInTz } from '@trainingai/shared/date-utils';
import { AppButton, AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { programSpec } from '../../workouts/data/models';
import { CHECK_NOTE, NO_PROGRAMS_LINE, sendCheck } from '../data/before-you-send';
import { spokenCard } from '../data/spoken';
import { ownPrograms } from '../data/trainer-assign';
import { assignedToMeSpec } from '../data/trainer-models';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { TrialOff } from '../components/TrialOff';

/**
 * Trial: pick one of your own programs and see what the assign route will change or drop from it. It reads your own
 * programs on this phone and asks the route's own pieces what would be kept; it blocks nothing, advises nothing and sends
 * nothing. Trainer side only.
 */
export function BeforeYouSendTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const gate = useTrialGate('before-you-send', todayInTz(timezone));
  const programs = useTrialResource(programSpec, gate);
  const received = useTrialResource(assignedToMeSpec, gate);
  const userId = programs.resources?.connection.userId ?? null;
  const [chosenId, setChosenId] = useState<string | null>(null);
  // A program a trainer sent you is theirs to pass on, not yours: it needs the received list to be told apart.
  const mine = programs.data && received.data ? ownPrograms(programs.data.programs, userId, received.data.assignments.map((a) => a.programId)) : [];
  const chosen = mine.find((program) => program.id === chosenId) ?? null;
  const shown = trialView({
    gate,
    hasData: !!programs.data && !!received.data && !!userId,
    loading: programs.loading || received.loading || (!userId && !programs.error && !received.error),
    empty: mine.length === 0,
  });
  const refresh = () => {
    programs.refresh();
    received.refresh();
  };
  const check = chosen ? sendCheck(chosen) : null;
  return (
    <PageLayout
      title="Before you send"
      subtitle="Trial · trainer"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator
            label="Before you send"
            busy={programs.loading || received.loading}
            error={programs.data && received.data ? (programs.error ?? received.error) : null}
            onRetry={refresh}
          />
        ) : undefined
      }
    >
      <TabPanel refreshing={programs.refreshing || received.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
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
              title="Couldn’t load your programs"
              message="Check your connection and try again."
              action="Retry"
              loading={programs.refreshing || received.refreshing}
              onAction={refresh}
            />
          ) : shown === 'empty' ? (
            <StateCard title="No programs" message={NO_PROGRAMS_LINE} />
          ) : chosen && check ? (
            <>
              <Card>
                <Stack gap="xs" accessible accessibilityLabel={spokenCard(chosen.name, plural(check.sessions, 'session', 'sessions'), ...check.lines)}>
                  <AppText variant="heading">{chosen.name}</AppText>
                  <AppText variant="caption" tone="muted">
                    {plural(check.sessions, 'session', 'sessions')}
                  </AppText>
                  {check.lines.map((line) => (
                    <AppText key={line}>{line}</AppText>
                  ))}
                </Stack>
              </Card>
              <AppButton title="Choose another program" variant="surface" onPress={() => setChosenId(null)} />
              <AppText variant="caption" tone="muted">
                {CHECK_NOTE}
              </AppText>
            </>
          ) : (
            <>
              <Card padded={false}>
                {mine.map((program, index) => (
                  <Stack
                    key={program.id}
                    gap="xs"
                    style={{
                      padding: theme.spacing.md,
                      minHeight: theme.sizes.touchTarget,
                      borderBottomWidth: index === mine.length - 1 ? 0 : 1,
                      borderBottomColor: theme.colors.border,
                    }}
                  >
                    <AppText variant="label">{program.name}</AppText>
                    <AppText variant="caption" tone="muted">
                      {plural(program.sessions.length, 'session', 'sessions')}
                    </AppText>
                    <AppButton title="Check this program" accessibilityLabel={`Check ${program.name}`} variant="surface" onPress={() => setChosenId(program.id)} />
                  </Stack>
                ))}
              </Card>
              <AppText variant="caption" tone="muted">
                {CHECK_NOTE}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
