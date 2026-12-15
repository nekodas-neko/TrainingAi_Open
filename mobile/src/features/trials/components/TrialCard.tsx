import { memo, useCallback } from 'react';
import { View } from 'react-native';
import { formatDateDisplay } from '@trainingai/shared/date-utils';
import { AppButton, AppText, Card, ChipPicker, Stack, SwitchRow } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import type { TrialId } from '../registry';
import { SAVE_FAILED_NOTE, lastOpenedLine, type Verdict } from '../data/trial-state';
import { SWITCH_OFF_NOTE, onOffText, trialHeadingLabel } from '../data/trial-switch';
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
  failed: boolean;
  onToggle: (id: TrialId, on: boolean) => void;
  onOpen: (id: TrialId) => void;
  onVerdict: (id: TrialId, verdict: Verdict | null) => void;
  onNote: (id: TrialId, note: string) => void;
};

function TrialCardView({
  id,
  name,
  sentence,
  on,
  lastOpened,
  verdict,
  note,
  failed,
  onToggle,
  onOpen,
  onVerdict,
  onNote,
}: TrialCardProps) {
  const { theme } = useTheme();
  const toggle = useCallback((next: boolean) => onToggle(id, next), [onToggle, id]);
  const open = useCallback(() => onOpen(id), [onOpen, id]);
  const choose = useCallback((next: Verdict | null) => onVerdict(id, next), [onVerdict, id]);
  const save = useCallback((text: string) => onNote(id, text), [onNote, id]);
  return (
    <Card>
      <Stack direction="row" align="center" justify="space-between">
        <AppText variant="heading" accessibilityLabel={trialHeadingLabel(name, on)} style={{ flex: 1 }}>
          {name}
        </AppText>
        <AppText variant="caption" tone={on ? 'text' : 'muted'} importantForAccessibility="no-hide-descendants">
          {onOffText(on)}
        </AppText>
      </Stack>
      <AppText tone="muted">{sentence}</AppText>
      <SwitchRow label={`Try ${name}`} value={on} onValueChange={toggle} />
      <AppText variant="caption" tone="muted">{SWITCH_OFF_NOTE}</AppText>
      <AppText variant="caption" tone="muted">
        {lastOpenedLine(lastOpened, (date) => formatDateDisplay(date, 'short'))}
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
      <TrialNote name={name} saved={note} onSave={save} />
      {failed && (
        <AppText variant="caption" tone="danger" accessibilityRole="alert">
          {SAVE_FAILED_NOTE}
        </AppText>
      )}
    </Card>
  );
}

export const TrialCard = memo(TrialCardView);
