import { useMemo, useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { programSpec } from '../../workouts/data/models';
import { relationshipsSpec, type TrainerRelationshipRow } from '../data/trainer-models';
import { TrainerActions } from '../data/trainer-actions';
import { peopleGroups } from '../data/trainer-view';
import { TrialOff } from '../components/TrialOff';
import { TrainerPeople } from '../components/TrainerPeople';
import { TrainerBuild } from '../components/TrainerBuild';

/**
 * Trial: training others (#2300). People you train and who train you, over the trainer routes. Every
 * request goes through the account's own connection and only while the trial is on.
 */
export function TrainingOthersTrialScreen({
  onBack,
  openPrograms: _openPrograms,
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
  const [building, setBuilding] = useState<TrainerRelationshipRow | null>(null);
  const resources = relationships.resources;
  const actions = useMemo(() => (resources ? new TrainerActions(resources) : null), [resources]);
  const userId = resources?.connection.userId ?? null;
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
            onRetry={relationships.refresh}
          />
        ) : undefined
      }
    >
      <TabPanel refreshing={relationships.refreshing} onRefresh={gate === 'on' ? relationships.refresh : undefined}>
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
              loading={programs.loading}
              userId={userId}
              actions={actions}
              onClose={() => setBuilding(null)}
            />
          ) : (
            <TrainerPeople groups={groups} userId={userId} actions={actions} onBuild={setBuilding} />
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
