import { storedPhaseName } from '@trainingai/shared/ai-periodization/status-labels';
import { activateProgramAction } from './activation';
import {
  INJURIES_ROW_TITLE,
  deleteItemMessage,
  deleteProgramMessage,
  injuriesRowLabel,
  injuriesSubtitle,
} from './delete-copy';
import { plural } from '@trainingai/shared/format/plural';
import { useEffect, useState } from 'react';
import { useFriendProgramLines } from '../social/data/useFriendProgramLines';
import { useUndo } from '../../shared/ui/undo/UndoProvider';
import {
  AppButton,
  AppText,
  Card,
  ConfirmationCard,
  Disclosure,
  Icon,
  IconButton,
  ListRow,
  Notice,
  Sheet,
  Stack,
} from '../../shared/ui';
import { WorkoutLayout } from '../workouts/components/WorkoutLayout';
import { ResourceStatus } from '../workouts/components/ResourceStatus';
import { useWorkoutResource, useTrainingSync } from '../workouts/data/WorkoutDataProvider';
import { TrainingSyncNotice } from '../workouts/components/TrainingSyncNotice';
import {
  programSpec,
  stylesSpec,
  phaseSetsSpec,
  injurySpec,
} from '../workouts/data/models';
import { useWorkoutAction } from '../workouts/data/useWorkoutAction';
import { useWorkoutContext } from '../workouts/WorkoutProvider';
import { WorkoutReviewSheet } from './WorkoutReviewSheet';
import { ProgramEditor } from './ProgramEditor';
import { StyleEditor } from './StyleEditor';
import { PhaseEditor } from './PhaseEditor';
import { ProgramCard } from './ProgramCard';
import { resolveActiveProgram } from '@trainingai/shared/programs/active-program';

