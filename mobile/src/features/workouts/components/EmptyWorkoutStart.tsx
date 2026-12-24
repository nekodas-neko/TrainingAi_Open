import { useState } from 'react';
import { AppButton, ConfirmationCard, Sheet } from '../../../shared/ui';
import { CONFIRMATION_COPY } from '../logging/confirmation-copy';
import type { WorkoutRecord } from '../logging/workout';
import { useJournalSelector } from '../logging/WorkoutJournalProvider';
import { selectBusy, selectController } from '../logging/journal-selectors';
import { EmptyWorkoutHub } from './EmptyWorkoutHub';
import { WorkoutSaveNotice } from './WorkoutSaveNotice';

/**
 * #5102: an empty workout before its first lift. The guided logger is built around an exercise, so
 * until there is one this is the list and the way to discard the workout.
 */
export function EmptyWorkoutStart({
  workout,
  closeWorkout,
  minimizeWorkout,
}: {
  workout: WorkoutRecord;
  closeWorkout: () => void;
  minimizeWorkout: () => void;
}) {
  const controller = useJournalSelector(selectController)!;
  const busy = useJournalSelector(selectBusy);
  const [panel, setPanel] = useState<'options' | 'discard' | null>(null);
  return (
    <>
      <EmptyWorkoutHub
        workout={workout}
        onLeave={minimizeWorkout}
        onOptions={() => setPanel('options')}
        onMinimize={minimizeWorkout}
      />
      <Sheet
        visible={panel !== null}
        title={panel === 'discard' ? CONFIRMATION_COPY.discard.title : 'Workout options'}
        onClose={() => setPanel(null)}
      >
        {panel === 'discard' ? (
          <>
            <WorkoutSaveNotice />
            <ConfirmationCard
              message="This workout cannot be resumed once discarded, and it will not upload."
              confirmLabel={CONFIRMATION_COPY.discard.confirmLabel}
              danger
              busy={busy}
              onConfirm={() => {
                void controller.discard(workout.id).then((saved) => {
                  if (saved) closeWorkout();
                });
              }}
              onCancel={() => setPanel(null)}
            />
          </>
        ) : (
          <AppButton title="Discard workout" variant="danger" onPress={() => setPanel('discard')} />
        )}
      </Sheet>
    </>
  );
}
