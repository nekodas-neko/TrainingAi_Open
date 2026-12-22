import { useState } from 'react';
import { plural } from '@trainingai/shared/format/plural';
import { AppButton, AppText, Card, Notice, Skeleton, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutAction } from '../../workouts/data/useWorkoutAction';
import type { AssignProgramBody } from '@trainingai/shared/validation/trainer';
import type { SavedProgram } from '../../workouts/data/models';
import { withRefusalText, type TrainerActions } from '../data/trainer-actions';
import { NOT_SENT, assignable, ownPrograms, reviewLines, sessionLines } from '../data/trainer-assign';
import type { TrainerRelationshipRow } from '../data/trainer-models';
import { personName } from '../data/trainer-view';
import { InlineRetry } from './InlineRetry';

/**
 * Build a program for someone you train, from one of your own. Pick it, read exactly what will be sent,
 * then Assign. No model is called, and nothing about the trainee is read.
 */
export function TrainerBuild({
  relationship,
  programs,
  receivedProgramIds,
  loading,
  failed,
  onRetry,
  userId,
  actions,
  onSent,
  openPrograms,
  onClose,
}: {
  relationship: TrainerRelationshipRow;
  programs: readonly SavedProgram[] | undefined;
  /** Programs a trainer sent to this account: never offered as the viewer's own to pass on. */
  receivedProgramIds: readonly string[];
  loading: boolean;
  /** The programs read failed with nothing to show: that is not "no programs" (#4824). */
  failed: boolean;
  onRetry: () => void;
  userId: string;
  actions: TrainerActions | null;
  /** Told after a send was answered with a success, and only then. */
  onSent?: (row: TrainerRelationshipRow, body: AssignProgramBody, programId: string) => void;
  /** Opens the app's own Programs screen. */
  openPrograms: () => void;
  onClose: () => void;
}) {
  const { theme } = useTheme();
  const action = useWorkoutAction();
  const [chosen, setChosen] = useState<SavedProgram | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const name = personName(relationship.otherUser);
  const mine = ownPrograms(programs, userId, receivedProgramIds);

  if (sent !== null) {
    return (
      <Card tone="brand">
        <AppText variant="heading">Sent to {name}</AppText>
        <AppText>
          {sent} is in {name}’s account now, switched off. Their current program keeps running until they choose to start it.
        </AppText>
        <AppButton title="Done" accessibilityLabel={`Done with the program sent to ${name}`} onPress={onClose} />
      </Card>
    );
  }

  if (chosen) {
    const ready = assignable(chosen);
    if (!ready.ok) {
      return (
        <Card>
          <AppText variant="heading">{chosen.name}</AppText>
          <AppText tone="muted">{ready.reason}</AppText>
          <AppButton title="Back" accessibilityLabel="Back to your programs" variant="surface" onPress={() => setChosen(null)} />
        </Card>
      );
    }
    const lines = reviewLines(ready.body, name);
    return (
      <>
        <Card>
          <AppText variant="eyebrow" tone="muted">
            Review
          </AppText>
          <AppText variant="heading">{ready.body.program.name}</AppText>
          <AppText tone="muted">Going to {name}</AppText>
          {lines.map((line) => (
            <AppText key={line}>{line}</AppText>
          ))}
        </Card>
        <Card>
          {sessionLines(ready.body).map((session, index) => (
            <Stack key={`${index}:${session.name}`} gap="xxs" style={{ paddingVertical: theme.spacing.xs }}>
              <AppText variant="label">{session.name}</AppText>
              <AppText variant="caption" tone="muted" numberOfLines={3}>
                {session.exercises}
              </AppText>
            </Stack>
          ))}
        </Card>
        <AppText variant="caption" tone="muted">
          {NOT_SENT}
        </AppText>
        {action.error && <Notice title="Not sent" message={action.error} />}
        <AppButton
          title={`Assign to ${name}`}
          busy={action.busy}
          disabled={!actions}
          onPress={() =>
            void action
              .run(async () => {
                await withRefusalText('assign', () => actions!.assign(relationship, ready.body));
                try {
                  onSent?.(relationship, ready.body, chosen.id);
                } catch {
                  // A record that could not be kept never turns a send that went through into a failure.
                }
                setSent(chosen.name);
              })
          }
        />
        <AppButton title="Back" accessibilityLabel="Back to your programs" variant="surface" disabled={action.busy} onPress={() => setChosen(null)} />
      </>
    );
  }

  return (
    <>
      <Card>
        <AppText variant="heading">Build a program for {name}</AppText>
        <AppText tone="muted">
          Pick one of your own programs. It is copied into {name}’s account, with your progression sets, and they can change it however they like.
        </AppText>
      </Card>
      {loading && mine.length === 0 && (
        <Card>
          <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
        </Card>
      )}
      {failed && mine.length === 0 && (
        <InlineRetry message="Your programs could not be loaded, so none can be picked yet." onRetry={onRetry} what="your programs" />
      )}
      {!loading && !failed && mine.length === 0 && (
        <>
          <AppText tone="muted">You have no programs yet. Create one in Programs, then come back.</AppText>
          <AppButton title="Open Programs" variant="surface" onPress={openPrograms} />
        </>
      )}
      {mine.map((program) => {
        const ready = assignable(program);
        return (
          <Card key={program.id}>
            <AppText variant="heading">{program.name}</AppText>
            <AppText variant="caption" tone="muted">
              {plural(program.sessions.length, 'session', 'sessions')}
              {ready.ok ? '' : ` · ${ready.reason}`}
            </AppText>
            <AppButton
              title={`Review ${program.name} for ${name}`}
              variant="surface"
              disabled={!ready.ok}
              onPress={() => setChosen(program)}
            />
          </Card>
        );
      })}
    </>
  );
}
