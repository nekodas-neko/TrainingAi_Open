import { memo, useCallback, useEffect, useRef, type Ref } from 'react';
import { SaveFailedNote } from './SaveFailedNote';
import { AccessibilityInfo, View } from 'react-native';
import { formatDateDisplay } from '@trainingai/shared/date-utils';
import { AppButton, AppText, Card, ChipPicker, Stack, SwitchRow } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import type { TrialId } from '../registry';
import { lastOpenedLine, type Verdict } from '../data/trial-state';
import { onOffText, switchOffNoteFor, openAppearsAnnouncement, trialGroupLabel } from '../data/trial-switch';
import { TrialNote } from './TrialNote';

/**
 * One Trial on the hub. Every prop is a scalar or a handler that keeps its identity, and the card is memoised, so
 * typing in one note re-draws that card and no other (#4768).
 */
export type TrialCardProps = {
  id: TrialId;
  name: string;
  sentence: string;
  on: boolean;
  lastOpened: string | null;
  verdict: Verdict | null;
  note: string;
  /** Notes carried from joined Trials that did not fit in one note. */
  earlier?: string;
  failed: boolean;
  onToggle: (id: TrialId, on: boolean) => void;
  onOpen: (id: TrialId) => void;
  onVerdict: (id: TrialId, verdict: Verdict | null) => void;
  onNote: (id: TrialId, note: string) => void;
  /** The card's one spoken heading, for a screen that moves TalkBack to it. */
  headerRef?: Ref<View>;
};

function TrialCardView({
  id,
  name,
  sentence,
  on,
  lastOpened,
  verdict,
  note,
  earlier,
  failed,
  onToggle,
  onOpen,
  onVerdict,
  onNote,
  headerRef,
}: TrialCardProps) {
  const { theme } = useTheme();
  // The note's writer: a change to the Trial from this card writes a waiting note first, in order.
  const flushNote = useRef<(() => void) | null>(null);
  const toggle = useCallback(
    (next: boolean) => {
      flushNote.current?.();
      onToggle(id, next);
    },
    [onToggle, id],
  );
  const open = useCallback(() => {
    flushNote.current?.();
    onOpen(id);
  }, [onOpen, id]);
  const choose = useCallback(
    (next: Verdict | null) => {
      flushNote.current?.();
      onVerdict(id, next);
    },
    [onVerdict, id],
  );
  const save = useCallback((text: string) => onNote(id, text), [onNote, id]);
  // Switching on adds the Open button; say so, once, only for a change made here (not the card's first draw).
  const wasOn = useRef(on);
  useEffect(() => {
    if (on && !wasOn.current) AccessibilityInfo.announceForAccessibility(openAppearsAnnouncement(name));
    wasOn.current = on;
  }, [on, name]);
  const opened = lastOpenedLine(lastOpened, (date) => formatDateDisplay(date, 'short'));
  return (
    <Card>
      {/* One stop for the name, state, sentence and last opened; the pieces inside are not read again. */}
      <View
        ref={headerRef}
        accessible
        accessibilityRole="header"
        accessibilityLabel={trialGroupLabel(name, on, sentence, opened)}
        style={{ gap: theme.spacing.md }}
      >
        <Stack direction="row" align="center" justify="space-between">
          <AppText variant="heading" style={{ flex: 1 }}>
            {name}
          </AppText>
          <AppText variant="caption" tone={on ? 'text' : 'muted'}>
            {onOffText(on)}
          </AppText>
        </Stack>
        <AppText tone="muted">{sentence}</AppText>
      </View>
      {/* The switch speaks its own name, state and what turning it off does; the visible copies stay silent. */}
      <SwitchRow label={`Try ${name}`} value={on} onValueChange={toggle} labelHidden hint={switchOffNoteFor(id)} />
      <AppText variant="caption" tone="muted" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {switchOffNoteFor(id)}
      </AppText>
      <AppText variant="caption" tone="muted" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {opened}
      </AppText>
      {/* The row is kept while off, so switching on does not push what is below it down. */}
      <View style={{ minHeight: theme.sizes.button }}>
        {on && <AppButton title={`Open ${name}`} variant="surface" onPress={open} />}
      </View>
      <ChipPicker
        label={`Verdict on ${name}`}
        value={verdict}
        options={[
          { label: 'Keep', value: 'keep', accessibilityLabel: `Keep ${name}` },
          { label: 'Drop', value: 'drop', accessibilityLabel: `Drop ${name}` },
        ]}
        onChange={choose}
        horizontal
        clearable
      />
      <TrialNote name={name} saved={note} onSave={save} flushRef={flushNote} />
      {earlier ? (
        <AppText variant="caption" tone="muted">
          {`Notes from before these Trials were joined:\n${earlier}`}
        </AppText>
      ) : null}
      {failed && <SaveFailedNote />}
    </Card>
  );
}

export const TrialCard = memo(TrialCardView);
