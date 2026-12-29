import { plural } from '@trainingai/shared/format/plural';
import { View } from 'react-native';
import {
  AppText,
  Card,
  CompletionStamp,
  MuscleMap,
  Stack,
  Badge,
  Icon,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useLocalOnlyWorkouts } from '../data/useWorkoutView';
import type { SessionPreview, WorkoutCatalog } from '../catalog';
import { sessionTrainingStatus } from '../catalog';
import { SessionGlyph } from './SessionGlyph';
import { RecoveryRow } from './RecoveryRow';
import { StartWorkoutCard } from './StartWorkoutCard';
import { formatSessionLength, spokenDurations } from '@trainingai/shared/format/units';
import { useStartedWith } from './useStartedWith';

export function SessionSelectionCard({
  session: served,
  catalog,
  timezone,
  openWorkout,
  openSession,
  active = true,
}: {
  session: SessionPreview;
  catalog: WorkoutCatalog;
  timezone: string;
  openWorkout: (id: string) => void;
  openSession: (id: string) => void;
  active?: boolean;
}) {
  const { theme } = useTheme();
  const session = useStartedWith(served, catalog.program?.phaseMode);
  const localOnly = useLocalOnlyWorkouts();
  const palette = theme.sessions[session.position % theme.sessions.length];
  // The server's done date, plus this phone's finished workouts it doesn't have yet (#3880).
  const completedDates = localOnly
    .filter((workout) => workout.sessionId === session.id)
    .map((workout) => workout.date);
  const { completed, lastTrained } = sessionTrainingStatus(session, completedDates, timezone);
  const assignments =
    session.muscleActivations ??
    [...new Set(session.exercises.flatMap((exercise) => exercise.muscles))].map((muscle) => ({
      muscle,
      role: 'main' as const,
    }));
  const mainMuscles = new Set(
    assignments
      .filter((assignment) => assignment.role === 'main')
      .map((assignment) => assignment.muscle),
  );
  const recovery = (catalog.recovery ?? []).filter((item) => mainMuscles.has(item.muscle));
  return (
    <Card
      style={{
        flex: 1,
        minHeight: 0,
        backgroundColor: palette.background,
        borderColor: completed ? theme.anatomy.main : palette.border,
      }}
    >
      <Stack direction="row" align="center" justify="space-between">
        <SessionGlyph icon={session.icon} position={session.position} />
        <Stack gap="xxs" style={{ flex: 1, minWidth: 0 }}>
          <AppText variant="title" numberOfLines={2} style={{ color: palette.foreground }}>
            {session.name}
          </AppText>
          {(session.phaseDetail ?? session.phase) && (
            <AppText variant="caption" tone="muted">
              {session.phaseDetail ?? session.phase}
            </AppText>
          )}
        </Stack>
        {session.id === catalog.recommendation.sessionId && (
          <Badge label="Today" tone="brand" />
        )}
      </Stack>
      <Stack direction="row" align="center" gap="sm" wrap>
        <Stack direction="row" align="center" gap="xs">
          <Icon name="workout" tone="muted" size={theme.sizes.iconSmall} />
          <AppText variant="caption" tone="muted">
            {plural(session.exercises.length, 'exercise', 'exercises')}
          </AppText>
        </Stack>
        {session.durationMinutes !== null && (
          <Stack direction="row" align="center" gap="xs">
            <Icon name="timer" tone="muted" size={theme.sizes.iconSmall} />
            <AppText
              variant="caption"
              tone="muted"
              accessibilityLabel={spokenDurations(`about ${formatSessionLength(session.durationMinutes)}`)}
            >
              ~{formatSessionLength(session.durationMinutes)}
            </AppText>
          </Stack>
        )}
        {!completed && (
          <AppText variant="caption" tone="muted" style={{ flexShrink: 1 }}>
            {lastTrained}
          </AppText>
        )}
      </Stack>
      <View style={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
        <MuscleMap assignments={assignments} fit="contain" />
        {completed && <CompletionStamp />}
      </View>
      <RecoveryRow muscles={recovery} active={active} />
      <StartWorkoutCard
        session={session}
        programId={catalog.program!.id}
        openWorkout={openWorkout}
        inline
        completed={completed}
        actionLabel="Open session"
        onPrepare={() => openSession(session.id)}
      />
    </Card>
  );
}
