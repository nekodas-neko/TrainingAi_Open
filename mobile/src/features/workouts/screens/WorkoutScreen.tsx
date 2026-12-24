import { useState, memo } from 'react';
import { View } from 'react-native';
import {
  Carousel,
  HubCard,
  IconButton,
  Notice,
  PageLayout,
  Stack,
  StateCard,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../WorkoutProvider';
import { useWorkoutJournal } from '../logging/WorkoutJournalProvider';
import { SessionSelectionCard } from '../components/SessionSelectionCard';
import { TrainingSyncNotice } from '../components/TrainingSyncNotice';
import { useTrainingSync } from '../data/WorkoutDataProvider';
import { SignInCard } from '../../account/components/SignIn';

function WorkoutScreenImpl({
  openAccount,
  openWorkout,
  openSession,
  openPrograms,
  openLibrary,
  openCardio,
}: {
  openAccount: () => void;
  openWorkout: (id: string) => void;
  openSession: (id: string) => void;
  openPrograms: () => void;
  openLibrary: () => void;
  openCardio: () => void;
}) {
  const workout = useWorkoutContext();
  const journal = useWorkoutJournal();
  const sync = useTrainingSync();
  const { theme } = useTheme();
  const { catalog, refresh, refreshingManually, notice, timezone } = workout;
  const sessions = catalog?.program?.sessions ?? [];
  const [selectedId, setSelectedId] = useState('');
  const active = journal.data.workouts.find((workout) => workout.status === 'active');
  const visibleSessionId =
    sessions.find((session) => session.id === selectedId)?.id ??
    sessions.find((session) => session.id === active?.sessionId)?.id ??
    sessions.find((session) => session.id === catalog?.recommendation.sessionId)?.id ??
    sessions[0]?.id ??
    '';
  const inset = { marginHorizontal: theme.spacing.lg };
  return (
    <PageLayout
      landing
      title="Workout"
      subtitle="Choose a session to start"
      actions={
        <Stack direction="row" gap="xs">
          <IconButton icon="search" label="Exercise library" onPress={openLibrary} />
          <IconButton icon="program" label="Program" onPress={openPrograms} />
        </Stack>
      }
    >
      {catalog && sessions.length > 0 ? (
        <Carousel
          items={sessions}
          lazy
          selectedId={visibleSessionId}
          onSelect={setSelectedId}
          label={(session) => `Session ${session.position + 1}: ${session.name}`}
          renderItem={(session) => (
            <SessionSelectionCard
              session={session}
              active={session.id === visibleSessionId}
              catalog={catalog}
              timezone={timezone}
              openWorkout={openWorkout}
              openSession={openSession}
            />
          )}
        />
      ) : (
        <View style={[{ flex: 1, justifyContent: 'center' }, inset]}>
          {!workout.signedIn ? (
            <SignInCard
              otherwise={
                <StateCard
                  title={workout.accountLoading ? 'Checking your account' : 'Connect your account'}
                  message={
                    workout.accountLoading
                      ? 'Loading your saved sign-in…'
                      : 'Sign in to load your program and sessions.'
                  }
                  loading={workout.accountLoading}
                  action={workout.accountLoading ? undefined : 'Sign in'}
                  onAction={openAccount}
                />
              }
            />
          ) : !catalog ? (
            <StateCard
              title={
                workout.status === 'loading'
                  ? 'Loading your program'
                  : workout.status === 'unauthorized'
                    ? 'Check your account'
                    : 'Program unavailable'
              }
              message={notice ?? 'Fetching your program and sessions…'}
              loading={workout.status === 'loading' || refreshingManually}
              action={
                workout.status === 'loading'
                  ? undefined
                  : workout.status === 'unauthorized'
                    ? 'Sign in'
                    : 'Retry'
              }
              onAction={workout.status === 'unauthorized' ? openAccount : refresh}
            />
          ) : (
            <StateCard
              title="No program yet"
              message={
                !catalog.program && catalog.emptyWorkouts
                  ? 'Build a program, or just log what you do today.'
                  : 'Create one to get a session to start.'
              }
              action="Create a program"
              onAction={openPrograms}
              // #5102: only with no program, on a server that keeps such a workout apart.
              secondaryAction={!catalog.program && catalog.emptyWorkouts ? 'Start an empty workout' : undefined}
              onSecondaryAction={() => {
                void journal.controller?.startEmpty().then((id) => {
                  if (id) openWorkout(id);
                });
              }}
              loading={refreshingManually}
            />
          )}
          {journal.message && !catalog?.program && <Notice title="Workout" message={journal.message} />}
        </View>
      )}
      {(sync.operations.some((operation) => operation.kind.startsWith('program_')) ||
        (!sync.ready && !!sync.error)) && (
        <View style={inset}>
          <TrainingSyncNotice programsOnly />
        </View>
      )}
      {catalog && notice && (
        <View style={inset}>
          <Notice title="Using saved data" message={notice} />
        </View>
      )}
      <View style={[inset, { paddingBottom: theme.sizes.workoutLift + theme.spacing.sm }]}>
        <HubCard
          title="Cardio hub"
          subtitle="Run · Walk · Log anything"
          icon="cardio"
          tone="recovery"
          onPress={openCardio}
        />
      </View>
    </PageLayout>
  );
}
/** The shell hands it identical props on most renders, so it skips them (#4708). */
export const WorkoutScreen = memo(WorkoutScreenImpl);
