import { Share } from 'react-native';
import { AppButton, AppText, Card, Disclosure, IconButton, Stack } from '../../shared/ui';
import { useTheme } from '../../shared/theme/ThemeProvider';
import { programSheet } from '../trials/data/program-sheet';
import { DELETE_PROGRAM_TITLE, deleteProgramLabel } from './delete-copy';
import type { SavedProgram } from '../workouts/data/models';

export function ProgramCard({
  program,
  pending,
  busy,
  onEdit,
  onActivate,
  onDelete,
  onReview,
}: {
  program: SavedProgram;
  pending: boolean;
  busy: boolean;
  onEdit: () => void;
  onActivate: () => void;
  onDelete: () => void;
  onReview: (sessionId: string) => void;
}) {
  const { theme } = useTheme();
  const approach =
    program.phaseMode === 'ai_dynamic'
      ? 'AI training'
      : program.phaseMode === 'automatic'
        ? 'Phase based'
        : 'Linear';
  return (
    <Card tone={program.isActive ? 'brand' : 'neutral'} style={{ padding: theme.spacing.sm }}>
      <Disclosure
        compact
        title={program.name}
        subtitle={[
          program.isActive ? 'Active' : null,
          approach,
          `${program.sessions.length} ${program.sessions.length === 1 ? 'session' : 'sessions'}`,
          pending ? 'Upload pending' : null,
        ]
          .filter(Boolean)
          .join(' · ')}
        trailing={
          <Stack direction="row" gap="sm">
            {!program.isActive && (
              <IconButton
                icon="check"
                label={`Set ${program.name} as active`}
                disabled={busy}
                onPress={onActivate}
              />
            )}
            <IconButton
              icon="edit"
              label={`Edit ${program.name}`}
              disabled={busy}
              onPress={onEdit}
            />
          </Stack>
        }
      >
        <Stack style={{ padding: theme.spacing.sm }}>
          {program.sessions.map((session) => (
            <Stack key={session.id} gap="xs" style={{ paddingVertical: theme.spacing.sm }}>
              <Stack direction="row" align="center">
                <AppText variant="label" style={{ flex: 1 }}>
                  {session.name}
                </AppText>
                {program.isActive && program.phaseMode === 'ai_dynamic' && (
                  <IconButton
                    icon="forward"
                    label={`Review ${session.name}`}
                    onPress={() => onReview(session.id!)}
                  />
                )}
              </Stack>
              <AppText variant="caption" tone="muted" numberOfLines={2}>
                {session.exercises?.map((exercise) => exercise.exerciseName).join(', ') ||
                  'No exercises'}
              </AppText>
            </Stack>
          ))}
          <AppButton
            title="Share program sheet"
            variant="surface"
            accessibilityLabel={`Share program sheet for ${program.name}`}
            onPress={() => void Share.share({ message: programSheet(program).text }).catch(() => undefined)}
          />
          {/* Inside the opened row, away from Edit. The confirmation is in ProgramsScreen. */}
          <AppButton
            title={DELETE_PROGRAM_TITLE}
            variant="danger"
            disabled={busy}
            accessibilityLabel={deleteProgramLabel(program.name)}
            onPress={onDelete}
          />
        </Stack>
      </Disclosure>
    </Card>
  );
}
