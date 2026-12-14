import { useEffect, useRef, useState } from 'react';
import { TextField } from '../../../shared/ui';
import { NOTE_MAX, adoptSavedNote } from '../data/trial-state';

/** A short note on one trial. Written to this phone on every change, so nothing waits to be saved. */
export function TrialNote({
  name,
  saved,
  onSave,
}: {
  name: string;
  saved: string;
  onSave: (note: string) => void;
}) {
  const [draft, setDraft] = useState(saved);
  const touched = useRef(false);
  const latest = useRef({ draft, saved });
  latest.current = { draft, saved };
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
        onSave(text);
      }}
    />
  );
}
