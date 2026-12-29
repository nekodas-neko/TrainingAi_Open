import { AppButton, AppText, Stack } from '../../../shared/ui';
import { failureLine } from '../../../core/sync/clock';
import { retryLabel } from '../data/spoken';

/**
 * A failed read inside a screen that still works without it: what is missing, and the shared Retry
 * button (#4824). "Pull down to retry" and "close and open again" are not a button. `what` names what is retried for
 * TalkBack, so two Retry buttons on one screen are not the same words (#4825). `failure` is as on ReadFailedCard.
 */
export function InlineRetry({
  message,
  failure,
  onRetry,
  label = 'Retry',
  what,
}: {
  message: string;
  failure: unknown;
  onRetry: () => void;
  label?: string;
  what?: string;
}) {
  return (
    <Stack gap="sm" accessibilityRole="alert">
      <AppText variant="caption" tone="muted">
        {failureLine(failure, message)}
      </AppText>
      <AppButton title={label} accessibilityLabel={what ? retryLabel(what) : undefined} variant="surface" onPress={onRetry} />
    </Stack>
  );
}
