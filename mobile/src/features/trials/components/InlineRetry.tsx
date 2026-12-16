import { AppButton, AppText, Stack } from '../../../shared/ui';
import { retryLabel } from '../data/spoken';

/**
 * A failed read inside a screen that still works without it: what is missing, and the shared Retry
 * button (#4824). "Pull down to retry" and "close and open again" are not a button. `what` names what is retried for
 * TalkBack, so two Retry buttons on one screen are not the same words (#4825).
 */
export function InlineRetry({
  message,
  onRetry,
  label = 'Retry',
  what,
}: {
  message: string;
  onRetry: () => void;
  label?: string;
  what?: string;
}) {
  return (
    <Stack gap="sm" accessibilityRole="alert">
      <AppText variant="caption" tone="muted">
        {message}
      </AppText>
      <AppButton title={label} accessibilityLabel={what ? retryLabel(what) : undefined} variant="surface" onPress={onRetry} />
    </Stack>
  );
}
