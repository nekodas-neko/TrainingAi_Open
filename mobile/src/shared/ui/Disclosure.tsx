import { spokenDurations } from '@trainingai/shared/format/units';
import { useReducedMotion } from './useReducedMotion';
import { layoutMotion } from './layoutMotion';
import { useState, type PropsWithChildren, type ReactNode } from 'react';
import { Stack } from './Stack';
import { View } from 'react-native';
import { Pressable } from './Pressable';
import { DisclosureIcon } from './DisclosureIcon';
import { AppText } from './AppText';
import { IconButton } from './IconButton';
import { Icon } from './Icon';
import { useTheme } from '../theme/ThemeProvider';
import { PRESSED_OPACITY } from './pressFeedback';

export function Disclosure({
  title,
  children,
  defaultOpen = false,
  leading,
  compact = false,
  subtitle,
  trailing,
  accessibilityLabel = title,
}: PropsWithChildren<{
  title: string;
  defaultOpen?: boolean;
  leading?: ReactNode;
  compact?: boolean;
  subtitle?: string;
  trailing?: ReactNode;
  accessibilityLabel?: string;
}>) {
  const { theme } = useTheme();
  const reduced = useReducedMotion();
  const [expanded, setExpanded] = useState(defaultOpen);
  function toggle() {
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
              <View style={{ transform: [{ rotate: expanded ? '180deg' : '0deg' }] }}>
                <Icon name="expand" tone="muted" size={theme.sizes.iconSmall} />
              </View>
            </IconButton>
          </>
        ) : (
          // A row with an arrow, so a heading that opens does not look like a link or a button and
          // shows whether it is open (#4576).
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
            accessibilityState={{ expanded }}
            onPress={toggle}
            style={({ pressed }) => ({
              flex: 1,
              minWidth: 0,
              minHeight: theme.sizes.button,
              flexDirection: 'row',
              alignItems: 'center',
              gap: theme.spacing.md,
              paddingVertical: theme.spacing.md,
              opacity: pressed ? PRESSED_OPACITY : 1,
            })}
          >
            <AppText variant="button" tone="brand" style={{ flex: 1, minWidth: 0 }}>
              {title}
            </AppText>
            <DisclosureIcon expanded={expanded} tone="brand" />
          </Pressable>
        )}
      </Stack>
      {expanded && children}
    </Stack>
  );
}
