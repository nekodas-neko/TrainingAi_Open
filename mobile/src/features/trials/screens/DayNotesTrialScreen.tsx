import { useState } from 'react';
import { SaveFailedNote } from '../components/SaveFailedNote';
import { StoredFailedCard } from '../components/StoredFailedCard';
import { formatDateDisplay, todayInTz } from '@trainingai/shared/date-utils';
import {
  AppButton,
  AppText,
  Card,
  ConfirmationCard,
  DateField,
  PageLayout,
  SegmentedControl,
  Skeleton,
  Stack,
  StatusIndicator,
  SwitchRow,
  TabPanel,
  TextField,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { sleepSpec } from '../../health/data/models';
import { useJournalSelector } from '../../workouts/logging/WorkoutJournalProvider';
import { selectWorkouts } from '../../workouts/logging/journal-selectors';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { TrialOff } from '../components/TrialOff';
import { GroupCard } from '../components/GroupCard';
import {
  DELETE_NOTES_CONFIRM,
  NOTES_COMPARE_NOTE,
  NOTES_KEY,
  NOTES_LOCAL_NOTE,
  NOTE_MAX_CHARS,
  TAGS_MAX,
  TAG_MAX_CHARS,
  addTag,
  daysTagged,
  emptyNotes,
  readNotes,
  removeTag,
  saveNotes,
  entryLimitError,
  notesCountLine,
  setDayEntry,
  setSessionEntry,
  tagComparisons,
  tagLines,
  type Entry,
  type NotesState,
} from '../data/day-notes';
import { liftingReadSpec } from '../data/shared-reads';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { useTrialStored } from '../data/useTrialStored';
import { WEEK_NIGHTS_QUERY } from '../data/weekday-weekend';
import { ReadFailedCard } from '../components/ReadFailedCard';

type Target = { kind: 'day'; date: string } | { kind: 'session'; id: string; date: string };

/** The note and tags of one day or session, as a draft the person saves. */
function Editor({ heading, tags, initial, onSave, onClear }: { heading: string; tags: readonly string[]; initial: Entry | null; onSave: (note: string, tags: string[]) => void; onClear: () => void }) {
  const [note, setNote] = useState(initial?.note ?? '');
  const [picked, setPicked] = useState<string[]>(initial?.tags ?? []);
  return (
    <Card>
      <AppText variant="heading">{heading}</AppText>
      <TextField
        label="Note"
        value={note}
        onChangeText={setNote}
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
          onValueChange={(on) => setPicked((now) => (on ? [...now, tag] : now.filter((t) => t !== tag)))}
        />
      ))}
      <AppButton title="Save note and tags" accessibilityLabel={`Save note and tags for ${heading}`} variant="surface" onPress={() => onSave(note, picked)} />
      {initial ? <AppButton title="Remove note and tags" accessibilityLabel={`Remove note and tags for ${heading}`} variant="surface" onPress={onClear} /> : null}
    </Card>
  );
}

/**
 * Trial: a note (up to 300 characters) and tags from a list the person edits, on a day or a lifting session; each
 * tag set beside the other days on next-night sleep, resting heart rate, HRV and strength. Everything is kept on this
 * phone under the account's key, survives switching the Trial off, and is removed only by "Delete my notes".
 */
