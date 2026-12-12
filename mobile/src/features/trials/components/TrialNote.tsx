import { useEffect, useRef, useState } from 'react';
import { TextField } from '../../../shared/ui';
import { NOTE_MAX } from '../data/trial-state';

/** A short note on one trial. Saved a moment after typing stops, and when the field loses focus. */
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
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef({ draft, saved, onSave });
  latest.current = { draft, saved, onSave };
  // A note read back after the first paint replaces an untouched draft.
  useEffect(() => {
    setDraft((value) => (latest.current.saved !== value && !timer.current ? saved : value));
  }, [saved]);
  function flush() {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (latest.current.draft !== latest.current.saved) latest.current.onSave(latest.current.draft);
  }
  // Leaving the screen with a note half saved keeps it.
  useEffect(() => flush, []);
  return (
    <TextField
      label={`Note on ${name}`}
      placeholder="What did you think of it?"
      value={draft}
      multiline
      maxLength={NOTE_MAX}
      onChangeText={(text) => {
        setDraft(text);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => {
          timer.current = null;
          latest.current.onSave(latest.current.draft);
        }, 700);
      }}
      onBlur={flush}
    />
  );
}
