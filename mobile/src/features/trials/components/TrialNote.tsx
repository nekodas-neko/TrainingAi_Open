import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { AppState } from 'react-native';
import { TextField } from '../../../shared/ui';
import { NOTE_MAX, adoptSavedNote } from '../data/trial-state';
import { createNoteSaver } from '../data/note-saver';

/**
 * A short note on one trial. The text shows at once and is written to this phone when typing
 * pauses, and straight away on blur, on leaving the screen and when the app goes to the background
 * (#4952), so no character is lost. `flushRef` lets the card write it before its switch or verdict
 * changes the Trial.
 */
export function TrialNote({
  name,
  saved,
  onSave,
  flushRef,
}: {
  name: string;
  saved: string;
  onSave: (note: string) => void;
  flushRef?: MutableRefObject<(() => void) | null>;
}) {
  const [draft, setDraft] = useState(saved);
  const touched = useRef(false);
  // The newest save handler: the saver outlives a render, and it must write through the current one.
  const save = useRef(onSave);
  save.current = onSave;
  const saver = useMemo(() => createNoteSaver((text) => save.current(text)), []);
  useEffect(() => {
    if (flushRef) flushRef.current = saver.flush;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') saver.flush();
    });
    return () => {
      subscription.remove();
      saver.flush();
      if (flushRef) flushRef.current = null;
    };
  }, [saver, flushRef]);
  // A note read back after the first paint replaces an untouched draft.
  useEffect(() => {
    setDraft((value) => (adoptSavedNote(touched.current, value, saved) ? saved : value));
  }, [saved]);
  return (
    <TextField
      label={`Note on ${name}`}
      placeholder="What did you think of it?"
      value={draft}
      multiline
      maxLength={NOTE_MAX}
      onChangeText={(text) => {
        touched.current = true;
        setDraft(text);
        saver.type(text);
      }}
      onBlur={saver.flush}
    />
  );
}