export function ProgramsScreen({
  onBack,
  openBuilder,
  openInjuries,
}: {
  onBack: () => void;
  openBuilder: () => void;
  /** Opens Health › Body, where injuries are added and resolved. */
  openInjuries: () => void;
}) {
  const injuries = useWorkoutResource(injurySpec);
  const programs = useWorkoutResource(programSpec);
  const activeInjuries = injuries.data?.filter((injury) => !injury.resolvedDate).length;
  const styles = useWorkoutResource(stylesSpec);
  const phases = useWorkoutResource(phaseSetsSpec);
  const action = useWorkoutAction();
  const workouts = useWorkoutContext();
  const sync = useTrainingSync();
  const undo = useUndo();
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [editor, setEditor] = useState<{
    kind: 'program' | 'style' | 'phase';
    id: string | null;
  } | null>(null);
  const [deleting, setDeleting] = useState<{
    kind: 'program' | 'style' | 'phase';
    id: string;
    name: string;
  } | null>(null);
  useEffect(() => {
    setEditor(null);
    setDeleting(null);
  }, [programs.resources]);
  const program = programs.data?.programs.find(
    (program) =>
      program.id === editor?.id ||
      (!!editor?.id && program.id === sync.store?.resolveProgramId(editor.id)),
  );
  const style = styles.data?.styles.find((style) => style.id === editor?.id);
  const phase = phases.data?.phaseSets.find((phase) => phase.id === editor?.id);
  async function remove() {
    if (!deleting) {
      return;
    }
    await action.run(async () => {
      const resources = programs.resources;
      if (!resources) {
        throw new Error('Sign in to delete this item.');
      }
      if (deleting.kind === 'program') {
        // #4145: the server keeps a deleted program, so the delete offers the app's usual Undo.
        const id = deleting.id;
        const snapshot = programs.data?.programs.find((program) => program.id === id);
        if (!snapshot) {
          await resources.changes.deleteProgram(id);
          setDeleting(null);
          return;
        }
        const done = await undo.perform({
          key: `program-delete:${id}`,
          label: `Deleted ${deleting.name}`,
          apply: () => resources.changes.deleteProgram(id),
          revert: () => resources.changes.restoreProgram(snapshot),
        });
        if (done) setDeleting(null);
        return;
      }
      const path =
        deleting.kind === 'style' ? '/api/progression-styles' : `/api/phase-sets/${deleting.id}`;
      await resources.write('DELETE', path, { id: deleting.id }, [
        '/api/workout-templates',
        '/api/progression-styles',
        '/api/phase-sets',
        '/api/workout-data',
      ]);
      workouts.invalidate();
      setDeleting(null);
      await Promise.all([
        resources.load(programSpec, true),
        resources.load(stylesSpec, true),
        resources.load(phaseSetsSpec, true),
      ]);
    });
  }
  const fromFriend = useFriendProgramLines(programs, sync.store?.resolveProgramId.bind(sync.store), workouts.timezone);
  const activeId = resolveActiveProgram(programs.data?.programs ?? [])?.id;
  if (
    editor?.kind === 'program' &&
    (!editor.id || program) &&
    (!program?.userId || program.userId === programs.resources?.connection.userId)
  ) {
    return (
      <ProgramEditor
        key={`${programs.resources?.connection.userId}:${editor.id}`}
        program={program}
        active={!!program && program.id === activeId}
        onClose={() => setEditor(null)}
      />
    );
  }
  if (editor?.kind === 'style' && (!editor.id || style)) {
    return (
      <StyleEditor
        key={`${programs.resources?.connection.userId}:${editor.id}`}
        style={style}
        onClose={() => setEditor(null)}
      />
    );
  }
  if (editor?.kind === 'phase' && (!editor.id || phase)) {
    return (
      <PhaseEditor
        key={`${programs.resources?.connection.userId}:${editor.id}`}
        phase={phase}
        onClose={() => setEditor(null)}
      />
    );
  }
  return (
    <WorkoutLayout
      title="Program"
      onBack={onBack}
      actions={
        <IconButton
          icon="refresh"
          label="Refresh programs"
          busy={programs.refreshing}
          onPress={() => {
            programs.refresh();
            styles.refresh();
            phases.refresh();
          }}
        />
      }
    >
      <ResourceStatus state={programs} refresh={programs.refresh} />
      <TrainingSyncNotice />
      {action.error && <Notice title="Program" message={action.error} />}
      <Disclosure compact title="Programs" defaultOpen>
        <Stack direction="row">
          <AppButton title="Create with AI" onPress={openBuilder} style={{ flex: 1 }} />
          <AppButton
            title="Create manually"
            variant="surface"
            onPress={() => setEditor({ kind: 'program', id: null })}
            style={{ flex: 1 }}
          />
        </Stack>
        {programs.data?.programs.length === 0 && (
          <AppText tone="muted">No programs yet. Create one to get started.</AppText>
        )}
        {programs.data?.programs
          .slice()
          .sort((a, b) => Number(b.id === activeId) - Number(a.id === activeId))
          .map((program) => (
            <ProgramCard
              key={program.id}
              program={program}
              received={fromFriend.get(program.id)}
              active={program.id === activeId}
              pending={!!sync.store?.pendingFor(programSpec.path, program.id).length}
              busy={action.busy}
              onEdit={() => setEditor({ kind: 'program', id: program.id })}
              onActivate={() => {
                const changes = programs.resources?.changes;
                if (!changes) return;
                void action.run(async () => {
                  await undo.perform(
                    activateProgramAction(programs.data?.programs ?? [], program, async (item) => {
                      await changes.saveProgram(item);
                    }),
                  );
                });
              }}
              onDelete={() => setDeleting({ kind: 'program', id: program.id, name: program.name })}
              onReview={setReviewId}
            />
          ))}
      </Disclosure>
      {/* The current app keeps both sets under one "Advanced settings" card (#2936). */}
      <Disclosure compact title="Advanced settings" subtitle="Progression styles, phase sets">
        <Disclosure compact title="Progression sets">
          <ResourceStatus state={styles} refresh={styles.refresh} />
          <AppButton
            title="New progression set"
            variant="secondary"
            onPress={() => setEditor({ kind: 'style', id: null })}
          />
          {styles.data?.styles.map((style) => (
            <Card key={style.id}>
              <AppText variant="heading">{style.name}</AppText>
              <AppText variant="caption" tone="muted">
                {style.sets
                  .map((set) => `${plural(set.reps, 'rep', 'reps')} @ ${set.pct}% · ${set.restSec}s`)
                  .join(' / ')}
              </AppText>
              <Stack direction="row">
                <AppButton
                  title="Edit"
                  variant="surface"
                  onPress={() => setEditor({ kind: 'style', id: style.id })}
                />
                <AppButton
                  title="Delete"
                  variant="danger"
                  onPress={() => setDeleting({ kind: 'style', id: style.id, name: style.name })}
                />
              </Stack>
            </Card>
          ))}
        </Disclosure>
        <Disclosure compact title="Phase sets">
          <ResourceStatus state={phases} refresh={phases.refresh} />
          <AppButton
            title="New phase set"
            variant="secondary"
            onPress={() => setEditor({ kind: 'phase', id: null })}
          />
          {phases.data?.phaseSets.map((phase) => (
            <Card key={phase.id}>
              <AppText variant="heading">{phase.name}</AppText>
              <AppText variant="caption" tone="muted">
                {phase.phases
                  .map((item) => `${storedPhaseName(item.name)} · ${item.durationCycles} cycles`)
                  .join(' → ')}
              </AppText>
              <Stack direction="row">
                <AppButton
                  title="Edit"
                  variant="surface"
                  onPress={() => setEditor({ kind: 'phase', id: phase.id })}
                />
                <AppButton
                  title="Clone"
                  variant="surface"
                  busy={action.busy}
                  onPress={() => {
                    void action.run(async () => {
                      await phases.resources?.write(
                        'POST',
                        '/api/phase-sets/clone',
                        {
                          phaseSetId: phase.id,
                          programName: `${phase.name} copy`,
                          includeBaseline: false,
                          overrides: {},
                        },
                        ['/api/phase-sets'],
                      );
                      await phases.resources?.load(phaseSetsSpec, true);
                    });
                  }}
                />
                <AppButton
                  title="Delete"
                  variant="danger"
                  disabled={phase.isDefault}
                  onPress={() => setDeleting({ kind: 'phase', id: phase.id, name: phase.name })}
                />
              </Stack>
            </Card>
          ))}
        </Disclosure>
      </Disclosure>
      {/* One place manages injuries: Health › Body (#4143). This row only points there. */}
      <Card padded={false}>
        <ListRow
          title={INJURIES_ROW_TITLE}
          subtitle={injuriesSubtitle(activeInjuries)}
          accessibilityLabel={injuriesRowLabel(activeInjuries)}
          trailing={<Icon name="forward" tone="muted" />}
          onPress={openInjuries}
          divider={false}
        />
      </Card>
      {reviewId && (
        <WorkoutReviewSheet
          key={`${programs.resources?.connection.userId}:${reviewId}`}
          sessionId={reviewId}
          onClose={() => setReviewId(null)}
        />
      )}
      <Sheet visible={deleting !== null} title="Delete" onClose={() => setDeleting(null)}>
        {action.error && <Notice title="Program change" message={action.error} />}
        {deleting && (
          <ConfirmationCard
            title={`Delete ${deleting.name}?`}
            message={
              deleting.kind === 'program'
                ? deleteProgramMessage(
                    programs.data?.programs.some((program) => program.id === deleting.id) ?? false,
                  )
                : deleteItemMessage()
            }
            confirmLabel="Delete"
            cancelLabel="Cancel"
            danger
            busy={action.busy}
            onConfirm={() => {
              void remove();
            }}
            onCancel={() => setDeleting(null)}
          />
        )}
      </Sheet>
    </WorkoutLayout>
  );
}