export function DayNotesTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('day-notes', today);
  const lifts = useTrialResource(liftingReadSpec, gate);
  const sleep = useTrialResource({ ...sleepSpec(today), query: { to: today, ...WEEK_NIGHTS_QUERY } }, gate);
  const stored = useTrialStored<NotesState>(NOTES_KEY, readNotes, saveNotes, emptyNotes);
  const workouts = useJournalSelector(selectWorkouts);
  const [mode, setMode] = useState<'day' | 'session'>('day');
  const [date, setDate] = useState(today);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [newTag, setNewTag] = useState('');
  const [tagError, setTagError] = useState<string | null>(null);
  const [entryError, setEntryError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const notes = stored.value;
  const sessions = workouts
    .filter((w) => w.status === 'completed')
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
    .slice(0, 10);
  const picked = sessions.find((w) => w.id === sessionId) ?? null;
  const target: Target | null = mode === 'day' ? { kind: 'day', date } : picked ? { kind: 'session', id: picked.id, date: picked.date } : null;
  const initial = !target ? null : target.kind === 'day' ? (notes.days[target.date] ?? null) : (notes.sessions[target.id] ?? null);
  const shown = trialView({ gate, hasData: stored.loaded, loading: !stored.loaded, empty: false });
  const comparisons = lifts.data && sleep.data ? tagComparisons(notes, lifts.data.sessions, sleep.data, today, timezone) : null;
  const readsBusy = lifts.loading || sleep.loading;
  const refresh = () => {
    lifts.refresh();
    sleep.refresh();
  };
  const save = (note: string, tags: string[]) => {
    if (!target) return;
    const full = entryLimitError(notes, target);
    setEntryError(full);
    if (full) return;
    stored.change(target.kind === 'day' ? setDayEntry(notes, target.date, note, tags) : setSessionEntry(notes, target.id, target.date, note, tags));
  };
  const clear = () => save('', []);
  const entryCount = Object.keys(notes.days).length + Object.keys(notes.sessions).length;
  // The notes stay when the Trial is off, so "Delete my notes" is reachable there too.
  const deleteNotes = (
    <>
      {entryCount + notes.tags.length > 0 ? (
        confirming ? (
          <ConfirmationCard
            title={DELETE_NOTES_CONFIRM.title}
            message={`${DELETE_NOTES_CONFIRM.message} ${notesCountLine(notes)}`}
            confirmLabel={DELETE_NOTES_CONFIRM.confirm}
            cancelLabel={DELETE_NOTES_CONFIRM.cancel}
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
      ) : null}
    </>
  );
  return (
    <PageLayout
      title="Notes and tags on days"
      subtitle="Trial · kept on this phone"
      onBack={onBack}
      actions={gate === 'on' ? <StatusIndicator label="Notes and tags on days" busy={readsBusy} error={comparisons ? (lifts.error ?? sleep.error) : null} onRetry={refresh} /> : undefined}
    >
      <TabPanel refreshing={lifts.refreshing || sleep.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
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
          ) : (
            <>
              <Card>
                <SegmentedControl
                  label="Add to"
                  value={mode}
                  onChange={setMode}
                  options={[
                    { label: 'A day', value: 'day' },
                    { label: 'A lifting session', value: 'session' },
                  ]}
                />
                {mode === 'day' ? (
                  <DateField label="Day" value={date} onChange={setDate} timezone={timezone} max={today} />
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
                        onPress={() => setSessionId(w.id)}
                      />
                    ))}
                  </Stack>
                )}
              </Card>
              {target ? (
                <Editor
                  key={target.kind === 'day' ? `day:${target.date}` : `session:${target.id}`}
                  heading={target.kind === 'day' ? `Note for ${formatDateDisplay(target.date, 'short')}` : `Note for ${picked?.sessionName ?? 'session'}, ${formatDateDisplay(target.date, 'short')}`}
                  tags={notes.tags}
                  initial={initial}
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
                <TextField label="New tag" value={newTag} onChangeText={(t) => { setNewTag(t); setTagError(null); }} maxLength={TAG_MAX_CHARS} placeholder="new gym, travelling, sore knee" />
                {tagError ? <AppText tone="muted" accessibilityRole="alert">{tagError}</AppText> : null}
                <AppButton
                  title="Add tag"
                  variant="surface"
                  disabled={newTag.trim() === ''}
                  onPress={() => {
                    const result = addTag(notes, newTag);
                    setTagError(result.error);
                    if (!result.error) {
                      stored.change(result.state);
                      setNewTag('');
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
                ) : lifts.error || sleep.error ? (
                  <ReadFailedCard
                    title="Couldn’t load your sleep and lifts"
                    message="Check your connection and try again. Your notes are safe on this phone."
                    loading={lifts.refreshing || sleep.refreshing}
                    onRetry={refresh}
                  />
                ) : (
                  <Card>
                    <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
                  </Card>
                )
              ) : null}
              {stored.saveFailed ? <SaveFailedNote /> : null}
              <AppText variant="caption" tone="muted">{NOTES_COMPARE_NOTE}</AppText>
              <AppText variant="caption" tone="muted">{NOTES_LOCAL_NOTE}</AppText>
              {deleteNotes}
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
