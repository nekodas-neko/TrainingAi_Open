import { formatDateDisplay } from '@trainingai/shared/date-utils';
import { resolveActiveProgram } from '@trainingai/shared/programs/active-program';
import { AppButton, AppText, Card, Notice, Stack } from '../../../shared/ui';
import { useUndo } from '../../../shared/ui/undo/UndoProvider';
import { activateProgramAction } from '../../programs/activation';
import type { useWorkoutAction } from '../../workouts/data/useWorkoutAction';
import { useTrainingSync } from '../../workouts/data/WorkoutDataProvider';
import type { SavedProgram } from '../../workouts/data/models';
import type { WorkoutResources } from '../../workouts/data/WorkoutResources';
import type { ReceivedAssignment } from '../data/trainer-models';
import { assignedDay, receivedFrom, receivedProgram } from '../data/trainer-view';
import { InlineRetry } from './InlineRetry';

/**
 * Programs from your trainer: what was sent to you, who sent it and when. A program a trainer sends is
 * your own program, switched off: it opens in the Programs screen, and is made active the same way any
 * program is (Undo included). Nothing is copied here; the list is the account's own.
 */
export function TrainerReceived({
  assignments,
  programs,
  resources,
  userId,
  timezone,
  openPrograms,
  onRetry,
  failure,
  action,
}: {
  assignments: readonly ReceivedAssignment[];
  programs: readonly SavedProgram[] | undefined;
  resources: WorkoutResources | null;
  userId: string;
  timezone: string | undefined;
  openPrograms: () => void;
  /** Reads the saved programs again. */
  onRetry: () => void;
  /** The errors of the reads behind `onRetry`. */
  failure: unknown;
  /** The screen's, so a switch-on in flight stays busy while another part of the screen is open. */
  action: ReturnType<typeof useWorkoutAction>;
}) {
  const undo = useUndo();
  const sync = useTrainingSync();
  // #5199: with your active program deleted, the oldest one left is in use, switched on or not.
  const inUse = resolveActiveProgram((programs ?? []).filter((program) => !program.userId || program.userId === userId));
  const activate = (program: SavedProgram) => {
    const changes = resources?.changes;
    if (!changes) return;
    void action.run(async () => {
      await undo.perform(
        activateProgramAction(programs ?? [], program, async (item) => {
          await changes.saveProgram(item);
        }),
      );
    });
  };
  return (
    <Card>
      <AppText variant="heading">Programs from your trainer</AppText>
      {assignments.length === 0 && (
        <AppText tone="muted">Nothing has been sent to you yet. When a trainer sends a program it shows here, switched off.</AppText>
      )}
      {action.error && <Notice title="Program" message={action.error} />}
      {assignments.map((assignment) => {
        const program = receivedProgram(programs, assignment, userId, sync.store?.resolveProgramId.bind(sync.store));
        return (
          <Stack key={assignment.assignmentId} gap="sm">
            <Stack gap="xxs">
              <AppText variant="label">{assignment.name}</AppText>
              <AppText variant="caption" tone="muted">
                From {receivedFrom(assignment)} · {formatDateDisplay(assignedDay(assignment.assignedAt, timezone), 'short')}
                {program?.isActive || assignment.isActive || (program && program.id === inUse?.id) ? ' · Active' : ' · Off'}
              </AppText>
            </Stack>
            {program ? (
              <Stack direction="row">
                <AppButton title="Open in Programs" variant="surface" onPress={openPrograms} style={{ flex: 1 }} />
                {!program.isActive && (
                  <AppButton
                    title="Make active"
                    accessibilityLabel={`Make ${assignment.name} active`}
                    busy={action.busy}
                    onPress={() => activate(program)}
                    style={{ flex: 1 }}
                  />
                )}
              </Stack>
            ) : (
              <InlineRetry failure={failure} message="Not on this phone yet. It may have been deleted." onRetry={onRetry} what="received programs" />
            )}
          </Stack>
        );
      })}
    </Card>
  );
}
