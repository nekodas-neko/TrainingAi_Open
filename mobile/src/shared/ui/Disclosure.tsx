import { spokenDurations } from '@trainingai/shared/format/units';
import { useReducedMotion } from './useReducedMotion';
import { layoutMotion } from './layoutMotion';
import { useEffect, useState, type PropsWithChildren, type ReactNode } from 'react';
import { Stack } from './Stack';
import { View } from 'react-native';
import { Pressable } from './Pressable';
import { DisclosureIcon } from './DisclosureIcon';
import { ExpanderRow } from './ExpanderRow';
import { AppText } from './AppText';
import { IconButton } from './IconButton';
import { useTheme } from '../theme/ThemeProvider';
import { PRESSED_OPACITY } from './pressFeedback';

export function Disclosure({
  title,
  children,
  defaultOpen = false,
  reveal = 0,
  leading,
  compact = false,
  subtitle,
  trailing,
  accessibilityLabel = title,
  keepOpen = false,
}: PropsWithChildren<{
  title: string;
  defaultOpen?: boolean;
  /** Opens the row each time this changes to another number than 0, to show something inside it. */
  reveal?: number;
  leading?: ReactNode;
  compact?: boolean;
  subtitle?: string;
  trailing?: ReactNode;
  accessibilityLabel?: string;
  /** Holds an open row open: it holds something that closing would throw away. */
  keepOpen?: boolean;
}>) {
  const { theme } = useTheme();
  const reduced = useReducedMotion();
  const [expanded, setExpanded] = useState(defaultOpen);
  useEffect(() => {
    if (reveal) setExpanded(true);
  }, [reveal]);
  function toggle() {
    if (keepOpen && expanded) return;
    layoutMotion(reduced);
    setExpanded(!expanded);
  }
  return (
    <Stack>
      <Stack direction="row" align="center" gap="xs">
        {leading}
        {compact ? (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={accessibilityLabel}
              accessibilityHint={subtitle && spokenDurations(subtitle)}
              accessibilityState={{ expanded }}
              onPress={toggle}
              style={({ pressed }) => ({
                flex: 1,
                minWidth: 0,
                minHeight: theme.sizes.touchTarget,
                justifyContent: 'center',
                opacity: pressed ? PRESSED_OPACITY : 1,
              })}
            >
              <AppText variant="label" numberOfLines={2}>{title}</AppText>
              {!!subtitle && (
                <AppText variant="caption" tone="muted" numberOfLines={2}>
                  {subtitle}
                </AppText>
              )}
            </Pressable>
            {trailing}
            <IconButton
              icon="expand"
              label={`${expanded ? 'Collapse' : 'Expand'} ${accessibilityLabel}`}
              expanded={expanded}
              onPress={toggle}
            >
              <DisclosureIcon expanded={expanded} />
            </IconButton>
          </>
        ) : (
          // A row with an arrow, so a heading that opens does not look like a link or a button and
          // shows whether it is open (#4576).
          <View style={{ flex: 1, minWidth: 0 }}>
            <ExpanderRow title={title} accessibilityLabel={accessibilityLabel} expanded={expanded} onPress={toggle} />
          </View>
        )}
      </Stack>
      {expanded && children}
    </Stack>
  );
}
