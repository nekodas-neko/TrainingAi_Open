import { Share } from 'react-native';
import { AppButton, AppText, Card, Disclosure, IconButton, Stack } from '../../shared/ui';
import { useTheme } from '../../shared/theme/ThemeProvider';
import { programSheet } from '../trials/data/program-sheet';
import { DELETE_PROGRAM_TITLE, deleteProgramLabel } from './delete-copy';
import type { SavedProgram } from '../workouts/data/models';

export function ProgramCard({
  program,
  active,
  pending,
  busy,
  onEdit,
  onActivate,
  onDelete,
  onReview,
  received,
}: {
  program: SavedProgram;
  /** Whether this is the program in use (`resolveActiveProgram`), switched on or not (#5194). */
  active: boolean;
  pending: boolean;
  busy: boolean;
  onEdit: () => void;
  onActivate: () => void;
  onDelete: () => void;
  onReview: (sessionId: string) => void;
  /** For a program a friend sent: "From Alex, 24 Dec". */
  received?: string | undefined;
}) {
  const { theme } = useTheme();
  const approach =
    program.phaseMode === 'ai_dynamic'
      ? 'AI training'
      : program.phaseMode === 'automatic'
        ? 'Phase based'
        : 'Linear';
  return (
    <Card tone={active ? 'brand' : 'neutral'} style={{ padding: theme.spacing.sm }}>
      <Disclosure
        compact
        title={program.name}
        subtitle={(received
          ? [`${received} · ${active ? 'Active' : 'Off'}`, pending ? 'Upload pending' : null]
          : [
              active ? 'Active' : null,
              approach,
              `${program.sessions.length} ${program.sessions.length === 1 ? 'session' : 'sessions'}`,
              pending ? 'Upload pending' : null,
            ]
        )
          .filter(Boolean)
          .join(' · ')}
        trailing={
          <IconButton
            icon="edit"
            label={`Edit ${program.name}`}
            disabled={busy}
            onPress={onEdit}
          />
        }
      >
        <Stack style={{ padding: theme.spacing.sm }}>
          {program.sessions.map((session) => (
            <Stack key={session.id} gap="xs" style={{ paddingVertical: theme.spacing.sm }}>
              <Stack direction="row" align="center">
                <AppText variant="label" style={{ flex: 1 }}>
                  {session.name}
                </AppText>
                {active && program.phaseMode === 'ai_dynamic' && (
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
          {!program.isActive && !received && (
            <AppButton
              title="Make this my active program"
              variant="surface"
              disabled={busy}
              accessibilityLabel={`Make this my active program: ${program.name}`}
              onPress={onActivate}
            />
          )}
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
      {received && !program.isActive && (
        <AppButton
          title="Make active"
          accessibilityLabel={`Make ${program.name} active, ${received.charAt(0).toLowerCase()}${received.slice(1)}`}
          disabled={busy}
          onPress={onActivate}
        />
      )}
    </Card>
  );
}
