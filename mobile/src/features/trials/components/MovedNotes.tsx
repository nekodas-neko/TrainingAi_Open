import { AppText, Disclosure, Stack } from '../../../shared/ui';
import type { movedNotes } from '../data/trial-state';

/** The hub's last row: what was typed about Trials that moved out of it, read only. Nothing when there is none. */
export function MovedNotes({ notes }: { notes: ReturnType<typeof movedNotes> }) {
  if (notes.length === 0) return null;
  return (
    <Disclosure compact title="Notes from Trials that moved">
      <Stack gap="lg">
        {notes.map(({ id, name, went, record }) => {
          const now = `Now in ${went}.`;
          const answer = record.verdict ? `Your answer: ${record.verdict === 'keep' ? 'Keep' : 'Drop'}` : null;
          return (
            <Stack key={id} gap="xs" accessible accessibilityLabel={[name, now, answer, record.note].filter(Boolean).join(' ')}>
              <AppText variant="label">{name}</AppText>
              <AppText variant="caption" tone="muted">{now}</AppText>
              {answer ? <AppText>{answer}</AppText> : null}
              {record.note ? <AppText>{record.note}</AppText> : null}
            </Stack>
          );
        })}
      </Stack>
    </Disclosure>
  );
}
