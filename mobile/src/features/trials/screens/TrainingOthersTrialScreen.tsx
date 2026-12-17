import { useEffect, useMemo, useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { trialView } from '../data/trial-state';
import { useSentRecorder } from '../data/useSentRecorder';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { programSpec } from '../../workouts/data/models';
import { assignedToMeSpec, relationshipsSpec, type TrainerRelationshipRow } from '../data/trainer-models';
import { TrainerActions, refreshProgramViews } from '../data/trainer-actions';
import { peopleGroups } from '../data/trainer-view';
import { TrialOff } from '../components/TrialOff';
import { TrainerPeople } from '../components/TrainerPeople';
import { TrainerBuild } from '../components/TrainerBuild';
import { TrainerReceived } from '../components/TrainerReceived';

/**
 * Trial: training others (#2300). People you train and who train you, over the trainer routes. Every
 * request goes through the account's own connection and only while the trial is on.
 */
export function TrainingOthersTrialScreen({
  onBack,
  openPrograms,
}: {
  onBack: () => void;
  /** Opens the app's own Programs screen. */
  openPrograms: () => void;
}) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const gate = useTrialGate('training-others', todayInTz(timezone));
  const relationships = useTrialResource(relationshipsSpec, gate);
  const programs = useTrialResource(programSpec, gate);
  const received = useTrialResource(assignedToMeSpec, gate);
  const recordSent = useSentRecorder();
  const [building, setBuilding] = useState<TrainerRelationshipRow | null>(null);
  const resources = relationships.resources;
  const actions = useMemo(() => (resources ? new TrainerActions(resources) : null), [resources]);
  const userId = resources?.connection.userId ?? null;
  const on = gate === 'on';
  // An assign arrives as a row in this account's own program list from another account, so the phone's
  // saved list is out of date by then: opening this screen reads the list again, and so does a pull.
  useEffect(() => {
    if (on && resources) void refreshProgramViews(resources);
  }, [on, resources]);
  const refreshAll = () => {
    relationships.refresh();
    if (resources) void refreshProgramViews(resources);
  };
  const groups = peopleGroups(relationships.data, userId);
  // A relationship ended since the build opened closes it: nothing is sent into one that is gone.
  const target = building && groups.trainees.find((row) => row.id === building.id) ? building : null;
  const shown = trialView({ gate, hasData: !!relationships.data, loading: relationships.loading, empty: false });
  return (
    <PageLayout
      title="Training others"
      subtitle="Trial · trainers and trainees"
      onBack={target ? () => setBuilding(null) : onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator
            label="Training others"
            busy={relationships.loading}
            error={relationships.data ? relationships.error : null}
            onRetry={refreshAll}
          />
        ) : undefined
      }
    >
      <TabPanel refreshing={relationships.refreshing} onRefresh={on ? refreshAll : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' || !userId ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' ? (
            <StateCard
              error
              title="Couldn’t load your trainers and trainees"
              message="Check your connection and try again."
              action="Retry"
              loading={relationships.refreshing}
              onAction={relationships.refresh}
            />
          ) : target ? (
            <TrainerBuild
              key={target.id}
              relationship={target}
              programs={programs.data?.programs}
              receivedProgramIds={received.data?.assignments.map((a) => a.programId) ?? []}
              loading={programs.loading}
              failed={!!programs.error && !programs.data}
              onRetry={programs.refresh}
              userId={userId}
              actions={actions}
              onSent={recordSent}
              onClose={() => setBuilding(null)}
            />
          ) : (
            <>
              <TrainerPeople groups={groups} userId={userId} actions={actions} onBuild={setBuilding} />
              {(groups.trainers.length > 0 || (received.data?.assignments.length ?? 0) > 0) && (
                <TrainerReceived
                  assignments={received.data?.assignments ?? []}
                  programs={programs.data?.programs}
                  resources={resources}
                  userId={userId}
                  timezone={timezone}
                  openPrograms={openPrograms}
                  onRetry={refreshAll}
                />
              )}
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
