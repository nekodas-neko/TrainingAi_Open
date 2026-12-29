import { randomUUID } from 'expo-crypto';
import { useEffect, useMemo, useRef } from 'react';
import { SortableStack } from '../../shared/ui';
import { useUndo } from '../../shared/ui/undo/UndoProvider';
import type { LibraryExercise, SavedStyle } from '../workouts/data/models';
import type { PressedSave, ProgramDraft } from './editor-model';
import { identifyProgramDraft, reorderSessions, withoutSession, withSession } from './reorder-model';
import { SessionEditor } from './SessionEditor';

export function ProgramSessionList({
  draft,
  onChange,
  library,
  styles,
  removable = false,
  disabled = false,
  savedLifts,
  pressed,
}: {
  draft: ProgramDraft;
  onChange: (draft: ProgramDraft) => void;
  library: LibraryExercise[];
  styles: SavedStyle[];
  removable?: boolean;
  disabled?: boolean;
  savedLifts?: ReadonlyMap<string, string>;
  /** The last press of Save (#5324). */
  pressed?: PressedSave;
}) {
  const value = useMemo(() => identifyProgramDraft(draft, randomUUID), [draft]);
  const undo = useUndo();
  // An undo runs later, so it restores into the draft as it is then, not as it was when removed.
  const latest = useRef(value);
  latest.current = value;
  useEffect(() => {
    if (value !== draft) onChange(value);
  }, [value, draft, onChange]);
  return (
    <SortableStack
      order={value.sessions.map((session) => session.id!)}
      enabled={!disabled}
      label={(id) => value.sessions.find((session) => session.id === id)?.name || 'Session'}
      onChange={(order) => onChange(reorderSessions(value, order))}
      renderItem={(id, handle) => {
        const index = value.sessions.findIndex((session) => session.id === id);
        return (
          <SessionEditor
            draft={value}
            index={index}
            onChange={onChange}
            library={library}
            styles={styles}
            handle={handle}
            disabled={disabled}
            savedLifts={savedLifts}
            pressed={pressed}
            onRemove={
              removable
                ? () => {
                    const removed = withoutSession(latest.current, id);
                    if (!removed) return;
                    void undo.perform({
                      key: `session-remove:${id}`,
                      label: `Removed ${removed.session.name || 'session'}`,
                      apply: async () => onChange(removed.next),
                      revert: async () =>
                        onChange(withSession(latest.current, removed.session, removed.index)),
                    });
                  }
                : undefined
            }
          />
        );
      }}
    />
  );
}
