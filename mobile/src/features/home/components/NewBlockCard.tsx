import { useState, memo } from 'react';
import { AppButton, AppText, Card, StatusIndicator, Stack } from '../../../shared/ui';
import { useWorkoutResource, useWorkoutResources } from '../../workouts/data/WorkoutDataProvider';
import { programWeekSpec } from '../../workouts/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { useJournalSelector } from '../../workouts/logging/WorkoutJournalProvider';
import { selectActiveWorkout } from '../../workouts/logging/journal-selectors';
import { failureNotice } from '../../../core/reporting/index.ts';
import { newBlockCard, startNewBlock } from '../data/new-block';

function NewBlockCardImpl({ openPrograms }: { openPrograms: () => void }) {
  const resources = useWorkoutResources();
  const week = useWorkoutResource(programWeekSpec);
  const { catalog, invalidate } = useWorkoutContext();
  const activeWorkout = useJournalSelector(selectActiveWorkout);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const card = newBlockCard(week.data, catalog?.program?.id, !!activeWorkout);
  if (!card) return null;
  async function start() {
    if (!resources || !card || busy) return;
    setBusy(true);
    setError(null);
    try {
      await startNewBlock(resources, card.offer, invalidate);
    } catch (failure) {
      setError(
        failureNotice('Could not start the new block. Check your connection and try again.', failure),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <Stack direction="row" align="center" justify="space-between">
        <AppText variant="heading" style={{ flex: 1 }}>
          {card.title}
        </AppText>
        <StatusIndicator label="New block" error={error} />
      </Stack>
      <AppText variant="caption" tone="muted">
        {card.line}
      </AppText>
      <AppButton title="Start a new block" busy={busy} onPress={() => void start()} />
      <AppButton title="Choose another program" variant="secondary" onPress={openPrograms} />
    </Card>
  );
}
export const NewBlockCard = memo(NewBlockCardImpl);
