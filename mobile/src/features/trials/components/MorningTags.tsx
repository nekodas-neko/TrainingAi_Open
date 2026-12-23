import { useState } from 'react';
import { formatDateDisplay } from '@trainingai/shared/date-utils';
import { AppButton, AppText, Card, DateField, SegmentedControl, Stack, SwitchRow, TextField } from '../../../shared/ui';
import { liftingReadSpec } from '../data/shared-reads';
import { sleepSpec } from '../../health/data/models';
import { useJournalSelector } from '../../workouts/logging/WorkoutJournalProvider';
import { selectWorkouts } from '../../workouts/logging/journal-selectors';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import {
  NOTES_COMPARE_NOTE,
  NOTES_LOCAL_NOTE,
  NOTE_MAX_CHARS,
  TAGS_MAX,
  TAG_MAX_CHARS,
  addTag,
  daysTagged,
  removeTag,
  entryLimitError,
  setDayEntry,
  setSessionEntry,
  tagComparisons,
  tagLines,
  type Entry,
  type NotesState,
} from '../data/day-notes';
import { GroupCard } from './GroupCard';
import { Part, type PartRead } from './Part';
import { SaveFailedNote } from './SaveFailedNote';

type Target = { kind: 'day'; date: string } | { kind: 'session'; id: string; date: string };
type Draft = { note: string; picked: string[] };
/** What has been typed or picked and not yet saved. The screen holds it, so another tab does not drop it. */
export type NotesTyped = { mode: 'day' | 'session'; date: string; sessionId: string | null; newTag: string; drafts: Record<string, Draft> };
export const emptyTyped = (today: string): NotesTyped => ({ mode: 'day', date: today, sessionId: null, newTag: '', drafts: {} });

/** The note and tags of one day or session, as a draft the person saves. */
function Editor({ heading, tags, initial, draft, onDraft, onSave, onClear }: { heading: string; tags: readonly string[]; initial: Entry | null; draft: Draft | undefined; onDraft: (draft: Draft) => void; onSave: (note: string, tags: string[]) => void; onClear: () => void }) {
  const { note, picked } = draft ?? { note: initial?.note ?? '', picked: initial?.tags ?? [] };
  return (
    <Card>
      <AppText variant="heading">{heading}</AppText>
      <TextField
        label="Note"
        value={note}
        onChangeText={(text) => onDraft({ note: text, picked })}
        multiline
        maxLength={NOTE_MAX_CHARS}
        placeholder="A few words about this one"
        hint={`${note.length} of ${NOTE_MAX_CHARS} characters`}
      />
      {tags.length === 0 ? <AppText tone="muted">Add a tag below to tag this one.</AppText> : null}
      {tags.map((tag) => (
        <SwitchRow
          key={tag}
          label={tag}
          value={picked.includes(tag)}
          onValueChange={(on) => onDraft({ note, picked: on ? [...picked, tag] : picked.filter((t) => t !== tag) })}
        />
      ))}
      <AppButton title="Save note and tags" accessibilityLabel={`Save note and tags for ${heading}`} variant="surface" onPress={() => onSave(note, picked)} />
      {initial ? <AppButton title="Remove note and tags" accessibilityLabel={`Remove note and tags for ${heading}`} variant="surface" onPress={onClear} /> : null}
    </Card>
  );
}

/**
 * A note (up to 300 characters) and tags from a list the person edits, on a day or a lifting session; each tag set
 * beside the other days on next-night sleep, resting heart rate, HRV and strength.
 */
