import { memo, useCallback, useEffect, useRef } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import { AppButton, AppText, Badge, Stack, SwitchRow } from '../../../shared/ui';
import { Pressable } from '../../../shared/ui/Pressable';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import type { TrialId } from '../registry';
import { openAppearsAnnouncement, switchOffNoteFor } from '../data/trial-switch';
import { SaveFailedNote } from './SaveFailedNote';

/**
 * One Trial in an open group: its name and sentence, Open while it is on, and its switch. The three are side by
 * side, never one inside another. Every prop is a scalar or a handler that keeps its identity (#4768).
 */
export type TrialShortRowProps = {
  id: TrialId;
  name: string;
  sentence: string;
  on: boolean;
  isNew: boolean;
  failed: boolean;
  onToggle: (id: TrialId, on: boolean) => void;
  onOpen: (id: TrialId) => void;
  onExpand: (id: TrialId) => void;
};

function TrialShortRowView({ id, name, sentence, on, isNew, failed, onToggle, onOpen, onExpand }: TrialShortRowProps) {
  const { theme } = useTheme();
  const toggle = useCallback((next: boolean) => onToggle(id, next), [onToggle, id]);
  const open = useCallback(() => onOpen(id), [onOpen, id]);
  const expand = useCallback(() => onExpand(id), [onExpand, id]);
  const wasOn = useRef(on);
  useEffect(() => {
    if (on && !wasOn.current) AccessibilityInfo.announceForAccessibility(openAppearsAnnouncement(name));
    wasOn.current = on;
  }, [on, name]);
  return (
    <View style={{ paddingHorizontal: theme.spacing.md, paddingVertical: theme.spacing.sm }}>
      <Stack direction="row" align="center" gap="sm">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${name}${isNew ? ', new' : ''}. ${sentence}`}
          accessibilityHint="Shows Keep, Drop and your note"
          accessibilityState={{ expanded: false }}
          onPress={expand}
          style={{ flex: 1, minWidth: 0, minHeight: theme.sizes.touchTarget, justifyContent: 'center' }}
        >
          <Stack direction="row" align="center" gap="sm">
            <AppText variant="label" style={{ flexShrink: 1 }}>
              {name}
            </AppText>
            {isNew && <Badge label="NEW" tone="checkin" />}
          </Stack>
          <AppText variant="caption" tone="muted" numberOfLines={1}>
            {sentence}
          </AppText>
        </Pressable>
        {on && <AppButton title="Open" accessibilityLabel={`Open ${name}`} variant="surface" onPress={open} />}
        <SwitchRow bare label={`Try ${name}`} value={on} onValueChange={toggle} hint={switchOffNoteFor(id)} />
      </Stack>
      {failed && <SaveFailedNote />}
    </View>
  );
}

export const TrialShortRow = memo(TrialShortRowView);
