import { AppButton, AppText, Card, DateField, Stack, TextField } from '../../../shared/ui';
import { NOTES_LOCAL_NOTE, NOTE_MAX_CHARS, reviewLine, type PersonNote } from '../data/trainer-notes';

/**
 * Your note on one person and the day to come back to it. It only draws: what is typed is held by the screen, so
 * closing this person and opening them again keeps it.
 */
export function PersonNoteCard({
  name,
  saved,
  draft,
  today,
  timezone,
  onDraft,
  onSave,
}: {
  name: string;
  saved: PersonNote | null;
  draft: PersonNote;
  today: string;
  timezone: string;
  onDraft: (draft: PersonNote) => void;
  onSave: (next: PersonNote) => void;
}) {
  const review = saved?.reviewOn ? reviewLine(saved.reviewOn, today) : null;
  const spoken = ['Your note', saved?.note.trim() ? saved.note.trim() : 'No note yet', review ?? 'No review day'].join('. ');
  const changed = draft.note !== (saved?.note ?? '') || (draft.reviewOn ?? '') !== (saved?.reviewOn ?? '');
  return (
    <Card>
      <Stack gap="sm">
        <Stack gap="xxs" accessible accessibilityLabel={spoken}>
          <AppText variant="label">Your note</AppText>
          {review ? (
            <AppText variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
              {review}
            </AppText>
          ) : null}
        </Stack>
        <TextField
          label={`Note on ${name}`}
          value={draft.note}
          onChangeText={(note) => onDraft({ ...draft, note })}
          multiline
          maxLength={NOTE_MAX_CHARS}
          placeholder="Where you left off"
          hint={`${draft.note.length} of ${NOTE_MAX_CHARS} characters`}
        />
        <DateField label={`Review ${name} on`} value={draft.reviewOn ?? ''} onChange={(reviewOn) => onDraft({ ...draft, reviewOn: reviewOn || null })} timezone={timezone} optional />
        <AppButton title="Save" accessibilityLabel={`Save note on ${name}`} variant="surface" disabled={!changed} onPress={() => onSave(draft)} />
        {saved ? <AppButton title="Clear" accessibilityLabel={`Clear note on ${name}`} variant="surface" onPress={() => onSave({ note: '', reviewOn: null })} /> : null}
        <AppText variant="caption" tone="muted">
          {NOTES_LOCAL_NOTE}
        </AppText>
      </Stack>
    </Card>
  );
}
