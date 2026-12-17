import { useEffect, useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { AppButton, AppText, Avatar, Card, ConfirmationCard, DateField, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel, TextField } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { SaveFailedNote } from '../components/SaveFailedNote';
import { StoredFailedCard } from '../components/StoredFailedCard';
import { TrialOff } from '../components/TrialOff';
import {
  DELETE_NOTES_CONFIRM,
  NOTES_LOCAL_NOTE,
  NOTES_PAGE_NOTE,
  NOTE_MAX_CHARS,
  NO_TRAINEES_NOTE,
  TRAINER_NOTES_KEY,
  acceptedTraineeIds,
  emptyNotes,
  pruneNotes,
  readNotes,
  reviewLine,
  saveNotes,
  withPersonNote,
  type PersonNote,
} from '../data/trainer-notes';
import { relationshipsSpec, type TrainerRelationshipRow } from '../data/trainer-models';
import { peopleGroups, personName } from '../data/trainer-view';
import { NOT_READ_NOTE } from '../data/stored-read';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { useTrialStored } from '../data/useTrialStored';

/** One person you train: your note and review day as a draft you save. One TalkBack stop reads what is kept. */
function PersonCard({
  row,
  saved,
  today,
  timezone,
  onSave,
}: {
  row: TrainerRelationshipRow;
  saved: PersonNote | null;
  today: string;
  timezone: string;
  onSave: (patch: PersonNote) => void;
}) {
  const { theme } = useTheme();
  const name = personName(row.otherUser);
  const [note, setNote] = useState(saved?.note ?? '');
  const [reviewOn, setReviewOn] = useState(saved?.reviewOn ?? '');
  const review = saved?.reviewOn ? reviewLine(saved.reviewOn, today) : null;
  const spoken = [name, saved?.note.trim() ? `Note: ${saved.note.trim()}` : 'No note yet', review ?? 'No review day'].join('. ');
  const changed = note !== (saved?.note ?? '') || reviewOn !== (saved?.reviewOn ?? '');
  return (
    <Card>
      <Stack direction="row" align="center">
        <Avatar name={name} uri={row.otherUser.avatar} size={theme.sizes.touchTarget} />
        <Stack style={{ flex: 1 }} gap="xxs" accessible accessibilityLabel={spoken}>
          <AppText variant="heading">{name}</AppText>
          {review ? (
            <AppText variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
              {review}
            </AppText>
          ) : null}
        </Stack>
      </Stack>
      <TextField
        label={`Note on ${name}`}
        value={note}
        onChangeText={setNote}
        multiline
        maxLength={NOTE_MAX_CHARS}
        placeholder="Where you left off"
        hint={`${note.length} of ${NOTE_MAX_CHARS} characters`}
      />
      <DateField label={`Review ${name} on`} value={reviewOn} onChange={setReviewOn} timezone={timezone} optional />
      <AppButton
        title="Save"
        accessibilityLabel={`Save note on ${name}`}
        variant="surface"
        disabled={!changed}
        onPress={() => onSave({ note, reviewOn: reviewOn || null })}
      />
      {saved ? (
        <AppButton
          title="Clear"
          accessibilityLabel={`Clear note on ${name}`}
          variant="surface"
          onPress={() => {
            setNote('');
            setReviewOn('');
            onSave({ note: '', reviewOn: null });
          }}
        />
      ) : null}
    </Card>
  );
}

/**
 * Trial: your own note on each person you train, with an optional day to come back to it. Kept on this phone under
 * the account's key and never sent anywhere; a person who is no longer accepted loses their note. Reads only the
 * list of people you train; nothing about how they train.
 */
export function TraineeNotesTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('trainee-notes', today);
  const relationships = useTrialResource(relationshipsSpec, gate);
  const stored = useTrialStored(TRAINER_NOTES_KEY, readNotes, saveNotes, emptyNotes);
  const [confirming, setConfirming] = useState(false);
  const userId = relationships.resources?.connection.userId ?? null;
  const trainees = peopleGroups(relationships.data, userId).trainees.filter((row) => !!row.traineeId);
  const listed = !!relationships.data && !!userId;
  const notes = stored.value;
  // A person who is no longer accepted loses their note; only once the list has actually been read.
  useEffect(() => {
    if (!listed || !stored.loaded || gate !== 'on') return;
    const kept = pruneNotes(notes, acceptedTraineeIds(trainees));
    if (kept !== notes) stored.change(kept);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listed, stored.loaded, gate, relationships.data, notes]);
  const shown = trialView({
    gate,
    hasData: listed && stored.loaded,
    loading: relationships.loading || !stored.loaded || (!userId && !relationships.error),
    empty: trainees.length === 0,
  });
  const anyNotes = Object.keys(notes).length > 0;
  // The notes stay when the Trial is off, so "Delete my notes" is reachable there too.
  const deleteNotes = anyNotes ? (
    confirming ? (
      <ConfirmationCard
        message={DELETE_NOTES_CONFIRM}
        confirmLabel="Delete my notes"
        cancelLabel="Keep them"
        danger
        onConfirm={() => {
          stored.change(emptyNotes());
          setConfirming(false);
        }}
        onCancel={() => setConfirming(false)}
      />
    ) : (
      <AppButton title="Delete my notes" variant="danger" onPress={() => setConfirming(true)} />
    )
  ) : null;
  return (
    <PageLayout
      title="Notes on my trainees"
      subtitle="Trial · trainer · kept on this phone"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Notes on my trainees" busy={relationships.loading} error={relationships.data ? relationships.error : null} onRetry={relationships.refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={relationships.refreshing} onRefresh={gate === 'on' ? relationships.refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <>
              <TrialOff />
              {stored.loaded ? deleteNotes : null}
            </>
          ) : stored.failed ? (
            <StoredFailedCard onRetry={stored.retry} onStartAgain={stored.startAgain} />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' ? (
            <StateCard
              error
              title="Couldn’t load your trainees"
              message="Check your connection and try again."
              action="Retry"
              loading={relationships.refreshing}
              onAction={relationships.refresh}
            />
          ) : (
            <>
              {shown === 'empty' ? (
                <StateCard title="No trainees" message={NO_TRAINEES_NOTE} />
              ) : (
                trainees.map((row) => (
                  <PersonCard
                    key={row.id}
                    row={row}
                    saved={notes[row.traineeId!] ?? null}
                    today={today}
                    timezone={timezone ?? 'UTC'}
                    onSave={(patch) => stored.change(withPersonNote(notes, row.traineeId!, patch))}
                  />
                ))
              )}
              {stored.saveFailed ? <SaveFailedNote /> : null}
              {stored.refused ? <AppText tone="danger" variant="caption" accessibilityRole="alert">{NOT_READ_NOTE}</AppText> : null}
              {deleteNotes}
              <AppText variant="caption" tone="muted">{NOTES_PAGE_NOTE}</AppText>
              <AppText variant="caption" tone="muted">{NOTES_LOCAL_NOTE}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
