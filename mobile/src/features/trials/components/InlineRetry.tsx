import { AppButton, AppText, Stack } from '../../../shared/ui';

/**
 * A failed read inside a screen that still works without it: what is missing, and the shared Retry
 * button (#4824). "Pull down to retry" and "close and open again" are not a button.
 */
export function InlineRetry({ message, onRetry, label = 'Retry' }: { message: string; onRetry: () => void; label?: string }) {
  return (
    <Stack gap="sm" accessibilityRole="alert">
      <AppText variant="caption" tone="muted">
        {message}
      </AppText>
      <AppButton title={label} variant="surface" onPress={onRetry} />
    </Stack>
  );
}
