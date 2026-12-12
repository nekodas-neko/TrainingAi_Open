import type { PropsWithChildren } from 'react';
import { KeyboardAvoidingView } from 'react-native';
import { RevealScrollView } from './RevealScrollView';
import { useKeyboardAvoidOffset } from './useKeyboardAvoidOffset';
import { AppText } from './AppText';
import { Stack } from './Stack';
import { keyboardAvoidingBehavior } from './keyboard-avoid';
import { useTheme } from '../theme/ThemeProvider';

// Only the start-up storage screen uses this: it has no Back and no tab bar. Every other page
// draws its header through PageLayout (#3760).
export function Screen({ title, children }: PropsWithChildren<{ title: string }>) {
  const { theme } = useTheme();
  const avoid = useKeyboardAvoidOffset();
  return (
    <KeyboardAvoidingView
      ref={avoid.ref}
      onLayout={avoid.onLayout}
      keyboardVerticalOffset={avoid.keyboardVerticalOffset}
      behavior={keyboardAvoidingBehavior()}
      style={{ flex: 1 }}
    >
      <RevealScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{
          padding: theme.spacing.lg,
          paddingBottom: theme.spacing.xxl,
          gap: theme.spacing.xl,
          flexGrow: 1,
          maxWidth: theme.sizes.contentWidth,
          width: '100%',
          alignSelf: 'center',
        }}
      >
        <Stack gap="xs">
          <AppText variant="eyebrow" tone="brand">
            TrainingAi
          </AppText>
          <AppText variant="pageTitle">{title}</AppText>
        </Stack>
        {children}
      </RevealScrollView>
    </KeyboardAvoidingView>
  );
}