export function MorningTags({
  today,
  stored,
  lifts,
  sleep,
  typed,
  onTyped,
}: {
  today: string;
  stored: { value: NotesState; saveFailed: boolean; change: (next: NotesState) => void };
  lifts: PartRead & { data?: (typeof liftingReadSpec)['schema']['_output'] | null };
  sleep: PartRead & { data?: ReturnType<typeof sleepSpec>['schema']['_output'] | null };
  typed: NotesTyped;
  onTyped: (typed: NotesTyped) => void;
}) {
  const { timezone } = useWorkoutContext();
  const workouts = useJournalSelector(selectWorkouts);
  const [tagError, setTagError] = useState<string | null>(null);
  const [entryError, setEntryError] = useState<string | null>(null);
  const { mode, date, sessionId } = typed;
  const notes = stored.value;
  const sessions = workouts
    .filter((w) => w.status === 'completed')
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
    .slice(0, 10);
  const picked = sessions.find((w) => w.id === sessionId) ?? null;
  const target: Target | null = mode === 'day' ? { kind: 'day', date } : picked ? { kind: 'session', id: picked.id, date: picked.date } : null;
  const targetKey = !target ? null : target.kind === 'day' ? `day:${target.date}` : `session:${target.id}`;
  const initial = !target ? null : target.kind === 'day' ? (notes.days[target.date] ?? null) : (notes.sessions[target.id] ?? null);
  const comparisons = lifts.data && sleep.data ? tagComparisons(notes, lifts.data.sessions, sleep.data, today, timezone) : null;
  const save = (note: string, tags: string[]) => {
    if (!target) return;
    const full = entryLimitError(notes, target);
    setEntryError(full);
    if (full) return;
    stored.change(target.kind === 'day' ? setDayEntry(notes, target.date, note, tags) : setSessionEntry(notes, target.id, target.date, note, tags));
    // The saved entry is the draft now; a removed one must not come back from what was typed.
    const { [targetKey!]: _, ...drafts } = typed.drafts;
    onTyped({ ...typed, drafts });
  };
  const clear = () => save('', []);
  return (
    <>
      <Card>
        <SegmentedControl
          label="Add to"
          value={mode}
          onChange={(value) => onTyped({ ...typed, mode: value })}
          options={[
            { label: 'A day', value: 'day' },
            { label: 'A lifting session', value: 'session' },
          ]}
        />
        {mode === 'day' ? (
          <DateField label="Day" value={date} onChange={(value) => onTyped({ ...typed, date: value })} timezone={timezone} max={today} />
        ) : sessions.length === 0 ? (
          <AppText tone="muted">No finished lifting sessions on this phone yet.</AppText>
        ) : (
          <Stack gap="sm">
            {sessions.map((w) => (
              <AppButton
                key={w.id}
                title={`${w.sessionName}, ${formatDateDisplay(w.date, 'short')}`}
                variant={w.id === sessionId ? 'primary' : 'surface'}
                accessibilityState={{ selected: w.id === sessionId }}
                onPress={() => onTyped({ ...typed, sessionId: w.id })}
              />
            ))}
          </Stack>
        )}
      </Card>
      {target ? (
        <Editor
          key={targetKey}
          heading={target.kind === 'day' ? `Note for ${formatDateDisplay(target.date, 'short')}` : `Note for ${picked?.sessionName ?? 'session'}, ${formatDateDisplay(target.date, 'short')}`}
          tags={notes.tags}
          initial={initial}
          draft={typed.drafts[targetKey!]}
          onDraft={(draft) => onTyped({ ...typed, drafts: { ...typed.drafts, [targetKey!]: draft } })}
          onSave={save}
          onClear={clear}
        />
      ) : null}
      {entryError ? <AppText tone="muted" accessibilityRole="alert">{entryError}</AppText> : null}
      <Card>
        <AppText variant="heading">Your tags</AppText>
        <AppText variant="caption" tone="muted">{`${notes.tags.length} of ${TAGS_MAX} tags, up to ${TAG_MAX_CHARS} characters each.`}</AppText>
        {notes.tags.map((tag) => (
          <AppButton
            key={tag}
            title={`Remove tag ${tag}`}
            variant="surface"
            accessibilityHint="Takes the tag off every day and session it was on"
            onPress={() => stored.change(removeTag(notes, tag))}
          />
        ))}
        <TextField label="New tag" value={typed.newTag} onChangeText={(t) => { onTyped({ ...typed, newTag: t }); setTagError(null); }} maxLength={TAG_MAX_CHARS} placeholder="new gym, travelling, sore knee" />
        {tagError ? <AppText tone="muted" accessibilityRole="alert">{tagError}</AppText> : null}
        <AppButton
          title="Add tag"
          variant="surface"
          disabled={typed.newTag.trim() === ''}
          onPress={() => {
            const result = addTag(notes, typed.newTag);
            setTagError(result.error);
            if (!result.error) {
              stored.change(result.state);
              onTyped({ ...typed, newTag: '' });
            }
          }}
        />
      </Card>
      {notes.tags.length > 0 ? (
        comparisons ? (
          comparisons.map((c) => {
            const b = tagLines(c);
            const days = daysTagged(notes, c.tag).slice(0, 8).map((d) => formatDateDisplay(d, 'short'));
            return <GroupCard key={c.tag} title={b.title} count={days.length ? `Latest: ${days.join(', ')}` : 'No days yet'} lines={b.lines} label={`${b.label}${days.length ? ` Latest days: ${days.join(', ')}.` : ''}`} />;
          })
        ) : (
          <Part reads={[lifts, sleep]} ready={false} title="Couldn’t load your sleep and lifts">
            {() => null}
          </Part>
        )
      ) : null}
      {stored.saveFailed ? <SaveFailedNote /> : null}
      <AppText variant="caption" tone="muted">{NOTES_COMPARE_NOTE}</AppText>
      <AppText variant="caption" tone="muted">{NOTES_LOCAL_NOTE}</AppText>
    </>
  );
}
