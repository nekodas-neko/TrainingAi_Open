import { useState, memo } from 'react';
import { AppButton, AppText, Card, StatusIndicator, Stack } from '../../../shared/ui';
import { useWorkoutResource, useWorkoutResources } from '../../workouts/data/WorkoutDataProvider';
import { programWeekSpec } from '../../workouts/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { useJournalSelector } from '../../workouts/logging/WorkoutJournalProvider';
import { selectActiveWorkout, selectJournalReady } from '../../workouts/logging/journal-selectors';
import { failureNotice } from '../../../core/reporting/index.ts';
import { newBlockCard, startNewBlock } from '../data/new-block';

function NewBlockCardImpl({ openPrograms }: { openPrograms: () => void }) {
  const week = useWorkoutResource(programWeekSpec);
  const { catalog } = useWorkoutContext();
  const journalRead = useJournalSelector(selectJournalReady);
  const activeWorkout = useJournalSelector(selectActiveWorkout);
  const card = newBlockCard(week.data, catalog?.program?.id, journalRead, !!activeWorkout);
  if (!card) return null;
  // Keyed, and gone while there is no offer: a later one starts without an earlier one's error mark.
  const key = `${card.offer.programId}:${card.offer.anchor}`;
  return <Offer key={key} card={card} openPrograms={openPrograms} />;
}

function Offer({
  card,
  openPrograms,
}: {
  card: NonNullable<ReturnType<typeof newBlockCard>>;
  openPrograms: () => void;
}) {
  const resources = useWorkoutResources();
  const { invalidate } = useWorkoutContext();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function start() {
    if (!resources || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (!(await startNewBlock(resources, card.offer, invalidate))) {
        setError('The new block wasn’t started. Try again.');
      }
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
